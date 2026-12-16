/**
 * Which pay transparency duties a legal entity has on a day, from its country's packs (C16) and its headcount. A
 * reading of the law to show HR what applies and why, each duty with its source and the as-of date of its pack.
 */
import type { DatedValue, Values } from '../rules/core'

export const DUTIES = ['criteria', 'progression', 'yearlyNotice', 'requestDirective', 'requestDe', 'requestRouteDe', 'payListDe', 'report', 'jointAssessment', 'payRegulationPl', 'applicantInfoPl'] as const
export type DutyKey = (typeof DUTIES)[number]

/** yes: applies; no: does not; option: the country may lift it; voluntary: may be done; onRequest: when a union asks. */
export type Applies = 'yes' | 'no' | 'option' | 'voluntary' | 'onRequest'

export type Duty = { key: DutyKey; applies: Applies; params: Record<string, string | number>; basis: DatedValue['basis']; source: string; url: string | null; note: string | null; country: string }

const rowOf = (rows: readonly DatedValue[], key: string, day: string): DatedValue | null =>
  rows.find((r) => r.key === key && r.validFrom <= day && (r.validUntil === null || day <= r.validUntil)) ?? null

/** What decides the German duties besides headcount: the largest establishment (§ 12(1)), tariff binding (§ 14) and whether there is a works council. */
export type EntityContext = { largestEstablishment?: number; tariff?: 'none' | 'bound' | 'applying' | null; worksCouncil?: boolean }

/** The duties of a legal entity of `country` with `headcount` people on `day`. */
export function dutiesFor(country: string | null, headcount: number, day: string, values: Values, rows: readonly DatedValue[], context: EntityContext = {}): Duty[] {
  const out: Duty[] = []
  const add = (key: DutyKey, applies: Applies, valueKey: string, params: Record<string, string | number> = {}) => {
    const r = rowOf(rows, valueKey, day)
    if (!r) return
    out.push({ key, applies, params, basis: r.basis, source: r.source, url: r.url ?? null, note: r.note ?? null, country: r.country })
  }
  const has = (key: string) => Boolean(rowOf(rows, key, day))
  const get = <T extends number | boolean | string[]>(key: string): T => values.get<T>(key, day)
  if (!has('eu.pay.answer.months')) return out

  add('criteria', 'yes', 'eu.pay.progression.exemptBelow')
  const exemptBelow = get<number>('eu.pay.progression.exemptBelow')
  add('progression', headcount < exemptBelow ? 'option' : 'yes', 'eu.pay.progression.exemptBelow', { below: exemptBelow })
  add('yearlyNotice', 'yes', 'eu.pay.notice.yearly')
  add('requestDirective', 'yes', 'eu.pay.answer.months', { months: get<number>('eu.pay.answer.months') })
  if (country === 'DE' && has('de.pay.request.threshold')) {
    const threshold = get<number>('de.pay.request.threshold')
    // § 12(1): the right exists in establishments of more than 200; a legal entity without establishments counts as one.
    const largest = context.largestEstablishment ?? headcount
    const right = largest > threshold
    add('requestDe', right ? 'yes' : 'no', 'de.pay.request.threshold', { threshold, months: get<number>('de.pay.request.answerMonths'), minOtherSex: get<number>('de.pay.request.minOtherSex'), largest })
    if (right && has('de.pay.request.worksCouncilRoute')) {
      const bound = context.tariff === 'bound' || context.tariff === 'applying'
      add('requestRouteDe', bound && context.worksCouncil ? 'yes' : 'no', 'de.pay.request.worksCouncilRoute', { tariff: context.tariff ?? 'none' })
    }
    if (right && context.worksCouncil && has('de.pay.payList')) add('payListDe', 'yes', 'de.pay.payList')
  }
  const yearly = get<number>('eu.pay.report.yearlyFrom')
  const threeYearly = get<number>('eu.pay.report.threeYearlyFrom')
  const small = get<number>('eu.pay.report.threeYearlySmallFrom')
  const firstYear = get<number>('eu.pay.report.firstYear')
  const smallFirstYear = get<number>('eu.pay.report.smallFirstYear')
  if (headcount >= yearly) add('report', 'yes', 'eu.pay.report.yearlyFrom', { every: 1, due: `${firstYear + 1}-06-07`, year: firstYear })
  else if (headcount >= threeYearly) add('report', 'yes', 'eu.pay.report.threeYearlyFrom', { every: 3, due: `${firstYear + 1}-06-07`, year: firstYear })
  else if (headcount >= small) add('report', 'yes', 'eu.pay.report.smallFirstYear', { every: 3, due: `${smallFirstYear + 1}-06-07`, year: smallFirstYear })
  else add('report', 'voluntary', 'eu.pay.report.threeYearlySmallFrom', { below: small })
  if (headcount >= small) add('jointAssessment', 'yes', 'eu.pay.assessment.gapPercent', { percent: get<number>('eu.pay.assessment.gapPercent'), months: get<number>('eu.pay.assessment.remedyMonths') })
  if (country === 'PL' && has('pl.pay.regulation.from')) {
    const from = get<number>('pl.pay.regulation.from')
    const onRequest = get<number>('pl.pay.regulation.onUnionRequest')
    add('payRegulationPl', headcount >= from ? 'yes' : headcount >= onRequest ? 'onRequest' : 'no', headcount >= from ? 'pl.pay.regulation.from' : 'pl.pay.regulation.onUnionRequest', { from, onRequest })
    add('applicantInfoPl', get<boolean>('pl.pay.applicantInfo') ? 'yes' : 'no', 'pl.pay.applicantInfo')
  }
  return out
}
