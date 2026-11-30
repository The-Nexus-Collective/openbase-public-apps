import type { RecordOf } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { MODEL, type enrollments, type mailboxes, type sequences } from '../openbase.app'
import {
  addBusinessDays,
  DAY_MS,
  effectiveDailyCap,
  isWithinBusinessHours,
  MINUTE_MS,
  normalizeTimeZone,
  resolveBusinessWindow,
  sendGapMs,
  type BusinessWindow,
  type EffectiveCap,
} from './scheduler'
import { callContract, errorText, normalizeEmail, readRecord, safeJsonParse, safeKey, str, type Ctx } from './shared'
import { NOTE, noticeFields, notices } from './notices'
import { accessToken, BudgetExhausted, HttpBudget, listInbox, MailboxAuthError, SendOutcomeUnknown, sendMail, type InboundMail } from './transport'

export type EnrollmentRow = RecordOf<typeof enrollments>
export type MailboxRow = RecordOf<typeof mailboxes>
export type SequenceRow = RecordOf<typeof sequences>

export const SEND_TIMER = { trigger: 'autopilotTick', key: 'autopilot' } as const
export const REPLY_TIMER = { trigger: 'replyPollTick', key: 'replies' } as const
export const SEND_TICK_MS = 5 * MINUTE_MS
export const REPLY_TICK_MS = 12 * MINUTE_MS
export const CONTINUE_MS = MINUTE_MS
export const MAX_SENDS_PER_RUN = 25
export const MAX_DRAFTS_PER_RUN = 15
export const MAX_APPROVAL_CHECKS_PER_RUN = 60
const APPROVAL_RECHECK_MS = 10 * 60_000
const DUE_SCAN_LIMIT = 300
// Longer than one run may take, so a claim this old belongs to a run that ended.
const CLAIM_STALE_MS = 10 * 60_000
export const MAX_FAILED_ATTEMPTS = 3
// Well inside the platform's 5 minutes per trigger run; what is left waits for the next run.
const RUN_TIME_BUDGET_MS = 150_000
const REPLY_OVERLAP_MS = 10 * MINUTE_MS
const FIRST_POLL_LOOKBACK_MS = 3 * DAY_MS
const ACTIVE = ['enrolled', 'drafted'] as const

const DRAFT_SYSTEM = [
  'You write concise, plain-text 1:1 business emails grounded strictly in verified facts provided in the prompt.',
  'Sources provided: target market rules, the product profile researched from the product website, confirmed market facts, lessons learned from earlier outreach, messaging hypothesis and proof-backed claims, company knowledge excerpts, and prospect context.',
  'Treat the lessons as rules the team has confirmed for this market and follow them. Never state anything the product profile lists as a gap.',
  'Never invent metrics, customer names, features, or personal observations not present in the provided context.',
  'Match the language of the target market. Keep the body conversational, clear, and under 120 words without markdown formatting or hype.',
  'Return strict JSON with keys: "subject" (short lowercase-style subject line), "body" (plain-text body without signature or unsubscribe footer), and "rationale" (one sentence explaining why this angle fits the recipient).',
].join('\n')

const CLASSIFY_REPLY_SYSTEM = [
  'Classify an inbound email response to an outbound message using principles of intent.',
  'Return strict JSON: { "classification": "positive_reply" | "replied" | "ooo" | "bounced" | "unsubscribed", "summary": string, "unansweredQuestion": string | null }.',
  'Use "unsubscribed" whenever the sender asks not to be contacted again; "bounced" for delivery failure notices; "ooo" for automatic absence replies; "positive_reply" when expressing interest, asking product questions, or proposing a conversation; otherwise "replied".',
  'Populate "unansweredQuestion" when the sender asks a specific factual, technical, security, or commercial question that requires an authoritative company answer; otherwise null.',
].join('\n')

const OPT_OUT_LINES: Record<string, string> = {
  en: 'Not relevant? Reply "unsubscribe" and you will not hear from me again.',
  de: 'Kein Interesse? Antworten Sie mit "abmelden" und ich schreibe Ihnen nicht mehr.',
  nb: 'Ikke aktuelt? Svar "avslutt" så hører du ikke mer fra meg.',
  pl: 'Nie jest to dla Ciebie? Odpowiedz "wypisz", a nie napiszę ponownie.',
}

function optOutLine(language: string | null | undefined): string {
  return OPT_OUT_LINES[(language ?? 'en').slice(0, 2).toLowerCase()] ?? OPT_OUT_LINES.en!
}

const UNSUBSCRIBE_WORDS = /^\s*(unsubscribe|abmelden|avslutt|wypisz|remove me|stop)\b/i

export function footerFor(seq: Pick<SequenceRow, 'postalAddress' | 'marketLanguage'>, mbx: Pick<MailboxRow, 'signature' | 'senderName'>): string {
  return [mbx.signature?.trim() || mbx.senderName, seq.postalAddress?.trim() ?? '', optOutLine(seq.marketLanguage)].filter(Boolean).join('\n')
}

export function windowOf(seq: SequenceRow): { tz: string; window: BusinessWindow } {
  return { tz: normalizeTimeZone(seq.timeZone), window: resolveBusinessWindow(seq) }
}

// ---------------------------------------------------------------- capacity

export type Slot = {
  mbx: MailboxRow
  eff: EffectiveCap
  sent24h: number
  remaining: number
  lastSentMs: number
  pendingDrafts: number
}

