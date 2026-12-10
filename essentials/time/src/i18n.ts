import { useCollection, useMe } from '@openbase/app-sdk/react'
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

export type Access = {
  /** Workspace admins and the role HR Time admin: everything. */
  admin: boolean
  /** Settings per legal entity and policies: admins and the role HR Time setup. */
  setup: boolean
  /** Months, exports and account bookings: admins and the role HR Time payroll. */
  payroll: boolean
  /** HR for some legal entities only (Settings → HR for some legal entities). */
  scoped: boolean
  /** The legal entities they are HR for, when `scoped`. */
  scopes: string[]
  /** Any of the above: HR's pages are in their navigation. */
  hr: boolean
  manager: boolean
  me: string | null
  reports: string[]
  loading: boolean
}

/** What the signed-in person may do in Time, as the server checks it (`requireSetup`, `requirePayroll`, `scopesOf`). */
export function useAccess(): Access {
  const { user, access } = useMe(app)
  const me = user?.id ?? null
  const { items: scopes } = useCollection(app, 'hrScopes', { where: { person: me ?? '00000000-0000-4000-8000-000000000000' }, limit: 1 })
  const roles = access?.roles ?? []
  const admin = Boolean(access?.isAdmin || roles.includes('timeAdmin'))
  const setup = admin || roles.includes('timeSetup')
  const payroll = admin || roles.includes('timePayroll')
  const mine = scopes.flatMap((s) => (Array.isArray(s.legalEntities) ? (s.legalEntities as string[]) : []))
  const scoped = mine.length > 0
  const reports = access?.reports ?? []
  return { admin, setup, payroll, scoped, scopes: mine, hr: setup || payroll || scoped, manager: reports.length > 0, me, reports, loading: access === null }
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

/** A country in the person's language: "Germany", "Niemcy". The two letters only when the browser has no name for it. */
export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code.toUpperCase()) ?? code
  } catch {
    return code
  }
}

/** A month (YYYY-MM) by name in the person's language: "November 2026", "listopad 2026". */
export function monthName(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`))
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

/** Warnings that tell HR what to do: the person reads them in words of their own (`rule_…_own`). */
const OWN_TEXT: Readonly<Record<string, Key>> = { 'pl.PL30.saturday-holiday': 'rule_pl_PL30_saturday_holiday_own' }

/** A warning of the country rules in the person's language, its numbers in their number format; `own` when it is the reader's own. */
export function findingText(t: T, f: ShownFinding, locale: string, own = false): string {
  const data = Object.fromEntries(Object.entries(f.data ?? {}).map(([k, v]) => [k, typeof v === 'number' ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(v) : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? formatDate(String(v), locale) : String(v)]))
  const key = (own && OWN_TEXT[f.rule]) || ruleKey(f.rule)
  return t(key, { ...data, ...countOf(f.rule, f.data) })
}

export const findingsOf = (v: unknown): ShownFinding[] => (Array.isArray(v) ? (v as ShownFinding[]).filter((f) => f && typeof f.rule === 'string') : [])
