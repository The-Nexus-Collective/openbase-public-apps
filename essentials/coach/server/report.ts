import type { MeetingOccurrence } from '@openbase/app-sdk'
import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import type { CoachContextSnapshot, StoredCoachReport } from '../coach.collections'
import type { CoachReportSource, CoachStatus } from '../shared/coach'
import { canClaimReport, isReportLeaseActive, nextReportLeaseUntil, REPORT_LEASE_MS } from './lease'
import { buildReportPrompt } from './prompts'
import {
  boundTranscriptLines,
  normalizeLanguage,
  parseReportOutput,
  passagesToTranscriptLines,
  REPORT_JSON_SCHEMA,
  type OccurrencePassage,
  type TranscriptLine,
} from './schemas'
import {
  COACH_REPORT_MODEL,
  COACH_SESSION_TRIGGER,
  COACH_TEXT,
  coachNotification,
  errorCodeOf,
  isConflict,
  isForbidden,
  type CoachCtx,
  type CoachSessionRecord,
} from './types'

export const LIVE_CHECK_MS = 10 * 60_000
export const IDLE_END_MS = 15 * 60_000
export const TRANSCRIPT_MIN_RECHECK_MS = 5_000
export const TRANSCRIPT_RECHECK_MS = 5 * 60_000
export const TRANSCRIPT_MAX_WAIT_MS = 45 * 60_000
export const REPORT_RECOVERY_BUFFER_MS = 5_000
export const RETENTION_MS = 180 * 86_400_000

/** First re-check after 5 s, then a fifth of the time waited so far (5 s minimum, 5 min maximum). */
export function nextTranscriptRecheckMs(waitedMs: number): number {
  const scaled = Math.round(Math.max(0, waitedMs) / 5)
  return Math.min(TRANSCRIPT_RECHECK_MS, Math.max(TRANSCRIPT_MIN_RECHECK_MS, scaled))
}

const REPORT_MAX_CHARS = 60_000
const MAX_OCCURRENCE_PAGES = 200

/** A timer run that met a concurrent change looks again after this long. */
const RETRY_MS = 60_000

export async function scheduleCoachSessionTimer(ctx: CoachCtx, sessionId: string, at: string): Promise<void> {
  await ctx.timers.set({
    trigger: COACH_SESSION_TRIGGER,
    key: sessionId,
    at,
    data: { session: sessionId },
  })
}

export async function cancelCoachSessionTimer(ctx: CoachCtx, sessionId: string): Promise<void> {
  await ctx.timers.cancel({ trigger: COACH_SESSION_TRIGGER, key: sessionId }).catch(() => undefined)
}

export type SessionTimerSnapshot = {
  status: CoachStatus
  startedAt: string
  lastSeenAt?: string | null
  endedAt?: string | null
  reportDueAt?: string | null
  reportClaim?: string | null
  reportUntil?: string | null
}

export type OccurrenceProbe =
  | { outcome: 'ok'; occurrence: MeetingOccurrence }
  | { outcome: 'forbidden' }
  | { outcome: 'unavailable' }

export type SessionTimerDecision =
  | { action: 'noop' }
  | { action: 'reschedule'; at: string }
  | { action: 'abort_forbidden'; endedAt: string }
  | { action: 'wait_transcript'; endedAt: string; reportDueAt: string; nextAt: string; markEnded: boolean }
  | { action: 'build_report'; endedAt: string; source: CoachReportSource; markEnded: boolean }

function parseIsoMs(iso: string | null | undefined): number | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? null : ms
}

/**
 * Pure state-machine decision for the `as: 'actor'` session timer.
 * - `forbidden` ends the session without a report (`status: 'failed'`, `error: 'forbidden'`).
 * - While `live`, ends when the occurrence ended or no line/heartbeat arrived for 15 minutes; otherwise re-checks in 10 minutes.
 * - After ending, waits while `transcript.status` is `recording`/`processing` (first after 5 seconds, then a fifth of the time waited so far up to 5 minutes, giving up 45 minutes after end),
 *   then builds the report from transcript passages when `done` or from `coachLines` otherwise.
 * - An expired `reportUntil` lease on a `reporting` session falls through so the timer takes over a crashed run.
 */
