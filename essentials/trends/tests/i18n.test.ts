import { describe, expect, it } from 'vitest'
import { NOTICES } from '../server/notices'
import { REFUSALS, RUN_NOTES } from '../shared/trends'
import { codeText, KEYS, LANGUAGES, textFor } from '../src/i18n'
import { errorText } from '../src/ui'

const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

const MISSING_CODES = ['no_topic', 'youtube_key', 'apify_token', ...['youtube', 'apify'].flatMap((p) => ['pending', 'rejected', 'missing'].map((s) => `${p}_origin_${s}`))]

describe('strings', () => {
  it('fills every text in every language, with the same slots as English', () => {
    for (const [lang, dict] of Object.entries(LANGUAGES)) {
      for (const key of KEYS) {
        expect(dict[key]?.trim(), `${lang}.${key}`).toBeTruthy()
        expect(slots(dict[key]), `${lang}.${key}`).toEqual(slots(LANGUAGES.en[key]))
      }
    }
  })

  it('puts every missing source and every run note into words', () => {
    for (const lang of Object.keys(LANGUAGES)) {
      const t = textFor(lang)
      for (const code of MISSING_CODES) expect(codeText(t, 'missing_', code), `${lang} missing_${code}`).toBeTruthy()
      for (const code of RUN_NOTES) expect(codeText(t, 'note_', code), `${lang} note_${code}`).toBeTruthy()
    }
    expect(codeText(textFor('en'), 'note_', 'not_a_note')).toBeNull()
  })

  it('puts every refusal of the app into words in every language, and anything else as the general failure', () => {
    for (const lang of Object.keys(LANGUAGES)) {
      const t = textFor(lang)
      for (const code of REFUSALS) expect(codeText(t, 'refusal_', code), `${lang} refusal_${code}`).toBeTruthy()
    }
    const de = textFor('de')
    expect(errorText({ status: 400, code: 'topic_paused', message: 'The topic is paused; resume it first.' }, de)).toBe(LANGUAGES.de.refusal_topic_paused)
    expect(errorText({ status: 400, code: 'invalid_input', message: 'Invalid input', issues: ['url: required'] }, de)).toBe(LANGUAGES.de.failed)
    expect(errorText(new Error('network down'), textFor('pl'))).toBe(LANGUAGES.pl.failed)
  })

  it('falls back to English for a language it does not speak and fills slots once', () => {
    expect(textFor('fr-FR')('timesUsual', { n: 3 })).toBe('3× usual')
    expect(textFor('de-DE')('views', { n: '{n}' })).toBe('{n} Aufrufe')
  })

  it('tells reviewers about new ideas in every language, with plural forms', () => {
    expect(NOTICES('Meal prep', 1).en.title).toBe('1 new idea for Meal prep')
    expect(NOTICES('Meal prep', 3).pl.title).toBe('3 nowe pomysły: Meal prep')
    expect(NOTICES('Meal prep', 5).pl.title).toBe('5 nowych pomysłów: Meal prep')
    expect(NOTICES('Meal prep', 22).pl.title).toBe('22 nowe pomysły: Meal prep')
    for (const notice of Object.values(NOTICES('x', 2))) expect(notice.body.length).toBeGreaterThan(10)
  })
})
