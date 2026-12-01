import { beforeAll, describe, expect, it } from 'vitest'
import { due, plan, type PolicyStep } from '../shared/rules'
import { admin, allowCaller, as, ask, people, person, policy, settle, told, trailOf } from './helpers'

beforeAll(allowCaller)

const daily = async () => {
  await admin.triggers.fire('daily')
  await settle()
}

describe('reminders and escalation', () => {
  it('[S19] from its reminder day on, the schedule reminds the open approvers once per working day, never twice the same day', async () => {
    const step: PolicyStep = { mode: 'any', sources: [], escalation: [], remindAfter: 2, escalateAfter: 5 }
    const planned = plan(step, ['a'], [])
    expect(due(planned, 1)).toBeNull()
    expect(due(planned, 2)).toBe('remind')
    expect(due({ ...planned, remindedFor: 2 }, 2)).toBeNull()
    expect(due({ ...planned, remindedFor: 2 }, 3)).toBe('remind')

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
    expect(due({ ...planned, escalated: true, remindedFor: 5 }, 6)).toBe('remind')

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