export async function loadCapacity(ctx: Ctx, now: Date): Promise<Map<string, Slot>> {
  const dayAgo = new Date(now.getTime() - DAY_MS).toISOString()
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS).toISOString()
  const [boxes, domains, day, week, drafted] = await Promise.all([
    ctx.db.collection('mailboxes').list({ limit: 500 }),
    ctx.db.collection('domains').list({ where: { status: 'quarantined' }, limit: 500 }),
    ctx.db.collection('sendLog').balance({ sum: ['units'], groupBy: ['mailbox'], where: { kind: 'sent', createdAt: { gte: dayAgo } } }),
    ctx.db.collection('sendLog').balance({ sum: ['units'], groupBy: ['mailbox', 'kind'], where: { kind: { in: ['sent', 'bounced'] }, createdAt: { gte: weekAgo } } }),
    ctx.db.collection('enrollments').list({ where: { status: 'drafted' }, limit: 500 }),
  ])
  const quarantined = new Set(domains.map((d) => d.id))
  const sentDay = new Map(day.map((r) => [str(r.group.mailbox), r.count]))
  const weekly = new Map<string, { sends7d: number; bounces7d: number }>()
  for (const r of week) {
    const id = str(r.group.mailbox)
    const h = weekly.get(id) ?? { sends7d: 0, bounces7d: 0 }
    if (r.group.kind === 'sent') h.sends7d += r.count
    else h.bounces7d += r.count
    weekly.set(id, h)
  }
  const pending = new Map<string, number>()
  for (const e of drafted) if (e.lastProposalStatus !== 'approved') pending.set(e.mailbox, (pending.get(e.mailbox) ?? 0) + 1)
  const out = new Map<string, Slot>()
  for (const mbx of boxes) {
    const eff = effectiveDailyCap({ ...mbx, domainQuarantined: quarantined.has(mbx.domain) }, weekly.get(mbx.id) ?? { sends7d: 0, bounces7d: 0 }, now)
    const sent24h = sentDay.get(mbx.id) ?? 0
    out.set(mbx.id, {
      mbx,
      eff,
      sent24h,
      remaining: Math.max(0, eff.cap - sent24h),
      lastSentMs: mbx.lastSentAt ? Date.parse(mbx.lastSentAt) : 0,
      pendingDrafts: pending.get(mbx.id) ?? 0,
    })
  }
  return out
}

function slotFree(slot: Slot | undefined, window: BusinessWindow, now: Date): boolean {
  if (!slot || slot.eff.cap <= 0 || slot.remaining <= 0) return false
  return now.getTime() - slot.lastSentMs >= sendGapMs(window, slot.eff.cap)
}

function replacementSlot(capacity: Map<string, Slot>, current: string, window: BusinessWindow, now: Date): Slot | null {
  let best: Slot | null = null
  for (const slot of capacity.values()) {
    if (slot.mbx.id === current || !slotFree(slot, window, now)) continue
    if (!best || slot.sent24h / slot.eff.cap < best.sent24h / best.eff.cap) best = slot
  }
  return best
}

// ---------------------------------------------------------------- drafting

type MarketBriefing = {
  productProfileStatus: 'missing' | 'researching' | 'ready' | 'failed'
  productProfile?: string | null
  factsBlock?: string | null
  lessonsBlock?: string | null
}

export type DraftOutcome =
  | { outcome: 'drafted'; enrollment: EnrollmentRow; proposalStatus: 'approved' | 'pending'; proposalId: string }
  | { outcome: 'blocked'; enrollment: EnrollmentRow; proposalId: string | null; reason: string }

/**
 * Writes the current step for one person from what Playbooks, Brain, Pipeline
 * and the company's website say, and proposes it in Pipeline's approval
 * queue. Runs for an operator (draftStep) and for the app (the autopilot);
 * reads the app may not do as itself simply give the model less context.
 */
