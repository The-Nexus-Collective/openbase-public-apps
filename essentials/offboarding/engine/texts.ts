// Shared by Onboarding and Offboarding (O1): this folder is identical in both apps, checked by scripts/essentials/engine-copies.mjs.
import type { Texts } from './types'

/** The text in `locale`, else English, else the first one written; empty when none is. */
export function textFor(texts: Texts | null | undefined, locale: string): string {
  if (!texts) return ''
  return texts[locale] || texts.en || Object.values(texts).find((t) => !!t) || ''
}

/** The locales of `locales` a text is still missing in. */
export function missingLocales(texts: Texts | null | undefined, locales: readonly string[]): string[] {
  return locales.filter((l) => !texts?.[l]?.trim())
}

const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9.]*)\s*\}\}/g

/** The placeholders a text uses, e.g. `{{firstName}}` → `firstName`. */
export function placeholdersOf(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1] as string))]
}

/**
 * The text with its placeholders filled from `values` (§3). A placeholder without
 * a value becomes empty: a mail never shows `{{…}}` to the person reading it.
 */
export function fillPlaceholders(text: string, values: Record<string, string | number | null | undefined>): string {
  return text.replace(PLACEHOLDER, (_m, name: string) => {
    const v = values[name]
    return v === null || v === undefined ? '' : String(v)
  })
}
