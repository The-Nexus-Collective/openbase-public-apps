export const ENTRY_SOURCES = ['clock', 'timesheet', 'import'] as const
export type EntrySource = (typeof ENTRY_SOURCES)[number]

/** `confirmed` counts; `pending` waits for an approval (T10); `rejected`, `withdrawn` and `expired` (nobody decided in time) count for nothing. */
export const ENTRY_STATES = ['confirmed', 'pending', 'rejected', 'withdrawn', 'expired'] as const
export type EntryState = (typeof ENTRY_STATES)[number]

export const COUNTING: readonly EntryState[] = ['confirmed', 'pending']

/** `open`: exceptions not yet asked about; `asked`: waiting for a decision; `none`: nothing to approve any more. */
export const WEEK_STATES = ['open', 'asked', 'approved', 'rejected', 'withdrawn', 'expired', 'none'] as const
export type WeekState = (typeof WEEK_STATES)[number]

export const EXCEPTION_KINDS = ['late-change', 'rule', 'free-day', 'absence-day'] as const
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number]
/** One exception of a week; a late change names its entry, so a second one on the same day is asked about again. */
export type Exception = { kind: ExceptionKind; date: string; entry?: string }

/** What an account booking is: a closed period's overtime, the opening balance, HR's correction, hours paid out, time off in lieu. */
export const ACCOUNT_KINDS = ['period', 'opening', 'adjustment', 'payout', 'time-off'] as const
export type AccountKind = (typeof ACCOUNT_KINDS)[number]
