import { beforeAll, describe, expect, it } from 'vitest'
import { FALLBACK_ZONE, localDay } from '../shared/day'
import { addDays } from '../shared/rules'
import { admin, allowCaller, as, ask, CALLER, people, person, policy, settle, told, trailOf } from './helpers'

beforeAll(allowCaller)

// No HR Core holder here, so the approvers' days count in the fallback zone.
const today = localDay(FALLBACK_ZONE)
type Delegation = { id: string }

describe('delegations', () => {
  it('[S16] while a delegation runs, the substitute is asked next to the approver and either decision counts', async () => {
    const d = await as('colleague').action<Delegation>('saveDelegation', { to: people.member.id, startsOn: today, endsOn: addDays(today, 7) })
    try {
      const kind = await policy([{ mode: 'all', sources: [person('colleague'), person('manager')] }])
      const made = await ask({ kind })
      expect([...made.approvers].sort()).toEqual([people.colleague.id, people.manager.id, people.member.id].sort())
      expect((await trailOf(made.id)).filter((e) => e.what === 'substitute')).toMatchObject([{ people: [people.member.id], forPerson: people.colleague.id }])
      expect((await told('member', made.id)).length).toBe(1)
      const step = await as('member').action<{ approvers: string[] }>('decide', { approval: made.id, decision: 'approve' })
      expect(step.approvers).toEqual([people.manager.id])
      await expect(as('colleague').action('decide', { approval: made.id, decision: 'approve' })).rejects.toMatchObject({ status: 403 })
    } finally {
      await as('colleague').action('endDelegation', { delegation: d.id })
    }
  })

  it('[S17] a delegation that starts after the request was made adds the substitute on its first day', async () => {
    const kind = await policy([{ sources: [person('manager')] }])
    const made = await ask({ kind })
    expect(made.approvers).toEqual([people.manager.id])
    const d = await as('manager').action<Delegation>('saveDelegation', { to: people.colleague.id, startsOn: today, endsOn: addDays(today, 3), apps: [CALLER.id] })
    try {
      await admin.triggers.fire('daily')
      await settle()
      const req = await admin.collection('requests').get(made.id)
      expect([...(req?.approvers ?? [])].sort()).toEqual([people.manager.id, people.colleague.id].sort())
      const done = await as('colleague').action<{ state: string }>('decide', { approval: made.id, decision: 'approve' })
      expect(done.state).toBe('approved')
    } finally {
      await as('manager').action('endDelegation', { delegation: d.id })
    }
  })

  it('[S18] people set delegations for themselves; approval admins also for others; a delegation ends or is removed', async () => {
    await expect(as('employee').action('saveDelegation', { from: people.manager.id, to: people.colleague.id, endsOn: addDays(today, 2) })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('saveDelegation', { to: people.employee.id, endsOn: addDays(today, 2) })).rejects.toMatchObject({ status: 400 })
    await expect(as('employee').action('saveDelegation', { to: people.colleague.id, startsOn: today, endsOn: addDays(today, -1) })).rejects.toMatchObject({ status: 400 })
    const later = await admin.action<Delegation>('saveDelegation', { from: people.manager.id, to: people.colleague.id, startsOn: addDays(today, 10), endsOn: addDays(today, 20) })
    await expect(as('employee').action('endDelegation', { delegation: later.id })).rejects.toMatchObject({ status: 403 })
    expect(await as('manager').action('endDelegation', { delegation: later.id })).toEqual({ removed: later.id })
  })
})
