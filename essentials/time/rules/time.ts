import { addDays, weekday, type Day, type Facts, type Finding, type Flag, type PackBase, type PlannedDay, type Span } from './core'

/**
 * Time's side of the country packs (country-rule-packs.md §2.3). A pack is
 * pure: it reads facts, values and settings and answers what should be true.
 *
 * Times are local wall-clock times of the employment's location,
 * `YYYY-MM-DDTHH:MM` without an offset: law speaks of "20:00 to 6:00" in the
 * place of work, so the core turns every instant into its local time before
 * it asks a pack. Lengths in minutes; hours as decimals.
 */
export type LocalTime = string

/** One recorded period of work; `breakMinutes` taken inside it. */
export type Entry = { id: string; start: LocalTime; end: LocalTime; breakMinutes: number }

/** A day the law counts work in: the workday of T4, or the Polish doba. */
export type Workday = { date: Day; start: LocalTime; end: LocalTime; entries: readonly string[]; workedMinutes: number; breakMinutes: number; parts: readonly Entry[] }

/** The minutes a stored workday counts, for checks whose window reaches back past the entries the core reads. */
export type WorkedDay = { date: Day; workedMinutes: number }

/** Absent hours of a day, from `absence@1.days`. */
export type AbsentDay = { date: Day; hours: number }

export type BreakRule = { afterMinutes: number; inclusive: boolean; minutes: number }
export type Breaks = {
  /** The rule code of the core's warning when a break is missing. */
  rule: string
  /** Who the warning goes to; the manager when not given. A break rule that follows from a flag goes to HR (T7). */
  to?: 'manager' | 'hr'
  /** The break a day of more than (or, `inclusive`, at least) `afterMinutes` of work needs in total. */
  rules: readonly BreakRule[]
  /** A shorter pause does not count as a break. */
  minPart: number
  /** Paid breaks count as working time: nothing is deducted or warned about. */
  paid: boolean
  /** Minutes the core may deduct when the legal entity turned deduction on; 0: never. */
  deductMax: number
}

export type OvertimeLine = { date: Day; hours: number; kind: string; supplement: number }
export type Overtime = {
  /** Target hours of the period. */
  norm: number
  worked: number
  lines: readonly OvertimeLine[]
  cap: { rule: string; used: number; limit: number; year: number } | null
  /** Hours off per overtime hour; null: the company's setting. */
  timeOff: { onRequest: number; byEmployer: number } | null
  findings: readonly Finding[]
}

/** A premium window of a day; `onlyIfStartedBefore` counts only work begun before that time. */
export type Window = { kind: string; start: LocalTime; end: LocalTime; onlyIfStartedBefore?: LocalTime }

/** Days or hours off the law owes for work on a day, and the span they are due in. */
export type Owed = { kind: string; because: Day; between: Span; rule: string; days?: number; hours?: number; otherwise?: { supplement: number } }

/** A value a legal entity may set for the pack, checked against the pack's room where it has one. */
export type Settable = { key: string; kind: 'number' | 'boolean' | 'time' | 'window' }

export type TimePack = PackBase & {
  /** Every rule code the pack can produce, each with a string in every language. */
  rules: readonly string[]
  /** The values a legal entity may set; nothing else is accepted. */
  settable: readonly Settable[]
  /** Whether hours must be recorded with start and end, or are only offered. */
  recording(input: { facts: Facts; on: Day }): 'start-end' | 'offered'
  /** Groups entries into the days the law counts in. */
  workdays(input: { facts: Facts; entries: readonly Entry[]; plan: readonly PlannedDay[] }): readonly Workday[]
  /** The break rules of a workday. */
  breaks(input: { facts: Facts; day: Workday }): Breaks
  /**
   * The first day the limits of a span read: the start of an average's
   * weeks, of the year a Sunday counts in, of a settlement period. The core
   * reads the entries of the two weeks before the span; from this day up to
   * them it passes the stored workdays as `earlier` to `limits`.
   */
  history?(input: { facts: Facts; days: readonly Workday[]; span: Span }): Day
  /**
   * Limits on working and rest time over a span. Warnings only. `earlier`:
   * the worked minutes of the days before `days`, back to `history`.
   * A finding falls on a day with work, the day the limit was passed, so it
   * stays on that day however the span around it is computed again.
   */
  limits(input: { facts: Facts; days: readonly Workday[]; plan: readonly PlannedDay[]; span: Span; earlier?: readonly WorkedDay[] }): readonly Finding[]
  /** The settlement period containing a day; null for a running account. */
  period(input: { facts: Facts; on: Day }): Span | null
  /** Overtime of a period (for a running account, of the month the core asks about); `usedThisYear` the overtime hours already counted against a yearly cap. */
  overtime(input: { facts: Facts; period: Span; days: readonly Workday[]; plan: readonly PlannedDay[]; absent: readonly AbsentDay[]; usedThisYear: number }): Overtime
  /** The premium windows of a day. */
  windows(input: { facts: Facts; on: Day; plan: PlannedDay; previous?: PlannedDay }): readonly Window[]
  /**
   * A duty to report an absence by a day of it, which the core's reminder of
   * a planned workday without time names; none where the law sets none.
   * `dayOfRun` counts the planned workdays without time in a row up to `on`
   * (1 on the first): the duty falls once per run, on its day (OPEN-237).
   */
  reportAbsence?(input: { facts: Facts; on: Day; dayOfRun: number }): { rule: string; byDay: number } | null
  /** Days or hours off the law owes for work in a span, and by when. */
  daysOff(input: { facts: Facts; days: readonly Workday[]; plan: readonly PlannedDay[]; span: Span }): readonly Owed[]
}

