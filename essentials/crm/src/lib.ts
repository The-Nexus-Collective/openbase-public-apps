import { useMemo } from 'react'
import { useMe, useReadAction } from '@openbase/app-sdk/react'
import { notify, useShellContext, useStrings } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../openbase.app'
import { strings, type Key } from '../shared/strings'
import { DEFAULT_CRM_CUSTOMERS, DEFAULT_CRM_DEAL_TERM, DEFAULT_CRM_INQUIRIES, type ActivityKind, type CrmCustomerMode, type CrmDealTerm, type LegalBasis, type StageKind } from '../shared/constants'

type Collections = (typeof app)['collections']
export type Rec<K extends keyof Collections> = RecordOf<Collections[K]>

export type Stage = { pipeline: string; key: string; order: number; probability: number; kind: StageKind; labels: Record<string, string> }
export type Pipeline = { key: string; isDefault: boolean; labels: Record<string, string> }
export type Pipelines = { pipelines: Pipeline[]; stages: Stage[] }
export type Sum = { currency: string; amount: number }
export type PersonRow = Rec<'people'> & { organizationName: string | null; jobTitle: string | null }
export type DealRow = Rec<'deals'> & { organizationName: string | null; personName: string | null }

export const ORG_COLLECTIONS = ['organizations', 'organizationDomains', 'affiliations', 'deals'] as const
export const PEOPLE_COLLECTIONS = ['people', 'affiliations', 'organizations', 'personEmails'] as const
export const DEAL_COLLECTIONS = ['deals', 'organizations', 'people', 'stages', 'pipelines'] as const
export const TIMELINE_COLLECTIONS = ['activities'] as const

/** The person's strings, locale and what OpenCRM lets them do (the platform still enforces it). */
export function useCrm() {
  const { t, locale, language } = useStrings(strings)
  const { user, access } = useMe(app)
  const admin = Boolean(access && (access.isAdmin || access.roles.includes('crmAdmin')))
  const editor = admin || Boolean(access?.roles.includes('editor'))
  const shell = useShellContext()
  const fmt = useMemo(() => formatters(locale), [locale])
  return { t, locale, language, me: user?.id ?? null, admin, editor, phone: shell.formFactor === 'phone', ...fmt }
}

export type Crm = ReturnType<typeof useCrm>

export type Setup = { customers: CrmCustomerMode; inquiries: boolean; dealTerm: CrmDealTerm; hasDeals: boolean; configured: boolean }
const SETUP_COLLECTIONS = ['crmSettings', 'deals'] as const
type DealWord = 'deal' | 'deals' | 'newDeal' | 'dealsEmpty' | 'dealsEmptyHint' | 'noDealsHere'

/**
 * How the workspace works (ADR 0095 §14): who its customers are, whether it tracks inquiries
 * and the word it uses for them. Until it loads, the small default applies.
 */
export function useSetup() {
  const { t } = useCrm()
  const { data } = useReadAction<Setup>(app, 'crmSetup', {}, { collections: SETUP_COLLECTIONS })
  const setup: Setup = data ?? { customers: DEFAULT_CRM_CUSTOMERS, inquiries: DEFAULT_CRM_INQUIRIES, dealTerm: DEFAULT_CRM_DEAL_TERM, hasDeals: false, configured: true }
  const term = setup.dealTerm
  return {
    ...setup,
    loaded: Boolean(data),
    /** Whether inquiries (or deals) show anywhere: switched on, or some already exist. */
    showsDeals: setup.inquiries || setup.hasDeals,
    /** The workspace's own word for a deal, e.g. "New inquiry". */
    word: (key: DealWord): string => t(term === 'deals' ? key : (`${key}.${term}` as Key)),
  }
}
export type T = Crm['t']

/** Decimal places of a currency's minor unit, e.g. 2 for EUR, 0 for JPY. */
export function minorDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

export function toMinor(major: number, currency: string): number {
  return Math.round(major * 10 ** minorDigits(currency))
}

export function toMajor(minor: number, currency: string): number {
  return minor / 10 ** minorDigits(currency)
}

