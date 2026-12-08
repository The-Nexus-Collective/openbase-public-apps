import { describe, expect, it, vi } from 'vitest'
import { KEYS, languageOf, pluralKey, textFor, titles } from '../src/i18n'

vi.mock('@openbase/app-sdk/ui', () => ({ useShellContext: () => ({ locale: 'de-DE' }) }))

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('languages', () => {
  it.each([
    ['de-DE', 'de'],
    ['pl', 'pl'],
    ['nb-NO', 'nb'],
    ['no', 'nb'],
    ['fr', 'en'],
    [null, 'en'],
  ])('the locale %s shows the app in %s', (locale, lang) => {
    expect(languageOf(locale)).toBe(lang)
  })

  it('every language has every text, none empty, with the same placeholders', () => {
    const en = textFor('en')
    for (const lang of ['de', 'pl', 'nb'] as const) {
      const t = textFor(lang)
      for (const key of KEYS) {
        expect(t(key).trim(), `${lang}.${key}`).not.toBe('')
        expect(placeholders(t(key)), `${lang}.${key}`).toEqual(placeholders(en(key)))
      }
    }
  })

  it('page titles carry the other languages', () => {
    expect(titles('people')).toMatchObject({ de: 'Personen', pl: 'Osoby', nb: 'Personer' })
    expect(textFor('de')(pluralKey('de', 'peopleCount', 3), { n: 3 })).toBe('3 Personen')
    // OPEN-229: one is one.
    expect(textFor('de')(pluralKey('de', 'peopleCount', 1), { n: 1 })).toBe('1 Person')
    expect(textFor('en')(pluralKey('en', 'peopleCount', 1), { n: 1 })).toBe('1 person')
    expect(textFor('de')(pluralKey('de', 'keepYearsFrom', 1), { n: 1, from: 'x' })).toBe('1 Jahr ab x aufbewahrt')
    expect(textFor('pl')(pluralKey('pl', 'peopleCount', 5), { n: 5 })).toBe('5 osób')
    expect(textFor('pl')(pluralKey('pl', 'keepYearsFrom', 2), { n: 2, from: 'x' })).toBe('Przechowywane 2 lata od x')
  })

  it('names the work email and the account as HR says it', () => {
    expect(textFor('de')('workEmail')).toBe('E-Mail (Arbeit)')
    expect(textFor('de')('account')).toBe('Openbase-Konto')
    expect(textFor('en')('workEmail')).toBe('Work email')
    expect(textFor('en')('account')).toBe('Openbase account')
  })
})
