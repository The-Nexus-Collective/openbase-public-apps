import { addDays, addMonths } from './dates'
import type { StatementItem } from './statement'

/**
 * A changed essential term must be stated in writing at the latest on the
 * day it takes effect: § 3 NachwG in Germany, art. 29 § 3² KP in Poland. Not
 * a change of the laws, collective or works agreements the statement only
 * refers to (§ 3 sentence 2 NachwG), which HR Core never sees as a change of
 * the person's terms; a pay-scale raise under the agreement the employment
 * names counts as one of those. Readings for the lawyer to confirm.
 */
export const TERM_CHANGE_COUNTRIES = ['DE', 'PL'] as const

export const TERM_CHANGE_KINDS = ['change', 'request'] as const
export type TermChangeKind = (typeof TERM_CHANGE_KINDS)[number]

/** HR hears this many days before a change takes effect, and once when it is late. */
export const TERM_CHANGE_NOTICE_DAYS = 7

/** Org values that are terms of the statement, and the item each is. */
export const ORG_TERM_ITEMS: Readonly<Record<string, StatementItem>> = { jobTitle: 'work', jobDescription: 'work', location: 'place', workMode: 'place', collectiveAgreement: 'collectiveAgreement' }

/** Employment fields that are terms of the statement, and the item each is. */
export const EMPLOYMENT_TERM_ITEMS: Readonly<Record<string, StatementItem>> = { contractEndDate: 'fixedTerm', probationEndDate: 'probation', jobDescription: 'work', collectiveAgreement: 'collectiveAgreement' }

/** Whether a change on `effectiveOn` needs a statement: in a country with the duty, after the start, while the employment runs. */
export function needsChangeStatement(e: { startDate: string; exitDate?: string | null; state?: string | null }, country: string | null | undefined, effectiveOn: string): boolean {
  if (!country || !(TERM_CHANGE_COUNTRIES as readonly string[]).includes(country)) return false
  if (e.state === 'left') return false
  // On the first day the terms are the first statement's, not a change.
  if (effectiveOn <= e.startDate) return false
  return !e.exitDate || effectiveOn <= e.exitDate
}

/**
 * Whether a change on `effectiveOn` joins an open change on `openOn` (the
 * earliest day it gathers): on the same day, or when both are still ahead
 * on `today`. A change whose day has come stays apart, with its own due day.
 */
export function gathers(openOn: string, effectiveOn: string, today: string): boolean {
  return openOn === effectiveOn || (openOn >= today && effectiveOn >= today)
}

/**
 * § 5 NachwG: someone employed before 1 August 2022 who asks gets the
 * statement of items 1 to 10 of § 2 (1) within seven days and the rest
 * within a month of the request.
 */
export const NACHWG_SINCE = '2022-08-01'
export function requestDue(receivedOn: string): { dueOn: string; dueRestOn: string } {
  return { dueOn: addDays(receivedOn, 7), dueRestOn: addMonths(receivedOn, 1) }
}

/** Whether a statement is still owed: neither given in Openbase (statedOn) nor recorded by HR as given outside it. */
export function owed(r: { statedOn?: string | null; givenOutside?: boolean | null }): boolean {
  return !r.statedOn && !r.givenOutside
}

/** Whether HR should hear about an open change or request today: from a week before it is due (a request at once), and once late. */
export function termChangeNotice(r: { kind: string; dueOn: string; statedOn?: string | null; givenOutside?: boolean | null }, today: string): 'soon' | 'late' | null {
  if (!owed(r)) return null
  // HR Core's statement holds every item at once, so the first deadline of a request is the one that counts.
  if (today > r.dueOn) return 'late'
  if (r.kind === 'request') return 'soon'
  return today >= addDays(r.dueOn, -TERM_CHANGE_NOTICE_DAYS) ? 'soon' : null
}
