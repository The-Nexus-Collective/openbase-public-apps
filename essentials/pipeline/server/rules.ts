import { OpenBaseError } from '@openbase/app-sdk/server'
import { DEFAULT_VETO_MINUTES, MAX_VETO_MINUTES, MIN_VETO_MINUTES } from '../openbase.app'
import {
  DOSSIER_FACT_KINDS,
  type DealLogSource,
  type DealNextStep,
  type DossierFact,
  type DossierFactKind,
} from '../shared/contracts'

export const DAY_MS = 86_400_000
export const DOMAIN_CONTACT_CAP_DAYS = 90
export const NEGATIVE_COOLDOWN_DAYS = 90
export const DOSSIER_RETENTION_DAYS = 180

export const REHAB_WINDOW_DAYS = 7
export const REHAB_MIN_SENDS = 20
export const REHAB_DAILY_CAP = 10
export const REHAB_RECOVERY_SENDS = 30
/** Exact integer ratios avoid IEEE-754 rounding errors at 3.0% and 2.0%. */
export const REHAB_BOUNCE_NUM = 3
export const REHAB_BOUNCE_DEN = 100
export const REHAB_UNSUB_NUM = 2
export const REHAB_UNSUB_DEN = 100

/** Lead bases that count as consent where a market requires it; cold contacts do not. */
export const CONSENTED_BASES = new Set<string>(['consent', 'inbound', 'customer'])

const DOSSIER_KIND_SET = new Set<string>(DOSSIER_FACT_KINDS)
const STRICT_ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|([+-])(\d{2}):(\d{2}))$/

export function isStrictIsoDateTime(value: string): boolean {
  const m = STRICT_ISO_DATETIME_RE.exec(value)
  if (!m) return false
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const hour = Number(m[4])
  const minute = Number(m[5])
  const second = m[6] !== undefined ? Number(m[6]) : 0
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  if (hour > 23 || minute > 59 || second > 59) return false
  if (m[8] !== 'Z') {
    const offH = Number(m[10])
    const offM = Number(m[11])
    if (offH > 23 || offM > 59) return false
  }
  const calendar = new Date(Date.UTC(year, month - 1, day))
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day
  ) {
    return false
  }
  return !Number.isNaN(Date.parse(value))
}

export function isValidHttpUrl(value: string): boolean {
  if (!value || value.length > 500 || /\s/.test(value)) return false
  try {
    const parsed = new URL(value)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.length > 0
  } catch {
    return false
  }
}

export function validateDossierFactList(raw: unknown, nowIso = new Date().toISOString()): DossierFact[] {
  if (!Array.isArray(raw)) {
    throw new OpenBaseError(400, 'invalid', 'facts must be an array.')
  }
  if (raw.length > 50) {
    throw new OpenBaseError(400, 'invalid', 'At most 50 dossier facts may be submitted per call.')
  }
  const out: DossierFact[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new OpenBaseError(400, 'invalid', `facts[${i}] must be an object.`)
    }
    const rec = item as Record<string, unknown>
    const kind = typeof rec.kind === 'string' ? rec.kind : ''
    if (!DOSSIER_KIND_SET.has(kind)) {
      throw new OpenBaseError(400, 'invalid', `facts[${i}].kind is not a valid dossier fact kind.`)
    }
    const text = typeof rec.text === 'string' ? rec.text.trim() : ''
    if (!text || text.length > 500) {
      throw new OpenBaseError(400, 'invalid', `facts[${i}].text must be 1 to 500 characters.`)
    }
    const sourceUrl = typeof rec.sourceUrl === 'string' ? rec.sourceUrl.trim() : ''
    if (!isValidHttpUrl(sourceUrl)) {
      throw new OpenBaseError(400, 'invalid', `facts[${i}].sourceUrl must be a valid http(s) URL up to 500 characters.`)
    }
    const confidence = typeof rec.confidence === 'number' ? rec.confidence : Number.NaN
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw new OpenBaseError(400, 'invalid', `facts[${i}].confidence must be a number between 0 and 1.`)
    }
    const collectedBy = typeof rec.collectedBy === 'string' ? rec.collectedBy.trim() : ''
    if (!collectedBy || collectedBy.length > 80) {
      throw new OpenBaseError(400, 'invalid', `facts[${i}].collectedBy must be 1 to 80 characters.`)
    }
    const rawCollectedAt = rec.collectedAt
    let collectedAt: string
    if (rawCollectedAt === undefined || rawCollectedAt === null || rawCollectedAt === '') {
      collectedAt = nowIso
    } else if (typeof rawCollectedAt === 'string' && isStrictIsoDateTime(rawCollectedAt.trim())) {
      collectedAt = rawCollectedAt.trim()
    } else {
      throw new OpenBaseError(400, 'invalid', `facts[${i}].collectedAt must be a valid ISO date-time with offset.`)
    }
    out.push({
      kind: kind as DossierFactKind,
      text,
      sourceUrl,
      confidence,
      collectedBy,
      collectedAt,
    })
  }
  return out
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function dossierDedupeKey(fact: Pick<DossierFact, 'kind' | 'text' | 'sourceUrl'>): Promise<string> {
  return sha256Hex(`${fact.kind}\0${fact.text.trim().toLowerCase()}\0${fact.sourceUrl.trim()}`)
}

