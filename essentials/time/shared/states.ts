export const ENTRY_SOURCES = ['clock', 'timesheet', 'import'] as const
export type EntrySource = (typeof ENTRY_SOURCES)[number]

/** `confirmed` counts; `pending` waits for an approval (T10); `rejected` and `withdrawn` count for nothing. */
export const ENTRY_STATES = ['confirmed', 'pending', 'rejected', 'withdrawn'] as const
export type EntryState = (typeof ENTRY_STATES)[number]

export const COUNTING: readonly EntryState[] = ['confirmed', 'pending']
