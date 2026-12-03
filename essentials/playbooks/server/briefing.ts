import { OpenBaseError, type AccessClient, type ActionContext } from '@openbase/app-sdk/server'
import type app from '../openbase.app'
import type { MarketPersona } from '../openbase.app'
import {
  ACTIVE_JOB_STALE_MS,
  MAX_CONCURRENT_UPGRADE_RESEARCH_JOBS,
  formatActiveFactsBlock,
  formatActiveLessonsBlock,
  isCompetitorProfileGroundingCurrent,
  isProductProfileGroundingCurrent,
  isProductProfileUsable,
  isUspMatrixFresh,
  normalizeWebsiteUrl,
  resolveProductProfileSource,
  retryCooldownRemainingMs,
  sanitizePersonas,
  sanitizeStructuredIcp,
  selectUspCompetitors,
} from './intelligence'

export type AppCtx = ActionContext<(typeof app)['collections']>
export type DbOnly = Pick<AppCtx, 'db'>

const PROFILE_STALE_DAYS = 45
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(raw: string): boolean {
  return UUID_RE.test(raw)
}

export function recordIdOf(raw: string): string {
  const trimmed = raw.trim()
  const idx = trimmed.lastIndexOf(':')
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

export function parseWebsiteOrThrow(raw: string): string {
  try {
    return normalizeWebsiteUrl(raw)
  } catch (err) {
    throw new OpenBaseError(400, 'invalid', err instanceof Error ? err.message : 'Website URL is invalid.')
  }
}

export function errorCode(err: unknown): string | null {
  return err instanceof OpenBaseError ? err.code : null
}

/** Permanent web/capability refusals should not trigger the transient retry cooldown. */
export function isPermanentResearchRefusal(err: unknown): boolean {
  if (!(err instanceof OpenBaseError)) return false
  return err.code === 'invalid' || err.code === 'forbidden' || err.status === 400 || err.status === 403
}

/** Builds a clear error message when an AI structured-output call fails or is cut off. */
export function aiCallFailureError(err: unknown, taskLabel: string): OpenBaseError {
  const code = errorCode(err)
  if (code === 'limit') {
    return new OpenBaseError(429, 'limit', 'The AI and web budget of this app is used up for now.')
  }
  if (code === 'forbidden') {
    return new OpenBaseError(403, 'forbidden', 'AI generation is not allowed for this app in this workspace.')
  }
  if (code === 'invalid_answer') {
    return new OpenBaseError(
      502,
      'invalid_answer',
      `The AI answer for ${taskLabel} was cut off or did not match the expected structure. Retrying the same call immediately will not help — narrow the focus/input or enter the result manually instead.`,
    )
  }
  const detail = err instanceof Error && err.message.trim() ? ` (${err.message.trim().slice(0, 180)})` : ''
  return new OpenBaseError(
    502,
    code ?? 'unavailable',
    `The AI call for ${taskLabel} failed${detail}. Retrying the same call immediately will not help.`,
  )
}

export async function isStrategistOrAdmin(role: string, access: AccessClient): Promise<boolean> {
  if (role === 'admin') return true
  const me = await access.me()
  return me.roles.includes('strategist')
}

export async function requireStrategistOrAdmin(role: string, access: AccessClient): Promise<void> {
  if (await isStrategistOrAdmin(role, access)) return
  throw new OpenBaseError(403, 'forbidden', 'Only a strategist or workspace admin may change GTM playbooks.')
}

export function requireAdmin(role: string, message = 'Only a workspace admin may perform this action.'): void {
  if (role !== 'admin') throw new OpenBaseError(403, 'forbidden', message)
}

/** An app acting as itself gets through only when an admin listed it as a caller, also when it calls the action directly. */
export async function requireAllowedApp(ctx: AppCtx): Promise<void> {
  const caller = ctx.user.app
  if (!caller) return
  const [integration] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
  if (!integration?.callers?.includes(caller.id)) {
    throw new OpenBaseError(403, 'forbidden', 'An admin has not allowed this app to use Playbooks yet.')
  }
}

export async function workspaceReaders(ctx: AppCtx): Promise<string[]> {
  const [integration] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
  return integration?.readers ?? []
}

export function emptyProfile() {
  return {
    profile: null,
    profileStructured: null,
    profileSource: null,
    sourceUrls: [] as string[],
    profileGaps: null,
    profileUpdatedAt: null,
    groundingVersion: null,
    upgradeRequestedAt: null,
    profileError: null,
  }
}

/**
 * Resolves any market input — UUID record id, market@1 reference, or case-insensitive market code —
 * without passing non-UUID codes to Postgres `.get()`. Unknown markets fail with 400 listing valid codes.
 */
export async function resolveMarket(db: DbOnly['db'], raw: string) {
  const trimmed = raw.trim()
  const candidate = trimmed.includes(':') ? recordIdOf(trimmed) : trimmed
  if (candidate && isUuid(candidate)) {
    const byId = await db.collection('markets').get(candidate)
    if (byId) return byId
  }
  const upperCode = candidate.toUpperCase()
  if (upperCode) {
    const [byCode] = await db.collection('markets').list({ where: { code: upperCode }, limit: 1 })
    if (byCode) return byCode
  }
  const all = await db.collection('markets').list({ limit: 200 })
  if (candidate) {
    const byExactId = all.find((m) => m.id === candidate)
    if (byExactId) return byExactId
    const byCaseInsensitiveCode = all.find((m) => m.code.toUpperCase() === upperCode)
    if (byCaseInsensitiveCode) return byCaseInsensitiveCode
  }
  const validCodes = all
    .map((m) => m.code)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))
  const hint =
    validCodes.length > 0
      ? `Valid market codes: ${validCodes.join(', ')}.`
      : 'No target markets exist yet — create one first with upsertMarket.'
  throw new OpenBaseError(400, 'invalid', `Unknown market "${trimmed}". ${hint}`)
}

