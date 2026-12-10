import type { Language, MeetingOccurrence } from '@openbase/app-sdk'
import type {
  CoachStateEntry,
  SalesCoachState,
  StateEntryKind,
  StoredCoachReport,
  StoredReportFact,
  StoredReportNextStep,
} from '../coach.collections'
import {
  CALL_LANGUAGES,
  CARD_CATEGORIES,
  type CallLanguage,
  type CardCategory,
  type CoachLineInput,
  type CoachPoint,
  type CoachSide,
} from '../shared/coach'

const SIDES = new Set<string>(['self', 'team', 'other', 'unknown'])
const CATEGORIES = new Set<string>(CARD_CATEGORIES)
const CALL_LANG_SET = new Set<string>(CALL_LANGUAGES)
const STATE_ENTRY_KINDS = new Set<string>(['fact', 'customer_claim', 'interpretation'])
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export type ParseResult<T> = { ok: true; data: T } | { ok: false; error: string }

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function callLanguageFromLocale(locale?: string | null): CallLanguage {
  const tag = (locale ?? '').trim().toLowerCase()
  if (tag.startsWith('de')) return 'de-DE'
  if (tag.startsWith('pl')) return 'pl-PL'
  if (tag.startsWith('nb') || tag.startsWith('no') || tag.startsWith('nn')) return 'nb-NO'
  if (tag === 'en-us') return 'en-US'
  if (tag.startsWith('fr')) return 'fr-FR'
  if (tag.startsWith('es')) return 'es-ES'
  if (tag.startsWith('it')) return 'it-IT'
  if (tag.startsWith('nl')) return 'nl-NL'
  if (tag.startsWith('pt')) return 'pt-PT'
  if (tag.startsWith('tr')) return 'tr-TR'
  return 'en-GB'
}

export function normalizeLanguage(locale?: string | null): Language {
  const tag = (locale ?? '').trim().toLowerCase()
  if (tag.startsWith('de')) return 'de'
  if (tag.startsWith('pl')) return 'pl'
  if (tag.startsWith('nb') || tag.startsWith('no') || tag.startsWith('nn')) return 'nb'
  return 'en'
}

export function isValidCallLanguage(v: unknown): v is CallLanguage {
  return typeof v === 'string' && CALL_LANG_SET.has(v)
}

export function parseCoachLinesInput(raw: unknown): ParseResult<CoachLineInput[]> {
  if (!Array.isArray(raw)) return { ok: false, error: 'lines must be an array' }
  if (raw.length > 50) return { ok: false, error: 'at most 50 lines per batch' }
  const out: CoachLineInput[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (!isRecord(item)) return { ok: false, error: `lines[${i}] must be an object` }
    if (typeof item.side !== 'string' || !SIDES.has(item.side)) return { ok: false, error: `lines[${i}].side is invalid` }
    if (typeof item.name !== 'string') return { ok: false, error: `lines[${i}].name must be a string` }
    if (typeof item.text !== 'string') return { ok: false, error: `lines[${i}].text must be a string` }
    if (typeof item.at !== 'string' || Number.isNaN(Date.parse(item.at))) return { ok: false, error: `lines[${i}].at must be an ISO timestamp` }
    out.push({
      side: item.side as CoachSide,
      name: item.name.trim().slice(0, 160),
      text: item.text.trim().slice(0, 1_000),
      at: new Date(item.at).toISOString(),
    })
  }
  return { ok: true, data: out }
}

export function parseMustAskInput(raw: unknown): ParseResult<string[]> {
  if (raw === undefined || raw === null) return { ok: true, data: [] }
  if (!Array.isArray(raw)) return { ok: false, error: 'mustAsk must be a list of strings' }
  if (raw.length > 30) return { ok: false, error: 'mustAsk can have at most 30 questions' }
  const out: string[] = []
  for (let i = 0; i < raw.length; i++) {
    if (typeof raw[i] !== 'string') return { ok: false, error: `mustAsk[${i}] must be a string` }
    const cleaned = (raw[i] as string).trim().slice(0, 300)
    if (cleaned) out.push(cleaned)
  }
  return { ok: true, data: out }
}

