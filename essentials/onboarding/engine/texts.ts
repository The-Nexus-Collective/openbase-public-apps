// Shared by Onboarding and Offboarding (O1): this folder is identical in both apps, checked by scripts/essentials/engine-copies.mjs.
import { ANSWER_ITEM_TYPES, type Answers, type Item, type Texts } from './types'

/** The text in `locale`, else English, else the first one written; empty when none is. */
export function textFor(texts: Texts | null | undefined, locale: string): string {
  if (!texts) return ''
  return texts[locale] || texts.en || Object.values(texts).find((t) => !!t) || ''
}

/** The locales of `locales` a text is still missing in. */
export function missingLocales(texts: Texts | null | undefined, locales: readonly string[]): string[] {
  return locales.filter((l) => !texts?.[l]?.trim())
}

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*\}\}/g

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

/** Whether `placeholder` names an answer, `<step key>.<item key>`, of an item of `steps` a mail may show. */
export function isAnswerPlaceholder(placeholder: string, steps: readonly { key: string; items: readonly Item[] }[]): boolean {
  const dot = placeholder.indexOf('.')
  if (dot < 1) return false
  const step = steps.find((s) => s.key === placeholder.slice(0, dot))
  const item = step?.items.find((i) => i.key === placeholder.slice(dot + 1))
  return !!item && (ANSWER_ITEM_TYPES as readonly string[]).includes(item.type)
}

/**
 * The answers of a run's steps a mail may show, as `{ '<step key>.<item key>': text }`: a choice as its label in
 * `locale`, a date as `YYYY-MM-DD` for the app to write in the reader's language, nothing for an unanswered item.
 */
export function answerValues(steps: readonly { key: string; items: readonly Item[]; answers?: Answers | null }[], locale: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const s of steps) {
    for (const item of s.items) {
      const v = s.answers?.[item.key]
      if (typeof v !== 'string' || !v || !(ANSWER_ITEM_TYPES as readonly string[]).includes(item.type)) continue
      out[`${s.key}.${item.key}`] = item.type === 'choice' ? textFor(item.options?.find((o) => o.key === v)?.label, locale) || v : v
    }
  }
  return out
}
