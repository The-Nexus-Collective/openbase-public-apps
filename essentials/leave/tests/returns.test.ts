import { beforeAll, describe, expect, it } from 'vitest'
import { returnDays } from '../shared/returns'
import { as, company, hr, people, plannedEveryDay, settle, type Company } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company('DE')
  await plannedEveryDay(c, '2026-01-01', '2026-12-31')
})

describe('returns from maternity, paternity, parental or carers’ leave (leave-return@1, CE27)', () => {
  it('[S125][S126] Leave keeps the day people came back from such leave, never which leave; leave that follows on the next day is one return; only HR for leave reads them', async () => {
    expect(returnDays([{ startDate: '2026-03-02', endDate: '2026-05-29' }, { startDate: '2026-05-30', endDate: '2026-06-12' }], null, '2026-12-11')).toEqual(['2026-06-13'])
    expect(returnDays([{ startDate: '2026-03-02', endDate: '2026-05-29' }], '2026-05-29', '2026-12-11')).toEqual([])
    expect(returnDays([{ startDate: '2026-11-02', endDate: '2027-01-29' }], null, '2026-12-11')).toEqual([])
    await hr.action('requestAbsence', { type: 'de.parental', startDate: '2026-03-02', endDate: '2026-05-29', person: people.employee.id })
    await hr.action('requestAbsence', { type: 'de.care-leave', startDate: '2026-05-30', endDate: '2026-06-12', person: people.employee.id })
    await hr.action('requestAbsence', { type: 'vacation', startDate: '2026-09-07', endDate: '2026-09-11', person: people.employee.id })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const returns = (await hr.collection('leaveReturns').list({ where: { legalEntity: c.entity }, limit: 10 })).map((r) => [r.employment, r.returnedOn])
    expect(returns).toEqual([[c.eEmployee, '2026-06-13']])
    expect(await as('employee').collection('leaveReturns').list({ limit: 10 }).catch(() => [])).toEqual([])
  })
})