function formatters(locale: string) {
  const dateFmt = safeFormat(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }))
  const dateTimeFmt = safeFormat(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }))
  const numberFmt = safeFormat(() => new Intl.NumberFormat(locale))
  const money = (minor: number | null | undefined, currency: string | null | undefined): string => {
    if (typeof minor !== 'number' || !currency) return ''
    try {
      return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: minorDigits(currency) }).format(toMajor(minor, currency))
    } catch {
      return `${toMajor(minor, currency)} ${currency}`
    }
  }
  return {
    date: (iso: string | null | undefined) => (iso ? (dateFmt?.format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso)) ?? iso) : ''),
    dateTime: (iso: string | null | undefined) => (iso ? (dateTimeFmt?.format(new Date(iso)) ?? iso) : ''),
    number: (n: number) => numberFmt?.format(n) ?? String(n),
    money,
    sums: (sums: readonly Sum[]) => sums.map((s) => money(s.amount, s.currency)).join(' · '),
    collator: new Intl.Collator(locale, { numeric: true, sensitivity: 'base' }),
  }
}

function safeFormat<F>(make: () => F): F | null {
  try {
    return make()
  } catch {
    return null
  }
}

/** A pipeline's or stage's name in the person's language, then English, then its key. */
export function labelOf(labels: Record<string, string> | null | undefined, language: string, fallback: string): string {
  const short = language.split('-')[0] ?? language
  return labels?.[language] || labels?.[short] || labels?.en || fallback
}

const ERROR_KEYS: Record<string, Key> = {
  forbidden: 'errorForbidden',
  conflict: 'errorConflict',
  not_found: 'errorNotFound',
  invalid: 'errorInvalid',
}

/** Runs one action and shows a refusal as a notice in the person's language; true when it went through. */
export async function attempt(t: T, run: () => Promise<unknown>, done?: string): Promise<boolean> {
  try {
    await run()
    if (done) void notify({ message: done, tone: 'success' })
    return true
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : ''
    void notify({ message: t(ERROR_KEYS[code] ?? 'errorGeneric'), tone: 'danger' })
    return false
  }
}

export const ORG_STATE_TONES = { prospect: 'info', customer: 'success', former: 'neutral', merged: 'neutral' } as const
export const PERSON_STATE_TONES = { prospect: 'info', customer: 'success', former: 'neutral', merged: 'neutral', erased: 'danger' } as const
export const DEAL_STATE_TONES = { open: 'info', won: 'success', lost: 'danger' } as const
export const STATE_COLORS: Record<string, string> = { prospect: '#2563eb', customer: '#16a34a', former: '#6b7280', merged: '#9ca3af', erased: '#dc2626', open: '#2563eb', won: '#16a34a', lost: '#dc2626' }

export const ACTIVITY_ICONS: Record<ActivityKind, string> = {
  note: 'document',
  email: 'mail',
  call: 'phone',
  meeting: 'video',
  signature: 'pen',
  touch: 'hand',
  task: 'check',
  other: 'circle',
}

export const stateKey = (state: string): Key => `state.${state}` as Key
export const legalBasisKey = (basis: LegalBasis): Key => `legalBasis.${basis}` as Key
export const activityKey = (kind: ActivityKind): Key => `activity.${kind}` as Key

/** Text of a CSV cell, quoted when needed; formulas are defused for spreadsheet programs. */
export function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return ''
  let s = String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function csvOf(header: readonly string[], rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

const COMMON_LANGUAGES = ['de', 'en', 'pl', 'nb', 'fr', 'it', 'es', 'nl', 'pt', 'da', 'sv', 'fi', 'cs', 'sk', 'hu', 'ro', 'tr', 'el', 'uk', 'ru', 'ar', 'zh', 'ja', 'ko'] as const

/** Languages to pick for a person, named in the viewer's language, plus the person's own if it is not among them. */
export function languageOptions(locale: string, current: string | null | undefined): Array<{ value: string; label: string }> {
  const names = safeFormat(() => new Intl.DisplayNames([locale], { type: 'language' }))
  const label = (code: string) => {
    try {
      return names?.of(code) ?? code
    } catch {
      return code
    }
  }
  const codes: string[] = [...COMMON_LANGUAGES]
  if (current && !codes.includes(current)) codes.unshift(current)
  return codes.map((code) => ({ value: code, label: label(code) })).sort((a, b) => a.label.localeCompare(b.label, locale))
}
