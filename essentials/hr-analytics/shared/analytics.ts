import type { Money } from '@openbase/app-sdk'
import { addDays, addMonths, endOfMonth, monthsBetween, yearsBetween } from './dates'

/**
 * HR Analytics answers from what HR Core shares (ADR 0007): the people,
 * their employments, the dated org entries (`org-assignment@1`), the dated
 * working time (`working-time@1`) and the dated base pay (`compensation@1`,
 * empty for a reader without pay rights). Nothing is copied; every answer is
 * worked out from the records the reader may read at HR Core, for the day or
 * the timeframe asked. These functions take those records and do the sums.
 */

/** `account`: the person's Openbase account, which shared birthdays name. */
export type Person = { ref: string; name: string; account?: string | null }

export type Employment = {
  ref: string
  employee: string
  legalEntity: string | null
  relationship: string | null
  startDate: string
  seniorityDate: string | null
  exitDate: string | null
  exitType: string | null
  /** HR Core withholds the exit type from this reader: the exit counts as of unknown type. */
  exitTypeHidden: boolean
  team: string | null
  manager: string | null
  location: string | null
  jobTitle: string | null
  costCenter: string | null
  workMode: string | null
}

/** An employment as HR Core's `employment@1` shares it, as far as the sums read it. */
export type SharedEmployment = {
  ref: string
  employee: string
  legalEntity: string | null
  relationship: string | null
  startDate: string
  seniorityDate: string | null
  contractEndDate?: string | null
  exitDate: string | null
  exitType: string | null
  team: string | null
  manager: string | null
  location: string | null
  jobTitle: string | null
  costCenter: string | null
  workMode: string | null
  masked?: readonly string[] | null
}

/**
 * The employment for the sums. A fixed term ends on its contract end unless HR
 * entered an exit, as HR Core counts it: that day is an exit of the type
 * fixed-term end, also while it is still to come (OPEN-237).
 */
export function employmentOf(e: SharedEmployment): Employment {
  const fixedTermEnd = !e.exitDate && e.contractEndDate ? e.contractEndDate : null
  return {
    ref: e.ref,
    employee: e.employee,
    legalEntity: e.legalEntity,
    relationship: e.relationship,
    startDate: e.startDate,
    seniorityDate: e.seniorityDate,
    exitDate: e.exitDate ?? fixedTermEnd,
    exitType: fixedTermEnd ? 'fixed-term-end' : e.exitType,
    exitTypeHidden: !fixedTermEnd && Boolean(e.masked?.includes('exitType')),
    team: e.team,
    manager: e.manager,
    location: e.location,
    jobTitle: e.jobTitle,
    costCenter: e.costCenter,
    workMode: e.workMode,
  }
}

/** A part of someone's costs on one cost centre: its code and the share in percent. */
export type CostShare = { code: string; share: number }

/**
 * A split as `org-assignment@1` shares it, `["4100=60", "4200=40"]`: the
 * share follows the last `=`. Entries that are not a code and a share above
 * 0 are left out.
 */
export function sharesOf(list: readonly string[] | null | undefined): CostShare[] {
  const out: CostShare[] = []
  for (const item of list ?? []) {
    const at = item.lastIndexOf('=')
    const code = at > 0 ? item.slice(0, at).trim() : ''
    const share = at > 0 ? Number(item.slice(at + 1)) : NaN
    if (code && Number.isFinite(share) && share > 0) out.push({ code, share })
  }
  return out
}

export type OrgEntry = {
  employment: string
  validFrom: string
  validTo: string | null
  team: string | null
  manager: string | null
  location: string | null
  jobTitle: string | null
  costCenter: string | null
  workMode: string | null
  /** The cost centre split of the entry; empty when its costs all go to `costCenter`. */
  costShares: CostShare[]
}

export type WorkEntry = { employment: string; validFrom: string; validTo: string | null; fte: number | null; weeklyHours: number | null }

/** One dated base pay of an employment; `interval` is month, year or hour, and HR Core may add more. */
export type PayEntry = { employment: string; validFrom: string; validTo: string | null; amount: Money; interval: string; paymentsPerYear: number | null; reason: string | null }

export type Unit = { ref: string; name: string; parent?: string | null }

