import { f } from '@openbase/app-sdk'
import {
  createWorker,
  defineAction,
  defineTrigger,
  OpenBaseError,
  widget,
  type AccessClient,
  type ActionContext,
} from '@openbase/app-sdk/server'
import app, { FACT_SOURCES, LESSON_KINDS, LESSON_SOURCES, MODEL } from '../openbase.app'
import { CONTACT_BASES, MESSAGE_CHANNELS, OUTCOME_KINDS } from '../shared/contracts'
import {
  ANGLE_PROPOSALS_SCHEMA,
  ANGLE_PROPOSAL_SYSTEM,
  DEFAULT_MIN_SAMPLE_SENDS,
  MAX_EXTRACT_PAGES,
  OUTCOME_LESSON_SCHEMA,
  OUTCOME_LESSON_SYSTEM,
  PRODUCT_PROFILE_SCHEMA,
  PRODUCT_PROFILE_SYSTEM,
  assembleExtractedPages,
  evaluateAnglePerformance,
  formatActiveFactsBlock,
  formatActiveLessonsBlock,
  isSafeLessonText,
  normalizeWebsiteUrl,
  parseAngleProposals,
  parseProductProfile,
  parseProposedLessons,
  renderProductProfileMarkdown,
  safeJsonParse,
  selectSubpagesToRead,
  type AngleOutcomeCounts,
  type ExtractedPage,
} from './intelligence'

type AppCtx = ActionContext<(typeof app)['collections']>
type DbOnly = Pick<AppCtx, 'db'>

const IN_MAX = 50

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

function emptyCounts(): AngleOutcomeCounts {
  return { sent: 0, replied: 0, positiveReplies: 0, meetings: 0, won: 0, bounced: 0, unsubscribed: 0 }
}

/** Sums the outcomes journal per angle in the database, so every outcome counts however long the journal gets. */
async function outcomeCounts(db: DbOnly['db'], messageIds: readonly string[]): Promise<Map<string, AngleOutcomeCounts>> {
  const map = new Map<string, AngleOutcomeCounts>()
  const rows = (
    await Promise.all(
      chunks(messageIds, IN_MAX).map((ids) =>
        db.collection('outcomes').balance({ sum: ['units'], groupBy: ['message', 'kind'], where: { message: { in: ids } } }),
      ),
    )
  ).flat()
  const sums = new Map<string, Map<string, number>>()
  for (const row of rows) {
    const message = String(row.group.message)
    const byKind = sums.get(message) ?? new Map<string, number>()
    byKind.set(String(row.group.kind), row.sums.units ?? 0)
    sums.set(message, byKind)
  }
  for (const [message, byKind] of sums) {
    const of = (kind: (typeof OUTCOME_KINDS)[number]) => byKind.get(kind) ?? 0
    map.set(message, {
      sent: of('sent'),
      replied: of('replied') + of('positive_reply'),
      positiveReplies: of('positive_reply'),
      meetings: of('meeting_booked'),
      won: of('won'),
      bounced: of('bounced'),
      unsubscribed: of('unsubscribed'),
    })
  }
  return map
}

async function isStrategistOrAdmin(role: string, access: AccessClient): Promise<boolean> {
  if (role === 'admin') return true
  const me = await access.me()
  return me.roles.includes('strategist')
}

async function requireStrategistOrAdmin(role: string, access: AccessClient): Promise<void> {
  if (await isStrategistOrAdmin(role, access)) return
  throw new OpenBaseError(403, 'forbidden', 'Only a strategist or workspace admin may change GTM playbooks.')
}

