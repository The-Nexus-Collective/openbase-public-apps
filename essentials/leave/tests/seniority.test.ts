import { beforeAll, describe, expect, it } from 'vitest'
import { pauseSeniority, seniorityOf } from '../shared/seniority'
import { company, hr, people, settle, YEAR, type Company } from './helpers'

describe('leave seniority (PQ3)', () => {
  it('reads HR Core’s day first, HR’s interim figure without one, the start when nothing was credited', () => {
    expect(seniorityOf({ from: '2015-04-01', masked: false, start: '2026-01-01', interim: { years: 3, on: '2026-01-01' } })).toEqual({ years: 0, on: '2015-04-01' })
    expect(seniorityOf({ from: null, masked: false, start: '2026-01-01', interim: { years: 3, on: '2026-01-01' } })).toEqual({ years: 3, on: '2026-01-01' })
    expect(seniorityOf({ from: null, masked: false, start: '2026-01-01', interim: null })).toEqual({ years: 0, on: '2026-01-01' })
    expect(seniorityOf({ from: null, masked: true, start: '2026-01-01', interim: null })).toBeNull()
  })

  it('unpaid leave before the 10 years are reached moves them later (art. 174 § 2 KP); later unpaid leave does not', () => {
    const s = { years: 0, on: '2017-03-01' }
    expect(pauseSeniority(s, [{ from: '2026-03-02', to: '2026-03-31' }], 10)).toEqual({ years: 0, on: '2017-03-31' })
    expect(pauseSeniority(s, [{ from: '2027-06-01', to: '2027-06-30' }], 10)).toEqual(s)
    expect(pauseSeniority(null, [{ from: '2026-03-02', to: '2026-03-31' }], 10)).toBeNull()
  })
})

let c: Company
beforeAll(async () => {
  c = await company('PL', { leaveSeniorityFrom: `${YEAR - 9}-03-01` })
})

describe('Poland with HR Core’s seniority', () => {
  it('[S39] reaching 10 years by HR Core’s day brings supplementary leave on that day, moved later by recorded unpaid leave (PL2, PL4)', async () => {
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const supplementary = async () =>
      ((await hr.collection('ledger').list({ where: { employment: c.eEmployee, year: YEAR + 1, label: 'supplementary' }, limit: 10 })) as { amount: number; on: string }[]).reduce(
        (s, e) => ({ amount: s.amount + e.amount, on: e.amount > 0 ? e.on : s.on }),
        { amount: 0, on: '' },
      )
    expect(await supplementary()).toEqual({ amount: 48, on: `${YEAR + 1}-03-01` })
    await hr.action('requestAbsence', { type: 'unpaid', startDate: `${YEAR}-03-02`, endDate: `${YEAR}-03-31`, person: people.employee.id })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const rows = (await hr.collection('ledger').list({ where: { employment: c.eEmployee, year: YEAR + 1, label: 'supplementary' }, limit: 10 })) as { amount: number; on: string }[]
    expect(rows.reduce((s, e) => s + e.amount, 0)).toBe(48)
    expect(rows.find((e) => e.amount > 0 && e.on === `${YEAR + 1}-03-31`)).toBeTruthy()
  })
})
