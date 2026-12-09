import { describe, expect, it } from 'vitest'
import { navEntries } from '../src/nav'
import { TERMS, termKeys } from '../src/terms'
import { strings } from '../shared/strings'

describe('in-app help and navigation', () => {
  it('every term is explained in every language: its name, what it is and an example', () => {
    for (const locale of ['en', 'de', 'pl', 'nb'] as const) {
      const t = strings.for(locale)
      for (const term of TERMS) for (const key of termKeys(term)) expect(t(key), `${locale} ${key}`).not.toBe(key)
    }
  })

  it('[S15] the text modules are in the navigation only for HR (references)', () => {
    const t = (key: string) => key
    expect(navEntries({ hr: false }, t)).toEqual([])
    expect(navEntries({ hr: true }, t).map((e) => e.path)).toEqual(['/modules'])
  })
})
