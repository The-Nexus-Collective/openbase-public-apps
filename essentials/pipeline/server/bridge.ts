import { type RecordOf, type Where } from '@openbase/app-sdk'
import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import app, {
  CRM_MOVE_KINDS,
  WORKSPACE_POLICY_KEY,
  type OUTBOUND_LEAD_STATUSES,
  type TARGET_ACCOUNT_STATUSES,
} from '../openbase.app'
import {
  type ACCOUNT_TIERS,
  type BUYING_ROLES,
  type LEAD_BASES,
  type MESSAGE_CHANNELS,
  type STAGE_TYPES,
  type SUPPRESSION_STATES,
  type TOUCH_KINDS,
} from '../shared/contracts'
import {
  type CrmActivityDirection,
  type CrmActivityKind,
  type CrmConsentChannel,
  type CrmMayContactReason,
  type CrmStageKind,
} from '../shared/crm-contracts'
import { CRM_HINT_MESSAGES, type CrmHintCode } from '../shared/bridge-strings'
import { isValidHttpUrl } from './rules'

export type AppCollections = typeof app.collections
export type Ctx = ActionContext<AppCollections>
export type TargetAccountRow = RecordOf<AppCollections['targetAccounts']>
export type OutboundLeadRow = RecordOf<AppCollections['outboundLeads']>
export type CrmMoveRow = RecordOf<AppCollections['crm_moves']>

type Channel = (typeof MESSAGE_CHANNELS)[number]
type TouchKind = (typeof TOUCH_KINDS)[number]
type MoveKind = (typeof CRM_MOVE_KINDS)[number]

const SCAN_PAGE_SIZE = 200
const SCAN_MAX_PAGES = 100
export const DEFAULT_MOVE_BATCH_SIZE = 10
const DEFAULT_CURRENCY = 'EUR'

type RawFormatsBridge = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: 'none' } | { status: 'ok'; result: Record<string, unknown> }>
  get: (ref: string) => Promise<Record<string, unknown> | null>
  changes: (
    format: string,
    options?: { cursor?: string; limit?: number },
  ) => Promise<{ items: Array<Record<string, unknown>>; cursor: string; more: boolean }>
}

export type CrmCallResult<T> = { status: 'none' } | { status: 'ok'; result: T }

export type CrmPipelineInfo = {
  key: string
  isDefault: boolean
  labels: Record<string, string>
}

export type CrmStageInfo = {
  pipeline: string
  key: string
  order: number
  probability: number
  kind: CrmStageKind
  labels: Record<string, string>
}

export type CrmPipelinesPayload = {
  pipelines: CrmPipelineInfo[]
  stages: CrmStageInfo[]
}

export type CrmMayContactPayload = {
  allowed: boolean
  basis: string | null
  consumer: boolean
  reason: CrmMayContactReason
}

export type MoveConflictItem = {
  kind: MoveKind
  oldId: string
  reason: string
}

export function mapPipelineChannelToConsentChannel(channel: Channel): CrmConsentChannel | null {
  if (channel === 'email') return 'email'
  if (channel === 'call') return 'phone'
  return null
}

export function mapPipelineTouchToActivityKind(channel: Channel, kind: TouchKind): CrmActivityKind {
  if (kind === 'meeting_booked') return 'meeting'
  if (channel === 'email') return 'email'
  if (channel === 'call') return 'call'
  if (kind === 'note') return 'note'
  return 'touch'
}

export function mapPipelineStageToCrmStage(
  legacyStatus: string,
  pipelineStages: readonly CrmStageInfo[],
): CrmStageInfo | null {
  const sorted = [...pipelineStages].sort((a, b) => a.order - b.order)
  if (legacyStatus === 'won') {
    return sorted.find((s) => s.kind === 'won') ?? null
  }
  if (legacyStatus === 'lost') {
    return sorted.find((s) => s.kind === 'lost') ?? null
  }
  const openStages = sorted.filter((s) => s.kind === 'open')
  if (openStages.length === 0) return null

  const exact = openStages.find((s) => s.key === legacyStatus)
  if (exact) return exact

  if (legacyStatus === 'discovery') return openStages[0]!
  if (legacyStatus === 'proposal') return openStages[Math.min(1, openStages.length - 1)]!
  if (legacyStatus === 'negotiation') return openStages[openStages.length - 1]!
  return openStages[0]!
}

export function toCrmMinorAmount(
  amount: number | null | undefined,
  currency: string | null | undefined,
): { ok: true; value: { amount: number; currency: string } | null } | { ok: false; reason: string } {
  if (amount === null || amount === undefined) {
    return { ok: true, value: null }
  }
  if (!Number.isFinite(amount) || amount < 0) {
    return { ok: false, reason: 'invalid_amount' }
  }
  const rawCurrency = currency?.trim().toUpperCase() || DEFAULT_CURRENCY
  if (!/^[A-Z]{3}$/.test(rawCurrency)) {
    return { ok: false, reason: 'invalid_currency' }
  }
  return {
    ok: true,
    value: {
      amount: Math.round(amount * 100),
      currency: rawCurrency,
    },
  }
}

export function buildIdempotencyKey(...parts: string[]): string {
  const cleaned = parts
    .map((p) => p.trim().replace(/[^A-Za-z0-9_.:/-]/g, '_'))
    .filter(Boolean)
    .join(':')
  return cleaned.slice(0, 200)
}

export function isAmbiguousPersonError(err: unknown): boolean {
  if (!(err instanceof OpenBaseError) || err.code !== 'conflict') return false
  if (err.details?.reason === 'ambiguous') return true
  if (err.issues?.some((issue) => issue.toLowerCase().includes('ambiguous'))) return true
  return err.message.toLowerCase().includes('ambiguous')
}

