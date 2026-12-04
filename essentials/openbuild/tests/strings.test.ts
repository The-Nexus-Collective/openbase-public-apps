import { describe, expect, it } from 'vitest'
import { LANGUAGES, stringsFor } from '../src/strings'

describe('strings', () => {
  it('says everything in every language', () => {
    const keys = Object.keys(stringsFor('en')).sort()
    for (const lang of LANGUAGES) {
      const t = stringsFor(lang)
      expect(Object.keys(t).sort()).toEqual(keys)
      for (const key of keys) expect(t[key as keyof typeof t].trim(), `${lang}.${key}`).not.toBe('')
    }
  })

  it('reads Norwegian and regional locales', () => {
    expect(stringsFor('no').get).toBe(stringsFor('nb').get)
    expect(stringsFor('de-AT').get).toBe(stringsFor('de').get)
    expect(stringsFor('fr').get).toBe(stringsFor('en').get)
  })
})
