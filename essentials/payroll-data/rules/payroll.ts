import { createValues, moneyOf, type Day, type Facts, type Finding, type Money, type PackBase, type Value, type Values } from './core'
import type { FieldDef, Fields, Values as FieldValues } from './fields'

/**
 * Payroll data's side of the country packs (checklist P2). A pack is pure: it
 * reads facts, values and the figures the core hands it and answers what
 * payroll preparation should flag. It never computes pay, tax or
 * contributions (P1): its answers are hints for HR and the tax advisor or
 * accounting office, labelled "for checking" where they are amounts.
 */

/** The pay of one month that counts toward the minimum wage, as the core collected it from HR Core and Time. */
export type MonthPay = {
  /** The month, its first day. */
  month: Day
  /** Agreed pay of the month that counts toward the minimum wage: base pay and the components HR marked as counting. */
  counting: Money | null
  /** Agreed hourly rate, for the hourly paid. */
  hourly: Money | null
  /** Hours the pay is for: Time's worked hours, else the contractual hours of the month. */
  hours: number | null
}

/** A payroll category of one country (Q23): DE mini job, Midijob, short-term…; PL the ZUS title of the contract. */
export type Category = { key: string; /** The category a payroll band check expects, if any. */ band?: Band }

/** Where a month's regular pay lies against the country's limits. */
export type Band = 'mini-job' | 'transition-zone' | 'regular'

/** Why working time must, or need not, be recorded (payroll-facts@1 minimumWageRecords): the duty's ground, a pay exception, or none. */
export const TIME_RECORDS_REASONS = ['mini-job', 'short-term', 'sector', 'above-threshold', 'above-threshold-year', 'none'] as const
export type TimeRecordsReason = (typeof TIME_RECORDS_REASONS)[number]
export type TimeRecords = { known: boolean; required: boolean; reason: TimeRecordsReason }

/** A country without minimum-wage records: known once a category is set, never required. */
export const noTimeRecords = ({ category }: { category: string | null }): TimeRecords => ({ known: category !== null, required: false, reason: 'none' })

export type PayrollPack = PackBase & {
  /** Every finding code the pack can produce, each with a string in every language. */
  rules: readonly string[]
  /** The payroll categories HR chooses from for an employment of this country; empty: none. */
  categories: readonly Category[]
  /**
   * The personal details HR Core must hold for every person of this country (askable names of `personal-details@1`):
   * the close warns about the missing ones, the nightly reminder counts them through `employment@1.missingPersonalDetails`.
   */
  personalNeeded: readonly string[]
  /** The master data of this country per area (P2): only these fields are kept and shown for its employments. */
  fields: Fields
  /** What a legal entity of this country keeps as employer: company and tax numbers, advisor numbers (sections 2, 15, 16). */
  employer: readonly FieldDef[]
  /** Minimum wage of a month (DE per hour, PL per month by FTE). A hint at the close, never a block (P7). */
  minimumWage(input: { facts: Facts; pay: MonthPay; category: string | null }): readonly Finding[]
  /**
   * Values a country derives from others as a suggestion HR confirms, e.g.
   * the German person group and contribution group keys from the category
   * and the insurance (PD30). Never written by itself.
   */
  suggest(input: { category: string | null; insurance: FieldValues }): FieldValues
  /** The questions payroll asks about an absence of a Leave category (HR answers them in the close): accident, third party, the Polish sick pay rate. */
  questions(category: string): readonly FieldDef[]
  /** The country's checks of one person's month beyond the minimum wage and the band: hints and warnings for HR, never blocks. */
  monthChecks(input: MonthCheckInput): readonly Finding[]
  /**
   * Whether the employer must record daily working time under the country's minimum-wage rules (DE § 17 (1) MiLoG),
   * from the payroll category and the legal entity's sector; `known` false when neither tells. Before any pay exception.
   */
  timeRecords(input: { category: string | null; sector: string | null }): TimeRecords
  /** The pay exception that lifts that duty on a day (DE § 1 (1) MiLoDokV), or null; `monthlyPay` is the regular monthly pay in force on a day, null when unknown. */
  timeRecordsExempt(input: { on: Day; start: Day | null; monthlyPay: (day: Day) => Money | null }): TimeRecordsReason | null
  /** The band of a month's regular pay and what does not fit the person's category (DE PD16, PD21). */
  payBand(input: { facts: Facts; month: Day; regular: Money | null; category: string | null }): { band: Band | null; findings: readonly Finding[] }
}

/** What the core hands a pack for the country's checks of a person's month. */
export type MonthCheckInput = {
  facts: Facts
  /** The month, its first day. */
  month: Day
  category: string | null
  insurance: FieldValues
  /** Monthly base pay; null for the hourly paid. */
  regular: Money | null
  hourly: boolean
  /** HR Core's personal details as read in the close (names, birth data, address, disability); null when the reader may not read them. */
  personal?: Readonly<Record<string, unknown>> | null
  absences: readonly { category: string; type?: string; startDate: Day; endDate: Day; from: Day; to: Day; days: number; hours: number }[]
}

export const PAYROLL_FUNCTIONS = ['minimumWage', 'payBand', 'suggest', 'questions', 'monthChecks', 'retention'] as const

/** The record classes Payroll data keeps, each with its own retention (PD45–PD49, PL32, PL91). */
export const RECORD_CLASSES = ['master-data', 'statement', 'close', 'export'] as const
export type RecordClass = (typeof RECORD_CLASSES)[number]

/**
 * A value of a pack's table on a day, as the rules dialog shows it: the checks read the law only through this (or the
 * pack's own `values`), never a number of their own. A day before the table's first row reads that row, which the law
 * had before too (the rows say "in force earlier"). Throws when no row of the key exists: a bug in the table.
 */
export function lawValue<T extends Value>(pack: Pick<PackBase, 'values'>, key: string, on: Day): T {
  const rows = pack.values.filter((v) => v.key === key)
  if (!rows.length) throw new Error(`no row of ${key} in the pack`)
  const first = rows.map((v) => v.validFrom).sort()[0]!
  return createValues(rows).get<T>(key, on < first ? first : on)
}

/** A money value of a pack's table. Throws when the row is not money: a bug in the table, never a default. */
export function money(values: Values, key: string, on: Day): Money {
  const m = moneyOf(values.get(key, on))
  if (!m) throw new Error(`${key} is not a money value on ${on}`)
  return m
}

export const cents = (n: number): number => Math.round(n * 100) / 100

/** The contractual hours of a month from working-time@1: weekly hours × 13 / 3, the usual monthly factor. */
export function monthlyHours(facts: Facts, month: Day): number | null {
  const wt = facts.workingTime.find((w) => w.from <= month && (w.to === null || w.to >= month)) ?? facts.workingTime[0]
  return wt ? cents((wt.weeklyHours * 13) / 3) : null
}

/** The FTE of the employment on a day; 1 when HR Core gave none. */
export function fteOn(facts: Facts, on: Day): number {
  const wt = facts.workingTime.find((w) => w.from <= on && (w.to === null || w.to >= on)) ?? facts.workingTime[0]
  return wt?.fte ?? 1
}

/** The fields of `needed` the personal details leave empty. */
export const missingDetails = (personal: Readonly<Record<string, unknown>>, needed: readonly string[]) => needed.filter((f) => personal[f] === undefined || personal[f] === null || personal[f] === '')

export const finding = (rule: string, on: Day, data: Record<string, string | number> = {}, severity: Finding['severity'] = 'warning'): Finding => ({ rule, severity, to: 'hr', on, data })
