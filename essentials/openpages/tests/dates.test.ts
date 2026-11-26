import { describe, expect, it } from 'vitest'
import { dateMention } from '../shared/blocks/dates'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import type { Block } from '../shared/blocks/types'
import { addDays, dateLabel, datesFor, dateShown, rangeShown, timeShown } from '../src/canvas/dates'
import { dueAt } from '../server/reminders'

const words = { today: 'Today', tomorrow: 'Tomorrow', yesterday: 'Yesterday' }
const today = '2026-11-24'

describe('dates mentioned on a page', () => {
  it('names the days near today and writes the others as dates', () => {
    expect(dateLabel(today, '', today, 'en', words)).toBe('Today')
    expect(dateLabel(addDays(today, 1), '09:00', today, 'en', words)).toBe('Tomorrow 9:00 AM')
    expect(dateLabel(addDays(today, -1), '', today, 'en', words)).toBe('Yesterday')
    expect([timeShown('15:05', 'de'), timeShown('15:05', 'pl'), timeShown('15:05', 'en')]).toEqual(['15:05', '15:05', '3:05 PM'])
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

  it('writes a date in the format chosen for it, and a range from its start to its end', () => {
    expect(dateShown('2026-12-24', '', 'full', today, 'en', words)).toBe('December 24, 2026')
    expect(dateShown('2026-12-24', '', 'short', today, 'en', words)).toBe('Dec 24, 2026')
    expect(dateShown('2026-12-04', '', 'mdy', today, 'en', words)).toBe('12/04/2026')
    expect(dateShown('2026-12-04', '', 'dmy', today, 'en', words)).toBe('04/12/2026')
    expect(dateShown('2026-12-04', '15:00', 'ymd', today, 'en', words)).toBe('2026/12/04 3:00 PM')
    expect(dateShown(addDays(today, 3), '', 'relative', today, 'en', words)).toBe('in 3 days')
    expect(dateShown(addDays(today, -1), '', 'relative', today, 'en', words)).toBe('Yesterday')
    expect(dateShown('2026-12-24', '', '', today, 'en', words)).toBe('Dec 24')
    expect(dateShown('2026-12-24', '', 'full', today, 'de', words)).toBe('24. Dezember 2026')
    expect(rangeShown({ date: '2026-12-24', time: '', end: '2026-12-27', format: 'dmy' }, today, 'en', words)).toBe('24/12/2026 → 27/12/2026')
    expect(rangeShown({ date: today, time: '09:00', end: '', format: '' }, today, 'en', words)).toBe('Today 9:00 AM')
  })

  it('keeps an end after the start and a known format, and writes a range as text that reads back', () => {
    expect(dateMention({ date: '2026-12-24', end: '2026-12-27', format: 'relative', id: 'm1' })).toEqual({ type: 'dateMention', props: { date: '2026-12-24', end: '2026-12-27', format: 'relative', id: 'm1' } })
    expect(dateMention({ date: '2026-12-24', end: '2026-12-20', format: 'weekday' })).toEqual({ type: 'dateMention', props: { date: '2026-12-24' } })
    const blocks = [{ id: 'b1', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'Fair ', styles: {} }, { type: 'dateMention', props: { date: '2026-12-24', time: '10:00', end: '2026-12-27' } }], children: [] }] as unknown as Block[]
    const text = toMarkdown(blocks).trim()
    expect(text).toBe('Fair @2026-12-24 10:00 → 2026-12-27')
    expect(fromMarkdown(text).blocks[0]!.content).toEqual([{ type: 'text', text: 'Fair ', styles: {} }, { type: 'dateMention', props: { date: '2026-12-24', time: '10:00', end: '2026-12-27' } }])
  })

  it('reminds one, two or seven days before, at the same time', () => {
    expect(new Date(dueAt({ date: '2027-03-10', remind: 'before2', zone: 'UTC' })!).toISOString()).toBe('2027-03-08T09:00:00.000Z')
    expect(new Date(dueAt({ date: '2027-03-10', time: '14:30', remind: 'before7', zone: 'Europe/Oslo' })!).toISOString()).toBe('2027-03-03T13:30:00.000Z')
    expect(dueAt({ date: '2027-03-10', remind: 'before3' })).toBeNull()
  })
})
