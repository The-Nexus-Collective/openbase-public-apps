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
 * `fileYears`: a period the whole file must be kept (Poland), during which
 * the person is neither reduced nor deleted; 0 where no such law applies.
 */
export function retentionOf(lastDay: string, today: string, years: number = DEFAULT_RETENTION_YEARS, fileYears = 0): { reduceFrom: string; deleteFrom: string; stage: RetentionStage } {
  const exitYear = Number(lastDay.slice(0, 4))
  const reduceFrom = `${String(exitYear + Math.max(years, fileYears) + 1).padStart(4, '0')}-01-01`
  const deleteFrom = `${String(exitYear + Math.max(MINIMAL_RECORD_YEARS, fileYears) + 1).padStart(4, '0')}-01-01`
  const stage: RetentionStage = today >= deleteFrom ? 'delete' : today >= reduceFrom ? 'reduce' : 'keep'
  return { reduceFrom, deleteFrom, stage }
}