/**
 * A day's figures without base pay, for a report that does not ask for it:
 * no pay per person, per group or per cost centre, and no summary.
 * `payReadable` still says whether the reader may read any, so a screen offers
 * "Show base pay" only to those who would see something.
 */
export function withoutPay<S extends ReturnType<typeof snapshot>>(s: S): S & { payReadable: boolean } {
  const payReadable = s.pay.length > 0 || s.people.some((p) => p.pay !== null)
  return { ...s, people: s.people.map((p) => ({ ...p, pay: null, payFullTime: null })), groups: s.groups.map(({ payHidden: _hidden, ...g }) => ({ ...g, pay: null, ...(g.cost === undefined ? {} : { cost: null }) })), pay: [], payHidden: false, payReadable }
}

/**
 * Whether HR Core lets the reader read no one but themself: every employment
 * they may read is their own. Such a reader gets no dashboard of a company of
 * one; the screens say who HR Analytics is for instead.
 */
export function onlySelf(data: Pick<Dataset, 'people' | 'employments'>, account: string): boolean {
  if (!data.employments.length) return false
  const mine = new Set(data.people.filter((p) => p.account === account).map((p) => p.ref))
  return data.employments.every((e) => mine.has(e.employee))
}

export type Dataset = {
  people: Person[]
  employments: Employment[]
  org: OrgEntry[]
  work: WorkEntry[]
  pay: PayEntry[]
  teams: Unit[]
  locations: Unit[]
  legalEntities: Unit[]
}

/** `costCenter` groups by the cost centre with the largest share; `costShare` splits each person across their cost centres by share, so a group's headcount, FTE and pay cost are parts of people. */
export const DIMENSIONS = ['team', 'location', 'legalEntity', 'relationship', 'jobTitle', 'costCenter', 'costShare', 'workMode', 'manager'] as const
export type Dimension = (typeof DIMENSIONS)[number]

/** Dimensions whose values are names HR Core keeps (a team, a person); the others are values the app translates or shows as they are. */
const NAMED: readonly Dimension[] = ['team', 'location', 'legalEntity', 'manager']

export const CHANGE_KINDS = ['hired', 'left', 'team', 'manager', 'location', 'jobTitle', 'costCenter', 'workMode', 'legalEntity', 'relationship', 'workingTime', 'pay'] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]

/** Exits by type. `unknown`: no type recorded, or HR Core does not show it to this reader. */
export const VOLUNTARY_EXITS = ['resignation', 'retirement']

export type Filter = { team?: string | null; location?: string | null; legalEntity?: string | null; relationship?: string | null }

export type Values = { team: string | null; manager: string | null; location: string | null; jobTitle: string | null; costCenter: string | null; workMode: string | null; legalEntity: string | null; relationship: string | null }

const ORG_FIELDS = ['team', 'manager', 'location', 'jobTitle', 'costCenter', 'workMode'] as const

/** The records indexed for the sums: org entries, working time and pay per employment, employments per person, names per ref. */
export type Book = ReturnType<typeof bookOf>

export function bookOf(data: Dataset) {
  const sorted = <T extends { employment: string; validFrom: string }>(rows: readonly T[]) => {
    const by = new Map<string, T[]>()
    for (const r of rows) {
      const list = by.get(r.employment) ?? []
      list.push(r)
      by.set(r.employment, list)
    }
    for (const list of by.values()) list.sort((a, b) => (a.validFrom < b.validFrom ? -1 : a.validFrom > b.validFrom ? 1 : 0))
    return by
  }
  const byPerson = new Map<string, Employment[]>()
  for (const e of data.employments) {
    const list = byPerson.get(e.employee) ?? []
    list.push(e)
    byPerson.set(e.employee, list)
  }
  const names = new Map<string, string>()
  for (const u of [...data.teams, ...data.locations, ...data.legalEntities]) names.set(u.ref, u.name)
  for (const p of data.people) names.set(p.ref, p.name)
  const children = new Map<string, string[]>()
  for (const t of data.teams) {
    if (!t.parent) continue
    const list = children.get(t.parent) ?? []
    list.push(t.ref)
    children.set(t.parent, list)
  }
  return { data, org: sorted(data.org), work: sorted(data.work), pay: sorted(data.pay), byPerson, names, children }
}

