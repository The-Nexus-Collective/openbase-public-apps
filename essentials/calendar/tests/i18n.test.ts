import { describe, expect, it, vi } from 'vitest'
import { hexToNavColor } from '../src/cal'
import { languageOf, textFor, titles, useT } from '../src/i18n'

const shell = vi.hoisted(() => ({ locale: undefined as string | undefined }))
vi.mock('@openbase/app-sdk/ui', () => ({ useShellContext: () => shell, usePageOnTop: () => true }))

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
    ['pl-PL', 'Jeszcze 3', 'pl-PL'],
    ['no', '3 til', 'no'],
    [undefined, '3 more', 'en'],
  ])('a person reading %s sees %s and dates formatted for %s', (locale, text, formatting) => {
    shell.locale = locale
    const { t, locale: used } = useT()
    expect(t('more', { n: 3 })).toBe(text)
    expect(used).toBe(formatting)
  })
})

describe('filling in a text', () => {
  it('puts names in as they are written, once', () => {
    expect(textFor('en')('monthlyOn', { nth: '{day}', day: '$$' })).toBe('Monthly on the {day} $$')
  })

  it('leaves a name that was not given as it is written', () => {
    expect(textFor('en')('monthlyOn', { nth: '2nd' })).toBe('Monthly on the 2nd {day}')
  })

  it('gives the text as it is when there is nothing to fill in', () => {
    expect(textFor('en')('more')).toBe('{n} more')
  })

  it('provides duration preset and conflict strings across en, de, pl, and nb', () => {
    for (const lang of ['en', 'de', 'pl', 'nb'] as const) {
      const t = textFor(lang)
      expect(t('durationLabel').length).toBeGreaterThan(0)
      expect(t('dur15m').length).toBeGreaterThan(0)
      expect(t('dur30m').length).toBeGreaterThan(0)
      expect(t('dur45m').length).toBeGreaterThan(0)
      expect(t('dur1h').length).toBeGreaterThan(0)
      expect(t('dur90m').length).toBeGreaterThan(0)
      expect(t('conflictCount', { n: 2 })).toContain('2')
    }
  })

  it('maps calendar palette hex colors to distinct NavAvatarColors', () => {
    expect(hexToNavColor('#039be5')).toBe('blue')
    expect(hexToNavColor('#0b8043')).toBe('green')
    expect(hexToNavColor('#f4511e')).toBe('orange')
    expect(hexToNavColor('#8e24aa')).toBe('violet')
    expect(hexToNavColor('#616161')).toBe('gray')
    expect(hexToNavColor(null)).toBe('blue')
  })
})