export function rankDossierFacts(facts: readonly DossierFact[], limit = 50): DossierFact[] {
  return [...facts]
    .sort((a, b) => b.confidence - a.confidence || Date.parse(b.collectedAt) - Date.parse(a.collectedAt))
    .slice(0, limit)
}

export function clampVetoMinutes(raw: number | null | undefined): number {
  if (raw === undefined || raw === null || !Number.isFinite(raw)) return DEFAULT_VETO_MINUTES
  const rounded = Math.round(raw)
  if (rounded < MIN_VETO_MINUTES || rounded > MAX_VETO_MINUTES) {
    throw new OpenBaseError(
      400,
      'invalid_veto_window',
      `Veto window must be between ${MIN_VETO_MINUTES} and ${MAX_VETO_MINUTES} minutes.`,
    )
  }
  return rounded
}

export type ColdEmailMarketDecision = 'allowed' | 'consent_required' | 'market_unavailable'

/** Market bases that explicitly allow cold email without prior consent. */
export const COLD_EMAIL_ALLOWED_MARKET_BASES = new Set<string>(['opt_out', 'legitimate_interest'])

/**
 * Cold email fails closed: it requires a readable market whose contactBasis is explicitly
 * `opt_out` or `legitimate_interest`. Consented leads (`consent`, `inbound`, `customer`) and
 * non-email channels are unaffected.
 */
export function evaluateColdEmailMarketBasis(
  marketContactBasis: string | null | undefined,
  channel: string,
  leadBasis: string | null | undefined,
): ColdEmailMarketDecision {
  if (channel !== 'email') return 'allowed'
  if (CONSENTED_BASES.has(leadBasis ?? '')) return 'allowed'
  if (marketContactBasis && COLD_EMAIL_ALLOWED_MARKET_BASES.has(marketContactBasis)) return 'allowed'
  if (marketContactBasis === 'consent_required') return 'consent_required'
  return 'market_unavailable'
}

export function isColdEmailBlockedByMarket(
  marketContactBasis: string | null | undefined,
  channel: string,
  leadBasis: string | null | undefined,
): boolean {
  return evaluateColdEmailMarketBasis(marketContactBasis, channel, leadBasis) !== 'allowed'
}

export function shouldApproveOnVetoTimer(params: {
  status: string
  storedDeadline: string | null | undefined
  timerDeadline: string | null | undefined
  nowMs: number
}): boolean {
  if (params.status !== 'pending') return false
  if (!params.storedDeadline || !params.timerDeadline) return false
  const deadlineMs = Date.parse(params.storedDeadline)
  if (!Number.isFinite(deadlineMs) || deadlineMs !== Date.parse(params.timerDeadline)) return false
  return deadlineMs <= params.nowMs
}

