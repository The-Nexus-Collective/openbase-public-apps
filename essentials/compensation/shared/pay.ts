/**
 * Pay arithmetic of HR Compensation, without the platform so it is tested on its own. Amounts are decimal strings with
 * at most two places, as HR Core keeps them; arithmetic runs in cents so nothing drifts.
 */

export type Money = { amount: string; currency: string }

/** The four criteria Art. 4(4) of Directive 2023/970 names for valuing a job, gender-neutral (C3). */
export const CRITERIA = ['skills', 'effort', 'responsibility', 'conditions'] as const
export type Criterion = (typeof CRITERIA)[number]
export type Scores = Record<Criterion, number>
export type Weights = Record<Criterion, number>

/** Equal weights until HR sets its own; they are percents and add up to 100. */
export const DEFAULT_WEIGHTS: Weights = { skills: 25, effort: 25, responsibility: 25, conditions: 25 }
/** Points a criterion gets, 1 (low) to 10 (high). */
export const SCORE_MIN = 1
export const SCORE_MAX = 10
/** How wide a group of totals is when Compensation suggests categories, on the scale of 10 to 100. */
export const DEFAULT_CATEGORY_WIDTH = 10

/** The weeks a year an hourly wage counts, as HR Core counts a year of base pay. */
export const WEEKS_A_YEAR = 52
/** The full-time week when HR Core names none. */
export const DEFAULT_FULL_TIME = 40

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/

/** An amount as entered: positive, at most two decimals. */
export function amountIssue(amount: string, field: string): string | null {
  return AMOUNT.test(amount) && Number(amount) > 0 ? null : `${field}: a positive amount with at most two decimals, e.g. "52000.00"`
}

export const cents = (amount: string): number => Math.round(Number(amount) * 100)
export const fromCents = (c: number): string => (c / 100).toFixed(2)

/** Issues with the weights: four whole percents from 0 to 100 that add up to 100. */
export function weightIssues(w: Partial<Record<string, unknown>>): string[] {
  const issues: string[] = []
  for (const c of CRITERIA) {
    const v = w[c]
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 100) issues.push(`weights.${c}: a whole percent from 0 to 100`)
  }
  if (!issues.length && CRITERIA.reduce((s, c) => s + (w[c] as number), 0) !== 100) issues.push('weights: the four add up to 100')
  return issues
}

/** Issues with the scores: each criterion 1 to 10 points, whole. */
export function scoreIssues(s: Partial<Record<string, unknown>>): string[] {
  return CRITERIA.filter((c) => {
    const v = s[c]
    return typeof v !== 'number' || !Number.isInteger(v) || v < SCORE_MIN || v > SCORE_MAX
  }).map((c) => `scores.${c}: whole points from ${SCORE_MIN} to ${SCORE_MAX}`)
}

/** The weighted total of a job, 10 to 100 with one decimal: the points times their weights, on a scale of 100. */
export function totalOf(scores: Scores, weights: Weights): number {
  // Points (1–10) times weights (percent) add up to 100–1,000; a tenth of that is the total on a scale of 10 to 100.
  const sum = CRITERIA.reduce((s, c) => s + scores[c] * weights[c], 0)
  return Math.round(sum) / 10
}

/**
 * Groups jobs whose totals lie close together, as a suggestion for categories of equal value (C3): totals in the same
 * range of `width` points (e.g. 41–50) form one group, highest first. HR confirms or changes them.
 */
export function suggestGroups<T extends { total: number }>(jobs: readonly T[], width: number): { from: number; to: number; jobs: T[] }[] {
  const groups = new Map<number, T[]>()
  for (const j of jobs) {
    const index = Math.max(0, Math.ceil(j.total / width) - 1)
    groups.set(index, [...(groups.get(index) ?? []), j])
  }
  return [...groups.entries()]
    .sort(([a], [b]) => b - a)
    .map(([index, list]) => ({ from: Math.round((index * width + (index ? 0.1 : 0)) * 10) / 10, to: (index + 1) * width, jobs: list }))
}

export type PayInterval = 'month' | 'year' | 'hour'
export type BasePay = { amount: Money; interval: PayInterval; paymentsPerYear?: number | null }
export type Hours = { weeklyHours?: number | null; fullTimeHours?: number | null }

/**
 * A base pay as a year at full time, so people are compared whatever their hours (C17): a yearly salary divided by
 * the FTE, a monthly one times its salaries a year divided by the FTE, an hourly wage times the full-time week times
 * 52. Without weekly hours a salary counts as full time. Null for an hourly wage when HR Core names no full-time week
 * and no weekly hours.
 */
export function fullTimeYearly(pay: BasePay, hours: Hours = {}): Money | null {
  const fullTime = hours.fullTimeHours && hours.fullTimeHours > 0 ? hours.fullTimeHours : null
  const weekly = hours.weeklyHours && hours.weeklyHours > 0 ? hours.weeklyHours : null
  const amount = cents(pay.amount.amount)
  let yearly: number
  if (pay.interval === 'hour') {
    const week = fullTime ?? weekly
    if (!week) return null
    yearly = amount * week * WEEKS_A_YEAR
  } else {
    const base = pay.interval === 'year' ? amount : amount * (pay.paymentsPerYear ?? 12)
    const fte = weekly ? weekly / (fullTime ?? DEFAULT_FULL_TIME) : 1
    yearly = base / fte
  }
  return { amount: fromCents(Math.round(yearly)), currency: pay.amount.currency }
}