export function decideSessionTimer(
  session: SessionTimerSnapshot,
  probe: OccurrenceProbe,
  nowMs: number,
): SessionTimerDecision {
  if (session.status === 'reported' || session.status === 'failed') {
    return { action: 'noop' }
  }

  if (session.status === 'reporting') {
    if (isReportLeaseActive({ reportClaim: session.reportClaim, reportUntil: session.reportUntil }, nowMs)) {
      const untilMs = parseIsoMs(session.reportUntil) ?? nowMs + REPORT_LEASE_MS
      return { action: 'reschedule', at: new Date(untilMs + REPORT_RECOVERY_BUFFER_MS).toISOString() }
    }
    // Lease expired: fall through so this timer takes over report building.
  }

  const nowIso = new Date(nowMs).toISOString()

  if (probe.outcome === 'forbidden') {
    return { action: 'abort_forbidden', endedAt: session.endedAt ?? nowIso }
  }

  let markEnded = false
  let endedAt = session.endedAt ?? null

  if (session.status === 'live') {
    const lastSeenMs = parseIsoMs(session.lastSeenAt) ?? parseIsoMs(session.startedAt) ?? nowMs
    const idle = nowMs - lastSeenMs >= IDLE_END_MS

    if (probe.outcome === 'unavailable') {
      if (!idle) {
        return { action: 'reschedule', at: new Date(nowMs + LIVE_CHECK_MS).toISOString() }
      }
      markEnded = true
      endedAt = nowIso
    } else if (probe.occurrence.status === 'live' && !idle) {
      return { action: 'reschedule', at: new Date(nowMs + LIVE_CHECK_MS).toISOString() }
    } else {
      markEnded = true
      endedAt = probe.occurrence.status === 'ended' && probe.occurrence.endedAt ? probe.occurrence.endedAt : nowIso
    }
  }

  const resolvedEndedAt =
    endedAt ??
    (probe.outcome === 'ok' && probe.occurrence.status === 'ended' && probe.occurrence.endedAt
      ? probe.occurrence.endedAt
      : nowIso)
  const endedMs = parseIsoMs(resolvedEndedAt) ?? nowMs
  const deadlineMs = parseIsoMs(session.reportDueAt) ?? endedMs + TRANSCRIPT_MAX_WAIT_MS
  const reportDueAt = new Date(deadlineMs).toISOString()

  if (probe.outcome === 'unavailable') {
    return { action: 'build_report', endedAt: resolvedEndedAt, source: 'captions', markEnded }
  }

  const tStatus = probe.occurrence.transcript.status
  if (tStatus === 'done') {
    return { action: 'build_report', endedAt: resolvedEndedAt, source: 'transcript', markEnded }
  }
  if (tStatus === 'recording' || tStatus === 'processing') {
    if (nowMs < deadlineMs) {
      const nextMs = Math.min(deadlineMs, nowMs + nextTranscriptRecheckMs(nowMs - endedMs))
      return {
        action: 'wait_transcript',
        endedAt: resolvedEndedAt,
        reportDueAt,
        nextAt: new Date(nextMs).toISOString(),
        markEnded,
      }
    }
    return { action: 'build_report', endedAt: resolvedEndedAt, source: 'captions', markEnded }
  }

  return { action: 'build_report', endedAt: resolvedEndedAt, source: 'captions', markEnded }
}

function emptyReport(summary: string, mustAsk: readonly string[]): StoredCoachReport {
  return {
    summary,
    strengths: [],
    missed: [],
    mustAsk: mustAsk.map((question) => ({ question, asked: false, evidence: [] })),
    nextTime: [],
    openQuestions: [],
    nextSteps: [],
    facts: [],
  }
}

function safeReportErrorCode(err: unknown): string {
  const code = errorCodeOf(err)
  if (code === 'limit') return 'budget'
  if (code === 'invalid_answer') return 'invalid_answer'
  if (code === 'unavailable') return 'model_unavailable'
  return 'report_failed'
}

async function probeOccurrence(
  ctx: CoachCtx,
  meeting: string,
  occurrenceSession: string | null | undefined,
): Promise<OccurrenceProbe> {
  try {
    // Never send an idempotency key on occurrence reads.
    const called = await ctx.formats.call('meeting@1', 'occurrence', {
      meeting,
      ...(occurrenceSession ? { session: occurrenceSession } : {}),
    })
    if (called.status === 'none') return { outcome: 'unavailable' }
    return { outcome: 'ok', occurrence: called.result }
  } catch (err) {
    if (isForbidden(err)) return { outcome: 'forbidden' }
    return { outcome: 'unavailable' }
  }
}

