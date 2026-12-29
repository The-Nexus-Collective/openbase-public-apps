import { describe, expect, it, vi } from 'vitest'
import type { MeetingOccurrence } from '@openbase/app-sdk'
import { REPORT_LEASE_MS } from '../server/lease'
import {
  buildCoachReport,
  decideSessionTimer,
  IDLE_END_MS,
  LIVE_CHECK_MS,
  nextTranscriptRecheckMs,
  REPORT_RECOVERY_BUFFER_MS,
  TRANSCRIPT_MAX_WAIT_MS,
  TRANSCRIPT_MIN_RECHECK_MS,
  TRANSCRIPT_RECHECK_MS,
  type SessionTimerSnapshot,
} from '../server/report'
import type { CoachCtx, CoachSessionRecord } from '../server/types'

const T0 = Date.parse('2026-12-10T10:00:00.000Z')
const iso = (ms: number) => new Date(ms).toISOString()

function makeOccurrence(overrides: Partial<MeetingOccurrence> = {}): MeetingOccurrence {
  return {
    session: 'occ-1',
    capture: 'cap-1',
    status: 'live',
    startedAt: iso(T0),
    endedAt: null,
    participants: [],
    transcript: { status: 'none', partial: false },
    passages: [],
    next: null,
    ...overrides,
  }
}

function makeSnapshot(overrides: Partial<SessionTimerSnapshot> = {}): SessionTimerSnapshot {
  return {
    status: 'live',
    startedAt: iso(T0),
    lastSeenAt: iso(T0),
    endedAt: null,
    reportDueAt: null,
    reportClaim: null,
    reportUntil: null,
    ...overrides,
  }
}

