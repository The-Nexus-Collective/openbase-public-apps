import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { returnDays } from '../shared/returns'
import { as, company, hr, LAST_YEAR, people, plannedEveryDay, settle, type Company } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company('DE')
  await plannedEveryDay(c, `${LAST_YEAR}-01-01`, `${LAST_YEAR}-12-31`)
  await hr.action('requestAbsence', { type: 'de.parental', startDate: `${LAST_YEAR}-02-16`, endDate: `${LAST_YEAR}-03-01`, person: people.employee.id })
  await hr.action('requestAbsence', { type: 'de.parental', startDate: `${LAST_YEAR}-07-20`, endDate: `${LAST_YEAR}-08-02`, person: people.manager.id })
  await settle()
})

describe('returns from maternity, paternity, parental or carers’ leave (leave-return@1, CE27)', () => {
  it('[S125][S126] Leave keeps the day people came back from such leave, never which leave; leave that follows on the next day is one return; only HR for leave reads them', async () => {
    expect(returnDays([{ startDate: '2026-03-02', endDate: '2026-05-29' }, { startDate: '2026-05-30', endDate: '2026-06-12' }], null, '2026-12-11')).toEqual(['2026-06-13'])
    expect(returnDays([{ startDate: '2026-03-02', endDate: '2026-05-29' }], '2026-05-29', '2026-12-11')).toEqual([])
    expect(returnDays([{ startDate: '2026-11-02', endDate: '2027-01-29' }], null, '2026-12-11')).toEqual([])
    await hr.action('requestAbsence', { type: 'de.parental', startDate: `${LAST_YEAR}-03-02`, endDate: `${LAST_YEAR}-05-29`, person: people.employee.id })
    await hr.action('requestAbsence', { type: 'de.care-leave', startDate: `${LAST_YEAR}-05-30`, endDate: `${LAST_YEAR}-06-12`, person: people.employee.id })
    await hr.action('requestAbsence', { type: 'vacation', startDate: `${LAST_YEAR}-09-07`, endDate: `${LAST_YEAR}-09-11`, person: people.employee.id })
    await settle()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const returns = (await hr.collection('leaveReturns').list({ where: { legalEntity: c.entity }, limit: 10 })).map((r) => [r.employment, r.returnedOn])
    expect(returns).toEqual([[c.eEmployee, `${LAST_YEAR}-06-13`]])
    expect(await as('employee').collection('leaveReturns').list({ limit: 10 }).catch(() => [])).toEqual([])
  })

  it('[S127] the night run after a return passes: the return stays one, every account is brought in line and no run fails (OPEN-305)', async () => {
    await hr.action('requestAbsence', { type: 'de.parental', startDate: `${LAST_YEAR}-08-03`, endDate: `${LAST_YEAR}-08-28`, person: people.manager.id })
    await settle()
    // One employment more than a step of the night run reads in a test, so the run crosses a page.
    const idOf = (ref: string) => ref.slice(ref.lastIndexOf(':') + 1)
    const { refs } = await fakeHolder('employment@1', {
      records: [
        { id: idOf(c.eEmployee), employee: c.employee, legalEntity: c.entity, startDate: `${LAST_YEAR}-01-01`, relationship: 'employee', manager: c.manager },
        { id: idOf(c.eManager), employee: c.manager, legalEntity: c.entity, startDate: `${LAST_YEAR}-01-01`, relationship: 'employee' },
        { id: idOf(c.eColleague), employee: c.colleague, legalEntity: c.entity, startDate: `${LAST_YEAR}-01-01`, relationship: 'employee', manager: c.manager },
        { employee: c.colleague, legalEntity: c.entity, startDate: '2020-01-01', exitDate: '2025-12-31', relationship: 'employee' },
      ],
    })
    expect(refs.slice(0, 3)).toEqual([c.eEmployee, c.eManager, c.eColleague])
    await hr.triggers.fire('daily')
    await settle()
    const nights = await hr.triggers.runs({ trigger: 'daily' })
    expect(nights).toHaveLength(1)
    const steps = await hr.triggers.runs({ trigger: 'nightStep' })
    const syncs = await hr.triggers.runs({ trigger: 'syncTimer' })
    expect([...nights, ...steps, ...syncs].filter((r) => r.status === 'failed').map((r) => r.error)).toEqual([])
    const synced = syncs.map((r) => (r.event.kind === 'timer' ? (r.event.data as { employment?: string }).employment : null))
    for (const ref of refs) expect(synced).toContain(ref)
    const returns = await hr.collection('leaveReturns').list({ where: { employment: c.eManager }, limit: 10 })
    expect(returns.map((r) => r.returnedOn)).toEqual([`${LAST_YEAR}-08-29`])
  })
  it('[S128] when HR Core erases a person who came back from such leave, their returns go with the rest of their leave records (OPEN-305)', async () => {
    await hr.action('recalculate', { employment: c.eManager })
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect(await hr.collection('leaveReturns').list({ where: { employment: c.eManager }, limit: 10 })).toHaveLength(1)
    await c.persons.raise('erased', c.manager)
    await settle()
    expect(await hr.collection('leaveReturns').list({ where: { employment: c.eManager }, limit: 10 })).toEqual([])
    expect(await hr.collection('leaveReturns').list({ where: { employment: c.eEmployee }, limit: 10 })).toHaveLength(1)
  })
})
