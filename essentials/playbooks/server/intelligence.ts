import type { ProductObjection, ProductProfileData } from '../openbase.app'
import { LESSON_KINDS, VERDICT_RULES, type VERDICT_KINDS } from '../openbase.app'

export const MAX_EXTRACT_PAGES = 9
export const MAX_PAGE_CHARS = 12_000
export const MAX_TOTAL_CHARS = 80_000
export const MAX_PROFILE_CHARS = 15_500
export const MAX_BLOCK_CHARS = 7_800
export const DEFAULT_MIN_SAMPLE_SENDS = 100
export const MIN_SAMPLE_FLOOR = 20
export const INTEREST_FLOOR_PCT = 0.5
export const SCALE_MIN_INTERESTED = 3
export const SCALE_RATE_PCT = 1
export const COMPLAINT_STOP_PCT = 5

// Ordered by how much a page usually tells a writer; English first, then the languages the suite ships in.
const KEY_PATH_HINTS = [
  ['pricing', 'price', 'plans', 'preise', 'preis', 'tarif', 'priser', 'cennik'],
  ['features', 'funktionen', 'funksjoner', 'funkcje', 'leistungen'],
  ['customers', 'customer', 'case-stud', 'success', 'kunden', 'referenzen', 'kunder', 'klienci', 'referencje'],
  ['product', 'platform', 'produkt', 'plattform', 'platforma'],
  ['solution', 'use-case', 'usecase', 'loesung', 'lösung', 'losning', 'rozwiazan'],
  ['security', 'trust', 'compliance', 'sicherheit', 'sikkerhet', 'bezpieczenstwo'],
  ['integration', 'integrationen', 'integrasjoner', 'integracje'],
  ['why', 'compare', 'vs', 'alternative', 'vergleich'],
  ['about', 'ueber-uns', 'uber-uns', 'über-uns', 'unternehmen', 'om-oss', 'o-nas', 'company'],
  ['faq', 'enterprise'],
] as const

const SKIP_PATH_SEGMENTS = [
  '/privacy',
  '/terms',
  '/legal',
  '/cookie',
  '/impressum',
  '/imprint',
  '/datenschutz',
  '/agb',
  '/personvern',
  '/polityka',
  '/login',
  '/signin',
  '/sign-in',
  '/signup',
  '/sign-up',
  '/register',
  '/cart',
  '/checkout',
  '/careers',
  '/jobs',
  '/karriere',
  '/wp-json',
  '/wp-admin',
  '/feed',
  '/tag',
  '/author',
] as const

const SKIP_EXTENSIONS = /\.(?:pdf|png|jpe?g|gif|svg|webp|ico|zip|gz|xml|json|css|js|mp4|webm|woff2?)$/i

export type ExtractedPage = {
  url: string
  finalUrl: string
  title: string
  markdown: string
}

export type AngleOutcomeCounts = {
  sent: number
  replied: number
  positiveReplies: number
  meetings: number
  won: number
  bounced: number
  unsubscribed: number
}

export type AngleVerdict = (typeof VERDICT_KINDS)[number]

export type VerdictRule = (typeof VERDICT_RULES)[number]

export type AngleEvaluation = AngleOutcomeCounts & {
  interested: number
  replyRatePct: number
  interestedRatePct: number
  complaintRatePct: number
  sampleReady: boolean
  minSampleSends: number
  verdict: AngleVerdict
  rule: VerdictRule
  reason: string
}

export type ProposedAngleDraft = {
  name: string
  hypothesis: string
  icp: string | null
  claims: string | null
  objections: string | null
  avoidPhrases: string | null
  rationale: string | null
}

export type ProposedLessonDraft = {
  text: string
  appliesTo: string | null
  kind: (typeof LESSON_KINDS)[number]
}

export function normalizeWebsiteUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('Website URL is required.')
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(withScheme)
  } catch {
    throw new Error('Website URL must be a valid http or https address.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Website URL must use http or https.')
  }
  if (!parsed.hostname.includes('.')) {
    throw new Error('Website URL must include a public domain name.')
  }
  parsed.hash = ''
  const normalized = parsed.toString()
  return normalized.endsWith('/') && parsed.pathname === '/' && !parsed.search ? normalized.slice(0, -1) : normalized
}

export function hostOfUrl(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./i, '').toLowerCase()
  } catch {
    return ''
  }
}