export type EffectiveTrustLevel = 'manual' | 'veto_15m' | 'auto'

/**
 * Derives effective trust level and daily cap from the untouched configured policy plus the
 * single per-(market, channel) rehab state, while migrating legacy rows that stored rehab state
 * directly on `policies` (`rehabSince` + `preRehab*`).
 */
export function deriveEffectivePolicy(params: {
  policy: {
    trustLevel: EffectiveTrustLevel
    vetoMinutes?: number | null
    dailyCap: number
    rehabSince?: string | null
    rehabReason?: string | null
    preRehabTrustLevel?: EffectiveTrustLevel | null
    preRehabDailyCap?: number | null
  } | null
  rehabState: {
    inRehab: boolean
    rehabReason?: string | null
  } | null
}): {
  configuredTrustLevel: EffectiveTrustLevel
  configuredDailyCap: number
  trustLevel: EffectiveTrustLevel
  vetoMinutes: number
  dailyCap: number
  inRehab: boolean
  rehabReason: string | null
} {
  const { policy, rehabState } = params
  const configuredTrustLevel: EffectiveTrustLevel =
    policy?.rehabSince && policy.preRehabTrustLevel ? policy.preRehabTrustLevel : (policy?.trustLevel ?? 'manual')
  const vetoMinutes = policy?.vetoMinutes ?? DEFAULT_VETO_MINUTES
  const configuredDailyCap =
    policy?.rehabSince && policy.preRehabDailyCap ? policy.preRehabDailyCap : (policy?.dailyCap ?? 50)

  let inRehab = false
  let rehabReason: string | null = null
  if (rehabState) {
    inRehab = Boolean(rehabState.inRehab)
    rehabReason = rehabState.inRehab ? (rehabState.rehabReason ?? null) : null
  } else if (policy?.rehabSince) {
    inRehab = true
    rehabReason = policy.rehabReason ?? null
  }

  return {
    configuredTrustLevel,
    configuredDailyCap,
    trustLevel: inRehab ? 'manual' : configuredTrustLevel,
    vetoMinutes,
    dailyCap: inRehab ? Math.min(configuredDailyCap, REHAB_DAILY_CAP) : configuredDailyCap,
    inRehab,
    rehabReason,
  }
}

export function consentFallbackChannel(lead: { linkedinUrl?: string | null }): 'linkedin' | 'call' {
  return lead.linkedinUrl?.trim() ? 'linkedin' : 'call'
}

export function evaluateRehabEntry(stats: {
  sends: number
  bounces: number
  unsubscribes: number
}): { shouldEnter: boolean; bounceAnomaly: boolean; unsubAnomaly: boolean; reason: string | null } {
  const { sends, bounces, unsubscribes } = stats
  if (sends < REHAB_MIN_SENDS) {
    return { shouldEnter: false, bounceAnomaly: false, unsubAnomaly: false, reason: null }
  }
  const bounceAnomaly = bounces * REHAB_BOUNCE_DEN >= sends * REHAB_BOUNCE_NUM
  const unsubAnomaly = unsubscribes * REHAB_UNSUB_DEN >= sends * REHAB_UNSUB_NUM
  if (!bounceAnomaly && !unsubAnomaly) {
    return { shouldEnter: false, bounceAnomaly: false, unsubAnomaly: false, reason: null }
  }
  const bouncePct = ((bounces / sends) * 100).toFixed(1)
  const unsubPct = ((unsubscribes / sends) * 100).toFixed(1)
  const parts: string[] = []
  if (bounceAnomaly) parts.push(`bounce rate ${bouncePct}% (${bounces}/${sends}) >= 3.0%`)
  if (unsubAnomaly) parts.push(`unsubscribe rate ${unsubPct}% (${unsubscribes}/${sends}) >= 2.0%`)
  return {
    shouldEnter: true,
    bounceAnomaly,
    unsubAnomaly,
    reason: `Rehab entered over last ${REHAB_WINDOW_DAYS}d: ${parts.join(' and ')}; dropped to manual and capped at ${REHAB_DAILY_CAP}/day.`,
  }
}

