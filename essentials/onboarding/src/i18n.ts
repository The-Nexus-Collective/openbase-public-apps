import { useReadAction } from '@openbase/app-sdk/react'
import { notify, useStrings } from '@openbase/app-sdk/ui'
import { OpenBaseError } from '@openbase/app-sdk'
import app from '../openbase.app'
import { textFor, type Texts } from '../engine'
import { strings, type Key } from '../shared/strings'
import { hrName, type HrNames } from '../shared/hr-names'

export function useT() {
  const { t, locale } = useStrings(strings)
  /** A text HR wrote per language, in the reader's language. */
  const tx = (texts: unknown) => textFor((texts ?? {}) as Texts, locale)
  /** A language's name in the reader's language, e.g. `pl` → "Polish". */
  const language = (code: string) => new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code
  /** A country's name in the reader's language, e.g. `PL` → "Poland". */
  const country = (code: string) => new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code
  /** A day `YYYY-MM-DD` as the reader's language writes it. */
  const date = (day: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
  return { t, tx, language, country, date, locale }
}

export type T = ReturnType<typeof useT>['t']

/** HR Core's word for a value of employment@1 in the reader's language, Onboarding's own (`own`) while HR Core names none (OPEN-267 #32). */
export function useHrNames() {
  const { language } = useStrings(strings)
  const { data } = useReadAction<{ fields: HrNames }>(app, 'hrNames', {}, { collections: [] })
  return (field: string, value: string, own: string) => hrName(data?.fields, field, value, language, own)
}

/** Refusals the server names with a reason, each with a string that says why and what to do. */
export const REASONS: ReadonlyMap<string, Key> = new Map([
  ['private_email_unavailable', 'errorPrivateEmail'],
  ['private_email_missing', 'errorPrivateEmailMissing'],
  // HR Leave refused the previous employer's figures (OPEN-228).
  ['leave_no_account', 'errorLeaveNoAccount'],
  ['leave_not_hr', 'errorLeaveNotHr'],
  ['leave_unavailable', 'errorLeaveUnavailable'],
])

/** Runs an action and tells the person in their language when it fails. */
export async function attempt(t: T, run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run()
    return true
  } catch (err) {
    const status = err instanceof OpenBaseError ? err.status : 0
    const reason = err instanceof OpenBaseError ? REASONS.get(err.code) : undefined
    const key: Key = reason ?? (status === 403 ? 'errorForbidden' : status === 409 ? 'errorConflict' : status === 400 ? 'errorInvalid' : 'errorFailed')
    void notify({ message: t(key), tone: 'danger' })
    return false
  }
}

export function useAccess(): { hr: boolean; loading: boolean } {
  const res = useReadAction<{ hr: boolean }>(app, 'myAccess', {}, { collections: [] })
  return { hr: Boolean(res.data?.hr), loading: res.loading }
}
