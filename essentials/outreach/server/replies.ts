import type { RecordOf } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import {
  INBOUND_CATEGORIES,
  INBOUND_SENTIMENTS,
  MODEL,
  type enrollments,
  type inboundReceipts,
  type mailboxes,
  type sequences,
} from '../openbase.app'
import {
  fetchDefaultDealPipelineStage,
  recordPersonEmailObjection,
  resolveLegacyLead,
  throwHoldersMissingForCurrentWorkspace,
} from './crm-migration'
import {
  angleFromRecord,
  extractAllowedLinks,
  fetchLeadDossier,
  fetchMarketBriefing,
  generateReplyDraft,
  isReviewedAngleState,
  type ReplyNextStep,
} from './drafter'
import { NOTE, noticeFields, notices } from './notices'
import { DAY_MS, nextWindowOpen, normalizeTimeZone, resolveBusinessWindow } from './scheduler'
import { callContract, errorText, normalizeEmail, readRecord, safeJsonParse, safeKey, sha256Hex, str, type Ctx } from './shared'

export type InboundCategory = (typeof INBOUND_CATEGORIES)[number]
export type InboundSentiment = (typeof INBOUND_SENTIMENTS)[number]
export type BounceSeverity = 'hard' | 'soft' | 'blocked'
export type ReceiptRow = RecordOf<typeof inboundReceipts>
type EnrollmentRow = RecordOf<typeof enrollments>
type MailboxRow = RecordOf<typeof mailboxes>
type SequenceRow = RecordOf<typeof sequences>

export type NormalizedInboundMessage = {
  source: 'poll' | 'workspace_mail' | 'manual'
  mailboxKey: string
  mailboxRecordId: string | null
  mailboxOwner: string | null
  senderName: string | null
  senderSignature: string | null
  threadId: string | null
  /** RFC 5322 Message-ID when available; null/undefined when the email carried none. */
  rfcMessageId?: string | null
  /** Provider-specific message id (Gmail id, Graph id, workspace folder:uid) stored separately from canonical identity. */
  providerMessageId?: string | null
  /** Legacy field accepted by callers; treated as rfcMessageId only when rfcMessageId is omitted and it looks like an RFC Message-ID. */
  messageId?: string | null
  inReplyTo?: string | null
  references?: string[]
  dateHeader?: string | null
  hasDsnAttachment?: boolean
  fromEmail: string
  subject: string
  bodyText: string
  /** True when bodyText is a flattened preview (Gmail snippet / Graph bodyPreview) without quote boundaries. */
  bodyIsPreview?: boolean
  /** True when this inbound mail matched a valid per-send List-Unsubscribe mailto token from the send's recipient. */
  matchedByUnsubscribeToken?: boolean
  headers?: Record<string, string>
  receivedAt: string | null
}

export type RuleClassification = {
  isSelfSend: boolean
  isAutoReplyHeader: boolean
  isStructuredDsn: boolean
  dsnRecipients: string[]
  isBounce: boolean
  bounceSeverity: BounceSeverity | null
  isRuleUnsubscribe: boolean
  isAmbiguousPreviewOptOut: boolean
  fallbackCategory: InboundCategory
  fallbackSentiment: InboundSentiment | null
  fallbackReason: string
}

export type FinalClassification = {
  category: InboundCategory
  sentiment: InboundSentiment | null
  confidence: number | null
  bounceSeverity: BounceSeverity | null
  reason: string
  summary: string
  returnDate: string | null
  unansweredQuestion: string | null
  needsHumanReview: boolean
  reviewReason: string | null
}

export type InboundHandleResult = {
  handled: boolean
  unmatched?: boolean
  duplicate?: boolean
  receiptId?: string
  receiptKey?: string
  category?: InboundCategory | null
  sentiment?: InboundSentiment | null
  nextStep?: ReplyNextStep | null
  dealId?: string | null
  proposalId?: string | null
  needsHumanReview?: boolean
}

const ACTIVE_ENROLLMENT_STATUSES = ['enrolled', 'drafted'] as const
const AUTO_REPLY_PAUSE_DAYS = 4
const HUMAN_REVIEW_HOLD_DAYS = 7
const MAX_RETURN_DATE_DAYS = 180
export const RECEIPT_LEASE_MS = 5 * 60_000
export const HIGH_CONFIDENCE_UNSUBSCRIBE = 0.85

const DAEMON_RE = /mailer-daemon|postmaster|^<>$/i
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi
const UNSUBSCRIBE_TOKEN_RE = /\bob_[0-9a-f]{16,32}\b/gi

const SENDER_BLOCK_PATTERNS: RegExp[] = [
  /reject(?:ed)? due to policy restrictions?/i,
  /blocked using (?:spamhaus|surbl|uribl|barracuda|spamcop|sorbs)/i,
  /\b(?:listed|blocked|blacklisted|blocklisted) (?:on|in|at|by) (?:the )?(?:spamhaus|surbl|uribl|barracuda|spamcop|sorbs)/i,
  /spamhaus\.org\/(?:query|lookup)/i,
  /^Status:[ \t]*5\.7\.\d+(?=[ \t\r\n]|$)/im,
  /\b5\.7\.\d+\b[^\n]{0,80}\bspam\b/i,
]

const QUOTED_ORIGINAL_RE =
  /^(?:-{2,}[ \t]*(?:original message|ursprüngliche nachricht)|content-type:[ \t]*(?:message\/rfc822|text\/rfc822-headers))/im

