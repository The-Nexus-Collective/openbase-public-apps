/** The items of the written statement of the essential terms in the order of § 2 (1) NachwG, as far as HR Core states them. */
export const STATEMENT_ITEMS = ['employer', 'employee', 'start', 'fixedTerm', 'place', 'work', 'probation', 'pay', 'workingTime', 'leave', 'collectiveAgreement', 'furtherTerms'] as const
export type StatementItem = (typeof STATEMENT_ITEMS)[number]
