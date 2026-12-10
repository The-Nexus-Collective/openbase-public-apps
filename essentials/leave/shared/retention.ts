import type { Day } from '../rules/core'

/** What the country pack's retention is asked for: the record kind and the day its period counts from (L24, PQ8). */
export type RetentionKey = { record: 'absence' | 'sickness' | 'certificate'; date: Day }

/** The day a pack's retention ends for a record kind and a day; null while it is kept without end (PL before the exit). */
export type UntilOf = (record: RetentionKey['record'], date: Day) => Day | null

/**
 * Bookings and notices are kept three years after the end of the year the days could last be claimed (L24): a
 * notice and a reduction count from the end of their leave year, like the absences of that year. A notice of a
 * sickness finding (the BEM notice) is a notice too and follows the same rule; HR's sick records are the absences
 * and sick notes.
 */
export const yearEnd = (year: number): Day => `${year}-12-31`

/** A birth counts from the end of its protection period; one recorded before the period was known, from the birth. */
export function birthKey(b: { periodTo?: Day | null; actualBirth?: Day | null; expectedBirth: Day }): RetentionKey {
  return { record: 'absence', date: b.periodTo ?? b.actualBirth ?? b.expectedBirth }
}

/** A sick note counts from its sick period's end; one whose absence is gone, from the last day it names. */
export function certificateKey(c: { receivedOn?: Day | null; issuedOn?: Day | null; sentOn?: Day | null; dueFrom?: Day | null }, absenceEnd: Day | null, today: Day): RetentionKey {
  return { record: 'certificate', date: absenceEnd ?? c.receivedOn ?? c.issuedOn ?? c.sentOn ?? c.dueFrom ?? today }
}

/** Whether a record's retention ended before `today`. */
export const pastRetention = (untilOf: UntilOf, key: RetentionKey, today: Day): boolean => {
  const until = untilOf(key.record, key.date)
  return until !== null && until < today
}

/** A leave year whose records are past retention gets no new notice or reduction: what was deleted is not made again. */
export const yearKept = (untilOf: UntilOf, year: number, today: Day): boolean => !pastRetention(untilOf, { record: 'absence', date: yearEnd(year) }, today)
