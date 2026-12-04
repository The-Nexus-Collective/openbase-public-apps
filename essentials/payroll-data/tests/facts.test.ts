import { createTestClient, TEST_APPS } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { as, hr, hrCore, people } from './helpers'

/** Leave or Time, calling as itself (payroll-facts@1). */
const caller = createTestClient(app, { app: 'caller' })
const CALLER = TEST_APPS.caller

let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
  await hr.action('saveMasterData', { employment: job.employeeJob, area: 'insurance', validFrom: '2026-01-01', values: { insuranceKind: 'private', personGroup: '101', contributionGroup: '0110' } })
  await hr.action('saveMasterData', { employment: job.employeeJob, area: 'family', validFrom: '2026-01-01', values: { children: [{ birthDate: '2015-03-10' }, { birthDate: '2021-07-01' }], singleParent: true } })
  await hr.action('saveMasterData', { employment: job.employeeJob, area: 'category', validFrom: '2026-01-01', values: { category: 'de.regular' } })
  await hr.action('saveMasterData', { employment: job.employeeJob, area: 'category', validFrom: '2026-07-01', values: { category: 'de.mini-job' } })
  await hr.action('saveMasterData', { employment: job.colleagueJob, area: 'family', validFrom: '2026-01-01', values: { members: [{ relation: 'child', name: 'Ola', birthDate: '2016-05-05' }, { relation: 'spouse', name: 'Jan', birthDate: '1985-01-01' }] } })
})

describe('payroll-facts@1: narrow answers for Leave and Time', () => {
  it('[S32] an app asks as itself only once a payroll admin allowed it, and only payroll admins allow', async () => {
    await expect(caller.action('insuranceFact', { employment: job.employeeJob, on: '2026-03-01' })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('allowApp', { app: CALLER.id, allowed: true })).rejects.toMatchObject({ status: 403 })
    await hr.action('allowApp', { app: CALLER.id, allowed: true })
    expect(await hr.action('askingApps', {})).toMatchObject({ allowed: [CALLER.id] })
    expect(await caller.action('insuranceFact', { employment: job.employeeJob, on: '2026-03-01' })).toEqual({ kind: 'private' })
  })

  it('[S33] Leave learns the insurance kind and the children under 12, never the data behind them', async () => {
    expect(await caller.action('childrenFact', { employment: job.employeeJob, on: '2026-03-01', ageUnder: 12 })).toEqual({ known: true, count: 2, singleParent: true })
    // The child born in March 2015 turns 12 in March 2027.
    expect(await caller.action('childrenFact', { employment: job.employeeJob, on: '2027-03-10', ageUnder: 12 })).toEqual({ known: true, count: 1, singleParent: true })
    // Polish family members count as children only with the relation child.
    expect(await caller.action('childrenFact', { employment: job.colleagueJob, on: '2026-03-01', ageUnder: 14 })).toEqual({ known: true, count: 1, singleParent: false })
    expect(await caller.action('insuranceFact', { employment: job.colleagueJob })).toEqual({ kind: 'unknown' })
    expect(await caller.action('childrenFact', { employment: job.memberJob, ageUnder: 12 })).toEqual({ known: false, count: 0, singleParent: false })
  })

  it('[S34] Time learns whether minimum-wage records are required, from the category on that day', async () => {
    expect(await caller.action('minimumWageRecords', { employment: job.employeeJob, on: '2026-03-01' })).toEqual({ known: true, required: false })
    expect(await caller.action('minimumWageRecords', { employment: job.employeeJob, on: '2026-08-01' })).toEqual({ known: true, required: true })
    expect(await caller.action('minimumWageRecords', { employment: job.colleagueJob, on: '2026-08-01' })).toEqual({ known: false, required: false })
  })

  it('[S35] a person asking gets their own answers; someone else learns nothing; a withdrawn app is refused again', async () => {
    expect(await as('employee').action('insuranceFact', { employment: job.employeeJob, on: '2026-03-01' })).toEqual({ kind: 'private' })
    expect(await as('colleague').action('insuranceFact', { employment: job.employeeJob, on: '2026-03-01' })).toEqual({ kind: 'unknown' })
    expect(await as('colleague').action('childrenFact', { employment: job.employeeJob, ageUnder: 12 })).toMatchObject({ known: false })
    await hr.action('allowApp', { app: CALLER.id, allowed: false })
    await expect(caller.action('minimumWageRecords', { employment: job.employeeJob })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('askingApps', {})).rejects.toMatchObject({ status: expect.any(Number) })
  })
})