export function sanitizeMoveError(err: unknown): { status: 'conflict' | 'failed'; reason: string } {
  if (err instanceof OpenBaseError) {
    if (isAmbiguousPersonError(err)) {
      return { status: 'conflict', reason: 'ambiguous_person' }
    }
    if (err.code === 'conflict') {
      return { status: 'conflict', reason: `conflict: ${err.code}` }
    }
    if (err.code === 'invalid') {
      return { status: 'conflict', reason: 'invalid_data' }
    }
    if (err.code === 'forbidden') {
      return { status: 'failed', reason: 'forbidden: grant Pipeline caller access in OpenCRM' }
    }
    return { status: 'failed', reason: err.code || 'crm_error' }
  }
  return { status: 'failed', reason: 'crm_call_failed' }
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

export async function callCrm<T>(
  ctx: Ctx,
  format: 'organization@1' | 'person@1' | 'affiliation@1' | 'deal@2' | 'activity@1',
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<CrmCallResult<T>> {
  const bridge = ctx.formats as unknown as RawFormatsBridge
  const res = await bridge.call(format, action, input, options)
  if (res.status === 'none') return { status: 'none' }
  return { status: 'ok', result: res.result as T }
}

/**
 * Detects whether a holder for `person@1` (OpenCRM) exists in this workspace.
 * `ctx.formats.call` answers `{ status: 'none' }` when no holder is installed.
 * Any answer or holder-scoped refusal (`forbidden` or `details.holder`) means a holder exists.
 */
export async function probeCrmHolder(ctx: Ctx): Promise<{ installed: boolean; accessGranted: boolean }> {
  try {
    const res = await callCrm<{ id: string | null; matchedBy: string | null }>(ctx, 'person@1', 'match', {
      name: '__openbase_crm_probe__',
    })
    if (res.status === 'none') return { installed: false, accessGranted: false }
    return { installed: true, accessGranted: true }
  } catch (err) {
    if (err instanceof OpenBaseError) {
      if (err.code === 'forbidden') return { installed: true, accessGranted: false }
      const details = err.details as Record<string, unknown> | undefined
      if (details && typeof details.holder === 'string') {
        return { installed: true, accessGranted: true }
      }
    }
    return { installed: false, accessGranted: false }
  }
}

export async function upsertCrmOrganization(
  ctx: Ctx,
  input: {
    name: string
    domain?: string | null
    website?: string | null
    industry?: string | null
    sizeRange?: string | null
    country?: string | null
    owner?: string | null
  },
  idempotencyKey?: string,
): Promise<CrmCallResult<{ id: string; created: boolean }>> {
  const payload: Record<string, unknown> = {
    name: input.name.trim().slice(0, 200),
  }
  if (input.domain?.trim()) payload.domain = input.domain.trim().slice(0, 253)
  if (input.website?.trim() && isValidHttpUrl(input.website.trim())) {
    payload.website = input.website.trim().slice(0, 500)
  }
  if (input.industry?.trim()) payload.industry = input.industry.trim().slice(0, 120)
  if (input.sizeRange?.trim()) payload.sizeRange = input.sizeRange.trim().slice(0, 60)
  if (input.country?.trim()) payload.country = input.country.trim().toUpperCase().slice(0, 10)
  if (input.owner?.trim()) payload.owner = input.owner.trim()
  return callCrm<{ id: string; created: boolean }>(
    ctx,
    'organization@1',
    'upsert',
    payload,
    idempotencyKey ? { idempotencyKey } : undefined,
  )
}

export async function upsertCrmPerson(
  ctx: Ctx,
  input: {
    person?: string | null
    name: string
    email?: string | null
    linkedinUrl?: string | null
    owner?: string | null
    /** `business` for a contact at an organization; OpenCRM files a person without it as a private customer. */
    kind?: 'private' | 'business'
  },
  idempotencyKey?: string,
): Promise<CrmCallResult<{ id: string; created: boolean }>> {
  const payload: Record<string, unknown> = {
    name: input.name.trim().slice(0, 200),
  }
  if (input.person?.trim()) payload.person = input.person.trim()
  if (input.email?.trim()) payload.email = input.email.trim().toLowerCase().slice(0, 320)
  if (input.linkedinUrl?.trim() && isValidHttpUrl(input.linkedinUrl.trim())) {
    payload.linkedinUrl = input.linkedinUrl.trim().slice(0, 500)
  }
  if (input.owner?.trim()) payload.owner = input.owner.trim()
  if (input.kind) payload.kind = input.kind
  return callCrm<{ id: string; created: boolean }>(
    ctx,
    'person@1',
    'upsert',
    payload,
    idempotencyKey ? { idempotencyKey } : undefined,
  )
}

export async function linkCrmAffiliation(
  ctx: Ctx,
  input: {
    person: string
    organization: string
    title?: string | null
  },
  idempotencyKey?: string,
): Promise<CrmCallResult<{ id: string; created: boolean }>> {
  const payload: Record<string, unknown> = {
    person: input.person,
    organization: input.organization,
  }
  if (input.title?.trim()) payload.title = input.title.trim().slice(0, 200)
  return callCrm<{ id: string; created: boolean }>(
    ctx,
    'affiliation@1',
    'link',
    payload,
    idempotencyKey ? { idempotencyKey } : undefined,
  )
}

export async function checkCrmMayContact(
  ctx: Ctx,
  params: {
    personRef?: string | null
    email?: string | null
    channel: CrmConsentChannel
  },
): Promise<
  | { status: 'none' }
  | { status: 'ok'; result: CrmMayContactPayload }
  | { status: 'forbidden' }
> {
  const payload: Record<string, unknown> = { channel: params.channel }
  if (params.personRef?.trim()) {
    payload.person = params.personRef.trim()
  } else if (params.email?.trim()) {
    payload.email = params.email.trim().toLowerCase()
  } else {
    return { status: 'none' }
  }
  try {
    return await callCrm<CrmMayContactPayload>(ctx, 'person@1', 'mayContact', payload)
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'forbidden') {
      return { status: 'forbidden' }
    }
    throw err
  }
}

export async function recordCrmActivity(
  ctx: Ctx,
  params: {
    kind: CrmActivityKind
    title: string
    summary?: string | null
    direction?: CrmActivityDirection | null
    occurredAt?: string | null
    person?: string | null
    organization?: string | null
    deal?: string | null
    externalId: string
  },
): Promise<CrmCallResult<{ id: string; created: boolean }>> {
  if (!params.person && !params.organization && !params.deal) {
    return { status: 'none' }
  }
  const payload: Record<string, unknown> = {
    kind: params.kind,
    title: params.title.trim().slice(0, 200) || params.kind,
    externalId: params.externalId.slice(0, 200),
  }
  if (params.summary?.trim()) payload.summary = params.summary.trim().slice(0, 4_000)
  if (params.direction) payload.direction = params.direction
  if (params.occurredAt) payload.occurredAt = params.occurredAt
  if (params.person) payload.person = params.person
  if (params.organization) payload.organization = params.organization
  if (params.deal) payload.deal = params.deal

  try {
    return await callCrm<{ id: string; created: boolean }>(ctx, 'activity@1', 'record', payload, {
      idempotencyKey: buildIdempotencyKey('act', params.externalId),
    })
  } catch (err) {
    if (err instanceof OpenBaseError && (err.code === 'unavailable' || err.code === 'forbidden')) {
      return { status: 'none' }
    }
    throw err
  }
}

export async function fetchDefaultCrmPipeline(
  ctx: Ctx,
): Promise<
  | { status: 'none' }
  | { status: 'ok'; pipeline: CrmPipelineInfo; stages: CrmStageInfo[] }
> {
  const res = await callCrm<CrmPipelinesPayload>(ctx, 'deal@2', 'pipelines', {})
  if (res.status === 'none') return { status: 'none' }
  const { pipelines, stages } = res.result
  const defaultPipeline = pipelines.find((p) => p.isDefault) ?? pipelines[0]
  if (!defaultPipeline) {
    throw new OpenBaseError(409, 'conflict', 'OpenCRM has no deal pipelines configured.')
  }
  const pipeStages = stages
    .filter((s) => s.pipeline === defaultPipeline.key)
    .sort((a, b) => a.order - b.order)
  return { status: 'ok', pipeline: defaultPipeline, stages: pipeStages }
}

export async function closeCrmLostDeal(
  ctx: Ctx,
  params: {
    dealRef: string
    pipeline?: string | null
    stage: CrmStageInfo
    lostReason?: string | null
    closeIdempotencyKey?: string
  },
): Promise<CrmCallResult<{ id: string; pipeline: string; stage: string; state: string }>> {
  return callCrm<{ id: string; pipeline: string; stage: string; state: string }>(
    ctx,
    'deal@2',
    'move',
    {
      deal: params.dealRef,
      ...(params.pipeline ? { pipeline: params.pipeline } : {}),
      stage: params.stage.key,
      lostReason: params.lostReason?.trim() || 'Marked lost in Pipeline',
    },
    params.closeIdempotencyKey ? { idempotencyKey: params.closeIdempotencyKey } : undefined,
  )
}

export async function openCrmDeal(
  ctx: Ctx,
  params: {
    title: string
    organization?: string | null
    person?: string | null
    pipeline?: string | null
    stage?: CrmStageInfo | null
    firstOpenStage?: CrmStageInfo | null
    amountMinor?: number | null
    currency?: string | null
    closeDate?: string | null
    owner?: string | null
    lostReason?: string | null
    openIdempotencyKey?: string
    closeIdempotencyKey?: string
    skipClose?: boolean
  },
): Promise<CrmCallResult<{ id: string; pipeline: string; stage: string }>> {
  if (!params.organization && !params.person) return { status: 'none' }
  const isLostStage = params.stage?.kind === 'lost'
  const openStageKey = isLostStage ? params.firstOpenStage?.key : params.stage?.key

  const openPayload: Record<string, unknown> = {
    title: params.title.trim().slice(0, 200),
  }
  if (params.organization) openPayload.organization = params.organization
  if (params.person) openPayload.person = params.person
  if (params.pipeline) openPayload.pipeline = params.pipeline
  if (openStageKey) openPayload.stage = openStageKey
  if (params.amountMinor !== undefined && params.amountMinor !== null && params.currency) {
    openPayload.amount = params.amountMinor
    openPayload.currency = params.currency
  }
  if (params.closeDate) openPayload.closeDate = params.closeDate
  if (params.owner) openPayload.owner = params.owner

  const opened = await callCrm<{ id: string; pipeline: string; stage: string }>(
    ctx,
    'deal@2',
    'open',
    openPayload,
    params.openIdempotencyKey ? { idempotencyKey: params.openIdempotencyKey } : undefined,
  )
  if (opened.status === 'none') return { status: 'none' }

  if (!params.skipClose && isLostStage && params.stage) {
    const moved = await closeCrmLostDeal(ctx, {
      dealRef: opened.result.id,
      pipeline: params.pipeline,
      stage: params.stage,
      lostReason: params.lostReason,
      closeIdempotencyKey: params.closeIdempotencyKey,
    })
    if (moved.status === 'ok') {
      return {
        status: 'ok',
        result: { id: opened.result.id, pipeline: moved.result.pipeline, stage: moved.result.stage },
      }
    }
  }

  return opened
}

export async function upsertTargetAccountRecord(
  ctx: Ctx,
  params: {
    organization: string
    market?: string | null
    owner?: string | null
    tier?: (typeof ACCOUNT_TIERS)[number] | null
    intentScore?: number
    summary?: string | null
    dossierReady?: boolean
    dossierReadyAt?: string | null
    outboundStatus?: (typeof TARGET_ACCOUNT_STATUSES)[number]
    legacyAccount?: string | null
    readers: string[]
  },
): Promise<{ record: TargetAccountRow; created: boolean }> {
  const market = params.market?.trim() || null
  const mKey = marketKeyOf(market)
  const existing = await ctx.db
    .collection('targetAccounts')
    .list({ where: { organization: params.organization, marketKey: mKey }, limit: 1 })
  if (existing[0]) {
    const updated = await ctx.db.collection('targetAccounts').update(existing[0].id, {
      market: market ?? existing[0].market ?? null,
      owner: params.owner ?? existing[0].owner ?? null,
      tier: params.tier ?? existing[0].tier ?? null,
      ...(params.intentScore !== undefined ? { intentScore: params.intentScore } : {}),
      summary: params.summary?.trim() || existing[0].summary || null,
      dossierReady: params.dossierReady !== undefined ? params.dossierReady : existing[0].dossierReady,
      dossierReadyAt: params.dossierReadyAt ?? existing[0].dossierReadyAt ?? null,
      legacyAccount: params.legacyAccount ?? existing[0].legacyAccount ?? null,
      readers: params.readers,
    })
    return { record: updated, created: false }
  }
  try {
    let created = await ctx.db.collection('targetAccounts').insert({
      organization: params.organization,
      market,
      marketKey: mKey,
      owner: params.owner ?? null,
      tier: params.tier ?? 'tier_2',
      intentScore: params.intentScore ?? 0,
      summary: params.summary?.trim() || null,
      dossierReady: params.dossierReady ?? Boolean(params.dossierReadyAt),
      dossierReadyAt: params.dossierReadyAt ?? null,
      outboundStatus: 'prospect',
      legacyAccount: params.legacyAccount ?? null,
      readers: params.readers,
    })
    const desiredStatus = params.outboundStatus ?? 'prospect'
    if (desiredStatus === 'signaled') {
      created = await ctx.db.collection('targetAccounts').transition(created.id, 'markTargetSignaled')
    } else if (desiredStatus === 'qualified') {
      created = await ctx.db.collection('targetAccounts').transition(created.id, 'qualifyTargetAccount')
    } else if (desiredStatus === 'customer') {
      created = await ctx.db.collection('targetAccounts').transition(created.id, 'promoteTargetCustomer')
    } else if (desiredStatus === 'disqualified') {
      created = await ctx.db.collection('targetAccounts').transition(created.id, 'disqualifyTargetAccount')
    }
    return { record: created, created: true }
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'conflict') {
      const raced = await ctx.db
        .collection('targetAccounts')
        .list({ where: { organization: params.organization, marketKey: mKey }, limit: 1 })
      if (raced[0]) return { record: raced[0], created: false }
    }
    throw err
  }
}

