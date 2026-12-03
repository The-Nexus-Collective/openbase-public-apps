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

  it('page titles carry the other languages', () => {
    expect(strings.byLanguage('appName')).toMatchObject({ en: 'Leave', de: 'Abwesenheiten', pl: 'Nieobecności', nb: 'Fravær' })
    expect(strings.for('de')('rules_no-rules', { country: 'FR' })).toContain('Keine Länderregeln für FR')
  })
})
