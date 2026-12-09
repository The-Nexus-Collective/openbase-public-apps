import { beforeAll, describe, expect, it } from 'vitest'
import { admin, allowCaller, as, ask, caller, people, person, policy, settle, told, trailOf, unique, type Decided } from './helpers'

beforeAll(allowCaller)

const decide = (persona: Parameters<typeof as>[0], approval: string, decision: 'approve' | 'reject', note?: string) =>
  as(persona).action<Decided>('decide', { approval, decision, ...(note ? { note } : {}) }).finally(settle)

describe('deciding', () => {
  it('[S9] steps follow in order: all of the first step must approve, then any one of the second', async () => {
    const kind = await policy([
      { mode: 'all', sources: [person('manager'), person('colleague')] },
      { mode: 'any', sources: [person('member'), person('admin')] },
    ])
    const made = await ask({ kind })
    expect([...made.approvers].sort()).toEqual([people.manager.id, people.colleague.id].sort())
    const one = await decide('manager', made.id, 'approve')
    expect(one).toMatchObject({ state: 'pending', step: 1, approvers: [people.colleague.id] })
    await expect(decide('manager', made.id, 'approve')).rejects.toMatchObject({ status: 403 })
    const two = await decide('colleague', made.id, 'approve')
    expect(two.step).toBe(2)
    expect([...two.approvers].sort()).toEqual([people.member.id, people.admin.id].sort())
    const done = await decide('member', made.id, 'approve', 'Fine by me')
    expect(done.state).toBe('approved')
    const req = await admin.collection('requests').get(made.id)
    expect(req).toMatchObject({ state: 'approved', decidedBy: people.member.id, note: 'Fine by me', step: 0 })
    expect((await told('employee', made.id)).length).toBe(1)
  })

  it('[S10] one rejection rejects the request, with the reason, and the requester is told', async () => {
    const kind = await policy([{ mode: 'all', sources: [person('manager'), person('colleague')] }])
    const made = await ask({ kind })
    const no = await decide('colleague', made.id, 'reject', 'Team is short that week')
    expect(no.state).toBe('rejected')
    const req = await admin.collection('requests').get(made.id)
    expect(req).toMatchObject({ state: 'rejected', decidedBy: people.colleague.id, note: 'Team is short that week' })
    await expect(decide('manager', made.id, 'approve')).rejects.toMatchObject({ status: 409 })
    expect((await told('employee', made.id)).some((title) => title.startsWith('Odrzucono'))).toBe(true)
  })

  it('[S11] someone not asked in the current step cannot decide it', async () => {
    const kind = await policy([{ sources: [person('manager')] }, { sources: [person('colleague')] }])
    const made = await ask({ kind })
    await expect(decide('colleague', made.id, 'approve')).rejects.toMatchObject({ status: 404 })
    await expect(decide('member', made.id, 'reject')).rejects.toMatchObject({ status: 404 })
    await expect(caller.action('decide', { approval: made.id, decision: 'approve' })).rejects.toMatchObject({ status: 403 })
    await decide('manager', made.id, 'approve')
    await expect(decide('manager', made.id, 'approve')).rejects.toMatchObject({ status: 403 })
  })

  it('[S12] the calling app or the requester withdraws a pending request, and those asked are told', async () => {
    const kind = await policy([{ sources: [person('manager')] }])
    const byApp = await ask({ kind })
    const gone = await caller.action<{ state: string }>('withdraw', { approval: byApp.id })
    await settle()
    expect(gone.state).toBe('withdrawn')
    expect((await told('manager', byApp.id)).some((title) => title.startsWith('Zurückgezogen'))).toBe(true)
    const byPerson = await ask({ kind })
    const mine = await as('employee').action<{ state: string }>('withdraw', { approval: byPerson.id, note: 'Plans changed' })
    expect(mine.state).toBe('withdrawn')
    expect(await admin.collection('requests').get(byPerson.id)).toMatchObject({ state: 'withdrawn', note: 'Plans changed', decidedBy: people.employee.id })
  })

  it('[S13] nobody else withdraws a request', async () => {
    const kind = await policy([{ sources: [person('manager')] }])
    const made = await ask({ kind })
    await expect(as('manager').action('withdraw', { approval: made.id })).rejects.toMatchObject({ status: 403 })
    await expect(as('colleague').action('withdraw', { approval: made.id })).rejects.toMatchObject({ status: 404 })
  })

  it('[S14] requester, subject, those asked, observers and admins read a request; confidential lines only the first three; nobody else sees it', async () => {
    const role = await admin.action<{ id: string }>('saveRole', { name: unique('HR'), people: [people.member.id] })
    const kind = await policy([{ sources: [person('manager')] }], { observers: [{ type: 'role', role: role.id }] })
    const made = await ask({ kind, summary: [{ label: 'Street', value: 'Main St 1' }, { label: 'Salary', value: '5000', confidential: true }] })
    const asManager = await as('manager').collection('requests').get(made.id)
    expect(asManager?.confidential).toEqual([{ label: 'Salary', value: '5000' }])
    expect((await as('employee').collection('requests').get(made.id))?.confidential).toEqual([{ label: 'Salary', value: '5000' }])
    const observed = await as('member').collection('requests').get(made.id)
    expect(observed?.summary).toEqual([{ label: 'Street', value: 'Main St 1' }])
    expect(observed?.confidential ?? null).toBeNull()
    expect((await admin.collection('requests').get(made.id))?.confidential ?? null).toBeNull()
    expect(await as('colleague').collection('requests').get(made.id)).toBeNull()
    expect((await as('member').collection('requests').list({ where: { observers: people.member.id }, limit: 100 })).map((r) => r.id)).toContain(made.id)
  })

  it('[S31] observers and admins get the request without its confidential lines; a colleague does not get it at all', async () => {
    const role = await admin.action<{ id: string }>('saveRole', { name: unique('HR'), people: [people.member.id] })
    const kind = await policy([{ sources: [person('manager')] }], { observers: [{ type: 'role', role: role.id }] })
    const made = await ask({ kind, summary: [{ label: 'Salary', value: '5000', confidential: true }] })
    expect((await as('member').collection('requests').get(made.id))?.confidential ?? null).toBeNull()
    expect((await admin.collection('requests').get(made.id))?.confidential ?? null).toBeNull()
    expect(await as('colleague').collection('requests').get(made.id)).toBeNull()
    expect((await as('colleague').collection('requests').list({ limit: 100 })).map((r) => r.id)).not.toContain(made.id)
  })

  it('[S15] the trail keeps every step in order: asked, approved, the next step, the result', async () => {
    const kind = await policy([{ sources: [person('manager')] }, { sources: [person('colleague')] }])
    const made = await ask({ kind })
    await decide('manager', made.id, 'approve')
    await decide('colleague', made.id, 'approve')
    const trail = await trailOf(made.id)
    expect(trail.map((e) => [e.what, e.step])).toEqual([
      ['requested', 0],
      ['asked', 1],
      ['approved', 1],
      ['asked', 2],
      ['approved', 2],
      ['completed', 2],
    ])
    expect(trail.find((e) => e.what === 'approved' && e.step === 2)?.by).toBe(people.colleague.id)
    await expect(admin.collection('trail').delete(trail[0]!.id)).rejects.toBeTruthy()
  })
  it('[S32] someone never asked reads no entry of a request\'s trail; an approval admin reads them all', async () => {
    const kind = await policy([{ sources: [person('manager')] }])
    const made = await ask({ kind })
    await decide('manager', made.id, 'approve')
    expect((await trailOf(made.id)).length).toBeGreaterThan(0)
    expect(await as('colleague').collection('trail').list({ where: { request: made.id }, limit: 100 })).toEqual([])
  })

  it('[S32] everyone who reads a request reads its trail: the approver before and after deciding, the subject and the observers (OPEN-257)', async () => {
    const kind = await policy([{ sources: [person('manager')] }], { observers: [person('member')] })
    const made = await ask({ kind })
    const read = (persona: Parameters<typeof as>[0]) => as(persona).collection('trail').list({ where: { request: made.id }, orderBy: { field: 'stamp', direction: 'asc' }, limit: 500 })
    expect((await read('manager')).map((e) => e.what)).toEqual(['requested', 'asked'])
    await decide('manager', made.id, 'approve')
    const all = (await trailOf(made.id)).map((e) => e.what)
    for (const persona of ['manager', 'employee', 'member'] as const) expect((await read(persona)).map((e) => e.what), persona).toEqual(all)
  })
})

describe('reassigning', () => {
  it('[S28] an approval admin gives the open step to someone else, who is told and decides; nobody else reassigns', async () => {
    const kind = await policy([{ mode: 'all', sources: [person('manager'), person('colleague')] }])
    const made = await ask({ kind })
    await decide('colleague', made.id, 'approve')
    await expect(as('manager').action('reassignStep', { approval: made.id, people: [people.member.id] })).rejects.toMatchObject({ status: 403 })
    await expect(admin.action('reassignStep', { approval: made.id, people: [people.employee.id] })).rejects.toMatchObject({ status: 400 })
    const moved = await admin.action<Decided>('reassignStep', { approval: made.id, people: [people.member.id, people.colleague.id], note: 'Manager on long leave' })
    await settle()
    expect(moved.approvers).toEqual([people.member.id])
    expect((await trailOf(made.id)).filter((e) => e.what === 'reassigned')).toMatchObject([{ people: [people.member.id, people.colleague.id] }])
    expect((await told('member', made.id)).length).toBe(1)
    await expect(decide('manager', made.id, 'approve')).rejects.toMatchObject({ status: 403 })
    expect((await decide('member', made.id, 'approve')).state).toBe('approved')
  })
})