/** A team and every team inside it. */
export function teamAndBelow(book: Book, team: string): Set<string> {
  const out = new Set<string>([team])
  const queue = [team]
  while (queue.length) for (const c of book.children.get(queue.shift()!) ?? []) if (!out.has(c)) (out.add(c), queue.push(c))
  return out
}

export const employedOn = (e: Employment, date: string) => e.startDate <= date && (!e.exitDate || e.exitDate >= date)

const inEffect = <T extends { validFrom: string; validTo: string | null }>(rows: readonly T[] | undefined, date: string): T | null => {
  if (!rows?.length) return null
  let found: T | null = null
  for (const r of rows) if (r.validFrom <= date && (!r.validTo || r.validTo >= date)) found = r
  return found
}

/** The org entry that stands for an employment on a day: the one of that day, before the first entry the first one, after a gap the last; null without entries. */
function entryOn(book: Book, e: Employment, date: string): OrgEntry | null {
  const rows = book.org.get(e.ref)
  const entry = inEffect(rows, date) ?? (rows?.[0] && date < rows[0].validFrom ? rows[0] : null)
  return entry ?? (rows?.length ? rows[rows.length - 1]! : null)
}

/** What was true for an employment on a day: its org entry of that day; before the first entry the first one, and without entries the values HR Core shows today. */
export function valuesOn(book: Book, e: Employment, date: string): Values {
  const from = entryOn(book, e, date) ?? e
  return { team: from.team, manager: from.manager, location: from.location, jobTitle: from.jobTitle, costCenter: from.costCenter, workMode: from.workMode, legalEntity: e.legalEntity, relationship: e.relationship }
}

/** How an employment's costs were split on a day: its cost centres with a share each, adding up to 100; one at 100 without a split, none without a cost centre. */
export function costSharesOn(book: Book, e: Employment, date: string): CostShare[] {
  const entry = entryOn(book, e, date)
  const split = entry?.costShares ?? []
  if (split.length) return split
  const main = (entry ?? e).costCenter
  return main ? [{ code: main, share: 100 }] : []
}

/** The FTE of an employment on a day from its working time; null when none is recorded for that day. */
export function fteOn(book: Book, e: Employment, date: string): number | null {
  return inEffect(book.work.get(e.ref), date)?.fte ?? null
}

/** Monthly salaries a year when HR Core records none. */
const PAYMENTS_A_YEAR = 12
/** Weeks a year an hourly wage is counted over. */
const WEEKS_A_YEAR = 52

const asAmount = (n: number) => (Math.round(n * 100) / 100).toFixed(2)

/**
 * The base pay for a year, the rule HR Core uses: a monthly salary times the
 * salaries a year (12 if none are recorded), a yearly salary as it is, an
 * hourly wage times the weekly hours times 52. Null for an hourly wage
 * without weekly hours, and for an interval this version does not know.
 */
export function yearlyOf(pay: Pick<PayEntry, 'amount' | 'interval' | 'paymentsPerYear'>, weeklyHours: number | null): Money | null {
  const n = Number(pay.amount.amount)
  if (!Number.isFinite(n)) return null
  if (pay.interval === 'year') return { amount: asAmount(n), currency: pay.amount.currency }
  if (pay.interval === 'month') return { amount: asAmount(n * (pay.paymentsPerYear ?? PAYMENTS_A_YEAR)), currency: pay.amount.currency }
  if (pay.interval === 'hour' && weeklyHours !== null) return { amount: asAmount(n * weeklyHours * WEEKS_A_YEAR), currency: pay.amount.currency }
  return null
}

const weeklyHoursOn = (book: Book, e: Employment, date: string) => inEffect(book.work.get(e.ref), date)?.weeklyHours ?? null

/** The yearly base pay of an employment on a day, and that figure for full time (yearly ÷ FTE); null where the reader may read no pay entry for that day. */
export function payOn(book: Book, e: Employment, date: string): { pay: Money | null; payFullTime: Money | null } {
  const entry = inEffect(book.pay.get(e.ref), date)
  const pay = entry ? yearlyOf(entry, weeklyHoursOn(book, e, date)) : null
  const fte = fteOn(book, e, date)
  const payFullTime = pay && fte !== null && fte > 0 ? { amount: asAmount(Number(pay.amount) / fte), currency: pay.currency } : null
  return { pay, payFullTime }
}

