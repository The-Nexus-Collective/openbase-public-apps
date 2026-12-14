import { f, type RecordOf, type TriggerEvent, type Where } from '@openbase/app-sdk'
import {
  createWorker,
  defineAction,
  defineTrigger,
  OpenBaseError,
  widget,
  type AccessClient,
  type ActionContext,
  type AtomicRecordOperation,
} from '@openbase/app-sdk/server'
import app, {
  BLOCKLIST_KINDS,
  DEAL_STATUSES,
  DEFAULT_VETO_MINUTES,
  MAX_VETO_MINUTES,
  MIN_VETO_MINUTES,
  MODEL,
  ROOM_BUYER_ROLES,
  SIGNATURE_STATUSES,
  SUPPRESSION_REASONS,
  TOUCH_KINDS,
  TRUST_LEVELS,
  WORKSPACE_POLICY_KEY,
} from '../openbase.app'
import {
  ACCOUNT_TIERS,
  BUYING_ROLES,
  LEAD_BASES,
  MESSAGE_CHANNELS,
  STAGE_TYPES,
  type DealLogSource,
  type DealNextStep,
  type DomainEligibilityReason,
  type DossierFact,
} from '../shared/contracts'
import { parseCsv } from './csv'
import {
  buildIdempotencyKey,
  callCrm,
  checkCrmMayContact,
  DEFAULT_MOVE_BATCH_SIZE,
  erasePersonCopies,
  fetchDefaultCrmPipeline,
  getCrmBridgeStatus,
  linkCrmAffiliation,
  mapPipelineChannelToConsentChannel,
  mapPipelineStageToCrmStage,
  mapPipelineTouchToActivityKind,
  openCrmDeal,
  probeCrmHolder,
  reconcileErasedPeople,
  recordCrmActivity,
  runMoveToCrm,
  toCrmMinorAmount,
  upsertCrmOrganization,
  upsertCrmPerson,
  upsertOutboundLeadRecord,
  upsertTargetAccountRecord,
  type OutboundLeadRow,
} from './bridge'
import { BRIDGE_SERVER_MESSAGES } from '../shared/bridge-strings'
import {
  clampVetoMinutes,
  CONSENTED_BASES,
  consentFallbackChannel,
  DAY_MS,
  deriveEffectivePolicy,
  DOMAIN_CONTACT_CAP_DAYS,
  DOSSIER_RETENTION_DAYS,
  dossierDedupeKey,
  evaluateColdEmailMarketBasis,
  evaluateRehabEntry,
  evaluateRehabRecovery,
  formatDealActivityNote,
  isStrictIsoDateTime,
  NEGATIVE_COOLDOWN_DAYS,
  normalizeBlocklistValue,
  normalizeDomainValue,
  normalizePlaceType,
  pickPrimaryNextStep,
  rankDossierFacts,
  REHAB_DAILY_CAP,
  REHAB_WINDOW_DAYS,
  shouldApproveOnVetoTimer,
  validateDealLogInput,
  validateDossierFactList,
} from './rules'

type AppCollections = typeof app.collections
type PolicyRow = RecordOf<AppCollections['policies']>
type ProposalRow = RecordOf<AppCollections['proposals']>
type LeadRow = RecordOf<AppCollections['leads']>
type TouchRow = RecordOf<AppCollections['touches']>
type Channel = (typeof MESSAGE_CHANNELS)[number]
type TrustLevel = (typeof TRUST_LEVELS)[number]

const FREE_MAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'yahoo.com',
  'icloud.com',
  'proton.me',
  'protonmail.com',
])

const SCAN_MAX_PAGES = 100
const SCAN_PAGE_SIZE = 200

type RawFormatsBridge = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: string; result?: unknown }>
  list: (format: string, options?: { limit?: number }) => Promise<{ items: Array<Record<string, unknown>> }>
}

async function callContract<T>(
  formats: unknown,
  format: string,
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<T | null> {
  const bridge = formats as RawFormatsBridge
  const res = await bridge
    .call(format, action, input, options)
    .catch((): { status: string; result?: unknown } => ({ status: 'none' }))
  if (res.status === 'none') return null
  return (res.result ?? null) as T | null
}

function safeJsonParse<T>(raw: string): T | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  try {
    return JSON.parse(cleaned) as T
  } catch {
    return null
  }
}

const TOUCH_POINTS: Record<(typeof TOUCH_KINDS)[number], number> = {
  sent: 2,
  replied: 20,
  positive_reply: 45,
  ooo: 1,
  bounced: -50,
  unsubscribed: -100,
  meeting_booked: 70,
  note: 3,
  auto_reply: 0,
  negative_reply: -25,
  neutral_reply: 15,
}

function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new OpenBaseError(400, 'invalid_email', 'Work email address is invalid.')
  }
  return email
}

function normalizeDomain(raw: string | undefined, fallbackEmail?: string): string | undefined {
  return normalizeDomainValue(raw, fallbackEmail)
}

function recordIdOf(raw: string): string {
  const trimmed = raw.trim()
  const idx = trimmed.lastIndexOf(':')
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

function marketKeyOf(marketRef: string | null | undefined): string {
  const trimmed = marketRef?.trim()
  return trimmed ? recordIdOf(trimmed) : WORKSPACE_POLICY_KEY
}

function isCorporateDomain(domain: string | undefined): domain is string {
  return Boolean(domain && domain.includes('.') && !FREE_MAIL_DOMAINS.has(domain))
}

async function scanWindow<K extends keyof AppCollections & string>(
  ctx: ActionContext<AppCollections>,
  collection: K,
  where?: Where,
  maxPages = SCAN_MAX_PAGES,
): Promise<{ items: RecordOf<AppCollections[K]>[]; complete: boolean }> {
  const items: RecordOf<AppCollections[K]>[] = []
  let after: string | undefined
  for (let page = 0; page < maxPages; page++) {
    const res = await ctx.db.collection(collection).window({
      ...(where ? { where } : {}),
      limit: SCAN_PAGE_SIZE,
      ...(after ? { after } : {}),
    })
    items.push(...(res.items as RecordOf<AppCollections[K]>[]))
    if (!res.hasAfter || !res.after) return { items, complete: true }
    after = res.after
  }
  return { items, complete: false }
}

async function requireAdmin(role: string, access: AccessClient): Promise<void> {
  if (role === 'admin') return
  const me = await access.me()
  if (!me.isAdmin) {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins can manage Pipeline integrations, blocklists and trust policies.')
  }
}

/** An app acting as itself gets through only when an admin listed it as a caller. */
async function requireAllowedApp(ctx: ActionContext<AppCollections>): Promise<void> {
  const caller = ctx.user.app
  if (!caller) return
  const [integration] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
  if (!integration?.callers?.includes(caller.id)) {
    throw new OpenBaseError(403, 'forbidden', 'An admin has not allowed this app to use Pipeline yet.')
  }
}

/** Dossier reads require a separate explicit grant from an admin, distinct from write/caller grants. */
async function requireDossierReaderApp(ctx: ActionContext<AppCollections>): Promise<void> {
  const caller = ctx.user.app
  if (!caller) return
  const [integration] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
  if (!integration?.dossierReaders?.includes(caller.id)) {
    throw new OpenBaseError(403, 'forbidden', 'An admin has not allowed this app to read personal dossier facts yet.')
  }
}

async function requireRepOrApp(ctx: ActionContext<AppCollections>): Promise<void> {
  if (ctx.user.app) {
    await requireAllowedApp(ctx)
    return
  }
  if (ctx.user.role === 'admin') return
  const me = await ctx.access.me()
  if (!me.isAdmin && !me.roles.includes('rep')) {
    throw new OpenBaseError(403, 'forbidden', 'Only Account Executives or authorized GTM apps can mutate Pipeline records.')
  }
}

async function requireRepPerson(ctx: ActionContext<AppCollections>): Promise<void> {
  if (ctx.user.app) {
    throw new OpenBaseError(403, 'forbidden', 'Logging deal notes and next steps must run as a person with deal write access.')
  }
  if (ctx.user.role === 'admin') return
  const me = await ctx.access.me()
  if (!me.isAdmin && !me.roles.includes('rep')) {
    throw new OpenBaseError(403, 'forbidden', 'Only Account Executives or workspace admins can update deals.')
  }
}

async function requireReaderOrApp(ctx: ActionContext<AppCollections>): Promise<void> {
  if (ctx.user.app) {
    await requireAllowedApp(ctx)
    return
  }
  if (ctx.user.role === 'admin') return
  const me = await ctx.access.me()
  if (!me.isAdmin && !me.roles.includes('rep') && !me.roles.includes('analyst')) {
    throw new OpenBaseError(403, 'forbidden', 'Only Account Executives, Revenue Analysts or authorized GTM apps can read Pipeline analytics.')
  }
}

async function readWorkspaceReaders(ctx: ActionContext<AppCollections>): Promise<string[]> {
  const rows = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
  return rows[0]?.readers ?? []
}

function isSuppressionActive(sup: { expiresAt?: string | null } | undefined, nowMs = Date.now()): boolean {
  if (!sup) return false
  if (!sup.expiresAt) return true
  const expMs = Date.parse(sup.expiresAt)
  return Number.isNaN(expMs) || expMs > nowMs
}

async function findSuppression(
  ctx: ActionContext<AppCollections>,
  email: string,
): Promise<{ suppressed: boolean; reason: (typeof SUPPRESSION_REASONS)[number] | null }> {
  const normalized = normalizeEmail(email)
  const domain = normalizeDomain(undefined, normalized)
  const nowMs = Date.now()
  const direct = await ctx.db.collection('suppressions').list({ where: { targetKey: normalized }, limit: 1 })
  if (isSuppressionActive(direct[0], nowMs)) return { suppressed: true, reason: direct[0]!.reason }
  if (domain) {
    const domainHit = await ctx.db.collection('suppressions').list({ where: { targetKey: domain }, limit: 1 })
    if (isSuppressionActive(domainHit[0], nowMs)) return { suppressed: true, reason: domainHit[0]!.reason }
  }
  return { suppressed: false, reason: null }
}

async function findDomainSuppression(
  ctx: ActionContext<AppCollections>,
  domain: string,
): Promise<{ suppressed: boolean; reason: (typeof SUPPRESSION_REASONS)[number] | null }> {
  const domainHit = await ctx.db.collection('suppressions').list({ where: { targetKey: domain }, limit: 1 })
  if (isSuppressionActive(domainHit[0])) return { suppressed: true, reason: domainHit[0]!.reason }
  return { suppressed: false, reason: null }
}

async function computeMarketSlaDue(ctx: ActionContext<AppCollections>, marketRef: string | null | undefined): Promise<string> {
  let slaMinutes = 15
  if (marketRef) {
    const market = (await ctx.formats.get(marketRef).catch(() => null)) as Record<string, unknown> | null
    const raw = Number(market?.slaMinutes)
    if (Number.isFinite(raw) && raw >= 1) slaMinutes = raw
  }
  return new Date(Date.now() + slaMinutes * 60_000).toISOString()
}

type ResolvedPolicy = {
  policy: PolicyRow | null
  scope: 'market' | 'workspace' | 'default'
  marketKey: string
  trustLevel: TrustLevel
  vetoMinutes: number
  dailyCap: number
  inRehab: boolean
  rehabReason: string | null
}

async function resolveEffectivePolicy(
  ctx: ActionContext<AppCollections>,
  marketRef: string | null | undefined,
  channel: Channel,
  kind: string,
): Promise<ResolvedPolicy> {
  const mKey = marketKeyOf(marketRef)
  let policy: PolicyRow | null = null
  let scope: 'market' | 'workspace' | 'default' = 'default'

  if (mKey !== WORKSPACE_POLICY_KEY) {
    const marketRows = await ctx.db
      .collection('policies')
      .list({ where: { marketKey: mKey, channel, kind }, limit: 1 })
    if (marketRows[0]) {
      policy = marketRows[0]
      scope = 'market'
    }
  }
  if (!policy) {
    const wsRows = await ctx.db
      .collection('policies')
      .list({ where: { marketKey: WORKSPACE_POLICY_KEY, channel, kind }, limit: 1 })
    if (wsRows[0]) {
      policy = wsRows[0]
      scope = 'workspace'
    } else {
      // Existing pre-W4 policy rows have no marketKey and serve as workspace fallback.
      const legacyWs = await ctx.db
        .collection('policies')
        .list({ where: { marketKey: null, channel, kind }, limit: 1 })
      if (legacyWs[0]) {
        policy = legacyWs[0]
        scope = 'workspace'
      }
    }
  }

  const rehabState =
    mKey !== WORKSPACE_POLICY_KEY
      ? (
          await ctx.db
            .collection('rehabStates')
            .list({ where: { marketKey: mKey, channel }, limit: 1 })
        )[0] ?? null
      : null

  const derived = deriveEffectivePolicy({ policy, rehabState })

  return {
    policy,
    scope,
    marketKey: mKey,
    trustLevel: derived.trustLevel,
    vetoMinutes: derived.vetoMinutes,
    dailyCap: derived.dailyCap,
    inRehab: derived.inRehab,
    rehabReason: derived.rehabReason,
  }
}

function utcDayBounds(nowMs = Date.now()): { dayStart: string; nextDayStart: string } {
  const dayStart = `${new Date(nowMs).toISOString().slice(0, 10)}T00:00:00.000Z`
  const nextDayStart = new Date(Date.parse(dayStart) + DAY_MS).toISOString()
  return { dayStart, nextDayStart }
}

async function countApprovedToday(
  ctx: ActionContext<AppCollections>,
  params: { marketKey: string; scope: 'market' | 'workspace' | 'default'; channel: Channel; kind: string },
): Promise<number> {
  const { dayStart, nextDayStart } = utcDayBounds()
  const timeRange = { gte: dayStart, lt: nextDayStart }
  const marketFilter: Where =
    params.scope === 'market' && params.marketKey !== WORKSPACE_POLICY_KEY ? { marketKey: params.marketKey } : {}
  const [byDecided, byLegacyCreated] = await Promise.all([
    ctx.db.collection('proposals').count({
      ...marketFilter,
      channel: params.channel,
      kind: params.kind,
      status: { in: ['approved', 'executed'] },
      decidedAt: timeRange,
    }),
    ctx.db.collection('proposals').count({
      ...marketFilter,
      channel: params.channel,
      kind: params.kind,
      status: { in: ['approved', 'executed'] },
      decidedAt: null,
      createdAt: timeRange,
    }),
  ])
  return byDecided + byLegacyCreated
}

async function countChannelApprovedToday(
  ctx: ActionContext<AppCollections>,
  marketKey: string,
  channel: Channel,
): Promise<number> {
  const { dayStart, nextDayStart } = utcDayBounds()
  const timeRange = { gte: dayStart, lt: nextDayStart }
  const marketFilter: Where = marketKey !== WORKSPACE_POLICY_KEY ? { marketKey } : {}
  const [byDecided, byLegacyCreated] = await Promise.all([
    ctx.db.collection('proposals').count({
      ...marketFilter,
      channel,
      status: { in: ['approved', 'executed'] },
      decidedAt: timeRange,
    }),
    ctx.db.collection('proposals').count({
      ...marketFilter,
      channel,
      status: { in: ['approved', 'executed'] },
      decidedAt: null,
      createdAt: timeRange,
    }),
  ])
  return byDecided + byLegacyCreated
}

/**
 * Counts sends today for a market+channel by send/execution time (not proposal creation time):
 * `sent` touches whose `occurredAt` (or legacy `createdAt`) falls in today's UTC day, plus
 * proposals marked `executed` whose `executedAt` (or legacy `updatedAt`) falls in today's UTC day.
 */
async function countSendsToday(
  ctx: ActionContext<AppCollections>,
  params: { marketKey: string; channel: Channel },
): Promise<number> {
  const { dayStart, nextDayStart } = utcDayBounds()
  const timeRange = { gte: dayStart, lt: nextDayStart }
  const marketFilter: Where = params.marketKey !== WORKSPACE_POLICY_KEY ? { marketKey: params.marketKey } : {}

  const [sentTouches, legacySentTouches, executedProposals, legacyExecutedProposals] = await Promise.all([
    ctx.db.collection('touches').count({
      ...marketFilter,
      channel: params.channel,
      kind: 'sent',
      occurredAt: timeRange,
    }),
    ctx.db.collection('touches').count({
      ...marketFilter,
      channel: params.channel,
      kind: 'sent',
      occurredAt: null,
      createdAt: timeRange,
    }),
    ctx.db.collection('proposals').count({
      ...marketFilter,
      channel: params.channel,
      status: 'executed',
      executedAt: timeRange,
    }),
    ctx.db.collection('proposals').count({
      ...marketFilter,
      channel: params.channel,
      status: 'executed',
      executedAt: null,
      updatedAt: timeRange,
    }),
  ])

  return sentTouches + legacySentTouches + executedProposals + legacyExecutedProposals
}

type GateLeadSubject = {
  contactEmail: string
  market?: string | null
  status: string
  suppressionState: string
  basis: string
  personRef?: string | null
  linkedinUrl?: string | null
}

type ProposalGateResult =
  | {
      allowed: true
      effectivePolicy: ResolvedPolicy
      marketRec: Record<string, unknown> | null
    }
  | {
      allowed: false
      code: 'suppressed' | 'lead_closed' | 'crm_may_contact_denied' | 'consent_required' | 'market_unavailable'
      reason: string
      effectivePolicy: ResolvedPolicy
      marketRec: Record<string, unknown> | null
    }

async function evaluateProposalGate(
  ctx: ActionContext<AppCollections>,
  params: { lead: GateLeadSubject; channel: Channel; kind: string },
): Promise<ProposalGateResult> {
  const { lead, channel, kind } = params
  const [sup, marketRec, effectivePolicy] = await Promise.all([
    findSuppression(ctx, lead.contactEmail),
    lead.market ? ((ctx.formats.get(lead.market).catch(() => null)) as Promise<Record<string, unknown> | null>) : Promise.resolve(null),
    resolveEffectivePolicy(ctx, lead.market, channel, kind),
  ])

  if (sup.suppressed || lead.suppressionState !== 'active' || lead.status === 'suppressed') {
    const supCode = sup.reason ?? lead.suppressionState
    return {
      allowed: false,
      code: 'suppressed',
      reason: `suppressed: recipient is on the workspace suppression list (${supCode}).`,
      effectivePolicy,
      marketRec,
    }
  }

  if (lead.status === 'closed') {
    return {
      allowed: false,
      code: 'lead_closed',
      reason: 'lead_closed: lead is already closed.',
      effectivePolicy,
      marketRec,
    }
  }

  // When OpenCRM is installed, verify person@1.mayContact before proposing or sending (ADR 0095 §3a).
  const consentChannel = mapPipelineChannelToConsentChannel(channel)
  if (consentChannel) {
    const crmCheck = await checkCrmMayContact(ctx, {
      personRef: lead.personRef ?? null,
      email: lead.contactEmail,
      channel: consentChannel,
    })
    if (crmCheck.status === 'forbidden') {
      return {
        allowed: false,
        code: 'crm_may_contact_denied',
        reason: 'crm_may_contact_unavailable: OpenCRM caller permission is required to verify direct-marketing consent.',
        effectivePolicy,
        marketRec,
      }
    }
    if (crmCheck.status === 'ok' && !crmCheck.result.allowed) {
      return {
        allowed: false,
        code: 'crm_may_contact_denied',
        reason: `crm_may_contact_${crmCheck.result.reason}: OpenCRM declined direct marketing on ${consentChannel} (${crmCheck.result.reason}).`,
        effectivePolicy,
        marketRec,
      }
    }
  }

  const contactBasis = typeof marketRec?.contactBasis === 'string' ? marketRec.contactBasis : null
  const coldEmailDecision = evaluateColdEmailMarketBasis(contactBasis, channel, lead.basis)
  if (coldEmailDecision === 'consent_required') {
    return {
      allowed: false,
      code: 'consent_required',
      reason:
        'consent_required: target market requires explicit consent; cold email is refused without consent on record. A manual call or LinkedIn task is queued instead.',
      effectivePolicy,
      marketRec,
    }
  }
  if (coldEmailDecision === 'market_unavailable') {
    return {
      allowed: false,
      code: 'market_unavailable',
      reason:
        'market_unavailable: target market could not be read or does not explicitly allow cold email (opt_out or legitimate_interest).',
      effectivePolicy,
      marketRec,
    }
  }

  return { allowed: true, effectivePolicy, marketRec }
}

async function aggregateChannelTouchesSince(
  ctx: ActionContext<AppCollections>,
  marketKey: string,
  channel: Channel,
  sinceIso: string,
  strictAfter = false,
): Promise<{ sends: number; bounces: number; unsubscribes: number }> {
  const timeCond = strictAfter ? { gt: sinceIso } : { gte: sinceIso }
  const rows = await ctx.db.collection('touches').balance({
    sum: ['points'],
    groupBy: ['kind'],
    where: {
      marketKey,
      channel,
      kind: { in: ['sent', 'bounced', 'unsubscribed'] },
      occurredAt: timeCond,
    },
  })
  let sends = 0
  let bounces = 0
  let unsubscribes = 0
  for (const row of rows) {
    if (row.group.kind === 'sent') sends += row.count
    else if (row.group.kind === 'bounced') bounces += row.count
    else if (row.group.kind === 'unsubscribed') unsubscribes += row.count
  }

  // Account for any legacy touches that predated occurredAt on this marketKey+channel.
  const legacyCount = await ctx.db.collection('touches').count({
    marketKey,
    channel,
    kind: { in: ['sent', 'bounced', 'unsubscribed'] },
    occurredAt: null,
    createdAt: timeCond,
  })
  if (legacyCount > 0) {
    const legacy = await ctx.db.collection('touches').balance({
      sum: ['points'],
      groupBy: ['kind'],
      where: {
        marketKey,
        channel,
        kind: { in: ['sent', 'bounced', 'unsubscribed'] },
        occurredAt: null,
        createdAt: timeCond,
      },
    })
    for (const row of legacy) {
      if (row.group.kind === 'sent') sends += row.count
      else if (row.group.kind === 'bounced') bounces += row.count
      else if (row.group.kind === 'unsubscribed') unsubscribes += row.count
    }
  }
  return { sends, bounces, unsubscribes }
}

/**
 * Migrates legacy policy rows that stored rehab state directly on `policies` (`rehabSince`,
 * `preRehabTrustLevel`, `preRehabDailyCap`) into `rehabStates` and restores their configured
 * trust level and daily cap so policies can never be stranded at manual.
 */
async function migrateLegacyRehabPolicies(
  ctx: ActionContext<AppCollections>,
  filter?: { marketKey?: string; channel?: Channel },
): Promise<number> {
  const where: Where = {
    rehabSince: { empty: false },
    ...(filter?.marketKey ? { marketKey: filter.marketKey } : {}),
    ...(filter?.channel ? { channel: filter.channel } : {}),
  }
  const legacyScan = await scanWindow(ctx, 'policies', where)
  if (legacyScan.items.length === 0) return 0
  const nowIso = new Date().toISOString()
  let migrated = 0

  for (const p of legacyScan.items) {
    const mKey = p.marketKey ?? WORKSPACE_POLICY_KEY
    if (mKey !== WORKSPACE_POLICY_KEY) {
      const existingRehab = await ctx.db
        .collection('rehabStates')
        .list({ where: { marketKey: mKey, channel: p.channel }, limit: 1 })
      if (!existingRehab[0]) {
        await ctx.db
          .collection('rehabStates')
          .insert({
            marketKey: mKey,
            market: p.market ?? null,
            channel: p.channel,
            inRehab: true,
            rehabSince: p.rehabSince ?? nowIso,
            rehabReason: p.rehabReason ?? 'Migrated active channel rehab state.',
            sends7d: 0,
            bounces7d: 0,
            unsubscribes7d: 0,
            sendsSinceRehab: 0,
            lastEvaluatedAt: nowIso,
          })
          .catch((err) => {
            if (!(err instanceof OpenBaseError && err.code === 'conflict')) throw err
          })
      }
    }

    await ctx.db
      .collection('policies')
      .update(
        p.id,
        {
          trustLevel: p.preRehabTrustLevel ?? p.trustLevel,
          dailyCap: p.preRehabDailyCap ?? p.dailyCap,
          rehabSince: null,
          rehabReason: null,
          preRehabTrustLevel: null,
          preRehabDailyCap: null,
        },
        { expectedVersion: p.version },
      )
      .catch((err) => {
        if (!(err instanceof OpenBaseError && err.code === 'conflict')) throw err
      })
    migrated += 1
  }
  return migrated
}

async function pullPendingVetoProposalsForRehab(
  ctx: ActionContext<AppCollections>,
  params: { marketKey: string; channel: Channel; reason: string | null },
): Promise<void> {
  const pendingVeto = await scanWindow(ctx, 'proposals', {
    marketKey: params.marketKey,
    channel: params.channel,
    status: 'pending',
    vetoDeadline: { empty: false },
  })
  for (const prop of pendingVeto.items) {
    await ctx.timers.cancel({ trigger: 'vetoWindowExpired', key: prop.id }).catch(() => null)
    await ctx.db
      .collection('proposals')
      .update(
        prop.id,
        {
          vetoDeadline: null,
          vetoMinutes: null,
          blockReason: params.reason ?? 'Held for manual review: channel entered rehab.',
        },
        { expectedVersion: prop.version },
      )
      .catch((err) => {
        if (!(err instanceof OpenBaseError && err.code === 'conflict')) throw err
      })
  }
}

async function syncPendingVetoProposalsForPolicy(
  ctx: ActionContext<AppCollections>,
  params: { marketKey: string; channel: Channel; kind: string },
): Promise<void> {
  const where: Where = {
    channel: params.channel,
    kind: params.kind,
    status: 'pending',
    vetoDeadline: { empty: false },
    ...(params.marketKey !== WORKSPACE_POLICY_KEY ? { marketKey: params.marketKey } : {}),
  }
  const pending = await scanWindow(ctx, 'proposals', where)
  for (const prop of pending.items) {
    const propMarketKey = prop.marketKey ?? WORKSPACE_POLICY_KEY
    // Updating the workspace fallback must not touch proposals whose market has its own override.
    if (params.marketKey === WORKSPACE_POLICY_KEY && propMarketKey !== WORKSPACE_POLICY_KEY) {
      const override = await ctx.db
        .collection('policies')
        .list({ where: { marketKey: propMarketKey, channel: params.channel, kind: params.kind }, limit: 1 })
      if (override[0]) continue
    }
    const effective = await resolveEffectivePolicy(ctx, prop.marketKey, prop.channel, prop.kind)
    if (effective.trustLevel === 'manual') {
      await ctx.timers.cancel({ trigger: 'vetoWindowExpired', key: prop.id }).catch(() => null)
      await ctx.db
        .collection('proposals')
        .update(
          prop.id,
          {
            vetoDeadline: null,
            vetoMinutes: null,
            blockReason: effective.inRehab
              ? effective.rehabReason ?? 'Held for manual review: channel is in rehab.'
              : 'Held for manual review: policy changed to manual during veto window.',
          },
          { expectedVersion: prop.version },
        )
        .catch((err) => {
          if (!(err instanceof OpenBaseError && err.code === 'conflict')) throw err
        })
      continue
    }
    if (effective.trustLevel === 'veto_15m' && prop.vetoMinutes !== effective.vetoMinutes) {
      const baseMs = Date.parse(prop.createdAt)
      const recomputedDeadline = new Date(
        (Number.isFinite(baseMs) ? baseMs : Date.now()) + effective.vetoMinutes * 60_000,
      ).toISOString()
      const updated = await ctx.db
        .collection('proposals')
        .update(
          prop.id,
          {
            vetoMinutes: effective.vetoMinutes,
            vetoDeadline: recomputedDeadline,
          },
          { expectedVersion: prop.version },
        )
        .catch((err) => {
          if (err instanceof OpenBaseError && err.code === 'conflict') return null
          throw err
        })
      if (updated) {
        await ctx.timers.set({
          trigger: 'vetoWindowExpired',
          key: prop.id,
          at: recomputedDeadline,
          data: { proposalId: prop.id, vetoDeadline: recomputedDeadline },
        })
      }
    }
  }
}

/** Releases activeDomainClaim on any closed or suppressed lead whose one-shot trigger was missed. */
async function reconcileStaleDomainClaims(ctx: ActionContext<AppCollections>): Promise<number> {
  const stale = await scanWindow(ctx, 'leads', {
    status: { in: ['closed', 'suppressed'] },
    activeDomainClaim: { empty: false },
  })
  let released = 0
  for (const lead of stale.items) {
    await ctx.db
      .collection('leads')
      .update(lead.id, { activeDomainClaim: null }, { expectedVersion: lead.version })
      .catch((err) => {
        if (!(err instanceof OpenBaseError && err.code === 'conflict')) throw err
      })
    released += 1
  }
  return released
}

async function evaluateChannelRehab(
  ctx: ActionContext<AppCollections>,
  params: { marketKey: string; marketRef: string | null; channel: Channel; triggerOccurredAt?: string | null },
): Promise<{ inRehab: boolean; transitioned: 'entered' | 'recovered' | 'none'; reason: string | null }> {
  const { marketKey, marketRef, channel } = params
  if (!marketKey || marketKey === WORKSPACE_POLICY_KEY) {
    return { inRehab: false, transitioned: 'none', reason: null }
  }

  await migrateLegacyRehabPolicies(ctx, { marketKey, channel })

  // Optimistic concurrency loop (`expectedVersion` on updates + unique `[marketKey, channel]` on inserts)
  // serializes concurrent evaluations between the daily sweep and touch triggers.
  for (let attempt = 0; attempt < 3; attempt++) {
    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    const sevenDaysAgoMs = nowMs - REHAB_WINDOW_DAYS * DAY_MS
    const existingRows = await ctx.db
      .collection('rehabStates')
      .list({ where: { marketKey, channel }, limit: 1 })
    const existing = existingRows[0] ?? null

    const floorMs = existing?.deliverabilitySince
      ? Math.max(sevenDaysAgoMs, Date.parse(existing.deliverabilitySince))
      : sevenDaysAgoMs
    const floorIso = new Date(floorMs).toISOString()
    const stats7d = await aggregateChannelTouchesSince(ctx, marketKey, channel, floorIso, false)

    try {
      if (existing?.inRehab && existing.rehabSince) {
        const sinceStats = await aggregateChannelTouchesSince(ctx, marketKey, channel, existing.rehabSince, true)
        const recovery = evaluateRehabRecovery(sinceStats)
        if (recovery.recovered) {
          await ctx.db.collection('rehabStates').update(
            existing.id,
            {
              inRehab: false,
              rehabSince: null,
              rehabReason: null,
              deliverabilitySince: nowIso,
              sends7d: stats7d.sends,
              bounces7d: stats7d.bounces,
              unsubscribes7d: stats7d.unsubscribes,
              sendsSinceRehab: sinceStats.sends,
              recoveredAt: nowIso,
              lastEvaluatedAt: nowIso,
            },
            { expectedVersion: existing.version },
          )
          return { inRehab: false, transitioned: 'recovered', reason: recovery.reason }
        }

        await ctx.db.collection('rehabStates').update(
          existing.id,
          {
            sends7d: stats7d.sends,
            bounces7d: stats7d.bounces,
            unsubscribes7d: stats7d.unsubscribes,
            sendsSinceRehab: sinceStats.sends,
            lastEvaluatedAt: nowIso,
          },
          { expectedVersion: existing.version },
        )
        return { inRehab: true, transitioned: 'none', reason: existing.rehabReason ?? null }
      }

      const entry = evaluateRehabEntry(stats7d)
      if (!entry.shouldEnter) {
        if (existing) {
          await ctx.db.collection('rehabStates').update(
            existing.id,
            {
              sends7d: stats7d.sends,
              bounces7d: stats7d.bounces,
              unsubscribes7d: stats7d.unsubscribes,
              lastEvaluatedAt: nowIso,
            },
            { expectedVersion: existing.version },
          )
        }
        return { inRehab: false, transitioned: 'none', reason: null }
      }

      // Anchor rehabSince at the triggering touch timestamp (or now) so strict `gt` counts only post-rehab touches.
      const triggerMs = params.triggerOccurredAt ? Date.parse(params.triggerOccurredAt) : Number.NaN
      const rehabSinceIso = Number.isFinite(triggerMs) && triggerMs > nowMs ? params.triggerOccurredAt! : nowIso

      if (existing) {
        await ctx.db.collection('rehabStates').update(
          existing.id,
          {
            market: marketRef ?? existing.market ?? null,
            inRehab: true,
            rehabSince: rehabSinceIso,
            rehabReason: entry.reason,
            sends7d: stats7d.sends,
            bounces7d: stats7d.bounces,
            unsubscribes7d: stats7d.unsubscribes,
            sendsSinceRehab: 0,
            lastEvaluatedAt: nowIso,
          },
          { expectedVersion: existing.version },
        )
      } else {
        await ctx.db.collection('rehabStates').insert({
          marketKey,
          market: marketRef,
          channel,
          inRehab: true,
          rehabSince: rehabSinceIso,
          rehabReason: entry.reason,
          sends7d: stats7d.sends,
          bounces7d: stats7d.bounces,
          unsubscribes7d: stats7d.unsubscribes,
          sendsSinceRehab: 0,
          lastEvaluatedAt: nowIso,
        })
      }

      await pullPendingVetoProposalsForRehab(ctx, { marketKey, channel, reason: entry.reason })
      return { inRehab: true, transitioned: 'entered', reason: entry.reason }
    } catch (err) {
      if (err instanceof OpenBaseError && err.code === 'conflict' && attempt < 2) {
        continue
      }
      if (err instanceof OpenBaseError && err.code === 'conflict') {
        const latest = (
          await ctx.db.collection('rehabStates').list({ where: { marketKey, channel }, limit: 1 })
        )[0]
        return {
          inRehab: Boolean(latest?.inRehab),
          transitioned: 'none',
          reason: latest?.inRehab ? (latest.rehabReason ?? null) : null,
        }
      }
      throw err
    }
  }

  return { inRehab: false, transitioned: 'none', reason: null }
}

async function prepareNewDossierFacts(
  ctx: ActionContext<AppCollections>,
  params: {
    subjectKey: string
    facts: readonly DossierFact[]
  },
): Promise<{ fact: DossierFact; dedupeKey: string; expiresAt: string }[]> {
  if (params.facts.length === 0) return []
  const byKey = new Map<string, { fact: DossierFact; dedupeKey: string; expiresAt: string }>()
  for (const fact of params.facts) {
    const key = await dossierDedupeKey(fact)
    const collectedMs = Date.parse(fact.collectedAt)
    const expiresAt = new Date(collectedMs + DOSSIER_RETENTION_DAYS * DAY_MS).toISOString()
    const prev = byKey.get(key)
    if (!prev || fact.confidence > prev.fact.confidence || collectedMs > Date.parse(prev.fact.collectedAt)) {
      byKey.set(key, { fact, dedupeKey: key, expiresAt })
    }
  }
  const candidateKeys = [...byKey.keys()]
  // Query existing keys when the caller can read dossierFacts; unique constraint still protects against races.
  const existing = await ctx.db
    .collection('dossierFacts')
    .list({ where: { subjectKey: params.subjectKey, dedupeKey: { in: candidateKeys } }, limit: 50 })
    .catch(() => [])
  const existingKeys = new Set(existing.map((r) => r.dedupeKey).filter((k): k is string => Boolean(k)))
  return [...byKey.values()].filter((entry) => !existingKeys.has(entry.dedupeKey))
}

async function appendStageTransition(
  ctx: ActionContext<AppCollections>,
  params: { entityKind: 'lead' | 'deal'; entityRef: string; person?: string | null; fromStage: string; toStage: string; note?: string },
): Promise<void> {
  if (params.fromStage === params.toStage) return
  const prior = await ctx.db
    .collection('stageHistory')
    .list({
      where: { entityKind: params.entityKind, entityRef: params.entityRef },
      orderBy: { field: 'createdAt', direction: 'desc' },
      limit: 1,
    })
  const lastAt = prior[0]?.createdAt ? Date.parse(prior[0].createdAt) : Date.now()
  const dwellMinutes = Math.max(0, Math.round((Date.now() - lastAt) / 60_000))
  await ctx.db.collection('stageHistory').insert({
    entityKind: params.entityKind,
    entityRef: params.entityRef,
    person: params.person ?? null,
    fromStage: params.fromStage,
    toStage: params.toStage,
    dwellMinutes,
    note: params.note ?? null,
  })
}

async function recomputeAccountIntent(ctx: ActionContext<AppCollections>, accountId: string): Promise<number> {
  const signalRows = await ctx.db.collection('signals').balance({
    sum: ['weight'],
    where: { account: accountId },
  })
  const intentScore = signalRows[0]?.sums.weight ?? 0
  await ctx.db.collection('accounts').update(accountId, { intentScore })
  return intentScore
}

async function recomputeTargetAccountIntent(ctx: ActionContext<AppCollections>, targetAccountId: string): Promise<number> {
  const signalRows = await ctx.db.collection('signals').balance({
    sum: ['weight'],
    where: { targetAccount: targetAccountId },
  })
  const intentScore = signalRows[0]?.sums.weight ?? 0
  await ctx.db.collection('targetAccounts').update(targetAccountId, { intentScore })
  return intentScore
}

async function recomputeLeadScore(ctx: ActionContext<AppCollections>, leadId: string): Promise<{ score: number; reasons: string }> {
  const lead = await ctx.db.collection('leads').get(leadId)
  if (!lead) return { score: 0, reasons: 'Lead missing' }
  const touchSum = await ctx.db.collection('touches').balance({
    sum: ['points'],
    where: { lead: leadId },
  })
  const touchScore = touchSum[0]?.sums.points ?? 0
  let accountIntent = 0
  if (lead.account) {
    const account = await ctx.db.collection('accounts').get(lead.account)
    accountIntent = account?.intentScore ?? 0
  }
  const score = Math.max(-100, Math.min(1_000, touchScore + accountIntent))
  const reasons = [
    `touches: ${touchScore >= 0 ? `+${touchScore}` : touchScore}`,
    `account intent: ${accountIntent >= 0 ? `+${accountIntent}` : accountIntent}`,
  ].join(' · ')
  await ctx.db.collection('leads').update(leadId, { score, scoreReasons: reasons })
  return { score, reasons }
}

async function recomputeOutboundLeadScore(
  ctx: ActionContext<AppCollections>,
  outboundLeadId: string,
): Promise<{ score: number; reasons: string }> {
  const ol = await ctx.db.collection('outboundLeads').get(outboundLeadId)
  if (!ol) return { score: 0, reasons: 'Lead missing' }
  const touchSum = await ctx.db.collection('touches').balance({
    sum: ['points'],
    where: { outboundLead: outboundLeadId },
  })
  const touchScore = touchSum[0]?.sums.points ?? 0
  let accountIntent = 0
  if (ol.targetAccount) {
    const ta = await ctx.db.collection('targetAccounts').get(ol.targetAccount)
    accountIntent = ta?.intentScore ?? 0
  }
  const score = Math.max(-100, Math.min(1_000, touchScore + accountIntent))
  const reasons = [
    `touches: ${touchScore >= 0 ? `+${touchScore}` : touchScore}`,
    `account intent: ${accountIntent >= 0 ? `+${accountIntent}` : accountIntent}`,
  ].join(' · ')
  await ctx.db.collection('outboundLeads').update(outboundLeadId, { score, scoreReasons: reasons })
  return { score, reasons }
}

async function evaluateDomainEligibility(
  ctx: ActionContext<AppCollections>,
  params: { market: string | null | undefined; domain: string; placeTypes?: readonly string[] },
): Promise<{ eligible: boolean; reason: DomainEligibilityReason | null }> {
  const domain = normalizeDomain(params.domain)
  if (!domain || !domain.includes('.')) {
    throw new OpenBaseError(400, 'invalid_domain', 'Domain must be a valid hostname.')
  }
  const mKey = marketKeyOf(params.market)
  const scopeKeys = mKey === WORKSPACE_POLICY_KEY ? [WORKSPACE_POLICY_KEY] : [mKey, WORKSPACE_POLICY_KEY]
  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const cutoff90dIso = new Date(nowMs - DOMAIN_CONTACT_CAP_DAYS * DAY_MS).toISOString()

  const normalizedPlaceTypes = Array.from(
    new Set((params.placeTypes ?? []).map(normalizePlaceType).filter(Boolean)),
  ).slice(0, 50)
  // The checks are read in rounds, each round together: most domains pass them all, so a round
  // costs one round trip instead of one per check, and a domain that fails one reads a few counts more.
  const freemail = FREE_MAIL_DOMAINS.has(domain)
  const [domainSup, blockedDomainCount, blockedTypeCount, existingAccounts] = await Promise.all([
    // 1. Global domain suppression (non-expired)
    findDomainSuppression(ctx, domain),
    // 2. Market / workspace blocklist (domains and Google place types)
    ctx.db.collection('marketBlocklist').count({ marketKey: { in: scopeKeys }, entryKind: 'domain', value: domain }),
    normalizedPlaceTypes.length > 0
      ? ctx.db.collection('marketBlocklist').count({ marketKey: { in: scopeKeys }, entryKind: 'place_type', value: { in: normalizedPlaceTypes } })
      : Promise.resolve(0),
    // 3. Existing account (exact query, no 500-row cap)
    freemail ? Promise.resolve([]) : ctx.db.collection('accounts').list({ where: { domain }, limit: 1 }),
  ])
  if (domainSup.suppressed) {
    return { eligible: false, reason: 'suppressed' }
  }
  if (blockedDomainCount > 0 || blockedTypeCount > 0) {
    return { eligible: false, reason: 'blocked' }
  }

  // Freemail domains are not company domains for account/pipeline/90-day domain caps.
  if (freemail) {
    return { eligible: true, reason: null }
  }

  const acct = existingAccounts[0] ?? null
  if (acct?.status === 'disqualified') {
    return { eligible: false, reason: 'blocked' }
  }
  if (acct?.status === 'customer') {
    return { eligible: false, reason: 'in_pipeline' }
  }

  const activeStatuses = ['new', 'engaged', 'qualified'] as const
  const [activeByDomain, activeByAccount, legacyNoDomainCount] = await Promise.all([
    ctx.db.collection('leads').count({ domain, status: { in: [...activeStatuses] } }),
    acct ? ctx.db.collection('leads').count({ account: acct.id, status: { in: [...activeStatuses] } }) : Promise.resolve(0),
    ctx.db.collection('leads').count({ domain: null }),
  ])
  if (activeByDomain > 0 || activeByAccount > 0) {
    return { eligible: false, reason: 'in_pipeline' }
  }

  // Legacy leads without domain or account populated: scan via cursor pagination only when any exist.
  let legacySuppressed = 0
  let legacyTotal = 0
  let legacyCooldown = false
  if (legacyNoDomainCount > 0) {
    const legacyScan = await scanWindow(ctx, 'leads', { domain: null })
    for (const l of legacyScan.items) {
      if (!l.contactEmail.endsWith(`@${domain}`)) continue
      legacyTotal += 1
      if (l.status === 'new' || l.status === 'engaged' || l.status === 'qualified') {
        return { eligible: false, reason: 'in_pipeline' }
      }
      if (l.suppressionState === 'suppressed' || l.status === 'suppressed') {
        legacySuppressed += 1
      }
      if (l.cooldownUntil && Date.parse(l.cooldownUntil) > nowMs) {
        legacyCooldown = true
      }
      if (l.basis === 'inbound' || l.basis === 'customer') {
        legacyCooldown = true
      }
    }
  }

  // Check if all known leads for this domain are suppressed (and none active).
  const [suppressedByDomain, totalByDomain, suppressedByAcct, totalByAcct] = await Promise.all([
    ctx.db.collection('leads').count({ domain, suppressionState: 'suppressed' }),
    ctx.db.collection('leads').count({ domain }),
    acct ? ctx.db.collection('leads').count({ account: acct.id, suppressionState: 'suppressed' }) : Promise.resolve(0),
    acct ? ctx.db.collection('leads').count({ account: acct.id }) : Promise.resolve(0),
  ])
  const knownTotal = totalByDomain + totalByAcct + legacyTotal
  const knownSuppressed = suppressedByDomain + suppressedByAcct + legacySuppressed
  if (knownTotal > 0 && knownSuppressed > 0 && knownSuppressed >= knownTotal) {
    return { eligible: false, reason: 'suppressed' }
  }

  // 4. Cooldown (account or lead cooldownUntil > now, or historical inbound/customer relationship)
  if (acct?.cooldownUntil && Date.parse(acct.cooldownUntil) > nowMs) {
    return { eligible: false, reason: 'cooldown' }
  }
  const [leadCooldownCount, acctLeadCooldownCount, inboundCount] = await Promise.all([
    ctx.db.collection('leads').count({ domain, cooldownUntil: { gt: nowIso } }),
    acct ? ctx.db.collection('leads').count({ account: acct.id, cooldownUntil: { gt: nowIso } }) : Promise.resolve(0),
    ctx.db.collection('leads').count({ domain, basis: { in: ['inbound', 'customer'] } }),
  ])
  if (legacyCooldown || leadCooldownCount > 0 || acctLeadCooldownCount > 0 || inboundCount > 0) {
    return { eligible: false, reason: 'cooldown' }
  }

  // 5. 90-day tenant-wide domain contact cap (outbound sent touches in the last 90 days)
  const [recentTouches, recentLegacyOccurred, legacyTouchCount] = await Promise.all([
    ctx.db.collection('touches').count({
      domain,
      direction: 'outbound',
      kind: 'sent',
      occurredAt: { gte: cutoff90dIso },
    }),
    ctx.db.collection('touches').count({
      domain,
      direction: 'outbound',
      kind: 'sent',
      occurredAt: null,
      createdAt: { gte: cutoff90dIso },
    }),
    // Fallback for legacy touches missing the domain column within the 90-day window.
    ctx.db.collection('touches').count({
      domain: null,
      direction: 'outbound',
      kind: 'sent',
      createdAt: { gte: cutoff90dIso },
    }),
  ])
  if (recentTouches > 0 || recentLegacyOccurred > 0) {
    return { eligible: false, reason: 'contacted_90d' }
  }

  if (legacyTouchCount > 0) {
    const domainLeadIds = new Set<string>()
    const domainLeads = await scanWindow(ctx, 'leads', { domain })
    for (const l of domainLeads.items) domainLeadIds.add(l.id)
    if (acct) {
      const acctLeads = await scanWindow(ctx, 'leads', { account: acct.id })
      for (const l of acctLeads.items) domainLeadIds.add(l.id)
    }
    if (domainLeadIds.size > 0) {
      const ids = [...domainLeadIds]
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50)
        const hit = await ctx.db.collection('touches').count({
          lead: { in: chunk },
          direction: 'outbound',
          kind: 'sent',
          createdAt: { gte: cutoff90dIso },
        })
        if (hit > 0) return { eligible: false, reason: 'contacted_90d' }
      }
    }
  }

  return { eligible: true, reason: null }
}

