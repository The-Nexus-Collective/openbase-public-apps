import { describe, expect, it, vi } from 'vitest'
import { languageOf, textFor, titles, useT } from '../src/i18n'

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
    expect(titles('settings')).toEqual({ de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger', no: 'Innstillinger', nn: 'Innstillinger' })
  })

  it.each([
    ['pl-PL', 'Pokaż jeszcze 3', 'pl-PL'],
    ['no', 'Vis 3 til', 'no'],
    ['fr-FR', 'Show 3 more', 'fr-FR'],
    [undefined, 'Show 3 more', 'en-GB'],
  ])('a person reading %s sees %s and dates formatted for %s', (locale, text, formatting) => {
    shell.locale = locale
    const { t, locale: used } = useT()
    expect(t('showMore', { n: 3 })).toBe(text)
    expect(used).toBe(formatting)
  })
})

describe('filling in a text', () => {
  it('puts names in as they are written, once', () => {
    expect(textFor('en')('importSkipped', { n: 2, names: 'A$$B, {n}' })).toBe('2 skipped: A$$B, {n}')
  })

  it('leaves a name that was not given as it is written', () => {
    expect(textFor('en')('importSkipped', { n: 2 })).toBe('2 skipped: {names}')
  })

  it('gives the text as it is when there is nothing to fill in', () => {
    expect(textFor('en')('contactsCount')).toBe('Contacts ({n})')
  })
})