/** Change from one base pay to the next in percent, to one decimal; null across intervals or currencies. */
export function payChangePercent(before: Pick<PayEntry, 'amount' | 'interval'>, after: Pick<PayEntry, 'amount' | 'interval'>): number | null {
  if (before.interval !== after.interval || before.amount.currency !== after.amount.currency) return null
  const a = Number(before.amount.amount)
  return a > 0 ? Math.round(((Number(after.amount.amount) - a) / a) * 1000) / 10 : null
}

function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/** Full-time pay figures of one currency: median, average and how many people they belong to. */
export type PaySummary = { currency: string; median: string; average: string; count: number }

/** A group's full-time pay: the median when everyone with a figure is paid in one currency, else marked mixed without one. */
export type GroupPay = { median: Money | null; count: number; mixedCurrencies: boolean }

/**
 * Who may see a group's pay figures (Till, 2026-12-10): only a group with at
 * least `minimum` people whose pay the reader may read, not counting the
 * reader (`self`, their own HR Core persons). With one other person the reader
 * subtracts their own pay; the median of an odd group is one real person's
 * pay; a sum minus their own pay comes close to individuals in a small group.
 * The minimum is the one HR Core uses for its counts by gender.
 */
export type PayGuard = { minimum: number; self: ReadonlySet<string> }

/** People with a pay figure in `rows`, the reader not counted, reach the guard's minimum; without a guard every group does. */
function enoughOthers(people: Iterable<string>, guard: PayGuard | null): boolean {
  if (!guard) return true
  let n = 0
  for (const p of new Set(people)) if (!guard.self.has(p)) n++
  return n >= guard.minimum
}

function summarise(rows: readonly { employee: string; payFullTime: Money | null }[]): PaySummary[] {
  const by = new Map<string, { values: number[]; people: Set<string> }>()
  for (const r of rows) {
    if (!r.payFullTime) continue
    const s = by.get(r.payFullTime.currency) ?? { values: [], people: new Set<string>() }
    s.values.push(Number(r.payFullTime.amount))
    s.people.add(r.employee)
    by.set(r.payFullTime.currency, s)
  }
  return [...by]
    .map(([currency, s]) => {
      const values = [...s.values].sort((a, b) => a - b)
      return { currency, median: asAmount(median(values)), average: asAmount(values.reduce((sum, v) => sum + v, 0) / values.length), count: s.people.size }
    })
    .sort((a, b) => b.count - a.count || (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0))
}

function groupPay(rows: readonly { employee: string; payFullTime: Money | null }[]): GroupPay | null {
  const [only, ...others] = summarise(rows)
  if (!only) return null
  if (others.length) return { median: null, count: only.count + others.reduce((n, s) => n + s.count, 0), mixedCurrencies: true }
  return { median: { amount: only.median, currency: only.currency }, count: only.count, mixedCurrencies: false }
}

export function matches(book: Book, v: Values, filter: Filter, teams: Set<string> | null = filter.team ? teamAndBelow(book, filter.team) : null): boolean {
  if (teams && (!v.team || !teams.has(v.team))) return false
  if (filter.location && v.location !== filter.location) return false
  if (filter.legalEntity && v.legalEntity !== filter.legalEntity) return false
  if (filter.relationship && v.relationship !== filter.relationship) return false
  return true
}

/** Another employment of the same person runs that day, e.g. after a move to another legal entity of the group. */
function employedElsewhere(book: Book, e: Employment, date: string): Employment | null {
  return (book.byPerson.get(e.employee) ?? []).find((o) => o.ref !== e.ref && employedOn(o, date)) ?? null
}

/** A hire: the employment starts and the person worked for none of the group's companies the day before. */
export const isHire = (book: Book, e: Employment) => !employedElsewhere(book, e, addDays(e.startDate, -1))

/** An exit: the employment ends and the person works for none of the group's companies the day after. */
export const isExit = (book: Book, e: Employment) => Boolean(e.exitDate) && !employedElsewhere(book, e, addDays(e.exitDate!, 1))

