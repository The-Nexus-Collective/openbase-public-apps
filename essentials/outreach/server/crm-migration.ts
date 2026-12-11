import { type RecordOf, type Where } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { CRM_OBJECTION_CHANNELS, type CrmStageKind } from '../shared/crm-contracts'
import { HOLDER_HINT_MESSAGES, type HolderHintCode, type LocalizedHolderText } from '../shared/crm-strings'
import { callContract, listRecords, normalizeEmail, readChanges, readRecord, str, type AppCollections, type Ctx } from './shared'

const SCAN_PAGE_SIZE = 200
const SCAN_MAX_PAGES = 50
export const DEFAULT_RECONCILE_BATCH_SIZE = 50

export type HolderProbeResult = {
  openCrmInstalled: boolean
  pipelineInstalled: boolean
  ready: boolean
  hint: HolderHintCode
  missing: Array<'opencrm' | 'pipeline'>
  messages: LocalizedHolderText
}

type CrmPipelineInfo = {
  key: string
  isDefault: boolean
  labels: Record<string, string>
}

type CrmStageInfo = {
  pipeline: string
  key: string
  order: number
  probability: number
  kind: CrmStageKind
  labels: Record<string, string>
}

type CrmPipelinesPayload = {
  pipelines: CrmPipelineInfo[]
  stages: CrmStageInfo[]
}

export type ResolvedLeadV2 = {
  leadV2Ref: string
  personRef: string | null
  organizationRef: string | null
  targetAccountRef: string | null
}

export type ResolvedTargetAccount = {
  targetAccountRef: string
  organizationRef: string | null
}

function isHolderPresentError(err: unknown): boolean {
  if (!(err instanceof OpenBaseError)) return false
  if (err.code === 'forbidden') return true
  const details = err.details as Record<string, unknown> | undefined
  return Boolean(details && typeof details.holder === 'string')
}

async function probeSingleHolder(
  ctx: Ctx,
  format: 'person@1' | 'lead@2',
  action: string,
  input: Record<string, unknown>,
): Promise<boolean> {
  const formats = ctx.formats as unknown as { call?: unknown } | undefined
  if (!formats || typeof formats.call !== 'function') return false
  try {
    const res = await callContract<Record<string, unknown>>(ctx, format, action, input)
    return res !== null
  } catch (err) {
    return isHolderPresentError(err)
  }
}

/**
 * Checks whether OpenCRM (`person@1`) and Pipeline (`lead@2`) are installed in
 * this workspace, returning a localized hint in en, de, pl and nb.
 */
export async function probeRequiredHolders(ctx: Ctx): Promise<HolderProbeResult> {
  const [openCrmInstalled, pipelineInstalled] = await Promise.all([
    probeSingleHolder(ctx, 'person@1', 'match', { name: '__openbase_outreach_probe__' }),
    probeSingleHolder(ctx, 'lead@2', 'checkSuppression', { email: 'probe@invalid.example' }),
  ])
  const missing: Array<'opencrm' | 'pipeline'> = []
  if (!openCrmInstalled) missing.push('opencrm')
  if (!pipelineInstalled) missing.push('pipeline')

  const hint: HolderHintCode =
    !openCrmInstalled && !pipelineInstalled
      ? 'install_opencrm_and_pipeline'
      : !openCrmInstalled
        ? 'install_opencrm'
        : !pipelineInstalled
          ? 'install_pipeline'
          : 'ready'

  return {
    openCrmInstalled,
    pipelineInstalled,
    ready: openCrmInstalled && pipelineInstalled,
    hint,
    missing,
    messages: HOLDER_HINT_MESSAGES[hint],
  }
}

export function holdersMissingError(which: 'both' | 'opencrm' | 'pipeline' = 'both'): OpenBaseError {
  const hint: HolderHintCode =
    which === 'opencrm'
      ? 'install_opencrm'
      : which === 'pipeline'
        ? 'install_pipeline'
        : 'install_opencrm_and_pipeline'
  const missing: Array<'opencrm' | 'pipeline'> =
    which === 'opencrm' ? ['opencrm'] : which === 'pipeline' ? ['pipeline'] : ['opencrm', 'pipeline']
  const messages = HOLDER_HINT_MESSAGES[hint]
  return new OpenBaseError(503, 'holders_missing', messages.en, undefined, {
    hint,
    missing,
    messages,
  })
}

export async function throwHoldersMissingForCurrentWorkspace(
  ctx: Ctx,
  fallback: 'both' | 'opencrm' | 'pipeline' = 'both',
): Promise<never> {
  const probe = await probeRequiredHolders(ctx)
  if (!probe.openCrmInstalled && !probe.pipelineInstalled) throw holdersMissingError('both')
  if (!probe.openCrmInstalled) throw holdersMissingError('opencrm')
  if (!probe.pipelineInstalled) throw holdersMissingError('pipeline')
  throw holdersMissingError(fallback)
}

