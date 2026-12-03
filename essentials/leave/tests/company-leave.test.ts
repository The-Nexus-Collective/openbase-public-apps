import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, people, settle, type Company } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company()
})

describe('company leave (L22)', () => {
  it('[S47] HR books company leave for everyone the shutdown covers; it takes annual leave; overlaps are listed', async () => {
    await hr.action('requestAbsence', { type: 'vacation', startDate: '2033-12-27', endDate: '2033-12-27', person: people.colleague.id })
    await expect(as('employee').action('bookCompanyLeave', { legalEntity: c.entity, startDate: '2033-12-27', endDate: '2033-12-30', reference: 'BV 2033' })).rejects.toMatchObject({ status: 403 })
    const res = await hr.action<{ booked: number; skipped: { employment: string; reason: string }[] }>('bookCompanyLeave', { legalEntity: c.entity, startDate: '2033-12-27', endDate: '2033-12-30', reference: 'Works agreement of 1 March 2033' })
    expect(res.booked).toBe(2)
    expect(res.skipped.map((s) => s.employment)).toEqual([c.eColleague])
    await settle()
    const [mine] = await hr.collection('absences').list({ where: { person: people.employee.id, startDate: '2033-12-27' }, limit: 1 })
    expect(mine).toMatchObject({ type: 'company-leave', state: 'approved', amount: 4, shownAs: 'company-leave' })
  })
})
