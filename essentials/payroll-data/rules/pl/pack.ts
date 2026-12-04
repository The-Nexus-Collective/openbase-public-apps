import { addMonths, createValues, yearOf, type DatedValue, type Day, type Facts, type Flag } from '../core'
import { cents, finding, fteOn, money, type Category, type PayrollPack, type RecordClass } from '../payroll'
import table from './values.json'

/**
 * Poland: the minimum wage per month for employment contracts, by FTE, and
 * per hour for mandate contracts (PL78, PL79), and how long each record class
 * is kept (PL32, PL91). The accounting office computes pay, ZUS and PIT
 * (P1, P9). Not legal advice; the Polish lawyer reviews it (CP1, PQ16).
 */
const VALUES = table.values as DatedValue[]
const values = createValues(VALUES)

const RULES = ['pl.PL78.minimum-wage', 'pl.PL78.minimum-hourly'] as const

const CATEGORIES: Category[] = [{ key: 'pl.employment' }, { key: 'pl.mandate' }, { key: 'pl.specific-task' }]

/** A mandate contract (umowa zlecenie) has the hourly minimum; a contract for a specific task (umowa o dzieło) none. */
function minimumWage({ facts, pay, category }: Parameters<PayrollPack['minimumWage']>[0]) {
  if (category === 'pl.specific-task') return []
  if (category === 'pl.mandate' || facts.relationship === 'contractor') {
    const min = money(values, 'pl.pay.minimumHourly', pay.month)
    const rate = pay.hourly ?? (pay.counting && pay.hours ? { amount: cents(pay.counting.amount / pay.hours), currency: pay.counting.currency } : null)
    if (!rate || rate.currency !== min.currency) return []
    return rate.amount < min.amount ? [finding('pl.PL78.minimum-hourly', pay.month, { rate: rate.amount, minimum: min.amount, currency: min.currency })] : []
  }
  if (!pay.counting) return []
  const full = money(values, 'pl.pay.minimumWage', pay.month)
  if (pay.counting.currency !== full.currency) return []
  const minimum = cents(full.amount * fteOn(facts, pay.month))
  return pay.counting.amount < minimum ? [finding('pl.PL78.minimum-wage', pay.month, { pay: pay.counting.amount, minimum, currency: full.currency })] : []
}

const flagOn = (flags: readonly Flag[], kind: string, day: Day) => flags.some((f) => f.kind === kind && f.from <= day && (f.to === null || day <= f.to))

/**
 * Employee documentation, the pay card and the statements: ten years after
 * the end of the year the employment ended (art. 94 pkt 9b KP), fifty for
 * people first employed before 2019 without ZUS OSW and RIA (PL32; the
 * platform keeps at most 30 years, which the checklist lists). Tax and ZUS
 * documents of a month: five years from the end of the year of the payment
 * deadline, which falls in the next month (PL91).
 */
function retention({ record, facts, date }: { record: string; facts: Facts; date: Day }): Day | null {
  if ((record as RecordClass) === 'export') return `${yearOf(addMonths(date, 1)) + values.get<number>('pl.records.taxYears', date)}-12-31`
  if (!facts.exit) return null
  const key = flagOn(facts.flags, 'records-50-years', facts.start) ? 'pl.records.retentionYearsLong' : 'pl.records.retentionYears'
  return `${yearOf(facts.exit) + values.get<number>(key, facts.exit < '2019-01-01' ? '2019-01-01' : facts.exit)}-12-31`
}

export const plPack: PayrollPack = {
  country: 'PL',
  firstDay: '2026-01-01',
  values: VALUES,
  rooms: [],
  flags: ['records-50-years'],
  reviewed: null,
  rules: RULES,
  categories: CATEGORIES,
  minimumWage,
  payBand: () => ({ band: null, findings: [] }),
  retention,
}
