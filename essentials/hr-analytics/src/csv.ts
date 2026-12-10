import type { changes, Dimension, snapshot, trend } from '../shared/analytics'
import type { upcomingBirthdays } from '../shared/birthdays'
import type { genderReport } from '../shared/gender'
import { birthdayLabel, changeLabel, costSplit, exitLabel, numbers, ownWords, reasonLabel, relationshipLabel, valueLabel, type NameOf } from './format'
import type { T } from './i18n'
import { csvFormat, toCsv, type CsvDay, type CsvValue } from '../shared/table-csv'

export type SnapshotResult = ReturnType<typeof snapshot> & { payReadable?: boolean }
export type TrendResult = ReturnType<typeof trend>
export type ChangesResult = ReturnType<typeof changes>
export type BirthdaysResult = ReturnType<typeof upcomingBirthdays>
export type GenderResult = ReturnType<typeof genderReport> & { payReadable?: boolean }

/** A report as a file in the reader's language (shared/table-csv.ts). Counts and FTE go in as numbers, so a spreadsheet sums them; money and percentages keep their signs. */
const csv = (locale: string, rows: readonly (readonly CsvValue[])[]): string => toCsv(rows, csvFormat(locale))
const round2 = (v: number) => Math.round(v * 100) / 100
const round1 = (v: number) => Math.round(v * 10) / 10
const day = (d: string): CsvDay => ({ day: d })

/** Pay columns only when the reader may read pay; the others never see that there could be any. */
export const hasPay = (r: SnapshotResult) => r.people.some((p) => p.pay)

export function snapshotCsv(r: SnapshotResult, t: T, locale: string, n: NameOf = ownWords): string {
  const f = numbers(locale)
  const pay = hasPay(r)
  return csv(locale, [
    [t('name'), t('team'), t('location'), t('legalEntity'), t('relationship'), t('jobTitle'), t('costCenter'), t('manager'), t('fte'), t('started'), t('yearsHere'), ...(pay ? [t('payYear'), t('payFullTime')] : [])],
    ...r.people.map((p) => [
      p.name,
      p.teamName,
      p.locationName,
      p.legalEntityName,
      relationshipLabel(t, p.relationship, n),
      p.jobTitle,
      costSplit(locale, p.costShares),
      p.managerName,
      p.fte === null ? '' : round2(p.fte),
      day(p.startDate),
      round1(p.tenureYears),
      ...(pay ? [p.pay ? f.yearly(p.pay) : '', p.payFullTime ? f.yearly(p.payFullTime) : ''] : []),
    ]),
  ])
}

export function groupsCsv(r: SnapshotResult, dimension: Dimension, t: T, locale: string, n: NameOf = ownWords): string {
  const f = numbers(locale)
  const pay = hasPay(r)
  const median = (g: SnapshotResult['groups'][number]) => (!g.pay ? '' : g.pay.median ? f.yearly(g.pay.median) : t('payMixed'))
  const cost = pay && dimension === 'costShare'
  const costOf = (g: SnapshotResult['groups'][number]) => (!g.cost ? '' : g.cost.total ? f.yearly(g.cost.total) : t('payMixed'))
  return csv(locale, [
    [t(dimension), t('headcount'), t('fte'), ...(pay ? [t('payMedian'), t('payCount')] : []), ...(cost ? [t('payCost')] : [])],
    ...r.groups.map((g) => [valueLabel(t, dimension, g.key, g.label, n), round2(g.headcount), round2(g.fte), ...(pay ? [median(g), g.pay ? round2(g.pay.count) : ''] : []), ...(cost ? [costOf(g)] : [])]),
  ])
}

export function trendCsv(r: TrendResult, t: T, locale: string): string {
  const f = numbers(locale)
  return csv(locale, [[t('month'), t('headcount'), t('fte'), t('hires'), t('exits')], ...r.months.map((m) => [f.monthLong(m.month), round2(m.headcount), round2(m.fte), round2(m.hires), round2(m.exits)])])
}

export function changesCsv(r: ChangesResult, t: T, locale: string, describe: (row: ChangesResult['changes'][number], side: 'from' | 'to') => string, n: NameOf = ownWords): string {
  const f = numbers(locale)
  const pay = r.changes.some((c) => c.kind === 'pay')
  const exits = r.changes.some((c) => c.kind === 'left')
  return csv(locale, [
    [t('date'), t('name'), t('change'), t('before'), t('after'), ...(exits ? [t('exitType')] : []), ...(pay ? [t('payPercent'), t('reason')] : [])],
    ...r.changes.map((c) => [
      day(c.date),
      c.name,
      changeLabel(t, c.kind),
      describe(c, 'from'),
      describe(c, 'to'),
      ...(exits ? [c.kind === 'left' ? exitLabel(t, c.exitType, n) : ''] : []),
      ...(pay ? [c.percent === null || c.percent === undefined ? '' : f.change(c.percent), c.kind === 'pay' ? reasonLabel(t, c.reason, n) : ''] : []),
    ]),
  ])
}

/** Day and month only, as the person shared them. */
export function birthdaysCsv(r: BirthdaysResult, t: T, locale: string): string {
  return csv(locale, [[t('name'), t('birthday'), t('inDaysColumn'), t('team'), t('location')], ...r.birthdays.map((b) => [b.name, birthdayLabel(locale, b.monthDay), round2(b.inDays), b.teamName, b.locationName])])
}

/** Hidden counts and figures stay empty, as HR Core shares them. */
export function genderCsv(r: GenderResult, t: T, locale: string, named: NameOf = ownWords): string {
  const f = numbers(locale)
  const name = (key: string, label: string | null) => (key === 'all' ? t('wholeCompany') : r.groupBy ? valueLabel(t, r.groupBy, key, label, named) : t('wholeCompany'))
  const n = (v: number | null) => (v === null ? '' : round2(v))
  const money = (v: { amount: string; currency: string } | null) => (v ? f.yearly(v) : '')
  const gap = (v: number | null) => (v === null ? '' : f.change(v))
  const rows: CsvValue[][] = [
    [r.groupBy ? t(r.groupBy) : t('group'), t('headcount'), t('women'), t('men'), t('diverse'), t('notStated')],
    ...[...(r.company ? [r.company] : []), ...r.groups].map((g) => [name(g.key, g.label), round2(g.headcount), n(g.female), n(g.male), n(g.diverse), n(g.notStated)]),
  ]
  if (r.pay.length) {
    rows.push([])
    rows.push([r.groupBy ? t(r.groupBy) : t('group'), t('currency'), t('meanWomen'), t('meanMen'), t('meanGap'), t('medianWomen'), t('medianMen'), t('medianGap')])
    for (const p of r.pay) {
      rows.push([
        name(p.key, p.label),
        p.currency,
        money(p.meanFemale),
        money(p.meanMale),
        gap(p.meanGap),
        money(p.medianFemale),
        money(p.medianMale),
        gap(p.medianGap),
      ])
    }
  }
  return csv(locale, rows)
}
