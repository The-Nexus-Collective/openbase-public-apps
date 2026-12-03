import { localTime, workedMinutes } from './time'

/**
 * What Time tells Approvals about a week (§10): numbers a policy condition
 * compares with "equals", "at least" or "above". Times are hours of the
 * day as decimals (21.5 is 21:30; an end after midnight reads past 24).
 */
export const WEEK_ATTRIBUTES = [
  'lateChanges',
  'ruleBreaks',
  'freeDays',
  'absenceDays',
  'workedHours',
  'targetHours',
  'overHours',
  'longestDayHours',
  'workedDays',
  'earliestStart',
  'latestEnd',
  'weekendDays',
  'timeOffDays',
  'breakMinutes',
  'deductedBreaks',
  'editedEntries',
  'manualEntries',
  'nightHours',
  'sundayHours',
  'holidayHours',
] as const
export type WeekAttribute = (typeof WEEK_ATTRIBUTES)[number]

type DayFacts = { date: string; workedMinutes?: number | null; breakMinutes?: number | null; deductedMinutes?: number | null; plannedHours?: number | null; windows?: unknown }
type EntryFacts = { start: string; end: string | null; breakMinutes?: number | null; timeZone?: string | null; source: string; changedBy?: string | null; state: string }

const round = (n: number) => Math.round(n * 100) / 100
const hourOf = (local: string) => Number(local.slice(11, 13)) + Number(local.slice(14, 16)) / 60
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()

/** The week's attributes from its workdays, its entries and the days it had time off; counts of exceptions are passed in. */
export function weekAttributes(days: DayFacts[], entries: EntryFacts[], timeOff: string[], counts: Pick<Record<WeekAttribute, number>, 'lateChanges' | 'ruleBreaks' | 'freeDays' | 'absenceDays'>): Partial<Record<WeekAttribute, number>> {
  const out: Partial<Record<WeekAttribute, number>> = { ...counts }
  const worked = days.filter((d) => (d.workedMinutes ?? 0) > 0)
  const minutes = days.reduce((s, d) => s + (d.workedMinutes ?? 0), 0)
  out.workedHours = round(minutes / 60)
  out.workedDays = worked.length
  out.longestDayHours = round(Math.max(0, ...days.map((d) => d.workedMinutes ?? 0)) / 60)
  const planned = days.filter((d) => typeof d.plannedHours === 'number')
  if (planned.length) {
    out.targetHours = round(planned.reduce((s, d) => s + (d.plannedHours ?? 0), 0))
    out.overHours = round(out.workedHours - out.targetHours)
  }
  out.weekendDays = worked.filter((d) => [0, 6].includes(weekday(d.date))).length
  out.timeOffDays = new Set(timeOff).size
  out.breakMinutes = days.reduce((s, d) => s + (d.breakMinutes ?? 0), 0)
  out.deductedBreaks = days.filter((d) => (d.deductedMinutes ?? 0) > 0).length
  const counted = entries.filter((e) => e.state !== 'withdrawn' && e.state !== 'rejected' && e.state !== 'expired' && workedMinutes(e) > 0)
  out.editedEntries = counted.filter((e) => !!e.changedBy).length
  out.manualEntries = counted.filter((e) => e.source !== 'clock').length
  const starts = counted.map((e) => hourOf(localTime(e.start, e.timeZone)))
  const ends = counted.filter((e) => e.end).map((e) => {
    const start = localTime(e.start, e.timeZone)
    const end = localTime(e.end as string, e.timeZone)
    // An end on the next day counts past midnight, so 01:30 reads as 25.5.
    return hourOf(end) + (end.slice(0, 10) > start.slice(0, 10) ? 24 : 0)
  })
  if (starts.length) out.earliestStart = round(Math.min(...starts))
  if (ends.length) out.latestEnd = round(Math.max(...ends))
  const windows: Record<string, number> = {}
  for (const d of days) for (const [k, h] of Object.entries((d.windows as Record<string, number> | null) ?? {})) if (typeof h === 'number') windows[k] = (windows[k] ?? 0) + h
  for (const k of ['night', 'sunday', 'holiday'] as const) if (windows[k]) out[`${k}Hours`] = round(windows[k])
  return out
}
