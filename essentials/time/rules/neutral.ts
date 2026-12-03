import { NEUTRAL_BASE, type Facts } from './core'
import { accountOvertime, groupBySplit, type TimePack } from './time'

/** The core's workday split (T4), a plain company setting. */
export const splitHoursOf = (facts: Facts, on: string): number => facts.settings.get<number>('time.splitHours', on) ?? 4

/**
 * Time for a legal entity in a country without a pack, or without a country:
 * start and end asked, the neutral workday grouping, no break rules, limits,
 * premium windows or owed days, and a running account with the company's
 * settings. Nothing of any country's law applies; HR sees that no country
 * rules are active, and nothing is deleted until HR sets a period.
 */
export const neutralPack: TimePack = {
  ...NEUTRAL_BASE,
  rules: [],
  settable: [],
  recording: () => 'start-end',
  workdays: ({ facts, entries }) => groupBySplit(entries, splitHoursOf(facts, entries[0]?.start.slice(0, 10) ?? '2023-01-01')),
  breaks: () => ({ rule: '', rules: [], minPart: 0, paid: false, deductMax: 0 }),
  limits: () => [],
  period: () => null,
  overtime: ({ days, plan, absent }) => ({ ...accountOvertime(days, plan, absent), cap: null, timeOff: null, findings: [] }),
  windows: () => [],
  daysOff: () => [],
}