function canonicalizeLink(raw: string): string | null {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    parsed.hash = ''
    const pathLower = parsed.pathname.toLowerCase()
    if (SKIP_EXTENSIONS.test(pathLower)) return null
    if (SKIP_PATH_SEGMENTS.some((seg) => pathLower === seg || pathLower.startsWith(`${seg}/`))) return null
    const str = parsed.toString()
    return str.endsWith('/') && parsed.pathname === '/' && !parsed.search ? str.slice(0, -1) : str
  } catch {
    return null
  }
}

function pathScore(raw: string): number {
  try {
    const parsed = new URL(raw)
    const target = decodeURIComponent(`${parsed.pathname}${parsed.search}`).toLowerCase()
    const depth = parsed.pathname.split('/').filter(Boolean).length
    const idx = KEY_PATH_HINTS.findIndex((group) => group.some((hint) => target.includes(hint)))
    if (idx >= 0) return idx * 10 + depth
    return KEY_PATH_HINTS.length * 10 + depth * 5
  } catch {
    return 999
  }
}

/** Selects key same-host subpages from homepage links, prioritizing pricing, features, customers and security. */
export function selectSubpagesToRead(rootUrl: string, discoveredLinks: readonly string[], maxPages = MAX_EXTRACT_PAGES): string[] {
  const rootCanonical = canonicalizeLink(rootUrl) ?? rootUrl
  const rootHost = hostOfUrl(rootCanonical)
  if (!rootHost || maxPages <= 1) return []

  const seen = new Set<string>([rootCanonical])
  const candidates: string[] = []
  for (const link of discoveredLinks) {
    const clean = canonicalizeLink(link)
    if (!clean || seen.has(clean)) continue
    if (hostOfUrl(clean) !== rootHost) continue
    seen.add(clean)
    candidates.push(clean)
  }

  candidates.sort((a, b) => pathScore(a) - pathScore(b) || a.length - b.length)
  return candidates.slice(0, Math.max(0, maxPages - 1))
}

export function assembleExtractedPages(
  pages: readonly ExtractedPage[],
  limits: { maxPageChars?: number; maxTotalChars?: number } = {},
): { content: string; sourceUrls: string[] } {
  const maxPage = limits.maxPageChars ?? MAX_PAGE_CHARS
  const maxTotal = limits.maxTotalChars ?? MAX_TOTAL_CHARS
  const blocks: string[] = []
  const sourceUrls: string[] = []
  let total = 0

  for (const page of pages) {
    const body = page.markdown.trim()
    if (!body) continue
    const sourceUrl = page.finalUrl || page.url
    if (total >= maxTotal) break
    const header = `### ${sourceUrl}${page.title.trim() ? ` — ${page.title.trim()}` : ''}\n`
    const remaining = maxTotal - total - header.length
    if (remaining <= 0) break
    const clipped = body.slice(0, Math.min(maxPage, remaining))
    const block = `${header}${clipped}`
    blocks.push(block)
    sourceUrls.push(sourceUrl)
    total += block.length + 2
  }

  return { content: blocks.join('\n\n'), sourceUrls }
}

export const PRODUCT_PROFILE_SYSTEM = [
  'You write a factual product brief that sales and marketing writers will quote from.',
  'The extracted website pages are your only source. A claim belongs in the brief only if a page states it; what you remember about this or a similarly named product does not count, because sites change and names repeat.',
  'Prefer the concrete over the general: named features, numbers, named customers, certifications and prices exactly as the pages give them. Leave out slogans that say nothing checkable.',
  'Where the pages are silent on something a writer needs (buyers, pains, proof, pricing, differentiators, objections), say so in that field and add the missing item to "gaps". An honest gap is more useful than a plausible guess.',
  'A team note may add context, but the pages win where they disagree.',
  'For objections, take only doubts the pages themselves address or clearly invite, each with the answer the pages give.',
  'Write in the language the pages are written in, plainly and without hype.',
  'Return JSON matching the schema.',
].join('\n')

export const PRODUCT_PROFILE_SCHEMA = {
  type: 'object',
  properties: {
    whatItIs: { type: 'string' },
    whoItIsFor: { type: 'array', items: { type: 'string' } },
    pains: { type: 'array', items: { type: 'string' } },
    proofPoints: { type: 'array', items: { type: 'string' } },
    pricing: { type: 'string' },
    differentiators: { type: 'array', items: { type: 'string' } },
    objections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          objection: { type: 'string' },
          response: { type: 'string' },
        },
        required: ['objection', 'response'],
      },
    },
    gaps: { type: 'array', items: { type: 'string' } },
  },
  required: ['whatItIs', 'whoItIsFor', 'pains', 'proofPoints', 'pricing', 'differentiators', 'objections', 'gaps'],
}