async function fetchAllOccurrencePassages(
  ctx: CoachCtx,
  meeting: string,
  occurrenceSession: string | null | undefined,
  firstOcc: MeetingOccurrence,
): Promise<{ status: 'ok'; passages: OccurrencePassage[] } | { status: 'forbidden' }> {
  const passages: OccurrencePassage[] = [...firstOcc.passages]
  let next = firstOcc.next
  const seenFrom = new Set<number>()

  for (let page = 1; page < MAX_OCCURRENCE_PAGES && next !== null && next !== undefined; page++) {
    if (seenFrom.has(next)) break
    seenFrom.add(next)
    try {
      // Never send an idempotency key on occurrence reads.
      const called = await ctx.formats.call('meeting@1', 'occurrence', {
        meeting,
        ...(occurrenceSession ? { session: occurrenceSession } : {}),
        from: next,
      })
      if (called.status === 'none') break
      if (called.result.passages.length) passages.push(...called.result.passages)
      next = called.result.next
    } catch (err) {
      if (isForbidden(err)) return { status: 'forbidden' }
      break
    }
  }
  return { status: 'ok', passages }
}

/** Ends the session without a report; a heartbeat racing it is retried against fresh state, and the timer stays until the end is written. */
async function abortForbidden(ctx: CoachCtx, session: CoachSessionRecord, endedAt: string): Promise<void> {
  let current: CoachSessionRecord | null = session
  for (let attempt = 0; current && attempt < 4; attempt++) {
    if (current.status === 'reported' || current.status === 'failed') break
    try {
      await ctx.db.collection('coachSessions').update(
        current.id,
        {
          status: 'failed',
          error: 'forbidden',
          endedAt: current.endedAt ?? endedAt,
          writer: '',
          writerUntil: null,
          tickClaim: null,
          tickUntil: null,
          reportClaim: null,
          reportUntil: null,
        },
        { expectedVersion: current.version },
      )
      await cancelCoachSessionTimer(ctx, session.id)
      return
    } catch (err) {
      if (!isConflict(err)) break
      current = await ctx.db.collection('coachSessions').get(session.id).catch(() => null)
    }
  }
  if (!current || current.status === 'reported' || current.status === 'failed') {
    await cancelCoachSessionTimer(ctx, session.id)
    return
  }
  await scheduleCoachSessionTimer(ctx, session.id, new Date(Date.now() + RETRY_MS).toISOString())
}

/**
 * Claims the session under a 5-minute `reportClaim` + `reportUntil` lease and builds the post-call report.
 * Schedules a crash-recovery timer right after taking the lease so a crashed worker is taken over on expiry.
 */
