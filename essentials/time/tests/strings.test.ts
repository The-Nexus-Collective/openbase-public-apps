import { checkSource, checkTranslation } from '@openbase/app-sdk'
import { describe, expect, it } from 'vitest'
import { strings } from '../shared/strings'
import { windowColumn } from '../server/months'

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
    ['no', 'nb'],
    ['fr', 'en'],
    [null, 'en'],
  ])('a person reading %s sees the app in %s', (language, shown) => {
    expect(strings.for(language).language).toBe(shown)
  })

  it('every step of the setup checklist says when it is needed and when to skip it', () => {
    const en = strings.table('en')!
    for (const step of ['people', 'entities', 'balances', 'policies', 'flags', 'scopes', 'connections']) for (const part of ['', '_need', '_skip']) expect(en[`setup_${step}${part}`], `setup_${step}${part}`).toBeTruthy()
    expect(en['setupOpen']).toBe('Open')
    expect(en['setupToDo']).toBe('To do')
  })

  it('the month export names premium windows in the reader’s language, never by their key', () => {
    expect(windowColumn(strings.for('en'), 'night-high')).toBe('Hours in window Night 0–4')
    expect(windowColumn(strings.for('de'), 'night')).not.toContain('night')
  })

  it('page titles carry the other languages', () => {
    expect(strings.byLanguage('appName')).toMatchObject({ en: 'HR Time', de: 'HR Zeiterfassung', pl: 'HR Czas pracy', nb: 'HR Arbeidstid' })
  })

  it('names the HR apps by their store name in each language, never the English one', () => {
    const english = /\bHR (Leave|Time|Payroll data|Compensation|References)\b|\bApprovals\b/
    for (const language of PLATFORM_LANGUAGES.filter((l) => l !== 'en')) {
      expect(Object.entries(strings.table(language)!).filter(([, text]) => english.test(text)).map(([key]) => key), language).toEqual([])
    }
  })

  it('a language pack the workspace chose comes before the app’s own table', () => {
    const t = strings.for('nl', { fallback: 'en', packs: { nl: { appName: 'Tijdregistratie' } } })
    expect(t.language).toBe('nl')
    expect(t('appName')).toBe('Tijdregistratie')
    expect(t('save')).toBe('Save')
  })
})