export function evaluateRehabRecovery(stats: {
  sends: number
  bounces: number
  unsubscribes: number
}): { recovered: boolean; reason: string | null } {
  const { sends, bounces, unsubscribes } = stats
  if (sends < REHAB_RECOVERY_SENDS) {
    return { recovered: false, reason: null }
  }
  const bounceClean = bounces * REHAB_BOUNCE_DEN < sends * REHAB_BOUNCE_NUM
  const unsubClean = unsubscribes * REHAB_UNSUB_DEN < sends * REHAB_UNSUB_NUM
  if (!bounceClean || !unsubClean) {
    return { recovered: false, reason: null }
  }
  const bouncePct = ((bounces / sends) * 100).toFixed(1)
  const unsubPct = ((unsubscribes / sends) * 100).toFixed(1)
  return {
    recovered: true,
    reason: `Recovered after ${sends} clean sends (${bouncePct}% bounce, ${unsubPct}% unsubscribe).`,
  }
}

export function normalizeDomainValue(raw: string | undefined, fallbackEmail?: string): string | undefined {
  const candidate = raw?.trim().toLowerCase() || fallbackEmail?.split('@')[1]?.toLowerCase()
  if (!candidate) return undefined
  const stripped = candidate
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]!
    .split(':')[0]!
    .replace(/\.+$/, '')
    .trim()
  return stripped || undefined
}

export function normalizePlaceType(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '_')
}

export function normalizeBlocklistValue(entryKind: 'domain' | 'place_type', raw: string): string | null {
  if (entryKind === 'domain') {
    const normalized = normalizeDomainValue(raw)
    if (!normalized || !normalized.includes('.')) return null
    return normalized
  }
  const normalized = normalizePlaceType(raw)
  return normalized.length > 0 ? normalized : null
}

export function isWithinContactCapWindow(occurredAtMs: number, nowMs: number, capDays = DOMAIN_CONTACT_CAP_DAYS): boolean {
  if (!Number.isFinite(occurredAtMs)) return false
  return nowMs - occurredAtMs <= capDays * DAY_MS
}

const STRICT_ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function isStrictIsoDate(value: string): boolean {
  const m = STRICT_ISO_DATE_RE.exec(value)
  if (!m) return false
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const calendar = new Date(Date.UTC(year, month - 1, day))
  return (
    calendar.getUTCFullYear() === year &&
    calendar.getUTCMonth() === month - 1 &&
    calendar.getUTCDate() === day
  )
}

export type ValidatedDealLogInput = {
  deal: string
  note?: string
  nextSteps: DealNextStep[]
  source?: DealLogSource
}

