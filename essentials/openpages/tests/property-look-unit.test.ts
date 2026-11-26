import { describe, expect, it } from 'vitest'
import { dateText, numberText, shapeText } from '../shared/property-look'
import { sortedOptions } from '../server/property-settings'

describe('how a property shows its value', () => {
  it("formats numbers with commas, a currency and fixed decimals in the person's language", () => {
    expect(numberText(1234.5, { settings: { commas: true } }, 'en')).toBe('1,234.5')
    expect(numberText(1234.5, { settings: { currency: 'EUR', decimals: 0 } }, 'de').replace(/\s/g, ' ')).toBe('1.235 €')
    expect(numberText(50, { format: 'percent' }, 'en')).toBe('50%')
    expect(numberText(3, { format: 'dollar' }, 'en')).toBe('$3.00')
  })

  it('draws a number as a bar or a ring of what it is divided by', () => {
    expect(shapeText(50, { settings: { show: 'bar' } }, 'en')).toBe('▰▰▰▰▰▱▱▱▱▱ 50')
    expect(shapeText(10, { settings: { show: 'ring', divideBy: 10 } }, 'en')).toBe('● 10')
  })

  it('writes a date in its format with the time in 12 or 24 hours', () => {
    expect(dateText({ start: '2026-12-01', end: null, time: '14:05' }, { settings: { includeTime: true, dateFormat: 'ymd', hour12: false } }, 'en')).toBe('2026/12/01 14:05')
    expect(dateText({ start: '2026-12-01', end: null, time: '14:05' }, { settings: { includeTime: true, dateFormat: 'dmy', hour12: true } }, 'en')).toBe('01/12/2026 2:05 PM')
    expect(dateText({ start: '2026-12-02', end: null }, { settings: { dateFormat: 'relative' } }, 'en', '2026-12-01')).toBe('tomorrow')
  })

  it('sorts options alphabetically or in reverse, and leaves manual order alone', () => {
    const options = [{ id: 'a', label: 'Pear', color: null }, { id: 'b', label: 'apple', color: null }]
    expect(sortedOptions(options, 'alphabetical').map((o) => o.label)).toEqual(['apple', 'Pear'])
    expect(sortedOptions(options, 'reverse').map((o) => o.label)).toEqual(['Pear', 'apple'])
    expect(sortedOptions(options, 'manual')).toBe(options)
  })
})
