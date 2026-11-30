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

export function retentionOf(lastDay: string, today: string, years: number = DEFAULT_RETENTION_YEARS): { reduceFrom: string; deleteFrom: string; stage: RetentionStage } {
  const exitYear = Number(lastDay.slice(0, 4))
  const reduceFrom = `${String(exitYear + years + 1).padStart(4, '0')}-01-01`
  const deleteFrom = `${String(exitYear + MINIMAL_RECORD_YEARS + 1).padStart(4, '0')}-01-01`
  const stage: RetentionStage = today >= deleteFrom ? 'delete' : today >= reduceFrom ? 'reduce' : 'keep'
  return { reduceFrom, deleteFrom, stage }
}
