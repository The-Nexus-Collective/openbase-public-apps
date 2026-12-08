import { addDays, addMonths, weekday } from './dates'
import { contractKindOf } from './exits'

/** The items of the written statement of the essential terms in the order of § 2 (1) NachwG, as far as HR Core states them. */
export const STATEMENT_ITEMS = ['employer', 'employee', 'start', 'fixedTerm', 'place', 'work', 'probation', 'pay', 'workingTime', 'leave', 'collectiveAgreement', 'furtherTerms', 'notice'] as const
export type StatementItem = (typeof STATEMENT_ITEMS)[number]

/**
 * The employer as the statement names it: the name with its legal form,
 * which HR may also have written into the name ("Lindenhof Demo GmbH" with
 * the form GmbH, "Bursztyn sp. z o.o." with sp. z o.o.); never twice.
 */
export function employerName(name: string | null | undefined, legalForm: string | null | undefined): string {
  const n = (name ?? '').trim()
  const form = (legalForm ?? '').trim()
  if (!form) return n
  if (!n) return form
  const pattern = form.split(/\s+/).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*')
  return new RegExp(`(^|\\s)${pattern}$`, 'i').test(n) ? n : `${n} ${form}`
}

/** Which law the statement follows: § 2 NachwG, or the Polish information on the terms of employment (art. 29 § 3 KP) for a Polish legal entity. */
export const STATEMENT_FORMS = ['nachwg', 'kp'] as const
export type StatementForm = (typeof STATEMENT_FORMS)[number]

export const statementFormOf = (country: string | null | undefined): StatementForm => (country?.toUpperCase() === 'PL' ? 'kp' : 'nachwg')

/** The items of each form in the order of its law; art. 29 § 3 KP leaves the rest to the contract. */
export const FORM_ITEMS: Record<StatementForm, readonly StatementItem[]> = {
  nachwg: ['employer', 'employee', 'start', 'fixedTerm', 'place', 'work', 'probation', 'pay', 'workingTime', 'leave', 'collectiveAgreement', 'furtherTerms'],
  kp: ['employer', 'employee', 'workingTime', 'pay', 'leave', 'notice', 'collectiveAgreement', 'furtherTerms'],
}

/** Poland's working-time norm: 8 hours a day, on average 40 hours in an average five-day week (art. 129 § 1 KP). */
export const PL_NORM = { dailyHours: 8, weeklyHours: 40 } as const

/** Notice periods of the Polish labour code: art. 34 for a trial contract, art. 36 § 1 for the others. */
export const PL_NOTICE_PERIODS = ['days-3', 'week-1', 'weeks-2', 'month-1', 'months-3'] as const
export type PlNoticePeriod = (typeof PL_NOTICE_PERIODS)[number]

type Employment = { id: string; startDate: string; exitDate?: string | null; contractEndDate?: string | null; contractKind?: string | null }

export type PlNotice = {
  period: PlNoticePeriod
  /** The article that sets it. */
  basis: 'art. 34 KP' | 'art. 36 § 1 KP'
  /** When it rises next with the time employed by this employer, while the employment runs; null when it does not. */
  next: { period: PlNoticePeriod; from: string } | null
}

const dayCount = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

/**
 * The notice period of an employment on `on`. A trial contract by its length
 * (art. 34 KP: three working days up to two weeks, one week above, two weeks
 * for three months). Every other contract by the time employed by the same
 * employer, earlier employments included (art. 36 § 1 KP: two weeks, one
 * month from six months, three months from three years). A contract or a
 * collective agreement may give more; the statement then says so in the
 * further terms.
 */
export function plNoticeOf(e: Employment, sameEmployer: readonly Employment[], on: string): PlNotice {
  if (contractKindOf(e) === 'trial') {
    const end = e.contractEndDate ?? e.startDate
    const period: PlNoticePeriod = dayCount(e.startDate, end) <= 14 ? 'days-3' : addDays(addMonths(e.startDate, 3), -1) <= end ? 'weeks-2' : 'week-1'
    return { period, basis: 'art. 34 KP', next: null }
  }
  // Before the start the statement speaks of the first day.
  const day = on < e.startDate ? e.startDate : on
  let served = dayCount(e.startDate, day)
  for (const o of sameEmployer) {
    if (o.id === e.id || o.startDate >= e.startDate) continue
    const last = [o.exitDate ?? o.contractEndDate ?? day, day].sort()[0]!
    if (last >= o.startDate) served += dayCount(o.startDate, last)
  }
  // The day from which as many days run to `day` as were served in all.
  const from = addDays(day, 1 - served)
  const steps: [PlNoticePeriod, string][] = [
    ['months-3', addMonths(from, 36)],
    ['month-1', addMonths(from, 6)],
  ]
  const reached = steps.find(([, at]) => at <= day)
  const period = reached?.[0] ?? 'weeks-2'
  const end = e.exitDate ?? e.contractEndDate ?? null
  const upcoming = [...steps].reverse().find(([, at]) => at > day && (!end || at <= end))
  return { period, basis: 'art. 36 § 1 KP', next: upcoming ? { period: upcoming[0], from: upcoming[1] } : null }
}

const PL_NOTICE_LENGTHS: Record<PlNoticePeriod, { n: number; unit: 'workingDays' | 'weeks' | 'months' }> = {
  'days-3': { n: 3, unit: 'workingDays' },
  'week-1': { n: 1, unit: 'weeks' },
  'weeks-2': { n: 2, unit: 'weeks' },
  'month-1': { n: 1, unit: 'months' },
  'months-3': { n: 3, unit: 'months' },
}

/**
 * The last day of a Polish notice received on `received` (art. 30 § 2¹ KP):
 * weeks counted whole from the Sunday after it and ending on a Saturday,
 * months from the first of the next month and ending on a month's last day,
 * working days Monday to Friday (public holidays are not taken off). The
 * same counting as Offboarding's PL pack.
 */
export function plNoticeEnd(received: string, period: PlNoticePeriod): string {
  const { n, unit } = PL_NOTICE_LENGTHS[period]
  if (unit === 'weeks') {
    const day = weekday(received)
    return addDays(received, (day === 0 ? 7 : 7 - day) + 7 * n - 1)
  }
  if (unit === 'months') return addDays(addMonths(addMonths(`${received.slice(0, 7)}-01`, 1), n), -1)
  let d = received
  for (let left = n; left > 0; ) {
    d = addDays(d, 1)
    if (weekday(d) >= 1 && weekday(d) <= 5) left--
  }
  return d
}

/**
 * The notice an employer or employee gives on `received` in Poland: the
 * period that day (`plNoticeOf`), or the longer one when the employment
 * reaches its threshold before the shorter notice ends, and its last day.
 * A hint for HR; a contract or a collective agreement may give more.
 */
export function plNoticeGiven(e: Employment, sameEmployer: readonly Employment[], received: string): { period: PlNoticePeriod; basis: PlNotice['basis']; end: string } {
  // The exit being recorded must not cut off a threshold the notice still reaches.
  const notice = plNoticeOf({ ...e, exitDate: null }, sameEmployer, received)
  const shorter = plNoticeEnd(received, notice.period)
  const period = notice.next && notice.next.from <= shorter ? notice.next.period : notice.period
  return { period, basis: notice.basis, end: plNoticeEnd(received, period) }
}
