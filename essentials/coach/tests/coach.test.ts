import { afterAll, describe, expect, it } from 'vitest'
import { createTestClient, fakeHolder, TEST_PEOPLE, TEST_TEAMS } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import type {
  CoachClaim,
  CoachHeartbeat,
  CoachHome,
  CoachLinesAdded,
  CoachLive,
  CoachReportView,
  CoachSetup,
  CoachStarted,
  CoachTick,
} from '../shared/coach'

const hasPlatform = Boolean(
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.OPENBASE_TEST_URL,
)

type Failure = { status?: number; code?: string; message?: string }

async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

const admin = () => createTestClient(app, { as: 'admin' })
const colleague = () => createTestClient(app, { as: 'colleague' })
const employee = () => createTestClient(app, { as: 'employee' })

/**
 * Platform integration tests via `createTestClient`.
 * Run on the platform when `OPENBASE_TEST_URL` is set (`npx tsx scripts/essentials/test.ts coach`).
 * Skipped locally when running unit tests without a platform server.
 */
describe.runIf(hasPlatform)('coach app (platform)', () => {
  afterAll(async () => {
    const a = admin()
    await a.fakeHolders.remove('meeting@1').catch(() => undefined)
    await a.fakeHolders.remove('deal@1').catch(() => undefined)
    await a.fakeHolders.remove('account@1').catch(() => undefined)
    await a.action('setCoachOff', { off: false }).catch(() => undefined)
  })

  it('[S1] runs start -> heartbeat -> lines -> tick -> feedback -> stop -> report -> CRM push -> purge end-to-end', async () => {
    const a = admin()
    const now = new Date().toISOString()
    const meetings = await fakeHolder(
      'meeting@1',
      {
        records: [{ title: 'Acme Q4 Rollout', host: TEST_PEOPLE.admin.id, joinUrl: 'https://app.openbase.one/apps/meet/r/acme' }],
        answers: {
          occurrence: {
            result: {
              session: 'occ-acme-1',
              capture: null,
              status: 'live',
              startedAt: now,
              endedAt: null,
              participants: [
                { identity: 'id-admin', kind: 'member', id: TEST_PEOPLE.admin.id, name: 'Test Admin' },
                { identity: 'id-guest', kind: 'guest', id: null, name: 'Alex' },
              ],
              transcript: { status: 'none', partial: false },
              passages: [],
              next: null,
            },
          },
        },
      },
      a,
    )
    const accounts = await fakeHolder(
      'account@1',
      {
        records: [{ name: 'Acme Logistics', domain: 'acme.example', industry: 'Logistics', summary: 'Mid-market logistics operator' }],
        answers: { addFacts: { result: { id: '00000000-0000-4000-8000-000000000101', added: 1 } } },
      },
      a,
    )
    const deals = await fakeHolder(
      'deal@1',
      {
        records: [{ title: 'Acme Q4 Rollout', account: accounts.refs[0]!, amount: 24000, currency: 'EUR', stageType: 'open' }],
        answers: { log: { result: { logged: true } } },
      },
      a,
    )

    try {
      const meetingRef = meetings.refs[0]!
      const brief = await a.action<{ id: string }>('saveBrief', {
        title: 'Sales Discovery',
        teams: [],
        facts: 'Standard plan is 199 EUR per month.',
        method: 'Clarify impact before pitching.',
        mustAsk: ['How many hours per week are lost today?'],
      })
      await a.action('saveCoachNotes', { text: 'Ask about rollout timing.' })

      const setup = await a.action<CoachSetup>('coachSetup', { meeting: meetingRef })
      expect(setup.off).toBe(false)
      expect(setup.live).toBeNull()
      expect(setup.briefs.some((b) => b.id === brief.id)).toBe(true)
      expect(setup.deals.some((d) => d.ref === deals.refs[0])).toBe(true)
      expect(setup.accounts.some((ac) => ac.ref === accounts.refs[0])).toBe(true)
      expect(setup.canLog).toBe(true)

      const started = await a.action<CoachStarted>('startCoach', {
        meeting: meetingRef,
        brief: brief.id,
        goal: 'Qualify Q4 rollout',
        deal: deals.refs[0],
        account: accounts.refs[0],
        callLanguage: 'en-GB',
        consent: true,
        roleplay: false,
      })
      expect(started.session).toBeTruthy()
      expect(started.writer).toBeTruthy()
      expect(started.gaps).not.toContain('no_deal')
      expect(started.gaps).not.toContain('no_brief')

      // Active lease blocks a second window from taking over; heartbeat renews it.
      expect(await a.action<CoachClaim>('claimCoachWriter', { session: started.session })).toEqual({ busy: true })
      const hb = await a.action<CoachHeartbeat>('coachHeartbeat', { session: started.session, writer: started.writer })
      expect('ok' in hb && hb.ok).toBe(true)

      // Append lines and verify idempotent retry with the same batch id.
      const batchLines = [
        { side: 'other', name: 'Alex', text: 'We spend five hours every week chasing status updates.', at: now },
        { side: 'self', name: 'Test Admin', text: 'Thanks for sharing that.', at: now },
      ]
      const added1 = await a.action<CoachLinesAdded>('addCoachLines', {
        session: started.session,
        writer: started.writer,
        batch: 'batch-1',
        lines: batchLines,
      })
      expect(added1).toEqual({ lastSeq: 2 })
      const addedRetry = await a.action<CoachLinesAdded>('addCoachLines', {
        session: started.session,
        writer: started.writer,
        batch: 'batch-1',
        lines: batchLines,
      })
      expect(addedRetry).toEqual({ lastSeq: 2 })

      // Wrong writer lease is rejected cleanly as lost.
      expect(
        await a.action<CoachLinesAdded>('addCoachLines', {
          session: started.session,
          writer: 'wrong-writer',
          batch: 'batch-2',
          lines: [{ side: 'other', name: 'Alex', text: 'Ignored', at: now }],
        }),
      ).toEqual({ lost: true })

      await a.ai.script(
        [
          {
            json: {
              state: {
                phase: 'discovery',
                topic: 'status updates',
                goals: [],
                problems: [{ text: '5h/week spent chasing updates', kind: 'customer_claim', evidence: [1] }],
                currentSolutions: [],
                numbers: [],
                decisionCriteria: [],
                objections: [],
                offeredTerms: [],
                openQuestions: [],
                nextSteps: [],
              },
              card: {
                show: true,
                category: 'impact',
                title: 'Quantify team impact',
                say: 'How many people on your team lose those five hours each week?',
                reason: 'Clarifies total weekly effort before proposing a workflow.',
                evidence: [1],
                sources: [],
                expiresAfter: 10,
              },
            },
          },
          {
            json: {
              summary: 'Strong initial discovery with clear pain quantified.',
              strengths: [{ text: 'Let the customer describe the bottleneck clearly.', evidence: [1] }],
              missed: [],
              mustAsk: [{ question: 'How many hours per week are lost today?', asked: true, evidence: [1] }],
              nextTime: [{ text: 'Confirm who signs off on the pilot.', evidence: [2] }],
              openQuestions: [{ text: 'Decision maker not yet confirmed.', evidence: [2] }],
              nextSteps: [{ text: 'Send two-week pilot proposal', due: '2026-12-20', evidence: [2] }],
              facts: [{ text: 'Team spends five hours per week chasing status updates.', evidence: [1] }],
            },
          },
        ],
        { reset: true },
      )

      const tick = await a.action<CoachTick>('coachTick', {
        session: started.session,
        writer: started.writer,
        manual: false,
      })
      expect(tick.state).toBe('shown')
      if (tick.state !== 'shown') throw new Error('expected card')
      expect(tick.card.category).toBe('impact')
      expect(tick.card.evidence[0]?.seq).toBe(1)

      await a.action('coachFeedback', { card: tick.card.id, feedback: 'helpful' })

      const live = await a.action<CoachLive>('coachLive', { session: started.session })
      expect(live.lines).toBe(2)
      expect(live.otherLines).toBe(1)
      expect(live.current?.id).toBe(tick.card.id)
      expect(live.current?.feedback).toBe('helpful')

      // Stop session and run the actor timer to build the caption report.
      await a.action('stopCoach', { session: started.session })
      await a.triggers.fire('coachSession', started.session)
      await a.triggers.settle()

      const report = await a.action<CoachReportView>('coachReport', { session: started.session })
      expect(report.status).toBe('reported')
      expect(report.source).toBe('captions')
      expect(report.summary).toContain('Strong initial discovery')
      expect(report.nextSteps).toHaveLength(1)
      expect(report.facts).toHaveLength(1)
      expect(report.cards).toHaveLength(1)

      // Push next step to deal@1 and fact to account@1.
      const pushedStep = await a.action('coachPush', { session: started.session, kind: 'next_step', index: 0 })
      expect(pushedStep).toEqual({ sent: true })
      const pushedFact = await a.action('coachPush', { session: started.session, kind: 'fact', index: 0 })
      expect(pushedFact).toEqual({ sent: true })

      const afterPush = await a.action<CoachReportView>('coachReport', { session: started.session })
      expect(afterPush.nextSteps[0]?.sent).toBe(true)
      expect(afterPush.facts[0]?.sent).toBe(true)
      expect((await deals.calls()).some((c) => c.action === 'log')).toBe(true)
      expect((await accounts.calls()).some((c) => c.action === 'addFacts')).toBe(true)

      // Delete & purge removes session permanently.
      await a.action('deleteCoachSession', { session: started.session })
      expect((await failure(a.action('coachLive', { session: started.session }))).status).toBe(404)
    } finally {
      await meetings.remove()
      await deals.remove()
      await accounts.remove()
    }
  })

  it('[S2] keeps coaching sessions, lines, cards and notes strictly private to their owner', async () => {
    const a = admin()
    const c = colleague()
    const now = new Date().toISOString()
    const meetings = await fakeHolder(
      'meeting@1',
      {
        records: [{ title: 'Private Coach Call', host: TEST_PEOPLE.admin.id }],
        answers: {
          occurrence: {
            result: {
              session: 'occ-priv-1',
              capture: null,
              status: 'live',
              startedAt: now,
              endedAt: null,
              participants: [{ identity: 'id-admin', kind: 'member', id: TEST_PEOPLE.admin.id, name: 'Test Admin' }],
              transcript: { status: 'none', partial: false },
              passages: [],
              next: null,
            },
          },
        },
      },
      a,
    )

    try {
      await a.action('saveCoachNotes', { text: 'My private admin note' })
      const started = await a.action<CoachStarted>('startCoach', {
        meeting: meetings.refs[0]!,
        callLanguage: 'en-GB',
        consent: true,
        roleplay: true,
      })
      await a.action('addCoachLines', {
        session: started.session,
        writer: started.writer,
        batch: 'priv-1',
        lines: [{ side: 'other', name: 'Guest', text: 'Confidential budget', at: now }],
      })

      expect(await c.collection('coachSessions').list()).toEqual([])
      expect(await c.collection('coachLines').list()).toEqual([])
      expect(await c.collection('coachCards').list()).toEqual([])
      expect(await c.collection('coachReports').list()).toEqual([])
      expect(await c.collection('coachNotes').list()).toEqual([])

      expect((await failure(c.action('coachLive', { session: started.session }))).status).toBe(404)
      expect((await failure(c.action('coachReport', { session: started.session }))).status).toBe(404)
      expect((await failure(c.action('deleteCoachSession', { session: started.session }))).status).toBe(404)

      const colleagueHome = await c.action<CoachHome>('coachHome', {})
      expect(colleagueHome.sessions.some((s) => s.id === started.session)).toBe(false)
      expect(colleagueHome.notes).toBe('')
    } finally {
      await meetings.remove()
    }
  })

  it('[S3] scopes team briefs to listed teams and opens empty-team briefs to the whole workspace', async () => {
    const e = employee()
    const c = colleague()
    const a = admin()

    const teamBrief = await e.action<{ id: string }>('saveBrief', {
      title: 'Sales Team Playbook',
      teams: [TEST_TEAMS.team.id],
      facts: 'Team-only facts',
      method: 'SPIN',
      mustAsk: ['What breaks today?'],
    })

    const cHome = await c.action<CoachHome>('coachHome', {})
    const found = cHome.briefs.find((b) => b.id === teamBrief.id)
    expect(found).toMatchObject({ title: 'Sales Team Playbook', canEdit: true })
    await c.action('saveBrief', {
      id: teamBrief.id,
      title: 'Sales Team Playbook v2',
      teams: [TEST_TEAMS.team.id],
      facts: 'Updated by colleague',
      method: 'SPIN',
      mustAsk: ['What breaks today?'],
    })

    const aHome = await a.action<CoachHome>('coachHome', {})
    expect(aHome.briefs.some((b) => b.id === teamBrief.id)).toBe(false)
    expect((await failure(a.action('deleteBrief', { id: teamBrief.id }))).status).toBe(404)

    await e.action('deleteBrief', { id: teamBrief.id })
  })

  it('[S4] lets only workspace admins toggle off and refuses startCoach and coachTick while off', async () => {
    const a = admin()
    const c = colleague()
    const now = new Date().toISOString()
    const meetings = await fakeHolder(
      'meeting@1',
      {
        records: [{ title: 'Switch Off Test', host: TEST_PEOPLE.admin.id }],
        answers: {
          occurrence: {
            result: {
              session: 'occ-off-1',
              capture: null,
              status: 'live',
              startedAt: now,
              endedAt: null,
              participants: [],
              transcript: { status: 'none', partial: false },
              passages: [],
              next: null,
            },
          },
        },
      },
      a,
    )

    try {
      const meetingRef = meetings.refs[0]!
      expect((await failure(c.action('setCoachOff', { off: true }))).status).toBe(403)

      const started = await a.action<CoachStarted>('startCoach', {
        meeting: meetingRef,
        callLanguage: 'en-GB',
        consent: true,
        roleplay: false,
      })

      await a.action('setCoachOff', { off: true })
      const setup = await a.action<CoachSetup>('coachSetup', { meeting: meetingRef })
      expect(setup.off).toBe(true)

      const refusedStart = await failure(
        a.action('startCoach', {
          meeting: meetingRef,
          callLanguage: 'en-GB',
          consent: true,
          roleplay: false,
        }),
      )
      expect(refusedStart.status).toBe(403)
      expect(refusedStart.code).toBe('coach_off')

      const refusedTick = await failure(
        a.action('coachTick', {
          session: started.session,
          writer: started.writer,
          manual: true,
        }),
      )
      expect(refusedTick.status).toBe(403)
      expect(refusedTick.code).toBe('coach_off')

      await a.action('setCoachOff', { off: false })
    } finally {
      await meetings.remove()
    }
  })

  const liveCall = (session: string, title: string, client: ReturnType<typeof admin>) =>
    fakeHolder(
      'meeting@1',
      {
        records: [{ title, host: TEST_PEOPLE.admin.id }],
        answers: {
          occurrence: {
            result: {
              session,
              capture: null,
              status: 'live',
              startedAt: new Date().toISOString(),
              endedAt: null,
              participants: [{ identity: 'id-admin', kind: 'member', id: TEST_PEOPLE.admin.id, name: 'Test Admin' }],
              transcript: { status: 'none', partial: false },
              passages: [],
              next: null,
            },
          },
        },
      },
      client,
    )

  it('[S5] lets only the window holding the writer lease write lines, renew it or run ticks', async () => {
    const a = admin()
    const meetings = await liveCall('occ-lease-1', 'Two windows', a)
    try {
      const started = await a.action<CoachStarted>('startCoach', {
        meeting: meetings.refs[0]!,
        callLanguage: 'en-GB',
        consent: true,
        roleplay: true,
      })
      const other = { session: started.session, writer: 'second-window' }

      expect(await a.action<CoachClaim>('claimCoachWriter', { session: started.session })).toEqual({ busy: true })
      expect(await a.action<CoachHeartbeat>('coachHeartbeat', other)).toEqual({ lost: true })
      expect(
        await a.action<CoachLinesAdded>('addCoachLines', {
          ...other,
          batch: 'second-1',
          lines: [{ side: 'other', name: 'Guest', text: 'Heard twice', at: new Date().toISOString() }],
        }),
      ).toEqual({ lost: true })
      expect(await a.action<CoachTick>('coachTick', { ...other, manual: true })).toEqual({ state: 'lost' })

      const live = await a.action<CoachLive>('coachLive', { session: started.session })
      expect(live.lines).toBe(0)
      expect(live.current).toBeNull()
    } finally {
      await meetings.remove()
    }
  })

  it('[S6] gives the coached person their own sessions, lines and notes', async () => {
    const a = admin()
    const meetings = await liveCall('occ-own-1', 'My own call', a)
    try {
      await a.action('saveCoachNotes', { text: 'Talk less, ask more.' })
      const started = await a.action<CoachStarted>('startCoach', {
        meeting: meetings.refs[0]!,
        callLanguage: 'en-GB',
        consent: true,
        roleplay: true,
      })
      await a.action('addCoachLines', {
        session: started.session,
        writer: started.writer,
        batch: 'own-1',
        lines: [{ side: 'other', name: 'Guest', text: 'We start in March.', at: new Date().toISOString() }],
      })

      const home = await a.action<CoachHome>('coachHome', {})
      expect(home.sessions.some((s) => s.id === started.session)).toBe(true)
      expect(home.notes).toBe('Talk less, ask more.')

      const setup = await a.action<CoachSetup>('coachSetup', { meeting: meetings.refs[0]! })
      expect(setup.live).not.toBeNull()

      const live = await a.action<CoachLive>('coachLive', { session: started.session })
      expect(live.lines).toBe(1)
      expect(live.gaps).toContain('no_customer')

      expect((await a.collection('coachSessions').list()).map((s) => s.id)).toContain(started.session)
      expect((await a.collection('coachLines').list()).some((l) => l.session === started.session)).toBe(true)
      expect(await a.collection('coachNotes').list()).toHaveLength(1)
    } finally {
      await meetings.remove()
    }
  })
})