describe('session timer end & transcript wait decisions', () => {
  it('reschedules every 10 minutes while occurrence is live and lastSeenAt is within 15 minutes', () => {
    const now = T0 + 10 * 60_000
    const decision = decideSessionTimer(
      makeSnapshot({ lastSeenAt: iso(now - (IDLE_END_MS - 1_000)) }),
      { outcome: 'ok', occurrence: makeOccurrence({ status: 'live' }) },
      now,
    )
    expect(decision).toEqual({
      action: 'reschedule',
      at: iso(now + LIVE_CHECK_MS),
    })
  })

  it('ends a live session after 15 minutes without line or heartbeat even if the occurrence stays live', () => {
    const now = T0 + IDLE_END_MS
    const decision = decideSessionTimer(
      makeSnapshot({ lastSeenAt: iso(T0) }),
      { outcome: 'ok', occurrence: makeOccurrence({ status: 'live', transcript: { status: 'none', partial: false } }) },
      now,
    )
    expect(decision).toEqual({
      action: 'build_report',
      endedAt: iso(now),
      source: 'captions',
      markEnded: true,
    })
  })

  it('ends a live session when occurrence is ended and waits while transcript is processing', () => {
    const endedAt = T0 + 20 * 60_000
    const now = T0 + 22 * 60_000
    const decision = decideSessionTimer(
      makeSnapshot({ lastSeenAt: iso(endedAt) }),
      {
        outcome: 'ok',
        occurrence: makeOccurrence({
          status: 'ended',
          endedAt: iso(endedAt),
          transcript: { status: 'processing', partial: false },
        }),
      },
      now,
    )
    expect(decision).toEqual({
      action: 'wait_transcript',
      endedAt: iso(endedAt),
      reportDueAt: iso(endedAt + TRANSCRIPT_MAX_WAIT_MS),
      nextAt: iso(now + nextTranscriptRecheckMs(now - endedAt)),
      markEnded: true,
    })
  })

  it('aborts without report on forbidden both while live and after end', () => {
    const now = T0 + 10 * 60_000
    expect(decideSessionTimer(makeSnapshot({ status: 'live' }), { outcome: 'forbidden' }, now)).toEqual({
      action: 'abort_forbidden',
      endedAt: iso(now),
    })

    const endedAt = iso(T0 + 5 * 60_000)
    expect(decideSessionTimer(makeSnapshot({ status: 'ended', endedAt }), { outcome: 'forbidden' }, now)).toEqual({
      action: 'abort_forbidden',
      endedAt,
    })
  })

  it('backs off transcript checks from 5 s up to 5 min and falls back to captions at 45 min', () => {
    const endedAt = T0
    const dueAt = endedAt + TRANSCRIPT_MAX_WAIT_MS
    const snap = makeSnapshot({ status: 'ended', endedAt: iso(endedAt), reportDueAt: iso(dueAt) })
    const occ = (status: 'recording' | 'processing') =>
      ({ outcome: 'ok' as const, occurrence: makeOccurrence({ status: 'ended', endedAt: iso(endedAt), transcript: { status, partial: false } }) })

    expect(nextTranscriptRecheckMs(0)).toBe(TRANSCRIPT_MIN_RECHECK_MS)
    expect(nextTranscriptRecheckMs(20_000)).toBe(TRANSCRIPT_MIN_RECHECK_MS)
    expect(nextTranscriptRecheckMs(120_000)).toBe(24_000)
    expect(nextTranscriptRecheckMs(30 * 60_000)).toBe(TRANSCRIPT_RECHECK_MS)

    // Right at end: waits 5 s. At 42 min: 5 min max clamps to 45 min deadline. At 45 min: falls back to captions.
    expect(decideSessionTimer(snap, occ('processing'), endedAt)).toMatchObject({ action: 'wait_transcript', nextAt: iso(endedAt + 5_000) })
    expect(decideSessionTimer(snap, occ('recording'), endedAt + 42 * 60_000)).toMatchObject({ action: 'wait_transcript', nextAt: iso(dueAt) })
    expect(decideSessionTimer(snap, occ('processing'), dueAt)).toEqual({
      action: 'build_report',
      endedAt: iso(endedAt),
      source: 'captions',
      markEnded: false,
    })
  })

  it('uses transcript passages as soon as transcript.status is done', () => {
    const endedAt = T0
    const now = T0 + 10 * 60_000
    expect(
      decideSessionTimer(
        makeSnapshot({ status: 'ended', endedAt: iso(endedAt), reportDueAt: iso(endedAt + TRANSCRIPT_MAX_WAIT_MS) }),
        { outcome: 'ok', occurrence: makeOccurrence({ status: 'ended', endedAt: iso(endedAt), transcript: { status: 'done', partial: false } }) },
        now,
      ),
    ).toEqual({
      action: 'build_report',
      endedAt: iso(endedAt),
      source: 'transcript',
      markEnded: false,
    })
  })

  it('reschedules an active reporting lease and takes over an expired reporting lease', () => {
    const reportUntil = T0 + REPORT_LEASE_MS
    const active = decideSessionTimer(
      makeSnapshot({ status: 'reporting', endedAt: iso(T0), reportClaim: 'claim-1', reportUntil: iso(reportUntil) }),
      { outcome: 'ok', occurrence: makeOccurrence({ status: 'ended', endedAt: iso(T0), transcript: { status: 'done', partial: false } }) },
      T0 + 60_000,
    )
    expect(active).toEqual({
      action: 'reschedule',
      at: iso(reportUntil + REPORT_RECOVERY_BUFFER_MS),
    })

    // Once the 5-minute lease expires, the timer takes over and builds the report.
    const takeover = decideSessionTimer(
      makeSnapshot({ status: 'reporting', endedAt: iso(T0), reportClaim: 'claim-1', reportUntil: iso(reportUntil) }),
      { outcome: 'ok', occurrence: makeOccurrence({ status: 'ended', endedAt: iso(T0), transcript: { status: 'done', partial: false } }) },
      reportUntil,
    )
    expect(takeover).toEqual({
      action: 'build_report',
      endedAt: iso(T0),
      source: 'transcript',
      markEnded: false,
    })
  })

  it('returns noop for terminal reported or failed sessions', () => {
    expect(decideSessionTimer(makeSnapshot({ status: 'reported' }), { outcome: 'forbidden' }, T0)).toEqual({ action: 'noop' })
    expect(decideSessionTimer(makeSnapshot({ status: 'failed' }), { outcome: 'forbidden' }, T0)).toEqual({ action: 'noop' })
  })
})

