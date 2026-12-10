import { useReadAction } from '@openbase/app-sdk/react'
import { notify, useStrings } from '@openbase/app-sdk/ui'
import { OpenBaseError, type Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import { strings, type Key } from '../shared/strings'

export function useT() {
  const { t, locale } = useStrings(strings)
  /** A day `YYYY-MM-DD` as the reader's language writes it. */
  const date = (day: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
  /** An amount in its currency as the reader's language writes it, without cents. */
  const money = (m: Money | null | undefined) => (m ? new Intl.NumberFormat(locale, { style: 'currency', currency: m.currency, maximumFractionDigits: 0 }).format(Number(m.amount)) : '')
  /** A percent with one decimal at most, in the reader's language; the sign stays on the number's line. */
  const percent = (n: number | null | undefined) => (n === null || n === undefined ? '' : new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n) + '\u00a0%')
  return { t, date, money, percent, locale }
}

export type T = ReturnType<typeof useT>['t']

/** Runs an action and tells the person in their language when it fails. */
export async function attempt(t: T, run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run()
    return true
  } catch (err) {
    const status = err instanceof OpenBaseError ? err.status : 0
    const key: Key = status === 403 ? 'errorForbidden' : status === 409 ? 'errorConflict' : status === 400 ? 'errorInvalid' : 'errorFailed'
    void notify({ message: t(key), tone: 'danger' })
    return false
  }
}

export function useAccess(): { hr: boolean; loading: boolean } {
  const res = useReadAction<{ hr: boolean }>(app, 'myAccess', {}, { collections: [] })
  return { hr: Boolean(res.data?.hr), loading: res.loading }
}