export async function linkedProductOf(ctx: AppCtx, marketInput: string) {
  const market = await resolveMarket(ctx.db, marketInput)
  const product = market.productRef ? await ctx.db.collection('products').get(market.productRef) : null
  return { market, product }
}

export async function loadVersionPersonas(ctx: DbOnly, icpVersionId: string): Promise<MarketPersona[]> {
  const rows = await ctx.db.collection('icpPersonas').list({
    where: { icpVersion: icpVersionId },
    orderBy: { field: 'createdAt', direction: 'asc' },
    limit: 10,
  })
  return rows.slice(0, 4).map((r) => ({
    role: r.role,
    pains: Array.isArray(r.pains) ? r.pains : [],
    objections: Array.isArray(r.objections) ? r.objections : [],
    language: r.language,
  }))
}

function isStale(updatedAt: string | null | undefined): boolean {
  if (!updatedAt) return true
  return Date.now() - new Date(updatedAt).getTime() > PROFILE_STALE_DAYS * 86_400_000
}

export async function scheduleJobStep(ctx: AppCtx, jobId: string, step: number): Promise<void> {
  await ctx.timers.set({
    trigger: 'researchInBackground',
    key: `job:${jobId}:${step}`,
    at: new Date().toISOString(),
    data: { job: jobId, step },
  })
}

export function isJobStale(job: { updatedAt: string }): boolean {
  return Date.now() - new Date(job.updatedAt).getTime() >= ACTIVE_JOB_STALE_MS
}

export async function hasPermanentFailureForCurrentUrl(
  ctx: AppCtx,
  kind: 'product' | 'competitor' | 'suggest_competitors',
  targetId: string,
  targetWebsite: string | null,
): Promise<boolean> {
  const recent = await ctx.db.collection('researchJobs').list({
    where: { kind, targetId },
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 20,
  })
  const normalizedTarget = targetWebsite?.trim().toLowerCase() ?? null
  for (const row of recent) {
    if (row.status !== 'done' && row.status !== 'failed') continue
    const rowWebsite = row.targetWebsite?.trim().toLowerCase() ?? null
    if (rowWebsite !== normalizedTarget) continue
    return row.status === 'failed' && row.permanentFailure === true
  }
  return false
}

