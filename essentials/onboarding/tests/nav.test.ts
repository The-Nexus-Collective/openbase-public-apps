import { describe, expect, it } from 'vitest'
import { navEntries } from '../src/nav'

const t = (key: string) => key

describe('the navigation (OPEN-245)', () => {
  it('[S89] a guest before the start sees no HR pages and no run list; a member sees the run list; HR, whose start page is the run list, sees starting onboardings, the reports and the settings', () => {
    expect(navEntries({ hr: false, guest: true }, t)).toEqual([])
    expect(navEntries({ hr: false, guest: false }, t).map((e) => e.path)).toEqual(['/runs'])
    expect(navEntries({ hr: true, guest: false }, t).map((e) => e.path)).toEqual(['/start', '/reports', '/setup'])
  })
})
