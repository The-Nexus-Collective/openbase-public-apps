import { f, type RecordOf, type Where } from '@openbase/app-sdk'
import {
  type ActionContext,
  createWorker,
  defineAction,
  defineTrigger,
  OpenBaseError,
  widget,
  type AccessClient,
} from '@openbase/app-sdk/server'
import app, { CREATOR_CHANNELS, CREATOR_KINDS, MODEL } from '../openbase.app'
import { CREATORS_HINT_MESSAGES, type CreatorsHintCode, type LocalizedHint } from '../shared/crm-strings'

type AppCollections = (typeof app)['collections']
type CreatorsCtx = ActionContext<AppCollections>
type SyncCtx = Pick<CreatorsCtx, 'db' | 'formats'>

const SCAN_PAGE_SIZE = 200
const SCAN_MAX_PAGES = 100
const DEFAULT_REF_RECONCILE_BATCH = 50

type RawFormatsBridge = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: string; result?: unknown }>
  get: (ref: string) => Promise<Record<string, unknown> | null>
  list: (
    format: string,
    query?: { limit?: number; cursor?: string; where?: Record<string, unknown>; state?: string },
  ) => Promise<{ items: Array<Record<string, unknown>>; next: string | null }>
  changes: (
    format: string,
    query?: { cursor?: string; limit?: number },
  ) => Promise<{ items: Array<Record<string, unknown>>; cursor: string; more: boolean }>
}

function isAmbiguousPersonConflict(err: unknown): boolean {
  if (!(err instanceof OpenBaseError) || err.code !== 'conflict') return false
  if (err.details?.reason === 'ambiguous') return true
  if (err.issues?.some((issue) => issue.toLowerCase().includes('ambiguous'))) return true
  return err.message.toLowerCase().includes('ambiguous')
}

