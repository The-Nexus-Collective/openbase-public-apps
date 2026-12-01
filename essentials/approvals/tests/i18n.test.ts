import { describe, expect, it } from 'vitest'
import { KEYS, LANGUAGES, languageOf, textFor, titles } from '../shared/i18n'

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
    for (const lang of LANGUAGES) {
      const t = textFor(lang)
      for (const key of KEYS) {
        expect(t(key).trim(), `${lang}.${key}`).not.toBe('')
        expect(placeholders(t(key)), `${lang}.${key}`).toEqual(placeholders(en(key)))
      }
    }
  })

  it('page titles and notifications carry the other languages', () => {
    expect(titles('appName')).toMatchObject({ de: 'Freigaben', pl: 'Zatwierdzenia', nb: 'Godkjenninger' })
    expect(textFor('de')('notifyAsk', { name: 'Ada', title: 'Urlaub' })).toBe('Ada bittet dich um Freigabe: Urlaub')
  })
})