export async function upsertOutboundLeadRecord(
  ctx: Ctx,
  params: {
    person: string
    organization?: string | null
    targetAccount?: string | null
    contactEmail: string
    domain?: string | null
    market?: string | null
    owner?: string | null
    role?: (typeof BUYING_ROLES)[number] | null
    stageType?: (typeof STAGE_TYPES)[number]
    score?: number
    scoreReasons?: string | null
    responseDue?: string | null
    legalBasis?: (typeof LEAD_BASES)[number]
    suppressionState?: (typeof SUPPRESSION_STATES)[number]
    lastBlockReason?: string | null
    clickId?: string | null
    clickNetwork?: string | null
    message?: string | null
    dossierRequestedAt?: string | null
    cooldownUntil?: string | null
    source?: string | null
    status?: (typeof OUTBOUND_LEAD_STATUSES)[number]
    legacyLead?: string | null
    readers: string[]
  },
): Promise<{ record: OutboundLeadRow; created: boolean }> {
  const existing = await ctx.db
    .collection('outboundLeads')
    .list({ where: { contactEmail: params.contactEmail }, limit: 1 })
  if (existing[0]) {
    const updated = await ctx.db.collection('outboundLeads').update(existing[0].id, {
      person: params.person,
      organization: params.organization ?? existing[0].organization ?? null,
      targetAccount: params.targetAccount ?? existing[0].targetAccount ?? null,
      domain: params.domain ?? existing[0].domain ?? null,
      market: params.market ?? existing[0].market ?? null,
      owner: params.owner ?? existing[0].owner ?? null,
      role: params.role ?? existing[0].role ?? null,
      stageType: params.stageType ?? existing[0].stageType,
      ...(params.score !== undefined ? { score: params.score } : {}),
      scoreReasons: params.scoreReasons ?? existing[0].scoreReasons ?? null,
      responseDue: params.responseDue ?? existing[0].responseDue ?? null,
      legalBasis: params.legalBasis ?? existing[0].legalBasis,
      suppressionState: params.suppressionState ?? existing[0].suppressionState,
      ...(params.lastBlockReason !== undefined ? { lastBlockReason: params.lastBlockReason } : {}),
      clickId: params.clickId ?? existing[0].clickId ?? null,
      clickNetwork: params.clickNetwork ?? existing[0].clickNetwork ?? null,
      message: params.message ?? existing[0].message ?? null,
      dossierRequestedAt: params.dossierRequestedAt ?? existing[0].dossierRequestedAt ?? null,
      cooldownUntil: params.cooldownUntil ?? existing[0].cooldownUntil ?? null,
      legacyLead: params.legacyLead ?? existing[0].legacyLead ?? null,
      readers: params.readers,
    })
    return { record: updated, created: false }
  }
  try {
    let created = await ctx.db.collection('outboundLeads').insert({
      person: params.person,
      organization: params.organization ?? null,
      targetAccount: params.targetAccount ?? null,
      contactEmail: params.contactEmail,
      domain: params.domain ?? null,
      market: params.market ?? null,
      owner: params.owner ?? null,
      role: params.role ?? 'champion',
      stageType: params.stageType ?? 'open',
      score: params.score ?? 0,
      scoreReasons: params.scoreReasons ?? null,
      responseDue: params.responseDue ?? null,
      legalBasis: params.legalBasis ?? 'legitimate_interest',
      suppressionState: params.suppressionState ?? 'active',
      lastBlockReason: params.lastBlockReason ?? null,
      clickId: params.clickId ?? null,
      clickNetwork: params.clickNetwork ?? null,
      message: params.message ?? null,
      dossierRequestedAt: params.dossierRequestedAt ?? null,
      cooldownUntil: params.cooldownUntil ?? null,
      source: params.source ?? 'manual',
      status: 'new',
      legacyLead: params.legacyLead ?? null,
      readers: params.readers,
    })
    const desiredStatus = params.status ?? 'new'
    if (desiredStatus === 'engaged') {
      created = await ctx.db.collection('outboundLeads').transition(created.id, 'engageOutboundLead')
    } else if (desiredStatus === 'qualified') {
      created = await ctx.db.collection('outboundLeads').transition(created.id, 'qualifyOutboundLead')
    } else if (desiredStatus === 'suppressed') {
      created = await ctx.db.collection('outboundLeads').transition(created.id, 'suppressOutboundLead', {
        data: {
          suppressionState: params.suppressionState ?? 'suppressed',
          stageType: params.stageType ?? 'lost',
        },
      })
    } else if (desiredStatus === 'closed') {
      created = await ctx.db.collection('outboundLeads').transition(created.id, 'closeOutboundLead', {
        data: {
          stageType: params.stageType ?? 'lost',
          ...(params.cooldownUntil ? { cooldownUntil: params.cooldownUntil } : {}),
        },
      })
    }
    return { record: created, created: true }
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'conflict') {
      const raced = await ctx.db
        .collection('outboundLeads')
        .list({ where: { contactEmail: params.contactEmail }, limit: 1 })
      if (raced[0]) return { record: raced[0], created: false }
    }
    throw err
  }
}