/**
 * Fetches OpenCRM's default deal pipeline and its first open stage via `deal@2.pipelines`.
 * Returns `null` when no `deal@2` holder is installed.
 */
export async function fetchDefaultDealPipelineStage(
  ctx: Ctx,
): Promise<{ pipeline: string; stage: string | null } | null> {
  const res = await callContract<CrmPipelinesPayload>(ctx, 'deal@2', 'pipelines', {}).catch((err) => {
    if (err instanceof OpenBaseError && (err.code === 'unavailable' || err.code === 'forbidden')) return null
    throw err
  })
  if (!res || !Array.isArray(res.pipelines) || res.pipelines.length === 0) return null
  const defaultPipeline = res.pipelines.find((p) => p.isDefault) ?? res.pipelines[0]!
  const stages = Array.isArray(res.stages) ? res.stages : []
  const firstOpen = stages
    .filter((s) => s.pipeline === defaultPipeline.key && s.kind === 'open')
    .sort((a, b) => a.order - b.order)[0]
  return {
    pipeline: defaultPipeline.key,
    stage: firstOpen?.key ?? null,
  }
}

type ObjectionChannel = (typeof CRM_OBJECTION_CHANNELS)[number]

type ObjectionSendOutcome =
  | { status: 'ok' }
  | { status: 'not_found' }
  | { status: 'conflict' }
  | { status: 'transient'; reason: string }

async function sendPersonObjectionOnce(
  ctx: Ctx,
  params: {
    personRef?: string | null
    email?: string | null
    channel: ObjectionChannel
    source: string
    idempotencyKey: string
  },
): Promise<ObjectionSendOutcome> {
  const payload: Record<string, unknown> = {
    channel: params.channel,
    source: params.source.slice(0, 1_000),
  }
  if (params.personRef?.trim()) {
    payload.person = params.personRef.trim()
  } else if (params.email?.trim()) {
    payload.email = normalizeEmail(params.email)
  } else {
    return { status: 'not_found' }
  }
  try {
    const res = await callContract<Record<string, unknown>>(ctx, 'person@1', 'object', payload, {
      idempotencyKey: params.idempotencyKey,
    })
    if (res !== null) return { status: 'ok' }
    return { status: 'transient', reason: 'no_holder' }
  } catch (err) {
    if (err instanceof OpenBaseError) {
      if (err.code === 'not_found') return { status: 'not_found' }
      if (err.code === 'conflict') return { status: 'conflict' }
      if (
        err.code === 'unavailable' ||
        err.code === 'forbidden' ||
        err.code === 'rate_limited' ||
        err.status >= 500
      ) {
        return { status: 'transient', reason: (err.code || 'transient_error').slice(0, 120) }
      }
    }
    throw err
  }
}

async function enqueuePendingObjection(
  ctx: Ctx,
  params: {
    personRef?: string | null
    email?: string | null
    channel: ObjectionChannel
    source: string
    idempotencyKey: string
    reason: string
  },
): Promise<void> {
  const nowIso = new Date().toISOString()
  const key = params.idempotencyKey.slice(0, 200)
  const personRef = params.personRef?.trim() || null
  const email = params.email?.trim() ? normalizeEmail(params.email).slice(0, 254) : null
  const source = params.source.slice(0, 1_000)
  const lastError = params.reason.slice(0, 120)

  const existing = await ctx.db.collection('pendingObjections').list({ where: { idempotencyKey: key }, limit: 1 })
  if (existing[0]) {
    await ctx.db.collection('pendingObjections').update(existing[0].id, {
      ...(personRef && !existing[0].personRef ? { personRef } : {}),
      ...(email && !existing[0].email ? { email } : {}),
      lastError,
      lastAttemptAt: nowIso,
    })
    return
  }

  try {
    await ctx.db.collection('pendingObjections').insert({
      idempotencyKey: key,
      personRef,
      email,
      channel: params.channel,
      source,
      lastError,
      lastAttemptAt: nowIso,
    })
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'conflict') {
      const raced = await ctx.db.collection('pendingObjections').list({ where: { idempotencyKey: key }, limit: 1 })
      if (raced[0]) {
        await ctx.db.collection('pendingObjections').update(raced[0].id, {
          lastError,
          lastAttemptAt: nowIso,
        })
        return
      }
    }
    throw err
  }
}

/**
 * Records an email direct-marketing objection in OpenCRM (`person@1.object`, ADR 0095 §3a).
 * On transient failures (holder absent, unavailable, forbidden, 5xx), persists a durable
 * `pendingObjections` row so the daily maintenance trigger retries it with the same
 * idempotency key until OpenCRM accepts it or returns `not_found`.
 */