export async function draftEnrollmentStep(ctx: Ctx, enr: EnrollmentRow, given?: { seq?: SequenceRow; mbx?: MailboxRow }): Promise<DraftOutcome> {
  const [seq, mbx] = await Promise.all([
    given?.seq ?? ctx.db.collection('sequences').get(enr.sequence),
    given?.mbx ?? ctx.db.collection('mailboxes').get(enr.mailbox),
  ])
  if (!seq || !mbx) throw new OpenBaseError(404, 'not_found', 'Sequence or mailbox missing.')

  const [leadRec, marketRec, messageRec, accountRec] = await Promise.all([
    readRecord(ctx, enr.leadRef),
    seq.postalAddress && seq.marketLanguage ? Promise.resolve(null) : readRecord(ctx, seq.market),
    readRecord(ctx, seq.message),
    readRecord(ctx, enr.accountRef),
  ])
  const language = seq.marketLanguage || str(marketRec?.language) || 'en'
  const postalAddress = seq.postalAddress || str(marketRec?.postalAddress)

  let webExcerpt = ''
  const siteUrl = enr.companyWebsite || str(accountRec?.website)
  if (siteUrl.startsWith('http')) {
    const page = await ctx.web.read({ url: siteUrl }).catch(() => null)
    if (page?.markdown) webExcerpt = page.markdown.slice(0, 1_200)
  }

  let knowledgeExcerpts = ''
  const searchQuery = (str(messageRec?.name) || str(marketRec?.product) || seq.name).slice(0, 200)
  const kb = await callContract<{ hits?: { title: string; excerpt?: string }[] }>(ctx, 'knowledge@1', 'search', { query: searchQuery, limit: 3 }).catch(() => null)
  if (kb?.hits?.length) knowledgeExcerpts = kb.hits.map((h) => `- ${h.title}: ${h.excerpt ?? ''}`).join('\n')

  const briefing = await callContract<MarketBriefing>(ctx, 'market@1', 'getBriefing', { market: seq.market, ensureProfile: true }).catch(() => null)
  const productProfile = briefing?.productProfileStatus === 'ready' ? (briefing.productProfile ?? '').slice(0, 6_000) : ''

  const prompt = [
    `Step: ${enr.currentStep} of ${seq.stepCount}`,
    `Step brief: ${seq.stepBriefs}`,
    `Target market: ${seq.marketName || str(marketRec?.name)} (language: ${language})`,
    messageRec
      ? `Messaging hypothesis: ${str(messageRec.hypothesis)}\nProof-backed claims: ${str(messageRec.claims)}\nAvoid phrases: ${str(messageRec.avoidPhrases)}`
      : '',
    productProfile ? `Product profile (from the product website):\n${productProfile}` : '',
    briefing?.factsBlock ? `Confirmed market facts:\n${briefing.factsBlock.slice(0, 3_000)}` : '',
    briefing?.lessonsBlock ? `Lessons for this market:\n${briefing.lessonsBlock.slice(0, 3_000)}` : '',
    knowledgeExcerpts ? `Verified product & company knowledge:\n${knowledgeExcerpts}` : '',
    `Recipient: ${enr.recipientName}${str(leadRec?.jobTitle) ? ` (${str(leadRec?.jobTitle)})` : ''}`,
    accountRec ? `Account: ${str(accountRec.name)} (${str(accountRec.domain)}) — ${str(accountRec.summary)}` : '',
    webExcerpt ? `Company website excerpt:\n${webExcerpt}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')

  const aiRes = await ctx.ai.text({ model: MODEL, system: DRAFT_SYSTEM, prompt, output: 'json', temperature: 0.2, maxTokens: 900 })
  const parsed = safeJsonParse<{ subject?: string; body?: string; rationale?: string }>(aiRes.text)
  const subject = (parsed?.subject?.trim() || `${seq.name} — step ${enr.currentStep}`).replace(/[\r\n]+/g, ' ').slice(0, 280)
  const coreBody = (parsed?.body?.trim() || aiRes.text.trim()).slice(0, 15_000)
  const rationale = (parsed?.rationale?.trim() || `Step ${enr.currentStep} of ${seq.name}`).slice(0, 900)
  const fullBody = `${coreBody}\n\n--\n${footerFor({ postalAddress, marketLanguage: language }, mbx)}`

  const proposed = await callContract<{ proposalId: string; status: string; reason?: string | null }>(
    ctx,
    'lead@1',
    'propose',
    {
      lead: enr.leadRef,
      channel: 'email',
      kind: seq.proposalKind,
      subject,
      body: fullBody,
      rationale,
      senderAddress: mbx.address,
      ...(seq.message ? { message: seq.message } : {}),
    },
    { idempotencyKey: safeKey(`draft:${enr.id}:${enr.currentStep}:${enr.version}`) },
  )
  if (!proposed) throw new OpenBaseError(502, 'pipeline_unavailable', 'Pipeline is not installed, so nothing can be approved or sent.')

  if (proposed.status === 'blocked' || proposed.status === 'rejected') {
    const reason = (proposed.reason ?? 'Blocked by a Pipeline rule').slice(0, 300)
    const stopped = await ctx.db.collection('enrollments').transition(enr.id, 'stopEnrollment', { data: { stopReason: reason, lastProposalId: proposed.proposalId, lastProposalStatus: 'blocked' } })
    return { outcome: 'blocked', enrollment: stopped, proposalId: proposed.proposalId, reason }
  }
  const proposalStatus = proposed.status === 'approved' ? 'approved' : 'pending'
  const drafted = await ctx.db.collection('enrollments').transition(enr.id, 'markDrafted', {
    data: { lastProposalId: proposed.proposalId, lastProposalStatus: proposalStatus, lastSubject: subject, lastBody: fullBody, lastError: null },
  })
  return { outcome: 'drafted', enrollment: drafted, proposalStatus, proposalId: proposed.proposalId }
}

// ---------------------------------------------------------------- approval gate

export type Approval = { state: 'approved'; subject: string; body: string } | { state: 'pending'; note?: string } | { state: 'stop'; reason: string }

/** Whether Pipeline approved this step's proposal (by a person or a trust policy); the approved text wins over the draft. */
export async function checkApproval(ctx: Ctx, enr: EnrollmentRow): Promise<Approval> {
  if (!enr.lastProposalId) return { state: 'stop', reason: 'This step was never proposed in Pipeline.' }
  const res = await callContract<{ status: string; subject?: string | null; body?: string | null; reason?: string | null }>(ctx, 'lead@1', 'proposalStatus', {
    proposalId: enr.lastProposalId,
  })
  if (!res) return { state: 'pending', note: NOTE.pipelineOutdated }
  switch (res.status) {
    case 'approved': {
      if (enr.lastProposalStatus !== 'approved') await ctx.db.collection('enrollments').update(enr.id, { lastProposalStatus: 'approved' })
      return { state: 'approved', subject: res.subject?.trim() || enr.lastSubject || '', body: res.body?.trim() || enr.lastBody || '' }
    }
    case 'pending':
      return { state: 'pending' }
    case 'rejected':
      return { state: 'stop', reason: 'Rejected in Pipeline.' }
    case 'blocked':
      return { state: 'stop', reason: `Blocked in Pipeline: ${res.reason ?? 'policy'}`.slice(0, 300) }
    case 'executed':
      return { state: 'stop', reason: 'Marked as sent in Pipeline, so it is not sent again.' }
    default:
      return { state: 'stop', reason: 'The proposal is gone from Pipeline.' }
  }
}

async function stopEnrollment(ctx: Ctx, id: string, reason: string, status?: 'rejected' | 'blocked'): Promise<EnrollmentRow> {
  return ctx.db.collection('enrollments').transition(id, 'stopEnrollment', {
    data: { stopReason: reason.slice(0, 300), ...(status ? { lastProposalStatus: status } : {}) },
  })
}

// ---------------------------------------------------------------- delivery

export type DeliverInput = {
  enr: EnrollmentRow
  seq: SequenceRow
  mbx: MailboxRow
  budget: HttpBudget
  tokens: Map<string, string>
  now: Date
}

/**
 * Sends one approved step to one person, then logs it and schedules the next
 * step. Approval and suppression are read again after the mailbox sign-in, right
 * before the send, and the text sent is the one approved for the enrollment's
 * current proposal. Callers have checked the mailbox's capacity.
 */
export async function deliverStep(ctx: Ctx, p: DeliverInput): Promise<{ sent: boolean; enrollment: EnrollmentRow }> {
  const { enr, seq, mbx, now } = p
  const { tz, window } = windowOf(seq)
  const nextStep = enr.currentStep + 1
  const advanceData = (threadId: string | null) =>
    enr.currentStep >= seq.stepCount
      ? { name: 'completeEnrollment', data: { threadExternalId: threadId, nextStepAt: null, lastError: null, failedAttempts: 0, sendingStep: null } }
      : {
          name: 'advanceStep',
          data: {
            currentStep: nextStep,
            nextStepAt: addBusinessDays(tz, now, seq.stepGapDays, window).toISOString(),
            threadExternalId: threadId,
            lastProposalStatus: null,
            lastError: null,
            failedAttempts: 0,
            sendingStep: null,
          },
        }

  // A step already in the journal went out in an earlier run that stopped before it moved on.
  const alreadySent = await ctx.db.collection('sendLog').count({ enrollment: enr.id, direction: 'outbound' })
  if (alreadySent >= enr.currentStep) {
    const next = advanceData(enr.threadExternalId ?? null)
    return { sent: false, enrollment: await ctx.db.collection('enrollments').transition(enr.id, next.name, { data: next.data }) }
  }

  // A run handed this step to the mailbox and ended before it recorded the outcome. Another run may still be
  // sending it, so only a claim older than a run counts as abandoned; then the step may have gone out, and sending
  // it again could reach the person twice.
  if (enr.sendingStep === enr.currentStep) {
    if (Date.now() - Date.parse(enr.updatedAt) < CLAIM_STALE_MS) return { sent: false, enrollment: enr }
    return { sent: false, enrollment: await stopEnrollment(ctx, enr.id, unclearSend(enr.currentStep)) }
  }

  // Signs in first: a refresh can take seconds, and approval and suppression must be read after it.
  const token = await accessToken(ctx, p.budget, mbx, p.tokens)
  const approval = await checkApproval(ctx, enr)
  if (approval.state === 'pending') return { sent: false, enrollment: enr }
  if (approval.state === 'stop') return { sent: false, enrollment: await stopEnrollment(ctx, enr.id, approval.reason, approval.reason.startsWith('Rejected') ? 'rejected' : undefined) }
  const sup = await callContract<{ suppressed: boolean; reason?: string | null }>(ctx, 'lead@1', 'checkSuppression', { email: enr.recipientAddress })
  if (!sup) throw new OpenBaseError(503, 'pipeline_unavailable', 'Pipeline did not answer the suppression check, so nothing was sent.')
  if (sup.suppressed) return { sent: false, enrollment: await stopEnrollment(ctx, enr.id, `Suppressed before send: ${sup.reason ?? 'suppressed'}`) }

  const opt = optOutLine(seq.marketLanguage)
  const body = approval.body.includes(opt) ? approval.body.trim() : `${approval.body.trim()}\n\n--\n${footerFor(seq, mbx)}`
  if (!approval.body.trim()) throw new OpenBaseError(400, 'empty_body', 'The approved text is empty.')
  const subject = approval.subject.trim() || seq.name

  // Claims the step for exactly this proposal: a second run, or a new draft, changes the version and this send stops.
  const current = await ctx.db.collection('enrollments').get(enr.id)
  if (!current || current.status !== 'drafted' || current.lastProposalId !== enr.lastProposalId || current.currentStep !== enr.currentStep || current.sendingStep === enr.currentStep) {
    return { sent: false, enrollment: current ?? enr }
  }
  const claimed = await ctx.db.collection('enrollments').update(enr.id, { lastError: null, sendingStep: enr.currentStep }, { expectedVersion: current.version })

  let sent: { messageId: string; threadId: string | null }
  try {
    sent = await sendMail(ctx, p.budget, mbx.provider, token, {
      fromAddress: mbx.address,
      fromName: mbx.senderName,
      toAddress: enr.recipientAddress,
      toName: enr.recipientName,
      subject,
      body,
      threadId: enr.threadExternalId ?? null,
      unsubscribe: `mailto:${mbx.address}?subject=unsubscribe`,
    })
  } catch (err) {
    if (err instanceof SendOutcomeUnknown) return { sent: false, enrollment: await stopEnrollment(ctx, claimed.id, unclearSend(enr.currentStep)) }
    // The provider or the platform answered that the message was not taken: the step may be tried again.
    await ctx.db.collection('enrollments').update(claimed.id, { sendingStep: null }).catch(() => null)
    throw err
  }

  await ctx.db.collection('sendLog').insert({
    mailbox: mbx.id,
    enrollment: enr.id,
    leadRef: enr.leadRef,
    recipientAddress: enr.recipientAddress,
    direction: 'outbound',
    kind: 'sent',
    units: 1,
    subject,
    externalMessageId: sent.messageId,
    threadId: sent.threadId,
    excerpt: body.slice(0, 500),
  })
  const next = advanceData(sent.threadId)
  const enrollment = await ctx.db.collection('enrollments').transition(claimed.id, next.name, { data: next.data })
  await ctx.db.collection('mailboxes').update(mbx.id, { lastSentAt: now.toISOString(), lastError: null }).catch(() => null)
  await callContract(
    ctx,
    'lead@1',
    'touch',
    {
      lead: enr.leadRef,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      subject,
      summary: `Sent step ${enr.currentStep} from ${mbx.address}`,
      externalId: sent.messageId,
      ...(seq.message ? { message: seq.message } : {}),
    },
    { idempotencyKey: safeKey(`sent:${enr.id}:${enr.currentStep}`) },
  ).catch(() => null)
  if (seq.message) {
    await callContract(
      ctx,
      'message@1',
      'recordOutcome',
      { message: seq.message, channel: 'email', kind: 'sent', note: `Step ${enr.currentStep} via ${mbx.address}` },
      { idempotencyKey: safeKey(`outcome-sent:${enr.id}:${enr.currentStep}`) },
    ).catch(() => null)
  }
  return { sent: true, enrollment }
}

const unclearSend = (step: number) =>
  `Unclear whether step ${step} went out (the mailbox did not answer). Stopped so it is not sent twice; check the sent folder.`

async function markMailboxDisconnected(ctx: Ctx, mbx: MailboxRow, message: string): Promise<void> {
  await ctx.db.collection('mailboxes').update(mbx.id, { oauthStatus: 'initiated', lastError: message.slice(0, 300) }).catch(() => null)
  if (mbx.owner) {
    await ctx
      .notify({
        to: [mbx.owner],
        key: safeKey(`reconnect:${mbx.id}:${new Date().toISOString().slice(0, 10)}`),
        ...noticeFields(notices.reconnect(mbx.address)),
        path: '/pool',
        record: { collection: 'mailboxes', id: mbx.id },
        group: 'outreach-health',
      })
      .catch(() => null)
  }
}

async function recordFailure(ctx: Ctx, enr: EnrollmentRow, err: unknown): Promise<'retry' | 'stopped'> {
  const attempts = (enr.failedAttempts ?? 0) + 1
  const message = errorText(err)
  const fresh = await ctx.db.collection('enrollments').get(enr.id)
  if (!fresh || !ACTIVE.includes(fresh.status as (typeof ACTIVE)[number])) return 'stopped'
  if (attempts >= MAX_FAILED_ATTEMPTS) {
    await stopEnrollment(ctx, fresh.id, `Stopped after ${attempts} failed attempts: ${message}`)
    return 'stopped'
  }
  await ctx.db.collection('enrollments').update(fresh.id, { lastError: message, failedAttempts: attempts })
  return 'retry'
}

// ---------------------------------------------------------------- send pass

export type SendSummary = { sent: number; drafted: number; waiting: number; stopped: number; failed: number; more: boolean }

/** A draft still waiting for approval is looked at again after a pause. */
async function recheckLater(ctx: Ctx, enr: EnrollmentRow, now: Date, note?: string): Promise<void> {
  await ctx.db
    .collection('enrollments')
    .update(
      enr.id,
      { nextStepAt: new Date(now.getTime() + APPROVAL_RECHECK_MS).toISOString(), ...(note && enr.lastError !== note ? { lastError: note } : {}) },
      { expectedVersion: enr.version },
    )
    .catch(() => null)
}

/** Enrollments from before scheduling existed have no due time; they are due now. */
async function backfillDueTimes(ctx: Ctx, now: Date): Promise<void> {
  const missing = await ctx.db.collection('enrollments').list({ where: { status: { in: [...ACTIVE] }, nextStepAt: null }, limit: 100 })
  for (const e of missing) await ctx.db.collection('enrollments').update(e.id, { nextStepAt: now.toISOString() })
}

/**
 * One run of the autopilot: due steps of active sequences, inside their
 * market's business hours, each on a mailbox with a free slot. Follow-ups go
 * before first emails, so started conversations finish. Bounded per run; the
 * rest waits for the next run.
 */
export async function runSendPass(ctx: Ctx, now: Date): Promise<SendSummary> {
  const started = Date.now()
  const summary: SendSummary = { sent: 0, drafted: 0, waiting: 0, stopped: 0, failed: 0, more: false }
  await backfillDueTimes(ctx, now)
  const active = await ctx.db.collection('sequences').list({ where: { status: 'active' }, limit: 200 })
  if (active.length === 0) return summary
  const seqs = new Map(active.map((s) => [s.id, s]))
  const due = await ctx.db.collection('enrollments').list({
    where: {
      status: { in: [...ACTIVE] },
      nextStepAt: { lte: now.toISOString() },
      ...(active.length <= 50 ? { sequence: { in: active.map((s) => s.id) } } : {}),
    },
    orderBy: [
      { field: 'status', direction: 'asc' },
      { field: 'currentStep', direction: 'desc' },
      { field: 'nextStepAt', direction: 'asc' },
    ],
    limit: DUE_SCAN_LIMIT,
  })
  if (due.length === 0) return summary
  const capacity = await loadCapacity(ctx, now)
  const budget = new HttpBudget()
  const tokens = new Map<string, string>()
  let drafts = 0
  let checks = 0
  // More waiting drafts than one run may check: each one checked moves back in the queue, so approved ones behind them are reached.
  const crowded = due.filter((r) => r.status === 'drafted').length > MAX_APPROVAL_CHECKS_PER_RUN || due.length >= DUE_SCAN_LIMIT

  for (const row of due) {
    if (summary.sent >= MAX_SENDS_PER_RUN || Date.now() - started > RUN_TIME_BUDGET_MS) {
      summary.more = true
      break
    }
    const seq = seqs.get(row.sequence)
    if (!seq) continue
    const { tz, window } = windowOf(seq)
    if (!isWithinBusinessHours(tz, now, window)) continue
    let enr = row
    let slot = capacity.get(enr.mailbox)
    if (!slotFree(slot, window, now)) {
      const stuck = !slot || slot.eff.cap <= 0
      const movable = stuck && enr.status === 'enrolled' && enr.currentStep === 1 && !enr.threadExternalId
      const other = movable ? replacementSlot(capacity, enr.mailbox, window, now) : null
      if (!other) continue
      enr = await ctx.db.collection('enrollments').update(enr.id, { mailbox: other.mbx.id }, { expectedVersion: enr.version })
      slot = other
    }
    const free = slot as Slot
    try {
      let approval: Approval
      if (enr.status === 'enrolled') {
        if (drafts >= MAX_DRAFTS_PER_RUN) {
          summary.more = true
          continue
        }
        if (free.pendingDrafts >= free.remaining) continue
        drafts += 1
        const d = await draftEnrollmentStep(ctx, enr, { seq, mbx: free.mbx })
        if (d.outcome === 'blocked') {
          summary.stopped += 1
          continue
        }
        summary.drafted += 1
        enr = d.enrollment
        if (d.proposalStatus !== 'approved') {
          free.pendingDrafts += 1
          summary.waiting += 1
          if (crowded) await recheckLater(ctx, enr, now)
          continue
        }
        approval = { state: 'approved', subject: enr.lastSubject ?? '', body: enr.lastBody ?? '' }
      } else {
        if (checks >= MAX_APPROVAL_CHECKS_PER_RUN) {
          summary.more = true
          continue
        }
        checks += 1
        approval = await checkApproval(ctx, enr)
      }
      if (approval.state === 'pending') {
        summary.waiting += 1
        if (crowded) await recheckLater(ctx, enr, now, approval.note)
        else if (approval.note && enr.lastError !== approval.note) await ctx.db.collection('enrollments').update(enr.id, { lastError: approval.note })
        continue
      }
      if (approval.state === 'stop') {
        await stopEnrollment(ctx, enr.id, approval.reason, approval.reason.startsWith('Rejected') ? 'rejected' : undefined)
        summary.stopped += 1
        continue
      }
      const fresh = await ctx.db.collection('enrollments').get(enr.id)
      if (!fresh || fresh.status !== 'drafted') continue
      const res = await deliverStep(ctx, { enr: fresh, seq, mbx: free.mbx, budget, tokens, now })
      if (res.sent) {
        summary.sent += 1
        free.sent24h += 1
        free.remaining -= 1
        free.lastSentMs = now.getTime()
      } else if (res.enrollment.status === 'stopped') summary.stopped += 1
    } catch (err) {
      if (err instanceof BudgetExhausted) {
        summary.more = true
        break
      }
      if (err instanceof MailboxAuthError) {
        await markMailboxDisconnected(ctx, free.mbx, err.message)
        free.eff = { ...free.eff, cap: 0, state: 'paused', reason: 'not_connected' }
        free.remaining = 0
        continue
      }
      if (err instanceof OpenBaseError && err.code === 'conflict') continue
      summary.failed += 1
      if ((await recordFailure(ctx, enr, err)) === 'stopped') summary.stopped += 1
    }
  }
  return summary
}

/**
 * Sends one approved step right away for an operator who asked for it: outside
 * the business hours and the spacing, never past the mailbox's cap, the
 * approval or the suppression list.
 */
export async function sendOneNow(ctx: Ctx, enrollmentId: string, now: Date): Promise<'sent' | 'waiting' | 'stopped' | 'failed'> {
  const enr = await ctx.db.collection('enrollments').get(enrollmentId)
  if (!enr || enr.status !== 'drafted') return 'stopped'
  const seq = await ctx.db.collection('sequences').get(enr.sequence)
  const slot = (await loadCapacity(ctx, now)).get(enr.mailbox)
  if (!seq || !slot) return 'stopped'
  if (slot.remaining <= 0) {
    await ctx.db.collection('enrollments').update(enr.id, { lastError: NOTE.noCapacity })
    return 'waiting'
  }
  try {
    const approval = await checkApproval(ctx, enr)
    if (approval.state === 'pending') return 'waiting'
    if (approval.state === 'stop') {
      await stopEnrollment(ctx, enr.id, approval.reason)
      return 'stopped'
    }
    const fresh = await ctx.db.collection('enrollments').get(enr.id)
    if (!fresh || fresh.status !== 'drafted') return 'stopped'
    const res = await deliverStep(ctx, { enr: fresh, seq, mbx: slot.mbx, budget: new HttpBudget(), tokens: new Map(), now })
    return res.sent ? 'sent' : res.enrollment.status === 'drafted' ? 'waiting' : 'stopped'
  } catch (err) {
    if (err instanceof MailboxAuthError) {
      await markMailboxDisconnected(ctx, slot.mbx, err.message)
      return 'failed'
    }
    await recordFailure(ctx, enr, err)
    return 'failed'
  }
}

// ---------------------------------------------------------------- replies

type InboundKind = 'positive_reply' | 'replied' | 'ooo' | 'bounced' | 'unsubscribed'

const DAEMON = /mailer-daemon|postmaster/i
const BOUNCE_SUBJECT = /^(undeliverable|undelivered|delivery status notification|mail delivery (failed|subsystem)|returned mail|failure notice)/i
const HARD_CODE = /\b5\.\d{1,2}\.\d{1,3}\b|\b55[0-4]\b/
const SOFT_CODE = /\b4\.\d{1,2}\.\d{1,3}\b/
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi

/** Stops every running enrollment of one address. */
export async function stopRecipient(ctx: Ctx, address: string, reason: string, keep?: string): Promise<number> {
  const rows = await ctx.db.collection('enrollments').list({ where: { recipientAddress: address, status: { in: [...ACTIVE] } }, limit: 50 })
  let stopped = 0
  for (const e of rows) {
    if (e.id === keep) continue
    await stopEnrollment(ctx, e.id, reason)
    stopped += 1
  }
  return stopped
}

async function matchEnrollment(ctx: Ctx, msg: InboundMail, addresses: string[]): Promise<EnrollmentRow | null> {
  if (msg.threadId) {
    const [byThread] = await ctx.db.collection('enrollments').list({ where: { threadExternalId: msg.threadId }, limit: 1 })
    if (byThread) return byThread
  }
  for (const address of addresses) {
    const rows = await ctx.db.collection('enrollments').list({
      where: { recipientAddress: address, status: { in: ['enrolled', 'drafted', 'completed', 'replied'] } },
      orderBy: { field: 'updatedAt', direction: 'desc' },
      limit: 1,
    })
    if (rows[0]) return rows[0]
  }
  return null
}

/** Handles one inbound message; answers whether it belonged to an enrollment. */
export async function handleInbound(ctx: Ctx, mbx: MailboxRow, msg: InboundMail): Promise<boolean> {
  const text = `${msg.subject}\n${msg.snippet}`
  const isDaemon = DAEMON.test(msg.fromEmail) || BOUNCE_SUBJECT.test(msg.subject.trim())
  if (isDaemon && SOFT_CODE.test(text) && !HARD_CODE.test(text)) return false
  const addresses = isDaemon
    ? [...new Set((text.match(EMAIL) ?? []).map(normalizeEmail))].filter((a) => a !== mbx.address && !DAEMON.test(a))
    : [msg.fromEmail]
  const matched = await matchEnrollment(ctx, msg, addresses)
  if (!matched) return false

  let kind: InboundKind = 'replied'
  let summary = msg.snippet.slice(0, 400) || msg.subject
  let unansweredQuestion: string | null = null
  if (isDaemon) kind = 'bounced'
  else if (UNSUBSCRIBE_WORDS.test(msg.subject.replace(/^(re|aw|sv|odp):\s*/i, '')) || UNSUBSCRIBE_WORDS.test(msg.snippet)) kind = 'unsubscribed'
  else {
    const ai = await ctx.ai.text({ model: MODEL, system: CLASSIFY_REPLY_SYSTEM, prompt: `Subject: ${msg.subject}\n\nMessage:\n${msg.snippet}`, output: 'json', temperature: 0, maxTokens: 250 })
    const parsed = safeJsonParse<{ classification?: InboundKind; summary?: string; unansweredQuestion?: string | null }>(ai.text)
    if (parsed?.classification) kind = parsed.classification
    if (parsed?.summary) summary = parsed.summary
    if (typeof parsed?.unansweredQuestion === 'string' && parsed.unansweredQuestion.trim()) unansweredQuestion = parsed.unansweredQuestion.trim()
  }

  if (unansweredQuestion) {
    const kbHits = await callContract<{ hits?: { title: string }[] }>(ctx, 'knowledge@1', 'search', { query: unansweredQuestion.slice(0, 200), limit: 2 }).catch(() => null)
    if (!kbHits?.hits?.length) {
      await ctx.db.collection('escalations').insert({
        leadRef: matched.leadRef,
        recipientAddress: matched.recipientAddress,
        recipientName: matched.recipientName,
        question: unansweredQuestion.slice(0, 1_000),
        inboundExcerpt: msg.snippet.slice(0, 2_000),
        status: 'open',
      })
    }
  }

  const seq = await ctx.db.collection('sequences').get(matched.sequence)
  await callContract(
    ctx,
    'lead@1',
    'touch',
    {
      lead: matched.leadRef,
      channel: 'email',
      direction: 'inbound',
      kind,
      subject: msg.subject.slice(0, 300),
      summary: summary.slice(0, 1_000),
      externalId: msg.id,
      ...(seq?.message ? { message: seq.message } : {}),
    },
    { idempotencyKey: safeKey(`inbound:${msg.id}`) },
  ).catch(() => null)

  // Suppression and stops come before the journal entry that marks the message handled: if Pipeline does not
  // answer, the message stays unhandled and the next run tries again.
  if (kind === 'bounced' || kind === 'unsubscribed') {
    const suppressed = await callContract(
      ctx,
      'lead@1',
      'suppress',
      { email: matched.recipientAddress, reason: kind === 'bounced' ? 'hard_bounce' : 'unsubscribe', note: summary.slice(0, 300) },
      { idempotencyKey: safeKey(`suppress:${msg.id}`) },
    )
    if (!suppressed) throw new OpenBaseError(503, 'pipeline_unavailable', 'Pipeline did not take the suppression; the message is handled again in the next run.')
    await stopRecipient(ctx, matched.recipientAddress, kind === 'bounced' ? 'Hard bounce' : 'Asked to unsubscribe')
  } else if (kind !== 'ooo') {
    if (matched.status === 'enrolled' || matched.status === 'drafted') {
      await ctx.db.collection('enrollments').transition(matched.id, 'markReplied', { data: { stopReason: kind === 'positive_reply' ? 'Replied with interest' : 'Replied' } })
    }
    await stopRecipient(ctx, matched.recipientAddress, 'Replied to another sequence', matched.id)
    if (mbx.owner) {
      await ctx
        .notify({
          to: [mbx.owner],
          key: safeKey(`reply:${msg.id}`),
          ...noticeFields(notices.reply(matched.recipientName, summary.slice(0, 200))),
          path: `/sequences/${matched.sequence}`,
          record: { collection: 'enrollments', id: matched.id },
          group: 'outreach-replies',
        })
        .catch(() => null)
    }
  }

  await ctx.db.collection('sendLog').insert({
    mailbox: mbx.id,
    enrollment: matched.id,
    leadRef: matched.leadRef,
    recipientAddress: matched.recipientAddress,
    direction: 'inbound',
    kind,
    units: kind === 'bounced' || kind === 'unsubscribed' ? -1 : 1,
    subject: msg.subject.slice(0, 300) || null,
    externalMessageId: msg.id,
    threadId: msg.threadId,
    excerpt: summary.slice(0, 1_000),
  })

  if (seq?.message && kind !== 'ooo') {
    await callContract(ctx, 'message@1', 'recordOutcome', { message: seq.message, channel: 'email', kind, note: summary.slice(0, 250) }, { idempotencyKey: safeKey(`outcome-in:${msg.id}`) }).catch(
      () => null,
    )
  }
  return true
}

export type ReplySummary = { processed: number; polled: number; more: boolean }

/** Reads new inbox messages of connected mailboxes, longest-unchecked first, within the run's request budget. */
export async function runReplyPass(ctx: Ctx, now: Date, only?: string): Promise<ReplySummary> {
  const started = Date.now()
  const summary: ReplySummary = { processed: 0, polled: 0, more: false }
  const listed = only
    ? [await ctx.db.collection('mailboxes').get(only)].filter((m): m is MailboxRow => m?.oauthStatus === 'connected')
    : await ctx.db.collection('mailboxes').list({ where: { oauthStatus: 'connected' }, limit: 500 })
  const boxes = listed.sort(
    (a, b) => (a.lastPolledAt ? Date.parse(a.lastPolledAt) : 0) - (b.lastPolledAt ? Date.parse(b.lastPolledAt) : 0),
  )
  const budget = new HttpBudget()
  const tokens = new Map<string, string>()
  const seen = async (id: string) => (await ctx.db.collection('sendLog').count({ externalMessageId: id })) > 0
  for (const mbx of boxes) {
    if (Date.now() - started > RUN_TIME_BUDGET_MS) {
      summary.more = true
      break
    }
    const since = mbx.lastPolledAt ? new Date(Date.parse(mbx.lastPolledAt) - REPLY_OVERLAP_MS) : new Date(now.getTime() - FIRST_POLL_LOOKBACK_MS)
    try {
      const token = await accessToken(ctx, budget, mbx, tokens)
      const { items, complete } = await listInbox(ctx, budget, mbx.provider, token, since, seen)
      let reached: string | null = null
      for (const msg of items) {
        if (await handleInbound(ctx, mbx, msg)) summary.processed += 1
        reached = msg.receivedAt ?? reached
      }
      // A partial read moves the mark only up to the last message handled, so the rest comes in the next run.
      const mark = complete ? now.toISOString() : reached && (!mbx.lastPolledAt || reached > mbx.lastPolledAt) ? reached : mbx.lastPolledAt
      await ctx.db.collection('mailboxes').update(mbx.id, { lastPolledAt: mark ?? null, lastError: null })
      summary.polled += 1
      if (!complete) summary.more = true
    } catch (err) {
      if (err instanceof BudgetExhausted) {
        summary.more = true
        break
      }
      if (err instanceof MailboxAuthError) await markMailboxDisconnected(ctx, mbx, err.message)
      else await ctx.db.collection('mailboxes').update(mbx.id, { lastError: `Reply check failed: ${errorText(err)}`.slice(0, 300) }).catch(() => null)
    }
  }
  return summary
}
