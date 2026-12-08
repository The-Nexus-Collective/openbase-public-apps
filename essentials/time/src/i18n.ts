import { useMe } from '@openbase/app-sdk/react'
import { notify, useStrings } from '@openbase/app-sdk/ui'
import { OpenBaseError } from '@openbase/app-sdk'
import app from '../openbase.app'
import { countOf, ruleKey } from '../shared/findings'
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
    const key: Key = status === 403 ? 'errorForbidden' : status === 409 ? 'errorConflict' : status === 400 ? 'errorInvalid' : 'errorFailed'
    void notify({ message: t(key), tone: 'danger' })
    return false
  }
}

/** Whether the signed-in person runs Time: workspace admins and the role Time admin. */
export function useTimeAdmin(): { admin: boolean; me: string | null; loading: boolean } {
  const { user, access } = useMe(app)
  return { admin: Boolean(access?.isAdmin || access?.roles.includes('timeAdmin')), me: user?.id ?? null, loading: access === null }
}

export function formatDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return ''
  const d = iso.length === 10 ? new Date(`${iso}T12:00:00Z`) : new Date(iso)
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', ...(iso.length === 10 ? { timeZone: 'UTC' } : {}) }).format(d)
}

export function formatTime(iso: string | null | undefined, locale: string): string {
  if (!iso) return ''
  return new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(new Date(iso))
}

/** Minutes as hours with two decimals, in the person's number format. */
export function formatHours(minutes: number, locale: string): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minutes / 60)
}

export const deviceZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/** The Monday of the week a day lies in. */
export function weekStart(day: string): string {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

/** A day and a time on the person's device as an instant. */
export const instant = (day: string, time: string): string => new Date(`${day}T${time}`).toISOString()

/** The day and time an instant shows on the device. */
export function localParts(iso: string): { day: string; time: string } {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return { day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

export type ShownFinding = { rule: string; data?: Record<string, string | number> | null }

/** A warning of the country rules in the person's language, its numbers in their number format. */
export function findingText(t: T, f: ShownFinding, locale: string): string {
  const data = Object.fromEntries(Object.entries(f.data ?? {}).map(([k, v]) => [k, typeof v === 'number' ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(v) : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? formatDate(String(v), locale) : String(v)]))
  return t(ruleKey(f.rule), { ...data, ...countOf(f.rule, f.data) })
}

export const findingsOf = (v: unknown): ShownFinding[] => (Array.isArray(v) ? (v as ShownFinding[]).filter((f) => f && typeof f.rule === 'string') : [])