export const TIME_FUNCTIONS = ['recording', 'workdays', 'breaks', 'history', 'limits', 'period', 'overtime', 'windows', 'daysOff', 'reportAbsence', 'retention'] as const

// ---------------------------------------------------------------------------
// Local time arithmetic, shared by the packs
// ---------------------------------------------------------------------------

/** Minutes since 1970 of a local time, counted as if it were UTC: only differences matter. */
export const minutesOf = (t: LocalTime): number => Math.round(Date.parse(`${t.slice(0, 16)}:00Z`) / 60_000)

export const localAt = (day: Day, hhmm: string): LocalTime => `${day}T${hhmm}`

export const dayOf = (t: LocalTime): Day => t.slice(0, 10)

/** Minutes two local spans share. */
export function overlapMinutes(a: { start: LocalTime; end: LocalTime }, b: { start: LocalTime; end: LocalTime }): number {
  return Math.max(0, Math.min(minutesOf(a.end), minutesOf(b.end)) - Math.max(minutesOf(a.start), minutesOf(b.start)))
}

/** A window from `HH:MM` on a day to `HH:MM`, the next day when it ends before it starts. */
export function dailyWindow(day: Day, from: string, to: string): { start: LocalTime; end: LocalTime } {
  return { start: localAt(day, from), end: localAt(to <= from ? addDays(day, 1) : day, to) }
}

export const hours = (minutes: number): number => Math.round((minutes / 60) * 100) / 100

/** Minutes worked per day: the stored days before the entries, then the workdays of the entries. */
export function workedByDate(days: readonly Workday[], earlier: readonly WorkedDay[] = []): Map<Day, number> {
  const out = new Map<Day, number>()
  const first = days.map((d) => d.date).sort()[0]
  for (const e of earlier) if (!first || e.date < first) out.set(e.date, (out.get(e.date) ?? 0) + e.workedMinutes)
  for (const d of days) out.set(d.date, (out.get(d.date) ?? 0) + d.workedMinutes)
  return out
}

/** Minutes worked from `from` to `to`, both included. */
export function workedIn(worked: ReadonlyMap<Day, number>, from: Day, to: Day): number {
  let total = 0
  for (const [date, minutes] of worked) if (date >= from && date <= to) total += minutes
  return total
}

/** The day work from `from` to `to` first passes `limit` minutes in total; null while it stays within. */
export function dayPassing(worked: ReadonlyMap<Day, number>, from: Day, to: Day, limit: number): Day | null {
  let total = 0
  for (const date of [...worked.keys()].filter((d) => d >= from && d <= to).sort()) {
    total += worked.get(date) ?? 0
    if (total > limit) return date
  }
  return null
}

/** Minutes of the longest stretch without work from `from` to `to`, minutes of local time as `minutesOf` counts them. */
export function longestRest(days: readonly Workday[], from: number, to: number): number {
  const work = days
    .flatMap((d) => d.parts)
    .map((p) => ({ s: Math.max(from, minutesOf(p.start)), e: Math.min(to, minutesOf(p.end)) }))
    .filter((p) => p.e > p.s)
    .sort((a, b) => a.s - b.s)
  let longest = 0
  let at = from
  for (const p of work) {
    longest = Math.max(longest, p.s - at)
    at = Math.max(at, p.e)
  }
  return Math.max(longest, to - at)
}

/** Whether a flag of `kind` is set on `day`. */
export const flagged = (flags: readonly Flag[], kind: string, day: Day): boolean => flags.some((f) => f.kind === kind && f.from <= day && (f.to === null || day <= f.to))

export const isSunday = (day: Day): boolean => weekday(day) === 7

/** Minutes of work of a set of entries inside a window, the breaks inside entries spread evenly. */
export function workIn(entries: readonly Entry[], window: { start: LocalTime; end: LocalTime }): number {
  let total = 0
  for (const e of entries) {
    const length = minutesOf(e.end) - minutesOf(e.start)
    if (length <= 0) continue
    const share = overlapMinutes(e, window)
    total += share - (e.breakMinutes * share) / length
  }
  return Math.round(total)
}

/** Minutes worked in an entry: its length less its break. */
export const entryMinutes = (e: Entry): number => Math.max(0, minutesOf(e.end) - minutesOf(e.start) - e.breakMinutes)