async function upsertMoveMapRow(
  ctx: Ctx,
  params: {
    kind: MoveKind
    oldId: string
    newRef?: string | null
    secondaryRef?: string | null
    status: 'moved' | 'failed' | 'conflict'
    error?: string | null
    movedAt?: string | null
  },
): Promise<CrmMoveRow> {
  const existing = await ctx.db
    .collection('crm_moves')
    .list({ where: { kind: params.kind, oldId: params.oldId }, limit: 1 })
  if (existing[0]) {
    return ctx.db.collection('crm_moves').update(existing[0].id, {
      newRef: params.newRef ?? existing[0].newRef ?? null,
      secondaryRef: params.secondaryRef ?? existing[0].secondaryRef ?? null,
      status: params.status,
      error: params.error ?? null,
      movedAt: params.movedAt ?? existing[0].movedAt ?? null,
    })
  }
  return ctx.db.collection('crm_moves').insert({
    kind: params.kind,
    oldId: params.oldId,
    newRef: params.newRef ?? null,
    secondaryRef: params.secondaryRef ?? null,
    status: params.status,
    error: params.error ?? null,
    movedAt: params.movedAt ?? null,
  })
}

async function ensureBridgeState(
  ctx: Ctx,
  patch?: { moveStarted?: boolean; startedAt?: string; lastRunAt?: string; personSyncCursor?: string },
): Promise<RecordOf<AppCollections['crmBridgeState']>> {
  const [existing] = await ctx.db.collection('crmBridgeState').list({ where: { scope: 'workspace' }, limit: 1 })
  if (existing) {
    if (!patch) return existing
    return ctx.db.collection('crmBridgeState').update(existing.id, {
      ...(patch.moveStarted !== undefined ? { moveStarted: patch.moveStarted } : {}),
      ...(patch.startedAt !== undefined && !existing.startedAt ? { startedAt: patch.startedAt } : {}),
      ...(patch.lastRunAt !== undefined ? { lastRunAt: patch.lastRunAt } : {}),
      ...(patch.personSyncCursor !== undefined ? { personSyncCursor: patch.personSyncCursor } : {}),
    })
  }
  return ctx.db.collection('crmBridgeState').insert({
    scope: 'workspace',
    moveStarted: patch?.moveStarted ?? false,
    startedAt: patch?.startedAt ?? null,
    lastRunAt: patch?.lastRunAt ?? null,
    personSyncCursor: patch?.personSyncCursor ?? null,
  })
}

function prioritizePending<T extends { id: string; createdAt?: string | null }>(
  items: T[],
  movedById: Map<string, CrmMoveRow>,
): T[] {
  const rank = (id: string): number => {
    const status = movedById.get(id)?.status
    return status === 'failed' || status === 'conflict' ? 0 : 1
  }
  return items
    .filter((item) => movedById.get(item.id)?.status !== 'moved')
    .sort((a, b) => {
      const diff = rank(a.id) - rank(b.id)
      if (diff !== 0) return diff
      const aTime = a.createdAt ?? ''
      const bTime = b.createdAt ?? ''
      if (aTime !== bTime) return bTime > aTime ? 1 : -1
      return b.id > a.id ? 1 : b.id < a.id ? -1 : 0
    })
}

