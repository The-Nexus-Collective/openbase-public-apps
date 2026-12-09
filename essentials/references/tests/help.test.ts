import { describe, expect, it } from 'vitest'
import { TERMS, termKeys } from '../src/terms'
import { SECTIONS } from '../shared/references'
import { strings } from '../shared/strings'

describe('in-app help', () => {
  it('every term is explained in every language: its name, what it is and an example', () => {
    for (const locale of ['en', 'de', 'pl', 'nb'] as const) {
      const t = strings.for(locale)
      for (const term of TERMS) for (const key of termKeys(term)) expect(t(key), `${locale} ${key}`).not.toBe(key)
    }
  })

  it('every section has a name and a one-sentence description in every language', () => {
    for (const locale of ['en', 'de', 'pl', 'nb'] as const) {
      const t = strings.for(locale) as (key: string) => string
      for (const key of [...SECTIONS.flatMap((s) => [`section_${s}`, `sectionHint_${s}`]), 'section_assessment', 'sectionHint_assessment', 'sectionHint_reasonInterim', 'sectionHint_own']) expect(t(key), `${locale} ${key}`).not.toBe(key)
    }
  })
})