const grantApps = defineAction(
  app,
  {
    effect: 'write',
    title: 'Update app permissions',
    description:
      'Grants companion apps (such as Signals and Outreach) permission to read leads, accounts and deals, call Pipeline actions, and read personal dossier facts (admin only). Get workspace app IDs from appAccessChoices first.',
    input: {
      callers: f.apps({
        label: 'Allowed callers',
        description: 'Workspace app IDs (from appAccessChoices) allowed to write leads, accounts, touches and message proposals into Pipeline.',
      }),
      readers: f.apps({
        label: 'Allowed readers',
        description: 'Workspace app IDs (from appAccessChoices) allowed to read leads, accounts and deals in the background.',
      }),
      dossierReaders: f.apps({
        label: 'Allowed personal dossier readers',
        description: 'Workspace app IDs (from appAccessChoices, such as Outreach) allowed to read personal lead dossier facts.',
      }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx.user.role, ctx.access)
    const callers = Array.from(new Set((input.callers ?? []).map((c) => c.trim()).filter(Boolean)))
    const readers = Array.from(new Set((input.readers ?? []).map((r) => r.trim()).filter(Boolean)))
    const existing = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
    const dossierReaders =
      input.dossierReaders !== undefined
        ? Array.from(new Set((input.dossierReaders ?? []).map((r) => r.trim()).filter(Boolean)))
        : (existing[0]?.dossierReaders ?? [])

    if (existing[0]) {
      await ctx.db.collection('integrations').update(existing[0].id, { callers, readers, dossierReaders })
    } else {
      await ctx.db.collection('integrations').insert({ scope: 'workspace', callers, readers, dossierReaders })
    }

    const [accts, targetAcctRows, leadRows, outboundLeadRows, dealRows] = await Promise.all([
      scanWindow(ctx, 'accounts'),
      scanWindow(ctx, 'targetAccounts'),
      scanWindow(ctx, 'leads'),
      scanWindow(ctx, 'outboundLeads'),
      scanWindow(ctx, 'deals'),
    ])
    const kept = (current: readonly string[] | null | undefined) =>
      Array.isArray(current) && current.length === readers.length && readers.every((r) => current.includes(r))
    for (const row of accts.items) if (!kept(row.readers)) await ctx.db.collection('accounts').update(row.id, { readers })
    for (const row of targetAcctRows.items) if (!kept(row.readers)) await ctx.db.collection('targetAccounts').update(row.id, { readers })
    for (const row of leadRows.items) if (!kept(row.readers)) await ctx.db.collection('leads').update(row.id, { readers })
    for (const row of outboundLeadRows.items) if (!kept(row.readers)) await ctx.db.collection('outboundLeads').update(row.id, { readers })
    for (const row of dealRows.items) if (!kept(row.readers)) await ctx.db.collection('deals').update(row.id, { readers })

    return { callers, readers, dossierReaders }
  },
)

const PIPELINE_CONTRACTS = ['account@1', 'lead@1', 'deal@1', 'target-account@1', 'lead@2']

const appAccessChoices = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Lists the workspace apps you can give access to in Pipeline (with their app IDs for grantApps), current app permissions, known message proposal kinds and available Playbooks markets (with market refs for setPolicy and addBlocklistEntry).',
    input: {},
  },
  async (_input, ctx) => {
    const [workspaceApps, integration, proposalRows, policyRows, marketPage] = await Promise.all([
      ctx.apps.list().catch(() => []),
      ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 }),
      ctx.db.collection('proposals').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 500 }),
      ctx.db.collection('policies').list({ limit: 200 }),
      (ctx.formats as unknown as RawFormatsBridge)
        .list('market@1', { limit: 100 })
        .catch(() => ({ items: [] as Array<Record<string, unknown>> })),
    ])
    const callers = integration[0]?.callers ?? []
    const readers = integration[0]?.readers ?? []
    const dossierReaders = integration[0]?.dossierReaders ?? []
    const apps = workspaceApps
      .map((a) => ({ id: a.id, name: a.name, usesPipeline: a.asks.some((k) => PIPELINE_CONTRACTS.includes(k)) }))
      .sort((a, b) => Number(b.usesPipeline) - Number(a.usesPipeline) || a.name.localeCompare(b.name))
    const ungranted = apps.filter((a) => a.usesPipeline && (!callers.includes(a.id) || !readers.includes(a.id)))
    const kinds = new Map<string, string[]>()
    for (const row of [...proposalRows, ...policyRows]) {
      const channels = kinds.get(row.kind) ?? []
      if (!channels.includes(row.channel)) channels.push(row.channel)
      kinds.set(row.kind, channels)
    }
    const markets = (marketPage.items ?? []).map((m) => {
      const rec = m as Record<string, unknown>
      const ref = String(rec.ref ?? '')
      return {
        ref,
        marketKey: ref ? recordIdOf(ref) : '',
        code: String(rec.code ?? ''),
        name: String(rec.name ?? rec.code ?? ref),
        contactBasis: String(rec.contactBasis ?? ''),
      }
    }).filter((m) => Boolean(m.ref))

    return {
      apps,
      callers,
      readers,
      dossierReaders,
      ungranted: ungranted.map((a) => ({ id: a.id, name: a.name })),
      proposalKinds: [...kinds.entries()].map(([kind, channels]) => ({ kind, channels })).sort((a, b) => a.kind.localeCompare(b.kind)),
      markets,
    }
  },
)

