import { describe, expect, it } from 'vitest'
import { navEntries } from '../src/nav'

const t = (key: string) => key

describe('the navigation (OPEN-245)', () => {
  it('[S89] a guest before the start sees only their tasks; a member their tasks and the onboardings they may see; HR the onboardings, their tasks, starting onboardings, the reports and the settings; no page twice', () => {
    expect(navEntries({ hr: false, guest: true }, t).map((e) => e.path)).toEqual(['/'])
    expect(navEntries({ hr: false, guest: false }, t).map((e) => e.path)).toEqual(['/', '/runs'])
    expect(navEntries({ hr: true, guest: false }, t).map((e) => e.path)).toEqual(['/', '/tasks', '/start', '/reports', '/setup'])
    for (const who of [{ hr: true, guest: false }, { hr: false, guest: false }, { hr: false, guest: true }]) {
      const entries = navEntries(who, t)
      expect(new Set(entries.map((e) => e.title)).size).toBe(entries.length)
      expect(entries.every((e) => e.icon)).toBe(true)
    }
  })
})