export async function recentFailedCooldownMs(
  ctx: AppCtx,
  kind: 'product' | 'competitor' | 'suggest_competitors',
  targetId: string,
  targetWebsite: string | null,
): Promise<number> {
  const recent = await ctx.db.collection('researchJobs').list({
    where: { kind, targetId, status: 'failed' },
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 5,
  })
  const normalizedTarget = targetWebsite?.trim().toLowerCase() ?? null
  for (const row of recent) {
    const rowWebsite = row.targetWebsite?.trim().toLowerCase() ?? null
    if (rowWebsite !== normalizedTarget) continue
    // Permanent refusals (invalid/refused URL or forbidden workspace web access) never start a retry cooldown.
    if (row.permanentFailure) continue
    const remaining = retryCooldownRemainingMs(row.finishedAt ?? row.updatedAt)
    if (remaining > 0) return remaining
    break
  }
  return 0
}

export async function claimActiveResearchJob(
  ctx: AppCtx,
  opts: {
    kind: 'product' | 'competitor' | 'suggest_competitors'
    targetId: string
    market: string | null
    targetWebsite: string | null
    targetVersion: number | null
    phase: 'read_home' | 'search'
    fresh: boolean
    feedback: string | null
    supersedeActive?: boolean
    onCooldown: 'skip' | 'throw'
  },
) {
  const activeKey = `${opts.kind}:${opts.targetId}`

  const insertAttempt = async () =>
    ctx.db.collection('researchJobs').insert({
      kind: opts.kind,
      targetId: opts.targetId,
      activeKey,
      targetWebsite: opts.targetWebsite,
      targetVersion: opts.targetVersion,
      market: opts.market,
      status: 'running',
      phase: opts.phase,
      fresh: opts.fresh,
      feedback: opts.feedback,
      pendingUrls: [],
      readUrls: [],
      cursor: 0,
      pagesRead: 0,
      finishedAt: null,
      error: null,
      permanentFailure: false,
    })

  // Check for an already-running active job first only if not superseding; unique(activeKey) enforces atomicity under races.
  const [preExisting] = await ctx.db.collection('researchJobs').list({ where: { activeKey }, limit: 1 })
  if (preExisting && !opts.supersedeActive && !isJobStale(preExisting)) {
    return { status: 'reused' as const, job: preExisting }
  }

  const cooldownMs = await recentFailedCooldownMs(ctx, opts.kind, opts.targetId, opts.targetWebsite)
  if (cooldownMs > 0) {
    if (opts.onCooldown === 'skip') {
      return { status: 'cooldown' as const, retryAfterMs: cooldownMs }
    }
    const mins = Math.max(1, Math.ceil(cooldownMs / 60_000))
    throw new OpenBaseError(
      429,
      'rate_limited',
      `Research failed temporarily for this target. Wait ${mins} minute(s) before retrying.`,
    )
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const job = await insertAttempt()
      return { status: 'claimed' as const, job }
    } catch (err) {
      if (errorCode(err) !== 'conflict') throw err
      const [existing] = await ctx.db.collection('researchJobs').list({ where: { activeKey }, limit: 1 })
      if (!existing) continue
      if (!opts.supersedeActive && !isJobStale(existing)) {
        return { status: 'reused' as const, job: existing }
      }
      const now = new Date().toISOString()
      try {
        await ctx.db.collection('researchJobs').update(
          existing.id,
          {
            status: opts.supersedeActive ? 'discarded' : 'failed',
            activeKey: null,
            finishedAt: now,
            error: opts.supersedeActive ? 'Superseded by a newer target update.' : 'Research job timed out.',
            permanentFailure: false,
          },
          { expectedVersion: existing.version },
        )
      } catch (clearErr) {
        if (errorCode(clearErr) !== 'conflict') throw clearErr
      }
    }
  }

  const [finalExisting] = await ctx.db.collection('researchJobs').list({ where: { activeKey }, limit: 1 })
  if (finalExisting) return { status: 'reused' as const, job: finalExisting }
  const job = await insertAttempt()
  return { status: 'claimed' as const, job }
}

