import type { CoachContextItem } from '../coach.collections'
import type { CardCategory, CoachWarning } from '../shared/coach'
import { parseLiveCardCandidate, type LiveCardCandidate } from './schemas'

export type GateSuppressReason =
  | 'schema_invalid'
  | 'model_declined'
  | 'too_long'
  | 'no_evidence'
  | 'unknown_evidence'
  | 'unknown_context'
  | 'stale_context'
  | 'unapproved_fact'
  | 'duplicate'
  | 'stale_state'

export type GateShownCard = {
  category: CardCategory
  title: string
  say: string
}

export type GateInput = {
  candidate: unknown
  existingSeqs: ReadonlySet<number>
  context: readonly CoachContextItem[]
  recentShown: readonly GateShownCard[]
  staleState?: boolean
}

export type GateResult =
  | { decision: 'shown'; reason: null; card: LiveCardCandidate }
  | { decision: 'suppressed'; reason: GateSuppressReason; card: LiveCardCandidate | null }

const MAX_SAY_CHARS = 220
const MAX_TITLE_CHARS = 70
const MAX_REASON_CHARS = 240
const MAX_SAY_SENTENCES = 2
const DUPLICATE_JACCARD_THRESHOLD = 0.6

/** Splits text into sentences without breaking on abbreviations, decimals, or dates. */
export function splitSentences(text: string): string[] {
  const result: string[] = []
  for (const paragraph of text.split(/\n\s*\n/)) {
    const protectedDots = new Set<number>()
    const patterns = [
      /\b(?:d\s*\.\s*h\.|z\s*\.\s*B\.|u\s*\.\s*a\.|bzw\.|ca\.|Nr\.|Dr\.|Prof\.|inkl\.|ggf\.|etc\.|e\s*\.\s*g\.|i\s*\.\s*e\.|vs\.|Mr\.|Mrs\.|Ms\.)/gi,
      /\b\d{1,2}\.\d{1,2}\.(?:\d{2,4})?/g,
      /\d[.,]\d/g,
    ]
    for (const pattern of patterns) {
      for (const match of paragraph.matchAll(pattern)) {
        for (let i = 0; i < match[0].length; i++) {
          if (match[0][i] === '.') protectedDots.add(match.index! + i)
        }
      }
    }
    let start = 0
    for (let i = 0; i < paragraph.length; i++) {
      if (!/[.!?]/.test(paragraph[i]!) || protectedDots.has(i)) continue
      let end = i + 1
      while (end < paragraph.length && /[.!?"'“”’»)]/.test(paragraph[end]!)) end++
      if (end < paragraph.length && !/\s/.test(paragraph[end]!)) continue
      const slice = paragraph.slice(start, end).trim()
      if (slice) result.push(slice)
      start = end
      i = end - 1
    }
    const rest = paragraph.slice(start).trim()
    if (rest) result.push(rest)
  }
  return result
}

export function tokenJaccard(a: string, b: string): number {
  const tokens = (s: string) => new Set(s.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
  const aa = tokens(a)
  const bb = tokens(b)
  const union = new Set([...aa, ...bb])
  if (!union.size) return 1
  let shared = 0
  for (const t of aa) if (bb.has(t)) shared++
  return shared / union.size
}

const cardText = (c: { title: string; say: string }) => `${c.title} ${c.say}`

/** Detects currency amounts and monthly price expressions while keeping ordinary counts safe. */
export function containsMoney(text: string): boolean {
  const num = String.raw`\d+(?:[.,]\d+)*(?:[,.]-)?`
  const countUnit = String.raw`(?:Minuten|Prozent|Mitglieder|Anfragen|Kunden|Kontakte|Anrufe|Leads|Termine|Stunden|Sekunden|Personen|Mitarbeiter|minutes|percent|members|requests|customers|contacts|calls|hours|seconds|people|users|seats)`
  const currency = String.raw`(?:€|EUR\b|Euro\b|USD\b|\$|CHF\b|GBP\b|£|PLN\b|zł\b|NOK\b|kr\b)`
  const recurring = String.raw`(?:all[- ]in|im Monat|pro Monat|monatlich|per month|a month|monthly|\/\s*mo\b|\/\s*Monat\b)`
  return (
    new RegExp(
      String.raw`(?:${currency}\s*${num}|\b${num}\s*${currency}|\b${num}\s*${recurring}|\b${recurring}\s*${num}\b(?!\d|[.,]\d)(?!\s*${countUnit}\b))`,
      'i',
    ).test(text) ||
    new RegExp(String.raw`\b\d{1,3}(?:\.\d{3})+(?:,\d{2})?\b(?!\d|[.,]\d)(?!\s*${countUnit}\b)`, 'i').test(text)
  )
}

function clamp(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max - 1).trimEnd()}…`
}

/**
 * Pure coaching card gate.
 * Rate/cool-down/budget checks run before the model call; the gate decides whether a candidate card may be shown.
 */
export function gate(input: GateInput): GateResult {
  const suppress = (reason: GateSuppressReason, card: LiveCardCandidate | null = null): GateResult => ({
    decision: 'suppressed',
    reason,
    card,
  })

  const parsed = parseLiveCardCandidate(input.candidate)
  if (!parsed.ok) return suppress('schema_invalid')

  const raw = parsed.data
  const card: LiveCardCandidate = {
    ...raw,
    title: clamp(raw.title, MAX_TITLE_CHARS),
    reason: clamp(raw.reason, MAX_REASON_CHARS),
  }

  if (!card.show) return suppress('model_declined', card)
  if (!card.title || !card.say) return suppress('schema_invalid', card)
  if (card.say.length > MAX_SAY_CHARS || splitSentences(card.say).length > MAX_SAY_SENTENCES) {
    return suppress('too_long', card)
  }
  if (!card.evidence.length) return suppress('no_evidence', card)
  if (card.evidence.some((seq) => !input.existingSeqs.has(seq))) {
    return suppress('unknown_evidence', card)
  }

  const byId = new Map(input.context.map((item) => [item.id, item]))
  const cited: CoachContextItem[] = []
  for (const id of card.sources) {
    const item = byId.get(id)
    if (!item) return suppress('unknown_context', card)
    cited.push(item)
  }

  if (cited.some((item) => item.status === 'stale')) {
    return suppress('stale_context', card)
  }

  // Only `approved` or `brief` sources may back pricing or product facts; `research` sources are unapproved.
  const isPricingOrMoney = card.category === 'pricing' || containsMoney(cardText(card))
  const hasResearchSource = cited.some((item) => item.status === 'research')
  const hasApprovedOrBrief = cited.some((item) => item.status === 'approved' || item.status === 'brief')
  if (hasResearchSource || (isPricingOrMoney && !hasApprovedOrBrief)) {
    return suppress('unapproved_fact', card)
  }

  if (input.staleState) return suppress('stale_state', card)

  const lastThree = input.recentShown.slice(-3)
  const normSay = card.say.trim().toLocaleLowerCase()
  const isDup = lastThree.some(
    (prev) =>
      prev.say.trim().toLocaleLowerCase() === normSay ||
      (prev.category === card.category && tokenJaccard(cardText(prev), cardText(card)) >= DUPLICATE_JACCARD_THRESHOLD),
  )
  if (isDup) return suppress('duplicate', card)

  return { decision: 'shown', reason: null, card }
}

/* ---------- Heuristic conflict detection between brief facts and approved facts ---------- */

const MONEY_PATTERN = /(?:€|EUR|USD|\$|CHF|GBP|£|PLN|zł|NOK|kr)\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*(?:€|EUR|Euro|USD|\$|CHF|GBP|£|PLN|zł|NOK|kr)\b/gi
const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'per', 'month', 'year', 'from', 'that', 'this', 'are', 'our', 'your',
  'der', 'die', 'das', 'und', 'für', 'mit', 'pro', 'monat', 'jahr', 'von', 'ist', 'sind', 'bei', 'oder',
  'dla', 'oraz', 'jest', 'przez', 'miesiąc', 'rok', 'med', 'for', 'eller', 'måned', 'år', 'eur', 'usd', 'chf', 'gbp', 'pln', 'nok',
])

function extractMoneyValues(line: string): number[] {
  const vals: number[] = []
  for (const m of line.matchAll(MONEY_PATTERN)) {
    const raw = (m[1] ?? m[2] ?? '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')
    const n = Number(raw)
    if (Number.isFinite(n) && n > 0) vals.push(n)
  }
  return vals
}

function topicTokens(line: string): string[] {
  const words = line.toLocaleLowerCase().match(/[\p{L}]{3,}/gu) ?? []
  return [...new Set(words.filter((w) => !STOPWORDS.has(w)))]
}

/**
 * Flags obvious numeric/price conflicts between team brief facts and approved market facts.
 * The brief wins; conflicts become non-blocking warnings shown at start and in the panel.
 */
export function detectBriefConflicts(briefFacts: string, approvedFacts: string): CoachWarning[] {
  if (!briefFacts.trim() || !approvedFacts.trim()) return []
  const briefLines = briefFacts.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const approvedLines = approvedFacts.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const warnings: CoachWarning[] = []
  const seenTopics = new Set<string>()

  for (const bLine of briefLines) {
    const bAmounts = extractMoneyValues(bLine)
    if (!bAmounts.length) continue
    const bTokens = topicTokens(bLine)
    if (!bTokens.length) continue

    for (const aLine of approvedLines) {
      const aAmounts = extractMoneyValues(aLine)
      if (!aAmounts.length) continue
      const aTokens = new Set(topicTokens(aLine))
      const shared = bTokens.find((t) => aTokens.has(t))
      if (!shared) continue

      const overlapAmount = bAmounts.some((bv) => aAmounts.some((av) => Math.abs(bv - av) < 0.01))
      if (overlapAmount) continue

      if (seenTopics.has(shared)) continue
      seenTopics.add(shared)
      warnings.push({
        kind: 'conflict',
        topic: shared,
        brief: bLine.slice(0, 200),
        approved: aLine.slice(0, 200),
      })
      if (warnings.length >= 5) return warnings
    }
  }
  return warnings
}
