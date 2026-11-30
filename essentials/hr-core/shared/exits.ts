import { addDays, addMonths, endOfMonth } from './dates'

/**
 * Exits, fixed terms and probation: the rules HR Core applies to the dates of
 * an employment. Legal rules here are hints for HR (§ 622 BGB, § 14 TzBfG),
 * never a decision HR Core takes for them.
 */

export const EXIT_TYPES = ['resignation', 'dismissal', 'mutual-agreement', 'fixed-term-end', 'retirement', 'death', 'new-employment'] as const
export type ExitType = (typeof EXIT_TYPES)[number]

export const PROBATION_OUTCOMES = ['passed', 'ended'] as const
export type ProbationOutcome = (typeof PROBATION_OUTCOMES)[number]

/** A fixed-term contract's exit is recorded this many days before its end, so the employment is leaving while there is still time to extend it. */
export const FIXED_TERM_NOTICE_DAYS = 14

type Dates = { startDate: string; exitDate?: string | null; contractEndDate?: string | null }

/** The last day an employment runs: the exit when one is recorded, else the end of a fixed term, else open. */
export function employmentEnd(e: Dates): string | null {
  return e.exitDate ?? e.contractEndDate ?? null
}

/** Whether two employments run on a common day. */
export function overlap(a: Dates, b: Dates): boolean {
  const aEnd = employmentEnd(a)
  const bEnd = employmentEnd(b)
  return (!bEnd || a.startDate <= bEnd) && (!aEnd || b.startDate <= aEnd)
}

/** The exit HR Core records by itself for a fixed term about to run out, or null when nothing is due. */
export function fixedTermExit(e: Dates & { state: string }, today: string): { exitDate: string; exitType: ExitType } | null {
  if (e.state === 'left' || e.exitDate || !e.contractEndDate) return null
  if (e.contractEndDate > addDays(today, FIXED_TERM_NOTICE_DAYS)) return null
  return { exitDate: e.contractEndDate, exitType: 'fixed-term-end' }
}

/** Probation that ended without an exit inside it was passed; an exit on or before its end means it ended. Null while it runs or when it is not known. */
export function probationOutcome(e: Dates & { probationEndDate?: string | null }, today: string): ProbationOutcome | null {
  if (!e.probationEndDate) return null
  if (e.exitDate && e.exitDate <= e.probationEndDate) return 'ended'
  return e.probationEndDate < today ? 'passed' : null
}

export const FIXED_TERM_WARNINGS = ['over-two-years', 'over-three-extensions', 'earlier-employment'] as const
export type FixedTermWarning = (typeof FIXED_TERM_WARNINGS)[number]

/**
 * What to check about a fixed term without an objective reason (§ 14 (2)
 * TzBfG): at most two years in all, at most three extensions, and no earlier
 * employment with the same employer. With an objective reason other limits
 * apply, and HR judges them; so do the exceptions for new companies and older
 * employees.
 */
export function fixedTermWarnings(
  e: Dates & { id?: string; legalEntity: string; fixedTermWithReason?: boolean | null; contractExtensions?: number | null },
  others: readonly (Dates & { id: string; legalEntity: string })[],
): FixedTermWarning[] {
  if (!e.contractEndDate || e.fixedTermWithReason) return []
  const out: FixedTermWarning[] = []
  if (e.contractEndDate >= addMonths(e.startDate, 24)) out.push('over-two-years')
  if ((e.contractExtensions ?? 0) > 3) out.push('over-three-extensions')
  if (others.some((o) => o.id !== e.id && o.legalEntity === e.legalEntity && o.startDate < e.startDate)) out.push('earlier-employment')
  return out
}

export type NoticeBy = 'employer' | 'employee'

/**
 * The earliest last day under § 622 BGB for a notice received on `received`:
 * two weeks during an agreed probation, else four weeks to the 15th or the end
 * of a month, and for notice by the employer one to seven months to the end of
 * a month after two to twenty years. Contracts and collective agreements may
 * say otherwise; this is a hint, not legal advice.
 */
export function earliestEnd(input: { received: string; by: NoticeBy; tenureFrom: string; probationEndDate?: string | null }): string {
  const { received, by, tenureFrom, probationEndDate } = input
  if (probationEndDate && received <= probationEndDate) return addDays(received, 14)
  if (by === 'employer') {
    const months = extendedMonths(yearsBetween(tenureFrom, received))
    if (months) return endOfMonth(addMonths(received, months))
  }
  const from = addDays(received, 28)
  const fifteenth = `${from.slice(0, 8)}15`
  return from <= fifteenth ? fifteenth : endOfMonth(from)
}

function extendedMonths(years: number): number {
  const steps: [number, number][] = [[20, 7], [15, 6], [12, 5], [10, 4], [8, 3], [5, 2], [2, 1]]
  return steps.find(([y]) => years >= y)?.[1] ?? 0
}

/** Whole years from `from` to `to`. */
export function yearsBetween(from: string, to: string): number {
  let years = Number(to.slice(0, 4)) - Number(from.slice(0, 4))
  if (to.slice(5) < from.slice(5)) years--
  return Math.max(0, years)
}

export type ReminderKind = 'contract-end-8w' | 'contract-end-2w' | 'probation-4w'

const REMINDER_DAYS: Record<ReminderKind, number> = { 'contract-end-8w': 56, 'contract-end-2w': 14, 'probation-4w': 28 }

/**
 * The reminders due for an employment on `today`: each from its day before the
 * date it is about until that date, so a missed run catches up. The key names
 * the date, so a moved date is told again.
 */
export function dueReminders(
  e: Dates & { id: string; state: string; probationEndDate?: string | null; exitType?: string | null; probationOutcome?: string | null },
  today: string,
): { kind: ReminderKind; date: string; key: string }[] {
  if (e.state === 'left') return []
  const out: { kind: ReminderKind; date: string; key: string }[] = []
  const due = (kind: ReminderKind, date: string, until = date) => {
    if (today >= addDays(date, -REMINDER_DAYS[kind]) && today <= until) out.push({ kind, date, key: `${kind}:${e.id}:${date}` })
  }
  const otherExit = e.exitDate && e.exitType !== 'fixed-term-end'
  if (e.contractEndDate && !otherExit) {
    // Once the two-week reminder is due, the eight-week one is not sent any more: one reminder, not two at once.
    due('contract-end-8w', e.contractEndDate, addDays(e.contractEndDate, -REMINDER_DAYS['contract-end-2w'] - 1))
    due('contract-end-2w', e.contractEndDate)
  }
  if (e.probationEndDate && !e.probationOutcome && !(e.exitDate && e.exitDate <= e.probationEndDate)) due('probation-4w', e.probationEndDate)
  return out
}