export async function discardActiveJobForTarget(
  ctx: AppCtx,
  kind: 'product' | 'competitor' | 'suggest_competitors',
  targetId: string,
  reason: string,
): Promise<void> {
  const activeKey = `${kind}:${targetId}`
  const [existing] = await ctx.db.collection('researchJobs').list({ where: { activeKey }, limit: 1 })
  if (!existing) return
  try {
    await ctx.db.collection('researchJobs').update(
      existing.id,
      {
        status: 'discarded',
        activeKey: null,
        finishedAt: new Date().toISOString(),
        error: reason.slice(0, 500),
      },
      { expectedVersion: existing.version },
    )
  } catch (err) {
    if (errorCode(err) !== 'conflict') throw err
  }
}

export async function countActiveProductResearchJobs(ctx: AppCtx): Promise<number> {
  const running = await ctx.db.collection('researchJobs').list({
    where: { kind: 'product', status: 'running' },
    limit: MAX_CONCURRENT_UPGRADE_RESEARCH_JOBS + 20,
  })
  return running.filter((j) => !isJobStale(j)).length
}

export async function drainNextQueuedUpgradeResearch(ctx: AppCtx): Promise<void> {
  const activeCount = await countActiveProductResearchJobs(ctx)
  let slots = MAX_CONCURRENT_UPGRADE_RESEARCH_JOBS - activeCount
  if (slots <= 0) return

  const queued = await ctx.db.collection('products').list({
    where: { upgradeRequestedAt: { empty: false } },
    orderBy: { field: 'upgradeRequestedAt', direction: 'asc' },
    limit: 20,
  })
  for (const product of queued) {
    if (slots <= 0) break
    if (isProductProfileUsable(product)) {
      try {
        await ctx.db.collection('products').update(product.id, { upgradeRequestedAt: null }, { expectedVersion: product.version })
      } catch {
        // Ignore concurrent edit.
      }
      continue
    }
    const res = await startProductResearchJob(ctx, product.id, { onCooldown: 'skip', skipOnPermanentFailure: true })
    if (res.job && !res.reused) {
      slots -= 1
    } else if (res.cooldown || res.permanentlyRefused) {
      try {
        await ctx.db.collection('products').update(product.id, { upgradeRequestedAt: null }, { expectedVersion: product.version })
      } catch {
        // Ignore concurrent edit.
      }
    }
  }
}

export async function startProductResearchJob(
  ctx: AppCtx,
  productId: string,
  options: {
    fresh?: boolean
    feedback?: string | null
    supersedeActive?: boolean
    onCooldown?: 'skip' | 'throw'
    skipOnPermanentFailure?: boolean
  } = {},
) {
  const product = await ctx.db.collection('products').get(productId)
  if (!product) throw new OpenBaseError(404, 'not_found', 'Product not found.')
  const targetWebsite = parseWebsiteOrThrow(product.website)

  if (options.skipOnPermanentFailure) {
    const permanentlyRefused = await hasPermanentFailureForCurrentUrl(ctx, 'product', product.id, targetWebsite)
    if (permanentlyRefused) {
      return { product, job: null, reused: false, cooldown: false, permanentlyRefused: true }
    }
  }

  const claimed = await claimActiveResearchJob(ctx, {
    kind: 'product',
    targetId: product.id,
    market: null,
    targetWebsite,
    targetVersion: product.version,
    phase: 'read_home',
    fresh: options.fresh ?? false,
    feedback: options.feedback?.trim() || null,
    supersedeActive: options.supersedeActive,
    onCooldown: options.onCooldown ?? 'throw',
  })

  if (claimed.status === 'cooldown') {
    return { product, job: null, reused: false, cooldown: true, permanentlyRefused: false, retryAfterMs: claimed.retryAfterMs }
  }
  if (claimed.status === 'reused') {
    return { product, job: claimed.job, reused: true, cooldown: false, permanentlyRefused: false }
  }

  let currentProduct = product
  let job = claimed.job
  const needsProductUpdate =
    product.profileStatus !== 'researching' || product.profileError !== null || product.upgradeRequestedAt !== null
  if (needsProductUpdate) {
    try {
      currentProduct = await ctx.db.collection('products').update(
        product.id,
        { profileStatus: 'researching', profileError: null, upgradeRequestedAt: null },
        { expectedVersion: product.version },
      )
      job = await ctx.db.collection('researchJobs').update(job.id, { targetVersion: currentProduct.version })
    } catch (err) {
      await ctx.db.collection('researchJobs').update(job.id, {
        status: 'discarded',
        activeKey: null,
        finishedAt: new Date().toISOString(),
        error: 'Product changed while starting research.',
      })
      if (errorCode(err) === 'conflict') {
        const latest = (await ctx.db.collection('products').get(product.id)) ?? product
        return { product: latest, job: null, reused: false, cooldown: false, permanentlyRefused: false }
      }
      throw err
    }
  }

  await scheduleJobStep(ctx, job.id, 0)
  return { product: currentProduct, job, reused: false, cooldown: false, permanentlyRefused: false }
}

