import { describe, expect, it } from 'vitest'
import { addDays, dateLabel, datesFor } from '../src/canvas/dates'
import { dueAt } from '../server/reminders'

const words = { today: 'Today', tomorrow: 'Tomorrow', yesterday: 'Yesterday' }
const today = '2026-11-24'

describe('dates mentioned on a page', () => {
  it('names the days near today and writes the others as dates', () => {
    expect(dateLabel(today, '', today, 'en', words)).toBe('Today')
    expect(dateLabel(addDays(today, 1), '09:00', today, 'en', words)).toBe('Tomorrow 09:00')
    expect(dateLabel(addDays(today, -1), '', today, 'en', words)).toBe('Yesterday')
    expect(dateLabel('2026-12-24', '', today, 'en', words)).toBe('Dec 24')
    expect(dateLabel('2027-01-02', '', today, 'en', words)).toBe('Jan 2, 2027')
  })

  it('reads dates typed after @', () => {
    expect(datesFor('2026-12-1', today, 'en')).toEqual(['2026-12-01'])
    expect(datesFor('24.12', today, 'en')).toEqual(['2026-12-24'])
    expect(datesFor('1.2', today, 'en')).toEqual(['2027-02-01'])
    expect(datesFor('24.12.2028', today, 'en')).toEqual(['2028-12-24'])
    expect(datesFor('31.02', today, 'en')).toEqual([])
    expect(datesFor('fri', today, 'en')).toEqual(['2026-11-27'])
    expect(datesFor('tue', today, 'en')).toEqual([today])
    expect(datesFor('piątek', today, 'pl')).toEqual(['2026-11-27'])
    expect(datesFor('ola', today, 'en')).toEqual([])
  })

  it('reminds at the time in the zone it was set in, or at nine without a time, or a day before', () => {
    expect(new Date(dueAt({ date: '2027-03-10', time: '14:30', remind: 'on', zone: 'Europe/Oslo' })!).toISOString()).toBe('2027-03-10T13:30:00.000Z')
    expect(new Date(dueAt({ date: '2027-07-01', remind: 'on', zone: 'Europe/Oslo' })!).toISOString()).toBe('2027-07-01T07:00:00.000Z')
    expect(new Date(dueAt({ date: '2027-03-01', remind: 'before', zone: 'America/New_York' })!).toISOString()).toBe('2027-02-28T14:00:00.000Z')
    expect(new Date(dueAt({ date: '2027-03-01', time: '08:00', remind: 'on' })!).toISOString()).toBe('2027-03-01T08:00:00.000Z')
    expect(dueAt({ date: '2027-03-01' })).toBeNull()
    expect(dueAt({ date: '2027-03-01', remind: 'on', zone: 'Not/AZone' })).toBeNull()
  })
})
