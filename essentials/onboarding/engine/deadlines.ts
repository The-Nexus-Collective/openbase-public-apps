// Shared by Onboarding and Offboarding (O1): this folder is identical in both apps, checked by scripts/essentials/engine-copies.mjs.
import type { Day, Deadline, RunStep } from './types'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const MS = 86_400_000
const utc = (day: Day) => Date.parse(`${day}T00:00:00Z`)
const fromUtc = (ms: number): Day => new Date(ms).toISOString().slice(0, 10)

export function isDay(s: unknown): s is Day {
  if (typeof s !== 'string' || !DAY.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

export function addDays(day: Day, n: number): Day {
  return fromUtc(utc(day) + n * MS)
}

/** Days from `a` to `b`: 0 for the same day, negative when `b` is earlier. */
export function daysBetween(a: Day, b: Day): number {
  return Math.round((utc(b) - utc(a)) / MS)
}

/** `n` months later (or earlier); the 31st becomes the month's last day where it has none. */
export function addMonths(day: Day, n: number): Day {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const total = y * 12 + (m - 1) + n
  const year = Math.floor(total / 12)
  const month = total - year * 12 + 1
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}

/** Monday to Friday, unless the day is one of the `holidays` the app passes (from HR Core's calendar). */
export function isWorkingDay(day: Day, holidays: ReadonlySet<Day> = new Set()): boolean {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return weekday !== 0 && weekday !== 6 && !holidays.has(day)
}

/** The day itself when it is a working day, else the next one. */
export function nextWorkingDay(day: Day, holidays: ReadonlySet<Day> = new Set()): Day {
  let d = day
  for (let i = 0; i < 366 && !isWorkingDay(d, holidays); i++) d = addDays(d, 1)
  return d
}

/** `n` working days after `day` (before it when negative); 0 keeps the day as it is. */
export function addWorkingDays(day: Day, n: number, holidays: ReadonlySet<Day> = new Set()): Day {
  let d = day
  const step = n < 0 ? -1 : 1
  for (let left = Math.abs(n); left > 0; ) {
    d = addDays(d, step)
    if (isWorkingDay(d, holidays)) left--
  }
  return d
}

/** The anchors of a run by name, e.g. `{ start: '2027-01-04', firstWork: '2027-01-04' }`. Null while unknown. */
export type Anchors = Record<string, Day | null | undefined>

/** The day a deadline falls on, or null while its anchor is unknown. */
export function dueDate(deadline: Deadline, anchors: Anchors, holidays: ReadonlySet<Day> = new Set()): Day | null {
  if ('fixed' in deadline) return isDay(deadline.fixed) ? deadline.fixed : null
  const from = anchors[deadline.anchor]
  if (!isDay(from)) return null
  switch (deadline.unit) {
    case 'days':
      return addDays(from, deadline.offset)
    case 'weeks':
      return addDays(from, deadline.offset * 7)
    case 'months':
      return addMonths(from, deadline.offset)
    case 'workingDays':
      return addWorkingDays(from, deadline.offset, holidays)
  }
}

/**
 * The due days of a run's steps after its anchors moved (O8): open steps follow,
 * done and skipped steps keep theirs. Answers the steps whose day changed.
 */
export function moveDeadlines(steps: readonly RunStep[], anchors: Anchors, holidays: ReadonlySet<Day> = new Set()): { key: string; from: Day | null; to: Day | null }[] {
  const moved: { key: string; from: Day | null; to: Day | null }[] = []
  for (const step of steps) {
    if (step.state !== 'open') continue
    const to = dueDate(step.deadline, anchors, holidays)
    if (to !== step.due) moved.push({ key: step.key, from: step.due, to })
  }
  return moved
}