export async function startCompetitorResearchJob(
  ctx: AppCtx,
  competitorId: string,
  options: { fresh?: boolean; supersedeActive?: boolean; onCooldown?: 'skip' | 'throw' } = {},
) {
  const comp = await ctx.db.collection('competitors').get(competitorId)
  if (!comp) throw new OpenBaseError(404, 'not_found', 'Competitor not found.')
  const targetWebsite = parseWebsiteOrThrow(comp.website || `https://${comp.domain}`)

  const claimed = await claimActiveResearchJob(ctx, {
    kind: 'competitor',
    targetId: comp.id,
    market: comp.market,
    targetWebsite,
    targetVersion: comp.version,
    phase: 'read_home',
    fresh: options.fresh ?? false,
    feedback: null,
    supersedeActive: options.supersedeActive,
    onCooldown: options.onCooldown ?? 'throw',
  })

  if (claimed.status === 'cooldown') {
    return { competitor: comp, job: null, reused: false, cooldown: true, retryAfterMs: claimed.retryAfterMs }
  }
  if (claimed.status === 'reused') {
    return { competitor: comp, job: claimed.job, reused: true, cooldown: false }
  }

  let currentComp = comp
  let job = claimed.job
  if (comp.researchStatus !== 'researching' || comp.researchError !== null) {
    try {
      currentComp = await ctx.db.collection('competitors').update(
        comp.id,
        { researchStatus: 'researching', researchError: null },
        { expectedVersion: comp.version },
      )
      job = await ctx.db.collection('researchJobs').update(job.id, { targetVersion: currentComp.version })
    } catch (err) {
      await ctx.db.collection('researchJobs').update(job.id, {
        status: 'discarded',
        activeKey: null,
        finishedAt: new Date().toISOString(),
        error: 'Competitor changed while starting research.',
      })
      if (errorCode(err) === 'conflict') {
        const latest = (await ctx.db.collection('competitors').get(comp.id)) ?? comp
        return { competitor: latest, job: null, reused: false, cooldown: false }
      }
      throw err
    }
  }

  await scheduleJobStep(ctx, job.id, 0)
  return { competitor: currentComp, job, reused: false, cooldown: false }
}

export function suggestCompetitorsTargetBinding(
  market: { productRef?: string | null; productUrl?: string | null },
  product: { id: string; website: string } | null,
): string {
  const url = (product?.website ?? market.productUrl ?? '').trim().toLowerCase()
  return `${market.productRef ?? 'none'}::${url}`
}