async function callContract<T = Record<string, unknown>>(
  formats: unknown,
  contract: string,
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<T | null> {
  const bridge = formats as RawFormatsBridge
  const res = await bridge.call(contract, action, input, options)
  if (res.status === 'none') return null
  return (res.result ?? null) as T | null
}

async function callContractStatus<T = Record<string, unknown>>(
  formats: unknown,
  contract: string,
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<{ status: 'none' } | { status: 'forbidden' } | { status: 'ok'; result: T | null }> {
  const bridge = formats as RawFormatsBridge
  try {
    const res = await bridge.call(contract, action, input, options)
    if (res.status === 'none') return { status: 'none' }
    return { status: 'ok', result: (res.result ?? null) as T | null }
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'forbidden') return { status: 'forbidden' }
    throw err
  }
}

async function listContractWhere(
  formats: unknown,
  contract: string,
  where: Record<string, unknown>,
  limit = 100,
): Promise<Array<Record<string, unknown>>> {
  const bridge = formats as RawFormatsBridge
  const res = await bridge.list(contract, { where, limit })
  return res.items ?? []
}

async function scanCollection<K extends keyof AppCollections & string>(
  db: CreatorsCtx['db'],
  collection: K,
  where?: Where,
): Promise<RecordOf<AppCollections[K]>[]> {
  const items: RecordOf<AppCollections[K]>[] = []
  let after: string | undefined
  for (let page = 0; page < SCAN_MAX_PAGES; page++) {
    const res = await db.collection(collection).window({
      ...(where ? { where } : {}),
      limit: SCAN_PAGE_SIZE,
      ...(after ? { after } : {}),
    })
    items.push(...(res.items as RecordOf<AppCollections[K]>[]))
    if (!res.hasAfter || !res.after) break
    after = res.after
  }
  return items
}

async function ensureSyncState(
  db: CreatorsCtx['db'],
  scope: 'deal_v2' | 'person_erasure',
  patch?: { cursor?: string | null; lastReconciledAt?: string | null; lastError?: string | null },
) {
  const [existing] = await db.collection('syncState').list({ where: { scope }, limit: 1 })
  if (existing) {
    if (!patch) return existing
    return db.collection('syncState').update(existing.id, {
      ...(patch.cursor !== undefined ? { cursor: patch.cursor } : {}),
      ...(patch.lastReconciledAt !== undefined ? { lastReconciledAt: patch.lastReconciledAt } : {}),
      ...(patch.lastError !== undefined ? { lastError: patch.lastError } : {}),
    })
  }
  return db.collection('syncState').insert({
    scope,
    cursor: patch?.cursor ?? null,
    lastReconciledAt: patch?.lastReconciledAt ?? null,
    lastError: patch?.lastError ?? null,
  })
}

async function loadWonStageKeys(
  formats: unknown,
): Promise<{ status: 'ok' | 'none' | 'forbidden'; wonStageKeys: Set<string> }> {
  const wonStageKeys = new Set<string>()
  try {
    const res = await callContractStatus<{ stages?: Array<{ pipeline?: string; key?: string; kind?: string }> }>(
      formats,
      'deal@2',
      'pipelines',
      {},
    )
    if (res.status === 'none') return { status: 'none', wonStageKeys }
    if (res.status === 'forbidden') return { status: 'forbidden', wonStageKeys }
    for (const s of res.result?.stages ?? []) {
      if (s.kind === 'won' && typeof s.pipeline === 'string' && typeof s.key === 'string') {
        wonStageKeys.add(`${s.pipeline}:${s.key}`)
      }
    }
    return { status: 'ok', wonStageKeys }
  } catch {
    return { status: 'ok', wonStageKeys }
  }
}

function isDealWon(deal: Record<string, unknown>, wonStageKeys?: Set<string>): boolean {
  if (deal.state === 'won') return true
  if (deal.state === 'open' || deal.state === 'lost') return false
  const pipeline = typeof deal.pipeline === 'string' ? deal.pipeline : ''
  const stage = typeof deal.stage === 'string' ? deal.stage : ''
  if (wonStageKeys && wonStageKeys.size > 0) {
    return wonStageKeys.has(`${pipeline}:${stage}`)
  }
  return stage === 'won'
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

function normalizeReferralCode(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}

function safeKey(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 140)
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
  try {
    return JSON.parse(cleaned) as T
  } catch {
    return fallback
  }
}

function hasSponsorDisclosure(caption: string): boolean {
  return /(#ad\b|#sponsored\b|#anzeige\b|#werbung\b|paid partnership|sponsored by)/i.test(caption)
}

async function requirePartnerManagerOrAdmin(userRole: string, access: AccessClient): Promise<void> {
  if (userRole === 'admin' || userRole === 'server') return
  const me = await access.me()
  if (me.isAdmin || me.roles.includes('partnerManager')) return
  throw new OpenBaseError(403, 'forbidden', 'Only Partner & Creator Managers or workspace admins can run this action.')
}

function requireAdminOnly(userRole: string): void {
  if (userRole !== 'admin') {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins can configure portal referral settings and webhooks.')
  }
}

const configureCreators = defineAction(
  app,
  {
    effect: 'write',
    description: 'Configures the creator referral landing base URL, default commission rate and referral attribution webhook (admin only).',
    input: {
      referralBaseUrl: f.string({ required: true, maxLength: 500, label: 'Referral landing base URL' }),
      defaultCommissionBps: f.number({ min: 0, max: 5_000, integer: true, label: 'Default referral commission (bps, e.g. 1000 = 10%)' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)
    const [existing] = await ctx.db.collection('portalConfig').list({ limit: 1 })

    let referralHookId = existing?.referralHookId ?? null
    let referralHookUrl = existing?.referralHookUrl ?? null
    const existingHook = (await ctx.hooks.list({ target: 'referrals' }))[0]
    if (!existingHook || !referralHookUrl) {
      if (existingHook) await ctx.hooks.revoke(existingHook.id)
      const created = await ctx.hooks.create({
        action: 'handleReferralWebhook',
        target: 'referrals',
        name: 'Creator UTM & Referral Attribution',
      })
      referralHookId = created.hook.id
      referralHookUrl = created.url
    }

    const patch = {
      referralBaseUrl: input.referralBaseUrl.trim().replace(/\/$/, ''),
      defaultCommissionBps: input.defaultCommissionBps ?? existing?.defaultCommissionBps ?? 1_000,
      referralHookId,
      referralHookUrl,
    }
    if (existing) {
      await ctx.db.collection('portalConfig').update(existing.id, patch)
    } else {
      await ctx.db.collection('portalConfig').insert(patch)
    }

    return {
      configured: true,
      referralHookUrl: referralHookUrl!,
      defaultCommissionBps: patch.defaultCommissionBps,
    }
  },
)

const enrollCreator = defineAction(
  app,
  {
    effect: 'write',
    description: 'Enrolls a UGC creator, referral affiliate or customer advocate with a unique referral UTM code.',
    input: {
      name: f.string({ required: true, maxLength: 160, label: 'Creator or advocate name' }),
      email: f.string({ required: true, maxLength: 254, label: 'Email address' }),
      handle: f.string({ maxLength: 120, label: 'Social handle / channel slug' }),
      channel: f.enum(CREATOR_CHANNELS, { required: true, label: 'Primary channel' }),
      kind: f.enum(CREATOR_KINDS, { required: true, label: 'Partner type' }),
      referralCode: f.string({ maxLength: 80, label: 'Custom referral UTM code' }),
      accountRef: f.string({ maxLength: 300, label: 'Legacy Pipeline customer account ref (account@1)' }),
      organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref (organization@1)' }),
      targetAccountRef: f.string({ maxLength: 300, label: 'Pipeline target account ref (target-account@1)' }),
      personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref (person@1)' }),
    },
  },
  async (input, ctx) => {
    await requirePartnerManagerOrAdmin(ctx.user.role, ctx.access)
    const email = normalizeEmail(input.email)
    if (!email.includes('@')) throw new OpenBaseError(400, 'invalid_email', 'Provide a valid email address.')

    const baseCode = normalizeReferralCode(input.referralCode || input.handle || input.name)
    const referralCode = baseCode || `partner-${Date.now().toString(36)}`

    const [existing] = await ctx.db.collection('creators').list({ where: { email }, limit: 1 })
    if (existing) {
      const updated = await ctx.db.collection('creators').update(existing.id, {
        name: input.name.trim(),
        handle: input.handle ?? existing.handle ?? null,
        channel: input.channel,
        kind: input.kind,
        accountRef: input.accountRef ?? existing.accountRef ?? null,
        organizationRef: input.organizationRef ?? existing.organizationRef ?? null,
        targetAccountRef: input.targetAccountRef ?? existing.targetAccountRef ?? null,
        personRef: input.personRef ?? existing.personRef ?? null,
      })
      return { creator: updated, created: false }
    }

    const creator = await ctx.db.collection('creators').insert({
      name: input.name.trim(),
      email,
      handle: input.handle ?? null,
      channel: input.channel,
      kind: input.kind,
      accountRef: input.accountRef ?? null,
      organizationRef: input.organizationRef ?? null,
      targetAccountRef: input.targetAccountRef ?? null,
      personRef: input.personRef ?? null,
      dealRef: null,
      referralCode,
      status: 'invited',
    })

    return { creator, created: true }
  },
)

const issueCreatorPortalToken = defineAction(
  app,
  {
    effect: 'write',
    server: true,
    description: 'Mints a 30-day external Creator Portal session token without consuming a workspace member seat.',
    input: {
      creatorId: f.string({ required: true, maxLength: 120, label: 'Creator ID' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.role !== 'server') {
      throw new OpenBaseError(403, 'forbidden', 'Portal tokens may only be minted with a server key.')
    }
    const creator = await ctx.db.collection('creators').get(input.creatorId)
    if (!creator) throw new OpenBaseError(404, 'not_found', 'Creator not found.')
    const issued = await ctx.customers.token(creator.id, { days: 30 })
    return { creatorId: creator.id, token: issued.token, expiresAt: issued.expiresAt }
  },
)

const createCreatorBrief = defineAction(
  app,
  {
    effect: 'write',
    description: 'Creates a creator brief or customer case-study invitation grounded in Playbooks messaging and Company Brain truth.',
    input: {
      creatorId: f.string({ required: true, maxLength: 120, label: 'Assigned creator ID' }),
      title: f.string({ required: true, maxLength: 200, label: 'Brief title' }),
      market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
      message: f.string({ maxLength: 200, label: 'Playbooks message ref (message@1)' }),
      talkingPoints: f.text({ maxLength: 3_000, label: 'Talking points (auto-enriched from Brain if omitted)' }),
      prohibitedClaims: f.text({ maxLength: 2_000, label: 'Prohibited claims & compliance guardrails' }),
      payoutMinor: f.number({ required: true, min: 0, integer: true, label: 'Agreed flat fee (minor units)' }),
      currency: f.string({ maxLength: 10, label: 'Currency (default USD)' }),
      rightsMonths: f.number({ min: 1, max: 60, integer: true, label: 'Usage-rights duration (months, default 12)' }),
    },
  },
  async (input, ctx) => {
    await requirePartnerManagerOrAdmin(ctx.user.role, ctx.access)
    const creator = await ctx.db.collection('creators').get(input.creatorId)
    if (!creator) throw new OpenBaseError(404, 'not_found', 'Creator not found.')

    let talkingPoints = input.talkingPoints?.trim() ?? ''
    if (!talkingPoints) {
      const msgRec = input.message ? ((await ctx.formats.get(input.message)) as Record<string, unknown> | null) : null
      const brainRes = await callContract<{ hits?: Array<{ title: string; excerpt?: string }> }>(
        ctx.formats,
        'knowledge@1',
        'search',
        { query: String(msgRec?.name ?? input.title), limit: 3 },
      )
      const brainBullets = (brainRes?.hits ?? []).map((h) => `- ${h.title}: ${h.excerpt ?? ''}`).join('\n')
      talkingPoints = [
        msgRec?.hypothesis ? `Core angle: ${String(msgRec.hypothesis)}` : `Topic: ${input.title}`,
        brainBullets,
      ]
        .filter(Boolean)
        .join('\n')
        .slice(0, 2_900)
    }

    const prohibitedClaims =
      input.prohibitedClaims?.trim() ||
      'Always include #ad or #sponsored disclosure upfront. Do not invent unverified benchmarks or customer logos.'

    const brief = await ctx.db.collection('briefs').insert({
      title: input.title.trim(),
      creator: creator.id,
      dealRef: null,
      market: input.market ?? null,
      message: input.message ?? null,
      talkingPoints,
      prohibitedClaims,
      payoutMinor: input.payoutMinor,
      currency: (input.currency ?? 'USD').toUpperCase().slice(0, 10),
      rightsMonths: input.rightsMonths ?? 12,
      status: 'open',
    })

    await ctx.customers.notify(creator.id, {
      type: 'brief_assigned',
      data: { briefId: brief.id, title: brief.title, payoutMinor: brief.payoutMinor, currency: brief.currency },
    })

    return { brief }
  },
)

const creatorPortalView = defineAction(
  app,
  {
    effect: 'read',
    customer: true,
    description: 'Returns the authenticated external creator profile, referral tracking link, assigned briefs, deliverables and payout ledger.',
    input: {},
  },
  async (_input, ctx) => {
    const customerId = ctx.user.customer?.id
    if (!customerId) throw new OpenBaseError(403, 'forbidden', 'Creator portal session token required.')
    const creator = await ctx.db.collection('creators').get(customerId)
    if (!creator) throw new OpenBaseError(404, 'not_found', 'Creator profile not found.')

    const [cfgList, assignedBriefs, myDeliverables, myPayouts] = await Promise.all([
      ctx.db.collection('portalConfig').list({ limit: 1 }),
      ctx.db.collection('briefs').list({ where: { creator: creator.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 }),
      ctx.db.collection('deliverables').list({ where: { creator: creator.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 }),
      ctx.db.collection('payoutLedger').list({ where: { creator: creator.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 }),
    ])

    const baseUrl = cfgList[0]?.referralBaseUrl ?? 'https://openbase.one'
    const referralUrl = `${baseUrl}?utm_source=creator&utm_medium=${creator.channel}&utm_content=${creator.referralCode}`
    const totalEarnedMinor = myPayouts.reduce((acc, p) => acc + p.amountMinor, 0)

    return {
      creator: {
        id: creator.id,
        name: creator.name,
        channel: creator.channel,
        kind: creator.kind,
        referralCode: creator.referralCode,
        status: creator.status,
      },
      referralUrl,
      briefs: assignedBriefs,
      deliverables: myDeliverables,
      payouts: myPayouts,
      totalEarnedMinor,
    }
  },
)

const creatorSubmitDeliverable = defineAction(
  app,
  {
    effect: 'write',
    customer: true,
    description:
      'Submits a creator video or post draft from the external Creator Portal and runs automated FTC/GDPR #ad disclosure and Company Brain compliance checks.',
    input: {
      briefId: f.string({ required: true, maxLength: 120, label: 'Brief ID' }),
      assetUrl: f.string({ required: true, maxLength: 500, label: 'Video or draft post URL' }),
      captionText: f.text({ required: true, maxLength: 4_000, label: 'Post caption & transcript excerpt' }),
    },
  },
  async (input, ctx) => {
    const customerId = ctx.user.customer?.id
    if (!customerId) throw new OpenBaseError(403, 'forbidden', 'Creator portal session token required.')
    const creator = await ctx.db.collection('creators').get(customerId)
    if (!creator) throw new OpenBaseError(404, 'not_found', 'Creator profile not found.')

    const brief = await ctx.db.collection('briefs').get(input.briefId)
    if (!brief || brief.creator !== creator.id) {
      throw new OpenBaseError(404, 'brief_not_found', 'Brief not found or not assigned to this creator.')
    }

    let pageSnippet = ''
    if (input.assetUrl.startsWith('http')) {
      const readRes = await ctx.web.read({ url: input.assetUrl }).catch(() => null)
      if (readRes?.markdown) pageSnippet = readRes.markdown.slice(0, 1_200)
    }

    const disclosureCheckPassed = hasSponsorDisclosure(input.captionText)
    const aiRes = await ctx.ai.text({
      model: MODEL,
      system: [
        'You review sponsored creator submissions for factual accuracy against the Brain-grounded brief talking points and compliance guardrails.',
        'Flag any unverified claims, prohibited promises, or missing sponsorship transparency.',
        'Return JSON: { complianceScore: number, reviewNotes: string } where complianceScore is 0..100.',
      ].join(' '),
      prompt: JSON.stringify({
        briefTitle: brief.title,
        talkingPoints: brief.talkingPoints,
        prohibitedClaims: brief.prohibitedClaims ?? '',
        disclosureCheckPassed,
        captionText: input.captionText,
        pageSnippet,
      }),
      output: 'json',
      temperature: 0.1,
      maxTokens: 400,
    })

    const parsed = safeJsonParse<{ complianceScore?: number; reviewNotes?: string }>(aiRes.text, {})
    const baseScore = typeof parsed.complianceScore === 'number' ? parsed.complianceScore : 85
    const aiComplianceScore = Math.max(0, Math.min(100, Math.round(disclosureCheckPassed ? baseScore : Math.min(baseScore, 45))))
    const aiReviewNotes = [
      !disclosureCheckPassed ? 'Missing #ad / #sponsored disclosure in caption.' : 'Sponsorship disclosure verified.',
      parsed.reviewNotes ?? '',
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 1_900)

    if (creator.status === 'invited') {
      await ctx.db.collection('creators').transition(creator.id, 'activateCreator')
    }
    if (brief.status === 'open' || brief.status === 'revision_requested') {
      await ctx.db.collection('briefs').transition(brief.id, 'markBriefSubmitted')
    }

    const deliverable = await ctx.db.collection('deliverables').insert({
      brief: brief.id,
      creator: creator.id,
      assetUrl: input.assetUrl.trim(),
      captionText: input.captionText.trim(),
      disclosureCheckPassed,
      aiComplianceScore,
      aiReviewNotes,
      rightsExpiresAt: null,
      status: 'submitted',
    })

    return {
      deliverable,
      disclosureCheckPassed,
      aiComplianceScore,
    }
  },
)

const reviewDeliverable = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Approves or rejects a submitted creator deliverable, activates the usage-rights window, records flat-fee payout in payoutLedger and notifies the creator.',
    input: {
      deliverableId: f.string({ required: true, maxLength: 120, label: 'Deliverable ID' }),
      decision: f.enum(['approve', 'reject'], { required: true, label: 'Review decision' }),
      reviewerNote: f.string({ maxLength: 500, label: 'Feedback note to creator' }),
    },
  },
  async (input, ctx) => {
    await requirePartnerManagerOrAdmin(ctx.user.role, ctx.access)
    const deliverable = await ctx.db.collection('deliverables').get(input.deliverableId)
    if (!deliverable) throw new OpenBaseError(404, 'not_found', 'Deliverable not found.')
    const brief = await ctx.db.collection('briefs').get(deliverable.brief)
    if (!brief) throw new OpenBaseError(404, 'not_found', 'Associated brief not found.')

    if (input.decision === 'reject') {
      const rejected = await ctx.db.collection('deliverables').transition(deliverable.id, 'rejectDeliverable')
      if (brief.status === 'submitted') {
        await ctx.db.collection('briefs').transition(brief.id, 'requestBriefRevision')
      }
      await ctx.customers.notify(deliverable.creator, {
        type: 'revision_requested',
        data: { deliverableId: deliverable.id, briefId: brief.id, note: input.reviewerNote ?? '' },
      })
      return { deliverable: rejected, payoutId: null }
    }

    const expires = new Date(Date.now() + brief.rightsMonths * 30 * 24 * 60 * 60 * 1_000).toISOString()
    await ctx.db.collection('deliverables').update(deliverable.id, { rightsExpiresAt: expires })
    const approved = await ctx.db.collection('deliverables').transition(deliverable.id, 'approveDeliverable')
    if (brief.status === 'submitted') {
      await ctx.db.collection('briefs').transition(brief.id, 'approveBrief')
    }

    let payoutId: string | null = null
    if (brief.payoutMinor > 0) {
      const creatorRec = await ctx.db.collection('creators').get(deliverable.creator)
      const ledgerRow = await ctx.db.collection('payoutLedger').insert({
        creator: deliverable.creator,
        brief: brief.id,
        kind: 'flat_fee',
        amountMinor: brief.payoutMinor,
        currency: brief.currency,
        leadRef: null,
        leadV2Ref: null,
        personRef: creatorRec?.personRef ?? null,
        referredPersonRef: null,
        note: input.reviewerNote?.trim() || `Approved deliverable for "${brief.title}"`,
      })
      payoutId = ledgerRow.id
    }

    if (brief.message) {
      await callContract(ctx.formats, 'message@1', 'recordOutcome', {
        message: brief.message,
        channel: 'creator',
        kind: 'positive_reply',
      })
    }

    await ctx.customers.notify(deliverable.creator, {
      type: 'deliverable_approved',
      data: { deliverableId: deliverable.id, briefId: brief.id, rightsExpiresAt: expires, payoutMinor: brief.payoutMinor },
    })

    return { deliverable: approved, payoutId, rightsExpiresAt: expires }
  },
)

const handleReferralWebhook = defineAction(
  app,
  {
    effect: 'write',
    hook: true,
    description:
      'Captures referral UTM signups and partner conversions via signed webhook, attributes the lead in Pipeline and appends referral commission to payoutLedger.',
    input: {
      target: f.string({ required: true, maxLength: 120, label: 'Webhook target' }),
      payload: f.json({
        label: 'Referral signup payload',
        description: 'JSON payload containing referralCode (or utm_content), email, name, companyName and optional revenueMinor.',
      }),
    },
  },
  async (input, ctx) => {
    const raw = (input.payload && typeof input.payload === 'object' ? input.payload : {}) as Record<string, unknown>
    const rawCode = String(raw.referralCode ?? raw.utm_content ?? '').trim()
    const referralCode = normalizeReferralCode(rawCode)
    const email = raw.email ? normalizeEmail(String(raw.email)) : ''
    if (!referralCode || !email.includes('@')) {
      throw new OpenBaseError(400, 'invalid_referral', 'Referral webhook requires referralCode and valid email.')
    }

    const [creator] = await ctx.db.collection('creators').list({ where: { referralCode }, limit: 1 })
    if (!creator || creator.status === 'archived') {
      throw new OpenBaseError(404, 'creator_not_found', 'Active creator not found for referralCode.')
    }

    let ingested: {
      id: string
      person: string
      organization?: string | null
      targetAccount?: string | null
      suppressed: boolean
    } | null = null
    let ambiguousPerson = false
    try {
      ingested = await callContract<{
        id: string
        person: string
        organization?: string | null
        targetAccount?: string | null
        suppressed: boolean
      }>(
        ctx.formats,
        'lead@2',
        'ingest',
        {
          email,
          name: String(raw.name ?? email).slice(0, 160),
          ...(raw.companyName ? { companyName: String(raw.companyName).slice(0, 200) } : {}),
          basis: 'inbound',
          source: `creator:${creator.referralCode}`,
        },
        { idempotencyKey: safeKey(`creator-ref:${creator.referralCode}:${email}`) },
      )
    } catch (err) {
      if (isAmbiguousPersonConflict(err)) ambiguousPerson = true
      else throw err
    }

    if (ingested?.targetAccount) {
      await callContract(
        ctx.formats,
        'target-account@1',
        'signal',
        {
          targetAccount: ingested.targetAccount,
          kind: 'creator_referral',
          source: `creator:${creator.referralCode}`,
          weight: 25,
          summary: `Referred via creator ${creator.name} (${creator.channel}).`,
        },
        { idempotencyKey: safeKey(`creator-sig:${creator.referralCode}:${email}`) },
      )
    }

    const [cfg] = await ctx.db.collection('portalConfig').list({ limit: 1 })
    const bps = cfg?.defaultCommissionBps ?? 1_000
    const revenueMinor = Math.max(0, Math.round(Number(raw.revenueMinor ?? 0)))
    const commissionMinor = Math.round((revenueMinor * bps) / 10_000)

    let commissionPayoutId: string | null = null
    if (commissionMinor > 0) {
      const row = await ctx.db.collection('payoutLedger').insert({
        creator: creator.id,
        brief: null,
        kind: 'commission',
        amountMinor: commissionMinor,
        currency: String(raw.currency ?? 'USD').toUpperCase().slice(0, 10),
        leadRef: ingested?.id ?? null,
        leadV2Ref: ingested?.id ?? null,
        personRef: creator.personRef ?? null,
        referredPersonRef: ingested?.person ?? null,
        note: `Referral commission (${bps / 100}%) for ${email}`,
      })
      commissionPayoutId = row.id
    }

    return {
      ok: true,
      creatorId: creator.id,
      leadRef: ingested?.id ?? null,
      personRef: ingested?.person ?? null,
      organizationRef: ingested?.organization ?? null,
      targetAccountRef: ingested?.targetAccount ?? null,
      commissionMinor,
      commissionPayoutId,
      ...(ambiguousPerson ? { conflict: 'ambiguous_person' as const } : {}),
      ...(!ingested && !ambiguousPerson ? { hint: 'install_pipeline' as const, hintMessages: CREATORS_HINT_MESSAGES.install_pipeline } : {}),
    }
  },
)

const accountAdvocacyView = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns customer advocates and case-study briefs linked to an OpenCRM organization@1 record.',
    input: {
      ref: f.string({ required: true, maxLength: 300, label: 'Organization contract ref (organization@1)' }),
    },
  },
  async (input, ctx) => {
    const incomingRef = input.ref.trim()
    const byId = new Map<string, RecordOf<AppCollections['creators']>>()

    const addRows = (rows: RecordOf<AppCollections['creators']>[]) => {
      for (const r of rows) byId.set(r.id, r)
    }

    if (incomingRef.startsWith('account@1:')) {
      addRows(
        await ctx.db.collection('creators').list({
          where: { accountRef: incomingRef },
          orderBy: { field: 'createdAt', direction: 'desc' },
          limit: 20,
        }),
      )
    } else {
      addRows(
        await ctx.db.collection('creators').list({
          where: { organizationRef: incomingRef },
          orderBy: { field: 'createdAt', direction: 'desc' },
          limit: 20,
        }),
      )
      const [targetAccounts, mappedLegacy] = await Promise.all([
        listContractWhere(ctx.formats, 'target-account@1', { organization: incomingRef }, 20).catch(() => []),
        ctx.db.collection('legacyRefMap').list({ where: { organizationRef: incomingRef, kind: 'account' }, limit: 20 }),
      ])
      const legacyRefs = new Set<string>()
      for (const ta of targetAccounts) {
        if (typeof ta.legacyAccount === 'string' && ta.legacyAccount.trim()) {
          legacyRefs.add(ta.legacyAccount.trim())
        }
      }
      for (const m of mappedLegacy) {
        if (m.legacyRef) legacyRefs.add(m.legacyRef)
      }
      for (const legacyRef of legacyRefs) {
        addRows(
          await ctx.db.collection('creators').list({
            where: { accountRef: legacyRef },
            orderBy: { field: 'createdAt', direction: 'desc' },
            limit: 20,
          }),
        )
      }
    }

    const advocates = [...byId.values()]
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, 20)
    return { advocates }
  },
)

const creatorsOverview = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns active creators and advocates, approved deliverables, active usage-rights count and total payouts.',
    input: {},
  },
  async (_input, ctx) => {
    const [creatorList, deliverableList, ledgerList] = await Promise.all([
      ctx.db.collection('creators').list({ limit: 100 }),
      ctx.db.collection('deliverables').list({ limit: 100 }),
      ctx.db.collection('payoutLedger').list({ limit: 100 }),
    ])

    const nowIso = new Date().toISOString()
    const activeCreatorsCount = creatorList.filter((c) => c.status === 'active' || c.status === 'invited').length
    const advocatesCount = creatorList.filter((c) => c.kind === 'customer_advocate').length
    const approvedDeliverablesCount = deliverableList.filter((d) => d.status === 'approved').length
    const activeRightsCount = deliverableList.filter(
      (d) => d.status === 'approved' && d.rightsExpiresAt && d.rightsExpiresAt > nowIso,
    ).length
    const totalPayoutMinor = ledgerList.reduce((acc, l) => acc + l.amountMinor, 0)

    return {
      activeCreatorsCount,
      advocatesCount,
      approvedDeliverablesCount,
      activeRightsCount,
      totalPayoutMinor,
      _widget: widget('creatorPulse', {}),
    }
  },
)

/**
 * Invites the primary champion (B2B) or customer person (B2C) of a won `deal@2` at most once per deal ref.
 * Title comes from `deal@2`; market comes from the organization's `target-account@1` (or `lead@2` for B2C).
 */
async function processWonDealAdvocacy(
  dealRef: string,
  preloadedDeal: Record<string, unknown> | null,
  ctx: SyncCtx,
  wonStageKeys?: Set<string>,
): Promise<{ status: 'invited' | 'skipped' | 'forbidden'; reason?: string }> {
  const [existingBrief, existingAdvocate] = await Promise.all([
    ctx.db.collection('briefs').list({ where: { dealRef }, limit: 1 }),
    ctx.db.collection('creators').list({ where: { dealRef }, limit: 1 }),
  ])
  if (existingBrief.length > 0 || existingAdvocate.length > 0) {
    return { status: 'skipped', reason: 'already_invited' }
  }

  let deal = preloadedDeal
  if (!deal) {
    try {
      deal = (await ctx.formats.get(dealRef)) as Record<string, unknown> | null
    } catch (err) {
      if (err instanceof OpenBaseError && err.code === 'forbidden') {
        await ensureSyncState(ctx.db, 'deal_v2', { lastError: 'OpenCRM reader access not granted for Creators.' }).catch(
          () => null,
        )
        return { status: 'forbidden', reason: 'reader_access_denied' }
      }
      return { status: 'skipped', reason: 'deal_unreadable' }
    }
  }
  if (!deal) return { status: 'skipped', reason: 'not_found' }
  if (preloadedDeal && !isDealWon(deal, wonStageKeys)) {
    return { status: 'skipped', reason: 'not_won' }
  }
  if (!preloadedDeal && (deal.state === 'open' || deal.state === 'lost')) {
    return { status: 'skipped', reason: 'not_won' }
  }

  const organizationRef = typeof deal.organization === 'string' && deal.organization.trim() ? deal.organization.trim() : null
  const dealPersonRef = typeof deal.person === 'string' && deal.person.trim() ? deal.person.trim() : null
  if (!organizationRef && !dealPersonRef) {
    return { status: 'skipped', reason: 'no_party' }
  }

  let targetAccountRef: string | null = null
  let market: string | null = null
  let personRef: string | null = null
  let email = ''
  let name = ''

  if (organizationRef) {
    const [targetAccounts, orgLeads] = await Promise.all([
      listContractWhere(ctx.formats, 'target-account@1', { organization: organizationRef }, 20).catch(() => []),
      listContractWhere(ctx.formats, 'lead@2', { organization: organizationRef }, 100).catch(() => []),
    ])
    const primaryTarget = targetAccounts[0] ?? null
    targetAccountRef = typeof primaryTarget?.ref === 'string' ? primaryTarget.ref : null
    market = typeof primaryTarget?.market === 'string' && primaryTarget.market.trim() ? primaryTarget.market.trim() : null

    const eligibleLeads = orgLeads.filter(
      (l) =>
        l.suppression !== 'suppressed' &&
        l.stage !== 'suppressed' &&
        l.state !== 'suppressed' &&
        typeof l.email === 'string' &&
        l.email.includes('@'),
    )
    const champion =
      eligibleLeads.find((l) => l.role === 'champion') ??
      (dealPersonRef ? eligibleLeads.find((l) => l.person === dealPersonRef) : undefined) ??
      eligibleLeads[0]

    if (champion && typeof champion.email === 'string') {
      email = normalizeEmail(champion.email)
      personRef = typeof champion.person === 'string' ? champion.person : dealPersonRef
      if (!market && typeof champion.market === 'string' && champion.market.trim()) {
        market = champion.market.trim()
      }
      if (!targetAccountRef && typeof champion.targetAccount === 'string') {
        targetAccountRef = champion.targetAccount
      }
      if (personRef) {
        const personRec = (await ctx.formats.get(personRef).catch(() => null)) as Record<string, unknown> | null
        if (personRec?.state === 'erased' || personRec?.objectedEmailAt) {
          return { status: 'skipped', reason: 'person_unavailable' }
        }
        if (typeof personRec?.name === 'string' && personRec.name.trim()) {
          name = personRec.name.trim()
        }
      }
    } else if (dealPersonRef) {
      const personRec = (await ctx.formats.get(dealPersonRef).catch(() => null)) as Record<string, unknown> | null
      if (!personRec || personRec.state === 'erased' || personRec.objectedEmailAt) {
        return { status: 'skipped', reason: 'person_unavailable' }
      }
      if (typeof personRec.email === 'string' && personRec.email.includes('@')) {
        email = normalizeEmail(personRec.email)
        personRef = dealPersonRef
        name = typeof personRec.name === 'string' && personRec.name.trim() ? personRec.name.trim() : email
      }
    }
  } else if (dealPersonRef) {
    // B2C deal without organization: attribute to the person directly, checking lead@2 suppression and market.
    const [personRec, personLeads] = await Promise.all([
      ctx.formats.get(dealPersonRef).catch(() => null) as Promise<Record<string, unknown> | null>,
      listContractWhere(ctx.formats, 'lead@2', { person: dealPersonRef }, 20).catch(() => []),
    ])
    if (personRec?.state === 'erased' || personRec?.objectedEmailAt) {
      return { status: 'skipped', reason: 'person_unavailable' }
    }
    const isSuppressed = personLeads.some(
      (l) => l.suppression === 'suppressed' || l.stage === 'suppressed' || l.state === 'suppressed',
    )
    if (isSuppressed) {
      return { status: 'skipped', reason: 'suppressed' }
    }
    const firstLead = personLeads[0] ?? null
    const rawEmail =
      (typeof personRec?.email === 'string' && personRec.email.includes('@') ? personRec.email : null) ??
      (typeof firstLead?.email === 'string' && firstLead.email.includes('@') ? firstLead.email : null)
    if (rawEmail) {
      email = normalizeEmail(rawEmail)
      personRef = dealPersonRef
      name = typeof personRec?.name === 'string' && personRec.name.trim() ? personRec.name.trim() : email
      if (typeof firstLead?.market === 'string' && firstLead.market.trim()) {
        market = firstLead.market.trim()
      }
    }
  }

  if (!email.includes('@')) return { status: 'skipped', reason: 'no_eligible_champion' }

  const [existingByEmail, existingByPerson] = await Promise.all([
    ctx.db.collection('creators').list({ where: { email }, limit: 1 }),
    personRef ? ctx.db.collection('creators').list({ where: { personRef }, limit: 1 }) : Promise.resolve([]),
  ])
  if (existingByEmail.length > 0 || existingByPerson.length > 0) {
    return { status: 'skipped', reason: 'already_enrolled' }
  }

  const displayName = (name || email).trim().slice(0, 160)
  const referralCode = normalizeReferralCode(`advocate-${displayName}-${crypto.randomUUID().slice(0, 6)}`)

  const advocate = await ctx.db.collection('creators').insert({
    name: displayName,
    email,
    handle: null,
    channel: 'linkedin',
    kind: 'customer_advocate',
    accountRef: null,
    organizationRef,
    targetAccountRef,
    personRef,
    dealRef,
    referralCode,
    status: 'invited',
  })

  await ctx.db.collection('briefs').insert({
    title: `Customer Story & Reference: ${String(deal.title ?? displayName).slice(0, 140)}`,
    creator: advocate.id,
    dealRef,
    market,
    message: null,
    talkingPoints: 'Share your candid evaluation criteria, deployment experience and measurable outcomes with peers.',
    prohibitedClaims: 'Share authentic first-hand results only.',
    payoutMinor: 0,
    currency: String(deal.currency ?? 'USD').toUpperCase().slice(0, 10),
    rightsMonths: 24,
    status: 'open',
  })

  return { status: 'invited' }
}

async function reconcileWonDealsCore(ctx: SyncCtx): Promise<{
  scanned: number
  invited: number
  skipped: number
  hint: CreatorsHintCode | null
  hintMessages: LocalizedHint | null
}> {
  const bridge = ctx.formats as unknown as RawFormatsBridge
  const state = await ensureSyncState(ctx.db, 'deal_v2')
  const { status: pipeStatus, wonStageKeys } = await loadWonStageKeys(ctx.formats)
  if (pipeStatus === 'none') {
    await ensureSyncState(ctx.db, 'deal_v2', { lastReconciledAt: new Date().toISOString(), lastError: null })
    return {
      scanned: 0,
      invited: 0,
      skipped: 0,
      hint: 'install_opencrm',
      hintMessages: CREATORS_HINT_MESSAGES.install_opencrm,
    }
  }
  if (pipeStatus === 'forbidden') {
    await ensureSyncState(ctx.db, 'deal_v2', {
      lastReconciledAt: new Date().toISOString(),
      lastError: 'OpenCRM reader access not granted for Creators.',
    })
    return {
      scanned: 0,
      invited: 0,
      skipped: 0,
      hint: 'grant_crm_access',
      hintMessages: CREATORS_HINT_MESSAGES.grant_crm_access,
    }
  }

  let cursor = state.cursor ?? undefined
  let scanned = 0
  let invited = 0
  let skipped = 0

  for (let page = 0; page < 20; page++) {
    let res: { items: Array<Record<string, unknown>>; cursor: string; more: boolean }
    try {
      res = await bridge.changes('deal@2', { ...(cursor ? { cursor } : {}), limit: 100 })
    } catch (err) {
      if (err instanceof OpenBaseError && err.code === 'forbidden') {
        await ensureSyncState(ctx.db, 'deal_v2', {
          lastReconciledAt: new Date().toISOString(),
          lastError: 'OpenCRM reader access not granted for Creators.',
        })
        return {
          scanned,
          invited,
          skipped,
          hint: 'grant_crm_access',
          hintMessages: CREATORS_HINT_MESSAGES.grant_crm_access,
        }
      }
      break
    }

    for (const item of res.items) {
      if ('removed' in item || typeof item.ref !== 'string') continue
      scanned += 1
      if (!isDealWon(item, wonStageKeys)) {
        skipped += 1
        continue
      }
      const outcome = await processWonDealAdvocacy(item.ref, item, ctx, wonStageKeys)
      if (outcome.status === 'invited') invited += 1
      else skipped += 1
    }

    cursor = res.cursor
    if (!res.more) break
  }

  await ensureSyncState(ctx.db, 'deal_v2', {
    ...(cursor ? { cursor } : {}),
    lastReconciledAt: new Date().toISOString(),
    lastError: null,
  })
  return { scanned, invited, skipped, hint: null, hintMessages: null }
}

async function forgetPayoutLedgerForField(
  db: CreatorsCtx['db'],
  field: 'personRef' | 'referredPersonRef',
  personRef: string,
): Promise<number> {
  const any = await db.collection('payoutLedger').list({ where: { [field]: personRef }, limit: 1 })
  if (any.length === 0) return 0
  let total = 0
  let more = true
  while (more) {
    const res = await db.collection('payoutLedger').forget({
      field,
      value: personRef,
      because: 'erased',
    })
    total += res.forgotten
    more = res.more
  }
  return total
}

async function deleteAndPurgeRows<K extends 'deliverables' | 'briefs' | 'creators' | 'legacyRefMap'>(
  db: CreatorsCtx['db'],
  collection: K,
  where: Where,
): Promise<number> {
  let purged = 0
  for (;;) {
    const batch = await db.collection(collection).list({ where, limit: SCAN_PAGE_SIZE })
    if (batch.length === 0) break
    for (const row of batch) {
      await db.collection(collection).delete(row.id)
      await db.collection(collection).purge(row.id)
      purged += 1
    }
  }
  for (;;) {
    const deletedBatch = await db.collection(collection).list({ where, deleted: true, limit: SCAN_PAGE_SIZE })
    if (deletedBatch.length === 0) break
    for (const row of deletedBatch) {
      await db.collection(collection).purge(row.id)
      purged += 1
    }
  }
  return purged
}

/**
 * Forgets journal entries via `ctx.db.forget` and purges personal copies in Creators
 * keyed to an erased `person@1` ref (ADR 0095 §8).
 */
async function erasePersonCopies(
  ctx: SyncCtx,
  personRef: string,
): Promise<{
  forgottenPayouts: number
  purgedDeliverables: number
  purgedBriefs: number
  purgedCreators: number
  scrubbedCreators: number
  purgedRefMappings: number
}> {
  const forgottenCreatorPayouts = await forgetPayoutLedgerForField(ctx.db, 'personRef', personRef)
  const forgottenReferredPayouts = await forgetPayoutLedgerForField(ctx.db, 'referredPersonRef', personRef)
  const forgottenPayouts = forgottenCreatorPayouts + forgottenReferredPayouts

  const purgedRefMappings = await deleteAndPurgeRows(ctx.db, 'legacyRefMap', { personRef })

  const matchingCreators = await scanCollection(ctx.db, 'creators', { personRef })
  let purgedDeliverables = 0
  let purgedBriefs = 0
  let purgedCreators = 0
  let scrubbedCreators = 0

  for (const creator of matchingCreators) {
    purgedDeliverables += await deleteAndPurgeRows(ctx.db, 'deliverables', { creator: creator.id })
    purgedBriefs += await deleteAndPurgeRows(ctx.db, 'briefs', { creator: creator.id })
    const remainingLedger = await ctx.db.collection('payoutLedger').list({ where: { creator: creator.id }, limit: 1 })
    if (remainingLedger.length === 0) {
      await ctx.db.collection('creators').delete(creator.id)
      await ctx.db.collection('creators').purge(creator.id)
      purgedCreators += 1
    } else {
      await ctx.db.collection('creators').update(creator.id, {
        name: 'Erased',
        email: `erased-${creator.id}@erased.invalid`,
        handle: null,
        personRef: null,
      })
      if (creator.status !== 'archived') {
        await ctx.db.collection('creators').transition(creator.id, 'archiveCreator').catch(() => null)
      }
      scrubbedCreators += 1
    }
  }

  return {
    forgottenPayouts,
    purgedDeliverables,
    purgedBriefs,
    purgedCreators,
    scrubbedCreators,
    purgedRefMappings,
  }
}

/** Reconciles any missed `person@1` erasures via the changes feed (ADR 0013 / ADR 0095 §8). */
async function reconcileErasedPeopleCore(ctx: SyncCtx): Promise<{ erasedHandled: number }> {
  const bridge = ctx.formats as unknown as RawFormatsBridge
  const state = await ensureSyncState(ctx.db, 'person_erasure')
  let cursor = state.cursor ?? undefined
  let erasedHandled = 0

  for (let page = 0; page < 20; page++) {
    const res = await bridge
      .changes('person@1', { ...(cursor ? { cursor } : {}), limit: 100 })
      .catch(() => null)
    if (!res) break
    for (const item of res.items) {
      if (!('removed' in item) && item.state === 'erased' && typeof item.ref === 'string') {
        await erasePersonCopies(ctx, item.ref)
        erasedHandled += 1
      }
    }
    cursor = res.cursor
    if (!res.more) break
  }

  await ensureSyncState(ctx.db, 'person_erasure', {
    ...(cursor ? { cursor } : {}),
    lastReconciledAt: new Date().toISOString(),
    lastError: null,
  })
  return { erasedHandled }
}

/**
 * Resumable reconciliation mapping stored legacy `account@1` refs on `creators`
 * (via `target-account@1` `legacyAccount`) and legacy `lead@1` refs on `payoutLedger`
 * (via `lead@2` `legacyLead`) into new ref fields / `legacyRefMap`.
 */
async function reconcileLegacyRefsCore(
  ctx: SyncCtx,
  batchSize = DEFAULT_REF_RECONCILE_BATCH,
): Promise<{
  mappedAccounts: number
  mappedLeads: number
  remainingAccounts: number
  remainingLeads: number
  hasMore: boolean
}> {
  const limit = Math.max(1, Math.min(200, Math.round(batchSize)))
  const [allCreators, allLedger, existingMappings] = await Promise.all([
    scanCollection(ctx.db, 'creators'),
    scanCollection(ctx.db, 'payoutLedger'),
    scanCollection(ctx.db, 'legacyRefMap'),
  ])

  const mappedKeys = new Set(existingMappings.map((m) => m.legacyRef))
  const pendingCreators = allCreators.filter(
    (c) => typeof c.accountRef === 'string' && c.accountRef.startsWith('account@1:') && !c.organizationRef,
  )
  const pendingLeadRefs = [
    ...new Set(
      allLedger
        .map((l) => l.leadRef)
        .filter((ref): ref is string => typeof ref === 'string' && ref.startsWith('lead@1:') && !mappedKeys.has(ref)),
    ),
  ]

  let mappedAccounts = 0
  let mappedLeads = 0
  const nowIso = new Date().toISOString()

  const creatorSlice = pendingCreators.slice(0, limit)
  for (const creator of creatorSlice) {
    const legacyAccount = creator.accountRef!
    const matches = await listContractWhere(ctx.formats, 'target-account@1', { legacyAccount }, 1).catch(() => [])
    const target = matches[0]
    if (!target || typeof target.organization !== 'string') continue
    const organizationRef = target.organization
    const targetAccountRef = typeof target.ref === 'string' ? target.ref : null
    await ctx.db.collection('creators').update(creator.id, {
      organizationRef,
      targetAccountRef,
    })
    if (!mappedKeys.has(legacyAccount)) {
      await ctx.db
        .collection('legacyRefMap')
        .insert({
          legacyRef: legacyAccount,
          kind: 'account',
          organizationRef,
          targetAccountRef,
          leadV2Ref: null,
          personRef: null,
          mappedAt: nowIso,
        })
        .catch(() => null)
      mappedKeys.add(legacyAccount)
    }
    mappedAccounts += 1
  }

  const leadSlice = pendingLeadRefs.slice(0, limit)
  for (const legacyLead of leadSlice) {
    const matches = await listContractWhere(ctx.formats, 'lead@2', { legacyLead }, 1).catch(() => [])
    const lead = matches[0]
    if (!lead || typeof lead.ref !== 'string') continue
    await ctx.db
      .collection('legacyRefMap')
      .insert({
        legacyRef: legacyLead,
        kind: 'lead',
        organizationRef: typeof lead.organization === 'string' ? lead.organization : null,
        targetAccountRef: typeof lead.targetAccount === 'string' ? lead.targetAccount : null,
        leadV2Ref: lead.ref,
        personRef: typeof lead.person === 'string' ? lead.person : null,
        mappedAt: nowIso,
      })
      .catch(() => null)
    mappedKeys.add(legacyLead)
    mappedLeads += 1
  }

  const remainingAccounts = Math.max(0, pendingCreators.length - mappedAccounts)
  const remainingLeads = Math.max(0, pendingLeadRefs.length - mappedLeads)
  return {
    mappedAccounts,
    mappedLeads,
    remainingAccounts,
    remainingLeads,
    hasMore: pendingCreators.length > creatorSlice.length || pendingLeadRefs.length > leadSlice.length,
  }
}

const reconcileCrmSync = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Catches up on won deals from OpenCRM (deal@2 changes), reconciles erased people (person@1 changes), and maps stored legacy account@1/lead@1 refs in resumable batches.',
    input: {
      batchSize: f.number({ min: 1, max: 200, integer: true, label: 'Legacy ref batch size (default 50)' }),
    },
  },
  async (input, ctx) => {
    await requirePartnerManagerOrAdmin(ctx.user.role, ctx.access)
    const deals = await reconcileWonDealsCore(ctx)
    const erasure = await reconcileErasedPeopleCore(ctx)
    const refs = await reconcileLegacyRefsCore(ctx, input.batchSize ?? DEFAULT_REF_RECONCILE_BATCH)

    const hints: Array<{ code: CreatorsHintCode; messages: LocalizedHint }> = []
    if (deals.hint && deals.hintMessages) {
      hints.push({ code: deals.hint, messages: deals.hintMessages })
    }
    const pipeProbe = await callContractStatus(ctx.formats, 'lead@2', 'checkSuppression', {
      email: 'probe@no-holder.invalid',
    }).catch(() => ({ status: 'ok' as const, result: null }))
    if (pipeProbe.status === 'none') {
      hints.push({ code: 'install_pipeline', messages: CREATORS_HINT_MESSAGES.install_pipeline })
    }

    return {
      deals: { scanned: deals.scanned, invited: deals.invited, skipped: deals.skipped },
      erasure,
      refs,
      hints,
    }
  },
)