export function parseTeamsInput(raw: unknown): ParseResult<string[]> {
  if (raw === undefined || raw === null) return { ok: true, data: [] }
  if (!Array.isArray(raw)) return { ok: false, error: 'teams must be a list of team ids' }
  if (raw.length > 50) return { ok: false, error: 'at most 50 teams' }
  const seen = new Set<string>()
  const out: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i]
    if (typeof v !== 'string' || !v.trim() || v.length > 64) return { ok: false, error: `teams[${i}] is invalid` }
    const id = v.trim()
    if (!seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return { ok: true, data: out }
}

/* ---------- Model output shapes and parsers ---------- */

export type LiveCardCandidate = {
  show: boolean
  category: CardCategory
  title: string
  say: string
  reason: string
  evidence: number[]
  sources: string[]
  expiresAfter: number
}

export type LiveTickModelOutput = {
  state: SalesCoachState
  card: LiveCardCandidate
}

const STATE_ENTRY_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string' },
    kind: { type: 'string', enum: ['fact', 'customer_claim', 'interpretation'] },
    evidence: { type: 'array', items: { type: 'integer' } },
  },
  required: ['text', 'kind', 'evidence'],
}

export const LIVE_TICK_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    state: {
      type: 'object',
      additionalProperties: false,
      properties: {
        phase: { type: 'string' },
        topic: { type: 'string' },
        goals: { type: 'array', items: STATE_ENTRY_JSON_SCHEMA },
        problems: { type: 'array', items: STATE_ENTRY_JSON_SCHEMA },
        currentSolutions: { type: 'array', items: STATE_ENTRY_JSON_SCHEMA },
        numbers: { type: 'array', items: STATE_ENTRY_JSON_SCHEMA },
        decisionCriteria: { type: 'array', items: STATE_ENTRY_JSON_SCHEMA },
        objections: { type: 'array', items: STATE_ENTRY_JSON_SCHEMA },
        offeredTerms: { type: 'array', items: STATE_ENTRY_JSON_SCHEMA },
        openQuestions: { type: 'array', items: STATE_ENTRY_JSON_SCHEMA },
        nextSteps: { type: 'array', items: STATE_ENTRY_JSON_SCHEMA },
      },
      required: [
        'phase',
        'topic',
        'goals',
        'problems',
        'currentSolutions',
        'numbers',
        'decisionCriteria',
        'objections',
        'offeredTerms',
        'openQuestions',
        'nextSteps',
      ],
    },
    card: {
      type: 'object',
      additionalProperties: false,
      properties: {
        show: { type: 'boolean' },
        category: { type: 'string', enum: [...CARD_CATEGORIES] },
        title: { type: 'string' },
        say: { type: 'string' },
        reason: { type: 'string' },
        evidence: { type: 'array', items: { type: 'integer' } },
        sources: { type: 'array', items: { type: 'string' } },
        expiresAfter: { type: 'integer' },
      },
      required: ['show', 'category', 'title', 'say', 'reason', 'evidence', 'sources', 'expiresAfter'],
    },
  },
  required: ['state', 'card'],
}

function parseEvidenceNumbers(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null
  const out: number[] = []
  for (const item of raw) {
    if (typeof item === 'number' && Number.isInteger(item) && item > 0) {
      out.push(item)
    } else if (typeof item === 'string' && /^S?\d+$/.test(item.trim())) {
      const n = Number(item.trim().replace(/^S/, ''))
      if (Number.isInteger(n) && n > 0) out.push(n)
      else return null
    } else {
      return null
    }
  }
  return out
}