export function validateDealLogInput(raw: {
  deal: unknown
  note?: unknown
  nextSteps?: unknown
  source?: unknown
}): ValidatedDealLogInput {
  const deal = typeof raw.deal === 'string' ? raw.deal.trim() : ''
  if (!deal || deal.length > 300) {
    throw new OpenBaseError(400, 'invalid', 'deal must be a non-empty deal ID or deal@1 ref.')
  }
  const tailIdx = deal.lastIndexOf(':')
  if (tailIdx >= 0 && !deal.slice(tailIdx + 1).trim()) {
    throw new OpenBaseError(400, 'invalid', 'deal must be a non-empty deal ID or deal@1 ref.')
  }

  let note: string | undefined
  if (raw.note !== undefined && raw.note !== null) {
    if (typeof raw.note !== 'string') {
      throw new OpenBaseError(400, 'invalid', 'note must be a string.')
    }
    const trimmed = raw.note.trim()
    if (!trimmed || trimmed.length > 4_000) {
      throw new OpenBaseError(400, 'invalid', 'note must be 1 to 4000 characters.')
    }
    note = trimmed
  }

  const nextSteps: DealNextStep[] = []
  if (raw.nextSteps !== undefined && raw.nextSteps !== null) {
    if (!Array.isArray(raw.nextSteps)) {
      throw new OpenBaseError(400, 'invalid', 'nextSteps must be an array.')
    }
    if (raw.nextSteps.length > 10) {
      throw new OpenBaseError(400, 'invalid', 'At most 10 nextSteps may be submitted per call.')
    }
    for (let i = 0; i < raw.nextSteps.length; i++) {
      const item = raw.nextSteps[i]
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new OpenBaseError(400, 'invalid', `nextSteps[${i}] must be an object.`)
      }
      const rec = item as Record<string, unknown>
      for (const key of Object.keys(rec)) {
        if (key !== 'text' && key !== 'due') {
          throw new OpenBaseError(400, 'invalid', `nextSteps[${i}].${key} is not allowed.`)
        }
      }
      const text = typeof rec.text === 'string' ? rec.text.trim() : ''
      if (!text || text.length > 300) {
        throw new OpenBaseError(400, 'invalid', `nextSteps[${i}].text must be 1 to 300 characters.`)
      }
      let due: string | undefined
      if (rec.due !== undefined && rec.due !== null) {
        if (typeof rec.due !== 'string' || !isStrictIsoDate(rec.due.trim())) {
          throw new OpenBaseError(400, 'invalid', `nextSteps[${i}].due must be a valid YYYY-MM-DD date.`)
        }
        due = rec.due.trim()
      }
      nextSteps.push(due ? { text, due } : { text })
    }
  }

  let source: DealLogSource | undefined
  if (raw.source !== undefined && raw.source !== null) {
    if (typeof raw.source !== 'object' || Array.isArray(raw.source)) {
      throw new OpenBaseError(400, 'invalid', 'source must be an object.')
    }
    const rec = raw.source as Record<string, unknown>
    for (const key of Object.keys(rec)) {
      if (key !== 'kind' && key !== 'ref') {
        throw new OpenBaseError(400, 'invalid', `source.${key} is not allowed.`)
      }
    }
    const kind = typeof rec.kind === 'string' ? rec.kind.trim() : ''
    if (!kind || kind.length > 40) {
      throw new OpenBaseError(400, 'invalid', 'source.kind must be 1 to 40 characters.')
    }
    let ref: string | undefined
    if (rec.ref !== undefined && rec.ref !== null) {
      if (typeof rec.ref !== 'string') {
        throw new OpenBaseError(400, 'invalid', 'source.ref must be a string.')
      }
      const trimmedRef = rec.ref.trim()
      if (trimmedRef.length > 300) {
        throw new OpenBaseError(400, 'invalid', 'source.ref must be at most 300 characters.')
      }
      if (trimmedRef.length > 0) ref = trimmedRef
    }
    source = ref ? { kind, ref } : { kind }
  }

  if (!note && nextSteps.length === 0) {
    throw new OpenBaseError(400, 'invalid', 'Provide a note or at least one next step.')
  }

  return {
    deal,
    ...(note ? { note } : {}),
    nextSteps,
    ...(source ? { source } : {}),
  }
}

export function pickPrimaryNextStep(
  steps: readonly DealNextStep[],
): { primary: DealNextStep | null; extra: DealNextStep[] } {
  if (steps.length === 0) return { primary: null, extra: [] }
  let bestIdx = 0
  for (let i = 1; i < steps.length; i++) {
    const cur = steps[i]!
    const best = steps[bestIdx]!
    if (cur.due && (!best.due || cur.due < best.due)) {
      bestIdx = i
    }
  }
  return {
    primary: steps[bestIdx]!,
    extra: steps.filter((_, idx) => idx !== bestIdx),
  }
}

function formatNextStepLine(step: DealNextStep): string {
  return step.due ? `- ${step.text} (${step.due})` : `- ${step.text}`
}

export function formatDealActivityNote(
  note: string | undefined,
  primary: DealNextStep | null,
  extra: readonly DealNextStep[],
): string {
  if (note) {
    if (extra.length === 0) return note
    return `${note}\n\n${extra.map(formatNextStepLine).join('\n')}`
  }
  const all = primary ? [primary, ...extra] : [...extra]
  return all.map(formatNextStepLine).join('\n')
}