const onDealWonAdvocacy = defineTrigger(
  app,
  {
    on: { contract: 'deal@2', event: 'won' },
    as: 'app',
    description:
      'Invites the primary champion (or B2C buyer) of a newly closed-won deal@2 into Creators as a customer advocate with a customer-story brief.',
  },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    await processWonDealAdvocacy(event.ref, null, ctx)
  },
)

const onPersonErased = defineTrigger(
  app,
  {
    on: { contract: 'person@1', event: 'erased' },
    as: 'app',
    description:
      'Forgets payout ledger entries via ctx.db.forget and purges personal copies in Creators when a person@1 is erased in OpenCRM.',
  },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    await erasePersonCopies(ctx, event.ref)
  },
)

const reconcileDaily = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '02:30' },
    as: 'app',
    description:
      'Daily catch-up reconciling won deals (deal@2 changes), erased people (person@1 changes), and legacy Pipeline ref mappings.',
  },
  async (_event, ctx) => {
    await reconcileWonDealsCore(ctx)
    await reconcileErasedPeopleCore(ctx)
    await reconcileLegacyRefsCore(ctx, DEFAULT_REF_RECONCILE_BATCH)
  },
)

export const actions = {
  configureCreators,
  enrollCreator,
  issueCreatorPortalToken,
  createCreatorBrief,
  creatorPortalView,
  creatorSubmitDeliverable,
  reviewDeliverable,
  handleReferralWebhook,
  accountAdvocacyView,
  creatorsOverview,
  reconcileCrmSync,
}

export const triggers = {
  onDealWonAdvocacy,
  onPersonErased,
  reconcileDaily,
}

export default createWorker(app, { actions, triggers })
