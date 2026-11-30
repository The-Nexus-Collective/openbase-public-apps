import { describe, expect, it } from 'vitest'
import { weekFigures, weekIndex, weeksOf } from '../shared/hr'
import { hire, hr, unique, week } from './helpers'

type Day = { date: string; hours: number }
type Holiday = { date: string; key: string; name: string; substitute?: true; off?: boolean }

const holidaysIn = async (calendar: string, year: number) => (await hr.action<{ holidays: Holiday[] }>('publicHolidays', { calendar, year })).holidays
const holidayOn = async (calendar: string, date: string) => (await holidaysIn(calendar, Number(date.slice(0, 4)))).find((h) => h.date === date) ?? null

describe('working-time models and calendars of other countries', () => {
  it('[S97] a model repeats over several weeks from the week its working time starts; hours and leave follow the average', async () => {
    expect(weekIndex('2025-03-05', '2025-03-03', 2)).toBe(0)
    expect(weekIndex('2025-03-05', '2025-03-10', 2)).toBe(1)
    expect(weekIndex('2025-03-05', '2025-03-17', 2)).toBe(0)
    expect(weekIndex('2025-03-05', '2025-02-26', 3)).toBe(2)
    expect(weekFigures(weeksOf(week(8), [week(4.8)]))).toEqual({ weeklyHours: 32, daysPerWeek: 5, statutoryLeave: 20 })
    expect(weekFigures(weeksOf(week(8), [{ ...week(8), hoursFri: 0 }]))).toMatchObject({ weeklyHours: 36, daysPerWeek: 4.5, statutoryLeave: 18 })

    const template = await hr.action<{ id: string }>('saveTemplate', { name: unique('Früh/Spät'), kind: 'shift', ...week(8), rotation: { 2: week(4.8) }, leaveEntitlement: 30 })
    await expect(hr.action('saveTemplate', { name: 'Broken', ...week(8), rotation: { 2: { hoursMon: 30 } } })).rejects.toMatchObject({ status: 400 })
    const made = await hire({ firstName: 'Sina', lastName: unique('Schicht'), startDate: '2025-03-03', template: template.id })
    const [time] = await hr.collection('workingTimes').list({ where: { employment: made.id }, limit: 1 })
    expect(time).toMatchObject({ weeklyHours: 32, weeks: 2, rotationFrom: '2025-03-03' })
    expect((await hr.collection('workingTimeWeeks').list({ where: { workingTime: time!.id } })).map((w) => w.hoursMon)).toEqual([4.8])
    const days = await hr.action<{ days: Day[] }>('personDays', { employment: made.id, from: '2025-03-03', to: '2025-03-16' })
    expect(days.days.find((d) => d.date === '2025-03-05')?.hours).toBe(8)
    expect(days.days.find((d) => d.date === '2025-03-12')?.hours).toBe(4.8)
  })

  it('[S98] locations in other countries get their public holidays, moved off the weekend where the country does so', async () => {
    // The days come from the OS calendar (ADR 0042); HR Core asks it once per calendar and year.
    expect((await holidayOn('AT', '2026-10-26'))?.key).toBe('National Day')
    expect((await holidayOn('PL', '2025-12-24'))?.key).toBe('Christmas Eve')
    expect(await holidayOn('PL', '2024-12-24')).toBeNull()
    expect((await holidaysIn('GB-ENG', 2021)).filter((h) => h.date >= '2021-12-01' && h.substitute).map((h) => h.date)).toEqual(['2021-12-27', '2021-12-28'])
    expect((await holidaysIn('GB-SCT', 2022)).filter((h) => h.date <= '2022-01-31' && h.substitute).map((h) => h.date)).toEqual(['2022-01-03', '2022-01-04'])
    expect((await holidayOn('GB-ENG', '2022-09-19'))?.key).toBe('State Funeral of Queen Elizabeth II')
    expect((await holidayOn('IE', '2025-02-03'))?.key).toBe("Saint Brigid's Day")
    expect((await holidayOn('NL', '2025-04-26'))?.key).toBe("King's Day")
    const regions = await hr.action<{ countries: { code: string; regions?: { code: string }[] }[] }>('holidayRegions', { countries: ['gb', 'XX'] })
    expect(regions.countries.map((c) => c.code)).toEqual(['GB'])
    expect(regions.countries[0]?.regions?.map((r) => r.code)).toEqual(expect.arrayContaining(['ENG', 'SCT', 'WLS', 'NIR']))

    const vienna = await hr.action<{ id: string }>('saveLocation', { name: unique('Wien'), country: 'AT', holidayCalendar: 'AT', holidayExceptions: ['Immaculate Conception'] })
    expect(await hr.collection('locations').get(vienna.id)).toMatchObject({ holidayCalendar: 'AT' })
    await expect(hr.action('saveLocation', { name: unique('Falsch'), country: 'DE', holidayCalendar: 'AT' })).rejects.toMatchObject({ status: 400 })
    const res = await hr.action<{ holidays: Holiday[] }>('publicHolidays', { calendar: 'AT', year: 2026, location: vienna.id })
    expect(res.holidays.find((h) => h.key === 'Immaculate Conception')?.off).toBe(true)
  })
})