const IMPERATIVE_NO_CONTACT_RE =
  /\b(?:(?:do\s+not|don't|never)\s+(?:contact|email|e-mail|message|write)|stop\s+(?:emailing|e-mailing|sending|contacting|writing)|(?:nicht\s+mehr|nie\s+(?:wieder|mehr))\s+(?:kontaktieren|anschreiben|schreiben)|(?:kontaktieren|anschreiben)\s+sie\s+mich\s+(?:nicht\s+mehr|nie\s+(?:wieder|mehr))|schreiben\s+sie\s+mir\s+(?:nicht\s+mehr|nie\s+(?:wieder|mehr))|keine\s+weiteren\s+(?:e-?mails?|nachrichten)|nie\s+pisz|ikke\s+kontakt)\b/i

const OPT_OUT_VERB_RE =
  /\b(?:unsubscribe(?:\s+me)?|opt[- ]?out|remove\s+me|take\s+me\s+off|abmelden|austragen|abbestellen|avslutt|wypisz(?:\s+mnie)?)\b/i

const NEGATION_BEFORE_RE =
  /\b(?:not|n't|never|no|didn't|did\s+not|don't|do\s+not|wasn't|was\s+not|weren't|wouldn't|won't|cannot|can't|neither|without|no\s+need\s+to|accidentally|by\s+mistake|mistakenly|nicht(?!\s+mehr)|nie|ikke)\b/i

const NEGATION_BEFORE_IMPERATIVE_RE =
  /\b(?:didn't\s+(?:say|ask|mean)|did\s+not\s+(?:say|ask|mean)|never\s+(?:said|asked)|don't\s+stop|do\s+not\s+stop|not\s+asking\s+you\s+to)\b/i

const KEEP_SUBSCRIBED_RE =
  /\b(?:keep\s+me(?:\s+(?:on|in|subscribed|updated|posted))?|leave\s+me\s+on|stay\s+(?:on\s+the\s+list|subscribed)|don't\s+take\s+me\s+off|do\s+not\s+take\s+me\s+off|behalt(?:en\s+sie)?\s+mich\s+(?:auf|in))\b/i

const QUOTED_INSTRUCTION_BEFORE_RE = /(?:reply|respond|antworten\s+sie|svar|odpowiedz)\s+(?:with\s+|mit\s+)?["']?$/i

const FLATTENED_QUOTE_CLUE_RE =
  /(?:\s--\s|\s--$|(?:^|\s)>|\bon\s+.{3,100}\s+wrote:|\bam\s+.{3,100}\s+schrieb\b|\b(?:original message|forwarded message|ursprüngliche nachricht|weitergeleitete nachricht|sent from my|get outlook for|gesendet von meinem|not relevant\?|kein interesse\?|ikke aktuelt\?|nie jest to dla ciebie\?|to unsubscribe from|you are receiving this)\b|\b(?:from|sent|date|subject|von|gesendet|betreff):\s)/i

const NON_OPT_OUT_NOUN_AFTER_RE = /^\s+(?:rate|rates|metric|metrics|analytics|feature|flow|button|header|page|setting|settings|count|stats|statistics)\b/i
const ACCIDENTAL_AFTER_RE = /^\s*(?:me\s+)?(?:by\s+mistake|accidentally|on\s+accident)\b/i

const OOO_SUBJECT_MARKERS = [
  'out of office',
  'out-of-office',
  'ooo',
  'auto-reply',
  'auto reply',
  'autoreply',
  'automatic reply',
  'vacation',
  'on holiday',
  'on leave',
  'abwesenheit',
  'urlaub',
  'außer haus',
  'ausser haus',
  'automatische antwort',
  'fravær',
  'nieobecny',
]

const OOO_BODY_MARKERS = [
  'i am out of office',
  "i'm out of office",
  'i am currently out',
  "i'm currently out",
  'i am on vacation',
  'will be out of office',
  'on annual leave',
  'limited access to email',
  'bin im urlaub',
  'außer haus',
  'ausser haus',
  'bin abwesend',
  'derzeit nicht erreichbar',
  'wieder erreichbar ab',
  'nicht im büro',
]

const OBJECTION_MARKERS = [
  'not interested',
  'no thanks',
  'no thank you',
  'not a fit',
  'not a good fit',
  'wrong person',
  'wrong contact',
  'we already have',
  'no budget',
  'kein interesse',
  'nicht interessiert',
  'falsche person',
  'kein bedarf',
]

const POSITIVE_MARKERS = [
  'sounds interesting',
  'interested',
  'tell me more',
  'happy to chat',
  "let's schedule",
  'book a call',
  'book a meeting',
  'when works for you',
  'klingt interessant',
  'gerne mehr erfahren',
  'gerne einen termin',
  'lassen sie uns sprechen',
]

const CLASSIFIER_SYSTEM = [
  'You classify a single inbound email that arrived in an outreach mailbox into exactly one category, assign sentiment only for genuine human replies, and report your confidence.',
  '',
  'Categories:',
  '- "human_reply": a real person wrote this message back (interested, asking a question, forwarding internally, declining, saying wrong contact, etc.).',
  '- "auto_reply": an automated out-of-office, absence responder, automated ticket acknowledgement, or automated address-change responder.',
  '- "bounce": a delivery failure, non-delivery report, mailbox-full notice, or rejected-recipient notice.',
  '- "unsubscribe": an explicit request to opt out, be removed, or stop receiving outreach.',
  '- "notification": a system, security, login, billing, calendar, or marketing message that is not a person replying to outreach.',
  '',
  'Sentiment (ONLY when category is "human_reply", otherwise null):',
  '- "positive": shows interest, willingness to talk or evaluate, or asks to move forward.',
  '- "neutral": clarifying question, acknowledgement, internal forward, or timing request.',
  '- "negative": declines, expresses lack of interest, rejection, annoyance, or states wrong fit/contact.',
  '',
  'Return strict JSON:',
  '{ "category": "human_reply" | "auto_reply" | "bounce" | "unsubscribe" | "notification", "sentiment": "positive" | "neutral" | "negative" | null, "confidence": number, "reason": string, "summary": string, "returnDate": string | null, "unansweredQuestion": string | null }',
  '- "confidence": number between 0 and 1 reflecting your certainty in the category.',
  '- "reason": one concise sentence explaining why this category and sentiment apply.',
  '- "summary": concise factual summary of the message.',
  '- "returnDate": YYYY-MM-DD only when category is "auto_reply" and a concrete return date is stated; otherwise null.',
  '- "unansweredQuestion": only when a human reply asks a specific factual, technical, security, or commercial question needing an authoritative company answer; otherwise null.',
].join('\n')

export function normalizeMessageId(raw: string): string {
  return raw.trim().replace(/^<+/, '').replace(/>+$/, '').replace(/\s+/g, '').toLowerCase()
}

export function looksLikeRfcMessageId(raw: string | null | undefined): boolean {
  if (!raw) return false
  const cleaned = normalizeMessageId(raw)
  return cleaned.includes('@') && cleaned.length >= 3 && !cleaned.includes(' ')
}

function normalizeDateForHash(dateHeader: string | null | undefined, receivedAt: string | null | undefined): string {
  const raw = dateHeader?.trim() || receivedAt?.trim() || ''
  if (!raw) return ''
  const ms = Date.parse(raw)
  if (Number.isFinite(ms)) return `${new Date(ms).toISOString().slice(0, 19)}Z`
  return raw.toLowerCase()
}

/**
 * Provider-independent canonical receipt identity:
 * - Normalized RFC 5322 Message-ID whenever present (independent of Gmail/Graph/IMAP threadId and provider message id).
 * - Fallback SHA-256 hash of `from + date + subject + first body bytes` ONLY when no RFC Message-ID is present.
 */
export function buildCanonicalReceiptIdentity(params: {
  mailboxKey: string
  rfcMessageId?: string | null
  fromEmail: string
  dateHeader?: string | null
  receivedAt?: string | null
  subject: string
  bodyText: string
}): { receiptKey: string; messageId: string; rfcMessageId: string | null } {
  const mbx = normalizeEmail(params.mailboxKey)
  const normRfc = params.rfcMessageId ? normalizeMessageId(params.rfcMessageId) : ''
  if (normRfc) {
    const idPart = normRfc.length > 90 ? `h:${sha256Hex(normRfc).slice(0, 32)}` : normRfc
    let key = `${mbx}|msgid:${idPart}`
    if (key.length > 140) {
      key = `${mbx.slice(0, 60)}|msgid:${sha256Hex(`${mbx}|${normRfc}`).slice(0, 32)}`
    }
    return {
      receiptKey: key,
      messageId: normRfc.slice(0, 200),
      rfcMessageId: normRfc.slice(0, 200),
    }
  }

  const from = normalizeEmail(params.fromEmail)
  const date = normalizeDateForHash(params.dateHeader, params.receivedAt)
  const subject = params.subject.trim().replace(/\s+/g, ' ').toLowerCase()
  const encoder = new TextEncoder()
  const prefix = encoder.encode(`${from}\n${date}\n${subject}\n`)
  const firstBodyBytes = encoder.encode(params.bodyText.replace(/\r\n?/g, '\n').trim()).slice(0, 256)
  const combined = new Uint8Array(prefix.length + firstBodyBytes.length)
  combined.set(prefix, 0)
  combined.set(firstBodyBytes, prefix.length)
  const digest = sha256Hex(combined).slice(0, 32)
  const key = `${mbx.slice(0, 90)}|hash:${digest}`
  return {
    receiptKey: key,
    messageId: `hash:${digest}`,
    rfcMessageId: null,
  }
}

export function resolveMessageIds(msg: Pick<NormalizedInboundMessage, 'rfcMessageId' | 'providerMessageId' | 'messageId' | 'headers'>): {
  rfcMessageId: string | null
  providerMessageId: string | null
} {
  const headerMid = readHeader(msg.headers, 'message-id')
  const rawRfc =
    (msg.rfcMessageId && msg.rfcMessageId.trim()) ||
    (headerMid && headerMid.trim()) ||
    (looksLikeRfcMessageId(msg.messageId) ? msg.messageId!.trim() : '')
  const rfcMessageId = rawRfc ? normalizeMessageId(rawRfc) : null
  const providerMessageId =
    (msg.providerMessageId && msg.providerMessageId.trim()) ||
    (msg.messageId && msg.messageId.trim() && !looksLikeRfcMessageId(msg.messageId) ? msg.messageId.trim() : null)
  return { rfcMessageId, providerMessageId }
}

export function buildInboundReceiptKey(
  msg: Pick<NormalizedInboundMessage, 'mailboxKey' | 'rfcMessageId' | 'messageId' | 'headers' | 'fromEmail' | 'dateHeader' | 'receivedAt' | 'subject' | 'bodyText'>,
): string {
  const { rfcMessageId } = resolveMessageIds(msg)
  return buildCanonicalReceiptIdentity({
    mailboxKey: msg.mailboxKey,
    rfcMessageId,
    fromEmail: msg.fromEmail,
    dateHeader: msg.dateHeader ?? readHeader(msg.headers, 'date'),
    receivedAt: msg.receivedAt,
    subject: msg.subject,
    bodyText: msg.bodyText,
  }).receiptKey
}

/**
 * Strips quoted reply history, email signatures, forwarded message blocks, and
 * boilerplate footers so only newly authored text reaches the rule layer and classifier.
 */
export function stripQuotedText(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const kept: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const trimmed = line.trim()
    const lower = trimmed.toLowerCase()

    // RFC 3676 signature delimiter (`--` / `-- `) or horizontal separator lines.
    if (/^--\s*$/.test(line) || /^_{6,}\s*$/.test(trimmed) || /^-{6,}\s*$/.test(trimmed) || /^={6,}\s*$/.test(trimmed)) {
      break
    }

    // Mobile / client auto-signatures and confidentiality/unsubscribe footers.
    if (
      /^(?:sent from my|get outlook for|gesendet von meinem|von meinem .+ gesendet|wysłane z|sendt fra)\b/i.test(trimmed) ||
      /^(?:this e-?mail and any attachments|confidentiality notice|to unsubscribe from|you are receiving this (?:e-?mail|message) because)/i.test(trimmed)
    ) {
      break
    }

    // Forwarded / original message banners and localized quote attributions.
    if (
      /^on .{3,160} wrote:\s*$/i.test(trimmed) ||
      /^am .{3,160} schrieb .{1,120}:?\s*$/i.test(trimmed) ||
      /^den .{3,160} skrev .{1,120}:?\s*$/i.test(trimmed) ||
      /^dnia .{3,160} napisał(?:\(a\))?.{0,120}:?\s*$/i.test(trimmed) ||
      /^-{2,}\s*(?:original message|ursprüngliche nachricht|forwarded message|weitergeleitete nachricht|opprinnelig melding|wiadomość oryginalna)\s*-{0,}/i.test(trimmed) ||
      /^(?:begin forwarded message|anfang der weitergeleiteten nachricht|weitergeleitete nachricht):\s*$/i.test(trimmed) ||
      lower.startsWith('from: ') ||
      lower.startsWith('von: ')
    ) {
      break
    }

    // Wrapped two-line "On <date>, <name>\nwrote:" quote headers.
    if (/^on .{3,120}$/i.test(trimmed)) {
      const next = (lines[i + 1] ?? '').trim()
      if (/wrote:\s*$/i.test(next)) break
    }

    // Embedded header block ("Sent:"/"Date:" followed by "To:"/"Subject:").
    if (/^(?:sent|date|gesendet|datum):\s+.+/i.test(trimmed)) {
      const next = (lines[i + 1] ?? '').trim()
      if (/^(?:to|an|subject|betreff|from|von):\s+/i.test(next)) break
    }

    if (trimmed.startsWith('>')) continue
    kept.push(line)
  }
  return kept.join('\n').trim()
}

export function normalizeOptOutText(text: string): string {
  return text.replace(/[\u2018\u2019\u201B\u02BC\u2032]/g, "'").replace(/\u00A0/g, ' ')
}

export function extractUnsubscribeTokens(subject: string, bodyText: string): string[] {
  const tokens = new Set<string>()
  for (const src of [subject, bodyText.slice(0, 4_000)]) {
    for (const m of src.matchAll(UNSUBSCRIBE_TOKEN_RE)) {
      tokens.add(m[0]!.toLowerCase())
      if (tokens.size >= 10) return [...tokens]
    }
  }
  return [...tokens]
}

function clauseHasExplicitOptOut(clause: string): boolean {
  const trimmed = normalizeOptOutText(clause).trim()
  if (!trimmed) return false
  if (KEEP_SUBSCRIBED_RE.test(trimmed)) return false
  if (/^(?:stop|unsubscribe|opt[- ]?out|abmelden|austragen|abbestellen|avslutt|wypisz)\s*$/i.test(trimmed)) {
    return true
  }

  const impMatch = IMPERATIVE_NO_CONTACT_RE.exec(trimmed)
  if (impMatch) {
    const before = trimmed.slice(0, impMatch.index)
    if (!NEGATION_BEFORE_IMPERATIVE_RE.test(before)) return true
  }

  const verbRe = new RegExp(OPT_OUT_VERB_RE.source, 'gi')
  for (const match of trimmed.matchAll(verbRe)) {
    const idx = match.index ?? 0
    const before = trimmed.slice(Math.max(0, idx - 60), idx)
    const after = trimmed.slice(idx + match[0].length, idx + match[0].length + 40)
    if (NEGATION_BEFORE_RE.test(before)) continue
    if (QUOTED_INSTRUCTION_BEFORE_RE.test(before.trimEnd())) continue
    if (NON_OPT_OUT_NOUN_AFTER_RE.test(after)) continue
    if (ACCIDENTAL_AFTER_RE.test(after)) continue
    return true
  }

  return false
}

/** True ONLY when newly authored body text expresses explicit, un-negated opt-out intent (never quoted footers, signatures, negations, keep-me replies, or inherited Re: subjects). */
export function hasOptOutPhraseInAuthoredText(_subject: string, bodyText: string): boolean {
  const authoredBody = normalizeOptOutText(stripQuotedText(bodyText)).slice(0, 4_000).trim()
  if (!authoredBody) return false
  if (KEEP_SUBSCRIBED_RE.test(authoredBody)) return false

  const bodyClauses = authoredBody.split(/[.!?\n;]+/)
  return bodyClauses.some(clauseHasExplicitOptOut)
}

/** True ONLY when a flattened preview (without quote boundaries) is a short, clean, standalone opt-out with no quote/signature/footer clues. */
export function isUnambiguousPreviewOptOut(bodyText: string): boolean {
  const normalized = normalizeOptOutText(bodyText).replace(/\s+/g, ' ').trim()
  if (!normalized || normalized.length > 160) return false
  if (FLATTENED_QUOTE_CLUE_RE.test(normalized)) return false
  if (KEEP_SUBSCRIBED_RE.test(normalized)) return false
  const clauses = normalized
    .split(/[.!?;\n]+/)
    .map((c) => c.trim())
    .filter(Boolean)
  if (clauses.length === 0 || clauses.length > 2) return false
  return clauses.some(clauseHasExplicitOptOut)
}

export function classifyBounceSeverity(subject: string, body: string): BounceSeverity {
  const haystack = `${subject}\n${body}`.slice(0, 8_000)
  if (/could(?:n't| not) be forwarded|konnte nicht weitergeleitet/i.test(haystack) || /\+SRS=/i.test(haystack)) {
    return 'soft'
  }
  if (
    /^Action:[ \t]*delayed[ \t]*\r?$/im.test(haystack) ||
    /^Status:[ \t]*4\.\d+\.\d+(?=[ \t\r\n]|$)/im.test(haystack) ||
    /^Will-Retry-Until:/im.test(haystack)
  ) {
    return 'soft'
  }
  const cut = haystack.search(QUOTED_ORIGINAL_RE)
  const report = cut === -1 ? haystack : haystack.slice(0, cut)
  if (/^Status:[ \t]*5\.[12]\.\d+(?=[ \t\r\n]|$)/im.test(report)) return 'hard'
  if (SENDER_BLOCK_PATTERNS.some((p) => p.test(report))) return 'blocked'
  if (/^Status:[ \t]*5\.\d+\.\d+(?=[ \t\r\n]|$)/im.test(haystack)) return 'hard'

  const hasDsnFields = /^(?:Action|Status|Will-Retry-Until):/im.test(haystack)
  if (!hasDsnFields) {
    const hardKeywords =
      /address not found|address could(?:n't| not) be found|no such user|user unknown|unknown user|does not exist|no mailbox|mailbox unavailable|recipient not found|recipient address rejected|adresse nicht gefunden|empfänger unbekannt|unbekannter empfänger|nicht zustellbar/i
    if (hardKeywords.test(haystack) || /\b55[0-4]\b|\b5\.\d{1,2}\.\d{1,3}\b/.test(haystack)) return 'hard'
    if (/\b4\.\d{1,2}\.\d{1,3}\b|\b4\d\d[ -]/.test(haystack)) return 'soft'
  }
  return 'soft'
}

export function extractDsnRecipients(bodyText: string, mailboxKey: string): string[] {
  const cut = bodyText.search(QUOTED_ORIGINAL_RE)
  const report = (cut === -1 ? bodyText : bodyText.slice(0, cut)).slice(0, 8_000)
  const own = normalizeEmail(mailboxKey)
  const explicit: string[] = []
  const explicitRe = /^(?:Final-Recipient|Original-Recipient):[ \t]*(?:rfc822[ \t]*;)?[ \t]*<?([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})>?/gim
  for (const m of report.matchAll(explicitRe)) {
    const addr = normalizeEmail(m[1]!)
    if (addr && addr !== own && !DAEMON_RE.test(addr)) explicit.push(addr)
  }
  if (explicit.length > 0) return [...new Set(explicit)]
  return [...new Set((report.match(EMAIL_RE) ?? []).map(normalizeEmail))].filter((a) => a !== own && !DAEMON_RE.test(a))
}

function extractDsnEmbeddedMessageIds(bodyText: string): string[] {
  const out: string[] = []
  const re = /^(?:Original-Message-ID|In-Reply-To|Message-ID):[ \t]*<([^>\r\n]+)>/gim
  for (const m of bodyText.slice(0, 12_000).matchAll(re)) {
    const norm = normalizeMessageId(m[1]!)
    if (norm) out.push(norm)
  }
  return [...new Set(out)]
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  januar: 1,
  stycznia: 1,
  feb: 2,
  february: 2,
  februar: 2,
  lutego: 2,
  mar: 3,
  march: 3,
  märz: 3,
  maerz: 3,
  mars: 3,
  marca: 3,
  apr: 4,
  april: 4,
  kwietnia: 4,
  may: 5,
  mai: 5,
  maja: 5,
  jun: 6,
  june: 6,
  juni: 6,
  czerwca: 6,
  jul: 7,
  july: 7,
  juli: 7,
  lipca: 7,
  aug: 8,
  august: 8,
  sierpnia: 8,
  sep: 9,
  sept: 9,
  september: 9,
  września: 9,
  oct: 10,
  october: 10,
  oktober: 10,
  października: 10,
  nov: 11,
  november: 11,
  listopada: 11,
  dec: 12,
  december: 12,
  dezember: 12,
  desember: 12,
  grudnia: 12,
}

function validateFutureDate(year: number, month: number, day: number, now: Date): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  const d = new Date(`${iso}T12:00:00Z`)
  if (!Number.isFinite(d.getTime())) return null
  if (d.getUTCFullYear() !== year || d.getUTCMonth() + 1 !== month || d.getUTCDate() !== day) return null
  const deltaDays = (d.getTime() - now.getTime()) / DAY_MS
  if (deltaDays < 0 || deltaDays > MAX_RETURN_DATE_DAYS) return null
  return iso
}

/** Parses a concrete future return date (YYYY-MM-DD) from an auto-reply message, if present. */
export function parseReturnDate(text: string, now: Date = new Date()): string | null {
  const clean = stripQuotedText(text).slice(0, 3_000)

  const isoMatch = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(clean)
  if (isoMatch) {
    const valid = validateFutureDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]), now)
    if (valid) return valid
  }

  const dmyMatch = /\b(\d{1,2})\.(\d{1,2})\.(20\d{2}|\d{2})\b/.exec(clean)
  if (dmyMatch) {
    const y = dmyMatch[3]!.length === 2 ? 2000 + Number(dmyMatch[3]) : Number(dmyMatch[3])
    const valid = validateFutureDate(y, Number(dmyMatch[2]), Number(dmyMatch[1]), now)
    if (valid) return valid
  }

  const slashMatch = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/.exec(clean)
  if (slashMatch) {
    const a = Number(slashMatch[1])
    const b = Number(slashMatch[2])
    const y = Number(slashMatch[3])
    const valid = (a > 12 ? validateFutureDate(y, b, a, now) : validateFutureDate(y, a, b, now)) ?? validateFutureDate(y, b, a, now)
    if (valid) return valid
  }

  const namedDayFirst = /\b(\d{1,2})\.?\s+([A-Za-zÄÖÜäöüßąćęłńóśźżæøå]+)\.?\s*(20\d{2})?\b/gi
  for (const m of clean.matchAll(namedDayFirst)) {
    const month = MONTH_MAP[m[2]!.toLowerCase()]
    if (!month) continue
    const day = Number(m[1])
    const year = m[3] ? Number(m[3]) : now.getUTCFullYear()
    const valid = validateFutureDate(year, month, day, now) ?? (!m[3] ? validateFutureDate(year + 1, month, day, now) : null)
    if (valid) return valid
  }

  const namedMonthFirst = /\b([A-Za-zÄÖÜäöüß]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(20\d{2})?\b/gi
  for (const m of clean.matchAll(namedMonthFirst)) {
    const month = MONTH_MAP[m[1]!.toLowerCase()]
    if (!month) continue
    const day = Number(m[2])
    const year = m[3] ? Number(m[3]) : now.getUTCFullYear()
    const valid = validateFutureDate(year, month, day, now) ?? (!m[3] ? validateFutureDate(year + 1, month, day, now) : null)
    if (valid) return valid
  }

  return null
}

function readHeader(headers: Record<string, string> | undefined, name: string): string | null {
  if (!headers) return null
  const lower = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v
  }
  return null
}

function parseReferencesList(raw: string | null | undefined): string[] {
  if (!raw) return []
  const bracketed = [...raw.matchAll(/<([^>\s]+)>/g)].map((m) => normalizeMessageId(m[1]!)).filter(Boolean)
  if (bracketed.length > 0) return [...new Set(bracketed)]
  return [...new Set(raw.split(/\s+/).map(normalizeMessageId).filter(Boolean))]
}

/**
 * Layer 1: deterministic synchronous rules.
 * Strips quoted text/signatures/forwarded parts BEFORE opt-out checks, and recognizes
 * bounces ONLY from structured delivery-status reports (multipart/report, DSN attachment,
 * or mail-daemon DSN status fields) tied to recipient addresses.
 */
export function classifyInboundRules(
  msg: Pick<NormalizedInboundMessage, 'mailboxKey' | 'fromEmail' | 'subject' | 'bodyText' | 'bodyIsPreview' | 'matchedByUnsubscribeToken' | 'headers' | 'hasDsnAttachment'>,
): RuleClassification {
  const from = normalizeEmail(msg.fromEmail)
  const mailbox = normalizeEmail(msg.mailboxKey)
  const isSelfSend = Boolean(from && mailbox && from === mailbox)

  const autoSubmitted = readHeader(msg.headers, 'auto-submitted')?.toLowerCase() ?? null
  const precedence = readHeader(msg.headers, 'precedence')?.toLowerCase() ?? null
  const xAutoSuppress = readHeader(msg.headers, 'x-auto-response-suppress')
  const xAutoreply = readHeader(msg.headers, 'x-autoreply')?.toLowerCase() ?? null
  const isAutoReplyHeader =
    (autoSubmitted !== null && autoSubmitted !== 'no') ||
    precedence === 'bulk' ||
    precedence === 'auto_reply' ||
    precedence === 'junk' ||
    xAutoSuppress !== null ||
    xAutoreply === 'yes' ||
    xAutoreply === 'true'

  const contentType = readHeader(msg.headers, 'content-type')?.toLowerCase() ?? ''
  const hasMultipartDsn = contentType.includes('multipart/report') && contentType.includes('delivery-status')
  const isFromDaemon = DAEMON_RE.test(from)
  const hasDsnBodyEvidence =
    /^(?:Action:[ \t]*(?:failed|delayed)|Status:[ \t]*[45]\.\d+\.\d+|Final-Recipient:|Original-Recipient:)/im.test(msg.bodyText) ||
    /\b55[0-4]\b[^\n]{0,120}\b5\.\d{1,2}\.\d{1,3}\b|\b5\.\d{1,2}\.\d{1,3}\b[^\n]{0,120}\b(?:rejected|unknown|not found|does not exist|unavailable|no such user|user unknown|recipient)\b/i.test(msg.bodyText) ||
    /\b55[0-4]\b[^\n]{0,120}\b(?:rejected|unknown|not found|does not exist|unavailable|no such user|user unknown|recipient|invalid|undeliverable)\b/i.test(msg.bodyText) ||
    /(?:address not found|address could(?:n't| not) be found|wasn't delivered to|could not be delivered|delivery (?:status notification|has failed|incomplete)|undeliverable|no such user|user unknown|does not exist|mailbox unavailable|recipient address rejected|nicht zustellbar|empfänger unbekannt)/i.test(`${msg.subject}\n${msg.bodyText}`)

  const isStructuredDsn = hasMultipartDsn || Boolean(msg.hasDsnAttachment) || (isFromDaemon && hasDsnBodyEvidence)
  const dsnRecipients = isStructuredDsn ? extractDsnRecipients(msg.bodyText, msg.mailboxKey) : []
  const isBounce = isStructuredDsn
  const bounceSeverity = isStructuredDsn ? classifyBounceSeverity(msg.subject, msg.bodyText) : null

  const cleanSubject = msg.subject.replace(/^(?:(?:re|aw|sv|odp|fwd|wg):\s*)+/i, '').trim().toLowerCase()
  const ownBody = normalizeOptOutText(stripQuotedText(msg.bodyText)).toLowerCase()
  const haystack = `${cleanSubject}\n${ownBody}`.slice(0, 4_000)

  const rawBodyOptOut = !isStructuredDsn && hasOptOutPhraseInAuthoredText(msg.subject, msg.bodyText)
  const isRuleUnsubscribe =
    !isStructuredDsn &&
    (Boolean(msg.matchedByUnsubscribeToken) || (rawBodyOptOut && (!msg.bodyIsPreview || isUnambiguousPreviewOptOut(msg.bodyText))))
  const isAmbiguousPreviewOptOut = !isStructuredDsn && !isRuleUnsubscribe && Boolean(msg.bodyIsPreview) && rawBodyOptOut

  let fallbackCategory: InboundCategory = 'human_reply'
  let fallbackSentiment: InboundSentiment | null = 'neutral'
  let fallbackReason = 'Classified as neutral human reply by rule fallback.'

  if (isStructuredDsn) {
    fallbackCategory = 'bounce'
    fallbackSentiment = null
    fallbackReason = `Structured delivery-status report (${bounceSeverity ?? 'hard'} bounce).`
  } else if (isRuleUnsubscribe) {
    fallbackCategory = 'unsubscribe'
    fallbackSentiment = null
    fallbackReason = msg.matchedByUnsubscribeToken
      ? 'Verified List-Unsubscribe mailto token.'
      : 'Explicit opt-out or unsubscribe intent in authored text.'
  } else if (isAmbiguousPreviewOptOut) {
    fallbackCategory = 'unsubscribe'
    fallbackSentiment = null
    fallbackReason = 'Possible opt-out phrase in flattened preview without quote boundaries.'
  } else if (isAutoReplyHeader || OOO_SUBJECT_MARKERS.some((m) => cleanSubject.includes(m)) || OOO_BODY_MARKERS.some((m) => ownBody.includes(m))) {
    fallbackCategory = 'auto_reply'
    fallbackSentiment = null
    fallbackReason = isAutoReplyHeader ? 'Automated reply header detected.' : 'Out-of-office or auto-reply wording detected.'
  } else if (OBJECTION_MARKERS.some((m) => haystack.includes(m))) {
    fallbackCategory = 'human_reply'
    fallbackSentiment = 'negative'
    fallbackReason = 'Decline or lack-of-interest wording detected.'
  } else if (POSITIVE_MARKERS.some((m) => haystack.includes(m))) {
    fallbackCategory = 'human_reply'
    fallbackSentiment = 'positive'
    fallbackReason = 'Interest wording detected.'
  }

  return {
    isSelfSend,
    isAutoReplyHeader,
    isStructuredDsn,
    dsnRecipients,
    isBounce,
    bounceSeverity,
    isRuleUnsubscribe,
    isAmbiguousPreviewOptOut,
    fallbackCategory,
    fallbackSentiment,
    fallbackReason,
  }
}

function applySuppressionSafetyGate(
  category: InboundCategory,
  confidence: number | null,
  bounceSeverity: BounceSeverity | null,
  rules: RuleClassification,
  msg: Pick<NormalizedInboundMessage, 'subject' | 'bodyText' | 'bodyIsPreview' | 'matchedByUnsubscribeToken'>,
  recipientAddress?: string | null,
): { needsHumanReview: boolean; reviewReason: string | null } {
  if (category === 'unsubscribe') {
    if (msg.matchedByUnsubscribeToken) return { needsHumanReview: false, reviewReason: null }
    if (msg.bodyIsPreview && !isUnambiguousPreviewOptOut(msg.bodyText)) {
      return {
        needsHumanReview: true,
        reviewReason: 'Only a flattened message preview without quote boundaries was available; flagged for human review instead of suppressing.',
      }
    }
    if (rules.isRuleUnsubscribe) return { needsHumanReview: false, reviewReason: null }
    const hasPhrase = hasOptOutPhraseInAuthoredText(msg.subject, msg.bodyText)
    const highConf = confidence !== null && confidence >= HIGH_CONFIDENCE_UNSUBSCRIBE
    if (highConf && hasPhrase) return { needsHumanReview: false, reviewReason: null }
    return {
      needsHumanReview: true,
      reviewReason: !hasPhrase
        ? 'AI classified as unsubscribe, but authored text has no explicit opt-out phrase; flagged for human review instead of suppressing.'
        : 'AI unsubscribe confidence is below threshold; flagged for human review instead of suppressing.',
    }
  }
  if (category === 'bounce') {
    if (!rules.isStructuredDsn) {
      return {
        needsHumanReview: true,
        reviewReason: 'AI classified as bounce without a structured delivery-status report (DSN); flagged for human review instead of suppressing.',
      }
    }
    if (bounceSeverity === 'hard' && recipientAddress) {
      const targetAddr = normalizeEmail(recipientAddress)
      if (!rules.dsnRecipients.includes(targetAddr)) {
        return {
          needsHumanReview: true,
          reviewReason: 'Delivery-status report does not name this recipient; flagged for human review instead of suppressing.',
        }
      }
    }
  }
  return { needsHumanReview: false, reviewReason: null }
}

export function parseInboundClassification(
  rawText: string,
  rules: RuleClassification,
  msg: Pick<NormalizedInboundMessage, 'subject' | 'bodyText' | 'bodyIsPreview' | 'matchedByUnsubscribeToken'>,
  now: Date,
  recipientAddress?: string | null,
): FinalClassification {
  const fallbackSummary = stripQuotedText(msg.bodyText).slice(0, 400) || msg.subject.slice(0, 400) || 'Inbound reply'
  const parsed = safeJsonParse<{
    category?: string
    sentiment?: string | null
    confidence?: unknown
    reason?: string
    summary?: string
    returnDate?: string | null
    unansweredQuestion?: string | null
    classification?: string
  }>(rawText)

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const returnDate = rules.fallbackCategory === 'auto_reply' ? parseReturnDate(msg.bodyText, now) : null
    const gate = applySuppressionSafetyGate(rules.fallbackCategory, null, rules.bounceSeverity, rules, msg, recipientAddress)
    return {
      category: rules.fallbackCategory,
      sentiment: rules.fallbackSentiment,
      confidence: null,
      bounceSeverity: rules.bounceSeverity,
      reason: rules.fallbackReason,
      summary: fallbackSummary,
      returnDate,
      unansweredQuestion: null,
      ...gate,
    }
  }

  let category: InboundCategory | null =
    typeof parsed.category === 'string' && (INBOUND_CATEGORIES as readonly string[]).includes(parsed.category)
      ? (parsed.category as InboundCategory)
      : null
  let sentiment: InboundSentiment | null =
    typeof parsed.sentiment === 'string' && (INBOUND_SENTIMENTS as readonly string[]).includes(parsed.sentiment)
      ? (parsed.sentiment as InboundSentiment)
      : null

  if (!category && typeof parsed.classification === 'string') {
    switch (parsed.classification) {
      case 'positive_reply':
        category = 'human_reply'
        sentiment = 'positive'
        break
      case 'replied':
        category = 'human_reply'
        sentiment = 'neutral'
        break
      case 'ooo':
        category = 'auto_reply'
        sentiment = null
        break
      case 'bounced':
        category = 'bounce'
        sentiment = null
        break
      case 'unsubscribed':
        category = 'unsubscribe'
        sentiment = null
        break
      default:
        break
    }
  }

  if (!category) {
    category = rules.fallbackCategory
    sentiment = rules.fallbackSentiment
  }

  if (rules.isAutoReplyHeader && category === 'human_reply') {
    category = 'auto_reply'
    sentiment = null
  }

  if (category === 'human_reply') {
    sentiment = sentiment ?? 'neutral'
  } else {
    sentiment = null
  }

  const confidence =
    typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence) && parsed.confidence >= 0 && parsed.confidence <= 1
      ? parsed.confidence
      : null

  const summary = (typeof parsed.summary === 'string' && parsed.summary.trim()) || fallbackSummary
  const reason =
    (typeof parsed.reason === 'string' && parsed.reason.trim()) ||
    (rules.isAutoReplyHeader && category === 'auto_reply' ? 'Automated reply header detected.' : summary)

  let returnDate: string | null = null
  if (category === 'auto_reply') {
    if (typeof parsed.returnDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.returnDate.trim())) {
      const [y, m, d] = parsed.returnDate.trim().split('-').map(Number)
      returnDate = validateFutureDate(y!, m!, d!, now)
    }
    if (!returnDate) returnDate = parseReturnDate(msg.bodyText, now)
  }

  const unansweredQuestion =
    category === 'human_reply' && typeof parsed.unansweredQuestion === 'string' && parsed.unansweredQuestion.trim()
      ? parsed.unansweredQuestion.trim().slice(0, 1_000)
      : null

  const bounceSeverity = category === 'bounce' && rules.isStructuredDsn ? (rules.bounceSeverity ?? classifyBounceSeverity(msg.subject, msg.bodyText)) : null
  const gate = applySuppressionSafetyGate(category, confidence, bounceSeverity, rules, msg, recipientAddress)

  return {
    category,
    sentiment,
    confidence,
    bounceSeverity,
    reason: reason.slice(0, 500),
    summary: summary.slice(0, 1_000),
    returnDate,
    unansweredQuestion,
    ...gate,
  }
}

