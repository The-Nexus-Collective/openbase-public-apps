import { useMe } from '@openbase/app-sdk/react'
import { notify, useStrings } from '@openbase/app-sdk/ui'
import { OpenBaseError } from '@openbase/app-sdk'
import app from '../openbase.app'
import { typeKey } from '../shared/catalog'
import { strings, type Key } from '../shared/strings'

export function useT() {
  const { t, locale } = useStrings(strings)
  return { t, locale }
}

export type T = ReturnType<typeof useT>['t']

/** Runs an action and tells the person in their language when it fails. */
export async function attempt(t: T, run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run()
    return true
  } catch (err) {
    const status = err instanceof OpenBaseError ? err.status : 0
    const issue = err instanceof OpenBaseError ? (err.issues?.[0] ?? err.message) : ''
    const key: Key = status === 403 ? 'errorForbidden' : status === 409 ? 'errorConflict' : status === 400 ? 'errorInvalid' : 'errorFailed'
    void notify({ message: t(key, { issue }), tone: 'danger' })
    return false
  }
}

/** Who the signed-in person is to Leave: HR for leave (admins and the role), a manager, or neither. */
export function useAccess(): { hr: boolean; manager: boolean; me: string | null; reports: string[] } {
  const { user, access } = useMe(app)
  return {
    hr: Boolean(access?.isAdmin || access?.roles.includes('leaveAdmin')),
    manager: Boolean(access?.isManager || access?.reports.length),
    me: user?.id ?? null,
    reports: access?.reports ?? [],
  }
}

export function formatDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return ''
  const d = iso.length === 10 ? new Date(`${iso}T12:00:00Z`) : new Date(iso)
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', ...(iso.length === 10 ? { timeZone: 'UTC' } : {}) }).format(d)
}

export function formatNumber(n: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n)
}

/** A type's name: the company type's own, else Leave's in the person's language. */
export function typeName(t: T, key: string | null | undefined, own?: string | null): string {
  if (own) return own
  if (!key) return t('away')
  return t(typeKey(key) as Key)
}

export function periodText(a: { startDate: string; endDate: string }, locale: string): string {
  return a.startDate === a.endDate ? formatDate(a.startDate, locale) : `${formatDate(a.startDate, locale)} – ${formatDate(a.endDate, locale)}`
}