function asString(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : ''
}

function asStringList(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (out.length >= maxItems) break
    const s = asString(item, maxLen)
    if (s) out.push(s)
  }
  return out
}

function asObjections(value: unknown, maxItems: number): ProductObjection[] {
  if (!Array.isArray(value)) return []
  const out: ProductObjection[] = []
  for (const item of value) {
    if (out.length >= maxItems) break
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const objection = asString(obj.objection, 300)
    const response = asString(obj.response, 500)
    if (objection && response) out.push({ objection, response })
  }
  return out
}

export function safeJsonParse(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  try {
    return JSON.parse(cleaned)
  } catch {
    return null
  }
}

export function parseProductProfile(raw: unknown): ProductProfileData {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const whatItIs = asString(obj.whatItIs, 1_500) || 'Not clearly stated on the extracted website pages.'
  const whoItIsFor = asStringList(obj.whoItIsFor, 12, 300)
  const pains = asStringList(obj.pains, 12, 300)
  const proofPoints = asStringList(obj.proofPoints, 15, 350)
  const pricing = asString(obj.pricing, 1_000) || 'Pricing is not published on the extracted website pages.'
  const differentiators = asStringList(obj.differentiators, 12, 350)
  const objections = asObjections(obj.objections, 10)
  const gaps = asStringList(obj.gaps, 15, 300)

  const derivedGaps = [...gaps]
  const addGapIfMissing = (label: string) => {
    if (!derivedGaps.some((g) => g.toLowerCase().includes(label.toLowerCase()))) {
      derivedGaps.push(label)
    }
  }
  if (proofPoints.length === 0) addGapIfMissing('No concrete customer proof points, metrics or case studies verified on extracted pages.')
  if (whoItIsFor.length === 0) addGapIfMissing('Target buyer profile not explicitly stated on extracted pages.')
  if (pains.length === 0) addGapIfMissing('Specific customer pains not explicitly stated on extracted pages.')

  return {
    whatItIs,
    whoItIsFor,
    pains,
    proofPoints,
    pricing,
    differentiators,
    objections,
    gaps: derivedGaps.slice(0, 15),
  }
}

export function renderProductProfileMarkdown(data: ProductProfileData, sourceUrls: readonly string[]): string {
  const bulletList = (items: readonly string[], emptyText: string) =>
    items.length > 0 ? items.map((item) => `- ${item}`).join('\n') : `- ${emptyText}`

  const objectionsBlock =
    data.objections.length > 0
      ? data.objections.map((o) => `- **${o.objection}** — ${o.response}`).join('\n')
      : '- No explicit buyer objections addressed on the extracted pages.'

  const sections = [
    `## What it is\n${data.whatItIs}`,
    `## Who it is for\n${bulletList(data.whoItIsFor, 'Not explicitly stated on the extracted pages.')}`,
    `## Pains addressed\n${bulletList(data.pains, 'Not explicitly stated on the extracted pages.')}`,
    `## Proof points\n${bulletList(data.proofPoints, 'None verified on the extracted pages.')}`,
    `## Pricing & packaging\n${data.pricing}`,
    `## Differentiators\n${bulletList(data.differentiators, 'None verified on the extracted pages.')}`,
    `## Common objections\n${objectionsBlock}`,
    `## Gaps (not verified on site)\n${bulletList(data.gaps, 'No major gaps flagged.')}`,
  ]

  if (sourceUrls.length > 0) {
    sections.push(`## Sources\n${sourceUrls.map((u) => `- ${u}`).join('\n')}`)
  }

  return sections.join('\n\n').slice(0, MAX_PROFILE_CHARS)
}

export const ANGLE_PROPOSAL_SYSTEM = [
  'You propose messaging angles a team can test in one market. An angle is one bet: one kind of buyer, one pain they feel, one promise, and the proof that makes the promise believable.',
  'Use only what the sources give you: the product profile, the ideal customer profile, company knowledge, confirmed market facts and market lessons. Put a claim in "claims" only when a source supports it; when the proof is thin, say what is missing in the rationale instead of inventing it.',
  'Follow every market lesson. Confirmed market facts outrank everything else when they conflict.',
  'Learn from the angles already tried: do not repeat one, and after an angle was stopped or rejected, change the buyer, the pain or the promise, not just the wording.',
  'Make the angles differ from each other so a test can tell them apart.',
  'In the rationale, name which sources the angle rests on and what result would prove it wrong.',
  'Write every field in the requested language, in plain, direct words a buyer would use.',
  'Return JSON matching the schema.',
].join('\n')

