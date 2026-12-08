import { describe, expect, it } from 'vitest'
import { offWeekend } from '../server/database'

describe('sub-items and dependencies, more', () => {
  it('keeps a shifted day off Saturdays and Sundays, in the direction it moves', () => {
    expect(offWeekend('2026-12-04', 1)).toBe(3)
    expect(offWeekend('2026-12-07', -1)).toBe(-3)
    expect(offWeekend('2026-12-07', 2)).toBe(2)
  })
})
