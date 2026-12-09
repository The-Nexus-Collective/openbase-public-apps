import { describe, expect, it } from 'vitest'
import { navEntries } from '../src/nav'

const t = (key: string) => key

describe('the navigation', () => {
  it('[S68] HR (offboarding) sees the settings; nobody else does, and the run list has no entry of its own', () => {
    expect(navEntries({ hr: false }, t)).toEqual([])
    expect(navEntries({ hr: true }, t).map((e) => e.path)).toEqual(['/setup'])
  })
})