/** When the person's time with the company began: the seniority date, else the start, carried back over moves within the group without a gap. */
export function tenureStart(book: Book, e: Employment): string {
  let start = e.seniorityDate ?? e.startDate
  for (let i = 0; i < 20; i++) {
    const before = employedElsewhere(book, e, addDays(start, -1))
    if (!before) break
    const next = before.seniorityDate ?? before.startDate
    if (next >= start) break
    start = next
  }
  return start
}

/** Yearly base pay a group bears: by cost centre share, each person's pay times their share. `count`: people with a pay figure in it; no total across currencies. */
export type GroupCost = { total: Money | null; count: number; mixedCurrencies: boolean }
/** `cost` only when grouped by `costShare`, and only from pay the reader may read. `payHidden`: the group has pay, but too few people besides the reader for its figures (`PayGuard`). */
export type GroupRow = { key: string; label: string | null; headcount: number; fte: number; pay: GroupPay | null; cost?: GroupCost | null; payHidden?: boolean }
export type PersonRow = { employee: string; name: string; employment: string; startDate: string; tenureYears: number; fte: number | null; pay: Money | null; payFullTime: Money | null; costShares: CostShare[] } & Values & { teamName: string | null; locationName: string | null; legalEntityName: string | null; managerName: string | null }

function label(book: Book, dimension: Dimension, key: string): string | null {
  if (!key) return null
  return NAMED.includes(dimension) ? (book.names.get(key) ?? null) : key
}

const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits

/** Who worked here on one day, with their values of that day: headcount (people), FTE (sum over employments) and the groups of one dimension. */
export function snapshot(book: Book, date: string, filter: Filter = {}, groupBy: Dimension | null = null, guard: PayGuard | null = null) {
  const teams = filter.team ? teamAndBelow(book, filter.team) : null
  const rows: PersonRow[] = []
  for (const e of book.data.employments) {
    if (!employedOn(e, date)) continue
    const v = valuesOn(book, e, date)
    if (!matches(book, v, filter, teams)) continue
    rows.push({
      employee: e.employee,
      name: book.names.get(e.employee) ?? '',
      employment: e.ref,
      startDate: e.startDate,
      tenureYears: round(yearsBetween(tenureStart(book, e), date), 1),
      fte: fteOn(book, e, date),
      ...payOn(book, e, date),
      costShares: costSharesOn(book, e, date),
      ...v,
      teamName: v.team ? (book.names.get(v.team) ?? null) : null,
      locationName: v.location ? (book.names.get(v.location) ?? null) : null,
      legalEntityName: v.legalEntity ? (book.names.get(v.legalEntity) ?? null) : null,
      managerName: v.manager ? (book.names.get(v.manager) ?? null) : null,
    })
  }
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.employment.localeCompare(b.employment))
  const headcount = new Set(rows.map((r) => r.employee)).size
  const fte = round(rows.reduce((s, r) => s + (r.fte ?? 0), 0))
  const withoutFte = rows.filter((r) => r.fte === null).length
  const groups: GroupRow[] = groupBy === 'costShare' ? byCostShare(book, rows, guard) : []
  if (groupBy && groupBy !== 'costShare') {
    const by = new Map<string, { people: Set<string>; fte: number; rows: PersonRow[] }>()
    for (const r of rows) {
      const key = r[groupBy] ?? ''
      const g = by.get(key) ?? { people: new Set<string>(), fte: 0, rows: [] }
      g.people.add(r.employee)
      g.fte += r.fte ?? 0
      g.rows.push(r)
      by.set(key, g)
    }
    for (const [key, g] of by) {
      const pay = groupPay(g.rows)
      const shown = !pay || enoughOthers(g.rows.filter((r) => r.payFullTime).map((r) => r.employee), guard)
      groups.push({ key, label: label(book, groupBy, key), headcount: g.people.size, fte: round(g.fte), pay: shown ? pay : null, ...(shown ? {} : { payHidden: true }) })
    }
    groups.sort((a, b) => b.headcount - a.headcount || (a.label ?? a.key).localeCompare(b.label ?? b.key))
  }
  // The summary is a group too, one per currency.
  const summary = summarise(rows)
  const pay = summary.filter((c) => enoughOthers(rows.filter((r) => r.payFullTime?.currency === c.currency).map((r) => r.employee), guard))
  return { date, headcount, fte, withoutFte, groups, people: rows, pay, payHidden: pay.length < summary.length, payMinimum: guard?.minimum ?? null }
}

