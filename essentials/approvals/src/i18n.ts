import { useMe } from '@openbase/app-sdk/react'
import { notify, useShellContext } from '@openbase/app-sdk/ui'
import { OpenBaseError } from '@openbase/app-sdk'
import app from '../openbase.app'
import { languageOf, textFor, type Key } from '../shared/i18n'

export { titles } from '../shared/i18n'

export function useT() {
  const { locale } = useShellContext()
  const lang = languageOf(locale)
  return { t: textFor(lang), locale: locale || lang, lang }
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

/** Whether the signed-in person sets up Approvals: workspace admins and the role Approval admin. */
export function useAdmin(): { admin: boolean; me: string | null; loading: boolean } {
  const { user, access } = useMe(app)
  return { admin: Boolean(access?.isAdmin || access?.roles.includes('approvalAdmin')), me: user?.id ?? null, loading: access === null }
}

export function formatDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return ''
  const d = iso.length === 10 ? new Date(`${iso}T12:00:00Z`) : new Date(iso)
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', ...(iso.length === 10 ? { timeZone: 'UTC' } : {}) }).format(d)
}
