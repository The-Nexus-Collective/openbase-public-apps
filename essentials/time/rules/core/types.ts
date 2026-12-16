// Shared by Leave, Time and Payroll data: this folder is identical in the three apps, checked by scripts/essentials/rules-core.mjs.
// Change it in all three apps in one pull request (docs/designs/hr-bundle/country-rule-packs.md, 6.1).

/** A calendar day, `YYYY-MM-DD`. */
export type Day = string
/** ISO 3166-1 alpha-2, as `legal-entity@1.country` holds it. */
export type Country = string
/** Calendar days, both ends included. */
export type Span = { from: Day; to: Day }
/** An instant with its offset, `2026-12-20T22:00:00+01:00`. */
export type Instant = string

export type Value = number | string | boolean | readonly Value[] | { readonly [key: string]: Value }

export const VALUE_UNITS = [
  'days',
  'workdays',
  'calendar-days',
  'hours',
  'minutes',
  'weeks',
  'months',
  'years',
  'percent',
  'ratio',
  'month-day',
  'time-span',
  'count',
  'flag',
  'list',
  /** An amount with its currency, `{ amount, currency }`: a limit, a ceiling, a monthly minimum wage. */
  'money',
  /** An amount per hour with its currency, `{ amount, currency }`: an hourly minimum wage. */
  'money-per-hour',
  /** A difference of rates, e.g. a surcharge of 0.6 points on a contribution rate. */
  'percentage-points',
  /** A day of the month, 1–31: "by the 15th". */
  'day-of-month',
] as const
export type ValueUnit = (typeof VALUE_UNITS)[number]

/** The value of a `money` or `money-per-hour` row; `currency` is ISO 4217, e.g. EUR or PLN. */
export type Money = { amount: number; currency: string }

/** One row of a pack's table: what the law says from one day to another. */
export type DatedValue = {
  /** `<country>.<area>.<name>`, e.g. `pl.leave.base.under10y`. */
  key: string
  value: Value
  unit: ValueUnit
  validFrom: Day
  /** The last day it applies; null while in force. */
  validUntil: Day | null
  /** The provision, ruling or decision. */
  source: string
  url?: string
  country: Country
  /** `default`: our default where the law leaves room, the decision as source. */
  basis: 'law' | 'case-law' | 'directive' | 'default'
  checked: 'primary' | 'secondary' | 'not-verified'
  note?: string
}

/** A pack's table, read by date. */
export type Values = {
  /** The value valid on `on`. Throws when no row is: a missing value is a bug, never a default. */
  get<T extends Value>(key: string, on: Day): T
  /** Every row of `key` overlapping `span`, for a calculation across a law change. */
  over(key: string, span: Span): readonly DatedValue[]
}

export type BoundValue = number | { ref: string }

/** How far a company setting may move a value. A number may name a value key instead, so the bound follows the law's dates. */
export type Room = {
  key: string
  company: Bound
  /** What a works or collective agreement (in Poland also work regulations) may set, where the law opens more. */
  agreement?: Bound
  validFrom: Day
  validUntil: Day | null
  source: string
}
export type Bound =
  | { kind: 'fixed' }
  | { kind: 'atLeast'; value: BoundValue }
  | { kind: 'atMost'; value: BoundValue }
  | { kind: 'between'; min: BoundValue; max: BoundValue }
  | { kind: 'oneOf'; values: readonly Value[] }
  /** `HH:MM`: a window of `hours` hours lying inside `within`. */
  | { kind: 'window'; within: { from: string; to: string }; hours: number }

/** Company settings of one employment, already inside the room. */
export type Settings = { get<T extends Value>(key: string, on: Day): T | undefined }

/** What HR Core and the app know about one employment. The core reads it; a pack never fetches. */
export type Facts = {
  employment: string
  legalEntity: string
  country: Country | null
  /** employment@1.startDate */
  start: Day
  /** employment@1.exitDate */
  exit: Day | null
  lastWorkingDay: Day | null
  relationship: string
  collectiveAgreement: string | null
  /** working-time@1 entries overlapping the span asked about. */
  workingTime: readonly WorkingTime[]
  /** HR Core's dated fact: counts as `years` years of leave seniority on `on`. */
  leaveSeniority: { years: number; on: Day } | null
  flags: readonly Flag[]
  /** The previous employer's figures, entered at hire, keyed as `exitFigures` names them. */
  previous: Readonly<Record<string, number>>
  settings: Settings
}

export type WorkingTime = {
  from: Day
  to: Day | null
  kind: 'fixed' | 'flexible' | 'trust-based' | 'shift'
  weeklyHours: number
  daysPerWeek: number
  fte: number
  /** working-time@1.leaveEntitlement */
  contractualLeave: number | null
}

/** A dated fact without its reason. Its kind is one the pack declares. */
export type Flag = { kind: string; from: Day; to: Day | null }

export const PLANNED_REASONS = ['working', 'day-off', 'holiday', 'company-day', 'released', 'not-employed', 'no-working-time'] as const

/** One day as working-time@1's `personDays` answers it. */
export type PlannedDay = {
  date: Day
  hours: number
  scheduled: number
  reason: (typeof PLANNED_REASONS)[number]
  holiday?: string
}

/** Something the person, the manager or HR should see. Never blocks. Its text is the string `rule` in every language. */
export type Finding = {
  /** `pl.PL38.sunday-day-off`: string key and the obligation it serves. */
  rule: string
  severity: 'info' | 'warning'
  to: 'person' | 'manager' | 'hr'
  on?: Day
  data: Readonly<Record<string, string | number>>
}

/**
 * Asked by the core in every app: until which day a record must be kept; null while that is not known yet (still
 * employed). `fileFrom`: the first day HR Core lets the employment's documentation go, where it says one (PL32, OP34).
 */
export type Retention = (input: { record: string; facts: Facts; date: Day; fileFrom?: Day | null }) => Day | null

export type PackBase = {
  /** null: the neutral pack. */
  country: Country | null
  /** Computes nothing before this day. */
  firstDay: Day
  values: readonly DatedValue[]
  rooms: readonly Room[]
  /** Flag kinds it reads. */
  flags: readonly string[]
  /** The day its values were last checked against their sources: the "as of" date HR sees with each rule; null for the neutral pack. */
  asOf: Day | null
  retention: Retention
}
