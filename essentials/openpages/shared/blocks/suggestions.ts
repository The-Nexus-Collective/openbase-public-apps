import type { Inline, StyledText, Styles } from './types'

export const SUGGEST_ADD = 'suggestAdd'
export const SUGGEST_DEL = 'suggestDel'
export const SUGGEST_FORMAT = 'suggestFormat'
export const SUGGEST_STYLES: readonly string[] = [SUGGEST_ADD, SUGGEST_DEL, SUGGEST_FORMAT]

export type Was = Record<string, string | boolean>
export type Suggested = { by: string; was?: Was }

const AUTHOR = /^[A-Za-z0-9_-]{1,64}$/
const STYLE = /^[A-Za-z][A-Za-z0-9_]{0,40}$/
const VALUE_MAX = 2_000

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function readSuggested(value: unknown): Suggested | null {
  if (typeof value !== 'string' || value.length > VALUE_MAX) return null
  let raw: unknown
  try {
    raw = JSON.parse(value)
  } catch {
    return null
  }
  if (!isRecord(raw) || typeof raw.by !== 'string' || !AUTHOR.test(raw.by)) return null
  if (raw.was === undefined) return { by: raw.by }
  if (!isRecord(raw.was)) return null
  const was: Was = {}
  for (const [key, v] of Object.entries(raw.was)) {
    if (!STYLE.test(key) || SUGGEST_STYLES.includes(key) || (typeof v !== 'string' && typeof v !== 'boolean')) return null
    was[key] = v
  }
  return Object.keys(was).length ? { by: raw.by, was } : null
}

export const suggestedValue = (s: Suggested): string => JSON.stringify(s.was ? { by: s.by, was: s.was } : { by: s.by })

const marked = (t: StyledText) => SUGGEST_STYLES.some((key) => key in t.styles)

export function hasSuggestions(items: Inline[]): boolean {
  return items.some((item) => (item.type === 'text' ? marked(item) : item.type === 'link' ? item.content.some(marked) : false))
}

function without(styles: Styles, keys: readonly string[]): Styles {
  return Object.fromEntries(Object.entries(styles).filter(([key]) => !keys.includes(key)))
}

function restored(styles: Styles, was: Was): Styles {
  const out = { ...styles }
  for (const [key, value] of Object.entries(was)) {
    if (value === false) delete out[key]
    else out[key] = value
  }
  return out
}

function pieces(items: Inline[], change: (t: StyledText) => StyledText | null): Inline[] {
  return items.flatMap((item): Inline[] => {
    if (item.type === 'text') {
      const t = change(item)
      return t ? [t] : []
    }
    if (item.type !== 'link') return [item]
    const content = item.content.flatMap((t) => {
      const kept = change(t)
      return kept ? [kept] : []
    })
    return content.length ? [{ ...item, content }] : []
  })
}

const sortedStyles = (styles: Styles): Styles => Object.fromEntries(Object.entries(styles).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
const sameStyles = (a: Styles, b: Styles) => JSON.stringify(sortedStyles(a)) === JSON.stringify(sortedStyles(b))

function joinTexts(list: StyledText[]): StyledText[] {
  const out: StyledText[] = []
  for (const t of list) {
    if (!t.text) continue
    const last = out.at(-1)
    if (last && sameStyles(last.styles, t.styles)) out[out.length - 1] = { ...last, text: last.text + t.text }
    else out.push({ type: 'text', text: t.text, styles: sortedStyles(t.styles) })
  }
  return out
}

export function tidy(items: Inline[]): Inline[] {
  const out: Inline[] = []
  for (const item of items) {
    if (item.type === 'link') {
      const content = joinTexts(item.content)
      if (content.length) out.push({ ...item, content })
      continue
    }
    const last = out.at(-1)
    if (item.type === 'text' && last?.type === 'text') out.splice(-1, 1, ...joinTexts([last, item]))
    else if (item.type !== 'text' || item.text) out.push(item.type === 'text' ? { ...item, styles: sortedStyles(item.styles) } : item)
  }
  return out
}

export const sameInline = (a: Inline[], b: Inline[]) => JSON.stringify(tidy(a)) === JSON.stringify(tidy(b))

export function rejectSuggestions(items: Inline[]): Inline[] {
  if (!hasSuggestions(items)) return items
  return tidy(
    pieces(items, (t) => {
      if (SUGGEST_ADD in t.styles) return null
      const format = readSuggested(t.styles[SUGGEST_FORMAT])
      const styles = without(t.styles, SUGGEST_STYLES)
      return { ...t, styles: format?.was ? restored(styles, format.was) : styles }
    }),
  )
}

function texts(items: Inline[]): StyledText[] {
  return items.flatMap((item) => (item.type === 'text' ? [item] : item.type === 'link' ? item.content : []))
}

function trail(items: Inline[], skip: string): string[] {
  const out: { sign: string; text: string }[] = []
  for (const t of texts(items)) {
    for (const key of SUGGEST_STYLES) {
      if (!(key in t.styles)) continue
      const said = readSuggested(t.styles[key])
      if (said?.by === skip) continue
      const sign = `${key}:${String(t.styles[key])}`
      const last = out.at(-1)
      if (last?.sign === sign) last.text += t.text
      else out.push({ sign, text: t.text })
    }
  }
  return out.map((entry) => `${entry.sign}|${entry.text}`)
}

const allRead = (items: Inline[]) => texts(items).every((t) => SUGGEST_STYLES.every((key) => !(key in t.styles) || readSuggested(t.styles[key]) !== null))

export function onlySuggests(before: Inline[], after: Inline[], author: string): boolean {
  if (!allRead(after)) return false
  if (!sameInline(rejectSuggestions(before), rejectSuggestions(after))) return false
  return JSON.stringify(trail(before, author)) === JSON.stringify(trail(after, author))
}