export async function runMoveToCrm(
  ctx: Ctx,
  params: { dryRun: boolean; batchSize?: number },
): Promise<{
  dryRun: boolean
  pipeline: string
  counts: {
    account: { total: number; alreadyMoved: number; toMove: number; moved: number; failed: number; conflicts: number }
    lead: { total: number; alreadyMoved: number; toMove: number; moved: number; failed: number; conflicts: number }
    deal: { total: number; alreadyMoved: number; toMove: number; moved: number; failed: number; conflicts: number }
  }
  conflicts: MoveConflictItem[]
  hasMore: boolean
}> {
  const batchSize = Math.max(1, Math.min(200, Math.round(params.batchSize ?? DEFAULT_MOVE_BATCH_SIZE)))
  const pipeInfo = await fetchDefaultCrmPipeline(ctx)
  if (pipeInfo.status === 'none') {
    throw new OpenBaseError(
      503,
      'unavailable',
      'OpenCRM must be installed in this workspace before moving Pipeline records.',
    )
  }

  const [allAccounts, allLeads, allDeals, existingMoves, integrationRows] = await Promise.all([
    scanCollection(ctx, 'accounts'),
    scanCollection(ctx, 'leads'),
    scanCollection(ctx, 'deals'),
    scanCollection(ctx, 'crm_moves'),
    ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 }),
  ])
  const readers = integrationRows[0]?.readers ?? []

  const moveMap: Record<MoveKind, Map<string, CrmMoveRow>> = {
    account: new Map(),
    lead: new Map(),
    deal: new Map(),
  }
  for (const row of existingMoves) {
    moveMap[row.kind].set(row.oldId, row)
  }

  const accountsById = new Map(allAccounts.map((a) => [a.id, a]))
  const conflicts: MoveConflictItem[] = []
  const nowIso = new Date().toISOString()

  const counts = {
    account: { total: allAccounts.length, alreadyMoved: 0, toMove: 0, moved: 0, failed: 0, conflicts: 0 },
    lead: { total: allLeads.length, alreadyMoved: 0, toMove: 0, moved: 0, failed: 0, conflicts: 0 },
    deal: { total: allDeals.length, alreadyMoved: 0, toMove: 0, moved: 0, failed: 0, conflicts: 0 },
  }

  for (const acct of allAccounts) {
    if (moveMap.account.get(acct.id)?.status === 'moved') counts.account.alreadyMoved += 1
    else counts.account.toMove += 1
  }
  for (const lead of allLeads) {
    if (moveMap.lead.get(lead.id)?.status === 'moved') counts.lead.alreadyMoved += 1
    else counts.lead.toMove += 1
  }
  for (const deal of allDeals) {
    if (moveMap.deal.get(deal.id)?.status === 'moved') counts.deal.alreadyMoved += 1
    else counts.deal.toMove += 1
  }

  if (params.dryRun) {
    for (const acct of allAccounts) {
      const prev = moveMap.account.get(acct.id)
      if (prev?.status === 'moved') continue
      if (!acct.name?.trim()) {
        counts.account.conflicts += 1
        conflicts.push({ kind: 'account', oldId: acct.id, reason: 'missing_name' })
        continue
      }
      if (prev?.status === 'conflict') {
        counts.account.conflicts += 1
        conflicts.push({ kind: 'account', oldId: acct.id, reason: prev.error ?? 'conflict' })
      }
    }

    for (const lead of allLeads) {
      const prev = moveMap.lead.get(lead.id)
      if (prev?.status === 'moved') continue
      if (!lead.name?.trim() || !lead.contactEmail?.trim()) {
        counts.lead.conflicts += 1
        conflicts.push({ kind: 'lead', oldId: lead.id, reason: 'missing_identity' })
        continue
      }
      if (prev?.status === 'conflict') {
        counts.lead.conflicts += 1
        conflicts.push({ kind: 'lead', oldId: lead.id, reason: prev.error ?? 'conflict' })
      }
    }

    for (const deal of allDeals) {
      const prev = moveMap.deal.get(deal.id)
      if (prev?.status === 'moved') continue
      const mappedStage = mapPipelineStageToCrmStage(deal.status, pipeInfo.stages)
      if (!mappedStage) {
        counts.deal.conflicts += 1
        conflicts.push({ kind: 'deal', oldId: deal.id, reason: `unmappable_stage:${deal.status}` })
        continue
      }
      const money = toCrmMinorAmount(deal.amount, deal.currency)
      if (!money.ok) {
        counts.deal.conflicts += 1
        conflicts.push({ kind: 'deal', oldId: deal.id, reason: money.reason })
        continue
      }
      const hasOrg = Boolean(deal.organizationRef || deal.personRef || accountsById.has(deal.account))
      if (!hasOrg) {
        counts.deal.conflicts += 1
        conflicts.push({ kind: 'deal', oldId: deal.id, reason: 'missing_party' })
        continue
      }
      if (prev?.status === 'conflict') {
        counts.deal.conflicts += 1
        conflicts.push({ kind: 'deal', oldId: deal.id, reason: prev.error ?? 'conflict' })
      }
    }

    return {
      dryRun: true,
      pipeline: pipeInfo.pipeline.key,
      counts,
      conflicts,
      hasMore: counts.account.toMove > 0 || counts.lead.toMove > 0 || counts.deal.toMove > 0,
    }
  }

  await ensureBridgeState(ctx, { moveStarted: true, startedAt: nowIso, lastRunAt: nowIso })

  // 1. Move accounts (bounded batch, retries and newest first)
  const pendingAccounts = prioritizePending(allAccounts, moveMap.account)
  const accountBatch = pendingAccounts.slice(0, batchSize)
  for (const acct of accountBatch) {
    const prev = moveMap.account.get(acct.id)
    const keySuffix = prev?.status === 'conflict' ? `-v${prev.version}` : ''
    const idemKey = buildIdempotencyKey('move-account', `${acct.id}${keySuffix}`)
    try {
      const orgRes = await upsertCrmOrganization(
        ctx,
        {
          name: acct.name,
          domain: acct.domain,
          website: acct.website,
          industry: acct.industry,
          sizeRange: acct.employeeRange,
          country: acct.country,
          owner: acct.owner,
        },
        idemKey,
      )
      if (orgRes.status === 'none') {
        throw new OpenBaseError(503, 'unavailable', 'organization@1 holder is unavailable.')
      }
      const orgRef = orgRes.result.id
      const { record: targetAcct } = await upsertTargetAccountRecord(ctx, {
        organization: orgRef,
        market: acct.market,
        owner: acct.owner,
        tier: acct.tier,
        intentScore: acct.intentScore ?? 0,
        summary: acct.summary,
        dossierReady: Boolean(acct.dossierReadyAt),
        dossierReadyAt: acct.dossierReadyAt,
        outboundStatus: acct.status,
        legacyAccount: acct.id,
        readers,
      })
      if (acct.organizationRef !== orgRef) {
        await ctx.db.collection('accounts').update(acct.id, { organizationRef: orgRef })
      }
      const saved = await upsertMoveMapRow(ctx, {
        kind: 'account',
        oldId: acct.id,
        newRef: orgRef,
        secondaryRef: targetAcct.id,
        status: 'moved',
        error: null,
        movedAt: nowIso,
      })
      moveMap.account.set(acct.id, saved)
      counts.account.moved += 1
    } catch (err) {
      const { status, reason } = sanitizeMoveError(err)
      const saved = await upsertMoveMapRow(ctx, {
        kind: 'account',
        oldId: acct.id,
        status,
        error: reason,
      })
      moveMap.account.set(acct.id, saved)
      if (status === 'conflict') {
        counts.account.conflicts += 1
        conflicts.push({ kind: 'account', oldId: acct.id, reason })
      } else {
        counts.account.failed += 1
      }
    }
  }

  // 2. Move leads (bounded batch, retries and newest first).
  // Leads linked to an account that has not moved yet stay pending until a later batch moves the account.
  const pendingLeads = prioritizePending(allLeads, moveMap.lead)
  const readyLeads = pendingLeads.filter((lead) => {
    if (!lead.account) return true
    const acctMove = moveMap.account.get(lead.account)
    const legacyAcct = accountsById.get(lead.account)
    return Boolean(lead.organizationRef ?? acctMove?.newRef ?? legacyAcct?.organizationRef)
  })
  const leadBatch = readyLeads.slice(0, batchSize)
  for (const lead of leadBatch) {
    const prev = moveMap.lead.get(lead.id)
    const keySuffix = prev?.status === 'conflict' ? `-v${prev.version}` : ''
    const personKey = buildIdempotencyKey('move-lead-person', `${lead.id}${keySuffix}`)
    const affKey = buildIdempotencyKey('move-lead-aff', `${lead.id}${keySuffix}`)

    const acctMove = lead.account ? moveMap.account.get(lead.account) : undefined
    const legacyAcct = lead.account ? accountsById.get(lead.account) : undefined
    const orgRef = lead.organizationRef ?? acctMove?.newRef ?? legacyAcct?.organizationRef ?? null
    const targetAccountId = acctMove?.secondaryRef ?? null
    if (lead.account && !orgRef) continue

    try {
      const personRes = await upsertCrmPerson(
        ctx,
        {
          person: lead.personRef ?? prev?.newRef ?? null,
          name: lead.name,
          email: lead.contactEmail,
          linkedinUrl: lead.linkedinUrl,
          owner: lead.owner,
          ...(orgRef ? { kind: 'business' as const } : {}),
        },
        personKey,
      )
      if (personRes.status === 'none') {
        throw new OpenBaseError(503, 'unavailable', 'person@1 holder is unavailable.')
      }
      const personRef = personRes.result.id

      if (orgRef) {
        await linkCrmAffiliation(
          ctx,
          { person: personRef, organization: orgRef, title: lead.jobTitle },
          affKey,
        )
      }

      const { record: outboundLead } = await upsertOutboundLeadRecord(ctx, {
        person: personRef,
        organization: orgRef,
        targetAccount: targetAccountId,
        contactEmail: lead.contactEmail,
        domain: lead.domain,
        market: lead.market,
        owner: lead.owner,
        role: lead.role,
        stageType: lead.stageType,
        score: lead.score ?? 0,
        scoreReasons: lead.scoreReasons,
        responseDue: lead.responseDue,
        legalBasis: lead.basis,
        suppressionState: lead.suppressionState,
        lastBlockReason: lead.lastBlockReason,
        clickId: lead.clickId,
        clickNetwork: lead.clickNetwork,
        message: lead.message,
        dossierRequestedAt: lead.dossierRequestedAt,
        cooldownUntil: lead.cooldownUntil,
        source: lead.source,
        status: lead.status,
        legacyLead: lead.id,
        readers,
      })

      if (lead.personRef !== personRef || (orgRef && lead.organizationRef !== orgRef)) {
        await ctx.db.collection('leads').update(lead.id, {
          personRef,
          organizationRef: orgRef,
        })
      }

      const saved = await upsertMoveMapRow(ctx, {
        kind: 'lead',
        oldId: lead.id,
        newRef: personRef,
        secondaryRef: outboundLead.id,
        status: 'moved',
        error: null,
        movedAt: nowIso,
      })
      moveMap.lead.set(lead.id, saved)
      counts.lead.moved += 1
    } catch (err) {
      const { status, reason } = sanitizeMoveError(err)
      const saved = await upsertMoveMapRow(ctx, {
        kind: 'lead',
        oldId: lead.id,
        status,
        error: reason,
      })
      moveMap.lead.set(lead.id, saved)
      if (status === 'conflict') {
        counts.lead.conflicts += 1
        conflicts.push({ kind: 'lead', oldId: lead.id, reason })
      } else {
        counts.lead.failed += 1
      }
    }
  }

  // 3. Move deals (bounded batch, retries and newest first)
  const firstOpenStage = pipeInfo.stages.find((s) => s.kind === 'open') ?? null
  const pendingDeals = prioritizePending(allDeals, moveMap.deal)
  const dealBatch = pendingDeals.slice(0, batchSize)
  for (const deal of dealBatch) {
    const prev = moveMap.deal.get(deal.id)
    // A new key after a refusal the admin has since corrected; the checkpointed newRef still keeps a retry from opening a second deal.
    const keySuffix = prev?.status === 'conflict' ? `-v${prev.version}` : ''
    const openKey = buildIdempotencyKey('move-deal-open', `${deal.id}${keySuffix}`)
    const closeKey = buildIdempotencyKey('move-deal-close', `${deal.id}${keySuffix}`)

    const acctMove = moveMap.account.get(deal.account)
    const legacyAcct = accountsById.get(deal.account)
    const orgRef = deal.organizationRef ?? acctMove?.newRef ?? legacyAcct?.organizationRef ?? null
    const personRef = deal.personRef ?? null

    if (!orgRef && !personRef) {
      const saved = await upsertMoveMapRow(ctx, {
        kind: 'deal',
        oldId: deal.id,
        status: 'failed',
        error: 'waiting_for_account',
      })
      moveMap.deal.set(deal.id, saved)
      counts.deal.failed += 1
      continue
    }

    const mappedStage = mapPipelineStageToCrmStage(deal.status, pipeInfo.stages)
    if (!mappedStage) {
      const reason = `unmappable_stage:${deal.status}`
      const saved = await upsertMoveMapRow(ctx, {
        kind: 'deal',
        oldId: deal.id,
        status: 'conflict',
        error: reason,
      })
      moveMap.deal.set(deal.id, saved)
      counts.deal.conflicts += 1
      conflicts.push({ kind: 'deal', oldId: deal.id, reason })
      continue
    }

    const money = toCrmMinorAmount(deal.amount, deal.currency)
    if (!money.ok) {
      const saved = await upsertMoveMapRow(ctx, {
        kind: 'deal',
        oldId: deal.id,
        status: 'conflict',
        error: money.reason,
      })
      moveMap.deal.set(deal.id, saved)
      counts.deal.conflicts += 1
      conflicts.push({ kind: 'deal', oldId: deal.id, reason: money.reason })
      continue
    }

    let dealRef = prev?.newRef ?? deal.dealRef ?? null
    try {
      if (!dealRef) {
        const dealRes = await openCrmDeal(ctx, {
          title: deal.title,
          organization: orgRef,
          person: personRef,
          pipeline: pipeInfo.pipeline.key,
          stage: mappedStage,
          firstOpenStage,
          amountMinor: money.value?.amount ?? null,
          currency: money.value?.currency ?? null,
          closeDate: deal.closeDate,
          owner: deal.owner,
          lostReason: deal.lostReason,
          openIdempotencyKey: openKey,
          skipClose: true,
        })
        if (dealRes.status === 'none') {
          throw new OpenBaseError(503, 'unavailable', 'deal@2 holder is unavailable.')
        }
        dealRef = dealRes.result.id

        // Persist dealRef immediately before closing or backfilling so a crash or retry reuses it.
        const checkpoint = await upsertMoveMapRow(ctx, {
          kind: 'deal',
          oldId: deal.id,
          newRef: dealRef,
          status: 'failed',
          error: 'open_pending_completion',
        })
        moveMap.deal.set(deal.id, checkpoint)
      }

      if (mappedStage.kind === 'lost') {
        const closed = await closeCrmLostDeal(ctx, {
          dealRef,
          pipeline: pipeInfo.pipeline.key,
          stage: mappedStage,
          lostReason: deal.lostReason,
          closeIdempotencyKey: closeKey,
        })
        if (closed.status === 'none') {
          throw new OpenBaseError(503, 'unavailable', 'deal@2 holder is unavailable.')
        }
      }

      if (deal.dealRef !== dealRef || (orgRef && deal.organizationRef !== orgRef)) {
        await ctx.db.collection('deals').update(deal.id, {
          dealRef,
          organizationRef: orgRef,
        })
      }

      const rooms = await ctx.db.collection('dealRooms').list({ where: { deal: deal.id }, limit: 20 })
      for (const room of rooms) {
        if (room.dealRef !== dealRef) {
          await ctx.db.collection('dealRooms').update(room.id, { dealRef })
        }
      }
      const dealCalls = await ctx.db.collection('calls').list({ where: { deal: deal.id }, limit: 100 })
      for (const c of dealCalls) {
        if (c.dealRef !== dealRef || (orgRef && c.organizationRef !== orgRef)) {
          await ctx.db.collection('calls').update(c.id, {
            dealRef,
            organizationRef: orgRef ?? c.organizationRef ?? null,
          })
        }
      }

      const saved = await upsertMoveMapRow(ctx, {
        kind: 'deal',
        oldId: deal.id,
        newRef: dealRef,
        status: 'moved',
        error: null,
        movedAt: nowIso,
      })
      moveMap.deal.set(deal.id, saved)
      counts.deal.moved += 1
    } catch (err) {
      const { status, reason } = sanitizeMoveError(err)
      const saved = await upsertMoveMapRow(ctx, {
        kind: 'deal',
        oldId: deal.id,
        ...(dealRef ? { newRef: dealRef } : {}),
        status,
        error: reason,
      })
      moveMap.deal.set(deal.id, saved)
      if (status === 'conflict') {
        counts.deal.conflicts += 1
        conflicts.push({ kind: 'deal', oldId: deal.id, reason })
      } else {
        counts.deal.failed += 1
      }
    }
  }

  const remainingAccounts = pendingAccounts.length - counts.account.moved
  const remainingLeads = pendingLeads.length - counts.lead.moved
  const remainingDeals = pendingDeals.length - counts.deal.moved

  return {
    dryRun: false,
    pipeline: pipeInfo.pipeline.key,
    counts,
    conflicts,
    hasMore: remainingAccounts > 0 || remainingLeads > 0 || remainingDeals > 0,
  }
}

