import type { Key } from '../shared/strings'
import { tableCsv, type CsvColumn } from '../shared/table-csv'
import { formatNumber, typeName, type T } from './i18n'

export type MonthRow = { personnelNumber: string; person: string; category: string; type: string; name: string | null; from: string; to: string; amount: number; unit: string; days: number; certificate: string }
export type BalanceRow = { personnelNumber: string; person: string; year: number; part: string; granted: number; taken: number; expired: number; left: number; expiresOn: string; unit: string }
export type PlanRow = { person: string; type: string; healthType?: string | null; startDate: string; endDate: string; state: string }

const unitName = (t: T, unit: string) => t(unit === 'hours' ? 'unit_hours' : 'unit_days')

/** The month's absences for payroll (L19), in the reader's language (shared/table-csv.ts). */
export function monthCsv(rows: readonly MonthRow[], nameOf: (person: string) => string, t: T, locale: string): string {
  const columns: CsvColumn<MonthRow>[] = [
    { header: t('personnelNumber'), value: (r) => r.personnelNumber },
    { header: t('person'), value: (r) => nameOf(r.person) },
    { header: t('category'), value: (r) => t(`category-${r.category}` as Key) },
    { header: t('type'), value: (r) => typeName(t, r.type, r.name) },
    { header: t('from'), value: (r) => ({ day: r.from }) },
    { header: t('until'), value: (r) => ({ day: r.to }) },
    { header: t('takes'), value: (r) => `${formatNumber(r.amount, locale)} ${unitName(t, r.unit)}` },
    { header: t('calendarDays'), value: (r) => r.days },
    { header: t('sickNote'), value: (r) => (r.certificate ? t(`certificate_${r.certificate}` as Key) : '') },
  ]
  return tableCsv(columns, rows, locale)
}

/** Every account's balance, as numbers a spreadsheet sums. */
export function balancesCsv(rows: readonly BalanceRow[], nameOf: (person: string) => string, t: T, locale: string): string {
  const columns: CsvColumn<BalanceRow>[] = [
    { header: t('personnelNumber'), value: (r) => r.personnelNumber },
    { header: t('person'), value: (r) => nameOf(r.person) },
    { header: t('year'), value: (r) => String(r.year) },
    { header: t('part'), value: (r) => t(`part_${r.part}` as Key) },
    { header: t('granted'), value: (r) => r.granted },
    { header: t('taken'), value: (r) => r.taken },
    { header: t('kind_expiry'), value: (r) => r.expired ?? 0 },
    { header: t('left'), value: (r) => r.left },
    { header: t('expires'), value: (r) => (r.expiresOn ? { day: r.expiresOn } : null) },
    { header: t('unit'), value: (r) => unitName(t, r.unit) },
  ]
  return tableCsv(columns, rows, locale)
}

/** The year's leave plan (PL11). */
export function planCsv(rows: readonly PlanRow[], nameOf: (person: string) => string, t: T, locale: string): string {
  const columns: CsvColumn<PlanRow>[] = [
    { header: t('person'), value: (r) => nameOf(r.person) },
    { header: t('type'), value: (r) => typeName(t, r.healthType || r.type) },
    { header: t('from'), value: (r) => ({ day: r.startDate }) },
    { header: t('until'), value: (r) => ({ day: r.endDate }) },
    { header: t('state'), value: (r) => t(`state_${r.state}` as Key) },
  ]
  return tableCsv(columns, rows, locale)
}
