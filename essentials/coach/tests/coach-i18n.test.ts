import { describe, expect, it, vi } from 'vitest'
import { COACH_TEXT, coachNotification } from '../server/types'
import { SURFACE_TITLES } from '../shared/surfaces'
import { COACH_KEYS, coachTextFor } from '../src/i18n'

vi.mock('@openbase/app-sdk/ui', () => ({ useShellContext: () => ({ locale: 'en' }) }))

const LANGUAGES = ['en', 'de', 'pl', 'nb'] as const
const slots = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('coach server & surface i18n', () => {
  it.each(LANGUAGES)('provides non-empty server strings and reportDone interpolation in %s', (lang) => {
    const bundle = COACH_TEXT[lang]
    const enKeys = Object.keys(COACH_TEXT.en).sort()
    expect(Object.keys(bundle).sort()).toEqual(enKeys)

    expect(bundle.reportDone('Quarterly Review')).toContain('Quarterly Review')
    for (const [key, value] of Object.entries(bundle)) {
      if (typeof value === 'string') {
        expect(value.trim(), `${lang}.${key}`).not.toBe('')
      }
    }
  })

  it('builds localized notifications in en/de/pl/nb and clips overly long titles', () => {
    const longTitle = 'A'.repeat(250)
    const n = coachNotification((l) => ({ title: COACH_TEXT[l].reportDone(longTitle), body: COACH_TEXT[l].reportDoneBody }))
    expect(n.title.length).toBeLessThanOrEqual(200)
    expect(n.translations.de.title.length).toBeLessThanOrEqual(200)
    expect(n.translations.pl.title.length).toBeLessThanOrEqual(200)
    expect(n.translations.nb.title.length).toBeLessThanOrEqual(200)
  })

  it.each(LANGUAGES)('provides non-empty surface titles in %s', (lang) => {
    expect(SURFACE_TITLES.meeting[lang].trim()).not.toBe('')
    expect(SURFACE_TITLES.nav[lang].trim()).not.toBe('')
  })
})

describe('coach UI texts', () => {
  it.each(['de', 'pl', 'nb'] as const)('%s fills in the same names as English in every text', (language) => {
    const en = coachTextFor('en')
    const other = coachTextFor(language)
    for (const key of COACH_KEYS) {
      expect(other(key).trim(), key).not.toBe('')
      expect(slots(other(key)), key).toEqual(slots(en(key)))
    }
  })
})
