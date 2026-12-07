import { describe, expect, it } from 'vitest'
import { lastDayOf, startOfDayIn } from '../server/access'
import { as, day, hire, hr, settle, unique } from './helpers'

describe('the end of Openbase access after the last employment (ADR 0063)', () => {
  it('[S210] access ends at the start of the day after the last day of the last employment, in the company’s time zone', () => {
    expect(lastDayOf([{ exitDate: '2027-03-31' }, { contractEndDate: '2027-06-30' }])).toBe('2027-06-30')
    expect(lastDayOf([{ exitDate: '2027-03-31' }, {}])).toBeNull()
    expect(lastDayOf([])).toBeNull()
    // Winter and summer time in Berlin: midnight is 23:00 and 22:00 UTC the day before.
    expect(startOfDayIn('2027-01-01', 'Europe/Berlin')).toBe('2026-12-31T23:00:00.000Z')
    expect(startOfDayIn('2027-07-01', 'Europe/Berlin')).toBe('2027-06-30T22:00:00.000Z')
    expect(startOfDayIn('2027-03-28', 'Europe/Berlin')).toBe('2027-03-27T23:00:00.000Z')
    // Someone working in New York keeps access until midnight there.
    expect(startOfDayIn('2027-01-01', 'America/New_York')).toBe('2027-01-01T05:00:00.000Z')
  })

  it('[S211] an exit of someone without an account changes no access; only HR of the whole company sets the delay', async () => {
    const made = await hire({ firstName: 'Uma', lastName: unique('Ek'), startDate: day(-60) })
    await hr.action('endEmployment', { employment: made.id, exitDate: day(20), exitType: 'resignation', handOverToManager: true })
    await settle()
    const person = await hr.collection('employees').get(made.employee)
    expect(person?.accessEndsAt ?? null).toBeNull()
    await expect(as('member').action('saveAccessSettings', { endDelayDays: 3 })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('saveAccessSettings', { endDelayDays: 31 })).rejects.toMatchObject({ status: 400 })
    const saved = await hr.action<{ endDelayDays: number }>('saveAccessSettings', { endDelayDays: 2 })
    expect(saved.endDelayDays).toBe(2)
    await hr.action('saveAccessSettings', { endDelayDays: 0 })
  })

  it('[S212] only HR with the exits right confirms a held end of access', async () => {
    const made = await hire({ firstName: 'Vera', lastName: unique('Holm'), startDate: day(-60) })
    await expect(as('member').action('confirmAccessEnds', { employees: [made.employee] })).rejects.toMatchObject({ status: 403 })
    expect(await hr.action('confirmAccessEnds', { employees: [made.employee] })).toEqual({ results: [] })
  })
})
