/**
 * A table as a CSV file a spreadsheet opens as it is, in the reader's language. The HR apps each carry this file and
 * tests/table-csv.test.ts as identical copies (scripts/essentials/shared-copies.mjs): an Essential publishes only its
 * own folder, so they cannot share a package. Change it in every copy in one pull request.
 */

/** A day as `YYYY-MM-DD`, written the way the reader's language writes dates. */
export type CsvDay = { day: string }
export type CsvValue = string | number | CsvDay | null | undefined
export type CsvColumn<R> = { header: string; value: (row: R) => CsvValue }

/**
 * How cells are written. With a language, numbers and days follow it; with `locale: null` they stay as programs read
 * them (`1234.5`, `2026-12-10`), for a file whose format is documented for another program.
 */
export type CsvFormat = { separator: ',' | ';'; locale: string | null }

export const CSV_TYPE = 'text/csv;charset=utf-8'

// A language the runtime does not know falls back to the runtime's own, never to one named here.
const known = (locale: string): string | undefined => {
  try {
    return Intl.getCanonicalLocales(locale)[0]
  } catch {
    return undefined
  }
}

/** A semicolon where the language writes 1,5 and a comma where it writes 1.5: what a spreadsheet in that language splits on. */
export function csvFormat(locale: string): CsvFormat {
  const decimal = new Intl.NumberFormat(known(locale)).formatToParts(1.5).find((p) => p.type === 'decimal')?.value
  return { separator: decimal === ',' ? ';' : ',', locale }
}

const FORMULA = /^[=+\-@\t\r]/
// A plain number with a sign, maybe a percent ("-2,5 %", "+7.1"): nothing a spreadsheet runs, so it keeps its sign.
// Not "-2+3+cmd|…" (it holds an operator) nor "+49 30 1234" (a plain space): those stay text.
const SIGNED_NUMBER = /^[+-]\d[\d.,\u00a0\u202f']*(\s?%)?$/

const text = (v: CsvValue, locale: string | null): string => {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return !Number.isFinite(v) ? '' : locale === null ? String(v) : new Intl.NumberFormat(known(locale), { useGrouping: false, maximumFractionDigits: 6 }).format(v)
  if (typeof v === 'string') return v
  const at = /^\d{4}-\d{2}-\d{2}$/.test(v.day) ? new Date(`${v.day}T00:00:00Z`) : null
  if (!at || Number.isNaN(at.getTime()) || locale === null) return v.day
  return new Intl.DateTimeFormat(known(locale), { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' }).format(at)
}

/** One cell: a text a spreadsheet would run as a formula gets a leading apostrophe; quoted when it holds the separator, a quote or a line break. */
export function csvCell(v: CsvValue, format: CsvFormat): string {
  const raw = text(v, format.locale)
  const safe = typeof v !== 'number' && FORMULA.test(raw) && !SIGNED_NUMBER.test(raw) ? `'${raw}` : raw
  return safe.includes(format.separator) || /["\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Rows as a file: UTF-8 with a byte order mark, so spreadsheets read umlauts and Polish letters, and CRLF line ends. */
export function toCsv(rows: readonly (readonly CsvValue[])[], format: CsvFormat): string {
  return `\ufeff${rows.map((r) => r.map((v) => csvCell(v, format)).join(format.separator)).join('\r\n')}\r\n`
}

/** A table with a header row, in the reader's language. */
export function tableCsv<R>(columns: readonly CsvColumn<R>[], rows: readonly R[], locale: string): string {
  return toCsv([columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r)))], csvFormat(locale))
}

/** A file name from parts in the reader's language, e.g. "People, 10.12.2026.csv"; characters a file system refuses become a dash. */
export function csvFileName(...parts: readonly (string | null | undefined)[]): string {
  const base = parts.filter((p) => p && p.trim()).join(', ').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim().slice(0, 180)
  return `${base || '-'}.csv`
}

/** A day for a file name, as the reader's language writes it. */
export function csvDayName(day: string, locale: string): string {
  return text({ day }, locale).replace(/\//g, '-')
}
