import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, company, hr, people, plannedEveryDay, settle, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company()
  await plannedEveryDay(c, '2031-01-01', '2031-12-31')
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

  it('[S62] HR sets time off beyond the hours with a warning; when Time refuses the draw, the absence is cancelled with Time’s words', async () => {
    await hr.action('saveType', { key: 'time-off-in-lieu', active: true })
    const said = 'The overtime account has 10 hours; 16 would take it below 0'
    await fakeHolder('overtime-account@1', {
      records: [{ person: people.employee.id, employment: c.eEmployee, hours: -8, kind: 'time-off', date: '2031-03-10' }],
      answers: { balance: { result: { hours: 10, floor: 0 } }, draw: { error: { status: 409, message: said } }, release: { result: { released: false } } },
    })
    const set = await hr.action<Made>('requestAbsence', { type: 'time-off-in-lieu', startDate: '2031-03-10', endDate: '2031-03-11', person: people.employee.id })
    expect(set.warning).toBe('over-limit')
    await settle()
    const a = (await hr.collection('absences').get(set.id)) as { state: string; note: string | null }
    expect(a.state).toBe('cancelled')
    expect(a.note).toContain('10 hours')
  })

  it('[S63] Leave asks Time what time off would cost and decides by that: what HR sets fits by its factor, a person’s request may cost more than its hours', async () => {
    await hr.action('saveType', { key: 'time-off-in-lieu', active: true })
    const account = await fakeHolder('overtime-account@1', { records: [{ person: people.employee.id, employment: c.eEmployee, hours: -8, kind: 'time-off', date: '2031-03-17' }] })
    const cheap = await fakeHolder('overtime-account@1', {
      records: [{ person: people.employee.id, employment: c.eEmployee, hours: -8, kind: 'time-off', date: '2031-03-17' }],
      answers: { balance: { result: { hours: 10, floor: 0, cost: 8 } }, draw: { result: { id: account.refs[0]!, balance: 2 } }, release: { result: { released: true } } },
    })
    const set = await hr.action<Made>('requestAbsence', { type: 'time-off-in-lieu', startDate: '2031-03-17', endDate: '2031-03-18', person: people.employee.id })
    expect(set.warning ?? null).toBeNull()
    const asked = ((await cheap.calls()) as { action: string; input: Record<string, unknown> }[]).find((x) => x.action === 'balance')
    expect(asked?.input).toMatchObject({ employment: c.eEmployee, on: '2031-03-17', hours: 16, by: 'employer' })
    await settle()
    expect((await hr.collection('absences').get(set.id))?.state).toBe('approved')
    await fakeHolder('overtime-account@1', {
      records: [{ person: people.employee.id, employment: c.eEmployee, hours: -8, kind: 'time-off', date: '2031-03-24' }],
      answers: { balance: { result: { hours: 10, floor: 0, cost: 12 } }, draw: { result: { id: account.refs[0]!, balance: 2 } }, release: { result: { released: true } } },
    })
    await expect(as('employee').action('requestAbsence', { type: 'time-off-in-lieu', startDate: '2031-03-24', endDate: '2031-03-24' })).rejects.toMatchObject({ status: 409 })
  })
})