const setupStatus = defineAction(
  app,
  {
    effect: 'read',
    title: 'Show Pipeline setup progress',
    description:
      'Shows what is set up in Pipeline and the next step to finish setup: companion app permissions (Signals and Outreach), per-market trust policies and optional blocklists. Returns ordered done and missing checklists plus nextStep. Use myQueue instead to review pending drafts and open deals.',
    input: {},
  },
  async (_input, ctx) => {
    const [workspaceApps, integration, policyRows, blocklistCount, marketPage] = await Promise.all([
      ctx.apps.list().catch(() => []),
      ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 }),
      ctx.db.collection('policies').list({ limit: 200 }),
      ctx.db.collection('marketBlocklist').count({}),
      (ctx.formats as unknown as RawFormatsBridge)
        .list('market@1', { limit: 100 })
        .catch(() => ({ items: [] as Array<Record<string, unknown>> })),
    ])

    const callers = integration[0]?.callers ?? []
    const readers = integration[0]?.readers ?? []
    const dossierReaders = integration[0]?.dossierReaders ?? []

    const done: string[] = []
    const missing: string[] = []
    const optional: string[] = []
    let nextStep: string | null = null

    const setNext = (step: string) => {
      if (nextStep === null) nextStep = step
    }

    const signalsApp = workspaceApps.find((a) => /\bsignals\b/i.test(a.name))
    const outreachApp = workspaceApps.find((a) => /\boutreach\b/i.test(a.name))
    const pipelineApps = workspaceApps.filter((a) => a.asks.some((k) => PIPELINE_CONTRACTS.includes(k)))

    if (signalsApp || outreachApp) {
      if (signalsApp) {
        const hasCaller = callers.includes(signalsApp.id)
        const hasReader = readers.includes(signalsApp.id)
        if (hasCaller && hasReader) {
          done.push('Signals has Pipeline caller and reader access.')
        } else {
          const needed = [!hasCaller ? 'caller' : null, !hasReader ? 'reader' : null].filter(Boolean).join(' and ')
          missing.push(`Signals is missing Pipeline ${needed} access.`)
          setNext(
            'Run appAccessChoices to get the Signals and Outreach app IDs, then run grantApps (or open Pipeline → Guardrails → App Permissions).',
          )
        }
      }
      if (outreachApp) {
        const hasCaller = callers.includes(outreachApp.id)
        const hasReader = readers.includes(outreachApp.id)
        const hasDossier = dossierReaders.includes(outreachApp.id)
        if (hasCaller && hasReader && hasDossier) {
          done.push('Outreach has Pipeline caller, reader and personal dossier access.')
        } else {
          const needed = [
            !hasCaller ? 'caller' : null,
            !hasReader ? 'reader' : null,
            !hasDossier ? 'personal dossier reader' : null,
          ]
            .filter(Boolean)
            .join(', ')
          missing.push(`Outreach is missing Pipeline ${needed} access.`)
          setNext(
            'Run appAccessChoices to get the Outreach app ID, then run grantApps with callers, readers and dossierReaders (or open Pipeline → Guardrails → App Permissions).',
          )
        }
      }
      const otherUngranted = pipelineApps.filter(
        (a) =>
          a.id !== signalsApp?.id &&
          a.id !== outreachApp?.id &&
          (!callers.includes(a.id) || !readers.includes(a.id)),
      )
      if (otherUngranted.length > 0) {
        missing.push(`Other apps waiting for Pipeline access: ${otherUngranted.map((a) => a.name).join(', ')}.`)
        setNext('Run appAccessChoices to get app IDs, then run grantApps (or open Pipeline → Guardrails → App Permissions).')
      }
    } else if (pipelineApps.length > 0) {
      const ungranted = pipelineApps.filter((a) => !callers.includes(a.id) || !readers.includes(a.id))
      if (ungranted.length === 0) {
        done.push('Companion apps have Pipeline caller and reader access.')
      } else {
        missing.push(`Companion apps need Pipeline caller and reader access: ${ungranted.map((a) => a.name).join(', ')}.`)
        setNext('Run appAccessChoices to get app IDs, then run grantApps (or open Pipeline → Guardrails → App Permissions).')
      }
      if (dossierReaders.length > 0) {
        done.push('Personal dossier reader access is granted.')
      } else {
        missing.push('No companion app has personal dossier reader access yet (needed by Outreach to personalize drafts).')
        setNext('Run appAccessChoices to get app IDs, then add Outreach to dossierReaders with grantApps.')
      }
    } else {
      const hasGrants = callers.length > 0 && readers.length > 0
      if (hasGrants) {
        done.push('Companion app caller and reader permissions are granted.')
      } else {
        missing.push('Grant Signals and Outreach caller and reader access in Pipeline.')
        setNext(
          'Run appAccessChoices to list workspace app IDs, then run grantApps (or open Pipeline → Guardrails → App Permissions).',
        )
      }
      if (dossierReaders.length > 0) {
        done.push('Personal dossier reader access is granted.')
      } else {
        missing.push('Grant Outreach personal dossier reader access so drafts can use lead research facts.')
        setNext(
          'Run appAccessChoices to get Outreach’s app ID, then include it in dossierReaders with grantApps (or open Pipeline → Guardrails → App Permissions).',
        )
      }
    }

    const markets = (marketPage.items ?? [])
      .map((m) => {
        const rec = m as Record<string, unknown>
        const ref = String(rec.ref ?? '')
        return {
          ref,
          marketKey: ref ? recordIdOf(ref) : '',
          name: String(rec.name ?? rec.code ?? ref),
        }
      })
      .filter((m) => Boolean(m.ref))

    const policyMarketKeys = new Set(policyRows.map((p) => p.marketKey ?? WORKSPACE_POLICY_KEY))
    if (markets.length > 0) {
      const covered = markets.filter((m) => policyMarketKeys.has(m.marketKey))
      const uncovered = markets.filter((m) => !policyMarketKeys.has(m.marketKey))
      if (uncovered.length === 0) {
        done.push(`Trust policy is set for every market (${covered.map((m) => m.name).join(', ')}).`)
      } else {
        if (covered.length > 0) {
          done.push(`Trust policy is set for ${covered.map((m) => m.name).join(', ')}.`)
        }
        missing.push(`Set a trust policy and daily sending cap for ${uncovered.map((m) => m.name).join(', ')}.`)
        setNext(
          'Run setPolicy for each market (get market refs from appAccessChoices) or open Pipeline → Guardrails → Trust Policies.',
        )
      }
    } else if (policyRows.length > 0) {
      done.push(`Trust policy is configured (${policyRows.length} rule${policyRows.length === 1 ? '' : 's'}).`)
    } else {
      missing.push('No trust policy is set yet for any market.')
      setNext(
        'Create a market in Playbooks first, then run setPolicy with its market ref (from appAccessChoices) or open Pipeline → Guardrails → Trust Policies.',
      )
    }

    if (blocklistCount > 0) {
      done.push(
        `Blocklist has ${blocklistCount} excluded domain or business-type ${blocklistCount === 1 ? 'entry' : 'entries'} (optional).`,
      )
    } else {
      optional.push(
        'Blocklist (optional): exclude competitor domains or business types with addBlocklistEntry or on Pipeline → Guardrails → Blocklist.',
      )
    }

    return {
      ready: missing.length === 0,
      done,
      missing,
      optional,
      nextStep,
      grants: {
        callersCount: callers.length,
        readersCount: readers.length,
        dossierReadersCount: dossierReaders.length,
      },
      markets: markets.map((m) => ({
        ref: m.ref,
        name: m.name,
        hasPolicy: policyMarketKeys.has(m.marketKey),
      })),
      policyCount: policyRows.length,
      blocklistCount,
    }
  },
)

