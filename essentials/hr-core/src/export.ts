import type { CustomField } from '@openbase/app-sdk'
import { tableCsv, type CsvColumn, type CsvValue } from '../shared/table-csv'
import type { PersonRow } from './hr'
import type { T } from './i18n'

/** The fields a workspace added that the export adds as columns, after HR Core's own. */
export type CustomColumns = { person: readonly CustomField[]; employment: readonly CustomField[]; names: ReadonlyMap<string, string> }

/** The people list as CSV in the reader's language (shared/table-csv.ts): headers, separator, numbers and days follow it. */
export function peopleCsv(rows: readonly PersonRow[], t: T, locale: string, custom: CustomColumns = { person: [], employment: [], names: new Map() }): string {
  const day = (d: string | null) => (d ? { day: d } : null)
  const value = (f: CustomField, v: unknown): CsvValue => {
    if (v === null || v === undefined) return ''
    if (f.type === 'boolean') return v === true ? t('yes') : t('no')
    if (f.type === 'date') return day(String(v))
    if (f.type === 'number') return typeof v === 'number' ? v : String(v)
    if (f.type === 'person') return custom.names.get(String(v)) ?? ''
    if (f.type === 'people') return (Array.isArray(v) ? v : []).map((id) => custom.names.get(String(id)) ?? '').filter(Boolean).join(', ')
    return String(v)
  }
  const columns: CsvColumn<PersonRow>[] = [
    { header: t('lastName'), value: (p) => p.lastName },
    { header: t('firstName'), value: (p) => p.firstName },
    { header: t('displayName'), value: (p) => p.name },
    { header: t('workEmail'), value: (p) => p.workEmail },
    { header: t('state'), value: (p) => t(`state_${p.state}`) },
    { header: t('jobTitle'), value: (p) => p.jobTitle },
    { header: t('team'), value: (p) => p.teamName },
    { header: t('location'), value: (p) => p.locationName },
    { header: t('legalEntity'), value: (p) => p.legalEntityName },
    { header: t('startDate'), value: (p) => day(p.startDate) },
    { header: t('exitDate'), value: (p) => day(p.exitDate) },
    ...custom.person.map((f) => ({ header: f.label, value: (p: PersonRow) => value(f, p.custom.person[`$${f.key}`]) })),
    ...custom.employment.map((f) => ({ header: f.label, value: (p: PersonRow) => value(f, p.custom.employment[`$${f.key}`]) })),
  ]
  return tableCsv(columns, rows, locale)
}

export type DisabilityRow = { name: string; personnelNumber: string | null; legalEntity: string | null; degree: number | null; equalStatus: boolean; validUntil: string | null; from: string; to: string }

/** Severely disabled people and those of equal status for one year, as the yearly notice under § 163 SGB IX needs them. */
export function disabilityCsv(rows: readonly DisabilityRow[], t: T, locale: string): string {
  const columns: CsvColumn<DisabilityRow>[] = [
    { header: t('name'), value: (r) => r.name },
    { header: t('personnelNumber'), value: (r) => r.personnelNumber },
    { header: t('legalEntity'), value: (r) => r.legalEntity },
    { header: t('disabilityDegree'), value: (r) => r.degree },
    { header: t('disabilityEqualStatus'), value: (r) => (r.equalStatus ? t('yes') : t('no')) },
    { header: t('validUntil'), value: (r) => (r.validUntil ? { day: r.validUntil } : null) },
    { header: t('employedFrom'), value: (r) => ({ day: r.from }) },
    { header: t('employedTo'), value: (r) => ({ day: r.to }) },
  ]
  return tableCsv(columns, rows, locale)
}
