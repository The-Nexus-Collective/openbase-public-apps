import { describe, expect, it, vi } from 'vitest'
import { languageOf, titles, useT } from '../src/i18n'

const shell = vi.hoisted(() => ({ locale: undefined as string | undefined }))
vi.mock('@openbase/app-sdk/ui', () => ({ useShellContext: () => shell }))

describe('i18n', () => {
  it.each([
    ['de-DE', 'de'],
    ['de-AT', 'de'],
    ['pl', 'pl'],
    ['pl-PL', 'pl'],
    ['nb_NO', 'nb'],
    ['no', 'nb'],
    ['nn-NO', 'nb'],
    ['en-GB', 'en'],
    ['fr-FR', 'en'],
    ['', 'en'],
    [null, 'en'],
    [undefined, 'en'],
  ])('the locale %s shows the app in %s', (locale, language) => {
    expect(languageOf(locale)).toBe(language)
  })

  it('page titles carry every other language, Norwegian under each of its tags', () => {
    expect(titles('inbox')).toEqual({ de: 'Posteingang', pl: 'Odebrane', nb: 'Innboks', no: 'Innboks', nn: 'Innboks' })
  })

  it.each([
    ['pl-PL', 'Odpowiedz', 'pl', 'pl-PL'],
    ['no', 'Svar', 'nb', 'no'],
    ['fr-FR', 'Reply', 'en', 'fr-FR'],
    [undefined, 'Reply', 'en', 'en-GB'],
  ])('a person reading %s sees %s, books calendar entries in %s and gets dates for %s', (locale, text, lang, formatting) => {
    shell.locale = locale
    const i18n = useT()
    expect(i18n.t('reply')).toBe(text)
    expect(i18n.lang).toBe(lang)
    expect(i18n.locale).toBe(formatting)
  })

  it.each(['de', 'pl', 'nb'])('every %s text that takes a number or a name keeps its place for it', (locale) => {
    const keys = ['position', 'toWho', 'stops', 'nights', 'hoursMinutes', 'minutesOnly', 'olderMessages'] as const
    shell.locale = 'en'
    const english = useT()
    shell.locale = locale
    const i18n = useT()
    for (const key of keys) {
      const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort()
      expect(slots(i18n.t(key)), key).toEqual(slots(english.t(key)))
    }
  })
})