/** Builds a workday from its entries, the gaps between them counted as breaks. */
export function workdayFrom(date: Day, entries: readonly Entry[]): Workday {
  const sorted = [...entries].sort((a, b) => minutesOf(a.start) - minutesOf(b.start))
  let gaps = 0
  for (let i = 1; i < sorted.length; i++) gaps += Math.max(0, minutesOf(sorted[i]!.start) - minutesOf(sorted[i - 1]!.end))
  return {
    date,
    start: sorted[0]!.start,
    end: sorted.reduce((m, e) => (minutesOf(e.end) > minutesOf(m) ? e.end : m), sorted[0]!.end),
    entries: sorted.map((e) => e.id),
    workedMinutes: sorted.reduce((s, e) => s + entryMinutes(e), 0),
    breakMinutes: gaps + sorted.reduce((s, e) => s + e.breakMinutes, 0),
    parts: sorted,
  }
}

/**
 * The neutral grouping (T4): an entry counts for the day it starts on,
 * unless it starts less than `splitHours` after the end of the entry before,
 * whose workday it then continues.
 */
export function groupBySplit(entries: readonly Entry[], splitHours: number): Workday[] {
  const sorted = [...entries].sort((a, b) => minutesOf(a.start) - minutesOf(b.start))
  const groups: { date: Day; entries: Entry[]; end: number }[] = []
  for (const e of sorted) {
    const last = groups[groups.length - 1]
    if (last && minutesOf(e.start) - last.end < splitHours * 60) {
      last.entries.push(e)
      last.end = Math.max(last.end, minutesOf(e.end))
    } else groups.push({ date: dayOf(e.start), entries: [e], end: minutesOf(e.end) })
  }
  return groups.map((g) => workdayFrom(g.date, g.entries))
}

/** The break minutes a workday needs by the rules, and those it has that count (pauses of at least `minPart`). */
export function breakNeed(day: Workday, breaks: Breaks): { needed: number; taken: number } {
  const rule = [...breaks.rules].sort((a, b) => b.afterMinutes - a.afterMinutes).find((r) => (r.inclusive ? day.workedMinutes >= r.afterMinutes : day.workedMinutes > r.afterMinutes))
  const mine = day.parts
  let taken = mine.reduce((s, e) => s + (e.breakMinutes >= breaks.minPart ? e.breakMinutes : 0), 0)
  for (let i = 1; i < mine.length; i++) {
    const gap = minutesOf(mine[i]!.start) - minutesOf(mine[i - 1]!.end)
    if (gap >= breaks.minPart) taken += gap
  }
  return { needed: rule?.minutes ?? 0, taken }
}

/** Minutes of rest between the end of one day's work and the start of the next. */
export function restBetween(days: readonly Workday[]): { after: Workday; before: Workday; minutes: number }[] {
  const sorted = [...days].sort((a, b) => minutesOf(a.start) - minutesOf(b.start))
  const out: { after: Workday; before: Workday; minutes: number }[] = []
  for (let i = 1; i < sorted.length; i++) out.push({ after: sorted[i - 1]!, before: sorted[i]!, minutes: minutesOf(sorted[i]!.start) - minutesOf(sorted[i - 1]!.end) })
  return out
}

/**
 * The running account (T11, T12): per day, worked hours less the day's
 * target, where any absence lowers the target by its hours. `norm` is the
 * sum of the targets.
 */
export function accountOvertime(days: readonly Workday[], plan: readonly PlannedDay[], absent: readonly AbsentDay[]): { norm: number; worked: number; lines: OvertimeLine[] } {
  const absentOn = new Map(absent.map((a) => [a.date, a.hours]))
  const worked = new Map<string, number>()
  for (const d of days) worked.set(d.date, (worked.get(d.date) ?? 0) + d.workedMinutes)
  const target = (p: PlannedDay) => Math.max(0, p.hours - (absentOn.get(p.date) ?? 0))
  const dates = new Set([...plan.map((p) => p.date), ...worked.keys()])
  const planOf = new Map(plan.map((p) => [p.date, p]))
  const lines: OvertimeLine[] = []
  for (const date of [...dates].sort()) {
    const p = planOf.get(date)
    const h = Math.round(((worked.get(date) ?? 0) / 60 - (p ? target(p) : 0)) * 100) / 100
    if (h !== 0) lines.push({ date, hours: h, kind: 'account', supplement: 0 })
  }
  return { norm: Math.round(plan.reduce((s, p) => s + target(p), 0) * 100) / 100, worked: hours([...worked.values()].reduce((s, m) => s + m, 0)), lines }
}

/** Hours of a workday in each premium window kind, from the windows of the days it touches (T16). */
export function dailyWindowsHours(day: Workday, windowsOf: (on: Day) => readonly Window[]): Record<string, number> {
  const first = dayOf(day.start)
  const last = dayOf(day.end)
  const out: Record<string, number> = {}
  for (let on = first; on <= last; on = addDays(on, 1)) {
    for (const w of windowsOf(on)) {
      const parts = w.onlyIfStartedBefore ? day.parts.filter((p) => minutesOf(p.start) < minutesOf(w.onlyIfStartedBefore!)) : day.parts
      const minutes = workIn(parts, w)
      if (minutes > 0) out[w.kind] = Math.round(((out[w.kind] ?? 0) + minutes / 60) * 100) / 100
    }
  }
  return out
}
