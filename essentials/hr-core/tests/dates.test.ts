import { describe, expect, it } from 'vitest'
import { dayRow, formatDate } from '../src/hr'

describe('days on the person page (OPEN-229)', () => {
  it.each([
    ['de-DE', '15.02.2027'],
    ['pl-PL', '15 lut 2027'],
    ['en-GB', '15 Feb 2027'],
  ])('a day the reader only reads shows in their language (%s), never as stored', (locale, shown) => {
    expect(dayRow('2027-02-15', locale, false)).toEqual({ value: shown })
    expect(dayRow('2027-02-15', locale, false).value).toBe(formatDate('2027-02-15', locale))
  })

  it('a day the reader edits keeps the date picker; an empty day stays empty', () => {
    expect(dayRow('2027-02-15', 'de-DE', true)).toEqual({ type: 'date', value: '2027-02-15' })
    expect(dayRow(null, 'de-DE', true)).toEqual({ type: 'date', value: '' })
    expect(dayRow(null, 'pl-PL', false)).toEqual({ value: '' })
  })
})
