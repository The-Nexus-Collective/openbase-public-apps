import type { RecordOf } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { MODEL, type enrollments, type mailboxes, type sequences, type UsedDossierFact } from '../openbase.app'
import {
  findInboxKitThreadId,
  isAppPasswordMailbox,
  isTemporaryRefusal,
  listInboxKitInbox,
  MAX_APP_PASSWORD_SENDS_PER_RUN,
  MAX_THREAD_ID_LOOKUPS_PER_RUN,
  resolveInboxKitConnection,
  sendAppPasswordMail,
  type InboxKitAppPasswordConnection,
} from './app-password'
import {
  probeRequiredHolders,
  resolveLegacyLead,
  throwHoldersMissingForCurrentWorkspace,
} from './crm-migration'
import {
  angleFromRecord,
  buildFirstTouchSystemPrompt,
  buildFirstTouchUserPrompt,
  buildFollowupSystemPrompt,
  buildFollowupUserPrompt,
  extractAllowedLinks,
  fetchLeadDossierWithStatus,
  fetchMarketBriefingWithStatus,
  isMessageRef,
  parseDraftOutput,
  validateAngleRecord,
} from './drafter'
import { COLD_EMAIL_MARKET_BASES, CONSENTED_BASES } from './enroll'
import { NOTE, noticeFields, notices } from './notices'
import { SMTP_GMAIL_ORIGIN } from './pool'
import { recheckPoolSignIn } from './orders'
import { normalizeMessageId, processInboundMessage, stopRecipientEnrollments } from './replies'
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
import { callContract, errorText, normalizeEmail, readRecord, safeKey, sha256Hex, str, type Ctx } from './shared'
import { accessToken, BudgetExhausted, generateRfcMessageId, HttpBudget, listInbox, MailboxAuthError, SendOutcomeUnknown, sendMail } from './transport'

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
const CONTEXT_DEFER_MS = 30 * 60_000
const MARKET_ASSIGN_DEFER_MS = 60 * 60_000
const DUE_SCAN_LIMIT = 300
// Longer than one run may take, so a claim this old belongs to a run that ended.
const CLAIM_STALE_MS = 10 * 60_000
export const MAX_FAILED_ATTEMPTS = 3
// Well inside the platform's 5 minutes per trigger run; what is left waits for the next run.
const RUN_TIME_BUDGET_MS = 150_000
const REPLY_OVERLAP_MS = 10 * MINUTE_MS
const FIRST_POLL_LOOKBACK_MS = 3 * DAY_MS
/** After an outage InboxKit inboxes are caught up one day per run, so the page limit never skips old replies. */
const INBOXKIT_CATCH_UP_MS = DAY_MS
const ACTIVE = ['enrolled', 'drafted'] as const

const OPT_OUT_LINES: Record<string, string> = {
  en: 'Not relevant? Reply "unsubscribe" and you will not hear from me again.',
  de: 'Kein Interesse? Antworten Sie mit "abmelden" und ich schreibe Ihnen nicht mehr.',
  nb: 'Ikke aktuelt? Svar "avslutt" så hører du ikke mer fra meg.',
  pl: 'Nie jest to dla Ciebie? Odpowiedz "wypisz", a nie napiszę ponownie.',
}

function optOutLine(language: string | null | undefined): string {
  return OPT_OUT_LINES[(language ?? 'en').slice(0, 2).toLowerCase()] ?? OPT_OUT_LINES.en!
}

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

async function resolveEnrollmentRefs(
  ctx: Ctx,
  enr: EnrollmentRow,
): Promise<{
  leadV2Ref: string
  personRef: string | null
  organizationRef: string | null
  targetAccountRef: string | null
} | null> {
  if (enr.leadV2Ref) {
    return {
      leadV2Ref: enr.leadV2Ref,
      personRef: enr.personRef ?? null,
      organizationRef: enr.organizationRef ?? null,
      targetAccountRef: enr.targetAccountRef ?? null,
    }
  }
  if (!enr.leadRef) return null
  const resolved = await resolveLegacyLead(ctx, enr.leadRef)
  if (!resolved) return null
  await ctx.db
    .collection('enrollments')
    .update(enr.id, {
      leadV2Ref: resolved.leadV2Ref,
      personRef: resolved.personRef,
      organizationRef: resolved.organizationRef,
      targetAccountRef: resolved.targetAccountRef,
    })
    .catch(() => null)
  return resolved
}

export type DraftOutcome =
  | { outcome: 'drafted'; enrollment: EnrollmentRow; proposalStatus: 'approved' | 'pending'; proposalId: string; usedFacts: UsedDossierFact[] }
  | { outcome: 'no_fit'; enrollment: EnrollmentRow; reason: string }
  | { outcome: 'angle_stopped'; enrollment: EnrollmentRow; reason: string }
  | { outcome: 'deferred'; enrollment: EnrollmentRow; reason: string }
  | { outcome: 'blocked'; enrollment: EnrollmentRow; proposalId: string | null; reason: string }

/**
 * Drafts the current step for one enrollment using Playbooks' briefing
 * (product profile, confirmed ICP, personas, competitors/USP block, facts,
 * lessons), the reviewed messaging angle (testing/scaling only), the lead's
 * dossier facts from Pipeline (`lead@2.dossier`, never cached with an
 * idempotency key), organization details from OpenCRM (`organization@1`),
 * target-account summary (`target-account@1`), and thread history for follow-ups.
 *
 * Returns `no_fit` when the model judges the company outside the ICP,
 * `angle_stopped` when the sequence's angle was moved to `stopped`, or
 * `deferred` when a cold lead lacks a market or briefing/dossier is unavailable.
 */
