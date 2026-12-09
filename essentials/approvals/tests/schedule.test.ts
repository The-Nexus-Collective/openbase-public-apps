import { OpenBaseError } from '@openbase/app-sdk/server'
import { beforeAll, describe, expect, it } from 'vitest'
import { workingDaysSince } from '../server/schedule'
import type { Ctx } from '../server/model'
import { addDays, due, plan, type PolicyStep } from '../shared/rules'
import { admin, allowCaller, as, ask, people, person, policy, settle, told, trailOf } from './helpers'

beforeAll(allowCaller)

const daily = async () => {
  await admin.triggers.fire('daily')
  await settle()
}

describe('reminders and escalation', () => {
  it('[S19] from its reminder day on, the schedule reminds the open approvers, then at most once a week, never twice the same day', async () => {
    const step: PolicyStep = { mode: 'any', sources: [], escalation: [], remindAfter: 2, escalateAfter: 50 }
    const planned = plan(step, ['a'], [])
    expect(due(planned, 1)).toBeNull()
    expect(due(planned, 2)).toBe('remind')
    expect(due({ ...planned, remindedFor: 2 }, 2)).toBeNull()
    expect(due({ ...planned, remindedFor: 2 }, 6)).toBeNull()
    expect(due({ ...planned, remindedFor: 2 }, 7)).toBe('remind')

    const kind = await policy([{ sources: [person('manager')], remindAfter: 0, escalateAfter: 5 }])
    const made = await ask({ kind })
    await daily()
    await daily()
    expect((await trailOf(made.id)).filter((e) => e.what === 'reminded')).toMatchObject([{ step: 1, people: [people.manager.id] }])
    const titles = await told('manager', made.id)
    expect(titles.filter((title) => title.startsWith('Deine Freigabe steht noch aus'))).toHaveLength(1)
    expect((await admin.collection('requests').get(made.id))?.state).toBe('pending')
  })

  it('[S20] at its deadline a step adds its escalation, who may decide; nothing is approved by time alone', async () => {
    const planned = plan({ mode: 'any', sources: [], escalation: [], remindAfter: 2, escalateAfter: 5 }, ['a'], ['b'])
    expect(due(planned, 5)).toBe('escalate')
    expect(due({ ...planned, escalated: true, remindedFor: 5 }, 6)).toBeNull()
    expect(due({ ...planned, escalated: true, remindedFor: 5 }, 10)).toBe('remind')

    const kind = await policy([{ sources: [person('manager')], escalation: [person('colleague')], remindAfter: 0, escalateAfter: 0 }])
    const made = await ask({ kind })
    await daily()
    const req = await admin.collection('requests').get(made.id)
    expect([...(req?.approvers ?? [])].sort()).toEqual([people.manager.id, people.colleague.id].sort())
    expect(req?.state).toBe('pending')
    expect((await trailOf(made.id)).filter((e) => e.what === 'escalated')).toMatchObject([{ people: [people.colleague.id] }])
    expect((await told('colleague', made.id)).length).toBe(1)
    const done = await as('colleague').action<{ state: string }>('decide', { approval: made.id, decision: 'approve' })
    expect(done.state).toBe('approved')
  })
})

describe('an undecided request does not flood the inbox (OPEN-237)', () => {
  it('[S19] 30 working days without a decision: escalated once, reminded at most once a week', () => {
    let step = plan({ mode: 'any', sources: [], escalation: [], remindAfter: 2, escalateAfter: 5 }, ['a'], ['b'])
    const events: [number, string][] = []
    for (let elapsed = 0; elapsed <= 30; elapsed++) {
      const todo = due(step, elapsed)
      if (todo === 'escalate') step = { ...step, escalated: true, remindedFor: elapsed }
      else if (todo === 'remind') step = { ...step, remindedFor: elapsed }
      if (todo) events.push([elapsed, todo])
    }
    expect(events).toEqual([
      [2, 'remind'],
      [5, 'escalate'],
      [10, 'remind'],
      [15, 'remind'],
      [20, 'remind'],
      [25, 'remind'],
      [30, 'remind'],
    ])
  })

  it('[S19] an approver waited on by several requests gets one message that day, not one per request', async () => {
    const kind = await policy([{ sources: [person('member')], remindAfter: 0, escalateAfter: 50 }])
    const first = await ask({ kind })
    const second = await ask({ kind })
    await daily()
    for (const made of [first, second]) expect((await trailOf(made.id)).filter((e) => e.what === 'reminded')).toMatchObject([{ people: [people.member.id] }])
    const list = await as('member').notifications.list({ limit: 100 })
    const bundled = list.items.filter((x) => /requests are still waiting for your approval$/.test(x.title))
    expect(bundled).toHaveLength(1)
    expect(list.items.filter((x) => x.title.startsWith('Still waiting for your approval') && [first.id, second.id].includes(x.record.id))).toEqual([])
    await daily()
    expect((await as('member').notifications.list({ limit: 100 })).items.filter((x) => /are still waiting for your approval$/.test(x.title))).toHaveLength(1)
    // Decided, a request needs nobody any more: the reminder about it leaves the inbox (round 7).
    for (const made of [first, second]) await as('member').action('decide', { approval: made.id, decision: 'approve' })
    const after = (await as('member').notifications.list({ limit: 100 })).items.filter((x) => /are still waiting for your approval$/.test(x.title))
    expect(after.every((x) => x.readAt !== null)).toBe(true)
  })
})

