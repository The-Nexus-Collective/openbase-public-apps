import { createValues, yearOf, type DatedValue, type Day, type Facts } from '../core'
import { cents, finding, money, monthlyHours, type Band, type Category, type PayrollPack, type RecordClass } from '../payroll'
import table from './values.json'

/**
 * Germany: the minimum wage per hour (PD17), the mini-job limit and the
 * transition zone (PD16, PD21) as hints for the tax advisor, and how long
 * each record class is kept (PD45–PD49). Not legal advice; Max and a lawyer
 * review it (CP1).
 */
const VALUES = table.values as DatedValue[]
const values = createValues(VALUES)

const RULES = ['de.PD16.limit-exceeded', 'de.PD16.below-limit', 'de.PD17.minimum-wage', 'de.PD21.outside-zone', 'de.PD21.in-zone'] as const

const CATEGORIES: Category[] = [
  { key: 'de.regular', band: 'regular' },
  { key: 'de.mini-job', band: 'mini-job' },
  { key: 'de.midijob', band: 'transition-zone' },
  { key: 'de.short-term' },
  { key: 'de.trainee' },
  { key: 'de.working-student' },
]

/** Vocational training is outside the minimum wage (§ 22 (3) MiLoG); so are people who are not employees. */
const exempt = (facts: Facts, category: string | null) => category === 'de.trainee' || ['apprentice', 'managing-director', 'contractor'].includes(facts.relationship)

function minimumWage({ facts, pay, category }: Parameters<PayrollPack['minimumWage']>[0]) {
  if (exempt(facts, category)) return []
  const min = money(values, 'de.pay.minimumWage', pay.month)
  const hours = pay.hours ?? monthlyHours(facts, pay.month)
  const rate = pay.hourly ?? (pay.counting && hours ? { amount: cents(pay.counting.amount / hours), currency: pay.counting.currency } : null)
  // A rate in another currency is not compared: HR Core's pay names its currency, the law speaks of euros.
  if (!rate || rate.currency !== min.currency) return []
  return rate.amount < min.amount ? [finding('de.PD17.minimum-wage', pay.month, { rate: rate.amount, minimum: min.amount, currency: min.currency })] : []
}

function payBand({ month, regular, category }: Parameters<PayrollPack['payBand']>[0]): { band: Band | null; findings: ReturnType<typeof finding>[] } {
  if (!regular) return { band: null, findings: [] }
  const limit = money(values, 'de.minijob.limit', month)
  const upper = money(values, 'de.ss.transitionUpper', month)
  if (regular.currency !== limit.currency) return { band: null, findings: [] }
  const band: Band = regular.amount <= limit.amount ? 'mini-job' : regular.amount <= upper.amount ? 'transition-zone' : 'regular'
  const data = { pay: regular.amount, limit: limit.amount, upper: upper.amount, currency: limit.currency }
  const out = []
  if (category === 'de.mini-job' && band !== 'mini-job') out.push(finding('de.PD16.limit-exceeded', month, data))
  if ((category === null || category === 'de.regular') && band === 'mini-job') out.push(finding('de.PD16.below-limit', month, data, 'info'))
  if (category === 'de.midijob' && band !== 'transition-zone') out.push(finding('de.PD21.outside-zone', month, data))
  if ((category === null || category === 'de.regular') && band === 'transition-zone') out.push(finding('de.PD21.in-zone', month, data, 'info'))
  return { band, findings: out }
}

const endOfYear = (year: number) => `${year}-12-31`

/**
 * PD45–PD49: the Lohnkonto and the payroll records to the end of the sixth
 * calendar year after the last entry (§ 41 EStG); the exports handed to the
 * tax advisor as vouchers for the § 147 AO period valid when they were made.
 * Master data and statements run with the employment: kept while it runs,
 * then six years after the year of the exit.
 */
function retention({ record, facts, date }: { record: string; facts: Facts; date: Day }): Day | null {
  const kind = record as RecordClass
  if (kind === 'export') return endOfYear(yearOf(date) + values.get<number>('de.records.taxVouchersYears', date))
  if (kind === 'close') return endOfYear(yearOf(date) + values.get<number>('de.records.lohnkontoYears', date))
  if (!facts.exit) return null
  return endOfYear(yearOf(facts.exit) + values.get<number>('de.records.lohnkontoYears', facts.exit))
}

export const dePack: PayrollPack = {
  country: 'DE',
  firstDay: '2026-01-01',
  values: VALUES,
  rooms: [],
  flags: [],
  reviewed: null,
  rules: RULES,
  categories: CATEGORIES,
  minimumWage,
  payBand,
  retention,
}
