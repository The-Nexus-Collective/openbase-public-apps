/**
 * Review cycles without the platform, so the arithmetic is tested on its own: converting into the cycle's currency
 * with the rates HR typed (C9), the budget and what proposals spend of it, guideline suggestions, and who holds a
 * worksheet row on its way up the manager chain (C6).
 */
import { cents, fromCents, type Money, type Standing } from './pay'

export const CYCLE_STATES = ['draft', 'open', 'closed', 'inApproval', 'completed', 'archived'] as const
export type CycleState = (typeof CYCLE_STATES)[number]

/** Full time compares everyone as a year at full time (C17); effective counts what people are actually paid. */
export const BUDGET_BASES = ['fullTime', 'effective'] as const
/** review: raises, promotions, target bonuses and one-time payments; bonus: one-time payments only, a bonus round. */
export const CYCLE_KINDS = ['review', 'bonus'] as const
export type CycleKind = (typeof CYCLE_KINDS)[number]
export type BudgetBasis = (typeof BUDGET_BASES)[number]

export const ROW_STATES = ['proposing', 'submitted', 'approved', 'ineligible'] as const
export type RowState = (typeof ROW_STATES)[number]

/** A pay change outside a cycle (C8): waiting for the Approvals app, approved, rejected, withdrawn, written to HR Core. */
// toCheck: no Approvals app signed it off; a second person in HR checks it by writing it (four eyes).
export const CHANGE_STATES = ['inApproval', 'toCheck', 'approved', 'rejected', 'withdrawn', 'written'] as const
export type ChangeState = (typeof CHANGE_STATES)[number]

/** Why someone takes no part in a cycle. */
export const INELIGIBLE = ['noManager', 'noPay', 'noHours'] as const
export type Ineligible = (typeof INELIGIBLE)[number]

/** Rates as HR typed them: how much of the cycle's currency one unit of another currency is, e.g. { PLN: "0.23" } in a EUR cycle. */
export type Rates = Record<string, string>

const RATE = /^\d{1,6}(\.\d{1,6})?$/

export function rateIssues(rates: Record<string, unknown>, main: string): string[] {
  const issues: string[] = []
  for (const [currency, rate] of Object.entries(rates)) {
    if (!/^[A-Z]{3}$/.test(currency)) issues.push(`rates.${currency}: a three-letter currency code`)
    else if (currency === main) issues.push(`rates.${currency}: the cycle's own currency needs no rate`)
    else if (typeof rate !== 'string' || !RATE.test(rate) || Number(rate) <= 0) issues.push(`rates.${currency}: a positive rate, e.g. "0.23"`)
  }
  return issues
}

/** An amount in cents of the cycle's currency, or null when HR typed no rate for its currency. */
export function toMain(m: Money, main: string, rates: Rates): number | null {
  if (m.currency === main) return cents(m.amount)
  const rate = rates[m.currency]
  return rate ? Math.round(cents(m.amount) * Number(rate)) : null
}

export type BudgetRow = { base: Money; increase: Money | null }

/**
 * The budget of some rows, in cents of the cycle's currency: `percent` of their base, and what their proposals spend.
 * Rows in a currency without a rate are left out and counted, so the page can say how many.
 */
export function budgetOf(rows: readonly BudgetRow[], percent: number, main: string, rates: Rates): { budget: number; spent: number; left: number; unconverted: number } {
  let base = 0
  let spent = 0
  let unconverted = 0
  for (const r of rows) {
    const b = toMain(r.base, main, rates)
    if (b === null) {
      unconverted++
      continue
    }
    base += b
    if (r.increase) spent += toMain(r.increase, main, rates) ?? 0
  }
  const budget = Math.round((base * percent) / 100)
  return { budget, spent, left: budget - spent, unconverted }
}

export type Guideline = { legalEntity?: string | null; location?: string | null; team?: string | null; standing?: Standing | null; rating?: string | null; percent: number }
export type GuidedRow = { legalEntity: string | null; location: string | null; team: string | null; standing: Standing | null; rating?: string | null }

/** Ratings compare as written, ignoring case and spaces around them: "Exceeds" meets " exceeds". */
export const sameRating = (a: string | null | undefined, b: string | null | undefined): boolean => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase())

/** One line of a ratings list as HR pastes it: a personnel number or a name, then the rating, split by ; , or a tab. */
export function ratingLines(text: string): { person: string; rating: string }[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.split(/[;\t,]/).map((x) => x.trim()))
    .filter((p) => p.length >= 2 && p[0] && p[p.length - 1])
    .map((p) => ({ person: p[0]!, rating: p[p.length - 1]! }))
}

/** The suggested raise in percent: every guideline whose conditions the row meets adds its percent (an empty condition meets everyone). */
export function suggestionOf(row: GuidedRow, guidelines: readonly Guideline[]): number {
  const meets = (g: Guideline) =>
    (!g.legalEntity || g.legalEntity === row.legalEntity) && (!g.location || g.location === row.location) && (!g.team || g.team === row.team) && (!g.standing || g.standing === row.standing) && (!g.rating || sameRating(g.rating, row.rating))
  return Math.round(guidelines.filter(meets).reduce((s, g) => s + g.percent, 0) * 100) / 100
}

