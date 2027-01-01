import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder, TEST_APPS } from '@openbase/app-sdk/testing'
import { as, caller, company, day, hr, people, plannedDayByDay, plannedEveryDay, settle, YEAR, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company()
  await as('employee').action('requestAbsence', { type: 'sick', startDate: day(30), endDate: day(30) })
  await settle()
})

const employee = () => as('employee')
const ledgerOf = async (absence: string) => (await hr.collection('ledger').list({ where: { absence }, limit: 50 })) as { amount: number; kind: string; year: number; part: string }[]

// A fake Approvals app stays for the whole run unless removed: later files test leave without one.
afterAll(async () => {
  await hr.fakeHolders.remove('approval@1')
})

describe('requests', () => {
  it('[S4] a person asks for leave; it counts the working days, waits for a decision, and the manager is told when no Approvals app decides', async () => {
    const made = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: day(0), endDate: day(4), comment: 'Family' })
    expect(made).toMatchObject({ state: 'requested', amount: 5, unit: 'days' })
    await settle()
    const a = await hr.collection('absences').get(made.id)
    expect(a).toMatchObject({ state: 'requested', away: 'yes', type: 'vacation' })
    expect(a?.shownAs ?? null).toBeNull()
    const told = await as('manager').notifications.list({ limit: 100 })
    expect(told.items.some((n) => n.record.id === made.id)).toBe(true)
  })

  it('[S5] the manager approves in Leave; the days are booked on the account and the person is told; the person cannot approve their own', async () => {
    const made = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: day(7), endDate: day(8) })
    await settle()
    await expect(employee().action('decideAbsence', { absence: made.id, decision: 'approve' })).rejects.toMatchObject({ status: 403 })
    await as('manager').action('decideAbsence', { absence: made.id, decision: 'approve', note: 'Enjoy' })
    await settle()
    expect((await hr.collection('absences').get(made.id))?.state).toBe('approved')
    const booked = await ledgerOf(made.id)
    expect(booked.reduce((s, e) => s + e.amount, 0)).toBe(-2)
    expect(booked.every((e) => e.kind === 'booking')).toBe(true)
    const told = await employee().notifications.list({ limit: 100 })
    expect(told.items.some((n) => n.record.id === made.id)).toBe(true)
    const other = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: day(9), endDate: day(9) })
    await settle()
    await as('manager').action('decideAbsence', { absence: other.id, decision: 'reject', note: 'Team is short' })
    expect(await hr.collection('absences').get(other.id)).toMatchObject({ state: 'rejected', note: 'Team is short' })
  })

  it('[S6] overlapping days, an unknown type and days off are refused', async () => {
    const made = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: day(14), endDate: day(14) })
    await expect(employee().action('requestAbsence', { type: 'vacation', startDate: day(14), endDate: day(15) })).rejects.toMatchObject({ status: 409 })
    await expect(employee().action('requestAbsence', { type: 'no-such', startDate: day(21), endDate: day(21) })).rejects.toMatchObject({ status: 400 })
    await expect(employee().action('requestAbsence', { type: 'vacation', startDate: day(22), endDate: day(21) })).rejects.toMatchObject({ status: 400 })
    await employee().action('withdrawAbsence', { absence: made.id, note: 'Changed my mind' })
    expect((await hr.collection('absences').get(made.id))?.state).toBe('withdrawn')
    const again = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: day(15), endDate: day(15) })
    await employee().collection('absences').transition(again.id, 'withdraw')
    expect((await hr.collection('absences').get(again.id))?.state).toBe('withdrawn')
  })

  it('[S7] more leave than the account holds is refused for the person; HR books it with a warning (L20)', async () => {
    // The account holds 30 days for each of three years by then; the request takes 120.
    await plannedEveryDay(c, `${YEAR + 2}-01-01`, `${YEAR + 2}-12-31`)
    await expect(employee().action('requestAbsence', { type: 'vacation', startDate: `${YEAR + 2}-01-01`, endDate: `${YEAR + 2}-04-30` })).rejects.toMatchObject({ status: 409 })
    const booked = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: `${YEAR + 2}-01-01`, endDate: `${YEAR + 2}-04-30`, person: people.employee.id })
    expect(booked.warning).toBe('below-zero')
    await settle()
    expect((await hr.collection('absences').get(booked.id))?.state).toBe('approved')
    await hr.action('cancelAbsence', { absence: booked.id, note: 'Booked by mistake' })
    await settle()
    expect((await ledgerOf(booked.id)).reduce((s, e) => s + e.amount, 0)).toBe(0)
    await plannedDayByDay(c)
  })

  it('[S8] a sick day is recorded without a reason and approved at once; colleagues see only that the person is away', async () => {
    const made = await employee().action<Made>('requestAbsence', { type: 'sick', startDate: day(28), endDate: day(28) })
    await settle()
    expect((await hr.collection('absences').get(made.id))?.state).toBe('approved')
    const seen = await as('colleague').collection('absences').get(made.id)
    expect(seen).toMatchObject({ away: 'yes' })
    expect(seen?.shownAs ?? null).toBeNull()
    expect(seen?.type ?? null).toBeNull()
    expect(seen?.masked).toEqual(expect.arrayContaining(['type', 'comment']))
    const manager = await as('manager').collection('absences').get(made.id)
    expect(manager?.type).toBe('sick')
  })

  it('[S9] someone else books for a person only as HR or their manager', async () => {
    await expect(as('colleague').action('requestAbsence', { type: 'vacation', startDate: day(35), endDate: day(35), person: people.employee.id })).rejects.toMatchObject({ status: 403 })
    const made = await as('manager').action<Made>('requestAbsence', { type: 'business-trip', startDate: day(35), endDate: day(35), person: people.employee.id })
    await settle()
    expect((await hr.collection('absences').get(made.id))).toMatchObject({ state: 'approved', away: 'no', bookedBy: people.manager.id, shownAs: 'business-trip' })
    await hr.collection('absences').transition(made.id, 'cancel', { data: { note: 'Trip called off' } })
    expect((await hr.collection('absences').get(made.id))?.state).toBe('cancelled')
  })
})

