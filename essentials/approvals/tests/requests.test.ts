import { beforeAll, describe, expect, it } from 'vitest'
import { admin, allowCaller, as, ask, CALLER, caller, people, person, policy, trailOf, unique, type Asked } from './helpers'

beforeAll(allowCaller)

describe('asking', () => {
  it('[S1] a person cannot ask through approval@1; only an app calling as itself does', async () => {
    await expect(as('employee').action('request', { subject: people.employee.id, kind: 'absence', title: 'Holiday' })).rejects.toMatchObject({ status: 403 })
    await expect(admin.action('request', { subject: people.employee.id, kind: 'absence', title: 'Holiday' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S2] an app asks; the request names the calling app, the requester owns it, and the people asked are told', async () => {
    const kind = await policy([{ mode: 'any', sources: [person('manager')] }])
    const title = unique('Holiday 3 days')
    const made = await caller.action<Asked>('request', {
      subject: people.employee.id,
      requestedBy: people.employee.id,
      kind,
      title,
      target: unique('absence'),
      summary: [{ label: 'Days', value: '3' }],
      attributes: { days: 3 },
    })
    expect(made).toMatchObject({ state: 'pending', approvers: [people.manager.id] })
    // When it was asked, on the workspace's clock (OPEN-259); the record's createdAt is real time.
    const askedAt = (await admin.collection('requests').get(made.id))?.askedAt
    expect(typeof askedAt === 'string' && Math.abs(Date.parse(askedAt) - Date.now()) < 120_000).toBe(true)
    const req = await admin.collection('requests').get(made.id)
    expect(req).toMatchObject({ callerApp: [CALLER.id], requestedBy: people.employee.id, step: 1, steps: 1, kind })
    const manager = as('manager')
    const inbox = await manager.notifications.list({ limit: 100 })
    const mine = inbox.items.filter((n) => n.record.id === made.id)
    expect(mine.map((n) => n.title)).toEqual([`Test Employee bittet dich um Freigabe: ${title}`])
    expect((await trailOf(made.id)).map((e) => e.what)).toEqual(['requested', 'asked'])
  })

  it('[S3] asking again for the same record while it is pending answers the open request', async () => {
    const kind = await policy([{ sources: [person('manager')] }])
    const target = unique('absence')
    const first = await ask({ kind, target })
    const again = await ask({ kind, target, title: 'Different words' })
    expect(again.id).toBe(first.id)
    await expect(caller.action('request', { subject: people.employee.id, kind: 'Not A Kind', title: 'x' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S4] the policy for the app and kind decides the steps, and the policy for every kind covers kinds without their own', async () => {
    const kind = unique('expense')
    await admin.action('savePolicy', { callerApp: CALLER.id, kind, name: unique('Expenses'), steps: [{ sources: [person('manager')] }, { sources: [person('colleague')] }] })
    const every = await admin.action<{ id: string }>('savePolicy', { callerApp: CALLER.id, kind: '*', name: unique('Every kind'), steps: [{ sources: [person('member')] }] })
    try {
      const own = await ask({ kind })
      expect(own.approvers).toEqual([people.manager.id])
      expect((await admin.collection('requests').get(own.id))?.steps).toBe(2)
      const other = await ask({ kind: unique('other') })
      expect(other.approvers).toEqual([people.member.id])
      expect((await admin.collection('requests').get(other.id))?.policy).toBe(every.id)
    } finally {
      await admin.action('deletePolicy', { policy: every.id })
    }
  })

  it('[S5] without a policy, the steps the calling app passes apply', async () => {
    const made = await ask({ kind: unique('onboarding'), fallback: [{ mode: 'all', sources: [person('manager'), person('colleague')] }] })
    expect([...made.approvers].sort()).toEqual([people.manager.id, people.colleague.id].sort())
    await expect(ask({ kind: unique('onboarding'), fallback: [{ sources: [{ type: 'role', role: people.manager.id }] }] })).rejects.toMatchObject({ status: 400 })
  })

  it('[S6] without a holder of the HR contracts, a manager step names nobody and goes at once to the approval admins', async () => {
    const made = await ask({ kind: unique('schedule') })
    expect(made.approvers).toContain(people.admin.id)
    expect(made.approvers).not.toContain(people.employee.id)
    const req = await admin.collection('requests').get(made.id)
    expect((req?.plan as { escalated: boolean }[])[0]?.escalated).toBe(true)
    expect((await trailOf(made.id)).map((e) => e.what)).toEqual(['requested', 'escalated'])
  })

  it('[S38] a fallback step that names nobody escalates to the people the calling app names, not to the approval admins', async () => {
    const made = await ask({ kind: unique('time-week'), fallback: [{ mode: 'any', sources: [{ type: 'manager' }], escalation: [person('colleague')] }] })
    expect(made.approvers).toEqual([people.colleague.id])
    expect((await trailOf(made.id)).filter((e) => e.what === 'escalated')).toMatchObject([{ people: [people.colleague.id] }])
    await expect(ask({ kind: unique('time-week'), fallback: [{ sources: [{ type: 'manager' }], escalation: [{ type: 'role', role: people.manager.id }] }] })).rejects.toMatchObject({ status: 400 })
  })

  it('[S38] a step that names no escalation escalates to the people the calling app scoped for it, e.g. HR of the subject’s legal entity; a policy’s own escalation wins (OPEN-258)', async () => {
    const made = await ask({ kind: unique('vacation'), escalation: [people.colleague.id, people.employee.id] })
    const req = await admin.collection('requests').get(made.id)
    // Without a holder of the HR contracts the manager step names nobody and escalates at once: to the people passed,
    // not to the approval admins; the subject never decides, so it is left out.
    expect(made.approvers).toEqual([people.colleague.id])
    expect((req?.plan as { escalation: string[] }[])[0]?.escalation).toEqual([people.colleague.id])
    const kind = await policy([{ sources: [person('manager')], escalation: [person('member')] }])
    const own = await ask({ kind, escalation: [people.colleague.id] })
    expect(((await admin.collection('requests').get(own.id))?.plan as { escalation: string[] }[])[0]?.escalation).toEqual([people.member.id])
  })

  it('[S7] the requester and the person it is about are never asked, and cannot decide', async () => {
    const kind = await policy([{ sources: [person('employee'), person('colleague'), person('manager')] }])
    const made = await caller.action<Asked>('request', { subject: people.colleague.id, requestedBy: people.employee.id, kind, title: unique('Address change') })
    expect(made.approvers).toEqual([people.manager.id])
    await expect(as('employee').action('decide', { approval: made.id, decision: 'approve' })).rejects.toMatchObject({ status: 403 })
    await expect(as('colleague').action('decide', { approval: made.id, decision: 'approve' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S8] a step whose condition does not hold is left out; with no step left the manager decides, unless the policy says no approval is needed', async () => {
    const kind = await policy([
      { sources: [person('manager')] },
      { sources: [person('colleague')], when: { attribute: 'days', op: 'above', value: 5 } },
    ])
    const short = await ask({ kind, attributes: { days: 2 } })
    expect((await admin.collection('requests').get(short.id))?.steps).toBe(1)
    const long = await ask({ kind, attributes: { days: 10 } })
    expect((await admin.collection('requests').get(long.id))?.steps).toBe(2)
    const strict = await policy([{ sources: [person('colleague')], when: { attribute: 'amount', op: 'atLeast', value: 500 } }])
    const asked = await ask({ kind: strict, attributes: { amount: 20 } })
    expect(asked.state).toBe('pending')
    expect(asked.approvers).toContain(people.admin.id)
    expect((await trailOf(asked.id)).map((e) => e.what)).toEqual(['requested', 'escalated'])
    const free = await policy([{ sources: [person('colleague')], when: { attribute: 'amount', op: 'atLeast', value: 500 } }], { noneNeeded: true })
    const small = await ask({ kind: free, attributes: { amount: 20 } })
    expect(small.state).toBe('approved')
    expect((await trailOf(small.id)).map((e) => e.what)).toEqual(['requested', 'completed'])
  })

  it('[S27] observers the calling app passes read the request without deciding; someone outside the workspace is left out', async () => {
    const kind = await policy([{ sources: [person('manager')] }])
    const made = await ask({ kind, observers: [people.colleague.id, people.guest.id], summary: [{ label: 'Salary', value: '5000', confidential: true }] })
    const req = await admin.collection('requests').get(made.id)
    expect(req?.observers).toEqual([people.colleague.id])
    const seen = await as('colleague').collection('requests').get(made.id)
    expect(seen?.title).toBeTruthy()
    expect(seen?.confidential ?? null).toBeNull()
    await expect(as('colleague').action('decide', { approval: made.id, decision: 'approve' })).rejects.toMatchObject({ status: 403 })
  })
})
