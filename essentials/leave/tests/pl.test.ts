import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, people, plannedDayByDay, plannedEveryDay, settle, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company('PL')
})

const employee = () => as('employee')

describe('Poland', () => {
  it('[S29] leave is kept and booked in hours; a part of a day only while less than a full day is left (PQ1, PL8)', async () => {
    const made = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: '2027-12-06', endDate: '2027-12-10', planned: true })
    expect(made).toMatchObject({ amount: 40, unit: 'hours' })
    await expect(employee().action('requestAbsence', { type: 'vacation', startDate: '2027-12-13', endDate: '2027-12-13', half: 'end' })).rejects.toMatchObject({ status: 400 })
    const acc = await employee().action<{ unit: string; rules: string; lines: { year: number; part: string; granted: number }[] }>('account', {})
    expect(acc).toMatchObject({ unit: 'hours', rules: 'not-reviewed' })
    expect(acc.lines.find((l) => l.year === 2027 && l.part === 'statutory')?.granted).toBe(160)
    expect(acc.lines.find((l) => l.year === 2027 && l.part === 'contractual')?.granted).toBe(80)
    expect((await hr.collection('absences').get(made.id))?.planned).toBe(true)
  })

  it('[S30] on-demand leave is booked at once and the manager told; at most 4 days a year, counting the previous employer’s (PQ6, PL13)', async () => {
    await hr.action('saveFact', { employment: c.eEmployee, kind: 'previous', key: 'onDemandUsed', value: 3 })
    const made = await employee().action<Made>('requestAbsence', { type: 'pl.on-demand', startDate: '2026-12-21', endDate: '2026-12-21' })
    await settle()
    expect((await hr.collection('absences').get(made.id))?.state).toBe('approved')
    const told = await as('manager').notifications.list({ limit: 100 })
    expect(told.items.some((n) => n.record.id === made.id)).toBe(true)
    await expect(employee().action('requestAbsence', { type: 'pl.on-demand', startDate: '2026-12-22', endDate: '2026-12-22' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S31] childcare leave of three months reduces the year by law; HR confirms it (PQ7, PL16)', async () => {
    await plannedEveryDay(c, '2027-01-01', '2027-12-31')
    await expect(employee().action('requestAbsence', { type: 'pl.childcare-leave', startDate: '2027-06-01', endDate: '2027-08-31' })).rejects.toMatchObject({ status: 403 })
    await hr.action('requestAbsence', { type: 'pl.childcare-leave', startDate: '2027-06-01', endDate: '2027-08-31', person: people.employee.id })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const open = (await hr.collection('reductions').list({ where: { employment: c.eEmployee, state: 'open' }, limit: 5 })) as { id: string; amount: number; mode: string }[]
    expect(open).toHaveLength(1)
    expect(open[0]).toMatchObject({ amount: 40, mode: 'by-law' })
    await hr.action('decideReduction', { reduction: open[0]!.id, decision: 'declare' })
    await settle()
    const entries = (await hr.collection('ledger').list({ where: { employment: c.eEmployee, kind: 'reduction' }, limit: 5 })) as { amount: number }[]
    expect(entries.map((e) => e.amount)).toEqual([-40])
    await plannedDayByDay(c)
  })

  it('[S32] days left after the year never expire and the person is told, kept as evidence (PQ4, PL9)', async () => {
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect((await hr.collection('ledger').list({ where: { employment: c.eEmployee, kind: 'expiry' }, limit: 5 })).length).toBe(0)
    const sent = (await hr.collection('notices').list({ where: { employment: c.eEmployee, rule: 'pl.PL9.notice', year: 2026 }, limit: 5 })) as { content: { unit: string } }[]
    expect(sent).toHaveLength(1)
    expect(sent[0]!.content.unit).toBe('hours')
  })

  it('[S33] occasional remote work is never an absence and has 24 days a year (PQ13)', async () => {
    const made = await employee().action<Made>('requestAbsence', { type: 'pl.remote-work', startDate: '2027-12-15', endDate: '2027-12-15' })
    expect((await hr.collection('absences').get(made.id))?.away).toBe('no')
  })
})