export async function getCrmBridgeStatus(ctx: Ctx): Promise<{
  installed: boolean
  accessGranted: boolean
  moveStarted: boolean
  startedAt: string | null
  lastRunAt: string | null
  complete: boolean
  hint: CrmHintCode
  messages: Record<'en' | 'de' | 'pl' | 'nb', string>
  progress: {
    account: { total: number; moved: number; failed: number; conflict: number; remaining: number }
    lead: { total: number; moved: number; failed: number; conflict: number; remaining: number }
    deal: { total: number; moved: number; failed: number; conflict: number; remaining: number }
  }
}> {
  const [probe, stateRows, acctTotal, leadTotal, dealTotal, moveRows] = await Promise.all([
    probeCrmHolder(ctx),
    ctx.db.collection('crmBridgeState').list({ where: { scope: 'workspace' }, limit: 1 }),
    ctx.db.collection('accounts').count({}),
    ctx.db.collection('leads').count({}),
    ctx.db.collection('deals').count({}),
    scanCollection(ctx, 'crm_moves'),
  ])

  const tally = (kind: MoveKind, total: number) => {
    let moved = 0
    let failed = 0
    let conflict = 0
    for (const row of moveRows) {
      if (row.kind !== kind) continue
      if (row.status === 'moved') moved += 1
      else if (row.status === 'failed') failed += 1
      else if (row.status === 'conflict') conflict += 1
    }
    return { total, moved, failed, conflict, remaining: Math.max(0, total - moved) }
  }

  const progress = {
    account: tally('account', acctTotal),
    lead: tally('lead', leadTotal),
    deal: tally('deal', dealTotal),
  }

  const state = stateRows[0] ?? null
  const moveStarted = Boolean(state?.moveStarted)
  const totalRemaining = progress.account.remaining + progress.lead.remaining + progress.deal.remaining
  const totalIssues =
    progress.account.failed +
    progress.account.conflict +
    progress.lead.failed +
    progress.lead.conflict +
    progress.deal.failed +
    progress.deal.conflict

  let hint: CrmHintCode
  if (!probe.installed) {
    hint = 'install_opencrm'
  } else if (!probe.accessGranted) {
    hint = 'grant_access'
  } else if (totalIssues > 0) {
    hint = 'needs_attention'
  } else if (totalRemaining === 0) {
    hint = 'complete'
  } else if (moveStarted) {
    hint = 'in_progress'
  } else {
    hint = 'ready_to_move'
  }

  return {
    installed: probe.installed,
    accessGranted: probe.accessGranted,
    moveStarted,
    startedAt: state?.startedAt ?? null,
    lastRunAt: state?.lastRunAt ?? null,
    complete: probe.installed && probe.accessGranted && totalRemaining === 0 && totalIssues === 0,
    hint,
    messages: CRM_HINT_MESSAGES[hint],
    progress,
  }
}