export async function draftEnrollmentStep(ctx: Ctx, enr: EnrollmentRow, given?: { seq?: SequenceRow; mbx?: MailboxRow }): Promise<DraftOutcome> {
  const [seq, mbx] = await Promise.all([
    given?.seq ?? ctx.db.collection('sequences').get(enr.sequence),
    given?.mbx ?? ctx.db.collection('mailboxes').get(enr.mailbox),
  ])
  if (!seq || !mbx) throw new OpenBaseError(404, 'not_found', 'Sequence or mailbox missing.')

  if (seq.status !== 'active') {
    const updated = await ctx.db.collection('enrollments').update(enr.id, {
      lastError: seq.pauseReason === NOTE.angleStopped ? NOTE.angleStopped : NOTE.sequencePaused,
    })
    return {
      outcome: seq.pauseReason === NOTE.angleStopped ? 'angle_stopped' : 'deferred',
      enrollment: updated,
      reason: 'Sequence is not active.',
    }
  }

  const refs = await resolveEnrollmentRefs(ctx, enr)
  if (!refs) {
    const updated = await ctx.db.collection('enrollments').update(enr.id, {
      lastError: NOTE.crmOrPipelineMissing,
      nextStepAt: new Date(Date.now() + CONTEXT_DEFER_MS).toISOString(),
    })
    return { outcome: 'deferred', enrollment: updated, reason: 'Lead could not be resolved to lead@2 yet.' }
  }

  const [leadRec, messageRec] = await Promise.all([
    readRecord(ctx, refs.leadV2Ref),
    seq.message ? readRecord(ctx, seq.message) : Promise.resolve(null),
  ])

  // Reviewed angle gate: requires a valid message@1 record in the sequence's market with state strictly testing or scaling.
  if (seq.message) {
    const angleCheck = validateAngleRecord(seq.message, messageRec, seq.market)
    if (!angleCheck.ok) {
      if (angleCheck.reason === 'stopped') {
        if (seq.status === 'active') {
          await ctx.db
            .collection('sequences')
            .transition(seq.id, 'pauseSequence', { data: { pauseReason: NOTE.angleStopped } })
            .catch(() => null)
        }
        const updated = await ctx.db.collection('enrollments').update(enr.id, { lastError: NOTE.angleStopped })
        return { outcome: 'angle_stopped', enrollment: updated, reason: 'Messaging angle was moved to stopped.' }
      }
      const updated = await ctx.db.collection('enrollments').update(enr.id, { lastError: NOTE.angleNotReviewed })
      return {
        outcome: 'blocked',
        enrollment: updated,
        proposalId: null,
        reason: `Messaging angle is ${angleCheck.state}; only reviewed angles in testing or scaling for this market can be drafted.`,
      }
    }
  }

  // Enforce market binding and consent basis before spending AI tokens on a draft.
  if (!leadRec) {
    const updated = await ctx.db.collection('enrollments').update(enr.id, {
      lastError: 'Lead could not be read from Pipeline.',
      nextStepAt: new Date(Date.now() + CONTEXT_DEFER_MS).toISOString(),
    })
    return { outcome: 'deferred', enrollment: updated, reason: 'Lead record is currently unavailable.' }
  }

  const leadMarket = str(leadRec.market)
  const leadBasis = str(leadRec.legalBasis)
  const isCold = !CONSENTED_BASES.has(leadBasis)

  if (leadMarket && leadMarket !== seq.market) {
    const stopped = await stopEnrollment(ctx, enr.id, 'Lead belongs to a different market than this sequence.', 'blocked')
    return { outcome: 'blocked', enrollment: stopped, proposalId: null, reason: 'Lead market mismatch.' }
  }
  if (isCold && !leadMarket) {
    // Legacy enrollment with a marketless cold lead: pause cleanly until a market is assigned (never inherit seq.market).
    const deferred = await ctx.db.collection('enrollments').update(enr.id, {
      lastError: NOTE.leadMarketMissing,
      nextStepAt: new Date(Date.now() + MARKET_ASSIGN_DEFER_MS).toISOString(),
    })
    return {
      outcome: 'deferred',
      enrollment: deferred,
      reason: 'Lead has no market assigned; paused until a market is assigned in Pipeline.',
    }
  }

  const personRef = refs.personRef || str(leadRec.person) || null
  const organizationRef = refs.organizationRef || str(leadRec.organization) || null
  const targetAccountRef = refs.targetAccountRef || str(leadRec.targetAccount) || null

  const marketRefToRead = isCold ? leadMarket : seq.market
  const [marketRec, briefingRes, dossierRes, orgRec, targetAcctRec] = await Promise.all([
    readRecord(ctx, marketRefToRead),
    fetchMarketBriefingWithStatus(ctx, seq.market, true),
    fetchLeadDossierWithStatus(ctx, refs.leadV2Ref),
    readRecord(ctx, organizationRef),
    readRecord(ctx, targetAccountRef),
  ])

  if (isCold) {
    const marketBasis = str(marketRec?.contactBasis)
    if (!COLD_EMAIL_MARKET_BASES.has(marketBasis)) {
      const stopped = await stopEnrollment(
        ctx,
        enr.id,
        marketBasis === 'consent_required'
          ? 'Blocked: target market requires explicit consent.'
          : 'Blocked: target market contact basis is unavailable for cold email.',
        'blocked',
      )
      return { outcome: 'blocked', enrollment: stopped, proposalId: null, reason: 'Market requires explicit consent.' }
    }
    if (briefingRes.status === 'unavailable') {
      const deferred = await ctx.db.collection('enrollments').update(enr.id, {
        lastError: NOTE.briefingUnavailable,
        nextStepAt: new Date(Date.now() + CONTEXT_DEFER_MS).toISOString(),
      })
      return { outcome: 'deferred', enrollment: deferred, reason: briefingRes.reason }
    }
    if (dossierRes.status === 'unavailable' || dossierRes.facts.length === 0) {
      const deferred = await ctx.db.collection('enrollments').update(enr.id, {
        lastError: NOTE.dossierUnavailable,
        nextStepAt: new Date(Date.now() + CONTEXT_DEFER_MS).toISOString(),
      })
      return {
        outcome: 'deferred',
        enrollment: deferred,
        reason: dossierRes.status === 'unavailable' ? dossierRes.reason : 'Lead has no usable dossier facts yet.',
      }
    }
  }

  const briefing = briefingRes.status === 'ok' ? briefingRes.briefing : null
  const dossierFacts = dossierRes.status === 'ok' ? dossierRes.facts : []

  const language = seq.marketLanguage || briefing?.language || str(marketRec?.language) || 'en'
  const postalAddress = seq.postalAddress || str(marketRec?.postalAddress)
  const marketName = seq.marketName || briefing?.name || str(marketRec?.name) || 'Target market'
  const angle = angleFromRecord(messageRec)
  const allowedLinks = extractAllowedLinks(briefing, seq.stepBriefs)
  const ctaGuidance = allowedLinks.length > 0 ? allowedLinks.map((u) => `- ${u}`).join('\n') : ''

  let knowledgeExcerpts = ''
  const searchQuery = (str(messageRec?.name) || briefing?.productName || str(marketRec?.product) || seq.name).slice(0, 200)
  const kb = await callContract<{ hits?: { title: string; excerpt?: string }[] }>(ctx, 'knowledge@1', 'search', { query: searchQuery, limit: 3 }).catch(() => null)
  if (kb?.hits?.length) knowledgeExcerpts = kb.hits.map((h) => `- ${h.title}: ${h.excerpt ?? ''}`).join('\n')

  const now = new Date()
  let system: string
  let prompt: string

  if (enr.currentStep <= 1) {
    const input = {
      now,
      senderName: mbx.senderName,
      senderAddress: mbx.address,
      marketName,
      language,
      stepCount: seq.stepCount,
      stepBriefs: seq.stepBriefs,
      briefing,
      angle,
      dossierFacts,
      knowledgeExcerpts,
      recipientName: enr.recipientName,
      recipientJobTitle: '',
      recipientRole: str(leadRec?.role),
      accountName: str(orgRec?.name),
      accountDomain: str(orgRec?.domain),
      accountSummary: str(targetAcctRec?.summary),
      ctaGuidance,
    }
    system = buildFirstTouchSystemPrompt(input)
    prompt = buildFirstTouchUserPrompt(input)
  } else {
    const priorLogs = await ctx.db.collection('sendLog').list({
      where: { enrollment: enr.id, direction: 'outbound', kind: 'sent' },
      orderBy: { field: 'createdAt', direction: 'asc' },
      limit: 10,
    })
    const input = {
      now,
      senderName: mbx.senderName,
      marketName,
      language,
      currentStep: enr.currentStep,
      stepCount: seq.stepCount,
      stepBriefs: seq.stepBriefs,
      briefing,
      angle,
      dossierFacts,
      priorTouches: priorLogs.map((l, idx) => ({
        step: idx + 1,
        sentAt: l.createdAt,
        subject: l.subject ?? '',
        body: l.excerpt ?? '',
      })),
      recipientName: enr.recipientName,
      accountName: str(orgRec?.name),
      ctaGuidance,
    }
    system = buildFollowupSystemPrompt(input)
    prompt = buildFollowupUserPrompt(input)
  }

  const aiRes = await ctx.ai.text({ model: MODEL, system, prompt, output: 'json', temperature: 0.2, maxTokens: 900 })
  const parsed = parseDraftOutput(aiRes.text, dossierFacts, {
    subject: `${seq.name} — step ${enr.currentStep}`,
    rationale: `Step ${enr.currentStep} of ${seq.name}`,
  })

  if (parsed.kind === 'no_fit') {
    const stopped = await stopEnrollment(ctx, enr.id, `No fit: ${parsed.reason}`)
    return { outcome: 'no_fit', enrollment: stopped, reason: parsed.reason }
  }

  const fullBody = `${parsed.body}\n\n--\n${footerFor({ postalAddress, marketLanguage: language }, mbx)}`
  const rationaleWithFacts =
    parsed.usedFacts.length > 0
      ? `${parsed.rationale} [dossier facts: ${parsed.usedFacts.length}]`.slice(0, 1_000)
      : parsed.rationale

  const proposed = await callContract<{ proposalId: string; status: string; reason?: string | null }>(
    ctx,
    'lead@2',
    'propose',
    {
      lead: refs.leadV2Ref,
      channel: 'email',
      kind: seq.proposalKind,
      subject: parsed.subject,
      body: fullBody,
      rationale: rationaleWithFacts,
      senderAddress: mbx.address,
      ...(seq.message ? { message: seq.message } : {}),
    },
    { idempotencyKey: safeKey(`draft-v2:${enr.id}:${enr.currentStep}:${enr.version}`) },
  )
  if (!proposed) await throwHoldersMissingForCurrentWorkspace(ctx, 'pipeline')

  if (proposed!.status === 'blocked' || proposed!.status === 'rejected') {
    const reason = (proposed!.reason ?? 'Blocked by a Pipeline rule').slice(0, 300)
    const stopped = await ctx.db.collection('enrollments').transition(enr.id, 'stopEnrollment', {
      data: { stopReason: reason, lastProposalId: proposed!.proposalId, lastProposalStatus: 'blocked' },
    })
    return { outcome: 'blocked', enrollment: stopped, proposalId: proposed!.proposalId, reason }
  }
  const proposalStatus = proposed!.status === 'approved' ? 'approved' : 'pending'
  const drafted = await ctx.db.collection('enrollments').transition(enr.id, 'markDrafted', {
    data: {
      lastProposalId: proposed!.proposalId,
      lastProposalStatus: proposalStatus,
      lastSubject: parsed.subject,
      lastBody: fullBody,
      lastError: null,
    },
  })
  const priorFacts = await ctx.db.collection('draftFacts').list({ where: { enrollment: enr.id, step: enr.currentStep }, limit: 50 }).catch(() => [])
  for (const old of priorFacts) {
    await ctx.db.collection('draftFacts').delete(old.id).catch(() => null)
  }
  for (const fact of parsed.usedFacts) {
    await ctx.db
      .collection('draftFacts')
      .insert({
        enrollment: enr.id,
        sendLog: null,
        leadV2Ref: refs.leadV2Ref,
        personRef,
        step: enr.currentStep,
        factKind: fact.kind.slice(0, 60),
        factText: fact.text.slice(0, 1_000),
        sourceUrl: fact.sourceUrl.slice(0, 500) || null,
      })
      .catch(() => null)
  }
  return { outcome: 'drafted', enrollment: drafted, proposalStatus, proposalId: proposed!.proposalId, usedFacts: parsed.usedFacts }
}

