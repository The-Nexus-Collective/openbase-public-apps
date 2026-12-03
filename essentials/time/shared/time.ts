/**
 * Days and instants for recording (T2–T4). Pure: the server and the screens
 * use the same functions, and the tests call them with plain data.
 */

/** A calendar day, `YYYY-MM-DD`. */
export type Day = string

export const DAY = /^\d{4}-\d{2}-\d{2}$/

const MINUTE = 60_000

export const MAX_ENTRY_HOURS = 24
export const MAX_BREAK_MINUTES = 720

/** The calendar day an instant falls on in a time zone; an unknown zone counts in UTC. */
export function localDay(instant: string | number | Date, timeZone: string | null | undefined): Day {
  const at = new Date(instant)
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', numberingSystem: 'latn' }).formatToParts(at)
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
    return `${part('year')}-${part('month')}-${part('day')}`
  } catch {
    return at.toISOString().slice(0, 10)
  }
}

export function addDays(day: Day, n: number): Day {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function minutesBetween(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / MINUTE)
}

/** Minutes worked in an entry: its length less the break recorded inside it. */
export function workedMinutes(e: { start: string; end: string | null; breakMinutes?: number | null }, now: number = Date.now()): number {
  const end = e.end ? Date.parse(e.end) : now
  return Math.max(0, Math.round((end - Date.parse(e.start)) / MINUTE) - (e.breakMinutes ?? 0))
}

export type Span = { id?: string; start: string; end: string | null }

/** Whether two entries share any minute; an open entry runs until now. */
export function overlaps(a: Span, b: Span, now: number = Date.now()): boolean {
  const aEnd = a.end ? Date.parse(a.end) : now
  const bEnd = b.end ? Date.parse(b.end) : now
  return Date.parse(a.start) < bEnd && Date.parse(b.start) < aEnd
}

export type Placed = Span & { id: string; workday: Day }

/**
 * The workday an entry counts for (T4): the day it starts on in the
 * employment's time zone, unless it starts less than `splitHours` after the
 * end of the entry before it, which it then belongs to. A shift across
 * midnight stays one workday, and a night shift continued after a short
 * break stays on the day it started.
 */
export function workdayOf(entry: Span, before: readonly Placed[], splitHours: number, timeZone: string | null): Day {
  const start = Date.parse(entry.start)
  const previous = before
    .filter((e) => e.end && Date.parse(e.end) <= start && e.id !== entry.id)
    .sort((a, b) => Date.parse(b.end!) - Date.parse(a.end!))[0]
  if (previous && start - Date.parse(previous.end!) < splitHours * 60 * MINUTE) return previous.workday
  return localDay(entry.start, timeZone)
}

/** Workdays of a person's entries in order of start, each grouped by the rule of `workdayOf`. */
export function placeAll(entries: readonly Span[], splitHours: number, timeZone: string | null): Map<string, Day> {
  const placed: Placed[] = []
  const out = new Map<string, Day>()
  for (const e of [...entries].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    if (!e.id) continue
    const workday = workdayOf(e, placed, splitHours, timeZone)
    placed.push({ ...e, id: e.id, workday })
    out.set(e.id, workday)
  }
  return out
}

/** Whether a person still changes a workday on their own (T3): within the edit window, counted back from today. */
export function inEditWindow(workday: Day, today: Day, editDays: number): boolean {
  return workday >= addDays(today, -editDays) && workday <= today
}

/** Checks of an entry's times that hold everywhere; answers the issues. */
export function entryIssues(e: { start: string; end: string | null; breakMinutes?: number | null }, now: number = Date.now()): string[] {
  const issues: string[] = []
  const start = Date.parse(e.start)
  if (Number.isNaN(start)) return ['start: a date and time']
  if (start > now + 5 * MINUTE) issues.push('start: not in the future')
  if (e.end !== null) {
    const end = Date.parse(e.end)
    if (Number.isNaN(end)) issues.push('end: a date and time')
    else if (end <= start) issues.push('end: after the start')
    else if (end - start > MAX_ENTRY_HOURS * 60 * MINUTE) issues.push(`end: at most ${MAX_ENTRY_HOURS} hours after the start`)
    else if (end > now + 5 * MINUTE) issues.push('end: not in the future')
    else if ((e.breakMinutes ?? 0) >= (end - start) / MINUTE) issues.push('breakMinutes: shorter than the entry')
  }
  const b = e.breakMinutes ?? 0
  if (!Number.isInteger(b) || b < 0 || b > MAX_BREAK_MINUTES) issues.push(`breakMinutes: whole minutes from 0 to ${MAX_BREAK_MINUTES}`)
  return issues
}

/** An instant as the local wall-clock time of a zone, `YYYY-MM-DDTHH:MM`, which the country packs reason in. */
export function localTime(instant: string, timeZone: string | null | undefined): string {
  const at = new Date(instant)
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', numberingSystem: 'latn' }).formatToParts(at)
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
    return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`
  } catch {
    return at.toISOString().slice(0, 16)
  }
}
