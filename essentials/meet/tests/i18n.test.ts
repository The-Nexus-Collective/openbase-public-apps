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
    expect(titles('recordings')).toEqual({ de: 'Aufnahmen', pl: 'Nagrania', nb: 'Opptak', no: 'Opptak', nn: 'Opptak' })
  })

  it.each([
    ['pl-PL', 'Ann i Bo są na tym spotkaniu', 'pl-PL'],
    ['no', 'Ann og Bo er i dette møtet', 'no'],
    [undefined, 'Ann and Bo are in this meeting', 'en-GB'],
  ])('a person reading %s sees %s and dates formatted for %s', (locale, text, formatting) => {
    shell.locale = locale
    const { t, locale: used } = useT()
    expect(t('twoHere', { a: 'Ann', b: 'Bo' })).toBe(text)
    expect(used).toBe(formatting)
  })
})

describe('filling in a text', () => {
  it('puts names in as they are written, once', () => {
    expect(textFor('en')('twoHere', { a: 'Ann {b}', b: '$& Bo' })).toBe('Ann {b} and $& Bo are in this meeting')
  })

  it('leaves a name that was not given as it is written', () => {
    expect(textFor('en')('twoHere', { a: 'Ann' })).toBe('Ann and {b} are in this meeting')
  })

  it('gives the text as it is when there is nothing to fill in', () => {
    expect(textFor('en')('twoHere')).toBe('{a} and {b} are in this meeting')
  })
})
