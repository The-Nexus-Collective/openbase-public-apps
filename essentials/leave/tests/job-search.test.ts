import { describe, expect, it } from 'vitest'
import { as, company, hr, settle, type Made } from './helpers'

describe('job search during notice (§ 629 BGB, art. 37 KP)', () => {
  it('[S75] Germany: the person asks for job-search time during notice; never without an exit or after the last day', async () => {
    await company('DE', { exitDate: '2036-06-30' })
    const made = await as('employee').action<Made>('requestAbsence', { type: 'de.job-search', startDate: '2036-06-04', endDate: '2036-06-04' })
    expect(made.state).toBe('requested')
    await expect(as('employee').action('requestAbsence', { type: 'de.job-search', startDate: '2036-07-01', endDate: '2036-07-01' })).rejects.toMatchObject({ status: 409 })
    await expect(as('colleague').action('requestAbsence', { type: 'de.job-search', startDate: '2036-06-05', endDate: '2036-06-05' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S76] Poland: 2 days during a notice the employer gave, 3 with a 3-month notice; HR records the notice first', async () => {
    const c = await company('PL', { exitDate: '2036-09-30' })
    await expect(as('employee').action('requestAbsence', { type: 'pl.job-search', startDate: '2036-08-04', endDate: '2036-08-05' })).rejects.toMatchObject({ status: 409 })
    await hr.action('saveFact', { employment: c.eEmployee, kind: 'flag', key: 'employer-notice', from: '2036-07-31', to: '2036-09-30' })
    const two = await as('employee').action<Made>('requestAbsence', { type: 'pl.job-search', startDate: '2036-08-04', endDate: '2036-08-05' })
    await settle()
    expect((await hr.collection('absences').get(two.id))?.state).toBe('approved')
    await expect(as('employee').action('requestAbsence', { type: 'pl.job-search', startDate: '2036-08-11', endDate: '2036-08-11' })).rejects.toMatchObject({ status: 409 })
    await hr.action('saveFact', { employment: c.eEmployee, kind: 'flag', key: 'notice-3-months', from: '2036-07-01', to: '2036-09-30' })
    await as('employee').action<Made>('requestAbsence', { type: 'pl.job-search', startDate: '2036-08-11', endDate: '2036-08-11' })
    await expect(as('employee').action('requestAbsence', { type: 'pl.job-search', startDate: '2036-08-12', endDate: '2036-08-12' })).rejects.toMatchObject({ status: 409 })
    await expect(as('employee').action('requestAbsence', { type: 'pl.job-search', startDate: '2036-10-01', endDate: '2036-10-01' })).rejects.toMatchObject({ status: 409 })
  })
})