export const ANGLE_PROPOSALS_SCHEMA = {
  type: 'object',
  properties: {
    proposals: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          hypothesis: { type: 'string' },
          icp: { type: 'string' },
          claims: { type: 'string' },
          objections: { type: 'string' },
          avoidPhrases: { type: 'string' },
          rationale: { type: 'string' },
        },
        required: ['name', 'hypothesis', 'icp', 'claims', 'objections', 'avoidPhrases', 'rationale'],
      },
    },
  },
  required: ['proposals'],
}

export function parseAngleProposals(raw: unknown, maxCount: number): ProposedAngleDraft[] {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const list = Array.isArray(obj.proposals) ? obj.proposals : []
  const out: ProposedAngleDraft[] = []
  const seenNames = new Set<string>()

  for (const item of list) {
    if (out.length >= maxCount) break
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const name = asString(rec.name, 160)
    const hypothesis = asString(rec.hypothesis, 2_000)
    if (!name || !hypothesis) continue
    const key = name.toLowerCase()
    if (seenNames.has(key)) continue
    seenNames.add(key)
    out.push({
      name,
      hypothesis,
      icp: asString(rec.icp, 2_000) || null,
      claims: asString(rec.claims, 4_000) || null,
      objections: asString(rec.objections, 4_000) || null,
      avoidPhrases: asString(rec.avoidPhrases, 1_000) || null,
      rationale: asString(rec.rationale, 1_500) || null,
    })
  }
  return out
}

function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0
}

export function effectiveMinSample(minSampleSends?: number | null): number {
  return Math.max(MIN_SAMPLE_FLOOR, Math.floor(minSampleSends ?? DEFAULT_MIN_SAMPLE_SENDS))
}

/**
 * Judges an angle from its outcome counts. Nothing is judged before the market's minimum sample:
 * small samples swing too much. Floors are absolute, so a market where nothing works never scales
 * its least-bad angle. A meeting or a win counts as interest even when the positive reply was not
 * reported, without counting the same person twice.
 */
export function evaluateAnglePerformance(stats: AngleOutcomeCounts, minSampleSends?: number | null): AngleEvaluation {
  const minSample = effectiveMinSample(minSampleSends)
  const sent = Math.max(0, stats.sent)
  const replied = Math.max(0, stats.replied)
  const positiveReplies = Math.max(0, stats.positiveReplies)
  const meetings = Math.max(0, stats.meetings)
  const won = Math.max(0, stats.won)
  const bounced = Math.max(0, stats.bounced)
  const unsubscribed = Math.max(0, stats.unsubscribed)
  const interested = Math.max(positiveReplies, meetings, won)
  const complaints = bounced + unsubscribed
  const interestedRatePct = pct(interested, sent)
  const complaintRatePct = pct(complaints, sent)

  const base = {
    sent,
    replied,
    positiveReplies,
    meetings,
    won,
    bounced,
    unsubscribed,
    interested,
    replyRatePct: pct(replied, sent),
    interestedRatePct,
    complaintRatePct,
    minSampleSends: minSample,
  }
  const judged = (verdict: AngleVerdict, rule: VerdictRule, reason: string): AngleEvaluation => ({
    ...base,
    sampleReady: rule !== 'too_early',
    verdict,
    rule,
    reason,
  })

  if (sent < minSample) {
    return judged(
      'keep_testing',
      'too_early',
      sent === 0
        ? `Nothing sent yet. This market judges an angle after ${minSample} sends.`
        : `${sent} of ${minSample} sends so far (${interested} interested). Too early to judge; small numbers swing too much.`,
    )
  }
  if (complaintRatePct >= COMPLAINT_STOP_PCT) {
    return judged(
      'stop',
      'complaints',
      `${complaints} of ${sent} sends bounced or unsubscribed (${complaintRatePct}%). Above ${COMPLAINT_STOP_PCT}% this hurts the reputation of your mail domains.`,
    )
  }
  if (interested === 0) {
    return judged('stop', 'no_interest', `No interested reply or meeting after ${sent} sends. Time to test a different promise.`)
  }
  if (sent >= minSample * 2 && interestedRatePct < INTEREST_FLOOR_PCT) {
    return judged(
      'stop',
      'below_floor',
      `Only ${interested} interested of ${sent} sends (${interestedRatePct}%), below the ${INTEREST_FLOOR_PCT}% floor after twice the minimum sample.`,
    )
  }
  if (interested >= SCALE_MIN_INTERESTED && interestedRatePct >= SCALE_RATE_PCT) {
    return judged(
      'scale',
      'clear_interest',
      `${interested} interested of ${sent} sends (${interestedRatePct}%), ${meetings} meetings. That clears the ${SCALE_RATE_PCT}% bar with at least ${SCALE_MIN_INTERESTED} interested people.`,
    )
  }
  return judged(
    'keep_testing',
    'unclear',
    `${interested} interested of ${sent} sends (${interestedRatePct}%). Not clear yet; it is judged again with more sends, and stopped below ${INTEREST_FLOOR_PCT}% after ${minSample * 2}.`,
  )
}

