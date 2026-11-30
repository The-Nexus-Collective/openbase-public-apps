import { describe, expect, it } from 'vitest'
import { easterSunday } from '../shared/holiday-calendar'
import { hr } from './helpers'

type Holiday = { date: string; key: string; name: string }

const dates = async (calendar: string, year: number) => (await hr.action<{ holidays: Holiday[] }>('publicHolidays', { calendar, year })).holidays.map((h) => h.date)

describe('public holidays from the OS calendar', () => {
  it('finds Easter Sunday for company days that move with it, in either century', () => {
    expect(easterSunday(2024)).toBe('2024-03-31')
    expect(easterSunday(2025)).toBe('2025-04-20')
    expect(easterSunday(2026)).toBe('2026-04-05')
    expect(easterSunday(2038)).toBe('2038-04-25')
    expect(easterSunday(2000)).toBe('2000-04-23')
  })

  it('[S12] knows the nine nationwide holidays of Germany, the Easter-based ones included', async () => {
    expect(await dates('DE', 2026)).toEqual(['2026-01-01', '2026-04-03', '2026-04-06', '2026-05-01', '2026-05-14', '2026-05-25', '2026-10-03', '2026-12-25', '2026-12-26'])
  })

  it('[S12] gives Bavaria Epiphany, Corpus Christi and All Saints, Berlin Women’s Day, Saxony Repentance Day; Assumption only where the whole state keeps it', async () => {
    const by = await dates('DE-BY', 2026)
    expect(by).toEqual(expect.arrayContaining(['2026-01-06', '2026-06-04', '2026-11-01']))
    expect(by).not.toContain('2026-03-08')
    // In Bavaria Assumption is a holiday of the municipalities, not the state: a location there enters it as a company day.
    expect(by).not.toContain('2026-08-15')
    expect(await dates('DE-SL', 2026)).toContain('2026-08-15')
    const be = await dates('DE-BE', 2026)
    expect(be).toContain('2026-03-08')
    expect(be).not.toContain('2026-06-04')
    expect(await dates('DE-SN', 2026)).toContain('2026-11-18')
    expect(await dates('DE-HH', 2016)).not.toContain('2016-10-31')
    expect(await dates('DE-HH', 2026)).toContain('2026-10-31')
  })

  it('[S12] answers publicHolidays for a calendar, spells it as the OS does, and refuses an unknown one', async () => {
    const res = await hr.action<{ calendar: string; holidays: Holiday[] }>('publicHolidays', { calendar: 'de-nw', year: 2026 })
    expect(res.calendar).toBe('DE-NW')
    expect(res.holidays.find((h) => h.date === '2026-06-04')?.key).toBe('Corpus Christi')
    await expect(hr.action('publicHolidays', { calendar: 'XX-YY', year: 2026 })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('publicHolidays', { calendar: 'DE-XX', year: 2026 })).rejects.toMatchObject({ status: 400 })
  })
})
