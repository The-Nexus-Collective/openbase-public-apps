import type { changes, Dimension, snapshot, trend } from '../shared/analytics'
import { changeLabel, exitLabel, numbers, reasonLabel, relationshipLabel, valueLabel } from './format'
import type { T } from './i18n'

export type SnapshotResult = ReturnType<typeof snapshot>
export type TrendResult = ReturnType<typeof trend>
export type ChangesResult = ReturnType<typeof changes>

/**
 * Semicolons and a byte order mark, so spreadsheet programs in German and
 * other locales open the file with umlauts and columns intact. A value that
 * starts like a formula gets a leading apostrophe, so a name never runs as one.
 */
function csv(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    const text = v === null || v === undefined ? '' : String(v)
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
    return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  return `﻿${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`
}

/** Pay columns only when the reader may read pay; the others never see that there could be any. */
export const hasPay = (r: SnapshotResult) => r.people.some((p) => p.pay)

export function snapshotCsv(r: SnapshotResult, t: T, locale: string): string {
  const f = numbers(locale)
  const pay = hasPay(r)
  return csv([
    [t('name'), t('team'), t('location'), t('legalEntity'), t('relationship'), t('jobTitle'), t('costCenter'), t('manager'), t('fte'), t('started'), t('yearsHere'), ...(pay ? [t('payYear'), t('payFullTime')] : [])],
    ...r.people.map((p) => [
      p.name,
      p.teamName,
      p.locationName,
      p.legalEntityName,
      relationshipLabel(t, p.relationship),
      p.jobTitle,
      p.costCenter,
      p.managerName,
      p.fte === null ? '' : f.n(p.fte),
      f.day(p.startDate),
      f.one(p.tenureYears),
      ...(pay ? [p.pay ? f.money(p.pay) : '', p.payFullTime ? f.money(p.payFullTime) : ''] : []),
    ]),
  ])
}

export function groupsCsv(r: SnapshotResult, dimension: Dimension, t: T, locale: string): string {
  const f = numbers(locale)
  const pay = hasPay(r)
  const median = (g: SnapshotResult['groups'][number]) => (!g.pay ? '' : g.pay.median ? f.money(g.pay.median) : t('payMixed'))
  return csv([
    [t(dimension), t('headcount'), t('fte'), ...(pay ? [t('payMedian'), t('payCount')] : [])],
    ...r.groups.map((g) => [valueLabel(t, dimension, g.key, g.label), g.headcount, f.n(g.fte), ...(pay ? [median(g), g.pay?.count ?? 0] : [])]),
  ])
}

export function trendCsv(r: TrendResult, t: T, locale: string): string {
  const f = numbers(locale)
  return csv([[t('month'), t('headcount'), t('fte'), t('hires'), t('exits')], ...r.months.map((m) => [m.month, m.headcount, f.n(m.fte), m.hires, m.exits])])
}

export function changesCsv(r: ChangesResult, t: T, locale: string, describe: (row: ChangesResult['changes'][number], side: 'from' | 'to') => string): string {
  const f = numbers(locale)
  const pay = r.changes.some((c) => c.kind === 'pay')
  return csv([
    [t('date'), t('name'), t('change'), t('before'), t('after'), t('exitType'), ...(pay ? [t('payPercent'), t('reason')] : [])],
    ...r.changes.map((c) => [
      f.day(c.date),
      c.name,
      changeLabel(t, c.kind),
      describe(c, 'from'),
      describe(c, 'to'),
      c.kind === 'left' ? exitLabel(t, c.exitType) : '',
      ...(pay ? [c.percent === null || c.percent === undefined ? '' : f.change(c.percent), c.kind === 'pay' ? reasonLabel(t, c.reason) : ''] : []),
    ]),
  ])
}