export async function recordPersonEmailObjection(
  ctx: Ctx,
  params: {
    personRef?: string | null
    email?: string | null
    source: string
    idempotencyKey: string
  },
): Promise<boolean> {
  if (!params.personRef?.trim() && !params.email?.trim()) return false
  const outcome = await sendPersonObjectionOnce(ctx, {
    personRef: params.personRef,
    email: params.email,
    channel: 'email',
    source: params.source,
    idempotencyKey: params.idempotencyKey,
  })
  if (outcome.status === 'ok') return true
  if (outcome.status === 'transient') {
    await enqueuePendingObjection(ctx, {
      personRef: params.personRef,
      email: params.email,
      channel: 'email',
      source: params.source,
      idempotencyKey: params.idempotencyKey,
      reason: outcome.reason,
    })
  }
  return false
}

/**
 * Retries pending `person@1.object` objections saved when OpenCRM was unavailable or absent.
 * Clears a row once OpenCRM accepts it or responds `not_found`; keeps retrying on transient errors.
 */
export async function retryPendingObjections(
  ctx: Ctx,
  opts?: { batchSize?: number },
): Promise<{ sent: number; dropped: number; requeued: number; remaining: boolean }> {
  const batchSize = Math.max(1, Math.min(200, Math.round(opts?.batchSize ?? DEFAULT_RECONCILE_BATCH_SIZE)))
  // Least recently tried first, so rows that keep failing cannot hold the batch while older ones wait.
  const rows = await ctx.db.collection('pendingObjections').list({ orderBy: { field: 'lastAttemptAt', direction: 'asc' }, limit: batchSize + 1 })
  const remaining = rows.length > batchSize
  const nowIso = new Date().toISOString()
  let sent = 0
  let dropped = 0
  let requeued = 0

  for (const row of rows.slice(0, batchSize)) {
    const outcome = await sendPersonObjectionOnce(ctx, {
      personRef: row.personRef,
      email: row.email,
      channel: row.channel,
      source: row.source,
      idempotencyKey: row.idempotencyKey,
    })
    if (outcome.status === 'ok' || outcome.status === 'not_found') {
      await ctx.db.collection('pendingObjections').delete(row.id)
      await ctx.db.collection('pendingObjections').purge(row.id)
      if (outcome.status === 'ok') sent += 1
      else dropped += 1
    } else if (outcome.status === 'transient') {
      await ctx.db.collection('pendingObjections').update(row.id, {
        lastError: outcome.reason.slice(0, 120),
        lastAttemptAt: nowIso,
      })
      requeued += 1
    } else {
      await ctx.db.collection('pendingObjections').update(row.id, {
        lastError: 'conflict',
        lastAttemptAt: nowIso,
      })
      requeued += 1
    }
  }

  return { sent, dropped, requeued, remaining }
}

export async function resolveLegacyLead(
  ctx: Ctx,
  legacyLeadRef: string,
  cache?: Map<string, ResolvedLeadV2 | null>,
): Promise<ResolvedLeadV2 | null> {
  const key = legacyLeadRef.trim()
  if (!key) return null
  if (cache?.has(key)) return cache.get(key) ?? null
  const page = await listRecords(ctx, 'lead@2', { where: { legacyLead: key }, limit: 1 })
  const item = page.items[0]
  const resolved: ResolvedLeadV2 | null =
    item && typeof item.ref === 'string'
      ? {
          leadV2Ref: item.ref,
          personRef: str(item.person) || null,
          organizationRef: str(item.organization) || null,
          targetAccountRef: str(item.targetAccount) || null,
        }
      : null
  cache?.set(key, resolved)
  return resolved
}

export async function resolveLegacyAccount(
  ctx: Ctx,
  legacyAccountRef: string,
  cache?: Map<string, ResolvedTargetAccount | null>,
): Promise<ResolvedTargetAccount | null> {
  const key = legacyAccountRef.trim()
  if (!key) return null
  if (cache?.has(key)) return cache.get(key) ?? null
  const page = await listRecords(ctx, 'target-account@1', { where: { legacyAccount: key }, limit: 1 })
  const item = page.items[0]
  const resolved: ResolvedTargetAccount | null =
    item && typeof item.ref === 'string'
      ? {
          targetAccountRef: item.ref,
          organizationRef: str(item.organization) || null,
        }
      : null
  cache?.set(key, resolved)
  return resolved
}

/**
 * Resumable reconciliation that maps stored legacy `lead@1` and `account@1` refs
 * onto the new `leadV2Ref`, `personRef`, `organizationRef` and `targetAccountRef`
 * fields by querying Pipeline's `lead@2` (`legacyLead`) and `target-account@1`
 * (`legacyAccount`). Old `deal@1` refs and immutable `sendLog` entries stay as-is.
 */
