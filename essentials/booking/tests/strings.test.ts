import { checkSource, checkTranslation } from '@openbase/app-sdk'
import { describe, expect, it } from 'vitest'
import { strings } from '../shared/strings'

const PLATFORM_LANGUAGES = ['en', 'de', 'pl', 'nb']

describe('languages', () => {
  it('ships every platform language, each a complete translation of English', () => {
    expect([...strings.languages].sort()).toEqual([...PLATFORM_LANGUAGES].sort())
    const en = strings.table('en')!
    expect(checkSource(en)).toEqual([])
    for (const language of PLATFORM_LANGUAGES) expect(checkTranslation(en, strings.table(language)!, language), language).toEqual([])
  })

  it.each([
    ['de-DE', 'de'],
    ['pl', 'pl'],
    ['nb-NO', 'nb'],
    ['fr', 'en'],
    [null, 'en'],
  ])('a person reading %s sees the app in %s', (language, shown) => {
    expect(strings.for(language).language).toBe(shown)
  })
})