/**
 * Groups by cost centre in proportion to the shares: a person counts as their
 * share in each of their cost centres (60 % is 0.6), divided by how many of
 * their employments are counted that day, so the groups add up to the
 * headcount. FTE and yearly base pay go the same way; the full-time median
 * is of the people with a share in the group.
 */
function byCostShare(book: Book, rows: readonly PersonRow[], guard: PayGuard | null): GroupRow[] {
  const employments = new Map<string, number>()
  for (const r of rows) employments.set(r.employee, (employments.get(r.employee) ?? 0) + 1)
  const by = new Map<string, { headcount: number; fte: number; rows: PersonRow[]; cost: Map<string, number>; paid: Set<string> }>()
  for (const r of rows) {
    const parts = r.costShares.length ? r.costShares.map((c) => [c.code, c.share / 100] as const) : ([['', 1]] as const)
    const each = 1 / employments.get(r.employee)!
    for (const [key, part] of parts) {
      const g = by.get(key) ?? { headcount: 0, fte: 0, rows: [], cost: new Map<string, number>(), paid: new Set<string>() }
      g.headcount += part * each
      g.fte += (r.fte ?? 0) * part
      if (!g.rows.includes(r)) g.rows.push(r)
      if (r.pay) {
        g.cost.set(r.pay.currency, (g.cost.get(r.pay.currency) ?? 0) + Number(r.pay.amount) * part)
        g.paid.add(r.employee)
      }
      by.set(key, g)
    }
  }
  const groups: GroupRow[] = []
  for (const [key, g] of by) {
    const [only, ...others] = [...g.cost]
    const cost: GroupCost | null = only ? { total: others.length ? null : { amount: asAmount(only[1]), currency: only[0] }, count: g.paid.size, mixedCurrencies: others.length > 0 } : null
    const pay = groupPay(g.rows)
    const shown = (!cost && !pay) || enoughOthers(g.paid, guard)
    groups.push({ key, label: label(book, 'costShare', key), headcount: round(g.headcount), fte: round(g.fte), pay: shown ? pay : null, cost: shown ? cost : null, ...(shown ? {} : { payHidden: true }) })
  }
  return groups.sort((a, b) => b.headcount - a.headcount || (a.label ?? a.key).localeCompare(b.label ?? b.key))
}

export type MonthRow = { month: string; headcount: number; fte: number; hires: number; exits: number }

/** Hires and exits of the timeframe that match the filter, each on the day it counts: the start, or the last day. */
function movesIn(book: Book, from: string, until: string, filter: Filter) {
  const teams = filter.team ? teamAndBelow(book, filter.team) : null
  const hires: Employment[] = []
  const exits: Employment[] = []
  for (const e of book.data.employments) {
    if (e.startDate >= from && e.startDate <= until && isHire(book, e) && matches(book, valuesOn(book, e, e.startDate), filter, teams)) hires.push(e)
    if (e.exitDate && e.exitDate >= from && e.exitDate <= until && isExit(book, e) && matches(book, valuesOn(book, e, e.exitDate), filter, teams)) exits.push(e)
  }
  return { hires, exits }
}

/**
 * A timeframe month by month: headcount and FTE at each month's end (or at
 * `until` in the last one), hires and exits within it. Turnover is the exits
 * divided by the average headcount, taken over the headcount on `from` and
 * at the end of every month.
 */
