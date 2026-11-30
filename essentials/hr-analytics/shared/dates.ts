/** Calendar days as `YYYY-MM-DD`, compared as text; all arithmetic in UTC so no time zone shifts a day. */

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export function isDate(value: unknown): value is string {
  return typeof value === 'string' && ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function dateOf(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** The same day `months` later; a day the target month lacks becomes its last day. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  return dateOf(year, month, Math.min(d, daysInMonth(year, month)))
}

export function startOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`
}

export function endOfMonth(date: string): string {
  const [y, m] = date.split('-').map(Number) as [number, number]
  return dateOf(y, m, daysInMonth(y, m))
}

/** The months from the one holding `from` to the one holding `until`, as `YYYY-MM`. */
export function monthsBetween(from: string, until: string): string[] {
  const out: string[] = []
  for (let m = startOfMonth(from); m <= until && out.length < 600; m = addMonths(m, 1)) out.push(m.slice(0, 7))
  return out
}

/** Whole years from `from` to `on`, with a decimal, e.g. 2.5. */
export function yearsBetween(from: string, on: string): number {
  if (on < from) return 0
  const days = (Date.parse(`${on}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000
  return days / 365.25
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}