export type PreviewDraftInput = {
  leadRef: string
  market?: string | null
  message?: string | null
  sequence?: string | null
  step?: number | null
  stepCount?: number | null
  stepBriefs?: string | null
  senderName?: string | null
}

export type PreviewDraftResult =
  | {
      preview: true
      saved: false
      noFit: true
      reason: string
      step: number
      stepCount: number
      recipient: { ref: string; name: string; email: string | null; company: string | null }
      market: string
      language: string
      angle: string | null
      angleState: string | null
      dossierFactsAvailable: number
    }
  | {
      preview: true
      saved: false
      noFit: false
      step: number
      stepCount: number
      recipient: { ref: string; name: string; email: string | null; company: string | null }
      market: string
      language: string
      angle: string | null
      angleState: string | null
      subject: string
      body: string
      rationale: string
      usedFacts: UsedDossierFact[]
      dossierFactsAvailable: number
    }

/**
 * Generates a read-only sample email for one real Pipeline lead using the exact
 * same drafter, briefing, messaging angle, knowledge and dossier inputs as live
 * sequences — writing nothing to Outreach or Pipeline and sending nothing.
 */
export async function previewSequenceDraft(ctx: Ctx, input: PreviewDraftInput): Promise<PreviewDraftResult> {
  const seq = input.sequence ? await ctx.db.collection('sequences').get(input.sequence) : null
  if (input.sequence && !seq) throw new OpenBaseError(404, 'not_found', 'Sequence not found.')

  const marketRef = input.market?.trim() || seq?.market || ''
  if (!marketRef) throw new OpenBaseError(400, 'missing_market', 'Provide a Playbooks market ref or an existing sequence ID.')

  const messageRef = input.message !== undefined ? input.message?.trim() || null : (seq?.message ?? null)
  const stepBriefs = input.stepBriefs?.trim() || seq?.stepBriefs || ''
  if (!stepBriefs) throw new OpenBaseError(400, 'missing_brief', 'Provide step instructions (stepBriefs) or an existing sequence ID.')

  const stepCount = input.stepCount ?? seq?.stepCount ?? 3
  const step = input.step ?? 1
  if (step > stepCount) throw new OpenBaseError(400, 'invalid_step', `Step ${step} exceeds the sequence's ${stepCount} steps.`)

  const [leadRec, marketRec, messageRec, briefingRes, dossierRes, boxes] = await Promise.all([
    readRecord(ctx, input.leadRef),
    readRecord(ctx, marketRef),
    messageRef ? readRecord(ctx, messageRef) : Promise.resolve(null),
    fetchMarketBriefingWithStatus(ctx, marketRef, false),
    fetchLeadDossierWithStatus(ctx, input.leadRef),
    ctx.db.collection('mailboxes').list({ limit: 20 }).catch(() => []),
  ])

  if (!leadRec) {
    const probe = await probeRequiredHolders(ctx)
    if (!probe.pipelineInstalled || !probe.openCrmInstalled) {
      await throwHoldersMissingForCurrentWorkspace(ctx, 'both')
    }
    throw new OpenBaseError(404, 'not_found', 'Lead could not be read from Pipeline (lead@2).')
  }
  if (!marketRec) throw new OpenBaseError(404, 'not_found', 'Market could not be read from Playbooks (market@1).')

  if (messageRef) {
    if (!isMessageRef(messageRef) || !messageRec) {
      throw new OpenBaseError(404, 'not_found', 'Messaging angle could not be read from Playbooks (message@1).')
    }
    const angleMarket = str(messageRec.market)
    if (angleMarket && angleMarket !== marketRef) {
      throw new OpenBaseError(409, 'market_mismatch', 'Messaging angle belongs to a different market.')
    }
    if (messageRec.state === 'stopped') {
      throw new OpenBaseError(409, 'angle_stopped', 'Messaging angle is stopped and cannot be used for outreach.')
    }
  }

  const leadMarket = str(leadRec.market)
  if (leadMarket && leadMarket !== marketRef) {
    throw new OpenBaseError(409, 'market_mismatch', 'Lead belongs to a different market.')
  }

  const personRef = str(leadRec.person)
  const organizationRef = str(leadRec.organization)
  const targetAccountRef = str(leadRec.targetAccount)
  const [personRec, orgRec, targetAcctRec] = await Promise.all([
    personRef ? readRecord(ctx, personRef) : Promise.resolve(null),
    organizationRef ? readRecord(ctx, organizationRef) : Promise.resolve(null),
    targetAccountRef ? readRecord(ctx, targetAccountRef) : Promise.resolve(null),
  ])

  const briefing = briefingRes.status === 'ok' ? briefingRes.briefing : null
  const dossierFacts = dossierRes.status === 'ok' ? dossierRes.facts : []

  const language = seq?.marketLanguage || briefing?.language || str(marketRec.language) || 'en'
  const postalAddress = seq?.postalAddress || str(marketRec.postalAddress)
  const marketName = seq?.marketName || briefing?.name || str(marketRec.name) || 'Target market'
  const angle = angleFromRecord(messageRec)
  const angleState = messageRec ? str(messageRec.state) || null : null
  const allowedLinks = extractAllowedLinks(briefing, stepBriefs)
  const ctaGuidance = allowedLinks.length > 0 ? allowedLinks.map((u) => `- ${u}`).join('\n') : ''

  const sampleMailbox = boxes.find((b) => b.status === 'active') ?? boxes[0] ?? null
  const senderName = input.senderName?.trim() || sampleMailbox?.senderName || 'Sender'
  const senderAddress = sampleMailbox?.address || ''
  const signature = sampleMailbox?.signature ?? undefined

  const recipientEmail = normalizeEmail(str(leadRec.email)) || null
  const recipientName = str(personRec?.name).trim() || recipientEmail || 'Recipient'
  const accountName = str(orgRec?.name)

  let knowledgeExcerpts = ''
  const searchQuery = (str(messageRec?.name) || briefing?.productName || str(marketRec.product) || seq?.name || marketName).slice(0, 200)
  const kb = await callContract<{ hits?: { title: string; excerpt?: string }[] }>(ctx, 'knowledge@1', 'search', { query: searchQuery, limit: 3 }).catch(() => null)
  if (kb?.hits?.length) knowledgeExcerpts = kb.hits.map((h) => `- ${h.title}: ${h.excerpt ?? ''}`).join('\n')

  const now = new Date()
  let system: string
  let prompt: string

  if (step <= 1) {
    const promptIn = {
      now,
      senderName,
      senderAddress,
      marketName,
      language,
      stepCount,
      stepBriefs,
      briefing,
      angle,
      dossierFacts,
      knowledgeExcerpts,
      recipientName,
      recipientJobTitle: '',
      recipientRole: str(leadRec.role),
      accountName,
      accountDomain: str(orgRec?.domain),
      accountSummary: str(targetAcctRec?.summary),
      ctaGuidance,
    }
    system = buildFirstTouchSystemPrompt(promptIn)
    prompt = buildFirstTouchUserPrompt(promptIn)
  } else {
    const promptIn = {
      now,
      senderName,
      marketName,
      language,
      currentStep: step,
      stepCount,
      stepBriefs,
      briefing,
      angle,
      dossierFacts,
      priorTouches: [],
      recipientName,
      accountName,
      ctaGuidance,
    }
    system = buildFollowupSystemPrompt(promptIn)
    prompt = buildFollowupUserPrompt(promptIn)
  }

  const aiRes = await ctx.ai.text({ model: MODEL, system, prompt, output: 'json', temperature: 0.2, maxTokens: 900 })
  const parsed = parseDraftOutput(aiRes.text, dossierFacts, {
    subject: `${angle?.name || marketName} — step ${step}`,
    rationale: `Preview step ${step} of ${stepCount}`,
  })

  const recipient = { ref: input.leadRef, name: recipientName, email: recipientEmail, company: accountName || null }
  if (parsed.kind === 'no_fit') {
    return {
      preview: true,
      saved: false,
      noFit: true,
      reason: parsed.reason,
      step,
      stepCount,
      recipient,
      market: marketName,
      language,
      angle: angle?.name ?? null,
      angleState,
      dossierFactsAvailable: dossierFacts.length,
    }
  }

  const fullBody = `${parsed.body}\n\n--\n${footerFor({ postalAddress, marketLanguage: language }, { senderName, signature })}`
  return {
    preview: true,
    saved: false,
    noFit: false,
    step,
    stepCount,
    recipient,
    market: marketName,
    language,
    angle: angle?.name ?? null,
    angleState,
    subject: parsed.subject,
    body: fullBody,
    rationale: parsed.rationale,
    usedFacts: parsed.usedFacts,
    dossierFactsAvailable: dossierFacts.length,
  }
}