describe('after the workspace clock jumped (OPEN-255)', () => {
  /** The platform's calendar as it answers: at most 1098 days a call, no year past its holiday catalogue; here every 1 January is a holiday. */
  const LAST_YEAR = 2050
  const isWorkday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() % 6 !== 0
  const exact = (from: string, to: string) => {
    let n = 0
    for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkday(d) && (Number(d.slice(0, 4)) > LAST_YEAR || !d.endsWith('-01-01'))) n++
    return n
  }
  const calendar = () => {
    const calls: { from: string; to: string }[] = []
    const workingDays = async ({ from, to }: { from: string; to: string }) => {
      calls.push({ from, to })
      if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 1098) throw new OpenBaseError(413, 'limit', 'A period spans at most 1098 days')
      const late = [Number(from.slice(0, 4)), Number(to.slice(0, 4))].find((y) => y > LAST_YEAR)
      if (late) throw new OpenBaseError(400, 'invalid', `No public holidays known for PL in ${late}`)
      return { days: exact(from, to) }
    }
    return { ctx: { calendar: { workingDays } } as unknown as Ctx, calls }
  }

  it('[S39] a step counts its working days over any gap since the last run: days, years and decades jumped at once', async () => {
    const started = '2027-04-01'
    const { ctx, calls } = calendar()
    const cache = new Map<string, number>()
    // A few days jumped: one call, as before.
    expect(await workingDaysSince(ctx, started, '2027-04-07', cache)).toBe(exact('2027-04-02', '2027-04-07'))
    expect(calls).toHaveLength(1)
    // Three years and more: counted in pieces the calendar takes, exactly.
    expect(await workingDaysSince(ctx, started, '2030-06-03', cache)).toBe(exact('2027-04-02', '2030-06-03'))
    expect(await workingDaysSince(ctx, started, '2038-01-04', cache)).toBe(exact('2027-04-02', '2038-01-04'))
    // Decades, past the holiday catalogue: the years it does not know count Monday to Friday, and nothing fails.
    expect(await workingDaysSince(ctx, started, '2076-04-01', cache)).toBe(exact('2027-04-02', '2076-04-01'))
    expect(calls.every((c) => (Date.parse(c.to) - Date.parse(c.from)) / 86_400_000 <= 1098)).toBe(true)
    // The same step asked again in the same run reads the cache.
    const before = calls.length
    expect(await workingDaysSince(ctx, started, '2076-04-01', cache)).toBe(exact('2027-04-02', '2076-04-01'))
    expect(calls).toHaveLength(before)
    // Long past its deadline, the step escalates, then reminds once a week.
    const planned = plan({ mode: 'any', sources: [], escalation: [], remindAfter: 2, escalateAfter: 5 }, ['a'], ['b'])
    const elapsed = await workingDaysSince(ctx, started, '2038-01-04', cache)
    expect(due(planned, elapsed)).toBe('escalate')
    expect(due({ ...planned, escalated: true, remindedFor: elapsed - 5 }, elapsed)).toBe('remind')
    expect(await workingDaysSince(ctx, started, started, cache)).toBe(0)
  })

  it('a failure of the platform itself is not taken for a day without a calendar', async () => {
    const ctx = { calendar: { workingDays: async () => Promise.reject(new OpenBaseError(503, 'unavailable', 'try again')) } } as unknown as Ctx
    await expect(workingDaysSince(ctx, '2027-04-01', '2027-04-07', new Map())).rejects.toMatchObject({ status: 503 })
  })
})