async function classifyInboundWithAI(
  ctx: Ctx,
  msg: Pick<NormalizedInboundMessage, 'fromEmail' | 'subject' | 'bodyText' | 'bodyIsPreview' | 'matchedByUnsubscribeToken'>,
  rules: RuleClassification,
  now: Date,
  recipientAddress?: string | null,
): Promise<FinalClassification> {
  if (rules.isStructuredDsn) {
    const summary = msg.bodyText.slice(0, 400) || msg.subject.slice(0, 400) || 'Delivery failure'
    const severity = rules.bounceSeverity ?? 'hard'
    const gate = applySuppressionSafetyGate('bounce', 1, severity, rules, msg, recipientAddress)
    return {
      category: 'bounce',
      sentiment: null,
      confidence: 1,
      bounceSeverity: severity,
      reason: rules.fallbackReason,
      summary,
      returnDate: null,
      unansweredQuestion: null,
      ...gate,
    }
  }
  if (rules.isRuleUnsubscribe) {
    const summary = stripQuotedText(msg.bodyText).slice(0, 400) || msg.subject.slice(0, 400) || 'Unsubscribe request'
    return {
      category: 'unsubscribe',
      sentiment: null,
      confidence: 1,
      bounceSeverity: null,
      reason: rules.fallbackReason,
      summary,
      returnDate: null,
      unansweredQuestion: null,
      needsHumanReview: false,
      reviewReason: null,
    }
  }

  const ownBody = stripQuotedText(msg.bodyText).slice(0, 2_500)
  const prompt = `From: ${msg.fromEmail}\nSubject: ${msg.subject.slice(0, 300)}\n\nMessage:\n${ownBody || '(empty body)'}`
  try {
    const ai = await ctx.ai.text({
      model: MODEL,
      system: CLASSIFIER_SYSTEM,
      prompt,
      output: 'json',
      temperature: 0,
      maxTokens: 350,
    })
    return parseInboundClassification(ai.text, rules, msg, now, recipientAddress)
  } catch {
    return parseInboundClassification('', rules, msg, now, recipientAddress)
  }
}

