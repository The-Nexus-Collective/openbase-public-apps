import { describe, expect, it } from 'vitest'
import { addDays, weekday } from '../rules/core'
import { missingKey } from '../server/reminders'
import { people } from './helpers'

describe('the missing-time reminder (OPEN-237)', () => {
  it('[S141] thirty days without time are told at most once a week, five times, never twice in one week', () => {
    const first = '2026-11-30'
    const days = Array.from({ length: 30 }, (_, i) => addDays(first, i))
    // The platform sends a key once per person: what the person gets is one notice per distinct key.
    const sent = new Map<string, string[]>()
    for (const day of days) sent.set(missingKey(people.member.id, day), [...(sent.get(missingKey(people.member.id, day)) ?? []), day])
    expect(sent.size).toBe(5)
    for (const covered of sent.values()) {
      expect(covered.length).toBeLessThanOrEqual(7)
      expect(new Set(covered.map((d) => addDays(d, 1 - weekday(d)))).size).toBe(1)
    }
    expect(missingKey(people.member.id, '2026-12-06')).not.toBe(missingKey(people.member.id, '2026-12-07'))
    expect(missingKey(people.member.id, '2026-12-07')).not.toBe(missingKey(people.colleague.id, '2026-12-07'))
  })
})