describe('who moves and reads an absence', () => {
  it('[S18] a colleague cannot approve, reject, withdraw or cancel someone else’s absence', async () => {
    const open = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: day(49), endDate: day(49) })
    await settle()
    const colleague = as('colleague').collection('absences')
    await expect(colleague.transition(open.id, 'approve')).rejects.toMatchObject({ status: 403 })
    await expect(colleague.transition(open.id, 'reject')).rejects.toMatchObject({ status: 403 })
    await expect(colleague.transition(open.id, 'withdraw')).rejects.toMatchObject({ status: 403 })
    await as('manager').action('decideAbsence', { absence: open.id, decision: 'approve' })
    await expect(colleague.transition(open.id, 'cancel')).rejects.toMatchObject({ status: 403 })
    await expect(as('colleague').action('cancelAbsence', { absence: open.id })).rejects.toMatchObject({ status: 403 })
  })

  it('[S19] a colleague reads neither the type, the amount nor the account; the manager not the kind of sickness', async () => {
    const child = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: day(50), endDate: day(50), comment: 'Private' })
    const seen = await as('colleague').collection('absences').get(child.id)
    expect(seen?.masked).toEqual(expect.arrayContaining(['type', 'amount', 'comment', 'days']))
    expect(await as('colleague').collection('ledger').list({ where: { employment: c.eEmployee }, limit: 5 })).toEqual([])
    const sick = (await hr.collection('absences').list({ where: { person: people.employee.id, type: 'sick' }, limit: 1 }))[0]!
    const managerView = await as('manager').collection('absences').get(sick.id)
    expect(managerView?.masked).toEqual(expect.arrayContaining(['healthType']))
  })
})

