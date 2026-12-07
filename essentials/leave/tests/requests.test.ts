import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, company, hr, people, settle, type Made } from './helpers'

beforeAll(async () => {
  await company()
})

type Row = { state: string; endDate: string; openEnd: boolean | null; cancelAsked: boolean | null; amount: number; days: unknown[] }
const get = async (id: string) => (await hr.collection('absences').get(id)) as unknown as Row

// A fake Approvals app stays for the whole run unless removed: later files test leave without one.
afterAll(async () => {
  await hr.fakeHolders.remove('approval@1')
})

describe('requests (section 4)', () => {
  it('[S56] sickness is asked for with an open end that runs a week ahead until the last day is set; leave always needs one', async () => {
    const ill = await as('employee').action<Made>('requestAbsence', { type: 'sick', startDate: '2039-03-07', openEnd: true })
    await settle()
    expect(await get(ill.id)).toMatchObject({ state: 'approved', endDate: '2039-03-13', openEnd: true })
    await expect(as('employee').action('requestAbsence', { type: 'vacation', startDate: '2039-03-21', openEnd: true })).rejects.toMatchObject({ status: 400 })
    await expect(as('employee').action('requestAbsence', { type: 'vacation', startDate: '2039-03-21' })).rejects.toMatchObject({ status: 400 })
    await expect(as('colleague').action('endAbsence', { absence: ill.id, endDate: '2039-03-09' })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('endAbsence', { absence: ill.id, endDate: '2039-03-06' })).rejects.toMatchObject({ status: 400 })
    await as('employee').action('endAbsence', { absence: ill.id, endDate: '2039-03-09' })
    const ended = await get(ill.id)
    expect(ended.endDate).toBe('2039-03-09')
    expect(ended.openEnd ?? null).toBeNull()
    expect(ended.days).toHaveLength(3)
    await expect(as('employee').action('endAbsence', { absence: ill.id, endDate: '2039-03-10' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S57] the person asks to cancel an approved absence and the manager decides in Leave; the request in Approvals is withdrawn', async () => {
    const WAITING = '00000000-0000-4000-8000-00000000a002'
    const approvals = await fakeHolder('approval@1', {
      records: [{ id: WAITING, subject: people.employee.id, kind: 'vacation-cancellation', title: 'x' }],
      answers: { request: { result: { id: WAITING, state: 'pending' } }, withdraw: { result: { id: WAITING, state: 'withdrawn' } } },
    })
    const made = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2039-04-04', endDate: '2039-04-05', person: people.employee.id })
    await settle()
    await expect(as('colleague').action('askCancellation', { absence: made.id })).rejects.toMatchObject({ status: 403 })
    await as('employee').action('askCancellation', { absence: made.id, note: 'Trip called off' })
    await settle()
    expect((await get(made.id)).cancelAsked).toBe(true)
    await expect(as('employee').action('decideCancellation', { absence: made.id, decision: 'approve' })).rejects.toMatchObject({ status: 403 })
    await as('manager').action('decideCancellation', { absence: made.id, decision: 'reject' })
    expect((await approvals.calls()).filter((x) => x.action === 'withdraw').length).toBe(1)
    expect((await get(made.id)).state).toBe('approved')
    expect((await get(made.id)).cancelAsked ?? null).toBeNull()
    await as('employee').action('askCancellation', { absence: made.id })
    await as('manager').action('decideCancellation', { absence: made.id, decision: 'approve' })
    await settle()
    expect((await get(made.id)).state).toBe('cancelled')
    await expect(as('manager').action('decideCancellation', { absence: made.id, decision: 'approve' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S58] a pending request is edited and asked again in Approvals; a cancellation is its own kind there', async () => {
    const PENDING = '00000000-0000-4000-8000-00000000a001'
    const approvals = await fakeHolder('approval@1', {
      records: [{ id: PENDING, subject: people.employee.id, kind: 'vacation', title: 'x' }],
      answers: { request: { result: { id: PENDING, state: 'pending' } }, withdraw: { result: { id: PENDING, state: 'withdrawn' } } },
    })
    const made = await as('employee').action<Made>('requestAbsence', { type: 'vacation', startDate: '2039-05-02', endDate: '2039-05-03' })
    await settle()
    await expect(as('colleague').action('editAbsence', { absence: made.id, type: 'vacation', startDate: '2039-05-02', endDate: '2039-05-05' })).rejects.toMatchObject({ status: 403 })
    const edited = await as('employee').action<Made>('editAbsence', { absence: made.id, type: 'vacation', startDate: '2039-05-02', endDate: '2039-05-05', comment: 'Two more days' })
    expect(edited.amount).toBe(4)
    await settle()
    const calls = (await approvals.calls()) as { action: string; input: Record<string, unknown> }[]
    expect(calls.some((x) => x.action === 'withdraw')).toBe(true)
    expect(calls.filter((x) => x.action === 'request' && x.input.target === made.id).map((x) => (x.input.summary as { label: string; value: string }[]).find((l) => l.label === 'Days')?.value)).toEqual(['2', '4'])
    expect(await get(made.id)).toMatchObject({ state: 'requested', endDate: '2039-05-05' })

    const approved = await fakeHolder('approval@1', {
      records: [{ id: PENDING, subject: people.employee.id, kind: 'vacation', title: 'x' }, { subject: people.employee.id, kind: 'vacation', title: 'x', target: made.id, decidedBy: people.manager.id }],
      answers: { request: { result: { id: PENDING, state: 'pending' } } },
    })
    await approved.raise('approved', approved.refs[1]!)
    await settle()
    expect((await get(made.id)).state).toBe('approved')
    await expect(as('employee').action('editAbsence', { absence: made.id, type: 'vacation', startDate: '2039-05-02', endDate: '2039-05-03' })).rejects.toMatchObject({ status: 409 })
    await as('employee').action('askCancellation', { absence: made.id })
    await settle()
    expect((await approved.calls()).some((x) => x.action === 'request' && x.input.kind === 'vacation-cancellation')).toBe(true)
    await approved.raise('approved', approved.refs[1]!)
    await settle()
    expect((await get(made.id)).state).toBe('cancelled')
    await hr.fakeHolders.remove('approval@1')
  })
})