export async function reconcileStoredRefs(
  ctx: Ctx,
  opts?: { batchSize?: number },
): Promise<{
  mapped: {
    enrollments: number
    draftFacts: number
    inboundReceipts: number
    leadDeals: number
    warmMessages: number
    escalations: number
  }
  remaining: boolean
}> {
  const batchSize = Math.max(1, Math.min(200, Math.round(opts?.batchSize ?? DEFAULT_RECONCILE_BATCH_SIZE)))
  const leadCache = new Map<string, ResolvedLeadV2 | null>()
  const accountCache = new Map<string, ResolvedTargetAccount | null>()
  const mapped = {
    enrollments: 0,
    draftFacts: 0,
    inboundReceipts: 0,
    leadDeals: 0,
    warmMessages: 0,
    escalations: 0,
  }
  let remaining = false

  // 1. enrollments
  const unmappedEnrollments = await ctx.db.collection('enrollments').list({
    where: { leadV2Ref: null },
    limit: batchSize + 1,
  })
  const enrCandidates = unmappedEnrollments.filter((e) => Boolean(e.leadRef || e.accountRef))
  if (enrCandidates.length > batchSize) remaining = true
  for (const row of enrCandidates.slice(0, batchSize)) {
    const resolvedLead = row.leadRef ? await resolveLegacyLead(ctx, row.leadRef, leadCache) : null
    const resolvedAcct =
      !resolvedLead?.organizationRef && row.accountRef
        ? await resolveLegacyAccount(ctx, row.accountRef, accountCache)
        : null
    const leadV2Ref = resolvedLead?.leadV2Ref ?? null
    const personRef = resolvedLead?.personRef ?? null
    const organizationRef = resolvedLead?.organizationRef ?? resolvedAcct?.organizationRef ?? null
    const targetAccountRef = resolvedLead?.targetAccountRef ?? resolvedAcct?.targetAccountRef ?? null
    if (!leadV2Ref && !organizationRef && !targetAccountRef) continue
    try {
      await ctx.db.collection('enrollments').update(row.id, {
        ...(leadV2Ref ? { leadV2Ref } : {}),
        ...(personRef ? { personRef } : {}),
        ...(organizationRef ? { organizationRef } : {}),
        ...(targetAccountRef ? { targetAccountRef } : {}),
      })
      mapped.enrollments += 1
    } catch (err) {
      if (!(err instanceof OpenBaseError && err.code === 'conflict')) throw err
    }
  }

  // 2. draftFacts
  const unmappedFacts = await ctx.db.collection('draftFacts').list({
    where: { leadV2Ref: null },
    limit: batchSize + 1,
  })
  const factCandidates = unmappedFacts.filter((r) => Boolean(r.leadRef))
  if (factCandidates.length > batchSize) remaining = true
  for (const row of factCandidates.slice(0, batchSize)) {
    const resolvedLead = row.leadRef ? await resolveLegacyLead(ctx, row.leadRef, leadCache) : null
    if (!resolvedLead) continue
    await ctx.db.collection('draftFacts').update(row.id, {
      leadV2Ref: resolvedLead.leadV2Ref,
      personRef: resolvedLead.personRef,
    })
    mapped.draftFacts += 1
  }

  // 3. inboundReceipts
  const unmappedReceipts = await ctx.db.collection('inboundReceipts').list({
    where: { leadV2Ref: null },
    limit: batchSize + 1,
  })
  const receiptCandidates = unmappedReceipts.filter((r) => Boolean(r.leadRef || r.accountRef))
  if (receiptCandidates.length > batchSize) remaining = true
  for (const row of receiptCandidates.slice(0, batchSize)) {
    const resolvedLead = row.leadRef ? await resolveLegacyLead(ctx, row.leadRef, leadCache) : null
    const resolvedAcct =
      !resolvedLead?.organizationRef && row.accountRef
        ? await resolveLegacyAccount(ctx, row.accountRef, accountCache)
        : null
    const leadV2Ref = resolvedLead?.leadV2Ref ?? null
    const personRef = resolvedLead?.personRef ?? null
    const organizationRef = resolvedLead?.organizationRef ?? resolvedAcct?.organizationRef ?? null
    const targetAccountRef = resolvedLead?.targetAccountRef ?? resolvedAcct?.targetAccountRef ?? null
    if (!leadV2Ref && !organizationRef && !targetAccountRef) continue
    await ctx.db.collection('inboundReceipts').update(row.id, {
      ...(leadV2Ref ? { leadV2Ref } : {}),
      ...(personRef ? { personRef } : {}),
      ...(organizationRef ? { organizationRef } : {}),
      ...(targetAccountRef ? { targetAccountRef } : {}),
    })
    mapped.inboundReceipts += 1
  }

  // 4. leadDeals (old deal@1 refs stay as-is; map lead/person/organization)
  const unmappedDeals = await ctx.db.collection('leadDeals').list({
    where: { leadV2Ref: null },
    limit: batchSize + 1,
  })
  const dealCandidates = unmappedDeals.filter((r) => Boolean(r.leadRef || r.accountRef))
  if (dealCandidates.length > batchSize) remaining = true
  for (const row of dealCandidates.slice(0, batchSize)) {
    const resolvedLead = row.leadRef ? await resolveLegacyLead(ctx, row.leadRef, leadCache) : null
    const resolvedAcct =
      !resolvedLead?.organizationRef && row.accountRef
        ? await resolveLegacyAccount(ctx, row.accountRef, accountCache)
        : null
    const leadV2Ref = resolvedLead?.leadV2Ref ?? null
    const personRef = resolvedLead?.personRef ?? null
    const organizationRef = resolvedLead?.organizationRef ?? resolvedAcct?.organizationRef ?? null
    if (!leadV2Ref && !organizationRef) continue
    try {
      await ctx.db.collection('leadDeals').update(row.id, {
        ...(leadV2Ref ? { leadV2Ref } : {}),
        ...(personRef ? { personRef } : {}),
        ...(organizationRef ? { organizationRef } : {}),
      })
      mapped.leadDeals += 1
    } catch (err) {
      if (!(err instanceof OpenBaseError && err.code === 'conflict')) throw err
    }
  }

  // 5. warmMessages
  const unmappedWarm = await ctx.db.collection('warmMessages').list({
    where: { leadV2Ref: null },
    limit: batchSize + 1,
  })
  const warmCandidates = unmappedWarm.filter((r) => Boolean(r.leadRef))
  if (warmCandidates.length > batchSize) remaining = true
  for (const row of warmCandidates.slice(0, batchSize)) {
    const resolvedLead = row.leadRef ? await resolveLegacyLead(ctx, row.leadRef, leadCache) : null
    if (!resolvedLead) continue
    await ctx.db.collection('warmMessages').update(row.id, {
      leadV2Ref: resolvedLead.leadV2Ref,
      personRef: resolvedLead.personRef,
      organizationRef: resolvedLead.organizationRef,
    })
    mapped.warmMessages += 1
  }

  // 6. escalations
  const unmappedEsc = await ctx.db.collection('escalations').list({
    where: { leadV2Ref: null },
    limit: batchSize + 1,
  })
  const escCandidates = unmappedEsc.filter((r) => Boolean(r.leadRef))
  if (escCandidates.length > batchSize) remaining = true
  for (const row of escCandidates.slice(0, batchSize)) {
    const resolvedLead = row.leadRef ? await resolveLegacyLead(ctx, row.leadRef, leadCache) : null
    if (!resolvedLead) continue
    await ctx.db.collection('escalations').update(row.id, {
      leadV2Ref: resolvedLead.leadV2Ref,
      personRef: resolvedLead.personRef,
      organizationRef: resolvedLead.organizationRef,
    })
    mapped.escalations += 1
  }

  const [cfg] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
  if (cfg) {
    await ctx.db
      .collection('providerConfig')
      .update(cfg.id, { lastRefReconcileAt: new Date().toISOString() })
      .catch(() => null)
  }

  return { mapped, remaining }
}