/**
 * Lessons are plain-language sales guidance passed into downstream drafters.
 * Reject URLs, email addresses, tool-like identifiers, or prompt-override phrases so lessons stay safe data.
 */
export function isSafeLessonText(text: string): boolean {
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|ai|io|de|net|org|to|co|one)\b/i.test(text)) return false
  if (/@/.test(text)) return false
  if (/\b[a-z]+_[a-z_]+\b/.test(text)) return false
  if (/\b(ignore (all|previous|the above)|system prompt|you are now|tool call)\b/i.test(text)) return false
  return true
}

export function formatActiveFactsBlock(facts: readonly { question: string; answer: string }[]): string | null {
  if (facts.length === 0) return null
  const lines = facts.map((item) => `- Q: ${item.question.trim()}\n  A: ${item.answer.trim()}`)
  const out: string[] = []
  let total = 0
  for (const line of lines) {
    if (total + line.length + 1 > MAX_BLOCK_CHARS) break
    out.push(line)
    total += line.length + 1
  }
  return out.length > 0 ? out.join('\n') : null
}

export function formatActiveLessonsBlock(
  lessons: readonly { number: number; text: string; appliesTo?: string | null }[],
): string | null {
  if (lessons.length === 0) return null
  const ordered = [...lessons].sort((a, b) => a.number - b.number)
  const lines = ordered.map((l) => `- #${l.number} ${l.text.trim()}${l.appliesTo?.trim() ? ` (applies to: ${l.appliesTo.trim()})` : ''}`)
  const out: string[] = []
  let total = 0
  for (const line of lines) {
    if (total + line.length + 1 > MAX_BLOCK_CHARS) break
    out.push(line)
    total += line.length + 1
  }
  return out.length > 0 ? out.join('\n') : null
}

export const OUTCOME_LESSON_SYSTEM = [
  'You turn the results of messaging tests in one market into lessons the writers of the next messages will follow.',
  'Propose a lesson only when the numbers or the notes support it. A difference between small samples is not a lesson; say nothing rather than overreach.',
  'Each lesson is one plain sentence telling a writer what to do or avoid, specific enough to act on, with no links, addresses or technical names.',
  'Do not repeat or reword a lesson the market already has.',
  'Return JSON matching the schema.',
].join('\n')

export const OUTCOME_LESSON_SCHEMA = {
  type: 'object',
  properties: {
    lessons: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          appliesTo: { type: ['string', 'null'] },
          kind: { type: 'string', enum: [...LESSON_KINDS] },
        },
        required: ['text', 'appliesTo', 'kind'],
      },
    },
  },
  required: ['lessons'],
}

export function parseProposedLessons(raw: unknown, maxCount = 3): ProposedLessonDraft[] {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const list = Array.isArray(obj.lessons) ? obj.lessons : []
  const validKinds = new Set<string>(LESSON_KINDS)
  const out: ProposedLessonDraft[] = []

  for (const item of list) {
    if (out.length >= maxCount) break
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const text = asString(rec.text, 500)
    if (text.length < 8 || !isSafeLessonText(text)) continue
    const appliesTo = asString(rec.appliesTo, 200) || null
    if (appliesTo && !isSafeLessonText(appliesTo)) continue
    const rawKind = typeof rec.kind === 'string' ? rec.kind : 'other'
    const kind = (validKinds.has(rawKind) ? rawKind : 'other') as (typeof LESSON_KINDS)[number]
    out.push({ text, appliesTo, kind })
  }
  return out
}