function touchKindFor(
  category: InboundCategory,
  sentiment: InboundSentiment | null,
  needsHumanReview: boolean,
): 'positive_reply' | 'neutral_reply' | 'negative_reply' | 'auto_reply' | 'bounced' | 'unsubscribed' | 'note' | null {
  if (needsHumanReview) return 'note'
  switch (category) {
    case 'bounce':
      return 'bounced'
    case 'unsubscribe':
      return 'unsubscribed'
    case 'auto_reply':
      return 'auto_reply'
    case 'human_reply':
      if (sentiment === 'positive') return 'positive_reply'
      if (sentiment === 'negative') return 'negative_reply'
      return 'neutral_reply'
    case 'notification':
      return null
  }
}

function outcomeKindFor(
  category: InboundCategory,
  sentiment: InboundSentiment | null,
): 'positive_reply' | 'replied' | 'bounced' | 'unsubscribed' | null {
  switch (category) {
    case 'bounce':
      return 'bounced'
    case 'unsubscribe':
      return 'unsubscribed'
    case 'human_reply':
      if (sentiment === 'positive') return 'positive_reply'
      if (sentiment === 'neutral') return 'replied'
      return null
    default:
      return null
  }
}

/** Stops every active enrollment of one email address. */
export async function stopRecipientEnrollments(
  ctx: Ctx,
  address: string,
  reason: string,
  opts?: { keep?: string; replyMeta?: { category: InboundCategory; sentiment: InboundSentiment | null; reason: string } },
): Promise<number> {
  const rows = await ctx.db
    .collection('enrollments')
    .list({ where: { recipientAddress: address, status: { in: [...ACTIVE_ENROLLMENT_STATUSES] } }, limit: 50 })
  let stopped = 0
  for (const e of rows) {
    if (e.id === opts?.keep) continue
    await ctx.db.collection('enrollments').transition(e.id, 'stopEnrollment', {
      data: {
        stopReason: reason.slice(0, 300),
        ...(opts?.replyMeta
          ? {
              lastReplyCategory: opts.replyMeta.category,
              lastReplySentiment: opts.replyMeta.sentiment,
              lastReplyReason: opts.replyMeta.reason.slice(0, 500),
            }
          : {}),
      },
    })
    stopped += 1
  }
  return stopped
}

function collectCorrelationRefs(msg: NormalizedInboundMessage, isStructuredDsn: boolean): Set<string> {
  const refs = new Set<string>()
  const add = (raw: string | null | undefined) => {
    if (!raw) return
    const norm = normalizeMessageId(raw)
    if (norm) refs.add(norm)
  }
  add(msg.inReplyTo)
  add(readHeader(msg.headers, 'in-reply-to'))
  for (const r of msg.references ?? []) add(r)
  for (const r of parseReferencesList(readHeader(msg.headers, 'references'))) add(r)
  if (isStructuredDsn) {
    for (const r of extractDsnEmbeddedMessageIds(msg.bodyText)) add(r)
  }
  return refs
}

type MatchedInboundTarget = {
  enrollment: EnrollmentRow | null
  leadV2Ref: string
  personRef: string | null
  organizationRef: string | null
  targetAccountRef: string | null
  recipientAddress: string
  recipientName: string
  mailboxRecordId: string | null
  mailboxOwner: string | null
  senderName: string | null
  senderSignature: string | null
  matchedByUnsubscribeToken?: boolean
}

async function resolveTargetRefs(
  ctx: Ctx,
  row: {
    leadV2Ref?: string | null
    leadRef?: string | null
    personRef?: string | null
    organizationRef?: string | null
    targetAccountRef?: string | null
  },
  enrollment?: EnrollmentRow | null,
): Promise<{
  leadV2Ref: string
  personRef: string | null
  organizationRef: string | null
  targetAccountRef: string | null
} | null> {
  const leadV2Ref = enrollment?.leadV2Ref || row.leadV2Ref || null
  if (leadV2Ref) {
    return {
      leadV2Ref,
      personRef: enrollment?.personRef ?? row.personRef ?? null,
      organizationRef: enrollment?.organizationRef ?? row.organizationRef ?? null,
      targetAccountRef: enrollment?.targetAccountRef ?? row.targetAccountRef ?? null,
    }
  }
  const legacyRef = enrollment?.leadRef || row.leadRef || null
  if (!legacyRef) return null
  return resolveLegacyLead(ctx, legacyRef)
}

/** Returns the Outreach-configured mailbox record matching this address (or null for non-Outreach inboxes). */
export async function findConfiguredMailbox(
  ctx: Ctx,
  mailboxKey: string,
  mailboxRecordId?: string | null,
): Promise<MailboxRow | null> {
  const normalized = normalizeEmail(mailboxKey)
  if (!normalized.includes('@')) return null
  if (mailboxRecordId) {
    const byId = await ctx.db.collection('mailboxes').get(mailboxRecordId)
    if (byId && normalizeEmail(byId.address) === normalized) return byId
  }
  const [byAddress] = await ctx.db.collection('mailboxes').list({ where: { address: normalized }, limit: 1 })
  return byAddress && normalizeEmail(byAddress.address) === normalized ? byAddress : null
}

/**
 * Only processes messages received in a mailbox Outreach actually sent from, and only
 * matches when the message correlates to an actual outbound touch via indexed lookups:
 *   1. per-send opaque List-Unsubscribe mailto token from the send's recipient address, OR
 *   2. `In-Reply-To`/`References` (normalized RFC Message-ID or legacy externalMessageId) / `threadId`,
 * scoped to the sending mailbox (never scanning recent sends), OR
 *   3. for mailboxes read through InboxKit, the address this mailbox sent to.
 */