async function scanCollection<K extends keyof AppCollections & string>(
  ctx: Ctx,
  collection: K,
  where?: Where,
): Promise<RecordOf<AppCollections[K]>[]> {
  const items: RecordOf<AppCollections[K]>[] = []
  let after: string | undefined
  for (let page = 0; page < SCAN_MAX_PAGES; page++) {
    const res = await ctx.db.collection(collection).window({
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

async function scrubBlockedEnrollment(ctx: Ctx, enrollmentId: string): Promise<void> {
  const rec = await ctx.db.collection('enrollments').get(enrollmentId)
  if (!rec) return
  if (rec.status === 'enrolled' || rec.status === 'drafted') {
    await ctx.db
      .collection('enrollments')
      .transition(rec.id, 'stopEnrollment', { data: { stopReason: 'Erased' } })
      .catch(() => null)
  }
  await ctx.db
    .collection('enrollments')
    .update(rec.id, {
      leadRef: null,
      accountRef: null,
      leadV2Ref: null,
      personRef: null,
      organizationRef: null,
      targetAccountRef: null,
      recipientAddress: `erased-${rec.id}@erased.invalid`,
      recipientName: 'Erased',
      companyWebsite: null,
      nextStepAt: null,
      lastSubject: null,
      lastBody: null,
      lastReplyReason: null,
      lastError: null,
      stopReason: 'Erased',
    })
    .catch(() => null)
}

async function deleteAndPurgeRows<
  K extends 'draftFacts' | 'enrollments' | 'inboundReceipts' | 'warmMessages' | 'escalations' | 'leadDeals' | 'pendingObjections',
>(ctx: Ctx, collection: K, where: Where, onRestricted?: (id: string) => Promise<void>): Promise<number> {
  let purged = 0
  const restricted = new Set<string>()
  for (;;) {
    const batch = await ctx.db.collection(collection).list({ where, limit: SCAN_PAGE_SIZE })
    const candidates = batch.filter((row) => !restricted.has(row.id))
    if (candidates.length === 0) break
    for (const row of candidates) {
      try {
        await ctx.db.collection(collection).delete(row.id)
        await ctx.db.collection(collection).purge(row.id)
        purged += 1
      } catch (err) {
        if (onRestricted && err instanceof OpenBaseError && err.code === 'conflict') {
          restricted.add(row.id)
          await onRestricted(row.id)
          continue
        }
        throw err
      }
    }
  }
  for (;;) {
    const deletedBatch = await ctx.db
      .collection(collection)
      .list({ where, deleted: true, limit: SCAN_PAGE_SIZE })
    const candidates = deletedBatch.filter((row) => !restricted.has(row.id))
    if (candidates.length === 0) break
    for (const row of candidates) {
      try {
        await ctx.db.collection(collection).purge(row.id)
        purged += 1
      } catch (err) {
        if (onRestricted && err instanceof OpenBaseError && err.code === 'conflict') {
          restricted.add(row.id)
          continue
        }
        throw err
      }
    }
  }
  return purged
}

async function forgetSendLogByField(
  ctx: Ctx,
  field: 'personRef' | 'leadV2Ref' | 'leadRef' | 'recipientAddress',
  value: string,
  allowUnregisteredConflict: boolean,
): Promise<number> {
  if (!value) return 0
  if (allowUnregisteredConflict) {
    const any = await ctx.db.collection('sendLog').list({ where: { [field]: value }, limit: 1 })
    if (any.length === 0) return 0
  }
  let total = 0
  let more = true
  while (more) {
    try {
      const res = await ctx.db.collection('sendLog').forget({
        field,
        value,
        because: 'erased',
      })
      total += res.forgotten
      more = res.more
    } catch (err) {
      if (allowUnregisteredConflict && err instanceof OpenBaseError && err.code === 'conflict') {
        break
      }
      throw err
    }
  }
  return total
}

async function forgetSendLogForPerson(
  ctx: Ctx,
  personRef: string,
  secondary?: {
    leadV2Refs?: Iterable<string>
    legacyLeadRefs?: Iterable<string>
    emails?: Iterable<string>
  },
): Promise<number> {
  let total = await forgetSendLogByField(ctx, 'personRef', personRef, false)
  for (const lRef of secondary?.leadV2Refs ?? []) {
    total += await forgetSendLogByField(ctx, 'leadV2Ref', lRef, true)
  }
  for (const oldRef of secondary?.legacyLeadRefs ?? []) {
    total += await forgetSendLogByField(ctx, 'leadRef', oldRef, true)
  }
  for (const email of secondary?.emails ?? []) {
    total += await forgetSendLogByField(ctx, 'recipientAddress', email, true)
  }
  return total
}

/**
 * Forgets `sendLog` journal entries via `ctx.db.forget` and purges every Outreach
 * copy keyed to an erased `person@1` ref and their known addresses/leads (ADR 0095 §8).
 */
export async function erasePersonCopies(
  ctx: Ctx,
  personRef: string,
): Promise<{
  forgottenSendLog: number
  purgedDraftFacts: number
  purgedEnrollments: number
  purgedReceipts: number
  purgedWarmMessages: number
  purgedEscalations: number
  purgedLeadDeals: number
}> {
  const [
    matchingEnrollments,
    matchingReceipts,
    matchingWarm,
    matchingEsc,
    matchingDeals,
    matchingFacts,
    personRec,
    personLeads,
  ] = await Promise.all([
    scanCollection(ctx, 'enrollments', { personRef }),
    scanCollection(ctx, 'inboundReceipts', { personRef }),
    scanCollection(ctx, 'warmMessages', { personRef }),
    scanCollection(ctx, 'escalations', { personRef }),
    scanCollection(ctx, 'leadDeals', { personRef }),
    scanCollection(ctx, 'draftFacts', { personRef }),
    readRecord(ctx, personRef),
    listRecords(ctx, 'lead@2', { where: { person: personRef }, limit: 50 }),
  ])

  const enrollmentIds = new Set<string>()
  const leadV2Refs = new Set<string>()
  const legacyLeadRefs = new Set<string>()
  const emails = new Set<string>()

  const addEmail = (raw: string | null | undefined) => {
    const norm = raw ? normalizeEmail(raw) : ''
    if (norm.includes('@')) emails.add(norm)
  }

  if (personRec) addEmail(str(personRec.email))
  for (const l of personLeads.items) {
    if (typeof l.ref === 'string') leadV2Refs.add(l.ref)
    if (typeof l.legacyLead === 'string' && l.legacyLead) legacyLeadRefs.add(l.legacyLead)
    addEmail(str(l.email))
  }
  for (const e of matchingEnrollments) {
    enrollmentIds.add(e.id)
    if (e.leadV2Ref) leadV2Refs.add(e.leadV2Ref)
    if (e.leadRef) legacyLeadRefs.add(e.leadRef)
    addEmail(e.recipientAddress)
  }
  for (const r of matchingReceipts) {
    if (r.enrollmentId) enrollmentIds.add(r.enrollmentId)
    if (r.leadV2Ref) leadV2Refs.add(r.leadV2Ref)
    if (r.leadRef) legacyLeadRefs.add(r.leadRef)
    addEmail(r.recipientAddress)
    addEmail(r.fromEmail)
  }
  for (const w of matchingWarm) {
    if (w.leadV2Ref) leadV2Refs.add(w.leadV2Ref)
    if (w.leadRef) legacyLeadRefs.add(w.leadRef)
    addEmail(w.recipientAddress)
  }
  for (const esc of matchingEsc) {
    if (esc.leadV2Ref) leadV2Refs.add(esc.leadV2Ref)
    if (esc.leadRef) legacyLeadRefs.add(esc.leadRef)
    addEmail(esc.recipientAddress)
  }
  for (const d of matchingDeals) {
    if (d.leadV2Ref) leadV2Refs.add(d.leadV2Ref)
    if (d.leadRef) legacyLeadRefs.add(d.leadRef)
  }
  for (const fact of matchingFacts) {
    if (fact.enrollment) enrollmentIds.add(fact.enrollment)
    if (fact.leadV2Ref) leadV2Refs.add(fact.leadV2Ref)
    if (fact.leadRef) legacyLeadRefs.add(fact.leadRef)
  }

  // Also collect enrollments found via email or leadV2Ref so their dependent draftFacts are purged first.
  for (const email of emails) {
    const byEmail = await scanCollection(ctx, 'enrollments', { recipientAddress: email })
    for (const e of byEmail) {
      enrollmentIds.add(e.id)
      if (e.leadV2Ref) leadV2Refs.add(e.leadV2Ref)
      if (e.leadRef) legacyLeadRefs.add(e.leadRef)
    }
  }
  for (const lRef of leadV2Refs) {
    const byLead = await scanCollection(ctx, 'enrollments', { leadV2Ref: lRef })
    for (const e of byLead) {
      enrollmentIds.add(e.id)
      addEmail(e.recipientAddress)
    }
  }

  // 1. Forget immutable sendLog journal entries keyed to the erased person@1 ref, plus best-effort
  // fallback on leadV2Ref, legacy leadRef and recipientAddress where the platform allows forgetting them.
  const forgottenSendLog = await forgetSendLogForPerson(ctx, personRef, {
    leadV2Refs,
    legacyLeadRefs,
    emails,
  })

  // 2. Purge draftFacts before enrollments (draftFacts holds required ref to enrollments).
  let purgedDraftFacts = await deleteAndPurgeRows(ctx, 'draftFacts', { personRef })
  for (const enrId of enrollmentIds) {
    purgedDraftFacts += await deleteAndPurgeRows(ctx, 'draftFacts', { enrollment: enrId })
  }
  for (const lRef of leadV2Refs) {
    purgedDraftFacts += await deleteAndPurgeRows(ctx, 'draftFacts', { leadV2Ref: lRef })
  }
  for (const oldRef of legacyLeadRefs) {
    purgedDraftFacts += await deleteAndPurgeRows(ctx, 'draftFacts', { leadRef: oldRef })
  }

  // 3. Purge enrollments (if a pre-upgrade sendLog entry without personRef still blocks deleting an
  // enrollment via onDelete:restrict, stop and scrub personal fields so downstream purges still run).
  const onBlockedEnrollment = (id: string) => scrubBlockedEnrollment(ctx, id)
  let purgedEnrollments = await deleteAndPurgeRows(ctx, 'enrollments', { personRef }, onBlockedEnrollment)
  for (const lRef of leadV2Refs) {
    purgedEnrollments += await deleteAndPurgeRows(ctx, 'enrollments', { leadV2Ref: lRef }, onBlockedEnrollment)
  }
  for (const oldRef of legacyLeadRefs) {
    purgedEnrollments += await deleteAndPurgeRows(ctx, 'enrollments', { leadRef: oldRef }, onBlockedEnrollment)
  }
  for (const email of emails) {
    purgedEnrollments += await deleteAndPurgeRows(ctx, 'enrollments', { recipientAddress: email }, onBlockedEnrollment)
  }

  // 4. Purge inboundReceipts (by personRef, lead refs, recipientAddress and fromEmail).
  let purgedReceipts = await deleteAndPurgeRows(ctx, 'inboundReceipts', { personRef })
  for (const lRef of leadV2Refs) {
    purgedReceipts += await deleteAndPurgeRows(ctx, 'inboundReceipts', { leadV2Ref: lRef })
  }
  for (const oldRef of legacyLeadRefs) {
    purgedReceipts += await deleteAndPurgeRows(ctx, 'inboundReceipts', { leadRef: oldRef })
  }
  for (const email of emails) {
    purgedReceipts += await deleteAndPurgeRows(ctx, 'inboundReceipts', { recipientAddress: email })
    purgedReceipts += await deleteAndPurgeRows(ctx, 'inboundReceipts', { fromEmail: email })
  }

  if (purgedReceipts > 0) {
    const unmatchedCount = await ctx.db.collection('inboundReceipts').count({ status: 'unmatched' }).catch(() => null)
    const [cfg] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
    if (cfg && unmatchedCount !== null && cfg.unmatchedRepliesCount !== unmatchedCount) {
      await ctx.db.collection('providerConfig').update(cfg.id, { unmatchedRepliesCount: unmatchedCount }).catch(() => null)
    }
  }

  // 5. Purge warmMessages.
  let purgedWarmMessages = await deleteAndPurgeRows(ctx, 'warmMessages', { personRef })
  for (const lRef of leadV2Refs) {
    purgedWarmMessages += await deleteAndPurgeRows(ctx, 'warmMessages', { leadV2Ref: lRef })
  }
  for (const oldRef of legacyLeadRefs) {
    purgedWarmMessages += await deleteAndPurgeRows(ctx, 'warmMessages', { leadRef: oldRef })
  }
  for (const email of emails) {
    purgedWarmMessages += await deleteAndPurgeRows(ctx, 'warmMessages', { recipientAddress: email })
  }

  // 6. Purge escalations.
  let purgedEscalations = await deleteAndPurgeRows(ctx, 'escalations', { personRef })
  for (const lRef of leadV2Refs) {
    purgedEscalations += await deleteAndPurgeRows(ctx, 'escalations', { leadV2Ref: lRef })
  }
  for (const oldRef of legacyLeadRefs) {
    purgedEscalations += await deleteAndPurgeRows(ctx, 'escalations', { leadRef: oldRef })
  }
  for (const email of emails) {
    purgedEscalations += await deleteAndPurgeRows(ctx, 'escalations', { recipientAddress: email })
  }

  // 7. Purge leadDeals keyed to this person / their leads.
  let purgedLeadDeals = await deleteAndPurgeRows(ctx, 'leadDeals', { personRef })
  for (const lRef of leadV2Refs) {
    purgedLeadDeals += await deleteAndPurgeRows(ctx, 'leadDeals', { leadV2Ref: lRef })
  }
  for (const oldRef of legacyLeadRefs) {
    purgedLeadDeals += await deleteAndPurgeRows(ctx, 'leadDeals', { leadRef: oldRef })
  }

  // 8. Purge pending CRM objections queued for this person or their email addresses.
  await deleteAndPurgeRows(ctx, 'pendingObjections', { personRef })
  for (const email of emails) {
    await deleteAndPurgeRows(ctx, 'pendingObjections', { email })
  }

  return {
    forgottenSendLog,
    purgedDraftFacts,
    purgedEnrollments,
    purgedReceipts,
    purgedWarmMessages,
    purgedEscalations,
    purgedLeadDeals,
  }
}

/**
 * Reconciles missed `person@1` erasures via `ctx.formats.changes('person@1')`
 * (ADR 0013 / ADR 0095 §8), persisting the cursor in `providerConfig.personSyncCursor`.
 */
export async function reconcileErasedPeople(ctx: Ctx): Promise<number> {
  const [cfg] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
  let cursor = cfg?.personSyncCursor ?? undefined
  let erasedHandled = 0

  for (let page = 0; page < 20; page++) {
    const res = await readChanges(ctx, 'person@1', { ...(cursor ? { cursor } : {}), limit: 100 })
    if (!res) break
    for (const item of res.items) {
      if (!item.removed && item.state === 'erased' && typeof item.ref === 'string') {
        await erasePersonCopies(ctx, item.ref)
        erasedHandled += 1
      }
    }
    cursor = res.cursor
    if (!res.more) break
  }

  if (cursor && cursor !== cfg?.personSyncCursor) {
    if (cfg) {
      await ctx.db.collection('providerConfig').update(cfg.id, { personSyncCursor: cursor })
    } else {
      await ctx.db
        .collection('providerConfig')
        .insert({
          scope: 'workspace',
          inboxkitBaseUrl: 'https://api.inboxkit.com/v1',
          autopilotEnabled: false,
          personSyncCursor: cursor,
        })
        .catch(() => null)
    }
  }

  return erasedHandled
}
