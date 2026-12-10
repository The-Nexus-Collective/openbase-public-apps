import { languageChain } from '@openbase/app-sdk'

/**
 * What a request says, in each reader's language (OPEN-226): the calling app's words per language (`titles`, a
 * line's `labels`), and the values Approvals formats for the reader (`period`, a line's `format`). The calling
 * app knows its words but not who reads them; Approvals knows the reader but not the app's words.
 */

/** Text per language tag, as the calling app sent it. */
export type Texts = Readonly<Record<string, string>>
export type Period = { from: string; to: string }
export const LINE_FORMATS = ['text', 'date', 'number'] as const
export type LineFormat = (typeof LINE_FORMATS)[number]
export type Line = { label: string; value: string; labels?: Texts; format?: LineFormat }

const DAY = /^\d{4}-\d{2}-\d{2}$/

export function formatDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return ''
  const d = iso.length === 10 ? new Date(`${iso}T12:00:00Z`) : new Date(iso)
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', ...(iso.length === 10 ? { timeZone: 'UTC' } : {}) }).format(d)
}

/** A moment as the reader writes a date and a time, in the reader's own time zone. */
export function formatDateTime(iso: string | null | undefined, locale: string): string {
  if (!iso) return ''
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
}

export function formatNumber(n: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n)
}

/** The calling app's text for a language: its own, a shorter form or another region of it, else `fallback`. */
export function textIn(texts: unknown, language: string, fallback: string): string {
  if (!texts || typeof texts !== 'object' || Array.isArray(texts)) return fallback
  const given = texts as Record<string, unknown>
  const tags = Object.keys(given).filter((k) => typeof given[k] === 'string' && (given[k] as string).trim())
  if (!tags.length) return fallback
  const chain = languageChain(language, tags, { source: tags[0]! })
  const tag = chain.find((t) => t.split('-')[0]!.toLowerCase() === language.split('-')[0]!.toLowerCase())
  return tag ? (given[tag] as string) : fallback
}

export function periodIn(period: unknown, language: string): string {
  if (!period || typeof period !== 'object') return ''
  const { from, to } = period as Partial<Period>
  if (typeof from !== 'string' || !DAY.test(from)) return ''
  if (typeof to !== 'string' || !DAY.test(to) || to === from) return formatDate(from, language)
  return `${formatDate(from, language)} – ${formatDate(to, language)}`
}

/** A request's title for a reader: the app's words in the reader's language, with the period as the reader writes dates. */
export function titleIn(req: { title: string; titles?: unknown; period?: unknown }, language: string): string {
  const words = textIn(req.titles, language, req.title)
  const period = periodIn(req.period, language)
  return period ? `${words}: ${period}` : words
}

/** A summary line for a reader: the label in their language, a date or number as they write it. */
export function lineIn(line: Line, language: string): { label: string; value: string } {
  const label = textIn(line.labels, language, line.label)
  if (line.format === 'date' && DAY.test(line.value)) return { label, value: formatDate(line.value, language) }
  const n = Number(line.value)
  if (line.format === 'number' && line.value.trim() !== '' && Number.isFinite(n)) return { label, value: formatNumber(n, language) }
  return { label, value: line.value }
}

/** The lines a request keeps, read leniently: anything without a label is dropped. */
export function linesOf(raw: unknown): Line[] {
  return Array.isArray(raw) ? (raw as Line[]).filter((l) => l && typeof l.label === 'string') : []
}