export async function matchInboundTarget(
  ctx: Ctx,
  msg: NormalizedInboundMessage,
  rules: RuleClassification,
): Promise<MatchedInboundTarget | null> {
  const mailboxKey = normalizeEmail(msg.mailboxKey)
  if (!mailboxKey.includes('@')) return null

  const mbx = await findConfiguredMailbox(ctx, mailboxKey, msg.mailboxRecordId)

  const fromAddr = normalizeEmail(msg.fromEmail)
  const matchesRecipient = (recipientAddress: string): boolean => {
    const norm = normalizeEmail(recipientAddress)
    if (rules.isStructuredDsn) return rules.dsnRecipients.includes(norm)
    return fromAddr === norm
  }

  // 1. Per-send List-Unsubscribe mailto token (works even without In-Reply-To/References/threadId).
  if (mbx && !rules.isStructuredDsn) {
    const tokens = extractUnsubscribeTokens(msg.subject, msg.bodyText)
    if (tokens.length > 0) {
      const tokenMatches = await ctx.db.collection('sendLog').list({
        where: {
          mailbox: mbx.id,
          direction: 'outbound',
          kind: 'sent',
          unsubscribeToken: tokens.length === 1 ? tokens[0]! : { in: tokens },
        },
        orderBy: { field: 'createdAt', direction: 'desc' },
        limit: 10,
      })
      const tokenHit = tokenMatches.find((log) => normalizeEmail(log.recipientAddress) === fromAddr)
      if (tokenHit) {
        const enrollment = tokenHit.enrollment ? await ctx.db.collection('enrollments').get(tokenHit.enrollment) : null
        const refs = await resolveTargetRefs(ctx, tokenHit, enrollment)
        if (refs) {
          return {
            enrollment,
            ...refs,
            recipientAddress: normalizeEmail(tokenHit.recipientAddress),
            recipientName: enrollment?.recipientName ?? tokenHit.recipientAddress,
            mailboxRecordId: mbx.id,
            mailboxOwner: msg.mailboxOwner ?? mbx.owner ?? null,
            senderName: msg.senderName ?? mbx.senderName ?? null,
            senderSignature: msg.senderSignature ?? mbx.signature ?? null,
            matchedByUnsubscribeToken: true,
          }
        }
      }
    }
  }

  const replyRefList = [...collectCorrelationRefs(msg, rules.isStructuredDsn)].slice(0, 50)
  const extRefList = [...new Set([...replyRefList, ...replyRefList.map((r) => `<${r}>`)])].slice(0, 50)
  const inboundThreadId = msg.threadId?.trim() || null
  if (replyRefList.length === 0 && !inboundThreadId) return null

  // 2. Direct indexed lookups against cold-pool outbound sendLog touches (and resolved enrollment threadExternalId) on this mailbox.
  if (mbx) {
    const addressed = rules.isStructuredDsn ? rules.dsnRecipients.slice(0, 20) : fromAddr ? [fromAddr] : []
    const [byRfc, byExt, byThread, byAddress, byEnrollmentThread] = await Promise.all([
      replyRefList.length > 0
        ? ctx.db.collection('sendLog').list({
            where: { mailbox: mbx.id, direction: 'outbound', kind: 'sent', rfcMessageId: { in: replyRefList } },
            orderBy: { field: 'createdAt', direction: 'desc' },
            limit: 20,
          })
        : Promise.resolve([]),
      extRefList.length > 0
        ? ctx.db.collection('sendLog').list({
            where: { mailbox: mbx.id, direction: 'outbound', kind: 'sent', externalMessageId: { in: extRefList } },
            orderBy: { field: 'createdAt', direction: 'desc' },
            limit: 20,
          })
        : Promise.resolve([]),
      inboundThreadId
        ? ctx.db.collection('sendLog').list({
            where: { mailbox: mbx.id, direction: 'outbound', kind: 'sent', threadId: inboundThreadId },
            orderBy: { field: 'createdAt', direction: 'desc' },
            limit: 20,
          })
        : Promise.resolve([]),
      // InboxKit's message API has no In-Reply-To, and a follow-up with a new subject starts a new thread.
      // Mail from a person this very mailbox wrote to (or a bounce about them) is about that mail.
      mbx.appPassword && addressed.length > 0
        ? ctx.db.collection('sendLog').list({
            where: { mailbox: mbx.id, direction: 'outbound', kind: 'sent', recipientAddress: { in: addressed } },
            orderBy: { field: 'createdAt', direction: 'desc' },
            limit: 20,
          })
        : Promise.resolve([]),
      inboundThreadId
        ? ctx.db.collection('enrollments').list({
            where: { mailbox: mbx.id, threadExternalId: inboundThreadId },
            orderBy: { field: 'createdAt', direction: 'desc' },
            limit: 20,
          })
        : Promise.resolve([]),
    ])

    const seenIds = new Set<string>()
    const candidates = [...byRfc, ...byExt, ...byThread, ...byAddress].filter((log) => {
      if (seenIds.has(log.id)) return false
      seenIds.add(log.id)
      if (rules.isStructuredDsn && !rules.dsnRecipients.includes(normalizeEmail(log.recipientAddress))) return false
      return true
    })
    const matchedCold = candidates.find((log) => matchesRecipient(log.recipientAddress)) ?? (rules.isStructuredDsn ? null : candidates[0] ?? null)
    if (matchedCold) {
      const enrollment = matchedCold.enrollment ? await ctx.db.collection('enrollments').get(matchedCold.enrollment) : null
      const refs = await resolveTargetRefs(ctx, matchedCold, enrollment)
      if (refs) {
        return {
          enrollment,
          ...refs,
          recipientAddress: normalizeEmail(matchedCold.recipientAddress),
          recipientName: enrollment?.recipientName ?? matchedCold.recipientAddress,
          mailboxRecordId: mbx.id,
          mailboxOwner: msg.mailboxOwner ?? mbx.owner ?? null,
          senderName: msg.senderName ?? mbx.senderName ?? null,
          senderSignature: msg.senderSignature ?? mbx.signature ?? null,
        }
      }
    }

    const enrCandidates = byEnrollmentThread.filter((enr) => {
      if (rules.isStructuredDsn && !rules.dsnRecipients.includes(normalizeEmail(enr.recipientAddress))) return false
      return true
    })
    const matchedEnr =
      enrCandidates.find((enr) => matchesRecipient(enr.recipientAddress)) ?? (rules.isStructuredDsn ? null : enrCandidates[0] ?? null)
    if (matchedEnr) {
      const refs = await resolveTargetRefs(ctx, matchedEnr, matchedEnr)
      if (refs) {
        return {
          enrollment: matchedEnr,
          ...refs,
          recipientAddress: normalizeEmail(matchedEnr.recipientAddress),
          recipientName: matchedEnr.recipientName,
          mailboxRecordId: mbx.id,
          mailboxOwner: msg.mailboxOwner ?? mbx.owner ?? null,
          senderName: msg.senderName ?? mbx.senderName ?? null,
          senderSignature: msg.senderSignature ?? mbx.signature ?? null,
        }
      }
    }
  }

  // 3. Direct indexed lookups against sent warm workspace messages from this mailbox.
  const queryWarmScoped = async (senderFilter: string | null) => {
    const [byRfc, byExt, byThread] = await Promise.all([
      replyRefList.length > 0
        ? ctx.db.collection('warmMessages').list({
            where: { status: 'sent', senderAddress: senderFilter, rfcMessageId: { in: replyRefList } },
            orderBy: { field: 'createdAt', direction: 'desc' },
            limit: 20,
          })
        : Promise.resolve([]),
      extRefList.length > 0
        ? ctx.db.collection('warmMessages').list({
            where: { status: 'sent', senderAddress: senderFilter, externalMessageId: { in: extRefList } },
            orderBy: { field: 'createdAt', direction: 'desc' },
            limit: 20,
          })
        : Promise.resolve([]),
      inboundThreadId
        ? ctx.db.collection('warmMessages').list({
            where: { status: 'sent', senderAddress: senderFilter, threadId: inboundThreadId },
            orderBy: { field: 'createdAt', direction: 'desc' },
            limit: 20,
          })
        : Promise.resolve([]),
    ])
    const seenIds = new Set<string>()
    return [...byRfc, ...byExt, ...byThread].filter((w) => {
      if (seenIds.has(w.id)) return false
      seenIds.add(w.id)
      if (rules.isStructuredDsn && !rules.dsnRecipients.includes(normalizeEmail(w.recipientAddress))) return false
      return true
    })
  }

  let warmCandidates = await queryWarmScoped(mailboxKey)
  if (warmCandidates.length === 0 && (msg.source === 'workspace_mail' || msg.source === 'manual')) {
    warmCandidates = await queryWarmScoped(null)
  }
  const matchedWarm = warmCandidates.find((w) => matchesRecipient(w.recipientAddress)) ?? (rules.isStructuredDsn ? null : warmCandidates[0] ?? null)
  if (matchedWarm) {
    const refs = await resolveTargetRefs(ctx, matchedWarm)
    if (refs) {
      return {
        enrollment: null,
        ...refs,
        recipientAddress: normalizeEmail(matchedWarm.recipientAddress),
        recipientName: matchedWarm.recipientName,
        mailboxRecordId: mbx?.id ?? null,
        mailboxOwner: msg.mailboxOwner ?? mbx?.owner ?? null,
        senderName: msg.senderName ?? mbx?.senderName ?? null,
        senderSignature: msg.senderSignature ?? mbx?.signature ?? null,
      }
    }
  }

  return null
}

async function wasHandledInLegacyJournal(
  ctx: Ctx,
  mailboxRecordId: string | null,
  providerMessageId: string | null,
  rfcMessageId: string | null,
): Promise<boolean> {
  if (!mailboxRecordId) return false
  const candidates = [...new Set([providerMessageId, rfcMessageId].filter((v): v is string => Boolean(v && v.trim())))]
  for (const extId of candidates) {
    const count = await ctx.db.collection('sendLog').count({
      mailbox: mailboxRecordId,
      direction: 'inbound',
      externalMessageId: extId,
    })
    if (count > 0) return true
  }
  return false
}

function buildMatchedReceiptFields(
  identity: { receiptKey: string; messageId: string; rfcMessageId: string | null },
  providerMessageId: string | null,
  msg: NormalizedInboundMessage,
  target: MatchedInboundTarget,
) {
  const headersToKeep: Record<string, string> = {}
  for (const key of ['auto-submitted', 'precedence', 'x-autoreply', 'x-auto-response-suppress', 'content-type', 'in-reply-to', 'references', 'message-id', 'date']) {
    const val = readHeader(msg.headers, key)
    if (val) headersToKeep[key] = val.slice(0, 500)
  }
  if (msg.hasDsnAttachment && !headersToKeep['content-type']) {
    headersToKeep['content-type'] = 'multipart/report; report-type=delivery-status'
  }

  const inReplyTo = msg.inReplyTo
    ? normalizeMessageId(msg.inReplyTo).slice(0, 200)
    : readHeader(msg.headers, 'in-reply-to')
      ? normalizeMessageId(readHeader(msg.headers, 'in-reply-to')!).slice(0, 200)
      : null
  const references = [...new Set([...(msg.references ?? []).map(normalizeMessageId), ...parseReferencesList(readHeader(msg.headers, 'references'))].filter(Boolean))].slice(0, 15)

  return {
    status: 'matched' as const,
    source: msg.source,
    mailboxKey: normalizeEmail(msg.mailboxKey).slice(0, 254),
    mailboxRecordId: target.mailboxRecordId,
    mailboxOwner: target.mailboxOwner,
    senderName: target.senderName?.slice(0, 160) ?? null,
    senderSignature: target.senderSignature?.slice(0, 2_000) ?? null,
    threadId: msg.threadId?.slice(0, 200) ?? null,
    messageId: identity.messageId.slice(0, 200),
    rfcMessageId: identity.rfcMessageId?.slice(0, 200) ?? null,
    providerMessageId: providerMessageId?.slice(0, 200) ?? null,
    inReplyTo,
    referencesJson: references.length > 0 ? JSON.stringify(references).slice(0, 2_000) : null,
    receivedAt: msg.receivedAt && Number.isFinite(Date.parse(msg.receivedAt)) ? new Date(msg.receivedAt).toISOString() : null,
    fromEmail: normalizeEmail(msg.fromEmail).slice(0, 254),
    leadV2Ref: target.leadV2Ref,
    personRef: target.personRef,
    organizationRef: target.organizationRef,
    targetAccountRef: target.targetAccountRef,
    enrollmentId: target.enrollment?.id ?? null,
    recipientAddress: target.recipientAddress.slice(0, 254),
    recipientName: target.recipientName.slice(0, 160),
    subject: msg.subject.slice(0, 300) || null,
    bodyText: msg.bodyText.slice(0, 20_000) || null,
    bodyIsPreview: Boolean(msg.bodyIsPreview),
    matchedByUnsubscribeToken: Boolean(target.matchedByUnsubscribeToken),
    headersJson: Object.keys(headersToKeep).length > 0 ? JSON.stringify(headersToKeep).slice(0, 4_000) : null,
    excerpt: stripQuotedText(msg.bodyText).slice(0, 2_000) || msg.subject.slice(0, 2_000) || null,
  }
}

async function syncUnmatchedCount(ctx: Ctx): Promise<void> {
  try {
    const count = await ctx.db.collection('inboundReceipts').count({ status: 'unmatched' })
    const col = ctx.db.collection('providerConfig')
    const [cfg] = await col.list({ where: { scope: 'workspace' }, limit: 1 })
    if (cfg) {
      if (cfg.unmatchedRepliesCount !== count) await col.update(cfg.id, { unmatchedRepliesCount: count })
    } else {
      await col.insert({ scope: 'workspace', inboxkitBaseUrl: 'https://api.inboxkit.com/v1', autopilotEnabled: false, unmatchedRepliesCount: count })
    }
  } catch {
    // Best-effort cached count for non-admin overview; unit mocks without providerConfig ignore it.
  }
}

/**
 * Atomically promotes an existing `unmatched` receipt to `matched` using `expectedVersion`
 * when a later delivery of the same message carries enough correlation to match.
 */
async function promoteUnmatchedReceipt(
  ctx: Ctx,
  existing: ReceiptRow,
  identity: { receiptKey: string; messageId: string; rfcMessageId: string | null },
  providerMessageId: string | null,
  msg: NormalizedInboundMessage,
  target: MatchedInboundTarget,
): Promise<ReceiptRow | null> {
  const matched = buildMatchedReceiptFields(identity, providerMessageId, msg, target)
  const patch = {
    ...matched,
    threadId: matched.threadId ?? existing.threadId ?? null,
    rfcMessageId: matched.rfcMessageId ?? existing.rfcMessageId ?? null,
    providerMessageId: matched.providerMessageId ?? existing.providerMessageId ?? null,
    inReplyTo: matched.inReplyTo ?? existing.inReplyTo ?? null,
    referencesJson: matched.referencesJson ?? existing.referencesJson ?? null,
    receivedAt: matched.receivedAt ?? existing.receivedAt ?? null,
    subject: matched.subject ?? existing.subject ?? null,
    headersJson: matched.headersJson ?? existing.headersJson ?? null,
    needsHumanReview: false,
    reviewReason: null,
    completedAt: null,
    lastError: null,
  }
  try {
    const promoted = await ctx.db.collection('inboundReceipts').update(existing.id, patch, { expectedVersion: existing.version })
    await syncUnmatchedCount(ctx)
    return promoted
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'conflict') {
      const latest = await ctx.db.collection('inboundReceipts').get(existing.id)
      if (latest && latest.status !== 'unmatched' && (latest.leadV2Ref || latest.leadRef)) return latest
      return null
    }
    throw err
  }
}