export function trend(book: Book, from: string, until: string, filter: Filter = {}) {
  const { hires, exits } = movesIn(book, from, until, filter)
  const months: MonthRow[] = monthsBetween(from, until).map((month) => {
    const start = `${month}-01` < from ? from : `${month}-01`
    const end = endOfMonth(start) > until ? until : endOfMonth(start)
    const s = snapshot(book, end, filter)
    return {
      month,
      headcount: s.headcount,
      fte: s.fte,
      hires: hires.filter((e) => e.startDate >= start && e.startDate <= end).length,
      exits: exits.filter((e) => e.exitDate! >= start && e.exitDate! <= end).length,
    }
  })
  const first = snapshot(book, from, filter).headcount
  const counts = [first, ...months.map((m) => m.headcount)]
  const averageHeadcount = round(counts.reduce((s, n) => s + n, 0) / counts.length, 1)
  const exitTypes: Record<string, number> = {}
  for (const e of exits) {
    const type = e.exitTypeHidden || !e.exitType ? 'unknown' : e.exitType
    exitTypes[type] = (exitTypes[type] ?? 0) + 1
  }
  const voluntary = exits.filter((e) => !e.exitTypeHidden && e.exitType && VOLUNTARY_EXITS.includes(e.exitType)).length
  return {
    from,
    until,
    months,
    headcountStart: first,
    headcountEnd: months[months.length - 1]?.headcount ?? first,
    hires: hires.length,
    exits: exits.length,
    averageHeadcount,
    turnover: averageHeadcount ? round(exits.length / averageHeadcount, 4) : 0,
    voluntaryTurnover: averageHeadcount ? round(voluntary / averageHeadcount, 4) : 0,
    exitTypes,
  }
}

/** One base pay as a change shows it: as recorded, and for a year. */
export type PayValue = { amount: Money; interval: string; paymentsPerYear: number | null; yearly: Money | null }
/** For `pay`, key is the amount and label the currency, and `pay` holds the whole entry so it is formatted in the reader's language. */
export type ChangeValue = { key: string | null; label: string | null; pay?: PayValue }
/** For `pay`, `percent` is the change of the amount (null across intervals or currencies) and `reason` HR Core's reason. */
export type ChangeRow = { date: string; kind: ChangeKind; employee: string; name: string; employment: string; from: ChangeValue | null; to: ChangeValue | null; exitType?: string | null; percent?: number | null; reason?: string | null }

const MAX_CHANGES = 2000

const payValue = (book: Book, e: Employment, p: PayEntry, date: string): ChangeValue => ({
  key: p.amount.amount,
  label: p.amount.currency,
  pay: { amount: p.amount, interval: p.interval, paymentsPerYear: p.paymentsPerYear, yearly: yearlyOf(p, weeklyHoursOn(book, e, date)) },
})

const workLabel = (w: WorkEntry | null | undefined): ChangeValue => ({ key: w?.fte === null || w?.fte === undefined ? null : String(w.fte), label: w?.weeklyHours === null || w?.weeklyHours === undefined ? null : String(w.weeklyHours) })

/**
 * What changed in a timeframe: hires and exits, moves within the group, and
 * each value of a dated org entry, of the working time or of the base pay
 * that differs from the entry before, on the day it took effect; the first
 * pay entry of an employment is its starting pay, not a change. A change shows when the
 * person matches the filter before or after it.
 */