/** A raise in percent of the current base, with one decimal. */
export const percentOf = (from: Money, to: Money): number => Math.round(((cents(to.amount) - cents(from.amount)) / cents(from.amount)) * 1000) / 10

/** The difference of two amounts of one currency. */
export const difference = (from: Money, to: Money): Money => ({ amount: fromCents(cents(to.amount) - cents(from.amount)), currency: to.currency })

/**
 * Who may change a row while it is proposed: everyone in its manager chain from the one holding it upwards (the
 * holder and those above them review and edit what is below them, C6). `chain` lists accounts nearest first.
 */
export function mayEdit(chain: readonly string[], holder: string | null, person: string): boolean {
  if (!holder) return false
  const at = chain.indexOf(holder)
  const me = chain.indexOf(person)
  return at >= 0 && me >= at
}

/** Where a row goes when `person` submits it: to the next one up the chain, or to HR (null) from the top. */
export function nextHolder(chain: readonly string[], person: string): string | null {
  const me = chain.indexOf(person)
  return me >= 0 && me + 1 < chain.length ? chain[me + 1]! : null
}

/** Who takes part in a cycle besides its legal entities; every list empty or day missing lets everyone through. */
export type CycleFilters = { relationships?: string[]; teams?: string[]; locations?: string[]; startedBy?: string | null; unchangedSince?: string | null }

/** Why a filter is refused, or null: lists of refs or values, days as YYYY-MM-DD. */
export function filtersIssue(f: unknown): string | null {
  if (f === null || f === undefined) return null
  if (typeof f !== 'object' || Array.isArray(f)) return 'filters: an object'
  const o = f as Record<string, unknown>
  for (const k of ['relationships', 'teams', 'locations']) {
    const v = o[k]
    if (v !== undefined && v !== null && (!Array.isArray(v) || v.some((x) => typeof x !== 'string') || v.length > 200)) return `filters.${k}: a list`
  }
  for (const k of ['startedBy', 'unchangedSince']) {
    const v = o[k]
    if (v !== undefined && v !== null && (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v))) return `filters.${k}: a day`
  }
  const known = new Set(['relationships', 'teams', 'locations', 'startedBy', 'unchangedSince'])
  return Object.keys(o).some((k) => !known.has(k)) ? 'filters: relationships, teams, locations, startedBy, unchangedSince' : null
}

/**
 * Whether an employment takes part: its relationship, team and location among those named, started on or before
 * `startedBy`, and its base pay last changed on or before `unchangedSince` (no raise since then).
 */
export function passes(f: CycleFilters | null | undefined, e: { relationship: string | null; team: string | null; location: string | null; startDate: string | null }, lastPayChange: string | null): boolean {
  if (!f) return true
  const among = (list: string[] | undefined, v: string | null) => !list?.length || (v !== null && list.includes(v))
  if (!among(f.relationships, e.relationship) || !among(f.teams, e.team) || !among(f.locations, e.location)) return false
  if (f.startedBy && (!e.startDate || e.startDate > f.startedBy)) return false
  if (f.unchangedSince && lastPayChange && lastPayChange > f.unchangedSince) return false
  return true
}

/** A share of a budget amount for some rows: in proportion to their base pay among all the cycle's rows. */
export function shareOf(amountCents: number, rowsBase: number, allBase: number): number {
  return allBase > 0 ? Math.round((amountCents * rowsBase) / allBase) : 0
}

/**
 * The currency a new cycle starts with (OPEN-294): that of the reader's own legal entities, else the one currency every
 * legal entity pays in. Null where neither gives one, so HR chooses instead of taking the first legal entity's.
 */
export function proposedCurrency(entities: readonly { ref: string; currency?: string | null }[], own: readonly string[]): string | null {
  const one = (list: readonly { currency?: string | null }[]) => {
    const found = [...new Set(list.map((e) => e.currency).filter((c): c is string => Boolean(c)))]
    return found.length === 1 ? found[0]! : null
  }
  return one(entities.filter((e) => own.includes(e.ref))) ?? one(entities)
}

/** About what one unit is worth in euros, only to make the example of a rate fit the cycle's currency (OPEN-314). */
const ABOUT_IN_EUR: Record<string, number> = { EUR: 1, PLN: 0.23, NOK: 0.085, SEK: 0.087, DKK: 0.134, CHF: 1.06, GBP: 1.17, USD: 0.92, CZK: 0.04, HUF: 0.0025 }

/** An example rate line for a cycle in `currency`: another currency of the workspace, else EUR (PLN in a EUR cycle). */
export function rateExample(currency: string, others: string[]): string | null {
  const main = currency.trim().toUpperCase()
  const other = others.find((c) => c !== main && ABOUT_IN_EUR[c]) ?? (main === 'EUR' ? 'PLN' : 'EUR')
  const rate = ABOUT_IN_EUR[main] ? ABOUT_IN_EUR[other]! / ABOUT_IN_EUR[main] : null
  if (!rate) return null
  return `${other} = ${rate >= 1 ? rate.toFixed(2) : rate.toPrecision(2)}`
}
