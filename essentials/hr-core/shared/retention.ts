import { addDays, addMonths, weekday } from './dates'

/**
 * How long HR Core keeps a person's data after they left (proposal Q15 in the
 * parity checklist; a default HR can change): the full record until the
 * retention period of the legal entity has passed after the end of the exit
 * year (default 3 years, the standard limitation period of § 195 BGB), then
 * a small record (name, employment periods, personnel number) until ten years
 * after the end of the exit year. Payroll records follow tax law in Payroll data.
 */

export const DEFAULT_RETENTION_YEARS = 3
export const MINIMAL_RECORD_YEARS = 10

export type RetentionStage = 'keep' | 'reduce' | 'delete'

/**
 * Poland (PL32, art. 94 pkt 9b KP; act of 10 January 2018, art. 7): the
 * employee documentation of an employment is kept 10 years; 50 for one that
 * began before 1999, and for one that began 1999–2018 unless the employer
 * filed the ZUS OSW statement and the RIA reports.
 */
export function polishFileYears(e: { startDate: string; zusReported?: boolean | null; zusReportedOn?: string | null }): number {
  if (e.startDate < '1999-01-01') return 50
  if (e.startDate < '2019-01-01') return e.zusReported || e.zusReportedOn ? 10 : 50
  return 10
}

/**
 * The last day of a Polish file's period once the employment ended (PL32):
 * 50 years from the day it ended; for one begun 1999–2018 with ZUS OSW and
 * RIA filed, 10 years from the end of the year the RIA report was filed (not
 * before the exit year; the exit year where HR gave no date); else 10 years
 * from the end of the year it ended.
 */
export function polishFileEnd(e: { startDate: string; exitDate: string; zusReported?: boolean | null; zusReportedOn?: string | null }): string {
  const years = polishFileYears(e)
  if (years === 50) return addMonths(e.exitDate, 12 * years)
  const exitYear = Number(e.exitDate.slice(0, 4))
  const filed = e.startDate < '2019-01-01' && e.zusReportedOn ? Number(e.zusReportedOn.slice(0, 4)) : exitYear
  return `${String(Math.max(exitYear, filed) + years).padStart(4, '0')}-12-31`
}

/**
 * The first day after a Polish file's period and the month that follows it,
 * in which the former employee may still collect the file (art. 94⁷ § 1 KP):
 * 1 February after a period that ends with a year. The employer destroys it
 * within the 12 months after that month.
 */
export function afterPolishFile(e: { startDate: string; exitDate: string; zusReported?: boolean | null; zusReportedOn?: string | null }): string {
  return addDays(addMonths(polishFileEnd(e), 1), 1)
}

/** The first day the Polish files of a former person's employments may go: the latest of them, an employment without its own exit counting from the person's last day; null without one. */
export function polishFileFrom(employments: readonly { startDate: string; exitDate?: string | null; zusReported?: boolean | null; zusReportedOn?: string | null }[], lastDay: string): string | null {
  return employments.map((e) => afterPolishFile({ ...e, exitDate: e.exitDate ?? lastDay })).sort().pop() ?? null
}

/**
 * `fileFrom`: the first day a whole file kept by law may go (Poland,
 * `afterPolishFile`), before which the person is neither reduced nor
 * deleted; null where no such law applies.
 */
export function retentionOf(lastDay: string, today: string, years: number = DEFAULT_RETENTION_YEARS, fileFrom: string | null = null): { reduceFrom: string; deleteFrom: string; stage: RetentionStage } {
  const exitYear = Number(lastDay.slice(0, 4))
  const from = (y: number) => {
    const d = `${String(exitYear + y + 1).padStart(4, '0')}-01-01`
    return fileFrom && fileFrom > d ? fileFrom : d
  }
  const reduceFrom = from(years)
  const deleteFrom = from(MINIMAL_RECORD_YEARS)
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

/** Days between HR first hearing of a former person's next retention step and HR Core taking it, where the workspace lets it (OPEN-234). */
export const RETENTION_NOTICE_DAYS = 30

export type RetentionStep = 'reduce' | 'delete'

export type RetentionAction = { kind: 'tell'; step: RetentionStep } | { kind: 'take'; step: RetentionStep } | { kind: 'clear' }

/** The step due for a former person, or null: deletion once its day has come, else reduction until it is done. */
export function dueStep(due: { stage: RetentionStage; held: boolean; reducedOn: string | null }): RetentionStep | null {
  if (due.held || due.stage === 'keep') return null
  return due.stage === 'delete' ? 'delete' : due.reducedOn ? null : 'reduce'
}

/**
 * What the daily run does for a former person (Art. 5 (1) e, Art. 17 GDPR).
 * HR takes the steps: once one is due HR hears of it, and is reminded every
 * week while it waits. Only where the workspace lets HR Core take them
 * (`auto`) does the daily run take a step RETENTION_NOTICE_DAYS after HR first
 * heard of it. Proceedings holding the file stop it and clear what HR was
 * told, so the step is told again once they let go.
 */
export function retentionAction(due: { stage: RetentionStage; held: boolean; reducedOn: string | null }, told: { step: RetentionStep | null; on: string | null }, today: string, auto = false): RetentionAction | null {
  const step = dueStep(due)
  if (!step) return due.held && told.step ? { kind: 'clear' } : null
  if (told.step !== step || !told.on) return { kind: 'tell', step }
  return auto && today >= addDays(told.on, RETENTION_NOTICE_DAYS) ? { kind: 'take', step } : null
}

/** The day HR Core takes the step HR was told of, or null: none planned, or the workspace leaves it to HR. */
export function plannedOn(due: { stage: RetentionStage; held: boolean; reducedOn: string | null }, told: { step: RetentionStep | null; on: string | null }, auto: boolean): string | null {
  if (!auto || !told.step || !told.on) return null
  return dueStep(due) === told.step ? addDays(told.on, RETENTION_NOTICE_DAYS) : null
}

/** Whether the daily run reminds HR of the steps waiting: on the day a step falls due, and every Monday while any waits. */
export function remindsToday(newlyDue: number, waiting: number, today: string): boolean {
  return newlyDue > 0 || (waiting > 0 && weekday(today) === 1)
}