/** A base pay as a year as it is paid: a yearly salary as it is, a monthly one times its salaries, an hourly wage times the weekly hours times 52. Null for an hourly wage without weekly hours. */
export function effectiveYearly(pay: BasePay, hours: Hours = {}): Money | null {
  const amount = cents(pay.amount.amount)
  if (pay.interval === 'year') return { amount: fromCents(amount), currency: pay.amount.currency }
  if (pay.interval === 'month') return { amount: fromCents(amount * (pay.paymentsPerYear ?? 12)), currency: pay.amount.currency }
  const weekly = hours.weeklyHours && hours.weeklyHours > 0 ? hours.weeklyHours : null
  return weekly ? { amount: fromCents(Math.round(amount * weekly * WEEKS_A_YEAR)), currency: pay.amount.currency } : null
}

export type Band = { min: Money; mid?: Money | null; max: Money }

/** The midpoint of a band: the one HR gave, else halfway between minimum and maximum. */
export function midOf(band: Band): number {
  return band.mid ? cents(band.mid.amount) : Math.round((cents(band.min.amount) + cents(band.max.amount)) / 2)
}

/** Issues with a band: one currency, minimum ≤ midpoint ≤ maximum, minimum below maximum. */
export function bandIssues(band: Band): string[] {
  const issues: string[] = []
  for (const [k, m] of [['min', band.min], ['mid', band.mid], ['max', band.max]] as const) {
    if (!m) continue
    const issue = amountIssue(m.amount, k)
    if (issue) issues.push(issue)
    if (!/^[A-Z]{3}$/.test(m.currency)) issues.push(`${k}: the currency is its three-letter ISO code, e.g. EUR`)
  }
  if (issues.length) return issues
  const currencies = new Set([band.min.currency, band.max.currency, ...(band.mid ? [band.mid.currency] : [])])
  if (currencies.size > 1) issues.push('currency: minimum, midpoint and maximum share one currency')
  const [min, max] = [cents(band.min.amount), cents(band.max.amount)]
  if (min >= max) issues.push('max: above the minimum')
  if (band.mid && (cents(band.mid.amount) < min || cents(band.mid.amount) > max)) issues.push('mid: between minimum and maximum')
  return issues
}

export type Standing = 'below' | 'within' | 'above'

/**
 * Where a full-time yearly pay sits in its band: the position from 0 % (minimum) to 100 % (maximum), below 0 or above
 * 100 outside it, and the compa-ratio, pay against the midpoint in percent; both with one decimal.
 */
export function positionIn(pay: Money, band: Band): { position: number; compaRatio: number; standing: Standing } {
  const p = cents(pay.amount)
  const [min, max] = [cents(band.min.amount), cents(band.max.amount)]
  const position = Math.round(((p - min) / (max - min)) * 1000) / 10
  const compaRatio = Math.round((p / midOf(band)) * 1000) / 10
  return { position, compaRatio, standing: p < min ? 'below' : p > max ? 'above' : 'within' }
}

/** Where a band applies: a location, a legal entity, or everywhere. */
export type Scope = { legalEntity?: string | null; location?: string | null }

/**
 * The band of a job for an employment on a day: one for its location wins over one for its legal entity, which wins
 * over one for everywhere; among those the latest that started on or before the day.
 */
export function bandFor<B extends Scope & { job: string; validFrom: string }>(bands: readonly B[], job: string, where: Scope, day: string): B | null {
  const started = bands.filter((b) => b.job === job && b.validFrom <= day)
  const latest = (list: B[]) => list.sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null
  return (
    (where.location ? latest(started.filter((b) => b.location === where.location)) : null) ??
    (where.legalEntity ? latest(started.filter((b) => !b.location && b.legalEntity === where.legalEntity)) : null) ??
    latest(started.filter((b) => !b.location && !b.legalEntity))
  )
}

/**
 * A band from its midpoint and range spread, the maximum above the minimum in percent of the minimum (a spread of
 * 40 % with a midpoint of 100 gives 83.33 to 116.67). In cents.
 */
export function bandFromMid(midCents: number, spreadPercent: number): { min: number; max: number } {
  const s = spreadPercent / 100
  const min = Math.round((2 * midCents) / (2 + s))
  return { min, max: Math.round(min * (1 + s)) }
}

/** Where a pay sits between a minimum and a maximum, 0 % to 100 %, with one decimal; null without a band. */
export function positionBetween(payCents: number, minCents: number, maxCents: number): number | null {
  if (maxCents <= minCents) return null
  return Math.round(((payCents - minCents) / (maxCents - minCents)) * 1000) / 10
}

export type OutOfBand = { job: string; below: number; above: number; within: number; costToMin: Money[] }

/**
 * Per job, who is below, within or above their band, and the cost to lift everyone below to the band's minimum, a
 * year at full time, per currency; jobs with nobody outside their band are left out. Never adds across currencies.
 */
export function outOfBand(rows: readonly { job: string | null; pay: Money | null; band: { min: Money; max: Money } | null }[]): OutOfBand[] {
  const by = new Map<string, { below: number; above: number; within: number; cost: Map<string, number> }>()
  for (const r of rows) {
    if (!r.job || !r.pay || !r.band || r.pay.currency !== r.band.min.currency) continue
    const g = by.get(r.job) ?? { below: 0, above: 0, within: 0, cost: new Map<string, number>() }
    const p = cents(r.pay.amount)
    const min = cents(r.band.min.amount)
    if (p < min) {
      g.below++
      g.cost.set(r.pay.currency, (g.cost.get(r.pay.currency) ?? 0) + (min - p))
    } else if (p > cents(r.band.max.amount)) g.above++
    else g.within++
    by.set(r.job, g)
  }
  return [...by.entries()]
    .filter(([, g]) => g.below + g.above > 0)
    .map(([job, g]) => ({ job, below: g.below, above: g.above, within: g.within, costToMin: [...g.cost.entries()].map(([currency, c]) => ({ amount: fromCents(c), currency })) }))
}