export async function startSuggestCompetitorsJob(
  ctx: AppCtx,
  marketInput: string,
  focus?: string | null,
  options: { onCooldown?: 'skip' | 'throw' } = {},
) {
  const { market, product } = await linkedProductOf(ctx, marketInput)
  const binding = suggestCompetitorsTargetBinding(market, product)

  const claimed = await claimActiveResearchJob(ctx, {
    kind: 'suggest_competitors',
    targetId: market.id,
    market: market.id,
    targetWebsite: binding,
    targetVersion: product?.version ?? 0,
    phase: 'search',
    fresh: true,
    feedback: focus?.trim() || null,
    onCooldown: options.onCooldown ?? 'throw',
  })

  if (claimed.status === 'cooldown') {
    return { market, product, job: null, reused: false, cooldown: true, retryAfterMs: claimed.retryAfterMs }
  }
  if (claimed.status === 'reused') {
    return { market, product, job: claimed.job, reused: true, cooldown: false }
  }

  await scheduleJobStep(ctx, claimed.job.id, 0)
  return { market, product, job: claimed.job, reused: false, cooldown: false }
}

export async function findOrCreateProductForWebsite(ctx: AppCtx, name: string, website: string, readers: string[]) {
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
  await startProductResearchJob(ctx, created.id, { onCooldown: 'skip' })
  return created
}