// ---------------------------------------------------------------- approval gate

export type Approval =
  | { state: 'approved'; subject: string; body: string }
  | { state: 'pending'; note?: string }
  | { state: 'stop'; reason: string; status?: 'rejected' | 'blocked' }

/** Whether Pipeline approved this step's proposal; any status other than `approved` is do-not-send. */
export async function checkApproval(ctx: Ctx, enr: EnrollmentRow): Promise<Approval> {
  if (!enr.lastProposalId) return { state: 'stop', reason: 'This step was never proposed in Pipeline.', status: 'blocked' }
  const res = await callContract<{ status: string; subject?: string | null; body?: string | null; reason?: string | null }>(
    ctx,
    'lead@2',
    'proposalStatus',
    { proposalId: enr.lastProposalId },
  )
  if (!res) return { state: 'pending', note: NOTE.pipelineOutdated }
  switch (res.status) {
    case 'approved': {
      if (enr.lastProposalStatus !== 'approved') await ctx.db.collection('enrollments').update(enr.id, { lastProposalStatus: 'approved' })
      return { state: 'approved', subject: res.subject?.trim() || enr.lastSubject || '', body: res.body?.trim() || enr.lastBody || '' }
    }
    case 'pending':
      return { state: 'pending' }
    case 'rejected':
      return { state: 'stop', reason: 'Rejected in Pipeline.', status: 'rejected' }
    case 'blocked':
      return { state: 'stop', reason: `Blocked in Pipeline: ${res.reason ?? 'policy'}`.slice(0, 300), status: 'blocked' }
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

/**
 * Re-checks lead market binding and contact basis immediately before sending.
 * Cold sends (non-consented lead basis) require the lead's own current market to
 * equal the sequence market (no fallback to `seq.market`) with contactBasis
 * `opt_out` or `legitimate_interest`. Legacy enrollments with marketless cold leads
 * pause cleanly with `NOTE.leadMarketMissing` until a market is assigned.
 */
async function checkPreSendBasis(
  ctx: Ctx,
  enr: EnrollmentRow,
  seq: SequenceRow,
): Promise<
  | { ok: true; leadV2Ref: string; personRef: string | null; organizationRef: string | null }
  | { ok: false; action: 'stop'; reason: string }
  | { ok: false; action: 'pause'; note: string; reason: string }
> {
  const refs = await resolveEnrollmentRefs(ctx, enr)
  if (!refs) return { ok: false, action: 'stop', reason: 'Blocked before send: lead record could not be read.' }
  const leadRec = await readRecord(ctx, refs.leadV2Ref)
  if (!leadRec) return { ok: false, action: 'stop', reason: 'Blocked before send: lead record could not be read.' }
  if (leadRec.suppression === 'suppressed') {
    return { ok: false, action: 'stop', reason: 'Suppressed before send: lead is suppressed in Pipeline.' }
  }
  const leadMarket = str(leadRec.market)
  if (leadMarket && leadMarket !== seq.market) {
    return { ok: false, action: 'stop', reason: 'Blocked before send: lead market does not match sequence market.' }
  }
  const leadBasis = str(leadRec.legalBasis)
  if (!CONSENTED_BASES.has(leadBasis)) {
    if (!leadMarket) {
      return {
        ok: false,
        action: 'pause',
        note: NOTE.leadMarketMissing,
        reason: 'Paused before send: cold lead has no market assigned in Pipeline.',
      }
    }
    const marketRec = await readRecord(ctx, leadMarket)
    const contactBasis = str(marketRec?.contactBasis)
    if (!COLD_EMAIL_MARKET_BASES.has(contactBasis)) {
      return {
        ok: false,
        action: 'stop',
        reason:
          contactBasis === 'consent_required'
            ? 'Blocked before send: market contact basis changed to consent_required.'
            : 'Blocked before send: market contact basis is unavailable for cold email.',
      }
    }
  }
  return {
    ok: true,
    leadV2Ref: refs.leadV2Ref,
    personRef: refs.personRef || str(leadRec.person) || null,
    organizationRef: refs.organizationRef || str(leadRec.organization) || null,
  }
}

/** Generates a per-send random opaque token for List-Unsubscribe mailto (never carries email or PII). */
export function generateUnsubscribeToken(): string {
  const bytes = new Uint8Array(12)
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes)
    return `ob_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
  }
  const entropy = `${Date.now()}:${Math.random()}:${Math.random()}:${Math.random()}`
  return `ob_${sha256Hex(entropy).slice(0, 24)}`
}

async function verifySequenceAndAngleForDispatch(
  ctx: Ctx,
  enr: EnrollmentRow,
  opts?: { releaseClaim?: boolean },
): Promise<{ ok: true; seq: SequenceRow } | { ok: false; angleStopped: boolean; enrollment: EnrollmentRow }> {
  const failPatch = (note: string) => (opts?.releaseClaim ? { lastError: note, sendingStep: null } : { lastError: note })
  const freshSeq = await ctx.db.collection('sequences').get(enr.sequence)
  if (!freshSeq || freshSeq.status !== 'active') {
    const angleStopped = freshSeq?.pauseReason === NOTE.angleStopped
    const note = angleStopped ? NOTE.angleStopped : NOTE.sequencePaused
    const updated =
      !opts?.releaseClaim && enr.lastError === note
        ? enr
        : await ctx.db.collection('enrollments').update(enr.id, failPatch(note))
    return { ok: false, angleStopped, enrollment: updated }
  }
  if (freshSeq.message) {
    const angleRec = await readRecord(ctx, freshSeq.message)
    const check = validateAngleRecord(freshSeq.message, angleRec, freshSeq.market)
    if (!check.ok) {
      if (check.reason === 'stopped') {
        await ctx.db
          .collection('sequences')
          .transition(freshSeq.id, 'pauseSequence', { data: { pauseReason: NOTE.angleStopped } })
          .catch(() => null)
        const updated = await ctx.db.collection('enrollments').update(enr.id, failPatch(NOTE.angleStopped))
        return { ok: false, angleStopped: true, enrollment: updated }
      }
      const updated = await ctx.db.collection('enrollments').update(enr.id, failPatch(NOTE.angleNotReviewed))
      return { ok: false, angleStopped: false, enrollment: updated }
    }
  }
  return { ok: true, seq: freshSeq }
}

// ---------------------------------------------------------------- delivery

export type AppPasswordSendRunState = {
  getConnection: () => Promise<InboxKitAppPasswordConnection>
  sendsUsed: number
  maxSends: number
}

export type DeliverInput = {
  enr: EnrollmentRow
  seq: SequenceRow
  mbx: MailboxRow
  budget: HttpBudget
  tokens: Map<string, string>
  now: Date
  appPassword?: AppPasswordSendRunState
}

export type DeliverResult = {
  sent: boolean
  pending?: boolean
  angleStopped?: boolean
  note?: string
  enrollment: EnrollmentRow
}

/**
 * Sends one approved step to one person, then logs it and schedules the next
 * step. Immediately before sending (after mailbox sign-in), re-checks:
 *   1. sequence is still `active` and its messaging angle is still in `testing` or `scaling`,
 *   2. `lead@2.proposalStatus` (must be strictly `approved`),
 *   3. lead market binding & market contact basis (`opt_out` / `legitimate_interest` for cold sends; no fallback for marketless leads),
 *   4. `lead@2.checkSuppression`.
 */
export async function deliverStep(ctx: Ctx, p: DeliverInput): Promise<DeliverResult> {
  const { enr, mbx, now } = p
  let seq = p.seq

  // Quick sequence & angle gate before OAuth sign-in so stopped/paused sequences never waste auth calls.
  const preAuthSeqCheck = await verifySequenceAndAngleForDispatch(ctx, enr)
  if (!preAuthSeqCheck.ok) {
    return { sent: false, angleStopped: preAuthSeqCheck.angleStopped, enrollment: preAuthSeqCheck.enrollment }
  }
  seq = preAuthSeqCheck.seq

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

  // A run handed this step to the mailbox and ended before it recorded the outcome.
  if (enr.sendingStep === enr.currentStep) {
    if (Date.now() - Date.parse(enr.updatedAt) < CLAIM_STALE_MS) return { sent: false, enrollment: enr }
    return { sent: false, enrollment: await stopEnrollment(ctx, enr.id, unclearSend(enr.currentStep)) }
  }

  // Quick gate before sign-in so unapproved/rejected drafts never waste mailbox auth calls.
  const useAppPassword = isAppPasswordMailbox(mbx)
  const tokenWasCached = useAppPassword || p.tokens.has(mbx.id)
  let approval = await checkApproval(ctx, enr)
  if (approval.state === 'pending') return { sent: false, pending: true, note: approval.note, enrollment: enr }
  if (approval.state === 'stop') {
    return { sent: false, enrollment: await stopEnrollment(ctx, enr.id, approval.reason, approval.status) }
  }

  let token: string | null = null
  let inboxkitConn: InboxKitAppPasswordConnection | null = null
  if (useAppPassword) {
    if (!mbx.inboxkitMailboxId?.trim()) throw new MailboxAuthError('The mailbox is missing its InboxKit ID.')
    if (p.appPassword && p.appPassword.sendsUsed >= p.appPassword.maxSends) {
      throw new BudgetExhausted(SMTP_GMAIL_ORIGIN)
    }
    try {
      inboxkitConn = p.appPassword ? await p.appPassword.getConnection() : await resolveInboxKitConnection(ctx, p.budget)
    } catch {
      // InboxKit is down or disconnected: the mail waits, it did not fail.
      throw new BudgetExhausted(SMTP_GMAIL_ORIGIN)
    }
  } else {
    // Sign in, then re-verify approval immediately before sending if sign-in performed network I/O.
    token = await accessToken(ctx, p.budget, mbx, p.tokens)
    if (!tokenWasCached) {
      approval = await checkApproval(ctx, enr)
      if (approval.state === 'pending') return { sent: false, pending: true, note: approval.note, enrollment: enr }
      if (approval.state === 'stop') {
        return { sent: false, enrollment: await stopEnrollment(ctx, enr.id, approval.reason, approval.status) }
      }
    }
  }

  // Re-check market binding & contact basis right before sending.
  const basisCheck = await checkPreSendBasis(ctx, enr, seq)
  if (!basisCheck.ok) {
    if (basisCheck.action === 'pause') {
      const paused = await ctx.db.collection('enrollments').update(enr.id, {
        lastError: basisCheck.note,
        nextStepAt: new Date(now.getTime() + MARKET_ASSIGN_DEFER_MS).toISOString(),
      })
      return { sent: false, pending: true, note: basisCheck.note, enrollment: paused }
    }
    return { sent: false, enrollment: await stopEnrollment(ctx, enr.id, basisCheck.reason, 'blocked') }
  }

  // Re-check global suppression right before sending.
  const sup = await callContract<{ suppressed: boolean; reason?: string | null }>(ctx, 'lead@2', 'checkSuppression', {
    email: enr.recipientAddress,
  })
  if (!sup) await throwHoldersMissingForCurrentWorkspace(ctx, 'pipeline')
  if (sup!.suppressed) {
    return { sent: false, enrollment: await stopEnrollment(ctx, enr.id, `Suppressed before send: ${sup!.reason ?? 'suppressed'}`, 'blocked') }
  }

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

  // Final re-check of sequence status & reviewed angle AFTER the claim and lead/market/suppression calls, immediately before provider dispatch.
  const dispatchSeqCheck = await verifySequenceAndAngleForDispatch(ctx, claimed, { releaseClaim: true })
  if (!dispatchSeqCheck.ok) {
    return { sent: false, angleStopped: dispatchSeqCheck.angleStopped, enrollment: dispatchSeqCheck.enrollment }
  }
  seq = dispatchSeqCheck.seq

  const unsubscribeToken = generateUnsubscribeToken()
  const unsubscribeUrl = `mailto:${mbx.address}?subject=unsubscribe%20${unsubscribeToken}`
  let sent: { messageId: string; rfcMessageId: string; threadId: string | null }
  try {
    if (useAppPassword) {
      let inReplyTo: string | undefined
      let references: string[] | undefined
      if (enr.currentStep > 1) {
        const priorLogs = await ctx.db.collection('sendLog').list({
          where: { enrollment: enr.id, direction: 'outbound', kind: 'sent' },
          orderBy: { field: 'createdAt', direction: 'asc' },
          limit: 50,
        })
        const priorIds = priorLogs
          .map((l) => (l.rfcMessageId ? normalizeMessageId(l.rfcMessageId) : ''))
          .filter((id) => id.includes('@'))
          .map((id) => `<${id}>`)
        if (priorIds.length > 0) {
          inReplyTo = priorIds[priorIds.length - 1]
          references = priorIds.slice(-50)
        }
      }
      if (p.appPassword) p.appPassword.sendsUsed += 1
      sent = await sendAppPasswordMail(ctx, inboxkitConn!, mbx, {
        fromName: mbx.senderName,
        toAddress: enr.recipientAddress,
        toName: enr.recipientName,
        subject,
        body,
        rfcMessageId: generateRfcMessageId(mbx.address),
        inReplyTo,
        references,
        unsubscribe: unsubscribeUrl,
      })
    } else {
      sent = await sendMail(ctx, p.budget, mbx.provider, token!, {
        fromAddress: mbx.address,
        fromName: mbx.senderName,
        toAddress: enr.recipientAddress,
        toName: enr.recipientName,
        subject,
        body,
        threadId: enr.threadExternalId ?? null,
        unsubscribe: unsubscribeUrl,
      })
    }
  } catch (err) {
    if (err instanceof SendOutcomeUnknown) return { sent: false, enrollment: await stopEnrollment(ctx, claimed.id, unclearSend(enr.currentStep)) }
    await ctx.db.collection('enrollments').update(claimed.id, { sendingStep: null }).catch(() => null)
    throw err
  }

  const logged = await ctx.db.collection('sendLog').insert({
    mailbox: mbx.id,
    enrollment: enr.id,
    leadV2Ref: basisCheck.leadV2Ref,
    personRef: basisCheck.personRef,
    organizationRef: basisCheck.organizationRef,
    recipientAddress: enr.recipientAddress,
    direction: 'outbound',
    kind: 'sent',
    units: 1,
    subject,
    externalMessageId: sent.messageId,
    rfcMessageId: sent.rfcMessageId,
    threadId: sent.threadId,
    unsubscribeToken,
    excerpt: body.slice(0, 500),
  })
  const stepFacts = await ctx.db.collection('draftFacts').list({ where: { enrollment: enr.id, step: enr.currentStep }, limit: 50 }).catch(() => [])
  for (const f of stepFacts) {
    await ctx.db.collection('draftFacts').update(f.id, { sendLog: logged.id }).catch(() => null)
  }
  const next = advanceData(sent.threadId ?? enr.threadExternalId ?? null)
  const enrollment = await ctx.db.collection('enrollments').transition(claimed.id, next.name, { data: next.data })
  await ctx.db.collection('mailboxes').update(mbx.id, { lastSentAt: now.toISOString(), lastError: null }).catch(() => null)
  const touchRes = await callContract(
    ctx,
    'lead@2',
    'touch',
    {
      lead: basisCheck.leadV2Ref,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      subject,
      summary: `Sent step ${enr.currentStep} from ${mbx.address}`,
      externalId: sent.rfcMessageId || sent.messageId,
      ...(seq.message ? { message: seq.message } : {}),
    },
    { idempotencyKey: safeKey(`sent-v2:${enr.id}:${enr.currentStep}`) },
  ).catch(() => null)
  // Pipeline already records the angle outcome and OpenCRM activity@1 when `lead@2.touch` carries `message`; only call Playbooks directly if Pipeline did not handle the touch.
  if (seq.message && !touchRes) {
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

/** Later than the platform's 30-minute pause after refused sign-ins. */
const SIGN_IN_RECHECK_MS = 35 * MINUTE_MS

export async function markMailboxDisconnected(ctx: Ctx, mbx: MailboxRow, message: string): Promise<void> {
  const isAppPassword = isAppPasswordMailbox(mbx)
  const wasConnected = mbx.oauthStatus === 'connected'
  await ctx.db
    .collection('mailboxes')
    .update(mbx.id, {
      oauthStatus: isAppPassword ? 'unconfigured' : 'initiated',
      lastError: message.slice(0, 300),
    })
    .catch(() => null)
  if (isAppPassword) await recheckPoolSignIn(ctx, new Date(Date.now() + SIGN_IN_RECHECK_MS))
  if (mbx.owner && (!isAppPassword || wasConnected)) {
    await ctx
      .notify({
        to: [mbx.owner],
        key: safeKey(`reconnect:${mbx.id}:${new Date().toISOString().slice(0, 10)}`),
        ...noticeFields(isAppPassword ? notices.signInStopped(mbx.address) : notices.reconnect(mbx.address)),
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

async function deferRefused(ctx: Ctx, enrollmentId: string, now: Date, err: unknown): Promise<void> {
  const fresh = await ctx.db.collection('enrollments').get(enrollmentId)
  if (fresh?.status === 'drafted') await recheckLater(ctx, fresh, now, errorText(err))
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
  const stoppedSeqs = new Set<string>()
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
  let inboxkitConnPromise: Promise<InboxKitAppPasswordConnection> | null = null
  const appPasswordState: AppPasswordSendRunState = {
    getConnection: () => (inboxkitConnPromise ??= resolveInboxKitConnection(ctx, budget)),
    sendsUsed: 0,
    maxSends: MAX_APP_PASSWORD_SENDS_PER_RUN,
  }
  let appPasswordBudgetExhausted = false
  const appPasswordDone = (mbx: MailboxRow) =>
    isAppPasswordMailbox(mbx) && (appPasswordBudgetExhausted || appPasswordState.sendsUsed >= appPasswordState.maxSends)
  let drafts = 0
  let checks = 0
  const crowded = due.filter((r) => r.status === 'drafted').length > MAX_APPROVAL_CHECKS_PER_RUN || due.length >= DUE_SCAN_LIMIT

  for (const row of due) {
    if (summary.sent >= MAX_SENDS_PER_RUN || Date.now() - started > RUN_TIME_BUDGET_MS) {
      summary.more = true
      break
    }
    if (stoppedSeqs.has(row.sequence)) continue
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
      if (enr.status === 'enrolled') {
        if (drafts >= MAX_DRAFTS_PER_RUN) {
          summary.more = true
          continue
        }
        if (free.pendingDrafts >= free.remaining) continue
        drafts += 1
        const d = await draftEnrollmentStep(ctx, enr, { seq, mbx: free.mbx })
        if (d.outcome === 'angle_stopped') {
          stoppedSeqs.add(seq.id)
          continue
        }
        if (d.outcome === 'deferred') {
          summary.waiting += 1
          continue
        }
        if (d.outcome === 'no_fit' || d.outcome === 'blocked') {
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
      } else {
        if (appPasswordDone(free.mbx)) {
          summary.more = true
          continue
        }
        if (checks >= MAX_APPROVAL_CHECKS_PER_RUN) {
          summary.more = true
          continue
        }
        checks += 1
      }

      const fresh = await ctx.db.collection('enrollments').get(enr.id)
      if (!fresh || fresh.status !== 'drafted') continue
      if (appPasswordDone(free.mbx)) {
        summary.more = true
        continue
      }
      const res = await deliverStep(ctx, { enr: fresh, seq, mbx: free.mbx, budget, tokens, now, appPassword: appPasswordState })
      if (res.angleStopped) {
        stoppedSeqs.add(seq.id)
        continue
      }
      if (res.sent) {
        summary.sent += 1
        free.sent24h += 1
        free.remaining -= 1
        free.lastSentMs = now.getTime()
      } else if (res.pending) {
        summary.waiting += 1
        if (crowded) await recheckLater(ctx, fresh, now, res.note)
        else if (res.note && fresh.lastError !== res.note) await ctx.db.collection('enrollments').update(fresh.id, { lastError: res.note })
      } else if (res.enrollment.status === 'stopped') {
        summary.stopped += 1
      }
    } catch (err) {
      if (err instanceof BudgetExhausted) {
        summary.more = true
        if (err.origin === SMTP_GMAIL_ORIGIN) {
          appPasswordBudgetExhausted = true
          continue
        }
        break
      }
      if (err instanceof MailboxAuthError) {
        await markMailboxDisconnected(ctx, free.mbx, err.message)
        free.eff = { ...free.eff, cap: 0, state: 'paused', reason: 'not_connected' }
        free.remaining = 0
        continue
      }
      if (err instanceof OpenBaseError && err.code === 'conflict') continue
      if (isTemporaryRefusal(err)) {
        free.remaining = 0
        summary.waiting += 1
        await deferRefused(ctx, enr.id, now, err)
        continue
      }
      summary.failed += 1
      if ((await recordFailure(ctx, enr, err)) === 'stopped') summary.stopped += 1
    }
  }
  return summary
}

/**
 * Sends one approved step right away for an operator who asked for it: outside
 * the business hours and the spacing, never past the mailbox's cap, the
 * approval, the market basis or the suppression list.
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
    const res = await deliverStep(ctx, { enr, seq, mbx: slot.mbx, budget: new HttpBudget(), tokens: new Map(), now })
    if (res.sent) return 'sent'
    if (res.pending) return 'waiting'
    return res.enrollment.status === 'drafted' ? 'waiting' : 'stopped'
  } catch (err) {
    if (err instanceof BudgetExhausted) return 'waiting'
    if (err instanceof MailboxAuthError) {
      await markMailboxDisconnected(ctx, slot.mbx, err.message)
      return 'failed'
    }
    if (isTemporaryRefusal(err)) {
      await deferRefused(ctx, enr.id, now, err)
      return 'waiting'
    }
    await recordFailure(ctx, enr, err)
    return 'failed'
  }
}

// ---------------------------------------------------------------- replies

/** Stops every running enrollment of one address. */
export async function stopRecipient(ctx: Ctx, address: string, reason: string, keep?: string): Promise<number> {
  return stopRecipientEnrollments(ctx, address, reason, keep ? { keep } : undefined)
}

export type ReplySummary = { processed: number; polled: number; more: boolean }

const THREAD_LOOKUP_LOOKBACK_MS = 14 * DAY_MS

/**
 * Resolves missing Gmail thread IDs for outbound app-password sends of the last 14 days
 * (newest first, up to `lookupsRemaining` per run). `sendLog` is an immutable journal, so
 * resolved thread IDs are persisted on the enrollment (`threadExternalId`), which
 * `matchInboundTarget` checks alongside `sendLog.threadId`.
 */
async function resolveMissingThreadIds(
  ctx: Ctx,
  budget: HttpBudget,
  conn: InboxKitAppPasswordConnection,
  mbx: MailboxRow,
  now: Date,
  lookupsRemaining: number,
): Promise<number> {
  const uid = mbx.inboxkitMailboxId?.trim()
  if (!uid || lookupsRemaining <= 0) return lookupsRemaining
  const cutoff = new Date(now.getTime() - THREAD_LOOKUP_LOOKBACK_MS).toISOString()
  const logs = await ctx.db.collection('sendLog').list({
    where: {
      mailbox: mbx.id,
      direction: 'outbound',
      kind: 'sent',
      threadId: null,
      createdAt: { gte: cutoff },
    },
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 50,
  })
  const enrollmentCache = new Map<string, EnrollmentRow | null>()
  const resolvedEnrollments = new Set<string>()
  let remaining = lookupsRemaining

  for (const log of logs) {
    if (remaining <= 0) break
    const rfcId = log.rfcMessageId?.trim()
    if (!rfcId || !log.enrollment) continue
    if (resolvedEnrollments.has(log.enrollment)) continue
    let enr = enrollmentCache.get(log.enrollment)
    if (enr === undefined) {
      enr = await ctx.db.collection('enrollments').get(log.enrollment)
      enrollmentCache.set(log.enrollment, enr)
    }
    if (!enr || enr.threadExternalId?.trim()) {
      resolvedEnrollments.add(log.enrollment)
      continue
    }
    remaining -= 1
    const threadId = await findInboxKitThreadId(ctx, budget, conn, uid, rfcId)
    if (threadId) {
      await ctx.db.collection('enrollments').update(enr.id, { threadExternalId: threadId }).catch(() => null)
      resolvedEnrollments.add(log.enrollment)
    }
  }
  return remaining
}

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
  let inboxkitConnPromise: Promise<InboxKitAppPasswordConnection> | null = null
  const getInboxKitConnection = () => (inboxkitConnPromise ??= resolveInboxKitConnection(ctx, budget))
  let threadLookupsRemaining = MAX_THREAD_ID_LOOKUPS_PER_RUN
  let inboxkitExhausted = false

  for (const mbx of boxes) {
    if (Date.now() - started > RUN_TIME_BUDGET_MS) {
      summary.more = true
      break
    }
    if (inboxkitExhausted && isAppPasswordMailbox(mbx)) continue
    const since = mbx.lastPolledAt ? new Date(Date.parse(mbx.lastPolledAt) - REPLY_OVERLAP_MS) : new Date(now.getTime() - FIRST_POLL_LOOKBACK_MS)
    // Skip completed receipts (including poll/workspace_mail unmatched receipts so overlap windows do not re-fetch them)
    // AND messages already recorded in the legacy sendLog journal before the upgrade, while keeping unfinished receipts
    // and manual `processInboundReply` unmatched receipts visible so crashed runs resume and manual records can be promoted.
    const seen = async (providerId: string) => {
      const mbxAddr = normalizeEmail(mbx.address)
      const normalized = normalizeMessageId(providerId)
      const [byProvider, byMessageId] = await Promise.all([
        ctx.db.collection('inboundReceipts').list({
          where: { mailboxKey: mbxAddr, providerMessageId: providerId },
          limit: 5,
        }),
        ctx.db.collection('inboundReceipts').list({
          where: { mailboxKey: mbxAddr, messageId: normalized },
          limit: 5,
        }),
      ])
      const receipts = [...byProvider, ...byMessageId]
      if (receipts.length > 0) {
        return receipts.some((r) => Boolean(r.completedAt) && (r.status !== 'unmatched' || r.source !== 'manual'))
      }
      const legacyCount = await ctx.db.collection('sendLog').count({
        mailbox: mbx.id,
        direction: 'inbound',
        externalMessageId: providerId,
      })
      return legacyCount > 0
    }
    try {
      const useAppPassword = isAppPasswordMailbox(mbx)
      let items: Awaited<ReturnType<typeof listInbox>>['items']
      let complete = true
      let until: Date | null = null
      if (useAppPassword) {
        const uid = mbx.inboxkitMailboxId?.trim()
        if (!uid) {
          await ctx.db.collection('mailboxes').update(mbx.id, { lastError: 'Reply check failed: missing InboxKit mailbox ID.' }).catch(() => null)
          continue
        }
        const conn = await getInboxKitConnection()
        if (mbx.lastPolledAt && now.getTime() - since.getTime() > INBOXKIT_CATCH_UP_MS) until = new Date(since.getTime() + INBOXKIT_CATCH_UP_MS)
        items = await listInboxKitInbox(ctx, budget, conn, uid, since, seen, until)
        if (items.length > 0 && threadLookupsRemaining > 0) {
          threadLookupsRemaining = await resolveMissingThreadIds(ctx, budget, conn, mbx, now, threadLookupsRemaining)
        }
      } else {
        const token = await accessToken(ctx, budget, mbx, tokens)
        const listedInbox = await listInbox(ctx, budget, mbx.provider, token, since, seen)
        items = listedInbox.items
        complete = listedInbox.complete
      }
      let reached: string | null = null
      for (const msg of items) {
        const res = await processInboundMessage(
          ctx,
          {
            source: 'poll',
            mailboxKey: mbx.address,
            mailboxRecordId: mbx.id,
            mailboxOwner: mbx.owner ?? null,
            senderName: mbx.senderName,
            senderSignature: mbx.signature ?? null,
            threadId: msg.threadId,
            rfcMessageId: msg.rfcMessageId ?? null,
            providerMessageId: msg.id,
            inReplyTo: msg.inReplyTo ?? null,
            references: msg.references,
            dateHeader: msg.dateHeader ?? null,
            fromEmail: msg.fromEmail,
            subject: msg.subject,
            bodyText: msg.bodyText || msg.snippet,
            bodyIsPreview: msg.bodyIsPreview !== undefined ? msg.bodyIsPreview : !msg.bodyText,
            headers: msg.headers,
            receivedAt: msg.receivedAt,
          },
          now,
        )
        if (res.handled && !res.duplicate) summary.processed += 1
        reached = msg.receivedAt ?? reached
      }
      const mark = complete
        ? (until ?? now).toISOString()
        : reached && (!mbx.lastPolledAt || reached > mbx.lastPolledAt)
          ? reached
          : mbx.lastPolledAt
      await ctx.db.collection('mailboxes').update(mbx.id, { lastPolledAt: mark ?? null, lastError: null })
      summary.polled += 1
      if (!complete || until) summary.more = true
    } catch (err) {
      if (err instanceof BudgetExhausted) {
        summary.more = true
        if (!isAppPasswordMailbox(mbx)) break
        inboxkitExhausted = true
        continue
      }
      if (err instanceof MailboxAuthError) await markMailboxDisconnected(ctx, mbx, err.message)
      else await ctx.db.collection('mailboxes').update(mbx.id, { lastError: `Reply check failed: ${errorText(err)}`.slice(0, 300) }).catch(() => null)
    }
  }
  return summary
}
