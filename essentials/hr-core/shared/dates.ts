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

/** The same day `months` later; a day the target month lacks becomes its last day (31 January + 1 month = 28 or 29 February, as § 188 BGB counts). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  return dateOf(year, month, Math.min(d, daysInMonth(year, month)))
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

export function endOfMonth(date: string): string {
  const [y, m] = date.split('-').map(Number) as [number, number]
  return dateOf(y, m, daysInMonth(y, m))
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

export function dateOf(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** The day `now` falls on in a time zone (shared/zones.ts says which). */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
    const out = `${get('year')}-${get('month')}-${get('day')}`
    return isDate(out) ? out : now.toISOString().slice(0, 10)
  } catch {
    return now.toISOString().slice(0, 10)
  }
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/** The entry of a dated series in effect on `date`: the latest one starting on or before it that has not ended. */
export function inEffect<T extends { validFrom: string; validTo?: string | null }>(entries: readonly T[], date: string): T | null {
  let best: T | null = null
  for (const e of entries) {
    if (e.validFrom > date) continue
    if (e.validTo && e.validTo < date) continue
    if (!best || e.validFrom > best.validFrom) best = e
  }
  return best
}

/** A date as people of a language read it in a notice (OPEN-229); formatted in UTC, so no time zone moves the day. */
export function dateIn(lang: string, date: string): string {
  try {
    return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
  } catch {
    return date
  }
}