function recordIdOf(raw: string): string {
  const trimmed = raw.trim()
  const idx = trimmed.lastIndexOf(':')
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

function parseWebsiteOrThrow(raw: string): string {
  try {
    return normalizeWebsiteUrl(raw)
  } catch (err) {
    throw new OpenBaseError(400, 'invalid', err instanceof Error ? err.message : 'Website URL is invalid.')
  }
}

/** An app acting as itself gets through only when an admin listed it as a caller, also when it calls the action directly. */
async function requireAllowedApp(ctx: AppCtx): Promise<void> {
  const caller = ctx.user.app
  if (!caller) return
  const [integration] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
  if (!integration?.callers?.includes(caller.id)) {
    throw new OpenBaseError(403, 'forbidden', 'An admin has not allowed this app to use Playbooks yet.')
  }
}

async function workspaceReaders(ctx: AppCtx): Promise<string[]> {
  const [integration] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
  return integration?.readers ?? []
}

async function syncProductToMarkets(ctx: AppCtx, productId: string): Promise<number> {
  const product = await ctx.db.collection('products').get(productId)
  if (!product) return 0
  const linkedMarkets = await ctx.db.collection('markets').list({ where: { productRef: product.id }, limit: 200 })
  await Promise.all(
    linkedMarkets.map((m) =>
      ctx.db.collection('markets').update(m.id, {
        product: product.name,
        productUrl: product.website,
        productProfile: product.profile ?? null,
        productProfileUpdatedAt: product.profileUpdatedAt ?? null,
      }),
    ),
  )
  return linkedMarkets.length
}

async function syncMarketFactsBlock(ctx: DbOnly, marketId: string): Promise<string | null> {
  const active = await ctx.db.collection('marketFacts').list({
    where: { market: marketId, status: 'active' },
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 100,
  })
  const block = formatActiveFactsBlock(active)
  const market = await ctx.db.collection('markets').get(marketId)
  if (market) {
    await ctx.db.collection('markets').update(market.id, { activeFacts: block })
  }
  return block
}

async function syncMarketLessonsBlock(ctx: DbOnly, marketId: string): Promise<string | null> {
  const active = await ctx.db.collection('marketLessons').list({
    where: { market: marketId, status: 'active' },
    orderBy: { field: 'number', direction: 'asc' },
    limit: 100,
  })
  const block = formatActiveLessonsBlock(active)
  const market = await ctx.db.collection('markets').get(marketId)
  if (market) {
    await ctx.db.collection('markets').update(market.id, { activeLessons: block })
  }
  return block
}

function emptyProfile() {
  return { profile: null, profileStructured: null, sourceUrls: [] as string[], profileGaps: null, profileUpdatedAt: null, profileError: null }
}

async function findOrCreateProductForWebsite(ctx: AppCtx, name: string, website: string, readers: string[]) {
  const normalizedUrl = parseWebsiteOrThrow(website)
  const cleanName = name.trim()
  const [byName] = await ctx.db.collection('products').list({ where: { name: cleanName }, limit: 1 })
  if (byName) return byName
  const [byUrl] = await ctx.db.collection('products').list({ where: { website: normalizedUrl }, limit: 1 })
  if (byUrl) return byUrl
  const created = await ctx.db.collection('products').insert({
    name: cleanName,
    website: normalizedUrl,
    summary: null,
    ...emptyProfile(),
    profileStatus: 'researching',
    readers,
  })
  await scheduleResearch(ctx, created.id)
  return created
}

const SUBPAGE_WAVE = 4
const PROFILE_STALE_DAYS = 45

function toPage(page: { url: string; finalUrl?: string | null; title?: string | null; markdown?: string | null }): ExtractedPage {
  return { url: page.url, finalUrl: page.finalUrl || page.url, title: page.title || '', markdown: page.markdown || '' }
}

async function fetchProductSitePages(ctx: AppCtx, website: string, fresh: boolean): Promise<ExtractedPage[]> {
  const rootUrl = parseWebsiteOrThrow(website)
  const homepage = await ctx.web.read({ url: rootUrl, mainContent: true, fresh })
  const pages: ExtractedPage[] = [toPage(homepage)]
  const subpageUrls = selectSubpagesToRead(homepage.finalUrl || rootUrl, homepage.links ?? [], MAX_EXTRACT_PAGES)
  // Small waves keep one research run within a few page loads of time; a page that fails is left out, not retried.
  for (const wave of chunks(subpageUrls, SUBPAGE_WAVE)) {
    const results = await Promise.allSettled(wave.map((url) => ctx.web.read({ url, mainContent: true, fresh })))
    for (const res of results) {
      if (res.status === 'fulfilled' && res.value.markdown?.trim()) pages.push(toPage(res.value))
    }
  }
  return pages
}

function errorCode(err: unknown): string | null {
  return err instanceof OpenBaseError ? err.code : null
}

async function runProductResearch(ctx: AppCtx, productId: string, options: { fresh?: boolean; feedback?: string | null } = {}) {
  const product = await ctx.db.collection('products').get(productId)
  if (!product) throw new OpenBaseError(404, 'not_found', 'Product not found.')
  const keepStatus = product.profile ? 'ready' : 'failed'

  let pages: ExtractedPage[]
  try {
    pages = await fetchProductSitePages(ctx, product.website, options.fresh ?? false)
  } catch (err) {
    const code = errorCode(err)
    if (code === 'limit' || code === 'forbidden') {
      await ctx.db.collection('products').update(product.id, {
        profileStatus: keepStatus,
        profileError: code === 'limit' ? 'The AI and web budget of this app is used up for now.' : 'Reading websites is not allowed for apps in this workspace.',
      })
      throw err
    }
    const note = `The website ${product.website} could not be read.`
    await ctx.db.collection('products').update(product.id, { profileStatus: keepStatus, profileError: note })
    throw new OpenBaseError(502, 'unavailable', note)
  }

  const { content, sourceUrls } = assembleExtractedPages(pages)
  if (!content.trim()) {
    const note = 'No readable text was found on the product website.'
    await ctx.db.collection('products').update(product.id, { profileStatus: keepStatus, profileError: note })
    throw new OpenBaseError(422, 'invalid', note)
  }

  const prompt = [
    `Product name: ${product.name}`,
    `Product website: ${product.website}`,
    product.summary ? `Team note (lower trust than the pages; drop anything the pages contradict): ${product.summary}` : null,
    options.feedback?.trim() ? `What the team wants better in this version:\n${options.feedback.trim()}` : null,
    '=== EXTRACTED WEBSITE PAGES ===',
    content,
    '=== END OF EXTRACTED WEBSITE PAGES ===',
  ]
    .filter(Boolean)
    .join('\n\n')

  let answer: unknown
  try {
    const aiResult = await ctx.ai.text({ model: MODEL, system: PRODUCT_PROFILE_SYSTEM, prompt, output: { schema: PRODUCT_PROFILE_SCHEMA }, maxTokens: 3_000 })
    answer = aiResult.json ?? safeJsonParse(aiResult.text)
  } catch (err) {
    await ctx.db.collection('products').update(product.id, {
      profileStatus: keepStatus,
      profileError: errorCode(err) === 'limit' ? 'The AI and web budget of this app is used up for now.' : 'The profile could not be written. Try again.',
    })
    throw err
  }

  const structured = parseProductProfile(answer)
  const markdown = renderProductProfileMarkdown(structured, sourceUrls)
  const gapsText = structured.gaps.length > 0 ? structured.gaps.map((g) => `- ${g}`).join('\n').slice(0, 2_000) : null
  const updated = await ctx.db.collection('products').update(product.id, {
    profile: markdown,
    profileStructured: structured,
    sourceUrls,
    profileGaps: gapsText,
    profileStatus: 'ready',
    profileUpdatedAt: new Date().toISOString(),
    profileError: null,
  })
  const syncedMarkets = await syncProductToMarkets(ctx, product.id)
  return { product: updated, pagesRead: sourceUrls.length, syncedMarkets }
}

async function linkedProductOf(ctx: AppCtx, marketId: string) {
  const market = await ctx.db.collection('markets').get(marketId)
  if (!market) throw new OpenBaseError(404, 'not_found', 'Target market not found.')
  const product = market.productRef ? await ctx.db.collection('products').get(market.productRef) : null
  return { market, product }
}

function isStale(updatedAt: string | null | undefined): boolean {
  if (!updatedAt) return true
  return Date.now() - new Date(updatedAt).getTime() > PROFILE_STALE_DAYS * 86_400_000
}

/** Asks for a research run in the background; the timer key makes repeated asks within an hour one run. */
async function scheduleResearch(ctx: AppCtx, productId: string): Promise<void> {
  const hour = new Date().toISOString().slice(0, 13)
  await ctx.timers.set({ trigger: 'researchInBackground', key: `research:${productId}:${hour}`, at: new Date().toISOString(), data: { product: productId } })
}

async function readBrainExcerpts(ctx: AppCtx, query: string, limit = 6): Promise<{ title: string; excerpt: string }[]> {
  const trimmed = query.trim().slice(0, 400)
  if (!trimmed) return []
  try {
    const res = await ctx.formats.call('knowledge@1', 'search', { query: trimmed, limit })
    if (res.status !== 'ok' || !Array.isArray(res.result?.hits)) return []
    return res.result.hits
      .filter((hit) => Boolean(hit.title))
      .slice(0, limit)
      .map((hit) => ({ title: hit.title, excerpt: (hit.excerpt ?? '').slice(0, 1_000) }))
  } catch {
    // Company Brain is optional: without a knowledge@1 holder angles are proposed from the profile and the market alone.
    return []
  }
}

const upsertProduct = defineAction(
  app,
  {
    effect: 'write',
    title: 'Save product',
    description:
      'Creates or updates a product with its website and optional team notes. A new product, or one whose website changed, is researched in the background.',
    input: {
      product: f.string({ maxLength: 100, label: 'Product' }),
      name: f.string({ required: true, maxLength: 160, label: 'Product name' }),
      website: f.string({ required: true, maxLength: 500, label: 'Product website' }),
      summary: f.text({ maxLength: 1_000, label: 'Team notes' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const name = input.name.trim()
    if (!name) throw new OpenBaseError(400, 'invalid', 'Product name is required.')
    const website = parseWebsiteOrThrow(input.website)
    const readers = await workspaceReaders(ctx)

    let existing = input.product ? await ctx.db.collection('products').get(recordIdOf(input.product)) : null
    if (input.product && !existing) throw new OpenBaseError(404, 'not_found', 'Product not found.')
    if (!existing) {
      const [byName] = await ctx.db.collection('products').list({ where: { name }, limit: 1 })
      existing = byName ?? null
    }

    if (existing) {
      const websiteChanged = existing.website.toLowerCase() !== website.toLowerCase()
      const saved = await ctx.db.collection('products').update(existing.id, {
        name,
        website,
        summary: input.summary?.trim() || null,
        readers,
        ...(websiteChanged ? { ...emptyProfile(), profileStatus: 'researching' as const } : {}),
      })
      await syncProductToMarkets(ctx, saved.id)
      if (websiteChanged) await scheduleResearch(ctx, saved.id)
      return { product: saved, created: false }
    }
    const saved = await ctx.db.collection('products').insert({
      name,
      website,
      summary: input.summary?.trim() || null,
      ...emptyProfile(),
      profileStatus: 'researching',
      readers,
    })
    await scheduleResearch(ctx, saved.id)
    return { product: saved, created: true }
  },
)

const researchProduct = defineAction(
  app,
  {
    effect: 'write',
    title: 'Research product website',
    description:
      'Reads the product website now (homepage plus key subpages) and rewrites its grounded profile, with gaps marked, for every market that sells it.',
    input: {
      product: f.string({ maxLength: 100, label: 'Product' }),
      market: f.string({ maxLength: 100, label: 'Market' }),
      feedback: f.text({ maxLength: 1_000, label: 'What should be better' }),
      fresh: f.boolean({ label: 'Load the pages again instead of a copy up to a day old' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    let productId = input.product ? recordIdOf(input.product) : ''
    if (!productId && input.market) {
      const { product } = await linkedProductOf(ctx, recordIdOf(input.market))
      if (!product) throw new OpenBaseError(400, 'invalid', 'Choose the product this market sells before researching it.')
      productId = product.id
    }
    if (!productId) throw new OpenBaseError(400, 'invalid', 'Choose a product or a market to research.')
    return runProductResearch(ctx, productId, { fresh: input.fresh ?? false, feedback: input.feedback ?? null })
  },
)

const upsertMarket = defineAction(
  app,
  {
    effect: 'write',
    title: 'Save market',
    description: 'Creates or updates a target market with its linked product, legal contact regime, hierarchy, domain, ICP summary, minimum verdict sample and response SLA.',
    input: {
      code: f.string({ required: true, maxLength: 24, label: 'Market code' }),
      name: f.string({ required: true, maxLength: 160, label: 'Market name' }),
      product: f.string({ maxLength: 160, label: 'Product' }),
      productRef: f.string({ maxLength: 100, label: 'Product record' }),
      productUrl: f.string({ maxLength: 500, label: 'Product website' }),
      language: f.string({ required: true, maxLength: 16, label: 'Language' }),
      timeZone: f.string({ maxLength: 60, label: 'Time zone' }),
      currency: f.string({ maxLength: 8, label: 'Currency' }),
      domain: f.string({ maxLength: 160, label: 'Market domain' }),
      parent: f.string({ maxLength: 100, label: 'Parent market id' }),
      contactBasis: f.enum(CONTACT_BASES, { required: true, label: 'Contact basis' }),
      postalAddress: f.text({ maxLength: 500, label: 'Physical postal address' }),
      icpSummary: f.text({ maxLength: 2_000, label: 'ICP summary' }),
      slaMinutes: f.number({ integer: true, min: 1, max: 10_080, label: 'SLA minutes' }),
      minSampleSends: f.number({ integer: true, min: 5, max: 10_000, label: 'Minimum sends before verdict' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const code = input.code.trim().toUpperCase()
    if (!/^[A-Z0-9_-]{2,24}$/.test(code)) {
      throw new OpenBaseError(400, 'invalid', 'Market code must be 2-24 uppercase letters, digits, hyphens or underscores.')
    }

    const parentRec = input.parent ? await ctx.db.collection('markets').get(recordIdOf(input.parent)) : null
    if (input.parent && !parentRec) {
      throw new OpenBaseError(404, 'not_found', 'Parent market not found.')
    }

    const postal = input.postalAddress?.trim() || parentRec?.postalAddress?.trim() || ''
    if (input.contactBasis === 'opt_out' && postal.length < 10) {
      throw new OpenBaseError(400, 'invalid', 'Opt-out outbound markets require a physical postal address for CAN-SPAM compliance.')
    }

    const readers = await workspaceReaders(ctx)
    const [existing] = await ctx.db.collection('markets').list({ where: { code }, limit: 1 })

    let linkedProduct = input.productRef
      ? await ctx.db.collection('products').get(recordIdOf(input.productRef))
      : null
    if (input.productRef && !linkedProduct) {
      throw new OpenBaseError(404, 'not_found', 'Linked product not found.')
    }
    if (!linkedProduct && input.productUrl?.trim()) {
      const productName = input.product?.trim() || existing?.product || input.name.trim()
      linkedProduct = await findOrCreateProductForWebsite(ctx, productName, input.productUrl, readers)
    }
    const inheritedRef = existing?.productRef ?? parentRec?.productRef ?? null
    if (!linkedProduct && inheritedRef) linkedProduct = await ctx.db.collection('products').get(inheritedRef)

    const productUrl = linkedProduct?.website ?? existing?.productUrl ?? parentRec?.productUrl ?? null

    const values = {
      code,
      name: input.name.trim(),
      product: linkedProduct?.name ?? (input.product?.trim() || parentRec?.product || null),
      productRef: linkedProduct?.id ?? null,
      productUrl,
      productProfile: linkedProduct ? (linkedProduct.profile ?? null) : (existing?.productProfile ?? null),
      productProfileUpdatedAt: linkedProduct ? (linkedProduct.profileUpdatedAt ?? null) : (existing?.productProfileUpdatedAt ?? null),
      language: input.language.trim().toLowerCase(),
      timeZone: input.timeZone?.trim() || parentRec?.timeZone || 'America/New_York',
      currency: (input.currency?.trim() || parentRec?.currency || 'USD').toUpperCase(),
      domain: input.domain?.trim().toLowerCase() || parentRec?.domain || null,
      parent: parentRec?.id ?? null,
      contactBasis: input.contactBasis,
      postalAddress: postal || null,
      icpSummary: input.icpSummary?.trim() || parentRec?.icpSummary || null,
      slaMinutes: input.slaMinutes ?? parentRec?.slaMinutes ?? 15,
      minSampleSends: input.minSampleSends ?? existing?.minSampleSends ?? parentRec?.minSampleSends ?? DEFAULT_MIN_SAMPLE_SENDS,
      readers,
    }

    if (existing) {
      if (existing.id === parentRec?.id) {
        throw new OpenBaseError(400, 'invalid', 'A market cannot be its own parent.')
      }
      const updated = await ctx.db.collection('markets').update(existing.id, values)
      return { market: updated, created: false }
    }
    const created = await ctx.db.collection('markets').insert({
      ...values,
      activeFacts: null,
      activeLessons: null,
      status: 'active',
    })
    return { market: created, created: true }
  },
)

const linkMarketProduct = defineAction(
  app,
  {
    effect: 'write',
    title: 'Choose the product of a market',
    description:
      'Sets which product a market sells, picking an existing product or adding one with its website. Writers of that market then get its researched profile.',
    input: {
      market: f.string({ required: true, maxLength: 100, label: 'Market' }),
      product: f.string({ maxLength: 100, label: 'Existing product' }),
      name: f.string({ maxLength: 160, label: 'New product name' }),
      website: f.string({ maxLength: 500, label: 'New product website' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const market = await ctx.db.collection('markets').get(recordIdOf(input.market))
    if (!market) throw new OpenBaseError(404, 'not_found', 'Target market not found.')
    let product = input.product ? await ctx.db.collection('products').get(recordIdOf(input.product)) : null
    if (input.product && !product) throw new OpenBaseError(404, 'not_found', 'Product not found.')
    if (!product) {
      const name = input.name?.trim() || market.product?.trim() || ''
      if (!name || !input.website?.trim()) throw new OpenBaseError(400, 'invalid', 'Choose a product, or give the new product a name and a website.')
      product = await findOrCreateProductForWebsite(ctx, name, input.website, await workspaceReaders(ctx))
    }
    let updated = await ctx.db.collection('markets').update(market.id, {
      productRef: product.id,
      product: product.name,
      productUrl: product.website,
      productProfile: product.profileStatus === 'ready' ? (product.profile ?? null) : null,
      productProfileUpdatedAt: product.profileStatus === 'ready' ? (product.profileUpdatedAt ?? null) : null,
    })
    // Research that finished between reading the product and linking the market copied its profile to the markets
    // linked at that moment, which did not include this one yet.
    const latest = await ctx.db.collection('products').get(product.id)
    if (latest?.profileStatus === 'ready' && latest.profileUpdatedAt !== updated.productProfileUpdatedAt) {
      updated = await ctx.db.collection('markets').update(market.id, {
        productProfile: latest.profile ?? null,
        productProfileUpdatedAt: latest.profileUpdatedAt ?? null,
      })
      product = latest
    }
    return { market: updated, product }
  },
)

const createMessage = defineAction(
  app,
  {
    effect: 'write',
    title: 'Create messaging angle',
    description: 'Creates a messaging angle hypothesis for a target market with proof-backed claims and objection rebuttals.',
    input: {
      market: f.string({ required: true, maxLength: 100, label: 'Market id' }),
      name: f.string({ required: true, maxLength: 160, label: 'Angle name' }),
      hypothesis: f.text({ required: true, maxLength: 2_000, label: 'Core hypothesis' }),
      icp: f.text({ maxLength: 2_000, label: 'Target segment' }),
      claims: f.text({ maxLength: 4_000, label: 'Proof-backed claims' }),
      objections: f.text({ maxLength: 4_000, label: 'Objection rebuttals' }),
      avoidPhrases: f.text({ maxLength: 1_000, label: 'Phrases to avoid' }),
      activateNow: f.boolean({ label: 'Move straight into testing' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const marketId = recordIdOf(input.market)
    const market = await ctx.db.collection('markets').get(marketId)
    if (!market) throw new OpenBaseError(404, 'not_found', 'Target market not found.')
    const readers = await workspaceReaders(ctx)
    const created = await ctx.db.collection('messages').insert({
      market: market.id,
      name: input.name.trim(),
      hypothesis: input.hypothesis.trim(),
      icp: input.icp?.trim() || null,
      claims: input.claims?.trim() || null,
      objections: input.objections?.trim() || null,
      avoidPhrases: input.avoidPhrases?.trim() || null,
      origin: 'manual',
      proposalRationale: null,
      rejectionReason: null,
      status: 'draft',
      readers,
    })
    if (input.activateNow) {
      const testing = await ctx.db.collection('messages').transition(created.id, 'startTest')
      return { message: testing }
    }
    return { message: created }
  },
)

const updateMessage = defineAction(
  app,
  {
    effect: 'write',
    title: 'Edit messaging angle',
    description: 'Changes the wording of a messaging angle that is not stopped, for example a proposal before it is accepted.',
    input: {
      message: f.string({ required: true, maxLength: 100, label: 'Messaging angle' }),
      name: f.string({ maxLength: 160, label: 'Angle name' }),
      hypothesis: f.text({ maxLength: 2_000, label: 'Core hypothesis' }),
      icp: f.text({ maxLength: 2_000, label: 'Target segment' }),
      claims: f.text({ maxLength: 4_000, label: 'Proof-backed claims' }),
      objections: f.text({ maxLength: 4_000, label: 'Objection rebuttals' }),
      avoidPhrases: f.text({ maxLength: 1_000, label: 'Phrases to avoid' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const msg = await ctx.db.collection('messages').get(recordIdOf(input.message))
    if (!msg) throw new OpenBaseError(404, 'not_found', 'Messaging angle not found.')
    if (msg.status === 'stopped') throw new OpenBaseError(409, 'conflict', 'A stopped angle cannot be changed. Create a new one instead.')
    const name = input.name?.trim()
    const hypothesis = input.hypothesis?.trim()
    if (input.name !== undefined && input.name !== null && !name) throw new OpenBaseError(400, 'invalid', 'The angle needs a name.')
    if (input.hypothesis !== undefined && input.hypothesis !== null && !hypothesis) throw new OpenBaseError(400, 'invalid', 'The angle needs a hypothesis.')
    const text = (value: string | null | undefined) => value?.trim() || null
    const patch = {
      ...(name ? { name } : {}),
      ...(hypothesis ? { hypothesis } : {}),
      ...(input.icp !== undefined ? { icp: text(input.icp) } : {}),
      ...(input.claims !== undefined ? { claims: text(input.claims) } : {}),
      ...(input.objections !== undefined ? { objections: text(input.objections) } : {}),
      ...(input.avoidPhrases !== undefined ? { avoidPhrases: text(input.avoidPhrases) } : {}),
    }
    const updated = await ctx.db.collection('messages').update(msg.id, patch)
    return { message: updated }
  },
)

const proposeAngles = defineAction(
  app,
  {
    effect: 'write',
    reversible: true,
    title: 'Propose messaging angles',
    description:
      'Proposes draft messaging angles grounded in the product profile (lazily researched when missing), market ICP, Company Brain facts and active market facts/lessons. Proposals stay in draft until a strategist accepts or rejects them.',
    input: {
      market: f.string({ required: true, maxLength: 100, label: 'Market' }),
      count: f.number({ integer: true, min: 1, max: 5, label: 'Number of angles' }),
      focus: f.text({ maxLength: 1_000, label: 'Focus or direction' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const marketId = recordIdOf(input.market)
    const market = await ctx.db.collection('markets').get(marketId)
    if (!market) throw new OpenBaseError(404, 'not_found', 'Target market not found.')

    const count = input.count ?? 3
    const { product } = await linkedProductOf(ctx, market.id)
    let profile = product?.profileStatus === 'ready' ? (product.profile ?? null) : null
    if (product && !profile) {
      try {
        profile = (await runProductResearch(ctx, product.id)).product.profile ?? null
      } catch (err) {
        if (errorCode(err) === 'limit') throw err
      }
    }
    const [existingMessages, activeFacts, activeLessons, readers] = await Promise.all([
      ctx.db.collection('messages').list({ where: { market: market.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 }),
      ctx.db.collection('marketFacts').list({ where: { market: market.id, status: 'active' }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 }),
      ctx.db.collection('marketLessons').list({ where: { market: market.id, status: 'active' }, orderBy: { field: 'number', direction: 'asc' }, limit: 50 }),
      workspaceReaders(ctx),
    ])
    const counts = await outcomeCounts(ctx.db, existingMessages.map((m) => m.id))

    const brainQuery = [product?.name ?? market.product ?? '', market.icpSummary ?? '', input.focus ?? ''].filter(Boolean).join(' ')
    const brainHits = await readBrainExcerpts(ctx, brainQuery, 6)

    const existingSummary =
      existingMessages.length > 0
        ? existingMessages
            .map((m) => {
              const e = evaluateAnglePerformance(counts.get(m.id) ?? emptyCounts(), market.minSampleSends)
              const result = e.sent > 0 ? ` | ${e.sent} sent, ${e.interested} interested (${e.interestedRatePct}%)` : ''
              const rejected = m.rejectionReason ? ` | rejected by the team: ${m.rejectionReason}` : ''
              return `- [${m.status}] ${m.name}: ${m.hypothesis}${result}${rejected}`
            })
            .join('\n')
        : '(None yet)'
    const factsBlock = formatActiveFactsBlock(activeFacts)
    const lessonsBlock = formatActiveLessonsBlock(activeLessons)

    const prompt = [
      `Target market: ${market.name} (${market.code}). Write in the language with code "${market.language}".`,
      `Ideal customer profile: ${market.icpSummary ?? '(not written down yet)'}`,
      input.focus?.trim() ? `Direction from the team for this batch: ${input.focus.trim()}` : null,
      `=== PRODUCT PROFILE (from the product website) ===\n${profile ?? '(No product profile yet: propose only what the other sources support and say in the rationale that the product claims are unverified.)'}`,
      brainHits.length > 0 ? `=== COMPANY KNOWLEDGE ===\n${brainHits.map((h) => `- ${h.title}: ${h.excerpt}`).join('\n')}` : null,
      factsBlock ? `=== CONFIRMED MARKET FACTS ===\n${factsBlock}` : null,
      lessonsBlock ? `=== MARKET LESSONS TO FOLLOW ===\n${lessonsBlock}` : null,
      `=== ANGLES ALREADY TRIED OR PLANNED IN THIS MARKET ===\n${existingSummary}`,
      `Propose ${count} distinct, testable messaging angles for this market.`,
    ]
      .filter(Boolean)
      .join('\n\n')

    const aiResult = await ctx.ai.text({
      model: MODEL,
      system: ANGLE_PROPOSAL_SYSTEM,
      prompt,
      output: { schema: ANGLE_PROPOSALS_SCHEMA },
      maxTokens: 2_500,
    })

    const drafts = parseAngleProposals(aiResult.json ?? safeJsonParse(aiResult.text), count)
    if (drafts.length === 0) {
      throw new OpenBaseError(502, 'invalid_answer', 'Could not generate usable angle proposals. Please try again.')
    }

    const existingNames = new Set(existingMessages.map((m) => m.name.toLowerCase()))
    const created = []
    for (const draft of drafts) {
      let uniqueName = draft.name
      if (existingNames.has(uniqueName.toLowerCase())) {
        let suffix = 2
        while (existingNames.has(`${draft.name} (${suffix})`.toLowerCase()) && suffix < 20) suffix += 1
        uniqueName = `${draft.name.slice(0, 150)} (${suffix})`
      }
      existingNames.add(uniqueName.toLowerCase())
      const rec = await ctx.db.collection('messages').insert({
        market: market.id,
        name: uniqueName,
        hypothesis: draft.hypothesis,
        icp: draft.icp,
        claims: draft.claims,
        objections: draft.objections,
        avoidPhrases: draft.avoidPhrases,
        origin: 'proposed',
        proposalRationale: draft.rationale,
        rejectionReason: null,
        status: 'draft',
        readers,
      })
      created.push(rec)
    }

    return {
      market: market.id,
      proposed: created,
      sourcesUsed: {
        hasProductProfile: Boolean(profile),
        brainHitsCount: brainHits.length,
        factsCount: activeFacts.length,
        lessonsCount: activeLessons.length,
      },
    }
  },
)

const reviewAngleProposal = defineAction(
  app,
  {
    effect: 'write',
    title: 'Review proposed angle',
    description: 'Accepts a draft messaging angle into testing or rejects it into stopped with an optional note.',
    input: {
      message: f.string({ required: true, maxLength: 100, label: 'Messaging angle' }),
      decision: f.enum(['accept', 'reject'] as const, { required: true, label: 'Decision' }),
      reason: f.string({ maxLength: 500, label: 'Optional note' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const msg = await ctx.db.collection('messages').get(recordIdOf(input.message))
    if (!msg) throw new OpenBaseError(404, 'not_found', 'Messaging angle not found.')
    if (msg.status !== 'draft') {
      throw new OpenBaseError(409, 'conflict', 'Only draft angles can be accepted or rejected as proposals.')
    }
    if (input.decision === 'accept') {
      const updated = await ctx.db.collection('messages').transition(msg.id, 'startTest')
      return { message: updated, decision: 'accepted' as const }
    }
    if (input.reason?.trim()) {
      await ctx.db.collection('messages').update(msg.id, { rejectionReason: input.reason.trim() })
    }
    const stopped = await ctx.db.collection('messages').transition(msg.id, 'stop')
    return { message: stopped, decision: 'rejected' as const }
  },
)

const recordOutcome = defineAction(
  app,
  {
    effect: 'write',
    title: 'Record channel outcome',
    description: 'Appends one channel outcome against a messaging angle in the outcomes journal.',
    input: {
      message: f.string({ required: true, maxLength: 200, label: 'Message id' }),
      channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
      kind: f.enum(OUTCOME_KINDS, { required: true, label: 'Outcome kind' }),
      note: f.string({ maxLength: 500, label: 'Note' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.app) await requireAllowedApp(ctx)
    else await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const messageId = recordIdOf(input.message)
    const msg = await ctx.db.collection('messages').get(messageId)
    if (!msg) throw new OpenBaseError(404, 'not_found', 'Messaging angle not found.')
    const entry = await ctx.db.collection('outcomes').insert({
      message: msg.id,
      channel: input.channel,
      kind: input.kind,
      units: 1,
      note: input.note?.trim() || null,
    })
    return { id: msg.id, outcomeId: entry.id }
  },
)


/**
 * Judges every angle in testing or scaling and keeps one open proposal per angle in step with the numbers.
 * It never changes an angle: a person accepts or dismisses each proposal. A dismissed verdict comes back
 * only after another minimum sample of sends, so the same advice does not return every day.
 */
async function evaluateMarkets(ctx: DbOnly, marketIds: readonly string[] | null) {
  const marketList = marketIds
    ? (await Promise.all(marketIds.map((id) => ctx.db.collection('markets').get(id)))).filter((m) => m !== null)
    : await ctx.db.collection('markets').list({ where: { status: 'active' }, limit: 200 })
  const marketById = new Map(marketList.map((m) => [m.id, m]))
  if (marketById.size === 0) return { evaluations: [], created: 0, updated: 0, withdrawn: 0 }

  const liveMessages = (
    await Promise.all(
      chunks([...marketById.keys()], IN_MAX).map((ids) =>
        ctx.db.collection('messages').list({ where: { market: { in: ids }, status: { in: ['testing', 'scaling'] } }, limit: 500 }),
      ),
    )
  ).flat()
  const messageIds = liveMessages.map((m) => m.id)
  const [counts, verdictRows] = await Promise.all([
    outcomeCounts(ctx.db, messageIds),
    Promise.all(
      chunks(messageIds, IN_MAX).map((ids) =>
        ctx.db.collection('angleVerdicts').list({ where: { message: { in: ids } }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 500 }),
      ),
    ).then((rows) => rows.flat()),
  ])

  const evaluations = []
  let created = 0
  let updated = 0
  let withdrawn = 0
  for (const msg of liveMessages) {
    const market = marketById.get(msg.market)
    if (!market) continue
    const result = evaluateAnglePerformance(counts.get(msg.id) ?? emptyCounts(), market.minSampleSends)
    const actionable = (result.verdict === 'scale' && msg.status === 'testing') || result.verdict === 'stop'
    const own = verdictRows.filter((v) => v.message === msg.id)
    const pending = own.find((v) => v.status === 'pending') ?? null
    const lastDismissed = own.find((v) => v.status === 'dismissed' && v.verdict === result.verdict) ?? null
    const snoozed = lastDismissed !== null && result.sent < lastDismissed.sent + result.minSampleSends
    const numbers = {
      verdict: result.verdict,
      rule: result.rule,
      reason: result.reason,
      sent: result.sent,
      replied: result.replied,
      positiveReplies: result.positiveReplies,
      meetings: result.meetings,
      bounced: result.bounced,
      unsubscribed: result.unsubscribed,
      minSampleSends: result.minSampleSends,
    }

    let proposalId: string | null = null
    if (actionable && !snoozed) {
      if (pending) {
        await ctx.db.collection('angleVerdicts').update(pending.id, numbers)
        proposalId = pending.id
        updated += 1
      } else {
        const proposal = await ctx.db.collection('angleVerdicts').insert({
          market: market.id,
          message: msg.id,
          ...numbers,
          status: 'pending',
          decidedBy: null,
          decisionNote: null,
        })
        proposalId = proposal.id
        created += 1
      }
    } else if (pending) {
      // The numbers no longer support the open advice; an undecided proposal is withdrawn, not kept stale.
      await ctx.db.collection('angleVerdicts').delete(pending.id)
      withdrawn += 1
    }

    evaluations.push({ angleId: msg.id, angleName: msg.name, marketId: market.id, marketCode: market.code, status: msg.status, proposalId, ...result })
  }
  return { evaluations, created, updated, withdrawn }
}

const evaluateAngles = defineAction(
  app,
  {
    effect: 'write',
    title: 'Evaluate messaging angles',
    description:
      'Counts sends, replies, interested replies and meetings per angle in testing or scaling and proposes scaling or stopping once the market minimum sample is reached. Angles are never changed here: a person accepts or dismisses each proposal.',
    input: {
      market: f.string({ maxLength: 100, label: 'Market' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const marketId = input.market ? recordIdOf(input.market) : null
    if (marketId && !(await ctx.db.collection('markets').get(marketId))) throw new OpenBaseError(404, 'not_found', 'Target market not found.')
    const result = await evaluateMarkets(ctx, marketId ? [marketId] : null)
    return {
      evaluatedCount: result.evaluations.length,
      createdProposalsCount: result.created,
      updatedProposalsCount: result.updated,
      withdrawnProposalsCount: result.withdrawn,
      evaluations: result.evaluations,
    }
  },
)

const decideAngleVerdict = defineAction(
  app,
  {
    effect: 'write',
    title: 'Decide angle proposal',
    description:
      'Accepts or dismisses a pending angle evaluation proposal. Accepting moves the angle to scaling or stopped; dismissing leaves it unchanged. Optionally captures a confirmed market lesson.',
    input: {
      verdict: f.string({ required: true, maxLength: 100, label: 'Proposal id' }),
      decision: f.enum(['accept', 'dismiss'] as const, { required: true, label: 'Decision' }),
      note: f.string({ maxLength: 500, label: 'Decision note' }),
      lessonText: f.text({ maxLength: 500, label: 'Optional lesson to remember for this market' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const proposal = await ctx.db.collection('angleVerdicts').get(recordIdOf(input.verdict))
    if (!proposal) throw new OpenBaseError(404, 'not_found', 'Evaluation proposal not found.')
    if (proposal.status !== 'pending') {
      throw new OpenBaseError(409, 'conflict', 'This evaluation proposal has already been decided.')
    }

    const msg = await ctx.db.collection('messages').get(proposal.message)
    if (!msg) throw new OpenBaseError(404, 'not_found', 'Messaging angle not found.')

    if (input.lessonText?.trim() && !isSafeLessonText(input.lessonText.trim())) {
      throw new OpenBaseError(400, 'invalid', 'Lessons must be plain language without links, email addresses or technical identifiers.')
    }

    let updatedMessage = msg
    if (input.decision === 'accept') {
      if (proposal.verdict === 'scale' && msg.status === 'testing') {
        updatedMessage = await ctx.db.collection('messages').transition(msg.id, 'scale')
      } else if (proposal.verdict === 'stop' && msg.status !== 'stopped') {
        updatedMessage = await ctx.db.collection('messages').transition(msg.id, 'stop')
      } else {
        throw new OpenBaseError(409, 'conflict', 'The angle changed since this proposal was made. Evaluate again.')
      }
    }
    const updatedVerdict = await ctx.db.collection('angleVerdicts').update(proposal.id, {
      status: input.decision === 'accept' ? 'accepted' : 'dismissed',
      decidedBy: ctx.user.id,
      decisionNote: input.note?.trim() || null,
    })

    let createdLesson = null
    if (input.lessonText?.trim()) {
      const existingLessons = await ctx.db.collection('marketLessons').list({ where: { market: proposal.market }, limit: 200 })
      const nextNumber = existingLessons.reduce((max, l) => Math.max(max, l.number), 0) + 1
      const readers = await workspaceReaders(ctx)
      const draftLesson = await ctx.db.collection('marketLessons').insert({
        market: proposal.market,
        number: nextNumber,
        text: input.lessonText.trim(),
        appliesTo: null,
        kind: 'messaging',
        source: 'outcome',
        sourceMessage: msg.id,
        status: 'proposed',
        recordedBy: ctx.user.id,
        readers,
      })
      createdLesson = await ctx.db.collection('marketLessons').transition(draftLesson.id, 'confirmLesson')
      await syncMarketLessonsBlock(ctx, proposal.market)
    }

    return { verdict: updatedVerdict, message: updatedMessage, lesson: createdLesson }
  },
)

const addMarketFact = defineAction(
  app,
  {
    effect: 'write',
    title: 'Add market fact',
    description: 'Records a factual answer or confirmed market truth for a target market and syncs active facts onto market@1.',
    input: {
      market: f.string({ required: true, maxLength: 100, label: 'Market' }),
      question: f.string({ required: true, maxLength: 500, label: 'Topic or question' }),
      answer: f.text({ required: true, maxLength: 2_000, label: 'Confirmed fact' }),
      source: f.enum(FACT_SOURCES, { label: 'Source' }),
      confirmNow: f.boolean({ label: 'Make active immediately' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const market = await ctx.db.collection('markets').get(recordIdOf(input.market))
    if (!market) throw new OpenBaseError(404, 'not_found', 'Target market not found.')
    const question = input.question.trim()
    const answer = input.answer.trim()
    if (!question || !answer) throw new OpenBaseError(400, 'invalid', 'Both topic/question and confirmed fact are required.')

    const readers = await workspaceReaders(ctx)
    const inserted = await ctx.db.collection('marketFacts').insert({
      market: market.id,
      question,
      answer,
      source: input.source ?? 'person',
      status: 'proposed',
      recordedBy: ctx.user.id,
      readers,
    })

    const shouldConfirm = input.confirmNow !== false
    const fact = shouldConfirm ? await ctx.db.collection('marketFacts').transition(inserted.id, 'confirmFact') : inserted
    if (shouldConfirm) await syncMarketFactsBlock(ctx, market.id)
    return { fact }
  },
)

const setMarketFactStatus = defineAction(
  app,
  {
    effect: 'write',
    title: 'Update market fact status',
    description: 'Confirms a proposed market fact into active use for drafters, or retires an outdated fact.',
    input: {
      fact: f.string({ required: true, maxLength: 100, label: 'Fact id' }),
      status: f.enum(['active', 'retired'] as const, { required: true, label: 'Status' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const existing = await ctx.db.collection('marketFacts').get(recordIdOf(input.fact))
    if (!existing) throw new OpenBaseError(404, 'not_found', 'Market fact not found.')
    if (existing.status === input.status) {
      return { fact: existing }
    }
    const transition = input.status === 'active' ? 'confirmFact' : 'retireFact'
    const updated = await ctx.db.collection('marketFacts').transition(existing.id, transition)
    await syncMarketFactsBlock(ctx, existing.market)
    return { fact: updated }
  },
)

const addMarketLesson = defineAction(
  app,
  {
    effect: 'write',
    title: 'Add market lesson',
    description: 'Records a reusable go-to-market lesson for a target market and syncs active lessons onto market@1.',
    input: {
      market: f.string({ required: true, maxLength: 100, label: 'Market' }),
      text: f.text({ required: true, maxLength: 500, label: 'Lesson' }),
      appliesTo: f.string({ maxLength: 200, label: 'Applies to' }),
      kind: f.enum(LESSON_KINDS, { label: 'Category' }),
      source: f.enum(LESSON_SOURCES, { label: 'Source' }),
      sourceMessage: f.string({ maxLength: 100, label: 'Related angle' }),
      confirmNow: f.boolean({ label: 'Make active immediately' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const market = await ctx.db.collection('markets').get(recordIdOf(input.market))
    if (!market) throw new OpenBaseError(404, 'not_found', 'Target market not found.')
    const text = input.text.trim()
    const appliesTo = input.appliesTo?.trim() || null
    if (text.length < 5) throw new OpenBaseError(400, 'invalid', 'Write a clear sentence for the lesson.')
    if (!isSafeLessonText(text) || (appliesTo && !isSafeLessonText(appliesTo))) {
      throw new OpenBaseError(400, 'invalid', 'Lessons must be plain language without links, email addresses or technical identifiers.')
    }

    const sourceMessageId = input.sourceMessage ? recordIdOf(input.sourceMessage) : null
    if (sourceMessageId) {
      const msg = await ctx.db.collection('messages').get(sourceMessageId)
      if (!msg) throw new OpenBaseError(404, 'not_found', 'Related messaging angle not found.')
    }

    const [existingLessons, readers] = await Promise.all([
      ctx.db.collection('marketLessons').list({ where: { market: market.id }, limit: 200 }),
      workspaceReaders(ctx),
    ])
    const nextNumber = existingLessons.reduce((max, l) => Math.max(max, l.number), 0) + 1
    const inserted = await ctx.db.collection('marketLessons').insert({
      market: market.id,
      number: nextNumber,
      text,
      appliesTo,
      kind: input.kind ?? 'messaging',
      source: input.source ?? 'person',
      sourceMessage: sourceMessageId,
      status: 'proposed',
      recordedBy: ctx.user.id,
      readers,
    })

    const shouldConfirm = input.confirmNow !== false
    const lesson = shouldConfirm ? await ctx.db.collection('marketLessons').transition(inserted.id, 'confirmLesson') : inserted
    if (shouldConfirm) await syncMarketLessonsBlock(ctx, market.id)
    return { lesson }
  },
)

const setMarketLessonStatus = defineAction(
  app,
  {
    effect: 'write',
    title: 'Update market lesson status',
    description: 'Confirms a proposed market lesson into active use for drafters, or retires an outdated lesson.',
    input: {
      lesson: f.string({ required: true, maxLength: 100, label: 'Lesson id' }),
      status: f.enum(['active', 'retired'] as const, { required: true, label: 'Status' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const existing = await ctx.db.collection('marketLessons').get(recordIdOf(input.lesson))
    if (!existing) throw new OpenBaseError(404, 'not_found', 'Market lesson not found.')
    if (existing.status === input.status) {
      return { lesson: existing }
    }
    const transition = input.status === 'active' ? 'confirmLesson' : 'retireLesson'
    const updated = await ctx.db.collection('marketLessons').transition(existing.id, transition)
    await syncMarketLessonsBlock(ctx, existing.market)
    return { lesson: updated }
  },
)

const proposeLessonsFromOutcomes = defineAction(
  app,
  {
    effect: 'write',
    reversible: true,
    title: 'Propose lessons from outcomes',
    description:
      'Reviews outcomes journal data and notes for a target market and proposes candidate lessons in status proposed for a strategist to confirm or retire.',
    input: {
      market: f.string({ required: true, maxLength: 100, label: 'Market' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const market = await ctx.db.collection('markets').get(recordIdOf(input.market))
    if (!market) throw new OpenBaseError(404, 'not_found', 'Target market not found.')

    const [angleList, existingLessons, readers] = await Promise.all([
      ctx.db.collection('messages').list({ where: { market: market.id }, limit: 200 }),
      ctx.db.collection('marketLessons').list({ where: { market: market.id }, limit: 200 }),
      workspaceReaders(ctx),
    ])
    const angleIds = angleList.map((a) => a.id)
    const [counts, notedOutcomes] = await Promise.all([
      outcomeCounts(ctx.db, angleIds),
      Promise.all(
        chunks(angleIds, IN_MAX).map((ids) =>
          ctx.db.collection('outcomes').list({ where: { message: { in: ids }, note: { empty: false } }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 }),
        ),
      ).then((rows) => rows.flat()),
    ])
    const hasEvidence = notedOutcomes.length > 0 || [...counts.values()].some((c) => c.sent > 0)
    if (!hasEvidence) return { market: market.id, proposed: [] }

    const angleSummaries = angleList.map((a) => {
      const e = evaluateAnglePerformance(counts.get(a.id) ?? emptyCounts(), market.minSampleSends)
      const notes = notedOutcomes
        .filter((o) => o.message === a.id)
        .slice(0, 10)
        .map((o) => `[${o.kind}] ${o.note}`)
      return `Angle "${a.name}" (${a.status}): ${a.hypothesis} | ${e.sent} sent, ${e.replied} replies, ${e.interested} interested, ${e.meetings} meetings, ${e.bounced} bounced, ${e.unsubscribed} unsubscribed | judged: ${e.reason} | notes: ${notes.join('; ') || 'none'}`
    })

    const existingText =
      existingLessons.length > 0
        ? existingLessons.map((l) => `#${l.number} [${l.status}] ${l.text}`).join('\n')
        : '(none)'

    const aiResult = await ctx.ai.text({
      model: MODEL,
      system: OUTCOME_LESSON_SYSTEM,
      prompt: [
        `Market: ${market.name} (${market.code})`,
        `=== ANGLE OUTCOMES ===\n${angleSummaries.join('\n')}`,
        `=== EXISTING LESSONS ===\n${existingText}`,
        'Propose up to 3 concrete, reusable lessons supported by the outcomes above.',
      ].join('\n\n'),
      output: { schema: OUTCOME_LESSON_SCHEMA },
      maxTokens: 1_000,
    })

    const drafts = parseProposedLessons(aiResult.json ?? safeJsonParse(aiResult.text), 3)
    const existingNormalized = new Set(existingLessons.map((l) => l.text.trim().toLowerCase()))
    let nextNumber = existingLessons.reduce((max, l) => Math.max(max, l.number), 0)
    const created = []

    for (const draft of drafts) {
      if (existingNormalized.has(draft.text.toLowerCase())) continue
      nextNumber += 1
      existingNormalized.add(draft.text.toLowerCase())
      const rec = await ctx.db.collection('marketLessons').insert({
        market: market.id,
        number: nextNumber,
        text: draft.text,
        appliesTo: draft.appliesTo,
        kind: draft.kind,
        source: 'outcome',
        sourceMessage: null,
        status: 'proposed',
        recordedBy: ctx.user.id,
        readers,
      })
      created.push(rec)
    }

    return { market: market.id, proposed: created }
  },
)

const getMarketBriefing = defineAction(
  app,
  {
    effect: 'write',
    title: 'Get market briefing',
    description:
      'Returns what a writer needs for a market: the product profile researched from the product website, the active confirmed facts and the active lessons. A missing or old profile is researched in the background; the answer says so.',
    input: {
      market: f.string({ required: true, maxLength: 200, label: 'Market' }),
      ensureProfile: f.boolean({ label: 'Research a missing or old product profile in the background' }),
    },
  },
  async (input, ctx) => {
    await requireAllowedApp(ctx)
    const { market, product } = await linkedProductOf(ctx, recordIdOf(input.market))
    const mayResearch = Boolean(ctx.user.app) || (await isStrategistOrAdmin(ctx.user.role, ctx.access))

    let profileStatus: 'missing' | 'researching' | 'ready' | 'failed' = 'missing'
    if (product) {
      profileStatus = product.profileStatus === 'empty' ? 'failed' : product.profileStatus
      const wanted = input.ensureProfile !== false && mayResearch
      const needsWork = product.profileStatus !== 'ready' || isStale(product.profileUpdatedAt)
      // A run that has been "researching" for an hour ended without a word; ask again.
      const running = product.profileStatus === 'researching' && Date.now() - new Date(product.updatedAt).getTime() < 3_600_000
      if (wanted && needsWork && !running) {
        if (product.profileStatus !== 'ready') await ctx.db.collection('products').update(product.id, { profileStatus: 'researching' })
        await scheduleResearch(ctx, product.id)
        if (product.profileStatus !== 'ready') profileStatus = 'researching'
      }
    }

    const [activeFacts, activeLessons] = await Promise.all([
      ctx.db.collection('marketFacts').list({ where: { market: market.id, status: 'active' }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 }),
      ctx.db.collection('marketLessons').list({ where: { market: market.id, status: 'active' }, orderBy: { field: 'number', direction: 'asc' }, limit: 100 }),
    ])
    const facts = activeFacts.map((item) => ({ id: item.id, question: item.question, answer: item.answer, source: item.source }))
    const lessons = activeLessons.map((item) => ({ id: item.id, number: item.number, text: item.text, appliesTo: item.appliesTo ?? null, kind: item.kind }))
    const ready = product?.profileStatus === 'ready'

    return {
      id: market.id,
      code: market.code,
      name: market.name,
      language: market.language,
      icpSummary: market.icpSummary ?? null,
      productName: product?.name ?? market.product ?? null,
      productUrl: product?.website ?? market.productUrl ?? null,
      productProfileStatus: profileStatus,
      productProfile: ready ? (product?.profile ?? null) : null,
      productProfileUpdatedAt: ready ? (product?.profileUpdatedAt ?? null) : null,
      productProfileGaps: ready ? (product?.profileGaps ?? null) : null,
      facts,
      lessons,
      factsBlock: formatActiveFactsBlock(facts),
      lessonsBlock: formatActiveLessonsBlock(lessons),
    }
  },
)

const setBudget = defineAction(
  app,
  {
    effect: 'write',
    title: 'Set channel budget',
    description: 'Creates or updates a channel budget allocation for a market and period.',
    input: {
      market: f.string({ required: true, maxLength: 100, label: 'Market id' }),
      channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
      period: f.string({ required: true, maxLength: 24, label: 'Period' }),
      plannedAmount: f.number({ required: true, min: 0, label: 'Planned budget' }),
      currency: f.string({ maxLength: 8, label: 'Currency' }),
      notes: f.text({ maxLength: 1_000, label: 'Notes' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const marketId = recordIdOf(input.market)
    const market = await ctx.db.collection('markets').get(marketId)
    if (!market) throw new OpenBaseError(404, 'not_found', 'Target market not found.')
    const period = input.period.trim().toUpperCase()
    const [existing] = await ctx.db.collection('budgets').list({ where: { market: market.id, channel: input.channel, period }, limit: 1 })
    const currency = (input.currency?.trim() || market.currency || 'USD').toUpperCase()
    if (existing) {
      if (existing.status === 'closed') throw new OpenBaseError(409, 'conflict', 'Closed budgets cannot be modified.')
      const updated = await ctx.db.collection('budgets').update(existing.id, {
        plannedAmount: input.plannedAmount,
        currency,
        notes: input.notes?.trim() || null,
      })
      return { budget: updated, created: false }
    }
    const created = await ctx.db.collection('budgets').insert({
      market: market.id,
      channel: input.channel,
      period,
      plannedAmount: input.plannedAmount,
      currency,
      notes: input.notes?.trim() || null,
      status: 'planned',
    })
    return { budget: created, created: true }
  },
)

const logReview = defineAction(
  app,
  {
    effect: 'write',
    title: 'Log weekly GTM review',
    description: 'Records the weekly GTM council review with capital allocation and messaging decisions.',
    input: {
      week: f.string({ required: true, maxLength: 20, label: 'ISO week' }),
      summary: f.text({ required: true, maxLength: 4_000, label: 'Performance summary' }),
      decisions: f.text({ required: true, maxLength: 4_000, label: 'Decisions' }),
      topMessage: f.string({ maxLength: 100, label: 'Winning angle id' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const week = input.week.trim().toUpperCase()
    const topMessage = input.topMessage ? recordIdOf(input.topMessage) : null
    const [existing] = await ctx.db.collection('reviews').list({ where: { week }, limit: 1 })
    if (existing) {
      const updated = await ctx.db.collection('reviews').update(existing.id, {
        summary: input.summary.trim(),
        decisions: input.decisions.trim(),
        topMessage,
      })
      return { review: updated, created: false }
    }
    const created = await ctx.db.collection('reviews').insert({
      week,
      summary: input.summary.trim(),
      decisions: input.decisions.trim(),
      topMessage,
      author: ctx.user.id,
    })
    return { review: created, created: true }
  },
)

const grantApps = defineAction(
  app,
  {
    effect: 'write',
    title: 'Authorize GTM apps',
    description: 'Grants workspace GTM apps background read access to markets, products, angles, facts and lessons, and permission to report outcomes or fetch market briefings.',
    input: {
      callers: f.apps({ label: 'Apps allowed to report outcomes and fetch briefings' }),
      readers: f.apps({ label: 'Apps allowed to read markets, products and angles' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.role !== 'admin') throw new OpenBaseError(403, 'forbidden', 'Only a workspace admin may grant background app permissions.')
    const callers = input.callers ?? []
    const readers = input.readers ?? []
    const [existing] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
    const integration = existing
      ? await ctx.db.collection('integrations').update(existing.id, { callers, readers })
      : await ctx.db.collection('integrations').insert({ scope: 'workspace', callers, readers })
    const [allMarkets, allMessages, allProducts, allFacts, allLessons] = await Promise.all([
      ctx.db.collection('markets').list({ limit: 200 }),
      ctx.db.collection('messages').list({ limit: 500 }),
      ctx.db.collection('products').list({ limit: 200 }),
      ctx.db.collection('marketFacts').list({ limit: 500 }),
      ctx.db.collection('marketLessons').list({ limit: 500 }),
    ])
    await Promise.all([
      ...allMarkets.map((m) => ctx.db.collection('markets').update(m.id, { readers })),
      ...allMessages.map((m) => ctx.db.collection('messages').update(m.id, { readers })),
      ...allProducts.map((p) => ctx.db.collection('products').update(p.id, { readers })),
      ...allFacts.map((fact) => ctx.db.collection('marketFacts').update(fact.id, { readers })),
      ...allLessons.map((lesson) => ctx.db.collection('marketLessons').update(lesson.id, { readers })),
    ])
    return { integration, updatedMarkets: allMarkets.length, updatedMessages: allMessages.length }
  },
)

const cockpitSummary = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Returns active markets, products, messaging conversion metrics derived from the outcomes journal, sample-gated evaluation recommendations, pending verdict proposals, active facts/lessons counts and approved budgets.',
    input: {
      marketCode: f.string({ maxLength: 24, label: 'Optional market code filter' }),
    },
  },
  async (input, ctx) => {
    const codeFilter = input.marketCode?.trim().toUpperCase()
    const [
      marketList,
      messageList,
      budgetList,
      appList,
      integrationList,
      productList,
      pendingVerdicts,
      activeFacts,
      activeLessons,
    ] = await Promise.all([
      ctx.db.collection('markets').list({ ...(codeFilter ? { where: { code: codeFilter } } : {}), limit: 100 }),
      ctx.db.collection('messages').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 500 }),
      ctx.db.collection('budgets').list({ limit: 200 }),
      ctx.apps.list(),
      ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 }),
      ctx.db.collection('products').list({ limit: 100 }),
      ctx.db.collection('angleVerdicts').list({ where: { status: 'pending' }, limit: 100 }),
      ctx.db.collection('marketFacts').list({ where: { status: 'active' }, limit: 500 }),
      ctx.db.collection('marketLessons').list({ where: { status: 'active' }, limit: 500 }),
    ])

    const marketById = new Map(marketList.map((m) => [m.id, m]))
    const filteredMessages = messageList.filter((m) => marketById.has(m.market))
    const statsByMessage = await outcomeCounts(ctx.db, filteredMessages.map((m) => m.id))

    const angles = filteredMessages.map((m) => {
      const market = marketById.get(m.market)
      const evalResult = evaluateAnglePerformance(statsByMessage.get(m.id) ?? emptyCounts(), market?.minSampleSends)
      return {
        id: m.id,
        market: m.market,
        name: m.name,
        status: m.status,
        origin: m.origin ?? 'manual',
        sent: evalResult.sent,
        replied: evalResult.replied,
        positiveReplies: evalResult.positiveReplies,
        meetings: evalResult.meetings,
        won: evalResult.won,
        bounced: evalResult.bounced,
        unsubscribed: evalResult.unsubscribed,
        interested: evalResult.interested,
        replyRatePct: evalResult.replyRatePct,
        interestedRatePct: evalResult.interestedRatePct,
        sampleReady: evalResult.sampleReady,
        minSampleSends: evalResult.minSampleSends,
        recommendation: evalResult.verdict,
        recommendationReason: evalResult.reason,
      }
    })

    const recommendations = angles
      .filter(
        (a) =>
          (a.recommendation === 'scale' && a.status === 'testing') ||
          (a.recommendation === 'stop' && (a.status === 'testing' || a.status === 'scaling')),
      )
      .map((a) => ({
        angleId: a.id,
        angleName: a.name,
        action: a.recommendation,
        summary: a.recommendationReason,
      }))

    const filteredPendingVerdicts = pendingVerdicts
      .filter((v) => marketById.has(v.market))
      .map((v) => ({
        ...v,
        marketCode: marketById.get(v.market)?.code ?? '',
        angleName: filteredMessages.find((m) => m.id === v.message)?.name ?? '',
      }))

    const approvedBudgetTotal = budgetList
      .filter((b) => marketById.has(b.market) && b.status === 'approved')
      .reduce((acc, b) => acc + b.plannedAmount, 0)
    const plannedBudgetTotal = budgetList
      .filter((b) => marketById.has(b.market) && b.status === 'planned')
      .reduce((acc, b) => acc + b.plannedAmount, 0)

    return {
      markets: marketList,
      products: productList,
      angles,
      recommendations,
      pendingVerdicts: filteredPendingVerdicts,
      proposedAnglesCount: filteredMessages.filter((m) => m.status === 'draft' && m.origin === 'proposed').length,
      activeFactsCount: activeFacts.filter((fItem) => marketById.has(fItem.market)).length,
      activeLessonsCount: activeLessons.filter((lItem) => marketById.has(lItem.market)).length,
      approvedBudgetTotal,
      plannedBudgetTotal,
      installedApps: appList.map((a) => ({ id: a.id, name: a.name, asks: a.asks })),
      grants: { callers: integrationList[0]?.callers ?? [], readers: integrationList[0]?.readers ?? [] },
      _widget: widget('cockpit', { marketCode: codeFilter ?? null }),
    }
  },
)

const researchInBackground = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Researches a product website that is new, changed or asked for by a writer, without making anyone wait.',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data as { product?: unknown } | null
    if (typeof data?.product !== 'string') return
    try {
      await runProductResearch(ctx, data.product)
    } catch {
      // runProductResearch already recorded the failure on the product for people to see.
    }
  },
)

const evaluateDaily = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '06:30' },
    as: 'app',
    description: 'Judges the angles of every active market each morning, so proposals to scale or stop are waiting when the team starts.',
  },
  async (_event, ctx) => {
    await evaluateMarkets(ctx, null)
  },
)

const syncFactMarket = defineTrigger(
  app,
  {
    on: { collection: 'marketFacts', event: 'transition' },
    as: 'app',
    description: 'Keeps markets.activeFacts synced when a market fact is confirmed or retired.',
  },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const fact = await ctx.db.collection('marketFacts').get(event.recordId)
    if (!fact) return
    await syncMarketFactsBlock(ctx, fact.market)
  },
)

const syncLessonMarket = defineTrigger(
  app,
  {
    on: { collection: 'marketLessons', event: 'transition' },
    as: 'app',
    description: 'Keeps markets.activeLessons synced when a market lesson is confirmed or retired.',
  },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const lesson = await ctx.db.collection('marketLessons').get(event.recordId)
    if (!lesson) return
    await syncMarketLessonsBlock(ctx, lesson.market)
  },
)

export const actions = {
  upsertProduct,
  researchProduct,
  upsertMarket,
  linkMarketProduct,
  createMessage,
  updateMessage,
  proposeAngles,
  reviewAngleProposal,
  recordOutcome,
  evaluateAngles,
  decideAngleVerdict,
  addMarketFact,
  setMarketFactStatus,
  addMarketLesson,
  setMarketLessonStatus,
  proposeLessonsFromOutcomes,
  getMarketBriefing,
  setBudget,
  logReview,
  grantApps,
  cockpitSummary,
}

export const triggers = {
  researchInBackground,
  evaluateDaily,
  syncFactMarket,
  syncLessonMarket,
}

export default createWorker(app, { actions, triggers })
