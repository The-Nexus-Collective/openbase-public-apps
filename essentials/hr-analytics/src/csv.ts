import type { changes, Dimension, snapshot, trend } from '../shared/analytics'
import type { upcomingBirthdays } from '../shared/birthdays'
import type { genderReport } from '../shared/gender'
import { birthdayLabel, changeLabel, costSplit, exitLabel, numbers, ownWords, reasonLabel, relationshipLabel, valueLabel, type NameOf } from './format'
import type { T } from './i18n'

export type SnapshotResult = ReturnType<typeof snapshot> & { payReadable?: boolean }
export type TrendResult = ReturnType<typeof trend>
export type ChangesResult = ReturnType<typeof changes>
export type BirthdaysResult = ReturnType<typeof upcomingBirthdays>
export type GenderResult = ReturnType<typeof genderReport> & { payReadable?: boolean }

/**
 * Semicolons and a byte order mark, so spreadsheet programs in German and
 * other locales open the file with umlauts and columns intact. A value that
 * starts like a formula gets a leading apostrophe, so a name never runs as one.
 */
/** A number with its sign and maybe a percent sign, e.g. "+7.1 %": nothing a spreadsheet runs, so it keeps its sign without an apostrophe. */
const SIGNED_NUMBER = /^[+-]\d[\d.,\s\u00a0\u202f]*%?$/

function csv(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    const text = v === null || v === undefined ? '' : String(v)
    const safe = /^[=+\-@\t\r]/.test(text) && !SIGNED_NUMBER.test(text) ? `'${text}` : text
    return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  return `﻿${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`
}

/** The export's file name in the reader's language: the report's title and the day it counts, e.g. "Turnover, 7 Dec 2026.csv"; never characters a file system refuses. */
export function exportFileName(title: string, day: string): string {
  return `${`${title}, ${day}`.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 180)}.csv`
}

/** Pay columns only when the reader may read pay; the others never see that there could be any. */
export const hasPay = (r: SnapshotResult) => r.people.some((p) => p.pay)

export function snapshotCsv(r: SnapshotResult, t: T, locale: string, n: NameOf = ownWords): string {
  const f = numbers(locale)
  const pay = hasPay(r)
  return csv([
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
      p.fte === null ? '' : f.n(p.fte),
      f.day(p.startDate),
      f.one(p.tenureYears),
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
  return csv([
    [t(dimension), t('headcount'), t('fte'), ...(pay ? [t('payMedian'), t('payCount')] : []), ...(cost ? [t('payCost')] : [])],
    ...r.groups.map((g) => [valueLabel(t, dimension, g.key, g.label, n), f.n(g.headcount), f.n(g.fte), ...(pay ? [median(g), g.pay ? f.n(g.pay.count) : ''] : []), ...(cost ? [costOf(g)] : [])]),
  ])
}

export function trendCsv(r: TrendResult, t: T, locale: string): string {
  const f = numbers(locale)
  return csv([[t('month'), t('headcount'), t('fte'), t('hires'), t('exits')], ...r.months.map((m) => [f.monthLong(m.month), f.n(m.headcount), f.n(m.fte), f.n(m.hires), f.n(m.exits)])])
}

export function changesCsv(r: ChangesResult, t: T, locale: string, describe: (row: ChangesResult['changes'][number], side: 'from' | 'to') => string, n: NameOf = ownWords): string {
  const f = numbers(locale)
  const pay = r.changes.some((c) => c.kind === 'pay')
  const exits = r.changes.some((c) => c.kind === 'left')
  return csv([
    [t('date'), t('name'), t('change'), t('before'), t('after'), ...(exits ? [t('exitType')] : []), ...(pay ? [t('payPercent'), t('reason')] : [])],
    ...r.changes.map((c) => [
      f.day(c.date),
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
  const f = numbers(locale)
  return csv([[t('name'), t('birthday'), t('inDaysColumn'), t('team'), t('location')], ...r.birthdays.map((b) => [b.name, birthdayLabel(locale, b.monthDay), f.n(b.inDays), b.teamName, b.locationName])])
}

/** Hidden counts and figures stay empty, as HR Core shares them. */
export function genderCsv(r: GenderResult, t: T, locale: string, named: NameOf = ownWords): string {
  const f = numbers(locale)
  const name = (key: string, label: string | null) => (key === 'all' ? t('wholeCompany') : r.groupBy ? valueLabel(t, r.groupBy, key, label, named) : t('wholeCompany'))
  const n = (v: number | null) => (v === null ? '' : f.n(v))
  const money = (v: { amount: string; currency: string } | null) => (v ? f.yearly(v) : '')
  const gap = (v: number | null) => (v === null ? '' : f.change(v))
  const rows: (string | number | null)[][] = [
    [r.groupBy ? t(r.groupBy) : t('group'), t('headcount'), t('women'), t('men'), t('diverse'), t('notStated')],
    ...[...(r.company ? [r.company] : []), ...r.groups].map((g) => [name(g.key, g.label), f.n(g.headcount), n(g.female), n(g.male), n(g.diverse), n(g.notStated)]),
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
  return csv(rows)
}