export async function executeGetMarketBriefing(
  input: { market: string; ensureProfile?: boolean | null },
  ctx: AppCtx,
) {
  await requireAllowedApp(ctx)
  const { market, product } = await linkedProductOf(ctx, input.market)
  const mayResearch = Boolean(ctx.user.app) || (await isStrategistOrAdmin(ctx.user.role, ctx.access))

  let profileStatus: 'missing' | 'researching' | 'ready' | 'failed' = 'missing'
  let profileSource: 'website' | 'team' | null = null
  let ready = false

  if (product) {
    const resolvedSource = resolveProductProfileSource(product)
    const websiteGrounded = isProductProfileGroundingCurrent(
      product.groundingVersion,
      product.profileStructured,
      product.profileSource,
    )
    const teamReady = product.profileStatus === 'ready' && Boolean(product.profile?.trim()) && resolvedSource === 'team'
    const hasLegacyProfile = (product.profileStatus === 'ready' || Boolean(product.profile)) && !websiteGrounded && !teamReady
    ready = (product.profileStatus === 'ready' && websiteGrounded) || teamReady
    profileSource = ready ? (teamReady ? 'team' : 'website') : null

    if (ready) {
      profileStatus = 'ready'
    } else if (product.profileStatus === 'researching') {
      profileStatus = 'researching'
    } else if (hasLegacyProfile) {
      // Legacy website profiles from before strict excerpt grounding are withheld from briefings.
      profileStatus = product.profileStatus === 'failed' ? 'failed' : 'researching'
    } else {
      profileStatus = product.profileStatus === 'empty' ? 'failed' : product.profileStatus
    }

    const wanted = input.ensureProfile !== false && mayResearch
    const needsWork = !ready || isStale(product.profileUpdatedAt)
    if (wanted && needsWork) {
      const [activeJob] = await ctx.db.collection('researchJobs').list({
        where: { activeKey: `product:${product.id}` },
        limit: 1,
      })
      if (activeJob && !isJobStale(activeJob)) {
        if (!ready) profileStatus = 'researching'
      } else {
        const permanentlyRefused = await hasPermanentFailureForCurrentUrl(
          ctx,
          'product',
          product.id,
          parseWebsiteOrThrow(product.website),
        )
        if (permanentlyRefused) {
          if (!ready) profileStatus = 'failed'
        } else if (hasLegacyProfile) {
          const activeCount = await countActiveProductResearchJobs(ctx)
          if (activeCount < MAX_CONCURRENT_UPGRADE_RESEARCH_JOBS) {
            const started = await startProductResearchJob(ctx, product.id, {
              onCooldown: 'skip',
              skipOnPermanentFailure: true,
            })
            if (started.job) {
              profileStatus = 'researching'
            } else if ((started.cooldown || started.permanentlyRefused) && product.profileStatus === 'failed') {
              profileStatus = 'failed'
            }
          } else {
            // Bounded upgrade queue: defer re-research until an active slot frees up.
            if (!product.upgradeRequestedAt) {
              try {
                await ctx.db.collection('products').update(
                  product.id,
                  { upgradeRequestedAt: new Date().toISOString() },
                  { expectedVersion: product.version },
                )
              } catch (err) {
                if (errorCode(err) !== 'conflict') throw err
              }
            }
            profileStatus = 'researching'
          }
        } else {
          const started = await startProductResearchJob(ctx, product.id, {
            onCooldown: 'skip',
            skipOnPermanentFailure: true,
          })
          if (started.job && !ready) {
            profileStatus = 'researching'
          }
        }
      }
    }
  }

  const [activeFacts, activeLessons, capacityRows, allConfirmedCompetitors] = await Promise.all([
    ctx.db.collection('marketFacts').list({ where: { market: market.id, status: 'active' }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 }),
    ctx.db.collection('marketLessons').list({ where: { market: market.id, status: 'active' }, orderBy: { field: 'number', direction: 'asc' }, limit: 100 }),
    ctx.db.collection('marketCapacities').list({ where: { market: market.id }, limit: 1 }),
    ctx.db.collection('competitors').list({ where: { market: market.id, status: 'confirmed' }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 200 }),
  ])
  const confirmedCompetitors = selectUspCompetitors(allConfirmedCompetitors)
  const facts = activeFacts.map((item) => ({ id: item.id, question: item.question, answer: item.answer, source: item.source }))
  const lessons = activeLessons.map((item) => ({ id: item.id, number: item.number, text: item.text, appliesTo: item.appliesTo ?? null, kind: item.kind }))
  const cap = capacityRows[0] ?? null

  const confirmedIcp = market.icpConfirmedAt ? sanitizeStructuredIcp(market.icpStructured) : null
  const confirmedPersonas =
    market.icpConfirmedAt && market.confirmedIcpVersion
      ? sanitizePersonas(await loadVersionPersonas(ctx, market.confirmedIcpVersion))
      : null
  const mappedCompetitors = confirmedCompetitors.map((c) => {
    const groundedProfile = isCompetitorProfileGroundingCurrent(c.profile) ? c.profile : null
    return {
      name: c.name.slice(0, 160),
      domain: c.domain.slice(0, 253),
      positioning: (groundedProfile?.positioning?.text ?? '').slice(0, 500),
      weaknesses: (groundedProfile?.weaknesses ?? []).map((w) => w.text.slice(0, 300)).slice(0, 10),
    }
  })

  const uspFresh = isUspMatrixFresh(market.uspMatrix, market.uspInputSignature, product, confirmedCompetitors)

  return {
    id: market.id,
    code: market.code,
    name: market.name,
    language: market.language,
    icpSummary: market.icpSummary ?? null,
    productName: product?.name ?? market.product ?? null,
    productUrl: product?.website ?? market.productUrl ?? null,
    productProfileStatus: profileStatus,
    productProfileSource: profileSource,
    productProfile: ready ? (product?.profile ?? null) : null,
    productProfileUpdatedAt: ready ? (product?.profileUpdatedAt ?? null) : null,
    productProfileGaps: ready ? (product?.profileGaps ?? null) : null,
    facts,
    lessons,
    factsBlock: formatActiveFactsBlock(facts),
    lessonsBlock: formatActiveLessonsBlock(lessons),
    ...(confirmedIcp ? { icp: confirmedIcp } : {}),
    ...(confirmedPersonas ? { personas: confirmedPersonas } : {}),
    ...(mappedCompetitors.length > 0 ? { competitors: mappedCompetitors } : {}),
    uspBlock: uspFresh ? (market.uspMatrix ?? null) : null,
    ...(cap
      ? {
          capacity: {
            reportedAt: cap.reportedAt,
            mailboxes: cap.mailboxes,
            firstTouchSlotsPerDay: cap.firstTouchSlotsPerDay,
          },
        }
      : {}),
  }
}
