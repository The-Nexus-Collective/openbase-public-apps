// Shared by Leave, Time and Payroll data: this folder is identical in the three apps, checked by scripts/essentials/rules-core.mjs.
import { createSettings, type SettingRow } from './registry'
import type { Facts, Flag, WorkingTime } from './types'

/** Where an obligation of a country's list is carried: by the pack's functions, or elsewhere with a reason. */
export type Obligation = {
  id: string
  title: string
  carriedBy: 'pack' | 'core' | 'hr-core' | 'time' | 'leave' | 'payroll-data' | 'postponed' | 'n/a'
  /** The pack functions that carry it, when `carriedBy` is `pack`. */
  functions?: readonly string[]
  /** Why it is carried elsewhere. */
  reason?: string
}

/** One case HR can read without code: the facts, the input of one pack function, and what it must answer. */
export type Scenario = {
  id: string
  obligations: readonly string[]
  title: string
  fn: string
  facts: Partial<Omit<Facts, 'settings'>> & { settings?: readonly SettingRow[] }
  input: Readonly<Record<string, unknown>>
  /** Matched as a subset: only what is given must be equal. */
  expect: unknown
  /** A case taken from a worked example with its source; changing its expectation needs a new entry. */
  golden?: { by: string; on: string }
}

const STANDARD_TIME: WorkingTime = { from: '2020-01-01', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: null }

/** The facts of a scenario: a standard full-time person of the legal entity's country, with what the scenario says. */
export function scenarioFacts(s: Scenario, country: string | null): Facts {
  const { settings, ...rest } = s.facts
  return {
    employment: 'employment',
    legalEntity: 'legal-entity',
    country,
    start: '2020-01-01',
    exit: null,
    lastWorkingDay: null,
    relationship: 'employee',
    collectiveAgreement: null,
    workingTime: [STANDARD_TIME],
    leaveSeniority: null,
    flags: [] as Flag[],
    previous: {},
    ...rest,
    settings: createSettings(settings ?? []),
  }
}

/** What is wrong between a pack's obligations and its scenarios: a carried obligation without a case, a case naming an unknown one. */
export function coverageProblems(obligations: readonly Obligation[], scenarios: readonly Scenario[], functions: readonly string[]): string[] {
  const out: string[] = []
  const known = new Map(obligations.map((o) => [o.id, o]))
  const ids = new Set<string>()
  for (const o of obligations) {
    if (o.carriedBy === 'pack' && !o.functions?.length) out.push(`${o.id}: carried by the pack but names no function`)
    if (o.carriedBy !== 'pack' && !o.reason?.trim()) out.push(`${o.id}: carried by ${o.carriedBy} without a reason`)
    for (const fn of o.functions ?? []) if (!functions.includes(fn)) out.push(`${o.id}: names ${fn}, which is no function of the pack`)
  }
  for (const s of scenarios) {
    if (ids.has(s.id)) out.push(`scenario ${s.id}: id used twice`)
    ids.add(s.id)
    if (!functions.includes(s.fn)) out.push(`scenario ${s.id}: ${s.fn} is no function of the pack`)
    for (const id of s.obligations) if (!known.has(id)) out.push(`scenario ${s.id}: names ${id}, which is not in the obligations`)
  }
  for (const o of obligations) {
    if (o.carriedBy === 'pack' && !scenarios.some((s) => s.obligations.includes(o.id))) out.push(`${o.id}: carried by the pack but has no scenario`)
  }
  return out
}

/** Whether `actual` holds everything `expected` names, recursively; arrays must match in length and order. */
export function matches(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== 'object') {
    if (typeof expected === 'number' && typeof actual === 'number') return Math.abs(actual - expected) < 1e-6
    return actual === expected
  }
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => matches(actual[i], e))
  if (actual === null || typeof actual !== 'object') return false
  return Object.entries(expected).every(([k, v]) => matches((actual as Record<string, unknown>)[k], v))
}