async function loadOrCreateReceipt(
  ctx: Ctx,
  identity: { receiptKey: string; messageId: string; rfcMessageId: string | null },
  providerMessageId: string | null,
  msg: NormalizedInboundMessage,
  target: MatchedInboundTarget,
): Promise<{ receipt: ReceiptRow | null; created: boolean }> {
  const [existing] = await ctx.db.collection('inboundReceipts').list({ where: { receiptKey: identity.receiptKey }, limit: 1 })
  if (existing) {
    if (existing.status === 'unmatched' || (!existing.leadV2Ref && !existing.leadRef)) {
      const promoted = await promoteUnmatchedReceipt(ctx, existing, identity, providerMessageId, msg, target)
      return { receipt: promoted, created: false }
    }
    // Store provider message id if this path saw one not recorded yet so poll `seen()` skips it quickly.
    if (providerMessageId && !existing.providerMessageId) {
      const updated = await ctx.db.collection('inboundReceipts').update(existing.id, {
        providerMessageId: providerMessageId.slice(0, 200),
      })
      return { receipt: updated, created: false }
    }
    return { receipt: existing, created: false }
  }

  const fields = buildMatchedReceiptFields(identity, providerMessageId, msg, target)

  try {
    const inserted = await ctx.db.collection('inboundReceipts').insert({
      receiptKey: identity.receiptKey,
      journalStatus: 'pending',
      ...fields,
    })
    return { receipt: inserted, created: true }
  } catch (err) {
    const [raced] = await ctx.db
      .collection('inboundReceipts')
      .list({ where: { receiptKey: identity.receiptKey }, limit: 1 })
      .catch(() => [])
    if (raced) {
      if (raced.status === 'unmatched' || (!raced.leadV2Ref && !raced.leadRef)) {
        const promoted = await promoteUnmatchedReceipt(ctx, raced, identity, providerMessageId, msg, target)
        return { receipt: promoted, created: false }
      }
      return { receipt: raced, created: false }
    }
    throw err
  }
}

export const UNMATCHED_RECEIPT_REASON = 'No matching outbound email or lead found in Outreach.'

/**
 * Keeps an unmatched inbound reply as a durable `unmatched` receipt ONLY for mail that arrived
 * in a mailbox configured in Outreach's own `mailboxes` collection. Stores sender address,
 * subject, mailbox and received time only (no body text or excerpt). Throws if the insert fails
 * without a canonical receipt existing so callers do not treat a failed write as success.
 */
export async function recordUnmatchedInboundReceipt(
  ctx: Ctx,
  identity: { receiptKey: string; messageId: string; rfcMessageId: string | null },
  providerMessageId: string | null,
  msg: NormalizedInboundMessage,
  now: Date = new Date(),
): Promise<{ receipt: ReceiptRow | null; created: boolean }> {
  const configuredMailbox = await findConfiguredMailbox(ctx, msg.mailboxKey, msg.mailboxRecordId)
  if (!configuredMailbox) return { receipt: null, created: false }

  const col = ctx.db.collection('inboundReceipts')
  const [existing] = await col.list({ where: { receiptKey: identity.receiptKey }, limit: 1 })
  if (existing) return { receipt: existing, created: false }

  const nowIso = now.toISOString()

  try {
    const inserted = await col.insert({
      receiptKey: identity.receiptKey,
      status: 'unmatched',
      journalStatus: 'pending',
      source: msg.source,
      mailboxKey: normalizeEmail(configuredMailbox.address).slice(0, 254),
      mailboxRecordId: configuredMailbox.id,
      mailboxOwner: msg.mailboxOwner ?? configuredMailbox.owner ?? null,
      senderName: null,
      senderSignature: null,
      threadId: null,
      messageId: identity.messageId.slice(0, 200),
      rfcMessageId: identity.rfcMessageId?.slice(0, 200) ?? null,
      providerMessageId: providerMessageId?.slice(0, 200) ?? null,
      inReplyTo: null,
      referencesJson: null,
      receivedAt: msg.receivedAt && Number.isFinite(Date.parse(msg.receivedAt)) ? new Date(msg.receivedAt).toISOString() : nowIso,
      fromEmail: normalizeEmail(msg.fromEmail).slice(0, 254),
      leadV2Ref: null,
      personRef: null,
      organizationRef: null,
      targetAccountRef: null,
      enrollmentId: null,
      recipientAddress: null,
      recipientName: null,
      subject: msg.subject.slice(0, 300) || null,
      bodyText: null,
      bodyIsPreview: false,
      matchedByUnsubscribeToken: false,
      headersJson: null,
      excerpt: null,
      needsHumanReview: true,
      reviewReason: UNMATCHED_RECEIPT_REASON,
      completedAt: nowIso,
    })
    await syncUnmatchedCount(ctx)
    return { receipt: inserted, created: true }
  } catch (err) {
    const [raced] = await col.list({ where: { receiptKey: identity.receiptKey }, limit: 1 }).catch(() => [])
    if (raced) return { receipt: raced, created: false }
    throw err
  }
}

async function updateReceipt(ctx: Ctx, receipt: ReceiptRow, patch: Record<string, unknown>): Promise<ReceiptRow> {
  return ctx.db.collection('inboundReceipts').update(receipt.id, patch, { expectedVersion: receipt.version })
}

type PreparedFieldKey =
  | 'preparedTouchJson'
  | 'preparedSuppressJson'
  | 'preparedProposalJson'
  | 'preparedDealJson'
  | 'preparedOutcomeJson'

/** Persists a prepared side-effect payload at most once (only if still empty on the fresh receipt). */
async function persistPreparedOnce(
  ctx: Ctx,
  receipt: ReceiptRow,
  field: PreparedFieldKey,
  payload: Record<string, unknown>,
  maxLen: number,
  extraPatch?: Record<string, unknown>,
): Promise<{ receipt: ReceiptRow; payload: Record<string, unknown> }> {
  const fresh = (await ctx.db.collection('inboundReceipts').get(receipt.id)) ?? receipt
  const existingRaw = fresh[field]
  if (typeof existingRaw === 'string' && existingRaw.trim()) {
    const existingParsed = safeJsonParse<Record<string, unknown>>(existingRaw)
    if (existingParsed) return { receipt: fresh, payload: existingParsed }
  }
  const updated = await updateReceipt(ctx, fresh, {
    [field]: JSON.stringify(payload).slice(0, maxLen),
    ...(extraPatch ?? {}),
  })
  return { receipt: updated, payload }
}

function autoReplyResumeAt(returnDate: string | null, seq: SequenceRow | null, now: Date): Date {
  const tz = normalizeTimeZone(seq?.timeZone)
  const window = resolveBusinessWindow(seq)
  if (returnDate) {
    const parsedMs = Date.parse(`${returnDate}T08:00:00Z`)
    if (Number.isFinite(parsedMs) && parsedMs > now.getTime()) {
      return nextWindowOpen(tz, new Date(parsedMs + DAY_MS), window)
    }
  }
  return nextWindowOpen(tz, new Date(now.getTime() + AUTO_REPLY_PAUSE_DAYS * DAY_MS), window)
}

function receiptToMessageContext(receipt: ReceiptRow): NormalizedInboundMessage {
  const headers = receipt.headersJson ? (safeJsonParse<Record<string, string>>(receipt.headersJson) ?? undefined) : undefined
  const references = receipt.referencesJson ? (safeJsonParse<string[]>(receipt.referencesJson) ?? undefined) : undefined
  return {
    source: receipt.source,
    mailboxKey: receipt.mailboxKey,
    mailboxRecordId: receipt.mailboxRecordId ?? null,
    mailboxOwner: receipt.mailboxOwner ?? null,
    senderName: receipt.senderName ?? null,
    senderSignature: receipt.senderSignature ?? null,
    threadId: receipt.threadId ?? null,
    rfcMessageId: receipt.rfcMessageId ?? null,
    providerMessageId: receipt.providerMessageId ?? null,
    messageId: receipt.messageId,
    inReplyTo: receipt.inReplyTo ?? null,
    references,
    fromEmail: receipt.fromEmail,
    subject: receipt.subject ?? '',
    bodyText: receipt.bodyText ?? receipt.excerpt ?? '',
    bodyIsPreview: Boolean(receipt.bodyIsPreview),
    matchedByUnsubscribeToken: Boolean(receipt.matchedByUnsubscribeToken),
    headers,
    receivedAt: receipt.receivedAt ?? receipt.createdAt,
  }
}

/**
 * Resumes one durable inbound receipt from its first unfinished effect.
 * Claims an exclusive 5-minute lease via `expectedVersion` (reclaimable once expired) so
 * concurrent workers back off; persists prepared side-effect payloads once (only if empty)
 * before calling Pipeline/Playbooks; and commits the `sendLog` journal insert + `sendLogDoneAt`
 * effect marker atomically in one transaction.
 */