export async function buildCoachReport(
  ctx: CoachCtx,
  session: CoachSessionRecord,
  options:
    | { source: 'transcript'; passages: readonly OccurrencePassage[]; endedAt: string }
    | { source: 'captions'; endedAt: string },
  nowMs = Date.now(),
): Promise<void> {
  if (session.status === 'reported' || session.status === 'failed') return
  if (
    session.status === 'reporting' &&
    !canClaimReport({ reportClaim: session.reportClaim, reportUntil: session.reportUntil }, nowMs)
  ) {
    return
  }

  const claimId = crypto.randomUUID()
  const reportUntil = nextReportLeaseUntil(nowMs)

  let claimed: CoachSessionRecord
  try {
    claimed = await ctx.db.collection('coachSessions').update(
      session.id,
      {
        status: 'reporting',
        endedAt: session.endedAt ?? options.endedAt,
        reportClaim: claimId,
        reportUntil,
        writer: '',
        writerUntil: null,
        tickClaim: null,
        tickUntil: null,
      },
      { expectedVersion: session.version },
    )
  } catch (err) {
    // Someone changed the session meanwhile (a heartbeat, another run): look again shortly with fresh state.
    if (isConflict(err)) {
      await scheduleCoachSessionTimer(ctx, session.id, new Date(nowMs + RETRY_MS).toISOString())
      return
    }
    throw err
  }

  // Arm a recovery timer right after the 5-minute lease expires in case this run crashes mid-call.
  await scheduleCoachSessionTimer(
    ctx,
    claimed.id,
    new Date(nowMs + REPORT_LEASE_MS + REPORT_RECOVERY_BUFFER_MS).toISOString(),
  ).catch(() => undefined)

  const loadExisting = async () =>
    (await ctx.db.collection('coachReports').list({ where: { session: claimed.id }, limit: 1 }))[0]
  let existing: Awaited<ReturnType<typeof loadExisting>> | undefined

  try {
    existing = await loadExisting()
    if (existing?.status === 'done') {
      const fresh = await ctx.db.collection('coachSessions').get(claimed.id).catch(() => null)
      if (fresh && fresh.reportClaim === claimId) {
        await ctx.db
          .collection('coachSessions')
          .update(
            fresh.id,
            { status: 'reported', reportClaim: null, reportUntil: null, error: null },
            { expectedVersion: fresh.version },
          )
          .catch(() => undefined)
        await cancelCoachSessionTimer(ctx, claimed.id)
      }
      return
    }

    const person = await ctx.people.get(claimed.person).catch(() => null)
    const personLanguage = normalizeLanguage(person?.locale)
    const snapshot: CoachContextSnapshot = claimed.context ?? { items: [], briefMethod: '', mustAsk: [], gaps: [], warnings: [] }

    let actualSource: CoachReportSource = options.source
    let allLines: TranscriptLine[] = []

    if (options.source === 'transcript') {
      allLines = passagesToTranscriptLines(options.passages, claimed.person)
    }
    if (!allLines.length) {
      actualSource = 'captions'
      const rawLines = await ctx.db
        .collection('coachLines')
        .list({ where: { session: claimed.id }, orderBy: { field: 'seq', direction: 'desc' }, limit: 1_000 })
      // The newest lines, back in call order: a long call's commitments and next steps come at its end.
      allLines = rawLines.reverse().map((l) => ({
        seq: l.seq,
        side: l.side,
        name: l.name ?? '',
        text: l.text,
      }))
    }

    const boundedLines = boundTranscriptLines(allLines, REPORT_MAX_CHARS)

    let reportContent: StoredCoachReport
    let costCents = 0

    if (!boundedLines.length) {
      reportContent = emptyReport(COACH_TEXT[personLanguage].emptyTranscript, snapshot.mustAsk)
    } else {
      const cards = await ctx.db.collection('coachCards').list({
        where: { session: claimed.id, decision: { in: ['shown', 'retired'] } },
        orderBy: { field: 'triggerSeq', direction: 'asc' },
        limit: 100,
      })

      const { system, prompt } = buildReportPrompt({
        personLanguage,
        callLanguage: claimed.callLanguage,
        roleplay: Boolean(claimed.roleplay),
        title: claimed.title,
        goal: claimed.goal ?? '',
        briefMethod: snapshot.briefMethod,
        mustAsk: snapshot.mustAsk,
        context: snapshot.items,
        cards: cards.map((c) => ({
          category: c.category,
          title: c.title ?? '',
          say: c.say ?? '',
          feedback: c.feedback ?? null,
        })),
        lines: boundedLines,
      })

      const answer = await ctx.ai.text({
        model: COACH_REPORT_MODEL,
        system,
        prompt,
        output: { schema: REPORT_JSON_SCHEMA },
        maxTokens: 3_000,
      })
      costCents = Number.isFinite(answer.costCents) ? Math.max(0, answer.costCents) : 0

      const parsed = parseReportOutput(answer.json, boundedLines, snapshot.mustAsk)
      if (!parsed.ok) {
        const err = new Error('invalid_answer') as Error & { code: string }
        err.code = 'invalid_answer'
        throw err
      }
      reportContent = parsed.data
    }

    // Verify we still hold the report lease before committing so a slow run never overwrites a takeover.
    const fresh = await ctx.db.collection('coachSessions').get(claimed.id).catch(() => null)
    if (!fresh || fresh.reportClaim !== claimId) return

    const reportPatch = {
      source: actualSource,
      content: reportContent,
      pushes: existing?.pushes ?? { nextSteps: [], facts: [] },
      status: 'done' as const,
      error: null,
      costCents,
    }

    if (existing) {
      await ctx.db.collection('coachReports').update(existing.id, reportPatch)
    } else {
      await ctx.db.collection('coachReports').insert({ session: claimed.id, ...reportPatch })
    }

    await ctx.db.collection('coachSessions').update(
      fresh.id,
      {
        status: 'reported',
        reportClaim: null,
        reportUntil: null,
        error: null,
      },
      { expectedVersion: fresh.version },
    )

    await cancelCoachSessionTimer(ctx, claimed.id)

    await ctx.notify({
      to: [claimed.person],
      record: { collection: 'coachSessions', id: claimed.id },
      ...coachNotification((l) => ({
        title: COACH_TEXT[l].reportDone(claimed.title),
        body: COACH_TEXT[l].reportDoneBody,
      })),
      path: `/r/${claimed.id}`,
      key: `coach-report:${claimed.id}`,
      group: `coach:${claimed.id}`,
    })
  } catch (err) {
    const code = safeReportErrorCode(err)
    const fresh = await ctx.db.collection('coachSessions').get(claimed.id).catch(() => null)
    if (fresh && fresh.reportClaim === claimId) {
      await ctx.db
        .collection('coachSessions')
        .update(
          fresh.id,
          { status: 'failed', reportClaim: null, reportUntil: null, error: code },
          { expectedVersion: fresh.version },
        )
        .catch(() => undefined)
      if (existing) {
        await ctx.db
          .collection('coachReports')
          .update(existing.id, { status: 'failed', error: code })
          .catch(() => undefined)
      }
      await cancelCoachSessionTimer(ctx, claimed.id)
    }
  }
}

