import { describe, expect, it } from 'vitest'
import { creditedHours } from '../shared/account'

const lines = [
  { date: '2026-03-02', hours: 2 },
  { date: '2026-03-03', hours: -1.5 },
  { date: '2026-04-01', hours: 6 },
]

describe('what the account credits', () => {
  it('[S53] counts deficits by default, the hours the salary covers come off a positive month', () => {
    expect(creditedHours(lines, () => ({ countDeficits: true, coveredHours: 0 }))).toBe(6.5)
    expect(creditedHours(lines, () => ({ countDeficits: false, coveredHours: 0 }))).toBe(8)
    expect(creditedHours(lines, () => ({ countDeficits: true, coveredHours: 4 }))).toBe(2)
    expect(creditedHours([{ date: '2026-03-02', hours: -3 }], () => ({ countDeficits: true, coveredHours: 4 }))).toBe(-3)
  })
})
