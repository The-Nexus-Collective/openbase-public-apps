import { OpenBaseError } from '@openbase/app-sdk'
import type { Key } from './strings'

/** What a refused action tells the person: the text in their language and the values it names. */
export type Refusal = { key: Key; values?: Record<string, string> }

type Overlapped = { start: string; end: string }

function overlappedOf(err: OpenBaseError): Overlapped | null {
  const entry = err.details?.entry as Partial<Overlapped> | undefined
  return typeof entry?.start === 'string' && typeof entry.end === 'string' ? { start: entry.start, end: entry.end } : null
}

/**
 * The refusal of a failed action. An overlap names the entry it overlaps, in
 * the zone the person types times in, so they can change the times; only a
 * write another one beat says someone changed it meanwhile.
 */
export function refusalOf(err: unknown, locale: string, timeZone?: string): Refusal {
  const status = err instanceof OpenBaseError ? err.status : 0
  if (err instanceof OpenBaseError && err.code === 'overlap') {
    const other = overlappedOf(err)
    if (!other) return { key: 'errorOverlapAny' }
    const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone }).format(new Date(other.start))
    const time = (iso: string) => new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone }).format(new Date(iso))
    return { key: 'errorOverlap', values: { day, start: time(other.start), end: time(other.end) } }
  }
  if (status === 403) return { key: 'errorForbidden' }
  if (status === 409) return { key: 'errorConflict' }
  if (status === 400) return { key: 'errorInvalid' }
  return { key: 'errorFailed' }
}
