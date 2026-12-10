import { OpenBaseError } from '@openbase/app-sdk'
import { notify, useStrings } from '@openbase/app-sdk/ui'
import { strings, type Key } from '../shared/strings'

export function useT() {
  const { t, locale } = useStrings(strings)
  return { t, locale }
}

export type T = ReturnType<typeof useT>['t']

/** The words for an error the person can act on; everything else is one general sentence. */
export function errorKey(err: unknown): Key {
  if (err instanceof OpenBaseError) {
    if (err.code === 'slot_taken') return 'errorSlotTaken'
    if (err.code === 'handle_taken') return 'errorHandleTaken'
    if (err.code === 'slug_taken') return 'errorSlugTaken'
    if (err.code === 'has_bookings') return 'errorHasBookings'
    if (err.status === 429 || err.code === 'limit') return 'errorLimit'
    if (err.status === 403) return 'errorForbidden'
    if (err.status === 404) return 'errorNotFound'
    if (err.code === 'conflict' || err.status === 409) return 'errorConflict'
    if (err.status === 400 || err.status === 422 || err.code === 'invalid') return 'errorInvalid'
    if (err.code === 'unavailable' || err.status === 503) return 'errorUnavailable'
  }
  return 'errorFailed'
}

/** Runs an action and tells the person in their language when it fails. */
export async function attempt(t: T, run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run()
    return true
  } catch (err) {
    void notify({ message: t(errorKey(err)), tone: 'danger' })
    return false
  }
}
