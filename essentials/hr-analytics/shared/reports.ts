import { CHANGE_KINDS, DIMENSIONS, type ChangeKind, type Dimension, type Filter } from './analytics'
import { AHEAD, type Ahead } from './birthdays'
import { addDays, addMonths, dateOf, isDate } from './dates'
import { GENDER_GROUPINGS, type GenderGrouping } from './gender'

/**
 * A report looks at one day (`snapshot`), a timeframe month by month
 * (`trend`), the changes in a timeframe (`changes`), the next birthdays
 * people share (`birthdays`) or HR Core's counts and pay by gender (`gender`).
 */
export const REPORT_KINDS = ['snapshot', 'trend', 'changes', 'birthdays', 'gender'] as const
export type ReportKind = (typeof REPORT_KINDS)[number]

/** Timeframes a saved report keeps relative to the day it runs, so "the last 12 months" stays the last 12 months. */
export const PERIODS = ['last12Months', 'thisYear', 'lastYear', 'lastQuarter', 'thisMonth', 'lastMonth', 'custom'] as const
export type Period = (typeof PERIODS)[number]

export type ReportSettings = {
  /** snapshot: a fixed day; without it the day the report runs. */
  date?: string | null
  period?: Period
  from?: string | null
  until?: string | null
  groupBy?: Dimension | null
  kinds?: ChangeKind[]
  filter?: Filter
  /** birthdays: how many days ahead. */
  ahead?: Ahead
  /** snapshot and gender: show base pay, where the reader may read it. Off unless a report asks for it (Till, 2026-12-10). */
  showPay?: boolean
}

/** The timeframe a period stands for on `today`; `custom` takes `from` and `until`. */
export function periodOf(settings: ReportSettings, today: string): { from: string; until: string } {
  const [y, m] = today.split('-').map(Number) as [number, number]
  switch (settings.period ?? 'last12Months') {
    case 'thisYear':
      return { from: dateOf(y, 1, 1), until: today }
    case 'lastYear':
      return { from: dateOf(y - 1, 1, 1), until: dateOf(y - 1, 12, 31) }
    case 'thisMonth':
      return { from: dateOf(y, m, 1), until: today }
    case 'lastMonth': {
      const start = addMonths(dateOf(y, m, 1), -1)
      return { from: start, until: addDays(dateOf(y, m, 1), -1) }
    }
    case 'lastQuarter': {
      const q = Math.floor((m - 1) / 3)
      const start = addMonths(dateOf(y, q * 3 + 1, 1), -3)
      return { from: start, until: addDays(addMonths(start, 3), -1) }
    }
    case 'custom': {
      const from = isDate(settings.from) ? settings.from : addDays(addMonths(today, -12), 1)
      const until = isDate(settings.until) ? settings.until : today
      return from <= until ? { from, until } : { from: until, until: from }
    }
    default:
      return { from: addDays(addMonths(today, -12), 1), until: today }
  }
}

/** Ready-made reports; opening one shows it with these settings, which the person can change and save as their own. */
export const TEMPLATES = {
  headcount: { kind: 'snapshot', settings: { groupBy: 'team' } },
  fte: { kind: 'snapshot', settings: { groupBy: 'legalEntity' } },
  byLocation: { kind: 'snapshot', settings: { groupBy: 'location' } },
  byCostCentre: { kind: 'snapshot', settings: { groupBy: 'costShare' } },
  turnover: { kind: 'trend', settings: { period: 'last12Months' } },
  hires: { kind: 'changes', settings: { period: 'last12Months', kinds: ['hired'] } },
  exits: { kind: 'changes', settings: { period: 'last12Months', kinds: ['left'] } },
  titleChanges: { kind: 'changes', settings: { period: 'last12Months', kinds: ['jobTitle'] } },
  teamMoves: { kind: 'changes', settings: { period: 'last12Months', kinds: ['team', 'manager', 'location'] } },
  workingTime: { kind: 'changes', settings: { period: 'last12Months', kinds: ['workingTime'] } },
  allChanges: { kind: 'changes', settings: { period: 'thisYear' } },
  payByTeam: { kind: 'snapshot', settings: { groupBy: 'team', showPay: true } },
  payChanges: { kind: 'changes', settings: { period: 'last12Months', kinds: ['pay'] } },
  birthdays: { kind: 'birthdays', settings: { ahead: 30 } },
  headcountByGender: { kind: 'gender', settings: { groupBy: 'team' } },
  genderPayGap: { kind: 'gender', settings: { groupBy: 'legalEntity', showPay: true } },
} as const satisfies Record<string, { kind: ReportKind; settings: ReportSettings }>

export type TemplateKey = keyof typeof TEMPLATES
export const TEMPLATE_KEYS = Object.keys(TEMPLATES) as TemplateKey[]

/** Templates about pay: for a reader who may read no pay entry they show that, not the headcount or an empty list. */
export const PAY_TEMPLATES: readonly TemplateKey[] = ['payByTeam', 'payChanges', 'genderPayGap']

/** Settings as a client or a saved report sent them, kept to what the app knows; anything else is dropped. */
export function cleanSettings(raw: unknown): ReportSettings {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const text = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 300 ? v : null)
  const f = s.filter && typeof s.filter === 'object' ? (s.filter as Record<string, unknown>) : {}
  const filter: Filter = {}
  for (const k of ['team', 'location', 'legalEntity', 'relationship'] as const) {
    const v = text(f[k])
    if (v) filter[k] = v
  }
  const out: ReportSettings = { filter }
  if (isDate(s.date)) out.date = s.date
  if (typeof s.period === 'string' && (PERIODS as readonly string[]).includes(s.period)) out.period = s.period as Period
  if (isDate(s.from)) out.from = s.from
  if (isDate(s.until)) out.until = s.until
  if (typeof s.groupBy === 'string' && (DIMENSIONS as readonly string[]).includes(s.groupBy)) out.groupBy = s.groupBy as Dimension
  if (typeof s.ahead === 'number' && (AHEAD as readonly number[]).includes(s.ahead)) out.ahead = s.ahead as Ahead
  if (s.showPay === true) out.showPay = true
  if (Array.isArray(s.kinds)) {
    const kinds = s.kinds.filter((k): k is ChangeKind => typeof k === 'string' && (CHANGE_KINDS as readonly string[]).includes(k))
    if (kinds.length) out.kinds = [...new Set(kinds)]
  }
  return out
}

/** The grouping a gender report uses: one HR Core counts by, else the company only. */
export const genderGroupingOf = (groupBy: Dimension | null | undefined): GenderGrouping | null => (groupBy && (GENDER_GROUPINGS as readonly string[]).includes(groupBy) ? (groupBy as GenderGrouping) : null)