function sanitizeStateEntries(raw: unknown, validSeqs: ReadonlySet<number>, limit = 8): CoachStateEntry[] {
  if (!Array.isArray(raw)) return []
  const out: CoachStateEntry[] = []
  for (const entry of raw) {
    if (!isRecord(entry)) continue
    if (typeof entry.text !== 'string') continue
    const text = entry.text.trim().slice(0, 200)
    if (!text) continue
    const kind: StateEntryKind = typeof entry.kind === 'string' && STATE_ENTRY_KINDS.has(entry.kind)
      ? (entry.kind as StateEntryKind)
      : 'customer_claim'
    const ev = parseEvidenceNumbers(entry.evidence)
    if (!ev || !ev.length) continue
    if (ev.some((n) => !validSeqs.has(n))) continue
    out.push({ text, kind, evidence: [...new Set(ev)].slice(0, 4) })
    if (out.length >= limit) break
  }
  return out
}

const STATE_LISTS = ['goals', 'problems', 'currentSolutions', 'numbers', 'decisionCriteria', 'objections', 'offeredTerms', 'openQuestions', 'nextSteps'] as const

export function sanitizeState(raw: unknown, windowSeqs: ReadonlySet<number>, fallback: SalesCoachState): SalesCoachState {
  if (!isRecord(raw)) return fallback
  // Lines that left the window still back what an earlier tick validated, so a long call keeps its early goals and problems.
  const validSeqs = new Set(windowSeqs)
  for (const list of STATE_LISTS) for (const entry of fallback[list] ?? []) for (const n of entry.evidence) validSeqs.add(n)
  return {
    phase: typeof raw.phase === 'string' ? raw.phase.trim().slice(0, 120) : fallback.phase,
    topic: typeof raw.topic === 'string' ? raw.topic.trim().slice(0, 120) : fallback.topic,
    goals: sanitizeStateEntries(raw.goals, validSeqs, 8),
    problems: sanitizeStateEntries(raw.problems, validSeqs, 8),
    currentSolutions: sanitizeStateEntries(raw.currentSolutions, validSeqs, 8),
    numbers: sanitizeStateEntries(raw.numbers, validSeqs, 8),
    decisionCriteria: sanitizeStateEntries(raw.decisionCriteria, validSeqs, 8),
    objections: sanitizeStateEntries(raw.objections, validSeqs, 8),
    offeredTerms: sanitizeStateEntries(raw.offeredTerms, validSeqs, 8),
    openQuestions: sanitizeStateEntries(raw.openQuestions, validSeqs, 10),
    nextSteps: sanitizeStateEntries(raw.nextSteps, validSeqs, 8),
  }
}

export function parseLiveCardCandidate(raw: unknown): ParseResult<LiveCardCandidate> {
  if (!isRecord(raw)) return { ok: false, error: 'card must be an object' }
  if (typeof raw.show !== 'boolean') return { ok: false, error: 'card.show must be boolean' }
  if (typeof raw.category !== 'string' || !CATEGORIES.has(raw.category)) return { ok: false, error: 'card.category is invalid' }
  if (typeof raw.title !== 'string') return { ok: false, error: 'card.title must be string' }
  if (typeof raw.say !== 'string') return { ok: false, error: 'card.say must be string' }
  if (typeof raw.reason !== 'string') return { ok: false, error: 'card.reason must be string' }
  const evidence = parseEvidenceNumbers(raw.evidence)
  if (!evidence) return { ok: false, error: 'card.evidence must be integer line numbers' }
  if (!Array.isArray(raw.sources) || raw.sources.some((s) => typeof s !== 'string')) {
    return { ok: false, error: 'card.sources must be strings' }
  }
  const expiresRaw = typeof raw.expiresAfter === 'number' && Number.isFinite(raw.expiresAfter) ? Math.round(raw.expiresAfter) : 12
  const expiresAfter = Math.max(1, Math.min(100, expiresRaw))
  const sources = [...new Set((raw.sources as string[]).map((s) => s.trim()).filter(Boolean))]
  return {
    ok: true,
    data: {
      show: raw.show,
      category: raw.category as CardCategory,
      title: raw.title.trim(),
      say: raw.say.trim(),
      reason: raw.reason.trim(),
      evidence: [...new Set(evidence)],
      sources,
      expiresAfter,
    },
  }
}