const setPolicy = defineAction(
  app,
  {
    effect: 'write',
    title: 'Configure trust policy',
    description:
      'Sets the approval mode (manual review, veto wait window, or automatic approval) and daily sending cap for a channel and message kind, for one market or as the workspace default (admin only).',
    input: {
      market: f.string({
        maxLength: 300,
        label: 'Market',
        description: 'Optional Playbooks market ref (from appAccessChoices). Omit to set the workspace default policy.',
      }),
      channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
      kind: f.string({
        required: true,
        maxLength: 80,
        label: 'Message kind',
        description: 'Proposal kind such as cold_step_1, warm_email or reply (see proposalKinds from appAccessChoices).',
      }),
      trustLevel: f.enum(TRUST_LEVELS, {
        required: true,
        label: 'Approval mode',
        description: 'manual (person approves each draft), veto_15m (auto-approves after vetoMinutes unless rejected), or auto (approves immediately up to dailyCap).',
      }),
      vetoMinutes: f.number({
        integer: true,
        min: MIN_VETO_MINUTES,
        max: MAX_VETO_MINUTES,
        label: 'Veto wait (minutes)',
        description: 'Minutes a person has to reject a draft before it auto-approves (15 to 240, default 15); used when trustLevel is veto_15m.',
      }),
      dailyCap: f.number({
        required: true,
        integer: true,
        min: 1,
        max: 5_000,
        label: 'Daily sending cap',
        description: 'Maximum messages allowed per day for this market and channel (1 to 5000).',
      }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx.user.role, ctx.access)
    const kind = input.kind.trim()
    if (!kind) throw new OpenBaseError(400, 'invalid', 'Proposal kind is required.')
    const market = input.market?.trim() || null
    const mKey = marketKeyOf(market)
    const vetoMinutes = clampVetoMinutes(input.vetoMinutes)

    // Editing a policy stores the configured trust level and cap only; active rehab state in
    // `rehabStates` is never cleared here and continues to govern effective trust/cap until recovery.
    let existing = await ctx.db
      .collection('policies')
      .list({ where: { marketKey: mKey, channel: input.channel, kind }, limit: 1 })
    if (!existing[0] && mKey === WORKSPACE_POLICY_KEY) {
      existing = await ctx.db
        .collection('policies')
        .list({ where: { marketKey: null, channel: input.channel, kind }, limit: 1 })
    }
    const saved = existing[0]
      ? await ctx.db.collection('policies').update(existing[0].id, {
          marketKey: mKey,
          market,
          trustLevel: input.trustLevel,
          vetoMinutes,
          dailyCap: input.dailyCap,
          rehabSince: null,
          rehabReason: null,
          preRehabTrustLevel: null,
          preRehabDailyCap: null,
        })
      : await ctx.db.collection('policies').insert({
          marketKey: mKey,
          market,
          channel: input.channel,
          kind,
          trustLevel: input.trustLevel,
          vetoMinutes,
          dailyCap: input.dailyCap,
        })

    await syncPendingVetoProposalsForPolicy(ctx, { marketKey: mKey, channel: input.channel, kind })
    return saved
  },
)

const addBlocklistEntry = defineAction(
  app,
  {
    effect: 'write',
    title: 'Add market blocklist entry',
    description:
      'Blocks a company domain or business type so Signals skips matching companies when finding leads in one market or across all markets (admin only). Use suppressAddress instead to stop contacting an existing email address or domain.',
    input: {
      market: f.string({
        maxLength: 300,
        label: 'Market',
        description: 'Optional Playbooks market ref (from appAccessChoices). Omit to block across all markets.',
      }),
      entryKind: f.enum(BLOCKLIST_KINDS, { required: true, label: 'Entry type' }),
      value: f.string({ required: true, maxLength: 253, label: 'Domain or business type' }),
      note: f.string({ maxLength: 500, label: 'Reason' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx.user.role, ctx.access)
    const normalized = normalizeBlocklistValue(input.entryKind, input.value)
    if (!normalized) {
      throw new OpenBaseError(
        400,
        'invalid',
        input.entryKind === 'domain' ? 'Provide a valid domain hostname.' : 'Provide a valid Google Places type.',
      )
    }
    const market = input.market?.trim() || null
    const mKey = marketKeyOf(market)
    const existing = await ctx.db
      .collection('marketBlocklist')
      .list({ where: { marketKey: mKey, entryKind: input.entryKind, value: normalized }, limit: 1 })
    if (existing[0]) {
      return await ctx.db.collection('marketBlocklist').update(existing[0].id, {
        note: input.note?.trim() ?? existing[0].note ?? null,
      })
    }
    return await ctx.db.collection('marketBlocklist').insert({
      marketKey: mKey,
      market,
      entryKind: input.entryKind,
      value: normalized,
      note: input.note?.trim() || null,
    })
  },
)

const removeBlocklistEntry = defineAction(
  app,
  {
    effect: 'write',
    title: 'Remove market blocklist entry',
    description: 'Removes a blocked company domain or business type from the sourcing blocklist so matching companies can be sourced again (admin only).',
    input: {
      id: f.string({ required: true, label: 'Blocklist entry ID', description: 'ID of the marketBlocklist record (from reading marketBlocklist).' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx.user.role, ctx.access)
    const entry = await ctx.db.collection('marketBlocklist').get(input.id)
    if (!entry) throw new OpenBaseError(404, 'not_found', 'Blocklist entry not found.')
    await ctx.db.collection('marketBlocklist').delete(entry.id)
    return { removed: true, id: entry.id }
  },
)

const upsertAccount = defineAction(
  app,
  {
    effect: 'write',
    title: 'Save target account',
    description: 'Creates or updates a company account in Pipeline, matched by its website domain. Use ingestLead instead to add a contact person.',
    input: {
      name: f.string({ required: true, maxLength: 200, label: 'Company name' }),
      domain: f.string({ required: true, maxLength: 253, label: 'Company domain' }),
      website: f.string({ maxLength: 500, label: 'Website URL' }),
      market: f.string({ maxLength: 300, label: 'Market', description: 'Optional Playbooks market ref (from appAccessChoices).' }),
      tier: f.enum(ACCOUNT_TIERS, { label: 'Account tier' }),
      industry: f.string({ maxLength: 120, label: 'Industry' }),
      employeeRange: f.string({ maxLength: 60, label: 'Company size' }),
      country: f.string({ maxLength: 10, label: 'Country code' }),
      summary: f.text({ maxLength: 2_000, label: 'Summary' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const domain = normalizeDomain(input.domain)
    if (!domain || !domain.includes('.')) {
      throw new OpenBaseError(400, 'invalid_domain', 'Account domain must be a valid hostname.')
    }
    const readers = await readWorkspaceReaders(ctx)
    const ownerId = ctx.user.app ? null : ctx.user.id
    const crmOrgRes = await upsertCrmOrganization(
      ctx,
      {
        name: input.name.trim(),
        domain,
        website: input.website?.trim() || `https://${domain}`,
        industry: input.industry?.trim() || null,
        sizeRange: input.employeeRange?.trim() || null,
        country: input.country?.trim().toUpperCase() || null,
        owner: ownerId,
      },
      ctx.idempotencyKey ? buildIdempotencyKey(ctx.idempotencyKey, 'org', domain) : undefined,
    )
    const orgRef = crmOrgRes.status === 'ok' ? crmOrgRes.result.id : null

    const existing = await ctx.db.collection('accounts').list({ where: { domain }, limit: 1 })
    let savedAcct: RecordOf<AppCollections['accounts']>
    let created = false
    if (existing[0]) {
      savedAcct = await ctx.db.collection('accounts').update(existing[0].id, {
        name: input.name.trim() || existing[0].name,
        website: input.website?.trim() || existing[0].website || `https://${domain}`,
        market: input.market ?? existing[0].market ?? null,
        tier: input.tier ?? existing[0].tier ?? null,
        industry: input.industry?.trim() || existing[0].industry || null,
        employeeRange: input.employeeRange?.trim() || existing[0].employeeRange || null,
        country: input.country?.trim().toUpperCase() || existing[0].country || null,
        summary: input.summary?.trim() || existing[0].summary || null,
        ...(orgRef ? { organizationRef: orgRef } : {}),
        readers,
      })
    } else {
      try {
        savedAcct = await ctx.db.collection('accounts').insert({
          name: input.name.trim(),
          domain,
          website: input.website?.trim() || `https://${domain}`,
          market: input.market ?? null,
          owner: ownerId,
          tier: input.tier ?? 'tier_2',
          industry: input.industry?.trim() || null,
          employeeRange: input.employeeRange?.trim() || null,
          country: input.country?.trim().toUpperCase() || null,
          intentScore: 0,
          summary: input.summary?.trim() || null,
          organizationRef: orgRef,
          status: 'prospect',
          readers,
        })
        created = true
      } catch (err) {
        if (err instanceof OpenBaseError && err.code === 'conflict') {
          const raced = await ctx.db.collection('accounts').list({ where: { domain }, limit: 1 })
          if (raced[0]) {
            savedAcct = raced[0]
          } else {
            throw err
          }
        } else {
          throw err
        }
      }
    }

    if (orgRef) {
      await upsertTargetAccountRecord(ctx, {
        organization: orgRef,
        market: savedAcct.market,
        owner: savedAcct.owner,
        tier: savedAcct.tier,
        intentScore: savedAcct.intentScore ?? 0,
        summary: savedAcct.summary,
        dossierReady: Boolean(savedAcct.dossierReadyAt),
        dossierReadyAt: savedAcct.dossierReadyAt,
        outboundStatus: savedAcct.status,
        legacyAccount: savedAcct.id,
        readers,
      })
    }
    return { id: savedAcct.id, accountId: savedAcct.id, created }
  },
)

const upsertTargetAccount = defineAction(
  app,
  {
    effect: 'write',
    title: 'Save target account (OpenCRM)',
    description:
      'Creates or updates a target-account@1 outbound view for an OpenCRM organization@1 in one market@1 (unique per organization and market).',
    input: {
      organization: f.string({ required: true, maxLength: 300, label: 'Organization ref' }),
      market: f.string({ maxLength: 300, label: 'Market ref' }),
      tier: f.enum(ACCOUNT_TIERS, { label: 'Account tier' }),
      summary: f.text({ maxLength: 2_000, label: 'Outbound summary' }),
      owner: f.person({ label: 'Owner' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const organization = input.organization.trim()
    if (!organization) {
      throw new OpenBaseError(400, 'invalid', 'organization ref is required.')
    }
    const readers = await readWorkspaceReaders(ctx)
    const { record, created } = await upsertTargetAccountRecord(ctx, {
      organization,
      market: input.market ?? null,
      owner: input.owner ?? (ctx.user.app ? null : ctx.user.id),
      tier: input.tier ?? null,
      summary: input.summary ?? null,
      readers,
    })
    return { id: record.id, created }
  },
)

const signalTargetAccount = defineAction(
  app,
  {
    effect: 'write',
    title: 'Record target account buying signal',
    description:
      'Appends a buying or product signal to a target-account@1 record, recalculates its intent score and updates its outbound status.',
    input: {
      targetAccount: f.string({ required: true, label: 'Target account ID' }),
      kind: f.string({ required: true, maxLength: 80, label: 'Signal type' }),
      source: f.string({ required: true, maxLength: 80, label: 'Source' }),
      weight: f.number({ min: -100, max: 100, label: 'Signal weight' }),
      summary: f.text({ required: true, maxLength: 1_000, label: 'Summary' }),
      sourceUrl: f.string({ maxLength: 500, label: 'Source URL' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const taId = recordIdOf(input.targetAccount)
    const ta = await ctx.db.collection('targetAccounts').get(taId)
    if (!ta) throw new OpenBaseError(404, 'not_found', BRIDGE_SERVER_MESSAGES.targetAccountNotFound.en)

    const weight = input.weight ?? 10
    await ctx.db.collection('signals').insert({
      account: ta.legacyAccount ?? null,
      targetAccount: ta.id,
      organizationRef: ta.organization,
      kind: input.kind.trim(),
      source: input.source.trim(),
      weight,
      summary: input.summary.trim(),
      sourceUrl: input.sourceUrl?.trim() || null,
    })

    const intentScore = await recomputeTargetAccountIntent(ctx, ta.id)
    if (ta.legacyAccount) {
      await recomputeAccountIntent(ctx, ta.legacyAccount)
    }
    const current = await ctx.db.collection('targetAccounts').get(ta.id)
    if (current) {
      if ((current.outboundStatus === 'prospect' || current.outboundStatus === 'signaled') && intentScore >= 50) {
        await ctx.db.collection('targetAccounts').transition(ta.id, 'qualifyTargetAccount')
      } else if (current.outboundStatus === 'prospect' && intentScore >= 15) {
        await ctx.db.collection('targetAccounts').transition(ta.id, 'markTargetSignaled')
      }
    }
    const relatedLeads = await scanWindow(ctx, 'outboundLeads', { targetAccount: ta.id })
    for (const ol of relatedLeads.items) {
      await recomputeOutboundLeadScore(ctx, ol.id)
    }
    return { id: ta.id, intentScore }
  },
)

const addTargetAccountFacts = defineAction(
  app,
  {
    effect: 'write',
    title: 'Add target account dossier facts',
    description:
      'Adds cited research facts to a target-account@1 dossier and marks dossierReady true.',
    input: {
      targetAccount: f.string({ required: true, label: 'Target account ID' }),
      facts: f.json<DossierFact[]>({ required: true, label: 'Dossier facts' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const nowIso = new Date().toISOString()
    const valid = validateDossierFactList(input.facts, nowIso)
    const taId = recordIdOf(input.targetAccount)
    const ta = await ctx.db.collection('targetAccounts').get(taId)
    if (!ta) throw new OpenBaseError(404, 'not_found', BRIDGE_SERVER_MESSAGES.targetAccountNotFound.en)

    const subjectKey = `target-account:${ta.id}`
    const prepared = await prepareNewDossierFacts(ctx, { subjectKey, facts: valid })
    if (prepared.length === 0) {
      return { id: ta.id, added: 0 }
    }

    const ownerId = ta.owner ?? (ctx.user.app ? null : ctx.user.id)
    const operations: AtomicRecordOperation<AppCollections>[] = [
      ...prepared.map((entry) => ({
        op: 'insert' as const,
        collection: 'dossierFacts' as const,
        data: {
          account: ta.legacyAccount ?? null,
          targetAccount: ta.id,
          lead: null,
          outboundLead: null,
          personRef: null,
          organizationRef: ta.organization,
          subjectKey,
          accountSubjectKey: ta.legacyAccount ? `account:${ta.legacyAccount}` : subjectKey,
          dedupeKey: entry.dedupeKey,
          owner: ownerId,
          kind: entry.fact.kind,
          text: entry.fact.text,
          sourceUrl: entry.fact.sourceUrl,
          confidence: entry.fact.confidence,
          collectedBy: entry.fact.collectedBy,
          collectedAt: entry.fact.collectedAt,
          expiresAt: entry.expiresAt,
        },
      })),
      {
        op: 'update' as const,
        collection: 'targetAccounts' as const,
        id: ta.id,
        patch: { dossierReady: true, dossierReadyAt: nowIso },
        expectedVersion: ta.version,
      },
    ]

    try {
      await ctx.db.atomic({
        checks: [{ collection: 'targetAccounts', id: ta.id, expectedVersion: ta.version }],
        operations,
      })
      return { id: ta.id, added: prepared.length }
    } catch (err) {
      if (err instanceof OpenBaseError && err.code === 'conflict') {
        const remaining = await prepareNewDossierFacts(ctx, { subjectKey, facts: valid })
        if (remaining.length === 0) return { id: ta.id, added: 0 }
      }
      throw err
    }
  },
)

const signalAccount = defineAction(
  app,
  {
    effect: 'write',
    title: 'Record account buying signal',
    description:
      'Records a buying or product signal on a company account and recalculates its intent score and qualification stage. Use recordFact for company facts and logTouch for emails, calls or replies with a lead.',
    input: {
      account: f.string({ required: true, label: 'Account ID', description: 'Pipeline account ID or account@1 ref (from upsertAccount, myQueue or reading accounts).' }),
      kind: f.string({ required: true, maxLength: 80, label: 'Signal type' }),
      source: f.string({ required: true, maxLength: 80, label: 'Source' }),
      weight: f.number({ required: true, min: -100, max: 100, label: 'Signal weight' }),
      summary: f.text({ required: true, maxLength: 1_000, label: 'Summary' }),
      sourceUrl: f.string({ maxLength: 500, label: 'Source URL' }),
      url: f.string({ maxLength: 500, label: 'Alternate source URL' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rawId = recordIdOf(input.account)
    const account = await ctx.db.collection('accounts').get(rawId)
    if (!account) throw new OpenBaseError(404, 'not_found', 'Account not found.')

    const sig = await ctx.db.collection('signals').insert({
      account: account.id,
      kind: input.kind.trim(),
      source: input.source.trim(),
      weight: input.weight,
      summary: input.summary.trim(),
      sourceUrl: input.sourceUrl?.trim() || input.url?.trim() || null,
    })

    const intentScore = await recomputeAccountIntent(ctx, account.id)
    const current = await ctx.db.collection('accounts').get(account.id)
    if (current) {
      if ((current.status === 'prospect' || current.status === 'signaled') && intentScore >= 50) {
        await ctx.db.collection('accounts').transition(account.id, 'qualifyAccount')
      } else if (current.status === 'prospect' && intentScore >= 15) {
        await ctx.db.collection('accounts').transition(account.id, 'markSignaled')
      }
    }
    const accountLeads = await scanWindow(ctx, 'leads', { account: account.id })
    for (const l of accountLeads.items) {
      await recomputeLeadScore(ctx, l.id)
    }
    return { id: sig.id, intentScore }
  },
)

const recordFact = defineAction(
  app,
  {
    effect: 'write',
    title: 'Record account fact',
    description:
      'Saves a verified company fact with its source and confidence score to an account’s visible facts log. Use addAccountFacts instead for restricted personal dossier research facts.',
    input: {
      account: f.string({ required: true, label: 'Account ID', description: 'Pipeline account ID or account@1 ref (from upsertAccount or reading accounts).' }),
      lead: f.string({ label: 'Lead ID (optional)', description: 'Optional Pipeline lead ID or lead@1 ref (from ingestLead or reading leads).' }),
      factKey: f.string({ required: true, maxLength: 80, label: 'Fact label' }),
      factValue: f.text({ required: true, maxLength: 1_000, label: 'Fact value' }),
      source: f.string({ required: true, maxLength: 120, label: 'Source' }),
      confidence: f.number({ required: true, integer: true, min: 0, max: 100, label: 'Confidence (0-100)' }),
      evidenceUrl: f.string({ maxLength: 500, label: 'Source URL' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const accountId = recordIdOf(input.account)
    const account = await ctx.db.collection('accounts').get(accountId)
    if (!account) throw new OpenBaseError(404, 'not_found', 'Account not found.')
    const leadId = input.lead ? recordIdOf(input.lead) : null
    const leadRow = leadId ? await ctx.db.collection('leads').get(leadId) : null
    const fact = await ctx.db.collection('facts').insert({
      account: account.id,
      lead: leadId,
      person: leadRow?.personRef ?? null,
      factKey: input.factKey.trim(),
      factValue: input.factValue.trim(),
      source: input.source.trim(),
      confidence: input.confidence,
      evidenceUrl: input.evidenceUrl?.trim() || null,
    })
    return { id: fact.id }
  },
)

const addAccountFacts = defineAction(
  app,
  {
    effect: 'write',
    title: 'Add account dossier facts',
    description:
      'Adds cited research facts to a company’s restricted dossier so Outreach can personalize emails. Use recordFact instead for general member-visible account notes.',
    input: {
      account: f.string({ required: true, label: 'Account ID', description: 'Pipeline account ID or account@1 ref (from upsertAccount or reading accounts).' }),
      facts: f.json<DossierFact[]>({
        required: true,
        label: 'Dossier facts',
        description:
          'Up to 50 dossier facts: [{ kind, text (<=500), sourceUrl (http/https), confidence (0..1), collectedBy (<=80), collectedAt? (ISO date-time; defaults to now when omitted) }].',
      }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const nowIso = new Date().toISOString()
    // Validate the entire batch strictly before touching any record.
    const valid = validateDossierFactList(input.facts, nowIso)
    const accountId = recordIdOf(input.account)
    const account = await ctx.db.collection('accounts').get(accountId)
    if (!account) throw new OpenBaseError(404, 'not_found', 'Account not found.')

    const subjectKey = `account:${account.id}`
    const prepared = await prepareNewDossierFacts(ctx, { subjectKey, facts: valid })
    if (prepared.length === 0) {
      return { id: account.id, added: 0 }
    }

    const ownerId = account.owner ?? (ctx.user.app ? null : ctx.user.id)
    const operations: AtomicRecordOperation<AppCollections>[] = [
      ...prepared.map((entry) => ({
        op: 'insert' as const,
        collection: 'dossierFacts' as const,
        data: {
          account: account.id,
          lead: null,
          subjectKey,
          accountSubjectKey: subjectKey,
          dedupeKey: entry.dedupeKey,
          owner: ownerId,
          kind: entry.fact.kind,
          text: entry.fact.text,
          sourceUrl: entry.fact.sourceUrl,
          confidence: entry.fact.confidence,
          collectedBy: entry.fact.collectedBy,
          collectedAt: entry.fact.collectedAt,
          expiresAt: entry.expiresAt,
        },
      })),
      {
        op: 'update' as const,
        collection: 'accounts' as const,
        id: account.id,
        patch: { dossierReadyAt: nowIso },
        expectedVersion: account.version,
      },
    ]

    try {
      await ctx.db.atomic({
        checks: [{ collection: 'accounts', id: account.id, expectedVersion: account.version }],
        operations,
      })
      return { id: account.id, added: prepared.length }
    } catch (err) {
      if (err instanceof OpenBaseError && err.code === 'conflict') {
        // Re-check whether a concurrent identical retry already stored these exact facts.
        const remaining = await prepareNewDossierFacts(ctx, { subjectKey, facts: valid })
        if (remaining.length === 0) return { id: account.id, added: 0 }
      }
      throw err
    }
  },
)

async function syncLeadToCrm(
  ctx: ActionContext<AppCollections>,
  params: {
    personRef?: string | null
    name: string
    contactEmail: string
    companyName?: string | null
    domain?: string
    corporate: boolean
    jobTitle?: string | null
    linkedinUrl?: string | null
    ownerId: string | null
  },
): Promise<{ installed: boolean; personRef: string | null; organizationRef: string | null }> {
  const keyBase = ctx.idempotencyKey ? buildIdempotencyKey(ctx.idempotencyKey, params.contactEmail) : undefined
  let organizationRef: string | null = null
  if (params.corporate && params.domain) {
    const orgRes = await upsertCrmOrganization(
      ctx,
      {
        name: params.companyName?.trim() || params.domain,
        domain: params.domain,
        website: `https://${params.domain}`,
        owner: params.ownerId,
      },
      keyBase ? buildIdempotencyKey(keyBase, 'org') : undefined,
    )
    if (orgRes.status === 'none') {
      return { installed: false, personRef: null, organizationRef: null }
    }
    organizationRef = orgRes.result.id
  }

  const personRes = await upsertCrmPerson(
    ctx,
    {
      person: params.personRef ?? null,
      name: params.name.trim(),
      email: params.contactEmail,
      linkedinUrl: params.linkedinUrl?.trim() || null,
      owner: params.ownerId,
      ...(organizationRef ? { kind: 'business' as const } : {}),
    },
    keyBase ? buildIdempotencyKey(keyBase, 'person') : undefined,
  )
  if (personRes.status === 'none') {
    return { installed: false, personRef: null, organizationRef: null }
  }
  const personRef = personRes.result.id

  if (organizationRef) {
    await linkCrmAffiliation(
      ctx,
      {
        person: personRef,
        organization: organizationRef,
        title: params.jobTitle?.trim() || null,
      },
      keyBase ? buildIdempotencyKey(keyBase, 'aff') : undefined,
    )
  }

  return { installed: true, personRef, organizationRef }
}

async function ingestOneLead(
  ctx: ActionContext<AppCollections>,
  input: {
    email: string
    name: string
    companyName?: string | null
    domain?: string | null
    market?: string | null
    jobTitle?: string | null
    role?: (typeof BUYING_ROLES)[number] | null
    linkedinUrl?: string | null
    basis?: (typeof LEAD_BASES)[number] | null
    source?: string | null
    clickId?: string | null
    clickNetwork?: string | null
    message?: string | null
    dossier?: DossierFact[] | null
  },
  options?: { requireCrm?: boolean },
): Promise<{
  id: string
  leadId: string
  account: string | null
  person: string | null
  organization: string | null
  targetAccount: string | null
  outboundLeadId: string | null
  suppressed: boolean
  created: boolean
}> {
  const nowIso = new Date().toISOString()
  // Validate every dossier fact up front before any write.
  const dossier =
    input.dossier !== undefined && input.dossier !== null ? validateDossierFactList(input.dossier, nowIso) : []
  const contactEmail = normalizeEmail(input.email)
  const domain = normalizeDomain(input.domain ?? undefined, contactEmail)
  const corporate = isCorporateDomain(domain)
  const [readers, sup, existing] = await Promise.all([
    readWorkspaceReaders(ctx),
    findSuppression(ctx, contactEmail),
    ctx.db.collection('leads').list({ where: { contactEmail }, limit: 1 }),
  ])
  const ownerId = ctx.user.app ? null : ctx.user.id

  if (existing[0]) {
    const crm = await syncLeadToCrm(ctx, {
      personRef: existing[0].personRef ?? null,
      name: input.name.trim() || existing[0].name,
      contactEmail,
      companyName: input.companyName,
      domain,
      corporate,
      jobTitle: input.jobTitle ?? existing[0].jobTitle,
      linkedinUrl: input.linkedinUrl ?? existing[0].linkedinUrl,
      ownerId: existing[0].owner ?? ownerId,
    })
    if (options?.requireCrm && !crm.personRef) {
      throw new OpenBaseError(503, 'unavailable', BRIDGE_SERVER_MESSAGES.crmRequiredForLeadV2.en)
    }

    let accountId: string | null = existing[0].account ?? null
    if (!accountId && corporate) {
      const existingAcct = await ctx.db.collection('accounts').list({ where: { domain }, limit: 1 })
      if (existingAcct[0]) {
        accountId = existingAcct[0].id
        if (crm.organizationRef && existingAcct[0].organizationRef !== crm.organizationRef) {
          await ctx.db.collection('accounts').update(existingAcct[0].id, { organizationRef: crm.organizationRef })
        }
      } else {
        const createdAcct = await ctx.db.collection('accounts').insert({
          name: input.companyName?.trim() || domain,
          domain,
          website: `https://${domain}`,
          market: input.market ?? null,
          owner: ownerId,
          tier: 'tier_2',
          intentScore: 0,
          organizationRef: crm.organizationRef,
          status: 'prospect',
          readers,
        })
        accountId = createdAcct.id
      }
    } else if (accountId && crm.organizationRef) {
      const acctRec = await ctx.db.collection('accounts').get(accountId)
      if (acctRec && acctRec.organizationRef !== crm.organizationRef) {
        await ctx.db.collection('accounts').update(acctRec.id, { organizationRef: crm.organizationRef })
      }
    }

    const effectivePersonRef = crm.personRef ?? existing[0].personRef ?? null
    const effectiveOrgRef = crm.organizationRef ?? existing[0].organizationRef ?? null

    const updated = await ctx.db.collection('leads').update(existing[0].id, {
      name: input.name.trim() || existing[0].name,
      account: accountId,
      domain: domain ?? existing[0].domain ?? null,
      market: input.market ?? existing[0].market ?? null,
      jobTitle: input.jobTitle?.trim() || existing[0].jobTitle || null,
      role: input.role ?? existing[0].role ?? null,
      linkedinUrl: input.linkedinUrl?.trim() || existing[0].linkedinUrl || null,
      basis: input.basis ?? existing[0].basis,
      clickId: input.clickId?.trim() || existing[0].clickId || null,
      clickNetwork: input.clickNetwork?.trim() || existing[0].clickNetwork || null,
      message: input.message ?? existing[0].message ?? null,
      suppressionState: sup.suppressed ? 'suppressed' : existing[0].suppressionState,
      ...(sup.suppressed ? { activeDomainClaim: null } : {}),
      ...(effectivePersonRef ? { personRef: effectivePersonRef } : {}),
      ...(effectiveOrgRef ? { organizationRef: effectiveOrgRef } : {}),
      readers,
    })
    if (sup.suppressed && updated.status !== 'suppressed' && updated.status !== 'closed') {
      await ctx.db.collection('leads').transition(updated.id, 'suppressLead', {
        data: { activeDomainClaim: null, suppressionState: 'suppressed', stageType: 'lost' },
      })
    }

    let targetAccountId: string | null = null
    let outboundLeadId: string | null = null
    if (effectivePersonRef) {
      if (effectiveOrgRef) {
        const { record: ta } = await upsertTargetAccountRecord(ctx, {
          organization: effectiveOrgRef,
          market: updated.market,
          owner: updated.owner,
          legacyAccount: accountId,
          readers,
        })
        targetAccountId = ta.id
      }
      const { record: ol } = await upsertOutboundLeadRecord(ctx, {
        person: effectivePersonRef,
        organization: effectiveOrgRef,
        targetAccount: targetAccountId,
        contactEmail,
        domain: updated.domain,
        market: updated.market,
        owner: updated.owner,
        role: updated.role,
        stageType: sup.suppressed ? 'lost' : updated.stageType,
        score: updated.score ?? 0,
        scoreReasons: updated.scoreReasons,
        responseDue: updated.responseDue,
        legalBasis: updated.basis,
        suppressionState: sup.suppressed ? 'suppressed' : updated.suppressionState,
        clickId: updated.clickId,
        clickNetwork: updated.clickNetwork,
        message: updated.message,
        dossierRequestedAt: updated.dossierRequestedAt,
        cooldownUntil: updated.cooldownUntil,
        source: updated.source,
        status: sup.suppressed ? 'suppressed' : updated.status,
        legacyLead: updated.id,
        readers,
      })
      if (sup.suppressed && ol.status !== 'suppressed' && ol.status !== 'closed') {
        await ctx.db.collection('outboundLeads').transition(ol.id, 'suppressOutboundLead', {
          data: { suppressionState: 'suppressed', stageType: 'lost' },
        })
      }
      outboundLeadId = ol.id
    }

    if (dossier.length > 0) {
      const subjectKey = `lead:${updated.id}`
      const accountSubjectKey = updated.account ? `account:${updated.account}` : null
      const prepared = await prepareNewDossierFacts(ctx, { subjectKey, facts: dossier })
      if (prepared.length > 0) {
        const acctRec = updated.account ? await ctx.db.collection('accounts').get(updated.account) : null
        const ops: AtomicRecordOperation<AppCollections>[] = prepared.map((entry) => ({
          op: 'insert',
          collection: 'dossierFacts',
          data: {
            account: updated.account ?? null,
            targetAccount: targetAccountId,
            lead: updated.id,
            outboundLead: outboundLeadId,
            personRef: effectivePersonRef,
            organizationRef: effectiveOrgRef,
            subjectKey,
            accountSubjectKey,
            dedupeKey: entry.dedupeKey,
            owner: updated.owner ?? null,
            kind: entry.fact.kind,
            text: entry.fact.text,
            sourceUrl: entry.fact.sourceUrl,
            confidence: entry.fact.confidence,
            collectedBy: entry.fact.collectedBy,
            collectedAt: entry.fact.collectedAt,
            expiresAt: entry.expiresAt,
          },
        }))
        if (acctRec) {
          ops.push({
            op: 'update',
            collection: 'accounts',
            id: acctRec.id,
            patch: { dossierReadyAt: nowIso },
            expectedVersion: acctRec.version,
          })
        }
        await ctx.db.atomic({
          ...(acctRec ? { checks: [{ collection: 'accounts', id: acctRec.id, expectedVersion: acctRec.version }] } : {}),
          operations: ops,
        })
        if (targetAccountId) {
          await ctx.db.collection('targetAccounts').update(targetAccountId, {
            dossierReady: true,
            dossierReadyAt: nowIso,
          })
        }
      }
    }
    await recomputeLeadScore(ctx, updated.id)
    if (outboundLeadId) await recomputeOutboundLeadScore(ctx, outboundLeadId)
    return {
      id: updated.id,
      leadId: updated.id,
      account: updated.account ?? null,
      person: effectivePersonRef,
      organization: effectiveOrgRef,
      targetAccount: targetAccountId,
      outboundLeadId,
      suppressed: sup.suppressed,
      created: false,
    }
  }

  const effectiveBasis = input.basis ?? 'legitimate_interest'
  const enforceColdDomainGate = corporate && !sup.suppressed && !CONSENTED_BASES.has(effectiveBasis)

  // Re-evaluate checkDomain inside ingest before committing, then claim atomically via unique activeDomainClaim.
  if (enforceColdDomainGate) {
    const eligibility = await evaluateDomainEligibility(ctx, { market: input.market, domain })
    if (!eligibility.eligible) {
      throw new OpenBaseError(
        409,
        'conflict',
        `Domain ${domain} is not eligible for ingest (${eligibility.reason ?? 'ineligible'}).`,
      )
    }
  }

  // Upsert organization & person in OpenCRM first when OpenCRM is installed (ADR 0095 §6, §10).
  const [crm, existingAcct, responseDue] = await Promise.all([
    syncLeadToCrm(ctx, {
      name: input.name.trim(),
      contactEmail,
      companyName: input.companyName,
      domain,
      corporate,
      jobTitle: input.jobTitle,
      linkedinUrl: input.linkedinUrl,
      ownerId,
    }),
    corporate ? ctx.db.collection('accounts').list({ where: { domain }, limit: 1 }).then((rows) => rows[0] ?? null) : Promise.resolve(null),
    computeMarketSlaDue(ctx, input.market),
  ])
  if (options?.requireCrm && !crm.personRef) {
    throw new OpenBaseError(503, 'unavailable', BRIDGE_SERVER_MESSAGES.crmRequiredForLeadV2.en)
  }

  // Deduplicate incoming dossier facts before constructing the atomic batch.
  const dedupedDossier: { fact: DossierFact; dedupeKey: string; expiresAt: string }[] = []
  if (dossier.length > 0) {
    const seen = new Map<string, { fact: DossierFact; dedupeKey: string; expiresAt: string }>()
    for (const fact of dossier) {
      const key = await dossierDedupeKey(fact)
      const collectedMs = Date.parse(fact.collectedAt)
      const expiresAt = new Date(collectedMs + DOSSIER_RETENTION_DAYS * DAY_MS).toISOString()
      const prev = seen.get(key)
      if (!prev || fact.confidence > prev.fact.confidence || collectedMs > Date.parse(prev.fact.collectedAt)) {
        seen.set(key, { fact, dedupeKey: key, expiresAt })
      }
    }
    dedupedDossier.push(...seen.values())
  }

  const operations: AtomicRecordOperation<AppCollections>[] = []
  const checks: Array<{ collection: keyof AppCollections & string; id: string; expectedVersion: number }> = []

  let acctOpIndex = -1
  if (corporate && !existingAcct) {
    acctOpIndex = operations.length
    operations.push({
      op: 'insert',
      collection: 'accounts',
      as: 'acct',
      data: {
        name: input.companyName?.trim() || domain,
        domain,
        website: `https://${domain}`,
        market: input.market ?? null,
        owner: ownerId,
        tier: 'tier_2',
        intentScore: 0,
        ...(dedupedDossier.length > 0 ? { dossierReadyAt: nowIso } : {}),
        organizationRef: crm.organizationRef,
        status: 'prospect',
        readers,
      },
    })
  } else if (existingAcct && (dedupedDossier.length > 0 || (crm.organizationRef && existingAcct.organizationRef !== crm.organizationRef))) {
    checks.push({ collection: 'accounts', id: existingAcct.id, expectedVersion: existingAcct.version })
    operations.push({
      op: 'update',
      collection: 'accounts',
      id: existingAcct.id,
      patch: {
        ...(dedupedDossier.length > 0 ? { dossierReadyAt: nowIso } : {}),
        ...(crm.organizationRef ? { organizationRef: crm.organizationRef } : {}),
      },
      expectedVersion: existingAcct.version,
    })
  }

  // Unique `activeDomainClaim` serializes concurrent sourcing plans racing for the same domain in Postgres.
  const activeDomainClaim = enforceColdDomainGate ? domain : null
  const leadOpIndex = operations.length
  operations.push({
    op: 'insert',
    collection: 'leads',
    as: 'lead',
    data: {
      contactEmail,
      name: input.name.trim(),
      account: existingAcct ? existingAcct.id : corporate ? { result: 'acct' } : null,
      domain: domain ?? null,
      activeDomainClaim,
      market: input.market ?? null,
      owner: ownerId,
      jobTitle: input.jobTitle?.trim() || null,
      role: input.role ?? 'champion',
      linkedinUrl: input.linkedinUrl?.trim() || null,
      stageType: 'open',
      score: 0,
      responseDue,
      basis: effectiveBasis,
      suppressionState: sup.suppressed ? 'suppressed' : 'active',
      clickId: input.clickId?.trim() || null,
      clickNetwork: input.clickNetwork?.trim() || null,
      message: input.message ?? null,
      source: input.source?.trim() || (ctx.user.app?.id ?? 'manual'),
      personRef: crm.personRef,
      organizationRef: crm.organizationRef,
      status: 'new',
      readers,
    },
  })

  let createdLead: LeadRow
  let accountId: string | null
  try {
    const atomicRes = await ctx.db.atomic({ checks, operations })
    createdLead = atomicRes.results[leadOpIndex] as unknown as LeadRow
    accountId = existingAcct
      ? existingAcct.id
      : acctOpIndex >= 0
        ? (atomicRes.results[acctOpIndex] as unknown as { id: string }).id
        : null
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'conflict') {
      throw new OpenBaseError(
        409,
        'conflict',
        `Domain ${domain ?? contactEmail} is already claimed in the pipeline.`,
      )
    }
    throw err
  }

  if (sup.suppressed) {
    await ctx.db.collection('leads').transition(createdLead.id, 'suppressLead', {
      data: { activeDomainClaim: null, suppressionState: 'suppressed', stageType: 'lost' },
    })
  }

  let targetAccountId: string | null = null
  let outboundLeadId: string | null = null
  if (crm.personRef) {
    if (crm.organizationRef) {
      const { record: ta } = await upsertTargetAccountRecord(ctx, {
        organization: crm.organizationRef,
        market: input.market ?? null,
        owner: ownerId,
        dossierReady: dedupedDossier.length > 0,
        dossierReadyAt: dedupedDossier.length > 0 ? nowIso : null,
        legacyAccount: accountId,
        readers,
      })
      targetAccountId = ta.id
    }
    const { record: ol } = await upsertOutboundLeadRecord(ctx, {
      person: crm.personRef,
      organization: crm.organizationRef,
      targetAccount: targetAccountId,
      contactEmail,
      domain: domain ?? null,
      market: input.market ?? null,
      owner: ownerId,
      role: input.role ?? 'champion',
      stageType: sup.suppressed ? 'lost' : 'open',
      score: 0,
      responseDue,
      legalBasis: effectiveBasis,
      suppressionState: sup.suppressed ? 'suppressed' : 'active',
      clickId: input.clickId?.trim() || null,
      clickNetwork: input.clickNetwork?.trim() || null,
      message: input.message ?? null,
      source: input.source?.trim() || (ctx.user.app?.id ?? 'manual'),
      status: 'new',
      legacyLead: createdLead.id,
      readers,
    })
    if (sup.suppressed) {
      await ctx.db.collection('outboundLeads').transition(ol.id, 'suppressOutboundLead', {
        data: { suppressionState: 'suppressed', stageType: 'lost' },
      })
    }
    outboundLeadId = ol.id
  }

  if (dedupedDossier.length > 0) {
    const subjectKey = `lead:${createdLead.id}`
    const accountSubjectKey = accountId ? `account:${accountId}` : null
    await ctx.db.atomic({
      operations: dedupedDossier.map((entry) => ({
        op: 'insert' as const,
        collection: 'dossierFacts' as const,
        data: {
          account: accountId,
          targetAccount: targetAccountId,
          lead: createdLead.id,
          outboundLead: outboundLeadId,
          personRef: crm.personRef,
          organizationRef: crm.organizationRef,
          subjectKey,
          accountSubjectKey,
          dedupeKey: entry.dedupeKey,
          owner: ownerId,
          kind: entry.fact.kind,
          text: entry.fact.text,
          sourceUrl: entry.fact.sourceUrl,
          confidence: entry.fact.confidence,
          collectedBy: entry.fact.collectedBy,
          collectedAt: entry.fact.collectedAt,
          expiresAt: entry.expiresAt,
        },
      })),
    })
  }

  await appendStageTransition(ctx, {
    entityKind: 'lead',
    entityRef: createdLead.id,
    person: crm.personRef,
    fromStage: 'ingested',
    toStage: sup.suppressed ? 'suppressed' : 'new',
    note: input.source?.trim() ?? 'ingest',
  })
  await recomputeLeadScore(ctx, createdLead.id)
  if (outboundLeadId) await recomputeOutboundLeadScore(ctx, outboundLeadId)
  return {
    id: createdLead.id,
    leadId: createdLead.id,
    account: accountId,
    person: crm.personRef,
    organization: crm.organizationRef,
    targetAccount: targetAccountId,
    outboundLeadId,
    suppressed: sup.suppressed,
    created: true,
  }
}

const ingestLead = defineAction(
  app,
  {
    effect: 'write',
    title: 'Ingest lead',
    description:
      'Adds or updates one lead (contact person) in Pipeline, checking do-not-contact suppressions, blocklists and the 90-day domain contact limit, and stores optional dossier research facts. Use importLeadsCsv instead to import multiple leads from a CSV table.',
    input: {
      email: f.string({ required: true, maxLength: 254, label: 'Email address' }),
      name: f.string({ required: true, maxLength: 160, label: 'Full name' }),
      companyName: f.string({ maxLength: 200, label: 'Company name' }),
      domain: f.string({ maxLength: 253, label: 'Company domain' }),
      market: f.string({ maxLength: 300, label: 'Market', description: 'Optional Playbooks market ref (from appAccessChoices).' }),
      jobTitle: f.string({ maxLength: 160, label: 'Job title' }),
      role: f.enum(BUYING_ROLES, { label: 'Buying role' }),
      linkedinUrl: f.string({ maxLength: 500, label: 'LinkedIn URL' }),
      basis: f.enum(LEAD_BASES, { label: 'Contact basis' }),
      source: f.string({ maxLength: 80, label: 'Lead source' }),
      clickId: f.string({ maxLength: 200, label: 'Ad click ID' }),
      clickNetwork: f.string({ maxLength: 40, label: 'Ad network' }),
      message: f.string({ maxLength: 300, label: 'Messaging angle', description: 'Optional Playbooks messaging angle ref (message@1).' }),
      dossier: f.json<DossierFact[]>({
        label: 'Dossier facts',
        description:
          'Optional array of up to 50 dossier facts: [{ kind, text (<=500), sourceUrl (http/https), confidence (0..1), collectedBy (<=80), collectedAt? (ISO date-time) }].',
      }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const res = await ingestOneLead(ctx, input)
    return {
      id: res.id,
      leadId: res.leadId,
      account: res.account,
      suppressed: res.suppressed,
      created: res.created,
    }
  },
)

const ingestLeadV2 = defineAction(
  app,
  {
    effect: 'write',
    title: 'Ingest outbound lead (lead@2)',
    description:
      'Upserts the organization and person in OpenCRM first, links the affiliation, checks per-address suppression and domain eligibility, and saves the lead@2 record.',
    input: {
      email: f.string({ required: true, maxLength: 254, label: 'Email address' }),
      name: f.string({ required: true, maxLength: 160, label: 'Full name' }),
      companyName: f.string({ maxLength: 200, label: 'Company name' }),
      domain: f.string({ maxLength: 253, label: 'Company domain' }),
      market: f.string({ maxLength: 300, label: 'Market' }),
      jobTitle: f.string({ maxLength: 160, label: 'Job title' }),
      role: f.enum(BUYING_ROLES, { label: 'Buying role' }),
      linkedinUrl: f.string({ maxLength: 500, label: 'LinkedIn URL' }),
      basis: f.enum(LEAD_BASES, { label: 'Contact basis' }),
      source: f.string({ maxLength: 80, label: 'Lead source' }),
      clickId: f.string({ maxLength: 200, label: 'Ad click ID' }),
      clickNetwork: f.string({ maxLength: 40, label: 'Ad network' }),
      message: f.string({ maxLength: 300, label: 'Messaging angle' }),
      dossier: f.json<DossierFact[]>({ label: 'Dossier facts' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const res = await ingestOneLead(ctx, input, { requireCrm: true })
    return {
      id: res.outboundLeadId!,
      person: res.person!,
      organization: res.organization,
      targetAccount: res.targetAccount,
      suppressed: res.suppressed,
    }
  },
)

const importLeadsCsv = defineAction(
  app,
  {
    effect: 'write',
    title: 'Import leads from CSV',
    description:
      'Imports multiple leads at once from CSV text (columns: email, name, company, title, linkedinUrl) with duplicate and suppression checks. Use ingestLead instead to add a single lead.',
    input: {
      csv: f.text({ required: true, maxLength: 100_000, label: 'CSV rows' }),
      basis: f.enum(LEAD_BASES, { required: true, label: 'Contact basis' }),
      market: f.string({ maxLength: 300, label: 'Market', description: 'Optional Playbooks market ref (from appAccessChoices).' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rows = parseCsv(input.csv)
    let imported = 0
    let suppressed = 0
    for (let i = 0; i < rows.length; i++) {
      const cells = rows[i]!.map((c) => c.trim())
      const firstCell = (cells[0] ?? '').toLowerCase()
      if (i === 0 && (firstCell === 'email' || firstCell === 'e-mail' || firstCell === 'email address')) continue
      const [email = '', name = '', companyName = '', jobTitle = '', linkedinUrl = ''] = cells
      if (!email.includes('@')) continue
      const res = await ingestOneLead(ctx, {
        email,
        name: name || email.split('@')[0]!,
        companyName: companyName || null,
        jobTitle: jobTitle || null,
        linkedinUrl: linkedinUrl || null,
        basis: input.basis,
        market: input.market ?? null,
        source: 'csv_import',
      })
      imported += 1
      if (res.suppressed) suppressed += 1
    }
    return { imported, suppressed }
  },
)

async function recordTouchCore(
  ctx: ActionContext<AppCollections>,
  params: {
    lead: LeadRow | null
    outboundLead: OutboundLeadRow | null
    channel: Channel
    direction: 'outbound' | 'inbound'
    kind: (typeof TOUCH_KINDS)[number]
    subject?: string | null
    summary: string
    externalId?: string | null
    message?: string | null
    occurredAt?: string | null
  },
): Promise<{ touchId: string; suppressed: boolean }> {
  const { lead, outboundLead } = params
  if (!lead && !outboundLead) {
    throw new OpenBaseError(404, 'not_found', 'Lead not found.')
  }

  if (params.occurredAt && !isStrictIsoDateTime(params.occurredAt)) {
    throw new OpenBaseError(400, 'invalid', 'occurredAt must be a valid ISO date-time with offset.')
  }

  const contactEmail = lead?.contactEmail ?? outboundLead!.contactEmail
  const market = lead?.market ?? outboundLead?.market ?? null
  const personRef = outboundLead?.person ?? lead?.personRef ?? null
  const orgRef = outboundLead?.organization ?? lead?.organizationRef ?? null
  const currentSuppressed = (lead?.suppressionState ?? outboundLead?.suppressionState) !== 'active'

  if (params.externalId) {
    const dupWhere: Where = lead
      ? { lead: lead.id, externalId: params.externalId }
      : { outboundLead: outboundLead!.id, externalId: params.externalId }
    const dup = await ctx.db.collection('touches').list({ where: dupWhere, limit: 1 })
    if (dup[0]) {
      return { touchId: dup[0].id, suppressed: currentSuppressed }
    }
  }

  const nowIso = new Date().toISOString()
  const occurredAt = params.occurredAt ?? nowIso
  const mKey = market ? recordIdOf(market) : null
  const domain = lead?.domain ?? outboundLead?.domain ?? normalizeDomain(undefined, contactEmail) ?? null
  const points = TOUCH_POINTS[params.kind] ?? 0

  const touch = await ctx.db.collection('touches').insert({
    lead: lead?.id ?? null,
    outboundLead: outboundLead?.id ?? null,
    person: personRef,
    channel: params.channel,
    direction: params.direction,
    kind: params.kind,
    points,
    subject: params.subject?.trim() || null,
    summary: params.summary.trim(),
    externalId: params.externalId?.trim() || null,
    message: params.message ?? null,
    actor: ctx.user.app ? null : ctx.user.id,
    marketKey: mKey,
    domain,
    occurredAt,
  })

  if (params.kind === 'unsubscribed' || params.kind === 'bounced') {
    const reason = params.kind === 'bounced' ? 'hard_bounce' : 'unsubscribe'
    const existingSup = await ctx.db.collection('suppressions').list({ where: { targetKey: contactEmail }, limit: 1 })
    if (!existingSup[0]) {
      await ctx.db.collection('suppressions').insert({
        targetKind: 'email',
        targetKey: contactEmail,
        reason,
        note: params.summary.slice(0, 400),
      })
    }
    if (lead) {
      if (lead.status !== 'suppressed' && lead.status !== 'closed') {
        await ctx.db.collection('leads').transition(lead.id, 'suppressLead', {
          data: { suppressionState: 'suppressed', stageType: 'lost', activeDomainClaim: null },
        })
        await appendStageTransition(ctx, {
          entityKind: 'lead',
          entityRef: lead.id,
          person: personRef,
          fromStage: lead.status,
          toStage: 'suppressed',
          note: params.kind,
        })
      } else {
        await ctx.db.collection('leads').update(lead.id, {
          suppressionState: 'suppressed',
          stageType: 'lost',
          activeDomainClaim: null,
        })
      }
    }
    if (outboundLead) {
      if (outboundLead.status !== 'suppressed' && outboundLead.status !== 'closed') {
        await ctx.db.collection('outboundLeads').transition(outboundLead.id, 'suppressOutboundLead', {
          data: { suppressionState: 'suppressed', stageType: 'lost' },
        })
        if (!lead) {
          await appendStageTransition(ctx, {
            entityKind: 'lead',
            entityRef: outboundLead.id,
            person: personRef,
            fromStage: outboundLead.status,
            toStage: 'suppressed',
            note: params.kind,
          })
        }
      } else {
        await ctx.db.collection('outboundLeads').update(outboundLead.id, {
          suppressionState: 'suppressed',
          stageType: 'lost',
        })
      }
    }
    const pendingProps = [
      ...(lead ? await ctx.db.collection('proposals').list({ where: { lead: lead.id, status: 'pending' }, limit: 100 }) : []),
      ...(outboundLead
        ? await ctx.db.collection('proposals').list({ where: { outboundLead: outboundLead.id, status: 'pending' }, limit: 100 })
        : []),
    ]
    const seenProp = new Set<string>()
    for (const p of pendingProps) {
      if (seenProp.has(p.id)) continue
      seenProp.add(p.id)
      await ctx.timers.cancel({ trigger: 'vetoWindowExpired', key: p.id }).catch(() => null)
      await ctx.db.collection('proposals').update(p.id, {
        status: 'rejected',
        vetoDeadline: null,
        blockReason: `suppressed: stopped after ${params.kind}.`,
        decidedAt: nowIso,
        decisionBy: 'system',
      })
    }
  } else if (params.kind === 'negative_reply') {
    const cooldownUntil = new Date(Date.now() + NEGATIVE_COOLDOWN_DAYS * DAY_MS).toISOString()
    if (lead) {
      if (lead.status !== 'closed' && lead.status !== 'suppressed') {
        await ctx.db.collection('leads').transition(lead.id, 'closeLead', {
          data: { stageType: 'lost', activeDomainClaim: null, cooldownUntil },
        })
        await appendStageTransition(ctx, {
          entityKind: 'lead',
          entityRef: lead.id,
          person: personRef,
          fromStage: lead.status,
          toStage: 'closed',
          note: 'negative_reply',
        })
      } else {
        await ctx.db.collection('leads').update(lead.id, {
          stageType: 'lost',
          activeDomainClaim: null,
          cooldownUntil,
        })
      }
    }
    if (outboundLead) {
      if (outboundLead.status !== 'closed' && outboundLead.status !== 'suppressed') {
        await ctx.db.collection('outboundLeads').transition(outboundLead.id, 'closeOutboundLead', {
          data: { stageType: 'lost', cooldownUntil },
        })
      } else {
        await ctx.db.collection('outboundLeads').update(outboundLead.id, { stageType: 'lost', cooldownUntil })
      }
    }
    const pendingProps = [
      ...(lead ? await ctx.db.collection('proposals').list({ where: { lead: lead.id, status: 'pending' }, limit: 100 }) : []),
      ...(outboundLead
        ? await ctx.db.collection('proposals').list({ where: { outboundLead: outboundLead.id, status: 'pending' }, limit: 100 })
        : []),
    ]
    const seenProp = new Set<string>()
    for (const p of pendingProps) {
      if (seenProp.has(p.id)) continue
      seenProp.add(p.id)
      await ctx.timers.cancel({ trigger: 'vetoWindowExpired', key: p.id }).catch(() => null)
      await ctx.db.collection('proposals').update(p.id, {
        status: 'rejected',
        vetoDeadline: null,
        blockReason: 'lead_closed: stopped after negative reply.',
        decidedAt: nowIso,
        decisionBy: 'system',
      })
    }
  } else if (params.kind === 'positive_reply' || params.kind === 'meeting_booked') {
    const responseDue = await computeMarketSlaDue(ctx, market)
    const patch: Record<string, unknown> = {
      stageType: 'ongoing',
      responseDue,
      ...(params.kind === 'positive_reply' ? { dossierRequestedAt: nowIso } : {}),
    }
    if (lead) {
      if (lead.status === 'new' || lead.status === 'engaged') {
        await ctx.db.collection('leads').transition(lead.id, 'qualifyLead')
        await ctx.db.collection('leads').update(lead.id, patch)
        await appendStageTransition(ctx, {
          entityKind: 'lead',
          entityRef: lead.id,
          person: personRef,
          fromStage: lead.status,
          toStage: 'qualified',
          note: params.kind,
        })
      } else if (params.kind === 'positive_reply') {
        await ctx.db.collection('leads').update(lead.id, { dossierRequestedAt: nowIso })
      }
    }
    if (outboundLead) {
      if (outboundLead.status === 'new' || outboundLead.status === 'engaged') {
        await ctx.db.collection('outboundLeads').transition(outboundLead.id, 'qualifyOutboundLead')
        await ctx.db.collection('outboundLeads').update(outboundLead.id, patch)
      } else if (params.kind === 'positive_reply') {
        await ctx.db.collection('outboundLeads').update(outboundLead.id, { dossierRequestedAt: nowIso })
      }
    }
  } else if (params.kind === 'replied' || params.kind === 'neutral_reply') {
    const responseDue = await computeMarketSlaDue(ctx, market)
    if (lead) {
      if (lead.status === 'new') {
        await ctx.db.collection('leads').transition(lead.id, 'engageLead')
        await ctx.db.collection('leads').update(lead.id, {
          stageType: 'ongoing',
          responseDue,
          dossierRequestedAt: nowIso,
        })
        await appendStageTransition(ctx, {
          entityKind: 'lead',
          entityRef: lead.id,
          person: personRef,
          fromStage: 'new',
          toStage: 'engaged',
          note: params.kind,
        })
      } else {
        await ctx.db.collection('leads').update(lead.id, { responseDue, dossierRequestedAt: nowIso })
      }
    }
    if (outboundLead) {
      if (outboundLead.status === 'new') {
        await ctx.db.collection('outboundLeads').transition(outboundLead.id, 'engageOutboundLead')
        await ctx.db.collection('outboundLeads').update(outboundLead.id, {
          stageType: 'ongoing',
          responseDue,
          dossierRequestedAt: nowIso,
        })
      } else {
        await ctx.db.collection('outboundLeads').update(outboundLead.id, { responseDue, dossierRequestedAt: nowIso })
      }
    }
  }
  // `auto_reply`, `ooo`, `sent`, `note`: no lead stage transition.

  if (
    mKey &&
    (ctx.user.role === 'admin' || Boolean(ctx.user.app)) &&
    (params.kind === 'bounced' || params.kind === 'unsubscribed' || params.kind === 'sent')
  ) {
    const shouldEval =
      params.kind === 'bounced' ||
      params.kind === 'unsubscribed' ||
      Boolean(
        (
          await ctx.db
            .collection('rehabStates')
            .list({ where: { marketKey: mKey, channel: params.channel, inRehab: true }, limit: 1 })
        )[0],
      )
    if (shouldEval) {
      await evaluateChannelRehab(ctx, {
        marketKey: mKey,
        marketRef: market,
        channel: params.channel,
        triggerOccurredAt: occurredAt,
      })
    }
  }

  if (params.message) {
    const outcomeMap: Partial<
      Record<(typeof TOUCH_KINDS)[number], 'sent' | 'replied' | 'positive_reply' | 'meeting_booked' | 'bounced' | 'unsubscribed'>
    > = {
      sent: 'sent',
      replied: 'replied',
      neutral_reply: 'replied',
      positive_reply: 'positive_reply',
      meeting_booked: 'meeting_booked',
      bounced: 'bounced',
      unsubscribed: 'unsubscribed',
    }
    const mapped = outcomeMap[params.kind]
    if (mapped) {
      await callContract(ctx.formats, 'message@1', 'recordOutcome', {
        message: params.message,
        channel: params.channel,
        kind: mapped,
        note: params.summary.slice(0, 240),
      })
    }
  }

  // Write every touch to OpenCRM's shared activity@1 timeline (idempotent on externalId).
  if (personRef || orgRef) {
    const title = params.subject?.trim() || `${params.channel} ${params.kind.replace(/_/g, ' ')}`
    await recordCrmActivity(ctx, {
      kind: mapPipelineTouchToActivityKind(params.channel, params.kind),
      title,
      summary: params.summary.trim(),
      direction: params.direction,
      occurredAt,
      person: personRef,
      organization: orgRef,
      externalId: `pipeline:touch:${touch.id}`,
    })
  }

  if (lead) await recomputeLeadScore(ctx, lead.id)
  if (outboundLead) await recomputeOutboundLeadScore(ctx, outboundLead.id)
  const freshLead = lead ? await ctx.db.collection('leads').get(lead.id) : null
  const freshOl = outboundLead ? await ctx.db.collection('outboundLeads').get(outboundLead.id) : null
  const suppressed = (freshLead?.suppressionState ?? freshOl?.suppressionState ?? 'active') !== 'active'
  return { touchId: touch.id, suppressed }
}

const logTouch = defineAction(
  app,
  {
    effect: 'write',
    title: 'Log lead interaction',
    description:
      'Records an email, call, LinkedIn message, reply, bounce or unsubscribe on a lead and updates its stage and score (positive or neutral replies request a dossier refresh, negative replies close the lead, bounces and unsubscribes suppress it). Use proposeTouch instead to submit a new draft to the approval queue before sending.',
    input: {
      lead: f.string({ required: true, label: 'Lead ID', description: 'Pipeline lead ID or lead@1 ref (from ingestLead or reading leads).' }),
      channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
      direction: f.enum(['outbound', 'inbound'], { required: true, label: 'Direction' }),
      kind: f.enum(TOUCH_KINDS, { required: true, label: 'Interaction type' }),
      subject: f.string({ maxLength: 300, label: 'Subject' }),
      summary: f.text({ required: true, maxLength: 2_000, label: 'Summary' }),
      externalId: f.string({ maxLength: 200, label: 'External message ID' }),
      message: f.string({ maxLength: 300, label: 'Messaging angle', description: 'Optional Playbooks messaging angle ref (message@1) so reply and bounce outcomes count toward that angle.' }),
      occurredAt: f.datetime({ label: 'Occurred at', description: 'Optional ISO date-time when the interaction happened; defaults to now.' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rawId = recordIdOf(input.lead)
    const lead = await ctx.db.collection('leads').get(rawId)
    if (!lead) throw new OpenBaseError(404, 'not_found', 'Lead not found.')
    const linkedOl = (
      await ctx.db.collection('outboundLeads').list({ where: { contactEmail: lead.contactEmail }, limit: 1 })
    )[0] ?? null
    const res = await recordTouchCore(ctx, { ...input, lead, outboundLead: linkedOl })
    return { id: res.touchId, touchId: res.touchId, suppressed: res.suppressed }
  },
)

const logTouchV2 = defineAction(
  app,
  {
    effect: 'write',
    title: 'Log outbound lead interaction (lead@2)',
    description:
      'Records an outbound or inbound interaction on a lead@2 record, writes an idempotent activity@1 entry in OpenCRM, and recalculates score and stage.',
    input: {
      lead: f.string({ required: true, label: 'Outbound lead ID' }),
      channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
      direction: f.enum(['outbound', 'inbound'], { required: true, label: 'Direction' }),
      kind: f.enum(TOUCH_KINDS, { required: true, label: 'Interaction type' }),
      subject: f.string({ maxLength: 300, label: 'Subject' }),
      summary: f.text({ required: true, maxLength: 2_000, label: 'Summary' }),
      externalId: f.string({ maxLength: 200, label: 'External message ID' }),
      message: f.string({ maxLength: 300, label: 'Messaging angle' }),
      occurredAt: f.datetime({ label: 'Occurred at' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const ol = await ctx.db.collection('outboundLeads').get(recordIdOf(input.lead))
    if (!ol) throw new OpenBaseError(404, 'not_found', BRIDGE_SERVER_MESSAGES.outboundLeadNotFound.en)
    const legacyLead = ol.legacyLead ? await ctx.db.collection('leads').get(ol.legacyLead) : null
    const res = await recordTouchCore(ctx, { ...input, lead: legacyLead, outboundLead: ol })
    return { id: ol.id, touchId: res.touchId, suppressed: res.suppressed }
  },
)

async function proposeTouchCore(
  ctx: ActionContext<AppCollections>,
  params: {
    lead: LeadRow | null
    outboundLead: OutboundLeadRow | null
    responseId: string
    channel: Channel
    kind: string
    subject?: string | null
    body: string
    rationale?: string | null
    senderAddress?: string | null
    message?: string | null
  },
): Promise<{ id: string; proposalId: string | null; status: 'pending' | 'approved' | 'blocked'; reason: string }> {
  const { lead, outboundLead } = params
  if (!lead && !outboundLead) throw new OpenBaseError(404, 'not_found', 'Lead not found.')

  const personRef = outboundLead?.person ?? lead?.personRef ?? null
  const subject: GateLeadSubject = {
    contactEmail: lead?.contactEmail ?? outboundLead!.contactEmail,
    market: lead?.market ?? outboundLead?.market ?? null,
    status: lead?.status ?? outboundLead!.status,
    suppressionState: lead?.suppressionState ?? outboundLead!.suppressionState,
    basis: lead?.basis ?? outboundLead!.legalBasis,
    personRef,
    linkedinUrl: lead?.linkedinUrl ?? null,
  }
  const owner = lead?.owner ?? outboundLead?.owner ?? (ctx.user.app ? null : ctx.user.id)
  const kind = params.kind.trim()
  const mKey = subject.market ? recordIdOf(subject.market) : null
  const gate = await evaluateProposalGate(ctx, { lead: subject, channel: params.channel, kind })
  const { effectivePolicy } = gate

  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const vetoMinutes = effectivePolicy.vetoMinutes

  if (!gate.allowed) {
    // Record the block reason on the lead itself as well (especially when person@1.mayContact denies).
    if (lead) await ctx.db.collection('leads').update(lead.id, { lastBlockReason: gate.reason })
    if (outboundLead) await ctx.db.collection('outboundLeads').update(outboundLead.id, { lastBlockReason: gate.reason })

    // When OpenCRM person@1.mayContact denies direct marketing, do not propose at all (ADR 0095 §3a).
    if (gate.code === 'crm_may_contact_denied') {
      return { id: params.responseId, proposalId: null, status: 'blocked', reason: gate.reason }
    }

    const created = await ctx.db.collection('proposals').insert({
      lead: lead?.id ?? null,
      outboundLead: outboundLead?.id ?? null,
      person: personRef,
      marketKey: mKey,
      channel: params.channel,
      kind,
      subject: params.subject?.trim() || null,
      body: params.body.trim(),
      rationale: params.rationale?.trim() || null,
      senderAddress: params.senderAddress?.trim().toLowerCase() || null,
      message: params.message ?? null,
      assignee: owner,
      vetoMinutes: null,
      vetoDeadline: null,
      blockReason: gate.reason,
      status: 'blocked',
    })

    if (gate.code === 'consent_required') {
      const taskChannel = consentFallbackChannel(subject)
      const taskRationale =
        `Manual ${taskChannel === 'linkedin' ? 'LinkedIn' : 'call'} task created because cold email is blocked in this consent-required market.` +
        (params.rationale?.trim() ? ` Original note: ${params.rationale.trim()}` : '')
      await ctx.db.collection('proposals').insert({
        lead: lead?.id ?? null,
        outboundLead: outboundLead?.id ?? null,
        person: personRef,
        marketKey: mKey,
        channel: taskChannel,
        kind: 'consent_fallback',
        subject: params.subject?.trim() || null,
        body: params.body.trim(),
        rationale: taskRationale.slice(0, 1_000),
        senderAddress: null,
        message: params.message ?? null,
        assignee: owner,
        vetoDeadline: null,
        sourceProposal: created.id,
        status: 'pending',
      })
    }

    return { id: outboundLead && !lead ? outboundLead.id : created.id, proposalId: created.id, status: 'blocked', reason: gate.reason }
  }

  if (lead?.lastBlockReason) await ctx.db.collection('leads').update(lead.id, { lastBlockReason: null })
  if (outboundLead?.lastBlockReason) await ctx.db.collection('outboundLeads').update(outboundLead.id, { lastBlockReason: null })

  const approvedToday = effectivePolicy.inRehab
    ? await countChannelApprovedToday(ctx, effectivePolicy.marketKey, params.channel)
    : await countApprovedToday(ctx, {
        marketKey: effectivePolicy.marketKey,
        scope: effectivePolicy.scope,
        channel: params.channel,
        kind,
      })

  if (effectivePolicy.trustLevel === 'auto' && approvedToday < effectivePolicy.dailyCap) {
    const created = await ctx.db.collection('proposals').insert({
      lead: lead?.id ?? null,
      outboundLead: outboundLead?.id ?? null,
      person: personRef,
      marketKey: mKey,
      channel: params.channel,
      kind,
      subject: params.subject?.trim() || null,
      body: params.body.trim(),
      rationale: params.rationale?.trim() || null,
      senderAddress: params.senderAddress?.trim().toLowerCase() || null,
      message: params.message ?? null,
      assignee: owner,
      vetoMinutes: null,
      vetoDeadline: null,
      edited: false,
      decidedAt: nowIso,
      decisionBy: 'auto',
      status: 'approved',
    })
    return {
      id: outboundLead && !lead ? outboundLead.id : created.id,
      proposalId: created.id,
      status: 'approved',
      reason: 'Auto-approved within daily policy cap.',
    }
  }

  if (effectivePolicy.trustLevel === 'veto_15m' && approvedToday < effectivePolicy.dailyCap) {
    const vetoDeadline = new Date(nowMs + vetoMinutes * 60_000).toISOString()
    const created = await ctx.db.collection('proposals').insert({
      lead: lead?.id ?? null,
      outboundLead: outboundLead?.id ?? null,
      person: personRef,
      marketKey: mKey,
      channel: params.channel,
      kind,
      subject: params.subject?.trim() || null,
      body: params.body.trim(),
      rationale: params.rationale?.trim() || null,
      senderAddress: params.senderAddress?.trim().toLowerCase() || null,
      message: params.message ?? null,
      assignee: owner,
      vetoMinutes,
      vetoDeadline,
      status: 'pending',
    })
    await ctx.timers.set({
      trigger: 'vetoWindowExpired',
      key: created.id,
      at: vetoDeadline,
      data: { proposalId: created.id, vetoDeadline },
    })
    return {
      id: outboundLead && !lead ? outboundLead.id : created.id,
      proposalId: created.id,
      status: 'pending',
      reason: `Queued in ${vetoMinutes}-minute veto window until ${vetoDeadline}.`,
    }
  }

  const reason = effectivePolicy.inRehab
    ? effectivePolicy.rehabReason ?? `Queued for manual review: channel is in rehab (capped at ${effectivePolicy.dailyCap}/day).`
    : approvedToday >= effectivePolicy.dailyCap
      ? `Queued for manual approval: daily cap (${effectivePolicy.dailyCap}) reached.`
      : 'Queued for Account Executive review.'
  const created = await ctx.db.collection('proposals').insert({
    lead: lead?.id ?? null,
    outboundLead: outboundLead?.id ?? null,
    person: personRef,
    marketKey: mKey,
    channel: params.channel,
    kind,
    subject: params.subject?.trim() || null,
    body: params.body.trim(),
    rationale: params.rationale?.trim() || null,
    senderAddress: params.senderAddress?.trim().toLowerCase() || null,
    message: params.message ?? null,
    assignee: owner,
    vetoMinutes: null,
    vetoDeadline: null,
    blockReason: reason,
    status: 'pending',
  })
  return { id: outboundLead && !lead ? outboundLead.id : created.id, proposalId: created.id, status: 'pending', reason }
}

const proposeTouch = defineAction(
  app,
  {
    effect: 'write',
    title: 'Propose outbound message',
    description:
      'Submits a draft email, call or LinkedIn message for a lead to the approval queue, checking do-not-contact rules, OpenCRM person@1.mayContact, market consent rules and the market’s approval mode and daily cap. In consent-required markets, cold emails are blocked and turned into a manual call or LinkedIn task instead. Use decideProposal to approve or reject pending drafts.',
    input: {
      lead: f.string({ required: true, label: 'Lead ID', description: 'Pipeline lead ID or lead@1 ref (from ingestLead or reading leads).' }),
      channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
      kind: f.string({
        required: true,
        maxLength: 80,
        label: 'Message kind',
        description: 'Kind used to match the approval policy, such as cold_step_1, warm_email or reply (see appAccessChoices).',
      }),
      subject: f.string({ maxLength: 300, label: 'Subject' }),
      body: f.text({ required: true, maxLength: 20_000, label: 'Message text' }),
      rationale: f.text({ maxLength: 1_000, label: 'Reason' }),
      senderAddress: f.string({ maxLength: 254, label: 'Sender email' }),
      message: f.string({ maxLength: 300, label: 'Messaging angle', description: 'Optional Playbooks messaging angle ref (message@1).' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rawId = recordIdOf(input.lead)
    const lead = await ctx.db.collection('leads').get(rawId)
    if (!lead) throw new OpenBaseError(404, 'not_found', 'Lead not found.')
    const linkedOl = (
      await ctx.db.collection('outboundLeads').list({ where: { contactEmail: lead.contactEmail }, limit: 1 })
    )[0] ?? null
    return proposeTouchCore(ctx, { ...input, lead, outboundLead: linkedOl, responseId: lead.id })
  },
)

const proposeTouchV2 = defineAction(
  app,
  {
    effect: 'write',
    title: 'Propose outbound message (lead@2)',
    description:
      'Checks per-address suppression, person@1.mayContact in OpenCRM and market trust policy, then submits a proposed outbound message for a lead@2 record.',
    input: {
      lead: f.string({ required: true, label: 'Outbound lead ID' }),
      channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
      kind: f.string({ required: true, maxLength: 80, label: 'Message kind' }),
      subject: f.string({ maxLength: 300, label: 'Subject' }),
      body: f.text({ required: true, maxLength: 20_000, label: 'Message text' }),
      rationale: f.text({ maxLength: 1_000, label: 'Reason' }),
      senderAddress: f.string({ maxLength: 254, label: 'Sender email' }),
      message: f.string({ maxLength: 300, label: 'Messaging angle' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const ol = await ctx.db.collection('outboundLeads').get(recordIdOf(input.lead))
    if (!ol) throw new OpenBaseError(404, 'not_found', BRIDGE_SERVER_MESSAGES.outboundLeadNotFound.en)
    const legacyLead = ol.legacyLead ? await ctx.db.collection('leads').get(ol.legacyLead) : null
    const res = await proposeTouchCore(ctx, { ...input, lead: legacyLead, outboundLead: ol, responseId: ol.id })
    return { id: ol.id, proposalId: res.proposalId, status: res.status, reason: res.reason }
  },
)

async function loadProposalSubject(
  ctx: ActionContext<AppCollections>,
  proposal: ProposalRow,
): Promise<{ subject: GateLeadSubject; leadId: string | null; outboundLeadId: string | null } | null> {
  const lead = proposal.lead ? await ctx.db.collection('leads').get(proposal.lead) : null
  const ol = proposal.outboundLead ? await ctx.db.collection('outboundLeads').get(proposal.outboundLead) : null
  if (!lead && !ol) return null
  return {
    leadId: lead?.id ?? null,
    outboundLeadId: ol?.id ?? null,
    subject: {
      contactEmail: lead?.contactEmail ?? ol!.contactEmail,
      market: lead?.market ?? ol?.market ?? null,
      status: lead?.status ?? ol!.status,
      suppressionState: lead?.suppressionState ?? ol!.suppressionState,
      basis: lead?.basis ?? ol!.legalBasis,
      personRef: proposal.person ?? ol?.person ?? lead?.personRef ?? null,
      linkedinUrl: lead?.linkedinUrl ?? null,
    },
  }
}

const decideProposal = defineAction(
  app,
  {
    effect: 'write',
    title: 'Approve or reject draft',
    description:
      'Approves (with optional subject or body edits) or rejects a pending email, call or LinkedIn draft in the approval queue. Get pending proposal IDs from myQueue.',
    input: {
      proposal: f.string({ required: true, label: 'Proposal ID', description: 'ID of the pending draft proposal (from myQueue or proposeTouch).' }),
      decision: f.enum(['approve', 'reject'], { required: true, label: 'Decision' }),
      subject: f.string({ maxLength: 300, label: 'Edited subject (optional)' }),
      body: f.text({ maxLength: 20_000, label: 'Edited body (optional)' }),
      note: f.string({ maxLength: 500, label: 'Rejection note (optional)' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const proposal = await ctx.db.collection('proposals').get(input.proposal)
    if (!proposal) throw new OpenBaseError(404, 'not_found', 'Proposal not found.')

    await ctx.timers.cancel({ trigger: 'vetoWindowExpired', key: proposal.id }).catch(() => null)
    const nowIso = new Date().toISOString()
    const decisionBy = ctx.user.app ? ('app' as const) : ('human' as const)

    if (input.decision === 'reject') {
      if (proposal.status !== 'pending' && proposal.status !== 'approved') {
        throw new OpenBaseError(409, 'invalid_state', `Proposal is ${proposal.status} and cannot be rejected.`)
      }
      const rejected = await ctx.db.collection('proposals').update(
        proposal.id,
        {
          status: 'rejected',
          vetoDeadline: null,
          ...(input.note?.trim() ? { blockReason: input.note.trim() } : {}),
          decidedAt: nowIso,
          decisionBy,
        },
        { expectedVersion: proposal.version },
      )
      return { proposal: rejected }
    }

    if (proposal.status !== 'pending') {
      throw new OpenBaseError(409, 'invalid_state', `Proposal is ${proposal.status}, not pending.`)
    }

    const loaded = await loadProposalSubject(ctx, proposal)
    if (!loaded) throw new OpenBaseError(404, 'not_found', 'Lead not found.')
    const gate = await evaluateProposalGate(ctx, { lead: loaded.subject, channel: proposal.channel, kind: proposal.kind })
    if (!gate.allowed) {
      if (loaded.leadId) await ctx.db.collection('leads').update(loaded.leadId, { lastBlockReason: gate.reason })
      if (loaded.outboundLeadId) await ctx.db.collection('outboundLeads').update(loaded.outboundLeadId, { lastBlockReason: gate.reason })
      await ctx.db.collection('proposals').update(
        proposal.id,
        { status: 'blocked', vetoDeadline: null, blockReason: gate.reason },
        { expectedVersion: proposal.version },
      )
      throw new OpenBaseError(
        409,
        gate.code === 'suppressed' ? 'lead_suppressed' : gate.code,
        `Cannot approve proposal: ${gate.reason}`,
      )
    }

    // Explicit `subject: null` preserves the existing subject (does not clear it).
    const hasSubject = typeof input.subject === 'string'
    const hasBody = typeof input.body === 'string'
    const nextSubject = hasSubject ? input.subject!.trim() : proposal.subject
    const nextBody = hasBody ? input.body!.trim() : proposal.body
    const wasEdited =
      (hasSubject && (nextSubject ?? '') !== (proposal.subject ?? '')) ||
      (hasBody && nextBody !== proposal.body)

    const approved = await ctx.db.collection('proposals').update(
      proposal.id,
      {
        status: 'approved',
        vetoDeadline: null,
        ...(hasSubject ? { subject: nextSubject } : {}),
        ...(hasBody ? { body: nextBody } : {}),
        edited: wasEdited,
        decidedAt: nowIso,
        decisionBy,
      },
      { expectedVersion: proposal.version },
    )
    return { proposal: approved }
  },
)

async function recheckApprovedProposalForExecution(
  ctx: ActionContext<AppCollections>,
  proposal: ProposalRow,
): Promise<{ ok: true } | { ok: false; code: string; reason: string; leadId?: string | null; outboundLeadId?: string | null }> {
  const loaded = await loadProposalSubject(ctx, proposal)
  if (!loaded) return { ok: false, code: 'lead_missing', reason: 'lead_missing: lead no longer exists.' }

  const gate = await evaluateProposalGate(ctx, { lead: loaded.subject, channel: proposal.channel, kind: proposal.kind })
  if (!gate.allowed) {
    return {
      ok: false,
      code: gate.code,
      reason: gate.reason,
      leadId: loaded.leadId,
      outboundLeadId: loaded.outboundLeadId,
    }
  }

  const { effectivePolicy } = gate
  // If approved automatically or via veto timer, a later drop to manual/rehab blocks unattended execution.
  if (
    (proposal.decisionBy === 'auto' || proposal.decisionBy === 'veto') &&
    effectivePolicy.trustLevel === 'manual'
  ) {
    return {
      ok: false,
      code: effectivePolicy.inRehab ? 'rehab_active' : 'policy_manual',
      reason: effectivePolicy.inRehab
        ? effectivePolicy.rehabReason ?? 'rehab_active: channel entered rehab before execution.'
        : 'policy_manual: trust policy changed to manual before execution.',
    }
  }

  // Enforce effective daily send cap (rehab cap or policy dailyCap) by send/execution day.
  const sendsToday = await countSendsToday(ctx, {
    marketKey: effectivePolicy.marketKey,
    channel: proposal.channel,
  })
  if (sendsToday >= effectivePolicy.dailyCap) {
    return {
      ok: false,
      code: 'daily_cap',
      reason: `daily_cap: daily cap (${effectivePolicy.dailyCap}/day) reached for this market and channel (${sendsToday} sent today).`,
    }
  }

  return { ok: true }
}

const markProposalExecuted = defineAction(
  app,
  {
    effect: 'write',
    title: 'Mark draft as sent',
    description:
      'Marks an approved email, call or LinkedIn proposal as sent or completed after re-checking suppression, consent rules, approval policy and the daily cap; blocks it if a rule changed or the daily cap is full.',
    input: {
      proposal: f.string({ required: true, label: 'Proposal ID', description: 'ID of the approved proposal (from myQueue, proposeTouch or decideProposal).' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const proposal = await ctx.db.collection('proposals').get(input.proposal.trim())
    if (!proposal) throw new OpenBaseError(404, 'not_found', 'Proposal not found.')
    if (proposal.status !== 'approved') {
      throw new OpenBaseError(409, 'invalid_state', `Proposal is ${proposal.status}, not approved.`)
    }

    const check = await recheckApprovedProposalForExecution(ctx, proposal)
    if (!check.ok) {
      if (check.leadId) await ctx.db.collection('leads').update(check.leadId, { lastBlockReason: check.reason })
      if (check.outboundLeadId) await ctx.db.collection('outboundLeads').update(check.outboundLeadId, { lastBlockReason: check.reason })
      const blocked = await ctx.db.collection('proposals').update(
        proposal.id,
        { status: 'blocked', blockReason: check.reason },
        { expectedVersion: proposal.version },
      )
      return { proposal: blocked, executed: false, blocked: true, reason: check.reason }
    }

    const nowIso = new Date().toISOString()
    const executed = await ctx.db.collection('proposals').update(
      proposal.id,
      { status: 'executed', executedAt: nowIso },
      { expectedVersion: proposal.version },
    )
    return { proposal: executed, executed: true, blocked: false, reason: null }
  },
)

const suppressAddress = defineAction(
  app,
  {
    effect: 'write',
    title: 'Suppress email or domain',
    description:
      'Adds an email address or company domain to the do-not-contact suppression list (permanently or until an expiry date) and cancels pending drafts for matching leads. Use addBlocklistEntry instead to skip a domain or business type only during lead sourcing.',
    input: {
      email: f.string({ maxLength: 254, label: 'Email address' }),
      domain: f.string({ maxLength: 253, label: 'Company domain' }),
      reason: f.enum(SUPPRESSION_REASONS, { required: true, label: 'Reason' }),
      note: f.string({ maxLength: 500, label: 'Note' }),
      expiresAt: f.datetime({ label: 'Expires at (optional)', description: 'Optional ISO expiry timestamp for temporary domain or account suppressions.' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const email = input.email ? normalizeEmail(input.email) : undefined
    const domain = input.domain ? normalizeDomain(input.domain) : undefined
    const targetKey = email ?? domain
    if (!targetKey) throw new OpenBaseError(400, 'target_required', 'Provide an email or domain to suppress.')
    if (input.expiresAt && !isStrictIsoDateTime(input.expiresAt)) {
      throw new OpenBaseError(400, 'invalid', 'expiresAt must be a valid ISO date-time with offset.')
    }
    const targetKind = email ? 'email' : 'domain'
    const nowIso = new Date().toISOString()

    const existing = await ctx.db.collection('suppressions').list({ where: { targetKey }, limit: 1 })
    if (existing[0]) {
      await ctx.db.collection('suppressions').update(existing[0].id, {
        reason: input.reason,
        note: input.note?.trim() ?? existing[0].note ?? null,
        expiresAt: input.expiresAt ?? null,
      })
    } else {
      await ctx.db.collection('suppressions').insert({
        targetKind,
        targetKey,
        reason: input.reason,
        note: input.note?.trim() || null,
        expiresAt: input.expiresAt ?? null,
      })
    }

    const matching: LeadRow[] = []
    if (targetKind === 'email') {
      const hit = await ctx.db.collection('leads').list({ where: { contactEmail: targetKey }, limit: 10 })
      matching.push(...hit)
    } else {
      const byDomain = await scanWindow(ctx, 'leads', { domain: targetKey })
      matching.push(...byDomain.items)
      const legacyCount = await ctx.db.collection('leads').count({ domain: null })
      if (legacyCount > 0) {
        const legacy = await scanWindow(ctx, 'leads', { domain: null })
        for (const l of legacy.items) {
          if (l.contactEmail.endsWith(`@${targetKey}`)) matching.push(l)
        }
      }
    }

    for (const lead of matching) {
      if (lead.status !== 'suppressed' && lead.status !== 'closed') {
        await ctx.db.collection('leads').transition(lead.id, 'suppressLead', {
          data: {
            suppressionState: 'suppressed',
            stageType: 'lost',
            activeDomainClaim: null,
          },
        })
      } else {
        await ctx.db.collection('leads').update(lead.id, {
          suppressionState: 'suppressed',
          stageType: 'lost',
          activeDomainClaim: null,
        })
      }
      const pending = await ctx.db
        .collection('proposals')
        .list({ where: { lead: lead.id, status: 'pending' }, limit: 100 })
      for (const p of pending) {
        await ctx.timers.cancel({ trigger: 'vetoWindowExpired', key: p.id }).catch(() => null)
        await ctx.db.collection('proposals').update(p.id, {
          status: 'rejected',
          vetoDeadline: null,
          blockReason: `suppressed: stopped after suppression (${input.reason}).`,
          decidedAt: nowIso,
          decisionBy: 'system',
        })
      }
    }

    // Suppression stays per outbound address on outboundLeads (lead@2) as well.
    const matchingOutbound: OutboundLeadRow[] = []
    if (targetKind === 'email') {
      const hit = await ctx.db.collection('outboundLeads').list({ where: { contactEmail: targetKey }, limit: 10 })
      matchingOutbound.push(...hit)
    } else {
      const byDomain = await scanWindow(ctx, 'outboundLeads', { domain: targetKey })
      matchingOutbound.push(...byDomain.items)
    }
    for (const ol of matchingOutbound) {
      if (ol.status !== 'suppressed' && ol.status !== 'closed') {
        await ctx.db.collection('outboundLeads').transition(ol.id, 'suppressOutboundLead', {
          data: { suppressionState: 'suppressed', stageType: 'lost' },
        })
      } else {
        await ctx.db.collection('outboundLeads').update(ol.id, {
          suppressionState: 'suppressed',
          stageType: 'lost',
        })
      }
      const pending = await ctx.db
        .collection('proposals')
        .list({ where: { outboundLead: ol.id, status: 'pending' }, limit: 100 })
      for (const p of pending) {
        await ctx.timers.cancel({ trigger: 'vetoWindowExpired', key: p.id }).catch(() => null)
        await ctx.db.collection('proposals').update(p.id, {
          status: 'rejected',
          vetoDeadline: null,
          blockReason: `suppressed: stopped after suppression (${input.reason}).`,
          decidedAt: nowIso,
          decisionBy: 'system',
        })
      }
    }

    const totalSuppressed = matching.length > 0 ? matching.length : matchingOutbound.length
    return { suppressedLeads: totalSuppressed }
  },
)

const checkSuppression = defineAction(
  app,
  {
    effect: 'read',
    description: 'Checks whether an email address or its company domain is on the workspace do-not-contact suppression list before sending.',
    input: {
      email: f.string({ required: true, maxLength: 254, label: 'Email address' }),
    },
  },
  async (input, ctx) => {
    return await findSuppression(ctx, input.email)
  },
)

const getProposalStatus = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Shows the current approval status, subject, body and any block reason for one message proposal in the approval queue, re-checking consent rules, suppression and daily caps.',
    input: {
      proposalId: f.string({ required: true, maxLength: 120, label: 'Proposal ID', description: 'ID of the message proposal (from proposeTouch or myQueue).' }),
    },
  },
  async (input, ctx) => {
    const proposal = await ctx.db.collection('proposals').get(input.proposalId.trim())
    if (!proposal) {
      return {
        proposalId: input.proposalId.trim(),
        status: 'not_found' as const,
        subject: null,
        body: null,
        reason: null,
      }
    }
    if (proposal.status === 'approved') {
      const check = await recheckApprovedProposalForExecution(ctx, proposal)
      if (!check.ok) {
        return {
          proposalId: proposal.id,
          status: 'blocked' as const,
          subject: proposal.subject ?? null,
          body: proposal.body ?? null,
          reason: check.reason,
        }
      }
    }
    return {
      proposalId: proposal.id,
      status: proposal.status,
      subject: proposal.subject ?? null,
      body: proposal.body ?? null,
      reason: proposal.blockReason ?? null,
    }
  },
)

const getLeadDossier = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Shows the non-expired cited research facts saved for one lead and its company account (owner, analyst, admin or apps with dossierReaders access).',
    input: {
      lead: f.string({ required: true, label: 'Lead ID', description: 'Pipeline lead ID or lead@1 ref (from ingestLead or reading leads).' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.app) await requireDossierReaderApp(ctx)
    const leadId = recordIdOf(input.lead)
    const lead = await ctx.db.collection('leads').get(leadId)
    if (!lead) throw new OpenBaseError(404, 'not_found', 'Lead not found.')

    const nowMs = Date.now()
    const [leadScan, accountScan] = await Promise.all([
      scanWindow(ctx, 'dossierFacts', { subjectKey: `lead:${lead.id}` }),
      // Account branch uses subjectKey `account:<id>` so facts belonging to other leads of the same company are never mixed in.
      lead.account
        ? scanWindow(ctx, 'dossierFacts', { subjectKey: `account:${lead.account}` })
        : Promise.resolve({ items: [], complete: true }),
    ])

    const seen = new Set<string>()
    const activeFacts: DossierFact[] = []
    for (const row of [...leadScan.items, ...accountScan.items]) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      if (row.expiresAt && Date.parse(row.expiresAt) <= nowMs) continue
      if (typeof row.text !== 'string' || typeof row.sourceUrl !== 'string' || typeof row.collectedBy !== 'string') {
        continue
      }
      activeFacts.push({
        kind: row.kind,
        text: row.text,
        sourceUrl: row.sourceUrl,
        confidence: row.confidence,
        collectedBy: row.collectedBy,
        collectedAt: row.collectedAt,
      })
    }

    return { id: lead.id, facts: rankDossierFacts(activeFacts, 50) }
  },
)

const getLeadDossierV2 = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Shows the non-expired cited research facts saved for a lead@2 record and its target account (owner, analyst, admin or apps with dossierReaders access).',
    input: {
      lead: f.string({ required: true, label: 'Outbound lead ID' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.app) await requireDossierReaderApp(ctx)
    const olId = recordIdOf(input.lead)
    const ol = await ctx.db.collection('outboundLeads').get(olId)
    if (!ol) throw new OpenBaseError(404, 'not_found', BRIDGE_SERVER_MESSAGES.outboundLeadNotFound.en)

    const nowMs = Date.now()
    const legacyLead = ol.legacyLead ? await ctx.db.collection('leads').get(ol.legacyLead) : null
    const scans = await Promise.all([
      scanWindow(ctx, 'dossierFacts', { subjectKey: `outbound-lead:${ol.id}` }),
      legacyLead
        ? scanWindow(ctx, 'dossierFacts', { subjectKey: `lead:${legacyLead.id}` })
        : Promise.resolve({ items: [], complete: true }),
      ol.targetAccount
        ? scanWindow(ctx, 'dossierFacts', { subjectKey: `target-account:${ol.targetAccount}` })
        : Promise.resolve({ items: [], complete: true }),
      legacyLead?.account
        ? scanWindow(ctx, 'dossierFacts', { subjectKey: `account:${legacyLead.account}` })
        : Promise.resolve({ items: [], complete: true }),
    ])

    const seen = new Set<string>()
    const activeFacts: DossierFact[] = []
    for (const scan of scans) {
      for (const row of scan.items) {
        if (seen.has(row.id)) continue
        seen.add(row.id)
        if (row.expiresAt && Date.parse(row.expiresAt) <= nowMs) continue
        if (typeof row.text !== 'string' || typeof row.sourceUrl !== 'string' || typeof row.collectedBy !== 'string') {
          continue
        }
        activeFacts.push({
          kind: row.kind,
          text: row.text,
          sourceUrl: row.sourceUrl,
          confidence: row.confidence,
          collectedBy: row.collectedBy,
          collectedAt: row.collectedAt,
        })
      }
    }

    return { id: ol.id, facts: rankDossierFacts(activeFacts, 50) }
  },
)

const checkDomain = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Checks whether a company domain can be sourced as a new lead in a market (checks do-not-contact suppressions, market blocklists, active leads, cooldowns and the 90-day contact limit).',
    input: {
      market: f.string({ required: true, maxLength: 300, label: 'Market', description: 'Playbooks market ref (from appAccessChoices).' }),
      domain: f.string({ required: true, maxLength: 253, label: 'Company domain' }),
      placeTypes: f.json<string[]>({
        label: 'Business types (optional)',
        description: 'Optional array of up to 50 Google Places business type strings, e.g. ["accounting", "finance"].',
      }),
    },
  },
  async (input, ctx): Promise<{ eligible: boolean; reason: DomainEligibilityReason | null }> => {
    await requireReaderOrApp(ctx)
    const placeTypes = Array.isArray(input.placeTypes)
      ? input.placeTypes.filter((v): v is string => typeof v === 'string')
      : []
    return await evaluateDomainEligibility(ctx, {
      market: input.market,
      domain: input.domain,
      placeTypes,
    })
  },
)

const getPolicyStats = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Shows 30-day human approval counts (approved unchanged, approved edited, rejected) plus sends, bounces and unsubscribes for one market so you can decide whether to raise or tighten its approval mode.',
    input: {
      market: f.string({ required: true, maxLength: 300, label: 'Market', description: 'Playbooks market ref (from appAccessChoices).' }),
    },
  },
  async (input, ctx) => {
    await requireReaderOrApp(ctx)
    const windowDays = 30
    const sinceIso = new Date(Date.now() - windowDays * DAY_MS).toISOString()
    const targetMarketId = recordIdOf(input.market)

    type Bucket = {
      channel: Channel
      kind: string
      approvedUnchanged: number
      approvedEdited: number
      rejected: number
    }
    const buckets = new Map<string, Bucket>()

    const recordProposal = (p: ProposalRow) => {
      if (p.decisionBy !== 'human') return
      if (p.status !== 'approved' && p.status !== 'executed' && p.status !== 'rejected') return
      const key = `${p.channel}\0${p.kind}`
      const bucket = buckets.get(key) ?? {
        channel: p.channel,
        kind: p.kind,
        approvedUnchanged: 0,
        approvedEdited: 0,
        rejected: 0,
      }
      if (p.status === 'rejected') bucket.rejected += 1
      else if (p.edited === true) bucket.approvedEdited += 1
      else bucket.approvedUnchanged += 1
      buckets.set(key, bucket)
    }

    // 1. Paginate all human decisions for this market within the 30-day decision window (no 500-row cap).
    const decidedScan = await scanWindow(ctx, 'proposals', {
      marketKey: targetMarketId,
      decisionBy: 'human',
      decidedAt: { gte: sinceIso },
    })
    if (!decidedScan.complete) return null
    for (const p of decidedScan.items) recordProposal(p)

    // Handle any legacy human-decided proposals missing marketKey.
    const legacyPropCount = await ctx.db.collection('proposals').count({
      marketKey: null,
      decisionBy: 'human',
      decidedAt: { gte: sinceIso },
    })
    if (legacyPropCount > 0) {
      const legacyScan = await scanWindow(ctx, 'proposals', {
        marketKey: null,
        decisionBy: 'human',
        decidedAt: { gte: sinceIso },
      })
      if (!legacyScan.complete) return null
      const leadCache = new Map<string, string | null>()
      for (const p of legacyScan.items) {
        const cacheKey = p.lead ?? (p.outboundLead ? `ol:${p.outboundLead}` : null)
        if (!cacheKey) continue
        let mKey = leadCache.get(cacheKey)
        if (mKey === undefined) {
          if (p.lead) {
            const lead = await ctx.db.collection('leads').get(p.lead)
            mKey = lead?.market ? recordIdOf(lead.market) : null
          } else if (p.outboundLead) {
            const ol = await ctx.db.collection('outboundLeads').get(p.outboundLead)
            mKey = ol?.market ? recordIdOf(ol.market) : null
          } else {
            mKey = null
          }
          leadCache.set(cacheKey, mKey)
        }
        if (mKey === targetMarketId) recordProposal(p)
      }
    }

    // Contract caps policies array at 100 items; return null rather than silently truncating totals.
    if (buckets.size > 100) return null

    // 2. Aggregate full 30-day delivery totals (sends, bounces, unsubscribes) without a 500-row cap via journal balance.
    const balanceRows = await ctx.db.collection('touches').balance({
      sum: ['points'],
      groupBy: ['kind'],
      where: {
        marketKey: targetMarketId,
        kind: { in: ['sent', 'bounced', 'unsubscribed'] },
        occurredAt: { gte: sinceIso },
      },
    })
    let sends = 0
    let bounces = 0
    let unsubscribes = 0
    for (const row of balanceRows) {
      if (row.group.kind === 'sent') sends += row.count
      else if (row.group.kind === 'bounced') bounces += row.count
      else if (row.group.kind === 'unsubscribed') unsubscribes += row.count
    }

    // Include any legacy touches with occurredAt: null on this marketKey.
    const legacyOccurredCount = await ctx.db.collection('touches').count({
      marketKey: targetMarketId,
      kind: { in: ['sent', 'bounced', 'unsubscribed'] },
      occurredAt: null,
      createdAt: { gte: sinceIso },
    })
    if (legacyOccurredCount > 0) {
      const legacyBal = await ctx.db.collection('touches').balance({
        sum: ['points'],
        groupBy: ['kind'],
        where: {
          marketKey: targetMarketId,
          kind: { in: ['sent', 'bounced', 'unsubscribed'] },
          occurredAt: null,
          createdAt: { gte: sinceIso },
        },
      })
      for (const row of legacyBal) {
        if (row.group.kind === 'sent') sends += row.count
        else if (row.group.kind === 'bounced') bounces += row.count
        else if (row.group.kind === 'unsubscribed') unsubscribes += row.count
      }
    }

    // Include any legacy touches missing marketKey altogether.
    const legacyMarketTouchCount = await ctx.db.collection('touches').count({
      marketKey: null,
      kind: { in: ['sent', 'bounced', 'unsubscribed'] },
      createdAt: { gte: sinceIso },
    })
    if (legacyMarketTouchCount > 0) {
      const legacyTouches = await scanWindow(ctx, 'touches', {
        marketKey: null,
        kind: { in: ['sent', 'bounced', 'unsubscribed'] },
        createdAt: { gte: sinceIso },
      })
      if (!legacyTouches.complete) return null
      const leadCache = new Map<string, string | null>()
      for (const t of legacyTouches.items as TouchRow[]) {
        const cacheKey = t.lead ?? (t.outboundLead ? `ol:${t.outboundLead}` : null)
        if (!cacheKey) continue
        let mKey = leadCache.get(cacheKey)
        if (mKey === undefined) {
          if (t.lead) {
            const lead = await ctx.db.collection('leads').get(t.lead)
            mKey = lead?.market ? recordIdOf(lead.market) : null
          } else if (t.outboundLead) {
            const ol = await ctx.db.collection('outboundLeads').get(t.outboundLead)
            mKey = ol?.market ? recordIdOf(ol.market) : null
          } else {
            mKey = null
          }
          leadCache.set(cacheKey, mKey)
        }
        if (mKey !== targetMarketId) continue
        if (t.kind === 'sent') sends += 1
        else if (t.kind === 'bounced') bounces += 1
        else if (t.kind === 'unsubscribed') unsubscribes += 1
      }
    }

    return {
      windowDays,
      policies: [...buckets.values()],
      sends,
      bounces,
      unsubscribes,
    }
  },
)

const openDeal = defineAction(
  app,
  {
    effect: 'write',
    title: 'Open deal',
    description: 'Opens a new sales deal on a company account in discovery stage and starts tracking stage timing.',
    input: {
      account: f.string({ required: true, label: 'Account ID', description: 'Pipeline account ID or account@1 ref (from upsertAccount, myQueue or reading accounts).' }),
      leadId: f.string({ label: 'Lead ID (optional)', description: 'Optional Pipeline lead ID (from ingestLead or reading leads) to mark as qualified.' }),
      title: f.string({ required: true, maxLength: 200, label: 'Deal title' }),
      amount: f.number({ min: 0, label: 'Amount' }),
      currency: f.string({ maxLength: 8, label: 'Currency' }),
      market: f.string({ maxLength: 300, label: 'Market', description: 'Optional Playbooks market ref (from appAccessChoices).' }),
      closeDate: f.date({ label: 'Expected close date' }),
      dealRoomNotes: f.text({ maxLength: 4_000, label: 'Deal Room notes' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rawAccountId = recordIdOf(input.account)
    const account = await ctx.db.collection('accounts').get(rawAccountId)
    if (!account) throw new OpenBaseError(404, 'not_found', 'Account not found.')
    const readers = await readWorkspaceReaders(ctx)
    const ownerId = ctx.user.app ? (account.owner ?? null) : ctx.user.id
    const leadRow = input.leadId ? await ctx.db.collection('leads').get(input.leadId) : null

    // When OpenCRM is installed, open the deal as deal@2 in OpenCRM and store the ref alongside the legacy key.
    let orgRef = account.organizationRef ?? null
    if (!orgRef) {
      const crmOrg = await upsertCrmOrganization(
        ctx,
        {
          name: account.name,
          domain: account.domain,
          website: account.website,
          industry: account.industry,
          sizeRange: account.employeeRange,
          country: account.country,
          owner: account.owner,
        },
        ctx.idempotencyKey ? buildIdempotencyKey(ctx.idempotencyKey, 'deal-org', account.id) : undefined,
      )
      if (crmOrg.status === 'ok') {
        orgRef = crmOrg.result.id
        await ctx.db.collection('accounts').update(account.id, { organizationRef: orgRef })
      }
    }
    const personRef = leadRow?.personRef ?? null
    let dealRef: string | null = null
    if (orgRef || personRef) {
      const money =
        input.amount !== undefined && input.amount !== null
          ? toCrmMinorAmount(input.amount, input.currency)
          : { ok: true as const, value: null }
      const crmDeal = await openCrmDeal(ctx, {
        title: input.title.trim(),
        organization: orgRef,
        person: personRef,
        amountMinor: money.ok ? (money.value?.amount ?? null) : null,
        currency: money.ok ? (money.value?.currency ?? null) : null,
        closeDate: input.closeDate ?? null,
        owner: ownerId,
        openIdempotencyKey: ctx.idempotencyKey ? buildIdempotencyKey(ctx.idempotencyKey, 'deal-open') : undefined,
      })
      if (crmDeal.status === 'ok') {
        dealRef = crmDeal.result.id
      }
    }

    const deal = await ctx.db.collection('deals').insert({
      title: input.title.trim(),
      account: account.id,
      market: input.market ?? account.market ?? null,
      owner: ownerId,
      amount: input.amount ?? 0,
      currency: (input.currency ?? 'EUR').trim().toUpperCase(),
      stageType: 'open',
      closeDate: input.closeDate ?? null,
      dealRoomNotes: input.dealRoomNotes?.trim() || null,
      signatureStatus: 'not_started',
      dealRef,
      organizationRef: orgRef,
      personRef,
      status: 'discovery',
      readers,
    })

    await appendStageTransition(ctx, {
      entityKind: 'deal',
      entityRef: deal.id,
      person: personRef,
      fromStage: 'created',
      toStage: 'discovery',
      note: deal.title,
    })

    if (account.status === 'prospect' || account.status === 'signaled') {
      await ctx.db.collection('accounts').transition(account.id, 'qualifyAccount')
    }
    if (leadRow) {
      if (leadRow.status === 'new' || leadRow.status === 'engaged') {
        await ctx.db.collection('leads').transition(leadRow.id, 'qualifyLead')
        await ctx.db.collection('leads').update(leadRow.id, { stageType: 'ongoing' })
        await appendStageTransition(ctx, {
          entityKind: 'lead',
          entityRef: leadRow.id,
          person: leadRow.personRef ?? null,
          fromStage: leadRow.status,
          toStage: 'qualified',
          note: `Deal opened: ${deal.title}`,
        })
        if (leadRow.personRef || orgRef || dealRef) {
          await recordCrmActivity(ctx, {
            kind: 'other',
            title: `Lead qualified on deal: ${deal.title}`,
            summary: `Deal opened in Pipeline (${deal.title}).`,
            direction: 'internal',
            person: leadRow.personRef ?? null,
            organization: orgRef,
            deal: dealRef,
            externalId: `pipeline:lead_stage:${leadRow.id}:qualified:${deal.id}`,
          })
        }
      }
    }
    return { id: deal.id, dealId: deal.id, ...(dealRef ? { dealRef } : {}) }
  },
)

const logDeal = defineAction(
  app,
  {
    effect: 'write',
    title: 'Log deal note and next steps',
    description:
      'Records an activity note and optional next steps on an existing deal (sets the earliest/first next step on the deal and stores any extra steps in the activity entry).',
    input: {
      deal: f.string({
        required: true,
        maxLength: 300,
        label: 'Deal ID',
        description: 'Pipeline deal ID or deal@1 ref (from openDeal or reading deals).',
      }),
      note: f.text({ maxLength: 4_000, label: 'Note' }),
      nextSteps: f.json<DealNextStep[]>({
        label: 'Next steps',
        description: 'Up to 10 next steps: [{ text (<=300), due? (YYYY-MM-DD) }].',
      }),
      source: f.json<DealLogSource>({
        label: 'Source',
        description: 'Optional provenance: { kind (<=40), ref? (<=300) }.',
      }),
    },
  },
  async (input, ctx) => {
    await requireRepPerson(ctx)
    const parsed = validateDealLogInput(input)
    const dealId = recordIdOf(parsed.deal)
    const deal = await ctx.db.collection('deals').get(dealId)
    if (!deal) throw new OpenBaseError(404, 'not_found', 'Deal not found.')

    const { primary, extra } = pickPrimaryNextStep(parsed.nextSteps)
    const activityNote = formatDealActivityNote(parsed.note, primary, extra)

    if (primary) {
      await ctx.db.collection('deals').update(deal.id, {
        nextStep: primary.text,
        nextStepDue: primary.due ?? null,
      })
    }

    await ctx.db.collection('dealActivities').insert({
      deal: deal.id,
      account: deal.account,
      actor: ctx.user.id,
      note: activityNote,
      nextStep: primary?.text ?? null,
      nextStepDue: primary?.due ?? null,
      sourceKind: parsed.source?.kind ?? null,
      sourceRef: parsed.source?.ref ?? null,
    })

    return { logged: true }
  },
)

const advanceDealStage = defineAction(
  app,
  {
    effect: 'write',
    title: 'Advance deal stage',
    description: 'Moves an open sales deal to proposal, negotiation, won or lost and records how long it spent in the previous stage.',
    input: {
      dealId: f.string({ required: true, label: 'Deal ID', description: 'Pipeline deal ID (from openDeal or reading deals).' }),
      targetStage: f.enum(DEAL_STATUSES, { required: true, label: 'New stage' }),
      lostReason: f.string({ maxLength: 300, label: 'Lost reason (optional)' }),
      signatureStatus: f.enum(SIGNATURE_STATUSES, { label: 'Signature status' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const deal = await ctx.db.collection('deals').get(input.dealId)
    if (!deal) throw new OpenBaseError(404, 'not_found', 'Deal not found.')
    const prevStage = deal.status
    const transitionMap: Partial<Record<(typeof DEAL_STATUSES)[number], string>> = {
      proposal: 'sendProposal',
      negotiation: 'enterNegotiation',
      won: 'markWon',
      lost: 'markLost',
    }
    const transition = transitionMap[input.targetStage]
    if (!transition) throw new OpenBaseError(400, 'invalid_stage', 'Choose proposal, negotiation, won or lost.')

    const stageType: (typeof STAGE_TYPES)[number] =
      input.targetStage === 'won' ? 'won' : input.targetStage === 'lost' ? 'lost' : 'ongoing'

    await ctx.db.collection('deals').update(deal.id, {
      stageType,
      lostReason: input.lostReason?.trim() ?? deal.lostReason ?? null,
      signatureStatus: input.targetStage === 'won' ? 'signed' : (input.signatureStatus ?? deal.signatureStatus ?? null),
    })
    const updated = await ctx.db.collection('deals').transition(deal.id, transition)

    await appendStageTransition(ctx, {
      entityKind: 'deal',
      entityRef: deal.id,
      person: deal.personRef ?? null,
      fromStage: prevStage,
      toStage: input.targetStage,
      note: input.lostReason?.trim(),
    })

    if (deal.dealRef) {
      const pipeInfo = await fetchDefaultCrmPipeline(ctx).catch(() => ({ status: 'none' as const }))
      if (pipeInfo.status === 'ok') {
        const mapped = mapPipelineStageToCrmStage(input.targetStage, pipeInfo.stages)
        if (mapped) {
          await callCrm(
            ctx,
            'deal@2',
            'move',
            {
              deal: deal.dealRef,
              pipeline: pipeInfo.pipeline.key,
              stage: mapped.key,
              ...(mapped.kind === 'lost' ? { lostReason: input.lostReason?.trim() || 'Marked lost in Pipeline' } : {}),
            },
            { idempotencyKey: buildIdempotencyKey('deal-move', deal.id, prevStage, input.targetStage) },
          ).catch(() => null)
        }
      }
    }

    if (deal.dealRef || deal.organizationRef || deal.personRef) {
      await recordCrmActivity(ctx, {
        kind: 'other',
        title: `Deal stage: ${prevStage} → ${input.targetStage}`,
        summary: input.lostReason?.trim() || deal.title,
        direction: 'internal',
        deal: deal.dealRef ?? null,
        organization: deal.organizationRef ?? null,
        person: deal.personRef ?? null,
        externalId: `pipeline:deal_stage:${deal.id}:${prevStage}:${input.targetStage}`,
      })
    }

    if (input.targetStage === 'won') {
      const account = await ctx.db.collection('accounts').get(deal.account)
      if (account && account.status !== 'customer' && account.status !== 'disqualified') {
        await ctx.db.collection('accounts').transition(account.id, 'promoteCustomer')
      }
    }
    return updated
  },
)

const createDealRoomLink = defineAction(
  app,
  {
    effect: 'write',
    title: 'Create Deal Room link',
    description:
      'Sets up or updates a shared buyer Deal Room page for an open sales deal (keyed by deal@2 ref or legacy Pipeline deal ID) and returns a revocable share link.',
    input: {
      deal: f.string({ required: true, label: 'Deal ID or deal@2 ref', description: 'OpenCRM deal@2 ref or legacy Pipeline deal ID (from openDeal or reading deals).' }),
      headline: f.string({ maxLength: 200, label: 'Headline' }),
      brief: f.text({ maxLength: 8_000, label: 'Evaluation plan' }),
      commercialSummary: f.text({ maxLength: 4_000, label: 'Commercial summary' }),
      securitySummary: f.text({ maxLength: 4_000, label: 'Security summary' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rawDealInput = input.deal.trim()
    const isDealV2Ref = rawDealInput.startsWith('deal@2:')
    let legacyDeal: RecordOf<AppCollections['deals']> | null = null
    let dealRef: string | null = null
    let dealTitle = 'Deal'
    let orgRef: string | null = null

    if (isDealV2Ref) {
      dealRef = rawDealInput
      const crmDeal = (await ctx.formats.get(rawDealInput).catch(() => null)) as Record<string, unknown> | null
      const linked = await ctx.db.collection('deals').list({ where: { dealRef: rawDealInput }, limit: 1 })
      legacyDeal = linked[0] ?? null
      if (!crmDeal && !legacyDeal) {
        throw new OpenBaseError(404, 'not_found', 'Deal not found.')
      }
      dealTitle = (typeof crmDeal?.title === 'string' && crmDeal.title.trim()) || legacyDeal?.title || 'Deal'
      orgRef =
        (typeof crmDeal?.organization === 'string' ? crmDeal.organization : null) ??
        legacyDeal?.organizationRef ??
        null
    } else {
      legacyDeal = await ctx.db.collection('deals').get(recordIdOf(rawDealInput))
      if (!legacyDeal) throw new OpenBaseError(404, 'not_found', 'Deal not found.')
      dealRef = legacyDeal.dealRef ?? null
      dealTitle = legacyDeal.title
      orgRef = legacyDeal.organizationRef ?? null
    }

    const headline = input.headline?.trim() || `${dealTitle} — Deal Room`
    const brief =
      input.brief?.trim() ||
      legacyDeal?.dealRoomNotes?.trim() ||
      '1. Architecture & security alignment\n2. Mutual evaluation checklist\n3. Commercial rollout plan'

    const existing = dealRef
      ? await ctx.db.collection('dealRooms').list({ where: { dealRef }, limit: 1 })
      : legacyDeal
        ? await ctx.db.collection('dealRooms').list({ where: { deal: legacyDeal.id }, limit: 1 })
        : []
    const existingByLegacy =
      !existing[0] && legacyDeal
        ? await ctx.db.collection('dealRooms').list({ where: { deal: legacyDeal.id }, limit: 1 })
        : existing
    const foundRoom = existingByLegacy[0] ?? null

    const room = foundRoom
      ? await ctx.db.collection('dealRooms').update(foundRoom.id, {
          deal: legacyDeal?.id ?? foundRoom.deal ?? null,
          dealRef: dealRef ?? foundRoom.dealRef ?? null,
          headline,
          brief,
          commercialSummary: input.commercialSummary?.trim() ?? foundRoom.commercialSummary ?? null,
          securitySummary: input.securitySummary?.trim() ?? foundRoom.securitySummary ?? null,
        })
      : await ctx.db.collection('dealRooms').insert({
          deal: legacyDeal?.id ?? null,
          dealRef,
          headline,
          brief,
          commercialSummary: input.commercialSummary?.trim() || null,
          securitySummary: input.securitySummary?.trim() || null,
        })

    if (legacyDeal) {
      await ctx.db.collection('deals').update(legacyDeal.id, { dealRoomNotes: brief.slice(0, 4_000) })
    }
    if (dealRef || orgRef) {
      await recordCrmActivity(ctx, {
        kind: 'other',
        title: headline,
        summary: brief.slice(0, 400),
        direction: 'outbound',
        deal: dealRef,
        organization: orgRef,
        externalId: `pipeline:deal_room:${room.id}`,
      })
    }
    const createdLink = await ctx.links.create({ collection: 'dealRooms', id: room.id })
    return { roomId: room.id, url: createdLink.url, shareUrl: createdLink.url, link: createdLink.link }
  },
)

const inviteBuyerToRoom = defineAction(
  app,
  {
    effect: 'write',
    title: 'Invite Deal Room stakeholder',
    description: 'Adds an external buyer stakeholder to an existing Deal Room so they can review the evaluation plan and respond.',
    input: {
      roomId: f.string({ required: true, label: 'Deal Room ID', description: 'Deal Room ID returned by createDealRoomLink (or from reading dealRooms).' }),
      buyerName: f.string({ required: true, maxLength: 160, label: 'Buyer name' }),
      buyerEmail: f.string({ required: true, maxLength: 254, label: 'Buyer email' }),
      buyerRole: f.enum(ROOM_BUYER_ROLES, { required: true, label: 'Buyer role' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const room = await ctx.db.collection('dealRooms').get(input.roomId)
    if (!room) throw new OpenBaseError(404, 'not_found', 'Deal Room not found.')
    const buyerEmail = normalizeEmail(input.buyerEmail)
    const existing = await ctx.db.collection('roomBuyers').list({ where: { room: room.id, buyerEmail }, limit: 1 })
    if (existing[0]) {
      return await ctx.db.collection('roomBuyers').update(existing[0].id, {
        buyerName: input.buyerName.trim(),
        buyerRole: input.buyerRole,
      })
    }
    return await ctx.db.collection('roomBuyers').insert({
      room: room.id,
      buyerName: input.buyerName.trim(),
      buyerEmail,
      buyerRole: input.buyerRole,
      status: 'invited',
    })
  },
)

const issueBuyerRoomToken = defineAction(
  app,
  {
    effect: 'write',
    server: true,
    description: 'Issues a 30-day buyer portal sign-in token for a Deal Room stakeholder (server API only).',
    input: {
      buyerId: f.string({ required: true, label: 'Stakeholder ID', description: 'Buyer stakeholder ID returned by inviteBuyerToRoom (or from reading roomBuyers).' }),
    },
  },
  async (input, ctx) => {
    const buyer = await ctx.db.collection('roomBuyers').get(input.buyerId)
    if (!buyer) throw new OpenBaseError(404, 'not_found', 'Deal Room stakeholder not found.')
    const issued = await ctx.customers.token(buyer.id, { days: 30 })
    return { buyerId: buyer.id, token: issued.token, expiresAt: issued.expiresAt }
  },
)

const buyerOpenRoom = defineAction(
  app,
  {
    effect: 'write',
    customer: true,
    description: 'Opens an external buyer’s assigned Deal Room and records their visit on the account (buyer portal only).',
    input: {},
  },
  async (_input, ctx) => {
    const customerId = ctx.user.customer?.id
    if (!customerId) throw new OpenBaseError(403, 'forbidden', 'Customer session token required.')
    const buyer = await ctx.db.collection('roomBuyers').get(customerId)
    if (!buyer) throw new OpenBaseError(404, 'not_found', 'Stakeholder record not found.')
    const room = await ctx.db.collection('dealRooms').get(buyer.room)
    if (!room) throw new OpenBaseError(404, 'not_found', 'Deal Room not found.')
    const deal = room.deal ? await ctx.db.collection('deals').get(room.deal) : null

    if (buyer.status === 'invited') {
      await ctx.db.collection('roomBuyers').update(buyer.id, { status: 'viewed' })
    }
    if (deal) {
      await ctx.db.collection('signals').insert({
        account: deal.account,
        organizationRef: deal.organizationRef ?? null,
        kind: 'deal_room_viewed',
        source: 'deal_room',
        weight: 10,
        summary: `${buyer.buyerName} (${buyer.buyerRole}) opened Deal Room "${room.headline}".`,
      })
      await recomputeAccountIntent(ctx, deal.account)
    }

    return {
      buyer: {
        id: buyer.id,
        buyerName: buyer.buyerName,
        buyerRole: buyer.buyerRole,
        status: buyer.status === 'invited' ? 'viewed' : buyer.status,
      },
      room: {
        id: room.id,
        headline: room.headline,
        brief: room.brief,
        commercialSummary: room.commercialSummary ?? '',
        securitySummary: room.securitySummary ?? '',
      },
      deal: deal
        ? {
            id: deal.id,
            title: deal.title,
            amount: deal.amount ?? 0,
            currency: deal.currency ?? 'EUR',
            signatureStatus: deal.signatureStatus ?? 'not_started',
          }
        : null,
    }
  },
)

const buyerRespondRoom = defineAction(
  app,
  {
    effect: 'write',
    customer: true,
    description: 'Saves an external buyer’s comment or scope approval on their Deal Room and logs it on the account (buyer portal only).',
    input: {
      comment: f.text({ required: true, maxLength: 2_000, label: 'Comment' }),
      approveScope: f.boolean({ required: true, label: 'Approve scope and request contract' }),
    },
  },
  async (input, ctx) => {
    const customerId = ctx.user.customer?.id
    if (!customerId) throw new OpenBaseError(403, 'forbidden', 'Customer session token required.')
    const buyer = await ctx.db.collection('roomBuyers').get(customerId)
    if (!buyer) throw new OpenBaseError(404, 'not_found', 'Stakeholder record not found.')
    const room = await ctx.db.collection('dealRooms').get(buyer.room)
    if (!room) throw new OpenBaseError(404, 'not_found', 'Deal Room not found.')
    const deal = room.deal ? await ctx.db.collection('deals').get(room.deal) : null

    const status = input.approveScope ? 'approved_scope' : 'viewed'
    await ctx.db.collection('roomBuyers').update(buyer.id, {
      lastResponse: input.comment.trim(),
      status,
    })

    if (deal) {
      if (input.approveScope && deal.signatureStatus !== 'signed') {
        await ctx.db.collection('deals').update(deal.id, { signatureStatus: 'buyer_requested' })
      }
      await ctx.db.collection('signals').insert({
        account: deal.account,
        organizationRef: deal.organizationRef ?? null,
        kind: input.approveScope ? 'deal_room_scope_approved' : 'deal_room_comment',
        source: 'deal_room',
        weight: input.approveScope ? 30 : 15,
        summary: `${buyer.buyerName} (${buyer.buyerRole}): ${input.comment.trim().slice(0, 300)}`,
      })
      await recomputeAccountIntent(ctx, deal.account)
    }

    return {
      buyerId: buyer.id,
      status,
      signatureStatus: input.approveScope ? 'buyer_requested' : (deal?.signatureStatus ?? 'not_started'),
    }
  },
)

const scheduleDealCall = defineAction(
  app,
  {
    effect: 'write',
    title: 'Schedule deal call',
    description:
      'Schedules a recorded and transcribed video call for a sales deal (keyed by OpenCRM deal@2 ref or legacy Pipeline deal ID) and returns a guest invite link.',
    input: {
      dealId: f.string({ required: true, label: 'Deal ID or deal@2 ref', description: 'OpenCRM deal@2 ref or legacy Pipeline deal ID (from openDeal or reading deals).' }),
      callTitle: f.string({ required: true, maxLength: 200, label: 'Call title' }),
      scheduledAt: f.datetime({ label: 'Scheduled time (optional)' }),
      personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref (optional)' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rawDealInput = input.dealId.trim()
    const isDealV2Ref = rawDealInput.startsWith('deal@2:')
    let legacyDeal: RecordOf<AppCollections['deals']> | null = null
    let dealRef: string | null = null
    let orgRef: string | null = null
    let personRef: string | null = input.personRef?.trim() || null

    if (isDealV2Ref) {
      dealRef = rawDealInput
      const crmDeal = (await ctx.formats.get(rawDealInput).catch(() => null)) as Record<string, unknown> | null
      const linked = await ctx.db.collection('deals').list({ where: { dealRef: rawDealInput }, limit: 1 })
      legacyDeal = linked[0] ?? null
      if (!crmDeal && !legacyDeal) {
        throw new OpenBaseError(404, 'not_found', 'Deal not found.')
      }
      orgRef =
        (typeof crmDeal?.organization === 'string' ? crmDeal.organization : null) ??
        legacyDeal?.organizationRef ??
        null
      personRef =
        personRef ??
        (typeof crmDeal?.person === 'string' ? crmDeal.person : null) ??
        legacyDeal?.personRef ??
        null
    } else {
      legacyDeal = await ctx.db.collection('deals').get(recordIdOf(rawDealInput))
      if (!legacyDeal) throw new OpenBaseError(404, 'not_found', 'Deal not found.')
      dealRef = legacyDeal.dealRef ?? null
      const acct = await ctx.db.collection('accounts').get(legacyDeal.account)
      orgRef = legacyDeal.organizationRef ?? acct?.organizationRef ?? null
      personRef = personRef ?? legacyDeal.personRef ?? null
    }

    const scheduledAt = input.scheduledAt ?? new Date(Date.now() + 3_600_000).toISOString()
    const call = await ctx.db.collection('calls').insert({
      deal: legacyDeal?.id ?? null,
      account: legacyDeal?.account ?? null,
      dealRef,
      organizationRef: orgRef,
      personRef,
      callTitle: input.callTitle.trim(),
      host: ctx.user.app ? (legacyDeal?.owner ?? null) : ctx.user.id,
      scheduledAt,
      status: 'scheduled',
    })

    const moderators = call.host ? [call.host] : []
    await ctx.meetings
      .configure({
        collection: 'calls',
        record: call.id,
        moderators,
        guests: true,
        lobby: false,
        recording: true,
        transcripts: true,
      })
      .catch(() =>
        ctx.meetings.configure({
          collection: 'calls',
          record: call.id,
          moderators,
          guests: true,
          lobby: false,
          recording: true,
        }),
      )
      .catch(() => null)

    const invite = await ctx.meetings
      .invite({
        collection: 'calls',
        record: call.id,
        label: input.callTitle.trim(),
      })
      .catch(() => null)

    if (invite?.url) {
      await ctx.db.collection('calls').update(call.id, { guestUrl: invite.url })
    }

    if (dealRef || orgRef || personRef) {
      await recordCrmActivity(ctx, {
        kind: 'call',
        title: call.callTitle,
        summary: 'Scheduled deal call in Pipeline.',
        direction: 'outbound',
        occurredAt: scheduledAt,
        deal: dealRef,
        organization: orgRef,
        person: personRef,
        externalId: `pipeline:call:${call.id}`,
      })
    }

    return { id: call.id, callId: call.id, guestUrl: invite?.url ?? null }
  },
)

async function runCallTranscriptIntelligence(
  ctx: ActionContext<AppCollections>,
  callId: string,
  transcriptText: string,
): Promise<{
  id: string
  meddicSummary: string
  extractedObjections: string
  competitorsMentioned: string
  nextSteps: string
}> {
  const call = await ctx.db.collection('calls').get(callId)
  if (!call) throw new OpenBaseError(404, 'not_found', 'Call not found.')
  const deal = call.deal ? await ctx.db.collection('deals').get(call.deal) : null
  const account = call.account ? await ctx.db.collection('accounts').get(call.account) : null

  const aiRes = await ctx.ai.text({
    model: MODEL,
    system: [
      'You are an executive revenue call analyst.',
      'Return JSON with keys meddicSummary, extractedObjections, competitorsMentioned, nextSteps, and contributeObjectionNote (boolean).',
      'Set contributeObjectionNote to true when a reusable product or commercial objection surfaced.',
    ].join('\n'),
    prompt: [
      `Account: ${account?.name ?? 'Unknown'} (${account?.domain ?? ''})`,
      `Deal: ${deal?.title ?? call.callTitle} (${deal?.status ?? 'discovery'})`,
      `Transcript:\n${transcriptText.slice(0, 14_000)}`,
    ].join('\n\n'),
    output: 'json',
    temperature: 0.2,
    maxTokens: 700,
  })

  const rawParsed = safeJsonParse<{
    meddicSummary?: string
    extractedObjections?: string
    competitorsMentioned?: string
    nextSteps?: string
    contributeObjectionNote?: boolean
  }>(aiRes.text)
  const parsed = {
    meddicSummary: rawParsed?.meddicSummary?.trim() || aiRes.text.slice(0, 600),
    extractedObjections: rawParsed?.extractedObjections?.trim() || '',
    competitorsMentioned: rawParsed?.competitorsMentioned?.trim() || '',
    nextSteps: rawParsed?.nextSteps?.trim() || 'Follow up with buying committee.',
    contributeObjectionNote: Boolean(rawParsed?.contributeObjectionNote),
  }

  await ctx.db.collection('calls').update(call.id, {
    meddicSummary: parsed.meddicSummary,
    extractedObjections: parsed.extractedObjections,
    competitorsMentioned: parsed.competitorsMentioned,
    nextSteps: parsed.nextSteps,
  })
  if (call.status === 'scheduled') {
    await ctx.db.collection('calls').transition(call.id, 'analyzeComplete')
  }

  if (call.account) {
    await ctx.db.collection('signals').insert({
      account: call.account,
      organizationRef: call.organizationRef ?? null,
      kind: 'call_analyzed',
      source: 'meetings',
      weight: 20,
      summary: `Call "${call.callTitle}" analyzed — next steps: ${parsed.nextSteps.slice(0, 220)}`,
    })
    await recomputeAccountIntent(ctx, call.account)
  }

  if (call.dealRef || call.organizationRef || call.personRef) {
    await recordCrmActivity(ctx, {
      kind: 'call',
      title: `Call analyzed: ${call.callTitle}`,
      summary: parsed.meddicSummary,
      direction: 'internal',
      deal: call.dealRef ?? null,
      organization: call.organizationRef ?? null,
      person: call.personRef ?? null,
      externalId: `pipeline:call_analyzed:${call.id}`,
    })
  }

  if (parsed.contributeObjectionNote && parsed.extractedObjections) {
    await callContract(ctx.formats, 'knowledge@1', 'contribute', {
      source: { kind: 'meeting', ref: call.dealRef ?? (call.deal ? `deal@1:${call.deal}` : `call:${call.id}`) },
      title: `Sales Call Objections — ${deal?.title ?? call.callTitle}`,
      content: `Objections surfaced:\n${parsed.extractedObjections}\n\nCompetitors mentioned: ${parsed.competitorsMentioned}\n\nRecommended follow-up:\n${parsed.nextSteps}`,
    })
  }

  return {
    id: call.id,
    meddicSummary: parsed.meddicSummary,
    extractedObjections: parsed.extractedObjections,
    competitorsMentioned: parsed.competitorsMentioned,
    nextSteps: parsed.nextSteps,
  }
}

const analyzeCallTranscript = defineAction(
  app,
  {
    effect: 'write',
    title: 'Analyze deal call transcript',
    description: 'Extracts deal qualification notes, buyer objections, competitor mentions and follow-up steps from a call transcript and saves reusable objections to Brain.',
    input: {
      callId: f.string({ required: true, label: 'Call ID', description: 'Call ID returned by scheduleDealCall (or from reading calls).' }),
      transcriptText: f.text({ maxLength: 30_000, label: 'Transcript text (optional if recording transcribed)' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const call = await ctx.db.collection('calls').get(input.callId)
    if (!call) throw new OpenBaseError(404, 'not_found', 'Call not found.')

    let text = input.transcriptText?.trim() ?? ''
    if (!text && call.transcript) {
      const fileRes = await ctx.files.readText(call.transcript.id).catch(() => null)
      text = fileRes?.text?.trim() ?? ''
    }
    if (!text) {
      throw new OpenBaseError(400, 'transcript_required', 'Provide transcriptText or wait for call transcription to finish.')
    }
    return await runCallTranscriptIntelligence(ctx, call.id, text)
  },
)

const draftAccountBrief = defineAction(
  app,
  {
    effect: 'write',
    title: 'Synthesize account brief',
    description: 'Writes an up-to-date summary and recommended next step for a company account from its buying signals, facts, contacts and Company Brain notes.',
    input: {
      accountId: f.string({ required: true, label: 'Account ID', description: 'Pipeline account ID (from upsertAccount, myQueue or reading accounts).' }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const account = await ctx.db.collection('accounts').get(input.accountId)
    if (!account) throw new OpenBaseError(404, 'not_found', 'Account not found.')

    const [acctSignals, acctFacts, acctLeads, brainHits] = await Promise.all([
      ctx.db.collection('signals').list({ where: { account: account.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 15 }),
      ctx.db.collection('facts').list({ where: { account: account.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 15 }),
      ctx.db.collection('leads').list({ where: { account: account.id }, limit: 20 }),
      callContract<{ hits?: Array<{ title: string; excerpt?: string }> }>(ctx.formats, 'knowledge@1', 'search', {
        query: `${account.name} ${account.industry ?? ''}`.trim(),
        limit: 4,
      }),
    ])

    const aiRes = await ctx.ai.text({
      model: MODEL,
      system: [
        'You are a B2B revenue strategist.',
        'Return JSON with keys summary and recommendedNextStep based strictly on the provided account attributes, recorded signals, verified facts, known contacts, and internal knowledge excerpts.',
        'Never invent metrics or events that are not present in the provided records.',
      ].join('\n'),
      prompt: JSON.stringify({
        account: {
          name: account.name,
          domain: account.domain,
          industry: account.industry,
          tier: account.tier,
          intentScore: account.intentScore,
        },
        signals: acctSignals.map((s) => ({ kind: s.kind, weight: s.weight, summary: s.summary })),
        facts: acctFacts.map((fc) => ({ key: fc.factKey, value: fc.factValue, confidence: fc.confidence })),
        contacts: acctLeads.map((l) => ({ name: l.name, jobTitle: l.jobTitle, role: l.role, status: l.status, score: l.score })),
        knowledge: brainHits?.hits ?? [],
      }),
      output: 'json',
      temperature: 0.2,
      maxTokens: 500,
    })

    const brief = safeJsonParse<{ summary?: string; recommendedNextStep?: string }>(aiRes.text)
    const combined = `${brief?.summary?.trim() || aiRes.text.slice(0, 800)}\n\nNext step: ${brief?.recommendedNextStep?.trim() || 'Review signals and schedule executive outreach.'}`
    await ctx.db.collection('accounts').update(account.id, { summary: combined.slice(0, 2_000) })
    return { accountId: account.id, summary: combined }
  },
)

const myQueue = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Shows pending email, call and LinkedIn drafts waiting for approval (with proposal IDs for decideProposal), active signaled accounts, overdue follow-ups and open deal totals. Use setupStatus instead to check whether Pipeline permissions and policies are set up.',
    input: {},
  },
  async (_input, ctx) => {
    const [pendingProposals, accountList, leadList, dealList, supList, stageRows, appList] = await Promise.all([
      ctx.db
        .collection('proposals')
        .list({ where: { status: 'pending' }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 }),
      ctx.db.collection('accounts').list({ limit: 500 }),
      ctx.db.collection('leads').list({ limit: 500 }),
      ctx.db.collection('deals').list({ limit: 500 }),
      ctx.db.collection('suppressions').list({ limit: 500 }),
      ctx.db.collection('stageHistory').list({ limit: 500 }),
      ctx.apps.list(),
    ])

    const hotAccounts = accountList.filter((a) => a.status === 'signaled' || a.status === 'qualified' || (a.intentScore ?? 0) >= 15)
    const openDeals = dealList.filter((d) => d.status !== 'won' && d.status !== 'lost')
    const openPipelineAmount = openDeals.reduce((sum, d) => sum + (d.amount ?? 0), 0)
    const wonAmount = dealList.filter((d) => d.status === 'won').reduce((sum, d) => sum + (d.amount ?? 0), 0)
    const nowMs = Date.now()
    const overdueSlaLeads = leadList.filter(
      (l) => (l.status === 'new' || l.status === 'engaged') && l.responseDue && Date.parse(l.responseDue) < nowMs,
    ).length
    const avgStageDwellMinutes =
      stageRows.length > 0 ? Math.round(stageRows.reduce((s, r) => s + (r.dwellMinutes ?? 0), 0) / stageRows.length) : 0
    const byStage = (['discovery', 'proposal', 'negotiation', 'won', 'lost'] as const).map((st) => ({
      stage: st,
      count: dealList.filter((d) => d.status === st).length,
      value: dealList.filter((d) => d.status === st).reduce((s, d) => s + (d.amount ?? 0), 0),
    }))

    return {
      pendingProposals,
      hotAccounts,
      totalAccounts: accountList.length,
      totalLeads: leadList.length,
      qualifiedLeads: leadList.filter((l) => l.status === 'qualified').length,
      suppressedLeads: leadList.filter((l) => l.suppressionState === 'suppressed').length,
      suppressionsCount: supList.length,
      overdueSlaLeads,
      openDealsCount: openDeals.length,
      openPipelineAmount,
      openPipelineValue: openPipelineAmount,
      wonAmount,
      wonRevenueValue: wonAmount,
      avgStageDwellMinutes,
      byStage,
      installedApps: appList.map((a) => ({ id: a.id, name: a.name, asks: a.asks })),
      _widget: widget('queue', {}),
    }
  },
)

const vetoWindowExpired = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description:
      'Re-checks deadline freshness, market contact basis, channel, suppression, current trust policy and daily cap when a proposal veto window expires; auto-approves only when the proposal is still pending with a matching expired deadline.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'timer') return
    const payload = (event.data ?? {}) as { proposalId?: string; vetoDeadline?: string }
    const proposalId = payload.proposalId ?? event.key
    const proposal = await ctx.db.collection('proposals').get(proposalId)
    if (!proposal || proposal.status !== 'pending') return

    const eventAtMs = Date.parse(event.at)
    const nowMs = Date.now()
    // In live, timers approve only once wall-clock time reaches vetoDeadline.
    // Outside live, admin.triggers.fire advances the timer to its scheduled event.at.
    const effectiveNowMs =
      ctx.env === 'live' ? nowMs : Math.max(nowMs, Number.isFinite(eventAtMs) ? eventAtMs : 0)

    if (
      !shouldApproveOnVetoTimer({
        status: proposal.status,
        storedDeadline: proposal.vetoDeadline,
        // Timers scheduled before deadlines were passed in their data fire at the deadline itself.
        timerDeadline: payload.vetoDeadline ?? event.at,
        nowMs: effectiveNowMs,
      })
    ) {
      return
    }

    const loaded = await loadProposalSubject(ctx, proposal)
    if (!loaded) return

    const gate = await evaluateProposalGate(ctx, { lead: loaded.subject, channel: proposal.channel, kind: proposal.kind })
    if (!gate.allowed) {
      if (loaded.leadId) await ctx.db.collection('leads').update(loaded.leadId, { lastBlockReason: gate.reason })
      if (loaded.outboundLeadId) await ctx.db.collection('outboundLeads').update(loaded.outboundLeadId, { lastBlockReason: gate.reason })
      await ctx.db.collection('proposals').update(
        proposal.id,
        { status: 'blocked', vetoDeadline: null, blockReason: gate.reason },
        { expectedVersion: proposal.version },
      )
      return
    }

    const { effectivePolicy } = gate
    if (effectivePolicy.trustLevel === 'manual') {
      await ctx.db.collection('proposals').update(
        proposal.id,
        {
          vetoDeadline: null,
          vetoMinutes: null,
          blockReason: effectivePolicy.inRehab
            ? effectivePolicy.rehabReason ?? 'Held for manual review: channel entered rehab.'
            : 'Held for manual review: policy changed to manual during veto window.',
        },
        { expectedVersion: proposal.version },
      )
      return
    }

    const [approvedToday, sendsToday] = await Promise.all([
      countApprovedToday(ctx, {
        marketKey: effectivePolicy.marketKey,
        scope: effectivePolicy.scope,
        channel: proposal.channel,
        kind: proposal.kind,
      }),
      countSendsToday(ctx, {
        marketKey: effectivePolicy.marketKey,
        channel: proposal.channel,
      }),
    ])
    if (approvedToday >= effectivePolicy.dailyCap || sendsToday >= effectivePolicy.dailyCap) {
      await ctx.db.collection('proposals').update(
        proposal.id,
        {
          vetoDeadline: null,
          blockReason: `daily_cap: held for manual review because daily cap (${effectivePolicy.dailyCap}) was reached before veto expiry.`,
        },
        { expectedVersion: proposal.version },
      )
      return
    }

    await ctx.db.collection('proposals').update(
      proposal.id,
      { status: 'approved', edited: false, decidedAt: new Date().toISOString(), decisionBy: 'veto' },
      { expectedVersion: proposal.version },
    )
  },
)

const onTouchCreatedRehab = defineTrigger(
  app,
  {
    on: { collection: 'touches', event: 'created' },
    as: 'app',
    description:
      'Evaluates per-market channel rehab on bounce or unsubscribe touches and checks recovery on sent touches while a channel is in rehab.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'record') return
    const touch = await ctx.db.collection('touches').get(event.recordId)
    if (!touch) return
    if (touch.kind !== 'bounced' && touch.kind !== 'unsubscribed' && touch.kind !== 'sent') return

    let marketKey = touch.marketKey ?? null
    let marketRef: string | null = null
    if (!marketKey && touch.lead) {
      const lead = await ctx.db.collection('leads').get(touch.lead)
      if (lead?.market) {
        marketRef = lead.market
        marketKey = recordIdOf(lead.market)
      }
    } else if (!marketKey && touch.outboundLead) {
      const ol = await ctx.db.collection('outboundLeads').get(touch.outboundLead)
      if (ol?.market) {
        marketRef = ol.market
        marketKey = recordIdOf(ol.market)
      }
    }
    if (!marketKey) return

    if (touch.kind === 'sent') {
      const [activeRehab] = await ctx.db
        .collection('rehabStates')
        .list({ where: { marketKey, channel: touch.channel, inRehab: true }, limit: 1 })
      if (!activeRehab) return
    }

    await evaluateChannelRehab(ctx, {
      marketKey,
      marketRef,
      channel: touch.channel,
      triggerOccurredAt: touch.occurredAt ?? touch.createdAt,
    })
  },
)

const rehabDailySweep = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '06:00' },
    as: 'app',
    description:
      'Daily sweep migrating legacy policy rehab fields, reconciling stale domain claims on closed/suppressed leads, evaluating 7-day bounce (>=3%) and unsubscribe (>=2%) rates over >=20 sends per market and channel, and recovering channels after >=30 clean sends.',
  },
  async (_event: TriggerEvent, ctx) => {
    await migrateLegacyRehabPolicies(ctx)
    await reconcileStaleDomainClaims(ctx)

    const sevenDaysAgoIso = new Date(Date.now() - REHAB_WINDOW_DAYS * DAY_MS).toISOString()
    const pairs = new Map<string, { marketKey: string; marketRef: string | null; channel: Channel }>()

    const recentPairs = await ctx.db.collection('touches').balance({
      sum: ['points'],
      groupBy: ['marketKey', 'channel'],
      where: {
        kind: { in: ['sent', 'bounced', 'unsubscribed'] },
        occurredAt: { gte: sevenDaysAgoIso },
      },
    })
    for (const row of recentPairs) {
      const mKey = typeof row.group.marketKey === 'string' ? row.group.marketKey : ''
      const ch = row.group.channel as Channel | undefined
      if (!mKey || !ch) continue
      pairs.set(`${mKey}\0${ch}`, { marketKey: mKey, marketRef: null, channel: ch })
    }

    const activeRehabs = await scanWindow(ctx, 'rehabStates', { inRehab: true })
    for (const r of activeRehabs.items) {
      pairs.set(`${r.marketKey}\0${r.channel}`, {
        marketKey: r.marketKey,
        marketRef: r.market ?? null,
        channel: r.channel,
      })
    }

    for (const target of pairs.values()) {
      await evaluateChannelRehab(ctx, target)
    }
  },
)

const onLeadTransitionClaimCleanup = defineTrigger(
  app,
  {
    on: { collection: 'leads', event: 'transition' },
    as: 'app',
    description: 'Releases activeDomainClaim when a lead transitions to closed or suppressed so future sourcing respects cooldown and 90-day rules.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'record') return
    if (event.transition !== 'closeLead' && event.transition !== 'suppressLead') return
    const lead = await ctx.db.collection('leads').get(event.recordId)
    if (!lead || lead.activeDomainClaim === null || lead.activeDomainClaim === undefined) return
    await ctx.db.collection('leads').update(lead.id, { activeDomainClaim: null })
  },
)

const callRecordedTrigger = defineTrigger(
  app,
  {
    on: { meeting: { collection: 'calls', event: 'recorded', into: 'recording' } },
    as: 'app',
    description: 'Attaches completed OpenBase meeting recordings directly onto the Deal Call record.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'meeting' || !event.recording?.file) return
    const call = await ctx.db.collection('calls').get(event.recordId)
    if (!call) return
    await ctx.db.collection('calls').update(call.id, { recording: event.recording.file })
  },
)

const callTranscribedTrigger = defineTrigger(
  app,
  {
    on: { meeting: { collection: 'calls', event: 'transcribed', into: 'transcript' } },
    as: 'app',
    description: 'Attaches plain-text call transcripts and runs automatic MEDDIC + objection analysis.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'meeting' || !event.transcript?.file) return
    const call = await ctx.db.collection('calls').get(event.recordId)
    if (!call) return
    await ctx.db.collection('calls').update(call.id, { transcript: event.transcript.file })
    const fileRes = await ctx.files.readText(event.transcript.file.id).catch(() => null)
    if (fileRes?.text?.trim()) {
      await runCallTranscriptIntelligence(ctx, call.id, fileRes.text)
    }
  },
)

async function drainAndPurgeDossierFacts(
  ctx: ActionContext<AppCollections>,
  where: Where,
): Promise<number> {
  let purged = 0
  // Drain every live row (no 500-row cap) before returning.
  for (;;) {
    const batch = await ctx.db.collection('dossierFacts').list({ where, limit: SCAN_PAGE_SIZE })
    if (batch.length === 0) break
    for (const row of batch) {
      await ctx.db.collection('dossierFacts').delete(row.id)
      await ctx.db.collection('dossierFacts').purge(row.id)
      purged += 1
    }
  }
  // Also purge any rows left soft-deleted by an interrupted earlier run.
  for (;;) {
    const deletedBatch = await ctx.db.collection('dossierFacts').list({ where, deleted: true, limit: SCAN_PAGE_SIZE })
    if (deletedBatch.length === 0) break
    for (const row of deletedBatch) {
      await ctx.db.collection('dossierFacts').purge(row.id)
      purged += 1
    }
  }
  return purged
}

async function eraseDossierForAccountFull(ctx: ActionContext<AppCollections>, accountId: string): Promise<number> {
  const accountSubjectKey = `account:${accountId}`
  let erased = 0
  erased += await drainAndPurgeDossierFacts(ctx, { subjectKey: accountSubjectKey })
  erased += await drainAndPurgeDossierFacts(ctx, { accountSubjectKey })

  // Also drain lead-level subject keys for every live or soft-deleted lead belonging to this account (covers legacy rows).
  const leadIds = new Set<string>()
  const liveLeads = await scanWindow(ctx, 'leads', { account: accountId })
  for (const l of liveLeads.items) leadIds.add(l.id)
  let offset = 0
  for (;;) {
    const deletedLeads = await ctx.db
      .collection('leads')
      .list({ where: { account: accountId }, deleted: true, limit: SCAN_PAGE_SIZE, offset })
    if (deletedLeads.length === 0) break
    for (const l of deletedLeads) leadIds.add(l.id)
    if (deletedLeads.length < SCAN_PAGE_SIZE) break
    offset += deletedLeads.length
  }
  for (const leadId of leadIds) {
    erased += await drainAndPurgeDossierFacts(ctx, { subjectKey: `lead:${leadId}` })
  }
  return erased
}

const eraseDossier = defineAction(
  app,
  {
    effect: 'write',
    title: 'Erase personal dossier facts',
    description:
      'Permanently deletes all personal research dossier facts for one lead, or for a company account together with all of its leads (admin only).',
    input: {
      lead: f.string({ maxLength: 300, label: 'Lead ID', description: 'Pipeline lead ID or lead@1 ref whose dossier facts should be erased (from reading leads).' }),
      account: f.string({ maxLength: 300, label: 'Account ID', description: 'Pipeline account ID or account@1 ref whose company and lead dossier facts should be erased (from reading accounts).' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx.user.role, ctx.access)
    if (!input.lead && !input.account) {
      throw new OpenBaseError(400, 'invalid', 'Provide a lead or account whose dossier facts should be erased.')
    }
    let erased = 0
    // Clearing dossierRequestedAt tells a research run already in flight that its request was withdrawn, so it
    // discards its results instead of writing the erased facts back.
    if (input.lead) {
      const leadId = recordIdOf(input.lead)
      erased += await drainAndPurgeDossierFacts(ctx, { subjectKey: `lead:${leadId}` })
      const lead = await ctx.db.collection('leads').get(leadId)
      if (lead) await ctx.db.collection('leads').update(lead.id, { dossierRequestedAt: null })
    }
    if (input.account) {
      const accountId = recordIdOf(input.account)
      erased += await eraseDossierForAccountFull(ctx, accountId)
      const account = await ctx.db.collection('accounts').get(accountId)
      if (account) {
        await ctx.db.collection('accounts').update(account.id, { dossierReadyAt: null })
      }
      const accountLeads = await scanWindow(ctx, 'leads', { account: accountId })
      for (const l of accountLeads.items) {
        if (l.dossierRequestedAt) await ctx.db.collection('leads').update(l.id, { dossierRequestedAt: null })
      }
    }
    return { erased }
  },
)

const eraseLeadDossier = defineTrigger(
  app,
  {
    on: { collection: 'leads', event: 'deleted' },
    as: 'app',
    description: 'Erases and purges all personal dossier facts belonging to a deleted lead.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'record') return
    await drainAndPurgeDossierFacts(ctx, { subjectKey: `lead:${event.recordId}` })
  },
)

const purgeLeadDossier = defineTrigger(
  app,
  {
    on: { collection: 'leads', event: 'purged' },
    as: 'app',
    description: 'Erases and purges any remaining personal dossier facts when a lead is purged.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'record') return
    await drainAndPurgeDossierFacts(ctx, { subjectKey: `lead:${event.recordId}` })
  },
)

const eraseAccountDossier = defineTrigger(
  app,
  {
    on: { collection: 'accounts', event: 'deleted' },
    as: 'app',
    description: 'Erases and purges all personal dossier facts belonging to a deleted account and its leads.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'record') return
    await eraseDossierForAccountFull(ctx, event.recordId)
  },
)

const purgeAccountDossier = defineTrigger(
  app,
  {
    on: { collection: 'accounts', event: 'purged' },
    as: 'app',
    description: 'Erases and purges any remaining personal dossier facts belonging to a purged account and its leads.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'record') return
    await eraseDossierForAccountFull(ctx, event.recordId)
  },
)

const crmStatus = defineAction(
  app,
  {
    effect: 'read',
    title: 'Show OpenCRM connection and move status',
    description:
      'Reports whether OpenCRM is installed and granted in this workspace, localized status hints, and how many legacy Pipeline accounts, leads and deals have been moved into OpenCRM.',
    input: {},
  },
  async (_input, ctx) => {
    return getCrmBridgeStatus(ctx)
  },
)

const moveToCrm = defineAction(
  app,
  {
    effect: 'write',
    title: 'Move Pipeline data to OpenCRM',
    description:
      'Walks legacy account@1, lead@1 and deal@1 records into OpenCRM (organization@1, person@1 + affiliation@1 + lead@2, deal@2), writing a durable resumable crm_moves map with idempotency keys. Run with dryRun: true first to inspect counts and conflicts without writing (admin only).',
    input: {
      dryRun: f.boolean({ required: true, label: 'Dry run' }),
      batchSize: f.number({
        integer: true,
        min: 1,
        max: 200,
        label: 'Batch size per kind (optional)',
        description: `Maximum records per kind to process in one call (default ${DEFAULT_MOVE_BATCH_SIZE}).`,
      }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx.user.role, ctx.access)
    return runMoveToCrm(ctx, {
      dryRun: Boolean(input.dryRun),
      ...(typeof input.batchSize === 'number' ? { batchSize: input.batchSize } : {}),
    })
  },
)

const onPersonErased = defineTrigger(
  app,
  {
    on: { contract: 'person@1', event: 'erased' },
    as: 'app',
    description:
      'Forgets journal entries (touches, stageHistory, facts) via ctx.db.forget and purges Pipeline copies (outboundLeads, leads, proposals, dossierFacts, roomBuyers, call notes) when a person@1 record enters erased.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'contract') return
    await erasePersonCopies(ctx, event.ref)
  },
)

const crmMoveDailyRetry = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '03:30' },
    as: 'app',
    description:
      'Continues unfinished or failed OpenCRM data moves in bounded batches when OpenCRM is installed and an admin has started the move once, and reconciles missed person@1 erasures.',
  },
  async (_event: TriggerEvent, ctx) => {
    const probe = await probeCrmHolder(ctx)
    if (!probe.installed || !probe.accessGranted) return

    await reconcileErasedPeople(ctx)

    const [state] = await ctx.db.collection('crmBridgeState').list({ where: { scope: 'workspace' }, limit: 1 })
    if (!state?.moveStarted) return
    await runMoveToCrm(ctx, { dryRun: false, batchSize: DEFAULT_MOVE_BATCH_SIZE })
  },
)

export default createWorker(app, {
  actions: {
    grantApps,
    appAccessChoices,
    setupStatus,
    crmStatus,
    moveToCrm,
    setPolicy,
    addBlocklistEntry,
    removeBlocklistEntry,
    upsertAccount,
    upsertTargetAccount,
    signalAccount,
    signalTargetAccount,
    recordFact,
    addAccountFacts,
    addTargetAccountFacts,
    ingestLead,
    ingestLeadV2,
    importLeadsCsv,
    logTouch,
    logTouchV2,
    proposeTouch,
    proposeTouchV2,
    decideProposal,
    markProposalExecuted,
    suppressAddress,
    checkSuppression,
    getProposalStatus,
    getLeadDossier,
    getLeadDossierV2,
    eraseDossier,
    checkDomain,
    getPolicyStats,
    openDeal,
    logDeal,
    advanceDealStage,
    createDealRoomLink,
    inviteBuyerToRoom,
    issueBuyerRoomToken,
    buyerOpenRoom,
    buyerRespondRoom,
    scheduleDealCall,
    analyzeCallTranscript,
    draftAccountBrief,
    myQueue,
  },
  triggers: {
    vetoWindowExpired,
    onTouchCreatedRehab,
    rehabDailySweep,
    onLeadTransitionClaimCleanup,
    callRecordedTrigger,
    callTranscribedTrigger,
    eraseLeadDossier,
    purgeLeadDossier,
    eraseAccountDossier,
    purgeAccountDossier,
    onPersonErased,
    crmMoveDailyRetry,
  },
})
