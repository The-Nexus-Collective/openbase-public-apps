import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, memberAsHr, people, plannedEveryDay, settle, type Company } from './helpers'

type Protection = { maternity: boolean | null; maternityUntil: string | null; parental: boolean | null; parentalUntil: string | null }

let c: Company
beforeAll(async () => {
  c = await company('DE')
})

describe('protection against dismissal for Offboarding’s stop checks (OD20)', () => {
  it('[S79] a recorded pregnancy and a parental leave starting within 8 weeks protect; Leave answers yes or no and until when, never the birth or the leave', async () => {
    await plannedEveryDay(c, '2032-03-01', '2033-02-28')
    await expect(as('employee').action('payrollProtection', { employment: c.eEmployee, on: '2032-03-01' })).rejects.toMatchObject({ status: 403 })
    expect(await hr.action<Protection>('payrollProtection', { employment: c.eEmployee, on: '2032-03-01' })).toEqual({ maternity: false, maternityUntil: null, parental: false, parentalUntil: null })
    await hr.action('saveBirth', { person: people.employee.id, expectedBirth: '2032-12-20' })
    await settle()
    expect(await hr.action<Protection>('payrollProtection', { employment: c.eEmployee, on: '2032-03-01' })).toMatchObject({ maternity: true })
    await hr.action('requestAbsence', { type: 'de.parental', startDate: '2032-04-19', endDate: '2032-09-30', person: people.employee.id })
    await settle()
    expect(await hr.action<Protection>('payrollProtection', { employment: c.eEmployee, on: '2032-03-01' })).toMatchObject({ parental: true, parentalUntil: '2032-09-30' })
  })

  it('[S80] between 8 and 14 weeks before a parental leave the child’s age decides, so Leave answers null; without the sick details maternity is null too', async () => {
    await plannedEveryDay(c, '2033-03-01', '2034-02-28')
    await hr.action('requestAbsence', { type: 'de.parental', startDate: '2033-06-06', endDate: '2033-08-31', person: people.colleague.id })
    await settle()
    expect(await hr.action<Protection>('payrollProtection', { employment: c.eColleague, on: '2033-03-21' })).toMatchObject({ maternity: false, parental: null })
    expect(await hr.action<Protection>('payrollProtection', { employment: c.eColleague, on: '2033-04-25' })).toMatchObject({ parental: true, parentalUntil: '2033-08-31' })
    await memberAsHr(false)
    try {
      expect(await as('member').action<Protection>('payrollProtection', { employment: c.eColleague, on: '2033-04-25' })).toMatchObject({ maternity: null, maternityUntil: null, parental: true })
    } finally {
      await hr.revokeRole('leaveAdmin', people.member.id)
    }
  })
})