export function parseLiveTickOutput(
  raw: unknown,
  validSeqs: ReadonlySet<number>,
  previousState: SalesCoachState,
): ParseResult<LiveTickModelOutput> {
  if (!isRecord(raw)) return { ok: false, error: 'output must be an object' }
  const card = parseLiveCardCandidate(raw.card)
  if (!card.ok) return card
  const state = sanitizeState(raw.state, validSeqs, previousState)
  return { ok: true, data: { state, card: card.data } }
}

/* ---------- Post-call report schema and parser ---------- */

const REPORT_POINT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string' },
    evidence: { type: 'array', items: { type: 'integer' } },
  },
  required: ['text', 'evidence'],
}

export const REPORT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    summary: { type: 'string' },
    strengths: { type: 'array', items: REPORT_POINT_JSON_SCHEMA },
    missed: { type: 'array', items: REPORT_POINT_JSON_SCHEMA },
    mustAsk: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          question: { type: 'string' },
          asked: { type: 'boolean' },
          evidence: { type: 'array', items: { type: 'integer' } },
        },
        required: ['question', 'asked', 'evidence'],
      },
    },
    nextTime: { type: 'array', items: REPORT_POINT_JSON_SCHEMA },
    openQuestions: { type: 'array', items: REPORT_POINT_JSON_SCHEMA },
    nextSteps: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string' },
          due: { type: ['string', 'null'] },
          evidence: { type: 'array', items: { type: 'integer' } },
        },
        required: ['text', 'due', 'evidence'],
      },
    },
    facts: { type: 'array', items: REPORT_POINT_JSON_SCHEMA },
  },
  required: ['summary', 'strengths', 'missed', 'mustAsk', 'nextTime', 'openQuestions', 'nextSteps', 'facts'],
}

export type TranscriptLine = {
  seq: number
  side: CoachSide
  name: string
  text: string
  /** Seconds from capture start when built from meeting@1 occurrence passages. */
  startSec?: number
}

function resolvePointEvidence(
  rawEvidence: unknown,
  bySeq: ReadonlyMap<number, TranscriptLine>,
): CoachPoint['evidence'] | null {
  const seqs = parseEvidenceNumbers(rawEvidence)
  if (!seqs || !seqs.length) return null
  const seen = new Set<number>()
  const resolved: CoachPoint['evidence'] = []
  for (const seq of seqs) {
    const line = bySeq.get(seq)
    if (!line) return null
    if (seen.has(seq)) continue
    seen.add(seq)
    resolved.push({ seq: line.seq, side: line.side, name: line.name, text: line.text })
    if (resolved.length >= 4) break
  }
  return resolved.length ? resolved : null
}

function parsePoints(raw: unknown, bySeq: ReadonlyMap<number, TranscriptLine>, max: number): CoachPoint[] {
  if (!Array.isArray(raw)) return []
  const out: CoachPoint[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.text !== 'string') continue
    const text = item.text.trim().slice(0, 600)
    if (!text) continue
    const evidence = resolvePointEvidence(item.evidence, bySeq)
    if (!evidence) continue
    out.push({ text, evidence })
    if (out.length >= max) break
  }
  return out
}

