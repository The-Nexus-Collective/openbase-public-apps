import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, company, hr, people, settle, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company()
})

describe('time off in lieu (L27)', () => {
  it('[S38] takes its hours from Time’s overtime account: refused beyond it, drawn when approved (by the employer when HR sets it), released when cancelled', async () => {
    const account = await fakeHolder('overtime-account@1', {
      records: [{ person: people.employee.id, employment: c.eEmployee, hours: -8, kind: 'time-off', date: '2031-03-03' }],
    })
    const holder = await fakeHolder('overtime-account@1', {
      records: [{ person: people.employee.id, employment: c.eEmployee, hours: -8, kind: 'time-off', date: '2031-03-03' }],
      answers: { balance: { result: { hours: 10, floor: 0 } }, draw: { result: { id: account.refs[0]!, balance: 2 } }, release: { result: { released: true } } },
    })
    await hr.action('saveType', { key: 'time-off-in-lieu', active: true })
    await expect(as('employee').action('requestAbsence', { type: 'time-off-in-lieu', startDate: '2031-03-03', endDate: '2031-03-04' })).rejects.toMatchObject({ status: 409 })
    const made = await as('employee').action<Made>('requestAbsence', { type: 'time-off-in-lieu', startDate: '2031-03-03', endDate: '2031-03-03' })
    await settle()
    await as('manager').action('decideAbsence', { absence: made.id, decision: 'approve' })
    await settle()
    await as('manager').action('cancelAbsence', { absence: made.id, note: 'Needed after all' })
    await settle()
    const calls = (await holder.calls()) as { action: string; input: Record<string, unknown> }[]
    expect(calls.find((x) => x.action === 'draw')?.input).toMatchObject({ employment: c.eEmployee, hours: 8, date: '2031-03-03', source: made.id, by: 'person' })
    expect(calls.some((x) => x.action === 'release' && x.input.source === made.id)).toBe(true)
    expect((await hr.collection('ledger').list({ where: { absence: made.id }, limit: 5 })).length).toBe(0)
    const set = await hr.action<Made>('requestAbsence', { type: 'time-off-in-lieu', startDate: '2031-03-05', endDate: '2031-03-05', person: people.employee.id })
    await settle()
    const after = (await holder.calls()) as { action: string; input: Record<string, unknown> }[]
    expect(after.find((x) => x.action === 'draw' && x.input.source === set.id)?.input).toMatchObject({ by: 'employer' })
  })
})
