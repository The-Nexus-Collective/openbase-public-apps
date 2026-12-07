import { addDays, addMonths } from './dates'

/**
 * How long HR Core keeps a person's data after they left (proposal Q15 in the
 * parity checklist, to be confirmed by a lawyer): the full record until the
 * retention period of the legal entity has passed after the end of the exit
 * year (default 3 years, the standard limitation period of § 195 BGB), then
 * a small record (name, employment periods, personnel number) until ten years
 * after the end of the exit year. Payroll records follow tax law in Payroll data.
 */

export const DEFAULT_RETENTION_YEARS = 3
export const MINIMAL_RECORD_YEARS = 10

export type RetentionStage = 'keep' | 'reduce' | 'delete'

/**
 * Poland (PL32, art. 94 pkt 9b KP): the employee documentation of an
 * employment is kept 10 years from the end of the year it ended; 50 years
 * for one that began before 1999, and for one that began 1999–2018 unless
 * the employer filed the ZUS OSW statement and the RIA reports.
 */
export function polishFileYears(e: { startDate: string; zusReported?: boolean | null }): number {
  if (e.startDate < '1999-01-01') return 50
  if (e.startDate < '2019-01-01') return e.zusReported ? 10 : 50
  return 10
}

/**
 * The first day after a Polish file's period `years` after the exit year
 * and the month that follows it, in which the former employee may still
 * collect the file (art. 94⁷ § 1 KP): 1 February. The employer destroys it
 * within the 12 months after that month.
 */
export function afterPolishFile(lastDay: string, years: number): string {
  return `${String(Number(lastDay.slice(0, 4)) + years + 1).padStart(4, '0')}-02-01`
}

/**
 * `fileYears`: a period the whole file must be kept (Poland), during which
 * the person is neither reduced nor deleted; 0 where no such law applies.
 * With one, nothing goes before the collection month after it has passed.
 */
export function retentionOf(lastDay: string, today: string, years: number = DEFAULT_RETENTION_YEARS, fileYears = 0): { reduceFrom: string; deleteFrom: string; stage: RetentionStage } {
  const exitYear = Number(lastDay.slice(0, 4))
  const from = (y: number) => (fileYears ? afterPolishFile(lastDay, y) : `${String(exitYear + y + 1).padStart(4, '0')}-01-01`)
  const reduceFrom = from(Math.max(years, fileYears))
  const deleteFrom = from(Math.max(MINIMAL_RECORD_YEARS, fileYears))
  const stage: RetentionStage = today >= deleteFrom ? 'delete' : today >= reduceFrom ? 'reduce' : 'keep'
  return { reduceFrom, deleteFrom, stage }
}

/**
 * A Polish file that is or may be evidence in proceedings HR learned of is
 * kept until 12 months after they ended with a final decision; then the
 * former employee is told they may collect it within 30 days, and only after
 * that may it go (art. 94⁵ § 2 and 94⁷ KP, as read here). An open hold, or
 * one whose person was not told yet, keeps the file: null.
 */
export const HOLD_MONTHS_AFTER = 12
export const COLLECT_DAYS = 30
export function holdEnd(h: { endedOn?: string | null; toldOn?: string | null }): string | null {
  if (!h.endedOn || !h.toldOn) return null
  const keep = addMonths(h.endedOn, HOLD_MONTHS_AFTER)
  const collected = addDays(h.toldOn, COLLECT_DAYS + 1)
  return keep > collected ? keep : collected
}

/** The day HR tells the former employee they may collect the file: once the 12 months after the proceedings have passed. */
export const tellFrom = (endedOn: string) => addMonths(endedOn, HOLD_MONTHS_AFTER)

/** Destruction after the collection month (art. 94⁷ § 1 pkt 2 KP): within the 12 months from `deleteFrom`; the last day of that window. */
export const destroyBy = (deleteFrom: string) => addDays(addMonths(deleteFrom, 12), -1)

/** What HR should hear about a Polish file that may go: when the window opens, a month before it closes, and once it has closed. */
export function destroyNotice(deleteFrom: string, today: string): 'open' | 'soon' | 'late' | null {
  if (today < deleteFrom) return null
  const last = destroyBy(deleteFrom)
  if (today > last) return 'late'
  return today >= addDays(last, -30) ? 'soon' : 'open'
}