async function forgetJournalByField(
  ctx: Ctx,
  collection: 'touches' | 'stageHistory' | 'facts',
  field: string,
  value: string,
  allowUnregisteredConflict: boolean,
): Promise<number> {
  if (!value) return 0
  if (allowUnregisteredConflict) {
    const any = await ctx.db.collection(collection).list({ where: { [field]: value }, limit: 1 })
    if (any.length === 0) return 0
  }
  let total = 0
  let more = true
  while (more) {
    try {
      const res = await ctx.db.collection(collection).forget({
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

async function forgetJournalForPerson(
  ctx: Ctx,
  collection: 'touches' | 'stageHistory' | 'facts',
  personRef: string,
  secondaryKeys?: Array<{ field: string; values: Iterable<string> }>,
): Promise<number> {
  let total = await forgetJournalByField(ctx, collection, 'person', personRef, false)
  for (const group of secondaryKeys ?? []) {
    for (const value of group.values) {
      total += await forgetJournalByField(ctx, collection, group.field, value, true)
    }
  }
  return total
}

async function scrubBlockedLead(ctx: Ctx, leadId: string): Promise<void> {
  const rec = await ctx.db.collection('leads').get(leadId)
  if (!rec) return
  if (rec.status === 'new' || rec.status === 'engaged' || rec.status === 'qualified') {
    await ctx.db
      .collection('leads')
      .transition(rec.id, 'closeLead', { data: { activeDomainClaim: null, stageType: 'lost' } })
      .catch(() => null)
  }
  await ctx.db
    .collection('leads')
    .update(rec.id, {
      contactEmail: `erased-${rec.id}@erased.invalid`,
      name: 'Erased',
      domain: null,
      activeDomainClaim: null,
      jobTitle: null,
      linkedinUrl: null,
      scoreReasons: null,
      clickId: null,
      clickNetwork: null,
      personRef: null,
      lastBlockReason: null,
    })
    .catch(() => null)
}

async function scrubBlockedOutboundLead(ctx: Ctx, outboundLeadId: string): Promise<void> {
  const rec = await ctx.db.collection('outboundLeads').get(outboundLeadId)
  if (!rec) return
  if (rec.status === 'new' || rec.status === 'engaged' || rec.status === 'qualified') {
    await ctx.db
      .collection('outboundLeads')
      .transition(rec.id, 'closeOutboundLead', { data: { stageType: 'lost' } })
      .catch(() => null)
  }
  await ctx.db
    .collection('outboundLeads')
    .update(rec.id, {
      contactEmail: `erased-${rec.id}@erased.invalid`,
      domain: null,
      scoreReasons: null,
      clickId: null,
      clickNetwork: null,
      lastBlockReason: null,
    })
    .catch(() => null)
}

async function deleteAndPurgeRows<K extends 'leads' | 'outboundLeads' | 'proposals' | 'dossierFacts' | 'roomBuyers'>(
  ctx: Ctx,
  collection: K,
  where: Where,
  beforeDelete?: (id: string) => Promise<void>,
  onRestricted?: (id: string) => Promise<void>,
): Promise<number> {
  let purged = 0
  const restricted = new Set<string>()
  for (;;) {
    const batch = await ctx.db.collection(collection).list({ where, limit: SCAN_PAGE_SIZE })
    const candidates = batch.filter((row) => !restricted.has(row.id))
    if (candidates.length === 0) break
    for (const row of candidates) {
      if (beforeDelete) await beforeDelete(row.id)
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

/**
 * Forgets journal entries via `ctx.db.forget` and purges Pipeline's own copies
 * keyed to an erased `person@1` ref (ADR 0095 §8).
 */
export async function erasePersonCopies(
  ctx: Ctx,
  personRef: string,
): Promise<{
  forgottenTouches: number
  forgottenStageHistory: number
  forgottenFacts: number
  purgedLeads: number
  purgedOutboundLeads: number
  purgedProposals: number
  purgedDossierFacts: number
  scrubbedCalls: number
  purgedRoomBuyers: number
}> {
  const [matchingOutbound, matchingLeads, matchingMoves] = await Promise.all([
    scanCollection(ctx, 'outboundLeads', { person: personRef }),
    scanCollection(ctx, 'leads', { personRef }),
    scanCollection(ctx, 'crm_moves', { kind: 'lead', newRef: personRef }),
  ])

  const leadIds = new Set<string>()
  const outboundLeadIds = new Set<string>()
  const emails = new Set<string>()

  for (const ol of matchingOutbound) {
    outboundLeadIds.add(ol.id)
    emails.add(ol.contactEmail)
    if (ol.legacyLead) leadIds.add(ol.legacyLead)
  }
  for (const l of matchingLeads) {
    leadIds.add(l.id)
    emails.add(l.contactEmail)
  }
  for (const m of matchingMoves) {
    leadIds.add(m.oldId)
    if (m.secondaryRef) outboundLeadIds.add(m.secondaryRef)
  }

  // 1. Forget journal entries keyed to the erased person ref, plus best-effort fallback on
  // legacy lead/outboundLead IDs where the platform allows forgetting them (ADR 0095 §8).
  const stageEntityRefs = new Set<string>([...leadIds, ...outboundLeadIds])
  const forgottenTouches = await forgetJournalForPerson(ctx, 'touches', personRef, [
    { field: 'lead', values: leadIds },
    { field: 'outboundLead', values: outboundLeadIds },
  ])
  const forgottenStageHistory = await forgetJournalForPerson(ctx, 'stageHistory', personRef, [
    { field: 'entityRef', values: stageEntityRefs },
  ])
  const forgottenFacts = await forgetJournalForPerson(ctx, 'facts', personRef, [
    { field: 'lead', values: leadIds },
  ])

  // 2. Purge outbound proposals (messages) and cancel any pending veto timers.
  const cancelTimer = async (proposalId: string) => {
    await ctx.timers.cancel({ trigger: 'vetoWindowExpired', key: proposalId }).catch(() => null)
  }
  let purgedProposals = await deleteAndPurgeRows(ctx, 'proposals', { person: personRef }, cancelTimer)
  for (const leadId of leadIds) {
    purgedProposals += await deleteAndPurgeRows(ctx, 'proposals', { lead: leadId }, cancelTimer)
  }
  for (const olId of outboundLeadIds) {
    purgedProposals += await deleteAndPurgeRows(ctx, 'proposals', { outboundLead: olId }, cancelTimer)
  }

  // 3. Purge personal dossier facts.
  let purgedDossierFacts = await deleteAndPurgeRows(ctx, 'dossierFacts', { personRef })
  for (const leadId of leadIds) {
    purgedDossierFacts += await deleteAndPurgeRows(ctx, 'dossierFacts', { subjectKey: `lead:${leadId}` })
  }
  for (const olId of outboundLeadIds) {
    purgedDossierFacts += await deleteAndPurgeRows(ctx, 'dossierFacts', {
      subjectKey: `outbound-lead:${olId}`,
    })
  }

  // 4. Purge outboundLeads and legacy leads (if a pre-upgrade journal entry without `person` still
  // blocks deleting a lead via onDelete:restrict, scrub personal fields so calls and roomBuyers still clean up).
  let purgedOutboundLeads = await deleteAndPurgeRows(
    ctx,
    'outboundLeads',
    { person: personRef },
    undefined,
    (id) => scrubBlockedOutboundLead(ctx, id),
  )
  for (const olId of outboundLeadIds) {
    const rec = await ctx.db.collection('outboundLeads').get(olId)
    if (rec) {
      try {
        await ctx.db.collection('outboundLeads').delete(rec.id)
        await ctx.db.collection('outboundLeads').purge(rec.id)
        purgedOutboundLeads += 1
      } catch (err) {
        if (err instanceof OpenBaseError && err.code === 'conflict') {
          await scrubBlockedOutboundLead(ctx, rec.id)
        } else {
          throw err
        }
      }
    }
  }
  let purgedLeads = await deleteAndPurgeRows(
    ctx,
    'leads',
    { personRef },
    undefined,
    (id) => scrubBlockedLead(ctx, id),
  )
  for (const leadId of leadIds) {
    const rec = await ctx.db.collection('leads').get(leadId)
    if (rec) {
      try {
        await ctx.db.collection('leads').delete(rec.id)
        await ctx.db.collection('leads').purge(rec.id)
        purgedLeads += 1
      } catch (err) {
        if (err instanceof OpenBaseError && err.code === 'conflict') {
          await scrubBlockedLead(ctx, rec.id)
        } else {
          throw err
        }
      }
    }
  }

  // 5. Scrub personal call notes keyed to this person.
  const matchingCalls = await scanCollection(ctx, 'calls', { personRef })
  let scrubbedCalls = 0
  for (const call of matchingCalls) {
    await ctx.db.collection('calls').update(call.id, {
      personRef: null,
      meddicSummary: null,
      extractedObjections: null,
      competitorsMentioned: null,
      nextSteps: null,
      recording: null,
      transcript: null,
    })
    scrubbedCalls += 1
  }

  // 6. Purge Deal Room buyer rows referencing this person or their email.
  let purgedRoomBuyers = await deleteAndPurgeRows(ctx, 'roomBuyers', { personRef })
  for (const email of emails) {
    purgedRoomBuyers += await deleteAndPurgeRows(ctx, 'roomBuyers', { buyerEmail: email })
  }

  return {
    forgottenTouches,
    forgottenStageHistory,
    forgottenFacts,
    purgedLeads,
    purgedOutboundLeads,
    purgedProposals,
    purgedDossierFacts,
    scrubbedCalls,
    purgedRoomBuyers,
  }
}

/** Reconciles any missed `person@1` erasures via the changes feed (ADR 0013). */
export async function reconcileErasedPeople(ctx: Ctx): Promise<number> {
  const bridge = ctx.formats as unknown as RawFormatsBridge
  const state = await ensureBridgeState(ctx)
  let cursor = state.personSyncCursor ?? undefined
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

  if (cursor && cursor !== state.personSyncCursor) {
    await ensureBridgeState(ctx, { personSyncCursor: cursor })
  }
  return erasedHandled
}
