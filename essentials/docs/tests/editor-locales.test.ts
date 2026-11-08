import { describe, expect, it } from 'vitest'
import en from '@betteroffice/docx-i18n/en'
import de from '../src/canvas/locales/de'
import nb from '../src/canvas/locales/nb'
import pl from '../src/canvas/locales/pl'

// The installed @betteroffice/docx-i18n leaves strings out (null falls back to English) and has no
// Norwegian, so the app carries complete translations of the editor: every English key, nothing
// extra, the same placeholders.

type Strings = { [key: string]: unknown }

function flatten(strings: Strings, prefix = '', out = new Map<string, unknown>()): Map<string, unknown> {
  for (const [key, value] of Object.entries(strings)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object') flatten(value as Strings, path, out)
    else if (path !== '_lang') out.set(path, value)
  }
  return out
}

/** `{name}` and the argument of `{count, plural, …}`; the ICU branches differ by language. */
const placeholders = (text: string) => [...new Set([...text.matchAll(/\{(\w+)[},]/g)].map((m) => m[1]))].sort().join(',')

describe('editor translations', () => {
  const english = flatten(en as Strings)
  for (const [lang, strings] of Object.entries({ de, nb, pl })) {
    it(`${lang} translates every editor string with its placeholders`, () => {
      const have = flatten(strings as Strings)
      const problems: string[] = []
      for (const [key, text] of english) {
        const own = have.get(key)
        if (typeof own !== 'string' || !own) problems.push(`${key} is missing`)
        else if (placeholders(own) !== placeholders(String(text))) problems.push(`${key} has {${placeholders(own)}}, English has {${placeholders(String(text))}}`)
      }
      for (const key of have.keys()) if (!english.has(key)) problems.push(`${key} is not an editor string`)
      expect(problems).toEqual([])
    })
  }
})