export const coachSessionTrigger = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'actor',
    description: 'Monitors a live coaching session as the coached person, ends idle or finished calls, waits for meeting transcript and builds the post-call report',
  },
  async (e, ctx) => {
    if (e.kind !== 'timer') return
    const data = e.data as { session?: unknown } | null | undefined
    const sessionId = typeof data?.session === 'string' && data.session ? data.session : e.key
    if (!sessionId) return

    let session = await ctx.db.collection('coachSessions').get(sessionId).catch(() => null)
    if (!session) return
    if (session.status === 'reported' || session.status === 'failed') return

    const nowMs = Date.now()
    if (
      session.status === 'reporting' &&
      isReportLeaseActive({ reportClaim: session.reportClaim, reportUntil: session.reportUntil }, nowMs)
    ) {
      const untilMs = parseIsoMs(session.reportUntil) ?? nowMs + REPORT_LEASE_MS
      await scheduleCoachSessionTimer(ctx, session.id, new Date(untilMs + REPORT_RECOVERY_BUFFER_MS).toISOString())
      return
    }

    const probe = await probeOccurrence(ctx, session.meeting, session.occurrence)
    const decision = decideSessionTimer(session, probe, nowMs)

    if (decision.action === 'noop') return

    if (decision.action === 'reschedule') {
      await scheduleCoachSessionTimer(ctx, session.id, decision.at)
      return
    }

    if (decision.action === 'abort_forbidden') {
      await abortForbidden(ctx, session, decision.endedAt)
      return
    }

    if (decision.action === 'wait_transcript') {
      if (decision.markEnded || !session.reportDueAt) {
        const updated = await ctx.db
          .collection('coachSessions')
          .update(
            session.id,
            {
              ...(decision.markEnded
                ? {
                    status: 'ended' as const,
                    endedAt: decision.endedAt,
                    writer: '',
                    writerUntil: null,
                    tickClaim: null,
                    tickUntil: null,
                  }
                : {}),
              reportDueAt: decision.reportDueAt,
            },
            { expectedVersion: session.version },
          )
          .catch(() => null)
        if (updated) session = updated
      }
      await scheduleCoachSessionTimer(ctx, session.id, decision.nextAt)
      return
    }

    // decision.action === 'build_report'
    if (decision.markEnded) {
      const ended = await ctx.db
        .collection('coachSessions')
        .update(
          session.id,
          {
            status: 'ended',
            endedAt: decision.endedAt,
            writer: '',
            writerUntil: null,
            tickClaim: null,
            tickUntil: null,
          },
          { expectedVersion: session.version },
        )
        .catch(() => null)
      if (ended) {
        session = ended
      } else {
        const reloaded = await ctx.db.collection('coachSessions').get(session.id).catch(() => null)
        if (!reloaded || reloaded.status === 'reported' || reloaded.status === 'failed') return
        session = reloaded
      }
    }

    if (decision.source === 'transcript' && probe.outcome === 'ok') {
      const fetched = await fetchAllOccurrencePassages(ctx, session.meeting, session.occurrence, probe.occurrence)
      if (fetched.status === 'forbidden') {
        await abortForbidden(ctx, session, decision.endedAt)
        return
      }
      await buildCoachReport(
        ctx,
        session,
        { source: 'transcript', passages: fetched.passages, endedAt: decision.endedAt },
        nowMs,
      )
      return
    }

    await buildCoachReport(ctx, session, { source: 'captions', endedAt: decision.endedAt }, nowMs)
  },
)

export const coachPurgeScheduleTrigger = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '03:30' },
    as: 'app',
    description: 'Purges private coaching sessions and their lines, cards and reports older than 180 days',
  },
  async (_e, ctx) => {
    const cutoff = new Date(Date.now() - RETENTION_MS).toISOString()
    const expired = await ctx.db
      .collection('coachSessions')
      .list({ where: { startedAt: { lt: cutoff } }, limit: 200 })
      .catch(() => [])
    for (const s of expired) {
      await ctx.db.collection('coachSessions').delete(s.id).catch(() => undefined)
      await ctx.db.collection('coachSessions').purge(s.id).catch(() => undefined)
    }
  },
)