export async function resumeInboundReceipt(
  ctx: Ctx,
  initialReceipt: ReceiptRow,
  now: Date = new Date(),
): Promise<InboundHandleResult> {
  const fresh = (await ctx.db.collection('inboundReceipts').get(initialReceipt.id)) ?? initialReceipt
  if (fresh.status === 'unmatched' || (!fresh.leadV2Ref && !fresh.leadRef)) {
    return {
      handled: false,
      unmatched: true,
      duplicate: true,
      receiptId: fresh.id,
      receiptKey: fresh.receiptKey,
      needsHumanReview: true,
    }
  }
  if (fresh.completedAt) {
    return {
      handled: true,
      duplicate: true,
      receiptId: fresh.id,
      receiptKey: fresh.receiptKey,
      category: fresh.category ?? null,
      sentiment: fresh.sentiment ?? null,
      nextStep: fresh.proposalNextStep ?? null,
      dealId: fresh.dealV2Ref ?? fresh.dealId ?? null,
      proposalId: fresh.proposalId ?? null,
      needsHumanReview: Boolean(fresh.needsHumanReview),
    }
  }

  const leaseUntilMs = fresh.leaseUntil ? Date.parse(fresh.leaseUntil) : 0
  if (Number.isFinite(leaseUntilMs) && leaseUntilMs > now.getTime()) {
    return {
      handled: false,
      duplicate: true,
      receiptId: fresh.id,
      receiptKey: fresh.receiptKey,
      category: fresh.category ?? null,
      sentiment: fresh.sentiment ?? null,
      nextStep: fresh.proposalNextStep ?? null,
      dealId: fresh.dealV2Ref ?? fresh.dealId ?? null,
      proposalId: fresh.proposalId ?? null,
      needsHumanReview: Boolean(fresh.needsHumanReview),
    }
  }

  const leaseOwner = `w_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
  const leaseUntil = new Date(now.getTime() + RECEIPT_LEASE_MS).toISOString()
  let receipt: ReceiptRow
  try {
    receipt = await ctx.db
      .collection('inboundReceipts')
      .update(fresh.id, { leaseOwner, leaseUntil }, { expectedVersion: fresh.version })
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'conflict') {
      return {
        handled: false,
        duplicate: true,
        receiptId: fresh.id,
        receiptKey: fresh.receiptKey,
      }
    }
    throw err
  }

  try {
    const msg = receiptToMessageContext(receipt)
    const rules = classifyInboundRules(msg)
    const recipientAddress = normalizeEmail(receipt.recipientAddress || receipt.fromEmail)
    const recipientName = receipt.recipientName || recipientAddress
    const nowIso = now.toISOString()

    // Effect 1: Durable classification (rule layer first, then AI, with suppression safety gates).
    if (!receipt.classifiedAt || !receipt.category) {
      const classified = await classifyInboundWithAI(ctx, msg, rules, now, recipientAddress)
      receipt = await updateReceipt(ctx, receipt, {
        classifiedAt: nowIso,
        category: classified.category,
        sentiment: classified.sentiment,
        classificationConfidence: classified.confidence,
        classificationReason: classified.reason,
        classificationSummary: classified.summary,
        bounceSeverity: classified.bounceSeverity,
        returnDate: classified.returnDate,
        unansweredQuestion: classified.unansweredQuestion,
        needsHumanReview: classified.needsHumanReview,
        reviewReason: classified.reviewReason,
      })
    }

    const category = receipt.category as InboundCategory
    const sentiment = (receipt.sentiment ?? null) as InboundSentiment | null
    const reason = receipt.classificationReason || 'Classified inbound message.'
    const summary = receipt.classificationSummary || receipt.excerpt || msg.subject || 'Inbound reply'
    const bounceSeverity = (receipt.bounceSeverity ?? null) as BounceSeverity | null
    const needsHumanReview = Boolean(receipt.needsHumanReview)
    const reviewReason = receipt.reviewReason ?? null

    // Notifications and non-hard structured bounces (soft / sender-block) never suppress, stop or touch the lead.
    if (category === 'notification' || (category === 'bounce' && !needsHumanReview && bounceSeverity && bounceSeverity !== 'hard')) {
      await updateReceipt(ctx, receipt, { completedAt: nowIso, lastError: null, leaseOwner: null, leaseUntil: null })
      return { handled: true, receiptId: receipt.id, receiptKey: receipt.receiptKey, category, sentiment: null, needsHumanReview: false }
    }

    const enrollment = receipt.enrollmentId ? await ctx.db.collection('enrollments').get(receipt.enrollmentId) : null
    const seq = enrollment ? await ctx.db.collection('sequences').get(enrollment.sequence) : null

    let leadV2Ref = receipt.leadV2Ref ?? enrollment?.leadV2Ref ?? null
    let personRef = receipt.personRef ?? enrollment?.personRef ?? null
    let organizationRef = receipt.organizationRef ?? enrollment?.organizationRef ?? null
    let targetAccountRef = receipt.targetAccountRef ?? enrollment?.targetAccountRef ?? null
    if (!leadV2Ref && receipt.leadRef) {
      const resolvedLegacy = await resolveLegacyLead(ctx, receipt.leadRef)
      if (resolvedLegacy) {
        leadV2Ref = resolvedLegacy.leadV2Ref
        personRef = personRef || resolvedLegacy.personRef
        organizationRef = organizationRef || resolvedLegacy.organizationRef
        targetAccountRef = targetAccountRef || resolvedLegacy.targetAccountRef
      }
    }
    if (!leadV2Ref) {
      await throwHoldersMissingForCurrentWorkspace(ctx, 'pipeline')
    }
    const activeLeadV2Ref = leadV2Ref!

    let marketRef = receipt.marketRef ?? null
    let messageRef = receipt.messageRef ?? null
    if (!personRef || !organizationRef || !targetAccountRef || !marketRef || !messageRef) {
      const leadRec = await readRecord(ctx, activeLeadV2Ref)
      personRef = personRef || str(leadRec?.person) || null
      organizationRef = organizationRef || str(leadRec?.organization) || null
      targetAccountRef = targetAccountRef || str(leadRec?.targetAccount) || null
      marketRef = marketRef || seq?.market || str(leadRec?.market) || null
      messageRef = messageRef || seq?.message || str(leadRec?.message) || null
      if (
        activeLeadV2Ref !== (receipt.leadV2Ref ?? null) ||
        personRef !== (receipt.personRef ?? null) ||
        organizationRef !== (receipt.organizationRef ?? null) ||
        targetAccountRef !== (receipt.targetAccountRef ?? null) ||
        marketRef !== (receipt.marketRef ?? null) ||
        messageRef !== (receipt.messageRef ?? null)
      ) {
        receipt = await updateReceipt(ctx, receipt, {
          leadV2Ref: activeLeadV2Ref,
          personRef,
          organizationRef,
          targetAccountRef,
          marketRef,
          messageRef,
        })
      }
    }

    const touchKind = touchKindFor(category, sentiment, needsHumanReview)

    // Effect 2: Durable Pipeline touch via `lead@2.touch` (Pipeline also records activity@1 in OpenCRM).
    if (!receipt.touchDoneAt && touchKind) {
      let touchInput = receipt.preparedTouchJson ? safeJsonParse<Record<string, unknown>>(receipt.preparedTouchJson) : null
      if (touchInput && typeof touchInput.lead === 'string' && touchInput.lead.startsWith('lead@1:')) {
        touchInput = { ...touchInput, lead: activeLeadV2Ref }
      }
      if (!touchInput) {
        const touchSummary = needsHumanReview
          ? `Human review needed (${category}): ${reviewReason ?? reason} — ${summary}`.slice(0, 1_000)
          : summary.slice(0, 1_000)
        const candidateTouch = {
          lead: activeLeadV2Ref,
          channel: 'email',
          direction: 'inbound',
          kind: touchKind,
          subject: (receipt.subject ?? '').slice(0, 300),
          summary: touchSummary,
          externalId: (receipt.rfcMessageId || receipt.messageId).slice(0, 200),
          ...(messageRef ? { message: messageRef } : {}),
        }
        const saved = await persistPreparedOnce(ctx, receipt, 'preparedTouchJson', candidateTouch, 4_000)
        receipt = saved.receipt
        touchInput = saved.payload
      }
      const touchRes = await callContract<{ touchId?: string }>(ctx, 'lead@2', 'touch', touchInput, {
        idempotencyKey: safeKey(`inbound-touch-v2:${receipt.receiptKey}`),
      })
      // Pipeline records the Playbooks angle outcome whenever `lead@2.touch` carries `message` and succeeds.
      const touchRecordedOutcome = Boolean(touchRes && typeof touchInput.message === 'string' && touchInput.message.trim())
      receipt = await updateReceipt(ctx, receipt, {
        touchDoneAt: nowIso,
        touchId: touchRes?.touchId ?? null,
        touchRecordedOutcome,
      })
    }

    // Effect 3a: Durable suppression ONLY on verified opt-out or structured hard DSN bounce (never when flagged for human review).
    if (!needsHumanReview && (category === 'unsubscribe' || category === 'bounce') && !receipt.suppressionDoneAt) {
      let suppressInput = receipt.preparedSuppressJson ? safeJsonParse<Record<string, unknown>>(receipt.preparedSuppressJson) : null
      if (!suppressInput) {
        const candidateSuppress = {
          email: recipientAddress,
          reason: category === 'bounce' ? 'hard_bounce' : 'unsubscribe',
          note: summary.slice(0, 300),
        }
        const saved = await persistPreparedOnce(ctx, receipt, 'preparedSuppressJson', candidateSuppress, 2_000)
        receipt = saved.receipt
        suppressInput = saved.payload
      }
      const suppressed = await callContract(ctx, 'lead@2', 'suppress', suppressInput, {
        idempotencyKey: safeKey(`inbound-suppress-v2:${receipt.receiptKey}`),
      })
      if (!suppressed) {
        await throwHoldersMissingForCurrentWorkspace(ctx, 'pipeline')
      }
      if (category === 'unsubscribe') {
        await recordPersonEmailObjection(ctx, {
          personRef,
          email: recipientAddress,
          source: `Outreach unsubscribe reply: ${summary.slice(0, 300)}`,
          idempotencyKey: safeKey(`inbound-object-v2:${receipt.receiptKey}`),
        })
      }
      receipt = await updateReceipt(ctx, receipt, { suppressionDoneAt: nowIso })
    }

    // Effect 3b: Durable sequence state update + unanswered-question escalation / human-review hold.
    if (!receipt.sequenceUpdatedAt) {
      const replyMeta = { category, sentiment, reason }
      if (needsHumanReview) {
        const holdUntil = new Date(now.getTime() + HUMAN_REVIEW_HOLD_DAYS * DAY_MS).toISOString()
        const activeEnrs = await ctx.db
          .collection('enrollments')
          .list({ where: { recipientAddress, status: { in: [...ACTIVE_ENROLLMENT_STATUSES] } }, limit: 50 })
        for (const e of activeEnrs) {
          const existingDue = e.nextStepAt ? Date.parse(e.nextStepAt) : 0
          await ctx.db.collection('enrollments').update(e.id, {
            nextStepAt: new Date(Math.max(existingDue, Date.parse(holdUntil))).toISOString(),
            lastError: NOTE.humanReview,
            lastReplyCategory: category,
            lastReplySentiment: sentiment,
            lastReplyReason: (reviewReason ?? reason).slice(0, 500),
          })
        }
        if (receipt.mailboxOwner && enrollment) {
          await ctx
            .notify({
              to: [receipt.mailboxOwner],
              key: safeKey(`review:${receipt.receiptKey}`),
              ...noticeFields(notices.humanReview(recipientName, (reviewReason ?? reason).slice(0, 200))),
              path: `/sequences/${enrollment.sequence}`,
              record: { collection: 'enrollments', id: enrollment.id },
              group: 'outreach-replies',
            })
            .catch(() => null)
        }
      } else if (category === 'unsubscribe' || category === 'bounce') {
        await stopRecipientEnrollments(ctx, recipientAddress, category === 'bounce' ? 'Hard bounce' : 'Asked to unsubscribe', {
          replyMeta,
        })
      } else if (category === 'auto_reply') {
        if (enrollment && ACTIVE_ENROLLMENT_STATUSES.includes(enrollment.status as (typeof ACTIVE_ENROLLMENT_STATUSES)[number])) {
          const resumeAt = autoReplyResumeAt(receipt.returnDate ?? null, seq, now)
          const existingDue = enrollment.nextStepAt ? Date.parse(enrollment.nextStepAt) : 0
          const nextDue = new Date(Math.max(existingDue, resumeAt.getTime())).toISOString()
          await ctx.db.collection('enrollments').update(enrollment.id, {
            nextStepAt: nextDue,
            lastReplyCategory: 'auto_reply',
            lastReplySentiment: null,
            lastReplyReason: reason.slice(0, 500),
          })
        }
      } else if (category === 'human_reply' && sentiment === 'negative') {
        await stopRecipientEnrollments(ctx, recipientAddress, `Negative reply: ${reason}`, { replyMeta })
      } else if (category === 'human_reply' && (sentiment === 'positive' || sentiment === 'neutral')) {
        if (receipt.unansweredQuestion) {
          const kbHits = await callContract<{ hits?: { title: string }[] }>(ctx, 'knowledge@1', 'search', {
            query: receipt.unansweredQuestion.slice(0, 200),
            limit: 2,
          }).catch(() => null)
          if (!kbHits?.hits?.length) {
            const existingEsc = await ctx.db
              .collection('escalations')
              .list({ where: { leadV2Ref: activeLeadV2Ref, status: 'open' }, limit: 20 })
            const dupEsc = existingEsc.some((e) => e.question === receipt.unansweredQuestion)
            if (!dupEsc) {
              await ctx.db.collection('escalations').insert({
                leadV2Ref: activeLeadV2Ref,
                personRef,
                organizationRef,
                recipientAddress,
                recipientName,
                question: receipt.unansweredQuestion.slice(0, 1_000),
                inboundExcerpt: stripQuotedText(msg.bodyText).slice(0, 2_000),
                status: 'open',
              })
            }
          }
        }

        if (enrollment && ACTIVE_ENROLLMENT_STATUSES.includes(enrollment.status as (typeof ACTIVE_ENROLLMENT_STATUSES)[number])) {
          await ctx.db.collection('enrollments').transition(enrollment.id, 'markReplied', {
            data: {
              stopReason: sentiment === 'positive' ? 'Replied with interest' : 'Replied',
              lastReplyCategory: 'human_reply',
              lastReplySentiment: sentiment,
              lastReplyReason: reason.slice(0, 500),
            },
          })
        }
        await stopRecipientEnrollments(ctx, recipientAddress, 'Replied to another sequence', {
          keep: enrollment?.id,
        })
        if (receipt.mailboxOwner && enrollment) {
          await ctx
            .notify({
              to: [receipt.mailboxOwner],
              key: safeKey(`reply:${receipt.receiptKey}`),
              ...noticeFields(notices.reply(recipientName, summary.slice(0, 200))),
              path: `/sequences/${enrollment.sequence}`,
              record: { collection: 'enrollments', id: enrollment.id },
              group: 'outreach-replies',
            })
            .catch(() => null)
        }
      }
      receipt = await updateReceipt(ctx, receipt, { sequenceUpdatedAt: nowIso })
    }

    const isPositiveOrNeutral = !needsHumanReview && category === 'human_reply' && (sentiment === 'positive' || sentiment === 'neutral')

    // Effect 4: Durable reply draft proposal via `lead@2.propose` (write prepared payload once, only if empty).
    if (isPositiveOrNeutral && !receipt.proposalDoneAt) {
      let proposalInput = receipt.preparedProposalJson ? safeJsonParse<Record<string, unknown>>(receipt.preparedProposalJson) : null
      if (proposalInput && typeof proposalInput.lead === 'string' && proposalInput.lead.startsWith('lead@1:')) {
        proposalInput = { ...proposalInput, lead: activeLeadV2Ref }
      }
      let nextStep = (receipt.proposalNextStep ?? null) as ReplyNextStep | null

      if (!proposalInput || !nextStep) {
        const [briefing, dossierFacts, marketRec, messageRec, orgRec, priorLogs] = await Promise.all([
          marketRef ? fetchMarketBriefing(ctx, marketRef, false) : Promise.resolve(null),
          fetchLeadDossier(ctx, activeLeadV2Ref),
          marketRef ? readRecord(ctx, marketRef) : Promise.resolve(null),
          messageRef ? readRecord(ctx, messageRef) : Promise.resolve(null),
          organizationRef ? readRecord(ctx, organizationRef) : Promise.resolve(null),
          ctx.db.collection('sendLog').list({
            where: { leadV2Ref: activeLeadV2Ref },
            orderBy: { field: 'createdAt', direction: 'asc' },
            limit: 20,
          }),
        ])

        const reviewedAngle = messageRec && isReviewedAngleState(messageRec.state) ? angleFromRecord(messageRec) : null
        const language = seq?.marketLanguage || briefing?.language || str(marketRec?.language) || 'en'
        const timeZone = normalizeTimeZone(seq?.timeZone || str(marketRec?.timeZone))
        const marketName = seq?.marketName || briefing?.name || str(marketRec?.name) || 'Target market'
        const allowedLinks = extractAllowedLinks(briefing, seq?.stepBriefs)

        let knowledgeExcerpts = ''
        const kbQuery = (stripQuotedText(msg.bodyText).slice(0, 180) || msg.subject || marketName).slice(0, 200)
        const kb = await callContract<{ hits?: { title: string; excerpt?: string }[] }>(ctx, 'knowledge@1', 'search', {
          query: kbQuery,
          limit: 3,
        }).catch(() => null)
        if (kb?.hits?.length) knowledgeExcerpts = kb.hits.map((h) => `- ${h.title}: ${h.excerpt ?? ''}`).join('\n')

        const replyDraft = await generateReplyDraft(ctx, {
          now,
          timeZone,
          senderName: receipt.senderName || 'Account Manager',
          marketName,
          language,
          briefing,
          angle: reviewedAngle,
          dossierFacts,
          knowledgeExcerpts,
          threadHistory: priorLogs.map((l) => ({
            direction: l.direction,
            at: l.createdAt,
            subject: l.subject ?? '',
            body: l.excerpt ?? '',
          })),
          inboundFrom: receipt.fromEmail,
          inboundSubject: receipt.subject ?? '',
          inboundBody: stripQuotedText(msg.bodyText).slice(0, 3_000),
          recipientName,
          accountName: str(orgRec?.name),
          allowedLinks,
        })

        const bodyWithSig = receipt.senderSignature?.trim()
          ? `${replyDraft.body}\n\n--\n${receipt.senderSignature.trim()}`
          : replyDraft.body

        const candidateProposal = {
          lead: activeLeadV2Ref,
          channel: 'email',
          kind: 'reply',
          subject: replyDraft.subject,
          body: bodyWithSig.slice(0, 20_000),
          rationale: `[nextStep:${replyDraft.nextStep}] ${replyDraft.rationale}`.slice(0, 1_000),
          ...(receipt.mailboxKey.includes('@') ? { senderAddress: normalizeEmail(receipt.mailboxKey) } : {}),
          ...(messageRef ? { message: messageRef } : {}),
        }

        // Write prepared proposal payload once (only if still empty) so retries always reuse the identical payload.
        const saved = await persistPreparedOnce(ctx, receipt, 'preparedProposalJson', candidateProposal, 25_000, {
          proposalNextStep: replyDraft.nextStep,
        })
        receipt = saved.receipt
        proposalInput = saved.payload
        nextStep = (receipt.proposalNextStep ?? replyDraft.nextStep) as ReplyNextStep
      }

      const proposed = await callContract<{ proposalId?: string | null; status?: string }>(ctx, 'lead@2', 'propose', proposalInput, {
        idempotencyKey: safeKey(`reply-prop-v2:${receipt.receiptKey}`),
      })
      receipt = await updateReceipt(ctx, receipt, {
        proposalDoneAt: nowIso,
        proposalId: proposed?.proposalId ?? null,
        proposalNextStep: nextStep,
      })
    }

    // Effect 5: Durable, idempotent deal opening per lead via `deal@2.open` (OpenCRM default pipeline's first open stage).
    if (isPositiveOrNeutral && !receipt.dealDoneAt) {
      let dealV2Ref: string | null = null
      if (organizationRef || personRef) {
        const [existingDeal] = await ctx.db.collection('leadDeals').list({ where: { leadV2Ref: activeLeadV2Ref }, limit: 1 })
        const legacyExistingDeal =
          !existingDeal && receipt.leadRef
            ? (await ctx.db.collection('leadDeals').list({ where: { leadRef: receipt.leadRef }, limit: 1 }))[0]
            : undefined
        const foundDeal = existingDeal ?? legacyExistingDeal
        if (foundDeal) {
          dealV2Ref = foundDeal.dealV2Ref ?? foundDeal.dealRef ?? null
        } else {
          let dealInput = receipt.preparedDealJson ? safeJsonParse<Record<string, unknown>>(receipt.preparedDealJson) : null
          // Discard pre-upgrade deal@1 prepared payloads that named `account` instead of `organization`/`person`.
          if (dealInput && 'account' in dealInput && !('organization' in dealInput) && !('person' in dealInput)) {
            dealInput = null
          }
          if (!dealInput) {
            const pipeInfo = await fetchDefaultDealPipelineStage(ctx)
            if (pipeInfo) {
              const orgRec = organizationRef ? await readRecord(ctx, organizationRef) : null
              const orgName = str(orgRec?.name).trim() || recipientName
              const dealTitle = `${orgName} — ${seq?.name || 'Inbound reply'}`.slice(0, 200)
              const candidateDeal = {
                title: dealTitle,
                ...(organizationRef ? { organization: organizationRef } : {}),
                ...(personRef ? { person: personRef } : {}),
                pipeline: pipeInfo.pipeline,
                ...(pipeInfo.stage ? { stage: pipeInfo.stage } : {}),
              }
              const saved = await persistPreparedOnce(ctx, receipt, 'preparedDealJson', candidateDeal, 2_000)
              receipt = saved.receipt
              dealInput = saved.payload
            }
          }
          if (dealInput) {
            const opened = await callContract<{ id: string }>(ctx, 'deal@2', 'open', dealInput, {
              idempotencyKey: safeKey(`deal-v2-open:${activeLeadV2Ref}`),
            })
            if (opened?.id) {
              dealV2Ref = opened.id
              await ctx.db
                .collection('leadDeals')
                .insert({
                  leadV2Ref: activeLeadV2Ref,
                  personRef,
                  organizationRef,
                  dealV2Ref: opened.id,
                  openedFromReceiptKey: receipt.receiptKey,
                })
                .catch(() => null)
            }
          }
        }
      }
      receipt = await updateReceipt(ctx, receipt, {
        dealDoneAt: nowIso,
        dealV2Ref,
      })
    }

    // Effect 6a: Commit `sendLog` journal insert + receipt's `sendLogDoneAt` marker in one atomic transaction.
    if (!receipt.sendLogDoneAt && receipt.journalStatus !== 'recorded' && receipt.mailboxRecordId && touchKind && touchKind !== 'note') {
      const journalKey = safeKey(`in:${receipt.receiptKey}`)
      const existingLogs = await ctx.db.collection('sendLog').list({ where: { dedupeKey: journalKey }, limit: 1 })
      const entries =
        existingLogs.length === 0
          ? [
              {
                collection: 'sendLog',
                data: {
                  mailbox: receipt.mailboxRecordId,
                  enrollment: enrollment?.id ?? null,
                  leadV2Ref: activeLeadV2Ref,
                  personRef,
                  organizationRef,
                  recipientAddress,
                  direction: 'inbound',
                  kind: touchKind,
                  units: category === 'bounce' || category === 'unsubscribe' ? -1 : 1,
                  subject: (receipt.subject ?? '').slice(0, 300) || null,
                  externalMessageId: (receipt.providerMessageId || receipt.rfcMessageId || receipt.messageId).slice(0, 200),
                  rfcMessageId: receipt.rfcMessageId ?? null,
                  threadId: receipt.threadId ?? null,
                  dedupeKey: journalKey,
                  excerpt: summary.slice(0, 1_000),
                  classification: category,
                  sentiment,
                  classificationReason: reason.slice(0, 500),
                  nextStep: receipt.proposalNextStep ?? null,
                },
              },
            ]
          : []
      receipt = await ctx.db.collection('inboundReceipts').transition(receipt.id, 'recordSendLog', {
        expectedVersion: receipt.version,
        data: { sendLogDoneAt: nowIso },
        entries,
      })
    }

    // Effect 6b: Playbooks angle outcome — Pipeline already owns it when `lead@2.touch` carried `message` and succeeded;
    // where an explicit call is still needed, mark `outcomeDoneAt` complete ONLY after Playbooks succeeds.
    const outcomeKind = !needsHumanReview ? outcomeKindFor(category, sentiment) : null
    if (!receipt.outcomeDoneAt) {
      if (messageRef && outcomeKind && !receipt.touchRecordedOutcome) {
        let outcomeInput = receipt.preparedOutcomeJson ? safeJsonParse<Record<string, unknown>>(receipt.preparedOutcomeJson) : null
        if (!outcomeInput) {
          const candidateOutcome = {
            message: messageRef,
            channel: 'email',
            kind: outcomeKind,
            note: summary.slice(0, 250),
          }
          const saved = await persistPreparedOnce(ctx, receipt, 'preparedOutcomeJson', candidateOutcome, 2_000)
          receipt = saved.receipt
          outcomeInput = saved.payload
        }
        const outcomeRes = await callContract(ctx, 'message@1', 'recordOutcome', outcomeInput, {
          idempotencyKey: safeKey(`outcome-in:${receipt.receiptKey}`),
        })
        if (!outcomeRes) {
          throw new OpenBaseError(503, 'playbooks_unavailable', 'Playbooks did not record the angle outcome; the receipt will be retried.')
        }
      }
      receipt = await updateReceipt(ctx, receipt, { outcomeDoneAt: nowIso })
    }

    await updateReceipt(ctx, receipt, { completedAt: nowIso, lastError: null, leaseOwner: null, leaseUntil: null })
    return {
      handled: true,
      receiptId: receipt.id,
      receiptKey: receipt.receiptKey,
      category,
      sentiment,
      nextStep: receipt.proposalNextStep ?? null,
      dealId: receipt.dealV2Ref ?? receipt.dealId ?? null,
      proposalId: receipt.proposalId ?? null,
      needsHumanReview,
    }
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'conflict') {
      return {
        handled: false,
        duplicate: true,
        receiptId: receipt.id,
        receiptKey: receipt.receiptKey,
      }
    }
    await ctx.db
      .collection('inboundReceipts')
      .update(receipt.id, { leaseOwner: null, leaseUntil: null, lastError: errorText(err).slice(0, 500) }, { expectedVersion: receipt.version })
      .catch(() => null)
    throw err
  }
}

/**
 * Shared durable inbound handler used by BOTH `replyPollTick` (Gmail / Graph)
 * and `processInboundTimer` (handed off from `mail: received` and `processInboundReply`)
 * so ALL Pipeline effects execute under ONE principal (`as: 'app'`).
 */
export async function processInboundMessage(
  ctx: Ctx,
  msg: NormalizedInboundMessage,
  now: Date = new Date(),
): Promise<InboundHandleResult> {
  const rules = classifyInboundRules(msg)
  if (rules.isSelfSend) return { handled: false }

  const { rfcMessageId, providerMessageId } = resolveMessageIds(msg)
  const identity = buildCanonicalReceiptIdentity({
    mailboxKey: msg.mailboxKey,
    rfcMessageId,
    fromEmail: msg.fromEmail,
    dateHeader: msg.dateHeader ?? readHeader(msg.headers, 'date'),
    receivedAt: msg.receivedAt,
    subject: msg.subject,
    bodyText: msg.bodyText,
  })

  // Fast-path: if a receipt already exists for this canonical identity, resume matched receipts;
  // if the existing receipt is still `unmatched` and this delivery now matches, promote it atomically.
  const [existing] = await ctx.db.collection('inboundReceipts').list({ where: { receiptKey: identity.receiptKey }, limit: 1 })
  if (existing) {
    if (existing.status === 'unmatched' || (!existing.leadV2Ref && !existing.leadRef)) {
      const target = await matchInboundTarget(ctx, msg, rules)
      if (!target) return resumeInboundReceipt(ctx, existing, now)
      if (await wasHandledInLegacyJournal(ctx, target.mailboxRecordId, providerMessageId, rfcMessageId)) {
        return { handled: true, duplicate: true, receiptKey: identity.receiptKey }
      }
      const promoted = await promoteUnmatchedReceipt(ctx, existing, identity, providerMessageId, msg, target)
      if (!promoted) {
        return { handled: false, duplicate: true, receiptId: existing.id, receiptKey: existing.receiptKey }
      }
      return resumeInboundReceipt(ctx, promoted, now)
    }
    const isLeased = Boolean(existing.leaseUntil && Date.parse(existing.leaseUntil) > now.getTime())
    if (providerMessageId && !existing.providerMessageId && !isLeased) {
      await ctx.db
        .collection('inboundReceipts')
        .update(existing.id, { providerMessageId: providerMessageId.slice(0, 200) }, { expectedVersion: existing.version })
        .catch(() => null)
    }
    return resumeInboundReceipt(ctx, existing, now)
  }

  const target = await matchInboundTarget(ctx, msg, rules)
  if (!target) {
    const { receipt } = await recordUnmatchedInboundReceipt(ctx, identity, providerMessageId, msg, now)
    return {
      handled: false,
      unmatched: true,
      ...(receipt ? { receiptId: receipt.id, needsHumanReview: true } : {}),
      receiptKey: identity.receiptKey,
    }
  }

  // Upgrade overlap protection: skip messages already recorded in the legacy sendLog journal before W5 receipts existed.
  if (await wasHandledInLegacyJournal(ctx, target.mailboxRecordId, providerMessageId, rfcMessageId)) {
    return { handled: true, duplicate: true, receiptKey: identity.receiptKey }
  }

  const { receipt } = await loadOrCreateReceipt(ctx, identity, providerMessageId, msg, target)
  if (!receipt) {
    return { handled: false, duplicate: true, receiptKey: identity.receiptKey }
  }
  return resumeInboundReceipt(ctx, receipt, now)
}

/** Hourly worker that drains unfinished inbound receipts after any transient failure or mid-flow crash. */
export async function drainUnfinishedInboundReceipts(
  ctx: Ctx,
  now: Date = new Date(),
): Promise<{ checked: number; completed: number; failed: number }> {
  const pending = await ctx.db.collection('inboundReceipts').list({
    where: { completedAt: null },
    orderBy: { field: 'createdAt', direction: 'asc' },
    limit: 50,
  })
  let completed = 0
  let failed = 0
  for (const row of pending) {
    try {
      const res = await resumeInboundReceipt(ctx, row, now)
      if (res.handled) completed += 1
    } catch (err) {
      failed += 1
      await ctx.db.collection('inboundReceipts').update(row.id, { lastError: errorText(err).slice(0, 500) }).catch(() => null)
    }
  }
  return { checked: pending.length, completed, failed }
}