export function changes(book: Book, from: string, until: string, filter: Filter = {}, kinds: readonly ChangeKind[] = CHANGE_KINDS) {
  const want = new Set(kinds)
  const teams = filter.team ? teamAndBelow(book, filter.team) : null
  const out: ChangeRow[] = []
  const value = (dimension: Dimension, key: string | null): ChangeValue => ({ key, label: key ? label(book, dimension, key) : null })
  const push = (row: ChangeRow, before: Values | null, after: Values | null) => {
    if (!want.has(row.kind) || row.date < from || row.date > until) return
    if (!(before && matches(book, before, filter, teams)) && !(after && matches(book, after, filter, teams))) return
    out.push(row)
  }
  for (const e of book.data.employments) {
    const who = { employee: e.employee, name: book.names.get(e.employee) ?? '', employment: e.ref }
    const atStart = valuesOn(book, e, e.startDate)
    const previous = employedElsewhere(book, e, addDays(e.startDate, -1))
    if (!previous) push({ ...who, date: e.startDate, kind: 'hired', from: null, to: value('legalEntity', e.legalEntity) }, null, atStart)
    else {
      const was = valuesOn(book, previous, addDays(e.startDate, -1))
      if (previous.legalEntity !== e.legalEntity) push({ ...who, date: e.startDate, kind: 'legalEntity', from: value('legalEntity', previous.legalEntity), to: value('legalEntity', e.legalEntity) }, was, atStart)
      if (previous.relationship !== e.relationship) push({ ...who, date: e.startDate, kind: 'relationship', from: value('relationship', previous.relationship), to: value('relationship', e.relationship) }, was, atStart)
      for (const f of ORG_FIELDS) if (was[f] !== atStart[f]) push({ ...who, date: e.startDate, kind: f, from: value(f, was[f]), to: value(f, atStart[f]) }, was, atStart)
    }
    if (e.exitDate && isExit(book, e)) {
      const last = valuesOn(book, e, e.exitDate)
      push({ ...who, date: e.exitDate, kind: 'left', from: value('legalEntity', e.legalEntity), to: null, exitType: e.exitTypeHidden ? null : e.exitType }, last, null)
    }
    const entries = book.org.get(e.ref) ?? []
    for (let i = 1; i < entries.length; i++) {
      const a = entries[i - 1]!
      const b = entries[i]!
      const before = valuesOn(book, e, a.validFrom)
      const after = valuesOn(book, e, b.validFrom)
      for (const f of ORG_FIELDS) if (a[f] !== b[f]) push({ ...who, date: b.validFrom, kind: f, from: value(f, a[f]), to: value(f, b[f]) }, before, after)
    }
    const work = book.work.get(e.ref) ?? []
    for (let i = 1; i < work.length; i++) {
      const a = work[i - 1]!
      const b = work[i]!
      if (a.fte === b.fte && a.weeklyHours === b.weeklyHours) continue
      const on = valuesOn(book, e, b.validFrom)
      push({ ...who, date: b.validFrom, kind: 'workingTime', from: workLabel(a), to: workLabel(b) }, on, on)
    }
    const pay = book.pay.get(e.ref) ?? []
    for (let i = 1; i < pay.length; i++) {
      const a = pay[i - 1]!
      const b = pay[i]!
      if (Number(a.amount.amount) === Number(b.amount.amount) && a.amount.currency === b.amount.currency && a.interval === b.interval && a.paymentsPerYear === b.paymentsPerYear) continue
      const on = valuesOn(book, e, b.validFrom)
      push(
        { ...who, date: b.validFrom, kind: 'pay', from: payValue(book, e, a, addDays(b.validFrom, -1)), to: payValue(book, e, b, b.validFrom), percent: payChangePercent(a, b), reason: b.reason },
        on,
        on,
      )
    }
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name) || CHANGE_KINDS.indexOf(a.kind) - CHANGE_KINDS.indexOf(b.kind)))
  return { from, until, total: out.length, changes: out.slice(0, MAX_CHANGES), more: out.length > MAX_CHANGES }
}

/** The figures of the start page: as of one day, the year before it, and who joins or leaves in the next 90 days. */
export function overview(book: Book, date: string, filter: Filter = {}) {
  const now = snapshot(book, date, filter, 'team')
  const yearAgo = addDays(addMonths(date, -12), 1)
  const year = trend(book, yearAgo, date, filter)
  const soon = addDays(date, 90)
  const teams = filter.team ? teamAndBelow(book, filter.team) : null
  const joining = book.data.employments.filter((e) => e.startDate > date && e.startDate <= soon && isHire(book, e) && matches(book, valuesOn(book, e, e.startDate), filter, teams)).length
  const leaving = book.data.employments.filter((e) => e.exitDate && e.exitDate >= date && e.exitDate <= soon && isExit(book, e) && matches(book, valuesOn(book, e, e.exitDate), filter, teams)).length
  const tenure = now.people.length ? round(now.people.reduce((s, p) => s + p.tenureYears, 0) / now.people.length, 1) : 0
  const relationships = new Map<string, Set<string>>()
  for (const p of now.people) {
    const key = p.relationship ?? ''
    const set = relationships.get(key) ?? new Set<string>()
    set.add(p.employee)
    relationships.set(key, set)
  }
  return {
    date,
    headcount: now.headcount,
    fte: now.fte,
    withoutFte: now.withoutFte,
    hires: year.hires,
    exits: year.exits,
    turnover: year.turnover,
    averageTenureYears: tenure,
    joining,
    leaving,
    months: year.months.map((m) => ({ month: m.month, headcount: m.headcount, fte: m.fte, hires: m.hires, exits: m.exits })),
    byTeam: now.groups.slice(0, 10),
    byRelationship: [...relationships].map(([key, set]) => ({ key, headcount: set.size })).sort((a, b) => b.headcount - a.headcount),
  }
}

