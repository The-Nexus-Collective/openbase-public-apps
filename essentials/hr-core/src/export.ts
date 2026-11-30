import type { CustomField } from '@openbase/app-sdk'
import type { PersonRow } from './hr'
import type { T } from './i18n'

/** The fields a workspace added that the export adds as columns, after HR Core's own. */
export type CustomColumns = { person: readonly CustomField[]; employment: readonly CustomField[]; names: ReadonlyMap<string, string> }

/**
 * The people list as CSV: semicolons and a byte order mark, so spreadsheet
 * programs in German and other locales open it with umlauts and columns
 * intact. Values that start like a formula are quoted with a leading
 * apostrophe, so a name never runs as one.
 */
export function peopleCsv(rows: readonly PersonRow[], t: T, locale: string, custom: CustomColumns = { person: [], employment: [], names: new Map() }): string {
  const cell = (v: string | null | undefined) => {
    const text = v ?? ''
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
    return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  const date = (d: string | null) => (d ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)) : '')
  const value = (f: CustomField, v: unknown): string => {
    if (v === null || v === undefined) return ''
    if (f.type === 'boolean') return v === true ? t('yes') : t('no')
    if (f.type === 'date') return date(String(v))
    if (f.type === 'number') return typeof v === 'number' ? new Intl.NumberFormat(locale).format(v) : String(v)
    if (f.type === 'person') return custom.names.get(String(v)) ?? ''
    if (f.type === 'people') return (Array.isArray(v) ? v : []).map((id) => custom.names.get(String(id)) ?? '').filter(Boolean).join(', ')
    return String(v)
  }
  const head = [t('lastName'), t('firstName'), t('displayName'), t('workEmail'), t('state'), t('jobTitle'), t('team'), t('location'), t('legalEntity'), t('startDate'), t('exitDate'), ...custom.person.map((f) => f.label), ...custom.employment.map((f) => f.label)]
  const lines = rows.map((p) =>
    [
      p.lastName,
      p.firstName,
      p.name,
      p.workEmail,
      t(`state_${p.state}`),
      p.jobTitle,
      p.teamName,
      p.locationName,
      p.legalEntityName,
      date(p.startDate),
      date(p.exitDate),
      ...custom.person.map((f) => value(f, p.custom.person[`$${f.key}`])),
      ...custom.employment.map((f) => value(f, p.custom.employment[`$${f.key}`])),
    ]
      .map(cell)
      .join(';'),
  )
  return `﻿${[head.map(cell).join(';'), ...lines].join('\r\n')}\r\n`
}

export type DisabilityRow = { name: string; personnelNumber: string | null; legalEntity: string | null; degree: number | null; equalStatus: boolean; validUntil: string | null; from: string; to: string }

/** Severely disabled people and those of equal status for one year, as the yearly notice under § 163 SGB IX needs them. */
export function disabilityCsv(rows: readonly DisabilityRow[], t: T, locale: string): string {
  const cell = (v: string | null | undefined) => {
    const text = v ?? ''
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
    return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  const date = (d: string | null) => (d ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)) : '')
  const head = [t('name'), t('personnelNumber'), t('legalEntity'), t('disabilityDegree'), t('disabilityEqualStatus'), t('validUntil'), t('employedFrom'), t('employedTo')]
  const lines = rows.map((r) => [r.name, r.personnelNumber, r.legalEntity, r.degree === null ? '' : String(r.degree), r.equalStatus ? t('yes') : t('no'), date(r.validUntil), date(r.from), date(r.to)].map(cell).join(';'))
  return `\ufeff${[head.map(cell).join(';'), ...lines].join('\r\n')}\r\n`
}
