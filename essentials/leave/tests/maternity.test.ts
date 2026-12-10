import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, people, plannedEveryDay, settle, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company('DE')
  await plannedEveryDay(c, '2031-01-01', '2031-12-31')
})

type Saved = { id: string; absence: string; from: string; to: string; protectedUntil: string | null; notes: string[] }

describe('maternity (L16, LD17)', () => {
  it('[S41] HR records the expected birth, then the birth; Leave books and moves the protection period and gives back leave it covers', async () => {
    const vacation = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2031-05-12', endDate: '2031-05-16', person: people.employee.id })
    await settle()
    const first = await hr.action<Saved>('saveBirth', { person: people.employee.id, expectedBirth: '2031-06-15' })
    expect(first).toMatchObject({ from: '2031-05-04', to: '2031-08-10', protectedUntil: null, notes: ['de.LD17.expected-only', 'de.LD17.notify-authority'] })
    // The day it was recorded is the workspace's day, not the record's real creation time (OPEN-259).
    const recordedOn = (await hr.collection('births').get(first.id))?.recordedOn ?? ''
    expect(Math.abs(Date.parse(`${recordedOn}T12:00:00Z`) - Date.now())).toBeLessThan(36 * 3_600_000)
    await settle()
    expect(await hr.collection('absences').get(first.absence)).toMatchObject({ state: 'approved', healthType: 'de.maternity', startDate: '2031-05-04', endDate: '2031-08-10' })
    expect((await hr.collection('absences').get(vacation.id))?.amount).toBe(0)
    const born = await hr.action<Saved>('saveBirth', { birth: first.id, expectedBirth: '2031-06-15', actualBirth: '2031-06-01' })
    expect(born).toMatchObject({ absence: first.absence, from: '2031-05-04', to: '2031-08-10', protectedUntil: '2031-10-01', notes: [] })
    void c
  })

  it('[S42] only HR records births; colleagues and the manager read none', async () => {
    await expect(as('employee').action('saveBirth', { person: people.employee.id, expectedBirth: '2032-01-10' })).rejects.toMatchObject({ status: 403 })
    expect((await hr.collection('births').list({ limit: 5 })).length).toBeGreaterThan(0)
    expect(await as('colleague').collection('births').list({ limit: 5 })).toEqual([])
    expect(await as('manager').collection('births').list({ limit: 5 })).toEqual([])
  })
})
