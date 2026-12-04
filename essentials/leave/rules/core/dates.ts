// Shared by Leave, Time and Payroll data: this folder is identical in the three apps, checked by scripts/essentials/rules-core.mjs.
import type { Day, Span } from './types'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const MS = 86_400_000

/** Whether `s` is a real calendar day `YYYY-MM-DD`. */
export function isDay(s: unknown): s is Day {
  if (typeof s !== 'string' || !DAY.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

const utc = (day: Day) => Date.parse(`${day}T00:00:00Z`)
const fromUtc = (ms: number): Day => new Date(ms).toISOString().slice(0, 10)

export function addDays(day: Day, n: number): Day {
  return fromUtc(utc(day) + n * MS)
}

/** Days from `a` to `b`: 0 for the same day, negative when `b` is earlier. */
export function daysBetween(a: Day, b: Day): number {
  return Math.round((utc(b) - utc(a)) / MS)
}

/** Calendar days of a span, both ends counted. */
export function spanDays(span: Span): number {
  return daysBetween(span.from, span.to) + 1
}

export function yearOf(day: Day): number {
  return Number(day.slice(0, 4))
}

export function monthOf(day: Day): number {
  return Number(day.slice(5, 7))
}

const pad = (n: number, len = 2) => String(n).padStart(len, '0')

/** The day `MM-DD` falls on in `year`; 29 February becomes 28 February outside leap years. */
export function onMonthDay(monthDay: string, year: number): Day {
  const [m, d] = monthDay.split('-').map(Number) as [number, number]
  const last = lastOfMonth(`${pad(year, 4)}-${pad(m)}-01`)
  return `${pad(year, 4)}-${pad(m)}-${pad(Math.min(d, Number(last.slice(8))))}`
}

export function firstOfMonth(day: Day): Day {
  return `${day.slice(0, 7)}-01`
}

export function lastOfMonth(day: Day): Day {
  const y = yearOf(day)
  const m = monthOf(day)
  return addDays(m === 12 ? `${pad(y + 1, 4)}-01-01` : `${pad(y, 4)}-${pad(m + 1)}-01`, -1)
}

export function addMonths(day: Day, n: number): Day {
  const total = yearOf(day) * 12 + monthOf(day) - 1 + n
  const y = Math.floor(total / 12)
  const m = (total % 12) + 1
  const first = `${pad(y, 4)}-${pad(m)}-01`
  const last = Number(lastOfMonth(first).slice(8))
  return `${pad(y, 4)}-${pad(m)}-${pad(Math.min(Number(day.slice(8)), last))}`
}

export function addYears(day: Day, n: number): Day {
  return addMonths(day, n * 12)
}

/** ISO weekday: 1 Monday … 7 Sunday. */
export function weekday(day: Day): number {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay()
  return w === 0 ? 7 : w
}

export const minDay = (a: Day, b: Day): Day => (a <= b ? a : b)
export const maxDay = (a: Day, b: Day): Day => (a >= b ? a : b)

/** The days both spans share, or null. */
export function intersect(a: Span, b: Span): Span | null {
  const from = maxDay(a.from, b.from)
  const to = minDay(a.to, b.to)
  return from <= to ? { from, to } : null
}

export function overlaps(a: Span, b: Span): boolean {
  return a.from <= b.to && b.from <= a.to
}

/** Every day of a span, in order. */
export function eachDay(span: Span): Day[] {
  const out: Day[] = []
  for (let d = span.from; d <= span.to; d = addDays(d, 1)) out.push(d)
  return out
}

/** Calendar months a span covers completely, e.g. 1 March to 31 May is 3. */
export function fullMonths(span: Span): number {
  let n = 0
  for (let m = firstOfMonth(span.from); m <= span.to; m = addMonths(m, 1)) {
    if (m >= span.from && lastOfMonth(m) <= span.to) n++
  }
  return n
}

/** Calendar months a span touches, a started month counting as one. */
export function startedMonths(span: Span): number {
  return (yearOf(span.to) - yearOf(span.from)) * 12 + monthOf(span.to) - monthOf(span.from) + 1
}

/** The span of a year that starts on `MM-DD` of `year`. */
export function yearSpan(year: number, yearStart = '01-01'): Span {
  const from = onMonthDay(yearStart, year)
  return { from, to: addDays(onMonthDay(yearStart, year + 1), -1) }
}

/** Rounds to `places` decimals without binary drift (0.1 + 0.2 stays 0.3). */
export function round(n: number, places = 4): number {
  const f = 10 ** places
  return Math.round((n + Number.EPSILON) * f) / f
}
