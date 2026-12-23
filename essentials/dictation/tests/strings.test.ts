import { describe, expect, it } from 'vitest'
import { dictionaries, errorText, languageOf, type Key } from '../src/strings'

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('strings', () => {
  it.each(['de', 'pl', 'nb'] as const)('%s fills every text with the placeholders of the English one', (language) => {
    for (const key of Object.keys(dictionaries.en) as Key[]) {
      expect(dictionaries[language][key].trim(), key).not.toBe('')
      expect(placeholders(dictionaries[language][key]), key).toEqual(placeholders(dictionaries.en[key]))
    }
  })

  it('reads Norwegian from every tag it goes by, and falls back to English', () => {
    expect(['nb-NO', 'no', 'nn', 'pl-PL', 'fr'].map(languageOf)).toEqual(['nb', 'nb', 'nb', 'pl', 'en'])
  })

  it('says a refusal in the person’s language, never in the server’s words', () => {
    const t = (key: Key) => dictionaries.de[key]
    expect(errorText({ code: 'duplicate', message: 'This word already exists' }, t)).toBe(dictionaries.de.err_duplicate)
    expect(errorText(new Error('boom'), t)).toBe(dictionaries.de.err_other)
  })
})
