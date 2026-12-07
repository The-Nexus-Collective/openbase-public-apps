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