export function parseReportOutput(
  raw: unknown,
  lines: readonly TranscriptLine[],
  briefMustAsk: readonly string[],
): ParseResult<StoredCoachReport> {
  if (!isRecord(raw)) return { ok: false, error: 'report must be an object' }
  if (typeof raw.summary !== 'string') return { ok: false, error: 'report.summary must be a string' }
  const bySeq = new Map<number, TranscriptLine>(lines.map((l) => [l.seq, l]))

  const strengths = parsePoints(raw.strengths, bySeq, 8)
  const missed = parsePoints(raw.missed, bySeq, 8)
  const nextTime = parsePoints(raw.nextTime, bySeq, 6)
  const openQuestions = parsePoints(raw.openQuestions, bySeq, 10)

  const rawMustAsk = Array.isArray(raw.mustAsk) ? raw.mustAsk : []
  const mustAsk: StoredCoachReport['mustAsk'] = []
  for (const item of rawMustAsk) {
    if (!isRecord(item) || typeof item.question !== 'string' || typeof item.asked !== 'boolean') continue
    const question = item.question.trim().slice(0, 300)
    if (!question) continue
    const evidence = item.asked ? resolvePointEvidence(item.evidence, bySeq) : null
    mustAsk.push({
      question,
      asked: Boolean(item.asked && evidence),
      evidence: evidence ?? [],
    })
    if (mustAsk.length >= 30) break
  }
  if (!mustAsk.length && briefMustAsk.length) {
    for (const q of briefMustAsk.slice(0, 30)) {
      mustAsk.push({ question: q, asked: false, evidence: [] })
    }
  }

  const nextSteps: StoredReportNextStep[] = []
  if (Array.isArray(raw.nextSteps)) {
    for (const item of raw.nextSteps) {
      if (!isRecord(item) || typeof item.text !== 'string') continue
      const text = item.text.trim().slice(0, 300)
      if (!text) continue
      const evidence = resolvePointEvidence(item.evidence, bySeq)
      if (!evidence) continue
      const dueRaw = typeof item.due === 'string' ? item.due.trim() : null
      const due = dueRaw && ISO_DATE.test(dueRaw) ? dueRaw : null
      nextSteps.push({ text, due, evidence })
      if (nextSteps.length >= 15) break
    }
  }

  const facts: StoredReportFact[] = []
  if (Array.isArray(raw.facts)) {
    for (const item of raw.facts) {
      if (!isRecord(item) || typeof item.text !== 'string') continue
      const text = item.text.trim().slice(0, 500)
      if (!text) continue
      const evidence = resolvePointEvidence(item.evidence, bySeq)
      if (!evidence) continue
      facts.push({ text, evidence })
      if (facts.length >= 15) break
    }
  }

  return {
    ok: true,
    data: {
      summary: raw.summary.trim().slice(0, 2_000),
      strengths,
      missed,
      mustAsk,
      nextTime,
      openQuestions,
      nextSteps,
      facts,
    },
  }
}

/* ---------- meeting@1 occurrence passage mapping & bounding ---------- */

export type OccurrencePassage = MeetingOccurrence['passages'][number]

/**
 * Maps an occurrence passage speaker to a CoachSide for the coached person.
 * `media` returns `null` so screen-share/media audio is excluded from coaching lines.
 */
export function mapPassageSide(speaker: OccurrencePassage['speaker'], personId: string): CoachSide | null {
  if (speaker.kind === 'media') return null
  if (speaker.kind === 'guest' || speaker.kind === 'phone') return 'other'
  if (speaker.kind === 'member') {
    return speaker.id !== null && speaker.id === personId ? 'self' : 'team'
  }
  return 'unknown'
}

/**
 * Converts paged `meeting@1` occurrence passages into sequentially numbered `TranscriptLine`s.
 * Passage `start` times are seconds from the capture's start.
 */
export function passagesToTranscriptLines(
  passages: readonly OccurrencePassage[],
  personId: string,
): TranscriptLine[] {
  const out: TranscriptLine[] = []
  for (const p of passages) {
    const side = mapPassageSide(p.speaker, personId)
    if (side === null) continue
    const text = p.text.trim().slice(0, 1_000)
    if (!text) continue
    out.push({
      seq: out.length + 1,
      side,
      name: p.speaker.name.trim().slice(0, 160),
      text,
      startSec: Number.isFinite(p.start) && p.start >= 0 ? p.start : 0,
    })
  }
  return out
}

/** Keeps the newest transcript lines fitting within `maxChars` so post-call prompts stay bounded. */
export function boundTranscriptLines<T extends TranscriptLine>(lines: readonly T[], maxChars = 60_000): T[] {
  if (!lines.length) return []
  const kept: T[] = []
  let used = 0
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!
    const cost = line.name.length + line.text.length + 24
    if (kept.length > 0 && used + cost > maxChars) break
    kept.push(line)
    used += cost
  }
  kept.reverse()
  return kept
}