describe('buildCoachReport lease takeover', () => {
  function createMockEnv(initialSession: CoachSessionRecord) {
    let session = { ...initialSession }
    const reports: Record<string, Record<string, unknown>> = {}
    const timerSets: Array<{ trigger: string; key: string; at: string }> = []
    const timerCancels: Array<{ trigger: string; key: string }> = []
    const notifications: Array<Record<string, unknown>> = []

    const ctx = {
      user: { id: session.person, role: 'member' },
      people: {
        get: vi.fn(async () => ({ id: session.person, locale: 'en', name: 'Sam' })),
      },
      timers: {
        set: vi.fn(async (args: { trigger: string; key: string; at: string }) => {
          timerSets.push(args)
        }),
        cancel: vi.fn(async (args: { trigger: string; key: string }) => {
          timerCancels.push(args)
        }),
      },
      notify: vi.fn(async (args: Record<string, unknown>) => {
        notifications.push(args)
      }),
      ai: {
        text: vi.fn(async () => ({
          costCents: 3,
          json: {
            summary: 'Recovered report built after takeover.',
            strengths: [{ text: 'Asked a clear discovery question.', evidence: [1] }],
            missed: [],
            mustAsk: [],
            nextTime: [],
            openQuestions: [],
            nextSteps: [],
            facts: [],
          },
        })),
      },
      db: {
        collection: (name: string) => {
          if (name === 'coachSessions') {
            return {
              get: vi.fn(async (id: string) => (id === session.id ? { ...session } : null)),
              update: vi.fn(async (id: string, patch: Record<string, unknown>, opts?: { expectedVersion?: number }) => {
                if (id !== session.id) throw new Error('not_found')
                if (opts?.expectedVersion !== undefined && opts.expectedVersion !== session.version) {
                  const err = new Error('conflict') as Error & { code: string }
                  err.code = 'conflict'
                  throw err
                }
                session = { ...session, ...patch, version: session.version + 1 } as CoachSessionRecord
                return { ...session }
              }),
            }
          }
          if (name === 'coachReports') {
            return {
              list: vi.fn(async () => Object.values(reports)),
              insert: vi.fn(async (data: Record<string, unknown>) => {
                const row = { id: 'rep-1', ...data }
                reports[row.id] = row
                return row
              }),
              update: vi.fn(async (id: string, patch: Record<string, unknown>) => {
                reports[id] = { ...reports[id], ...patch }
                return reports[id]
              }),
            }
          }
          if (name === 'coachCards') {
            return { list: vi.fn(async () => []) }
          }
          if (name === 'coachLines') {
            return { list: vi.fn(async () => []) }
          }
          throw new Error(`unexpected collection ${name}`)
        },
      },
    } as unknown as CoachCtx

    return { ctx, getSession: () => session, reports, timerSets, timerCancels, notifications }
  }

  const baseSession: CoachSessionRecord = {
    id: 'sess-1',
    version: 3,
    createdAt: iso(T0),
    updatedAt: iso(T0),
    createdBy: 'person-1',
    meeting: 'meet:rooms:r1',
    occurrence: 'occ-1',
    person: 'person-1',
    mode: 'sales',
    title: 'Discovery Call',
    callLanguage: 'en-GB',
    roleplay: false,
    consentAt: iso(T0),
    status: 'reporting',
    reportClaim: 'crashed-claim',
    reportUntil: iso(T0 + REPORT_LEASE_MS),
    lastSeenAt: iso(T0),
    context: { items: [], briefMethod: '', mustAsk: [], gaps: [], warnings: [] },
    stateVersion: 0,
    lastSeq: 0,
    startedAt: iso(T0),
    endedAt: iso(T0 + 60_000),
  }

  it('refuses takeover while the 5-minute report lease is active, and takes over once it expires', async () => {
    const env = createMockEnv(baseSession)
    const passages: MeetingOccurrence['passages'] = [
      { start: 5, end: 12, speaker: { identity: 'g1', kind: 'guest', id: null, name: 'Alex' }, source: 'microphone', text: 'Manual reporting takes half a day.' },
    ]

    // Active lease: ignored.
    await buildCoachReport(env.ctx, env.getSession(), { source: 'transcript', passages, endedAt: iso(T0 + 60_000) }, T0 + REPORT_LEASE_MS - 1)
    expect(env.getSession().status).toBe('reporting')
    expect(env.getSession().reportClaim).toBe('crashed-claim')
    expect(env.notifications).toHaveLength(0)

    // Lease expired: second timer claims a new lease, arms recovery timer, builds report, marks reported, cancels timer, notifies.
    await buildCoachReport(env.ctx, env.getSession(), { source: 'transcript', passages, endedAt: iso(T0 + 60_000) }, T0 + REPORT_LEASE_MS)

    const done = env.getSession()
    expect(done.status).toBe('reported')
    expect(done.reportClaim).toBeNull()
    expect(done.reportUntil).toBeNull()
    expect(env.reports['rep-1']?.source).toBe('transcript')
    expect(env.timerSets).toHaveLength(1)
    expect(env.timerCancels).toEqual([{ trigger: 'coachSession', key: 'sess-1' }])
    expect(env.notifications).toHaveLength(1)
    expect(env.notifications[0]?.path).toBe('/r/sess-1')
  })

  it('drops a stale slow run if another worker already took over the reportClaim', async () => {
    const env = createMockEnv(baseSession)
    const passages: MeetingOccurrence['passages'] = [
      { start: 1, end: 4, speaker: { identity: 'g1', kind: 'guest', id: null, name: 'Alex' }, source: 'microphone', text: 'Hello.' },
    ]

    // Simulate another worker taking over while ai.text is running.
    vi.spyOn(env.ctx.ai, 'text').mockImplementationOnce(async () => {
      await env.ctx.db.collection('coachSessions').update('sess-1', { reportClaim: 'newer-claim' })
      return {
        text: '',
        costCents: 2,
        json: {
          summary: 'Stale summary',
          strengths: [{ text: 'Stale', evidence: [1] }],
          missed: [],
          mustAsk: [],
          nextTime: [],
          openQuestions: [],
          nextSteps: [],
          facts: [],
        },
      } as never
    })

    await buildCoachReport(env.ctx, env.getSession(), { source: 'transcript', passages, endedAt: iso(T0 + 60_000) }, T0 + REPORT_LEASE_MS)

    expect(env.getSession().status).toBe('reporting')
    expect(env.getSession().reportClaim).toBe('newer-claim')
    expect(Object.keys(env.reports)).toHaveLength(0)
    expect(env.notifications).toHaveLength(0)
  })
  it('looks again shortly instead of giving up when the claim meets a concurrent change', async () => {
    const env = createMockEnv({ ...baseSession, status: 'ended', reportClaim: undefined, reportUntil: undefined })
    const stale = { ...env.getSession() }
    await env.ctx.db.collection('coachSessions').update('sess-1', { lastSeenAt: iso(T0 + 1) })
    await buildCoachReport(env.ctx, stale, { source: 'captions', endedAt: iso(T0 + 60_000) }, T0 + 120_000)
    expect(env.getSession().status).toBe('ended')
    expect(env.timerSets).toEqual([{ trigger: 'coachSession', key: 'sess-1', at: iso(T0 + 180_000), data: { session: 'sess-1' } }])
  })
})
