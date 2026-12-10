/**
 * DST-safe IANA time-zone helpers derived from Intl.DateTimeFormat,
 * adapted from essentials/calendar/server/tz.ts without extra dependencies.
 */

export type Wall = { year: number; month: number; day: number; hour: number; minute: number; second: number }

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatters.get(timeZone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    formatters.set(timeZone, fmt)
  }
  return fmt
}

export function validZone(timeZone: string | null | undefined): boolean {
  if (!timeZone || typeof timeZone !== 'string') return false
  try {
    formatter(timeZone)
    return true
  } catch {
    return false
  }
}

export function safeZone(timeZone: string | null | undefined, fallback = 'UTC'): string {
  return validZone(timeZone) ? (timeZone as string) : fallback
}

export function wallOf(instant: Date, timeZone: string): Wall {
  const parts: Record<string, number> = {}
  for (const p of formatter(timeZone).formatToParts(instant)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value)
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour! % 24,
    minute: parts.minute!,
    second: parts.second!,
  }
}

/** Minutes the zone is ahead of UTC at the instant. */
export function offsetAt(instant: Date, timeZone: string): number {
  const w = wallOf(instant, timeZone)
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000)
}

/**
 * The UTC instant a wall-clock time stands for in `timeZone`.
 * A wall-clock time skipped by a spring-forward transition moves forward.
 */
export function instantOf(w: Wall, timeZone: string): Date {
  const guess = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
  const first = guess - offsetAt(new Date(guess), timeZone) * 60_000
  const second = guess - offsetAt(new Date(first), timeZone) * 60_000
  return new Date(second)
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

export function parseIsoDate(dateStr: string): { year: number; month: number; day: number } | null {
  const m = ISO_DATE.exec(dateStr)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() + 1 !== month || probe.getUTCDate() !== day) return null
  return { year, month, day }
}

const pad2 = (n: number) => String(n).padStart(2, '0')

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`
}

export function addCalendarDays(dateStr: string, days: number): string {
  const p = parseIsoDate(dateStr)
  if (!p) throw new Error(`Invalid ISO date: ${dateStr}`)
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days))
  return formatIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
}

/** Whole calendar days from `fromDate` to `toDate` (`toDate - fromDate`). */
export function diffCalendarDays(fromDate: string, toDate: string): number {
  const a = parseIsoDate(fromDate)
  const b = parseIsoDate(toDate)
  if (!a || !b) throw new Error('Invalid ISO date')
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000)
}

/** 0 = Sunday .. 6 = Saturday for a YYYY-MM-DD calendar date. */
export function weekdayOfDate(dateStr: string): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  const p = parseIsoDate(dateStr)
  if (!p) throw new Error(`Invalid ISO date: ${dateStr}`)
  return new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6
}

/** Local YYYY-MM-DD date of `instant` in `timeZone`. */
export function localDateOf(instant: Date, timeZone: string): string {
  const w = wallOf(instant, timeZone)
  return formatIsoDate(w.year, w.month, w.day)
}
