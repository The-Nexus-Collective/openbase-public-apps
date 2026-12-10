import { useMe, useReadAction } from '@openbase/app-sdk/react'
import { notify, useStrings } from '@openbase/app-sdk/ui'
import { OpenBaseError } from '@openbase/app-sdk'
import app from '../openbase.app'
import { moneyOf, type Value } from '../rules/core'
import { listItemKey, monthText, strings, type Key } from '../shared/strings'
import { hrName } from '../shared/hr-names'
import type { PayrollNames } from '../shared/export-words'

export function useT() {
  const { t, locale } = useStrings(strings)
  return { t, locale }
}

export type T = ReturnType<typeof useT>['t']

/** HR Core's word for a value of one of its contracts in the reader's language, Payroll data's own (`own`) while HR Core names none (OPEN-267 #32). */
export function useHrNames() {
  const { language } = useStrings(strings)
  const { data } = useReadAction<Required<PayrollNames>>(app, 'hrNames', {}, { collections: [] })
  return (contract: keyof PayrollNames, field: string, value: string, own: string) => hrName(data?.[contract], field, value, language, own)
}

export type HrNameOf = ReturnType<typeof useHrNames>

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

export type TeamOf = { legalEntity: string; name: string; country: string | null; kind: 'payroll' | 'advisor'; timeZone: string }

/**
 * What the signed-in person does here: payroll admin, payroll for every
 * legal entity, payroll for some (their teams), or advisor of some.
 */
export function useRoles(): { admin: boolean; payroll: boolean; allEntities: boolean; advisorOf: TeamOf[]; payrollOf: string[]; me: string | null; loading: boolean } {
  const { user } = useMe(app)
  const res = useReadAction<{ admin: boolean; payroll: boolean; teams: TeamOf[] }>(app, 'myAccess', {}, { collections: ['teams'] })
  const d = res.data
  const teams = d?.teams ?? []
  return {
    admin: Boolean(d?.admin),
    allEntities: Boolean(d?.payroll),
    payroll: Boolean(d?.payroll) || teams.some((x) => x.kind === 'payroll'),
    advisorOf: teams.filter((x) => x.kind === 'advisor'),
    payrollOf: teams.filter((x) => x.kind === 'payroll').map((x) => x.legalEntity),
    me: user?.id ?? null,
    loading: !d,
  }
}

/** The legal entity a page starts on: the one the person does payroll for in its team, else the first. */
export function startEntity<E extends { ref: string }>(entities: readonly E[], payrollOf: readonly string[]): E | undefined {
  return entities.find((e) => payrollOf.includes(e.ref)) ?? entities[0]
}

export function formatDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return ''
  const d = iso.length === 10 ? new Date(`${iso}T12:00:00Z`) : new Date(iso)
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', ...(iso.length === 10 ? { timeZone: 'UTC' } : {}) }).format(d)
}

/** A month (YYYY-MM) in the person's language, e.g. "November 2026". */
export const formatMonth = (month: string | null | undefined, locale: string): string => (month ? monthText(month, locale) : '')

/** A country by its name in the person's language ("Germany", "Niemcy"), never its code. */
export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}

export function formatMoney(amount: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount)
}

const UNITLESS = new Set(['count', 'ratio', 'flag', 'list'])

/** A value of the country rules in the person's language: money with its currency, lists joined, flags as yes or no. */
export function formatValue(t: T, value: Value, unit: string, locale: string, key = ''): string {
  const money = moneyOf(value)
  if (money) return unit === 'money-per-hour' ? t('perHour', { amount: formatMoney(money.amount, money.currency, locale) }) : formatMoney(money.amount, money.currency, locale)
  if (typeof value === 'boolean') return value ? t('yes') : t('no')
  if (unit === 'day-of-month' && typeof value === 'number') return t('dayOfMonth', { day: value })
  if (unit === 'month-day' && typeof value === 'string' && /^\d{2}-\d{2}$/.test(value)) return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`2000-${value}T12:00:00Z`))
  if (typeof value === 'number') return UNITLESS.has(unit) ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value) : `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)} ${t(`unit_${unit.replace(/-/g, '_')}` as Key, { count: value })}`
  if (Array.isArray(value)) return value.map((v) => t(listItemKey(key, String(v)))).join(', ')
  return String(value)
}

export const RULES_TEXT = { reviewed: 'rulesReviewed', 'not-reviewed': 'rulesNotReviewed', 'no-rules': 'rulesNone', 'no-country': 'rulesNoCountry' } as const satisfies Record<string, Key>
export type RulesState = keyof typeof RULES_TEXT
