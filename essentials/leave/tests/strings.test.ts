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
    expect(strings.byLanguage('appName')).toMatchObject({ en: 'HR Leave', de: 'HR Abwesenheiten', pl: 'HR Nieobecności', nb: 'HR Fravær' })
    expect(strings.for('de')('rules_no-rules', { country: 'FR' })).toContain('Keine Länderregeln für FR')
  })

  it('names the HR apps by their store name in each language, never the English one', () => {
    const english = /\bHR (Leave|Time|Payroll data|Compensation|References)\b|\bApprovals\b/
    for (const language of PLATFORM_LANGUAGES.filter((l) => l !== 'en')) {
      expect(Object.entries(strings.table(language)!).filter(([, text]) => english.test(text)).map(([key]) => key), language).toEqual([])
    }
  })
})