describe('Approvals (L13)', () => {
  it('[S10] a request goes to Approvals as the app; its decision approves the absence', async () => {
    const dummy = await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x' }] })
    await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x' }], answers: { request: { result: { id: dummy.refs[0], state: 'pending' } } } })
    const made = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: day(42), endDate: day(42) })
    await settle()
    const asked = await hr.collection('absences').get(made.id)
    expect(asked?.approval).toBeTruthy()
    const decided = await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x', target: made.id, decidedBy: people.manager.id }] })
    await decided.raise('approved', decided.refs[0]!)
    await settle()
    expect(await hr.collection('absences').get(made.id)).toMatchObject({ state: 'approved', decidedBy: people.manager.id })
    const other = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: day(43), endDate: day(43) })
    await settle()
    const rejected = await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x', target: other.id, note: 'Busy week' }] })
    await rejected.raise('rejected', rejected.refs[0]!)
    await settle()
    expect(await hr.collection('absences').get(other.id)).toMatchObject({ state: 'rejected', note: 'Busy week' })
    await hr.fakeHolders.remove('approval@1')
  })

  it('[S116] HR steps in and decides in Leave a request that waits in Approvals; Approvals’ request is withdrawn', async () => {
    const record = { id: '5a1e5116-0000-4000-8000-000000000116', subject: people.employee.id, kind: 'vacation', title: 'x' }
    const waiting = await fakeHolder('approval@1', { records: [record] })
    const holder = await fakeHolder('approval@1', { records: [record], answers: { request: { result: { id: waiting.refs[0], state: 'pending' } }, withdraw: { result: { id: waiting.refs[0], state: 'withdrawn' } } } })
    const made = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: day(44), endDate: day(44) })
    await settle()
    const asked = (await hr.collection('absences').get(made.id))?.approval
    expect(asked).toBe(holder.refs[0])
    await hr.action('decideAbsence', { absence: made.id, decision: 'approve' })
    await settle()
    expect((await hr.collection('absences').get(made.id))?.state).toBe('approved')
    expect((await holder.calls()).some((c) => c.action === 'withdraw' && c.input.approval === asked)).toBe(true)
    await hr.fakeHolders.remove('approval@1')
  })
})

describe('absence@1', () => {
  it('[S11] an allowed app asks who is absent and for how many hours, never why', async () => {
    await expect(caller.action('absentOn', { person: people.employee.id, date: day(30) })).rejects.toMatchObject({ status: 403 })
    type Listed = { apps: { id: string; allowed: boolean }[] }
    expect((await hr.action<Listed>('absenceApps', {})).apps.find((a) => a.id === TEST_APPS.caller.id)?.allowed).toBe(false)
    await hr.action('allowApp', { app: TEST_APPS.caller.id, allowed: true })
    expect((await hr.action<Listed>('absenceApps', {})).apps.find((a) => a.id === TEST_APPS.caller.id)?.allowed).toBe(true)
    expect(await caller.action('absentOn', { person: people.employee.id, date: day(30) })).toMatchObject({ absent: true, share: 1 })
    expect(await caller.action('absentOn', { person: people.employee.id, date: day(29) })).toMatchObject({ absent: false })
    const trip = await as('manager').action<Made>('requestAbsence', { type: 'training', startDate: day(36), endDate: day(36), person: people.employee.id, half: 'end' })
    await settle()
    expect((await hr.collection('absences').get(trip.id))?.state).toBe('approved')
    const res = await caller.action<{ days: { date: string; share: number; hours: number; away: boolean }[] }>('absentDays', { employment: c.eEmployee, from: day(30), to: day(36) })
    expect(res.days).toEqual([
      { date: day(30), share: 1, hours: 8, away: true },
      { date: day(36), share: 0.5, hours: 4, away: false },
    ])
  })
})

describe('account', () => {
  it('[S12] the person reads their account: granted, taken and left per year and part, what open requests hold; a colleague may not', async () => {
    await employee().action('requestAbsence', { type: 'vacation', startDate: day(70), endDate: day(74) })
    await settle()
    const acc = await employee().action<{ unit: string; rules: string; lines: { year: number; part: string; granted: number }[]; pending: number; types: { key: string }[] }>('account', {})
    expect(acc).toMatchObject({ unit: 'days', rules: 'no-rules' })
    expect(acc.lines.find((l) => l.year === YEAR && l.part === 'contractual')?.granted).toBe(30)
    expect(acc.pending).toBeGreaterThanOrEqual(5)
    expect(acc.types.map((t) => t.key)).toContain('vacation')
    await expect(as('colleague').action('account', { person: people.employee.id })).rejects.toMatchObject({ status: 403 })
    expect(await as('manager').action('account', { person: people.employee.id })).toMatchObject({ unit: 'days' })
  })
})
