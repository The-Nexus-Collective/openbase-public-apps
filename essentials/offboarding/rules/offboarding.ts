import type { Day, PackBase, Values } from './core'
import { addDays, addMonths } from './core'

/**
 * What Offboarding knows when HR checks a dismissal before it is sent (OD19,
 * OD20). Narrow yes/no facts only (O18), read in HR's own call and never
 * stored: `null` means not known, and HR then states why the dismissal may go.
 */
export type DismissalFacts = {
  /** The employer gives notice (DE `exitType` dismissal). Other exits (resignation, agreement, end of term) need no stop check. */
  byEmployer: boolean
  /** The legal entity has a works council (legal-entity@1, O18). */
  worksCouncil: boolean | null
  /** The person counts as severely disabled on the day (HR Core's `severeDisability`, never the degree). */
  severeDisability: boolean | null
  /** Protected by maternity law on the day (Leave). */
  maternity: boolean | null
  /** Protected by parental leave on the day (Leave). */
  parentalLeave: boolean | null
}

/** What HR recorded on the run: the works council's hearing and the authorities' consents. */
export type Hearing = { heardOn: Day; kind: 'ordinary' | 'extraordinary'; answer: 'none' | 'agreed' | 'concerns' | 'objection'; answerOn: Day | null }
export type Consents = Partial<Record<'severeDisability' | 'maternity' | 'parentalLeave', Day>>

/**
 * One stop check (country-rule-packs: blocking steps): `ok` lets the dismissal
 * go, `open` holds it until HR records what the law asks, `unknown` holds it
 * until HR states why it may go anyway. `until` is the day a waiting period
 * ends; `needs` names what HR records, as a string key of the app.
 */
export type StopCheck = { code: string; obligation: string; state: 'ok' | 'open' | 'unknown'; until?: Day; needs?: string }

export type OffboardingPack = PackBase & {
  /** The stop checks of a dismissal on `on` (OD19, OD20): empty when the employer gives no notice. */
  stopChecks(input: { facts: DismissalFacts; hearing: Hearing | null; consents: Consents; on: Day }): StopCheck[]
  /** The last day the person may sue after receiving the written notice (OD18, § 4 KSchG); null where the pack sets none. */
  claimEnd(deliveredOn: Day): Day | null
}

/** A period from a dated value in days, weeks or months, as the table names it. */
export function periodEnd(values: Values, key: string, from: Day): Day {
  const n = values.get<number>(key, from)
  const unit = values.over(key, { from, to: from })[0]?.unit
  if (unit === 'weeks') return addDays(from, 7 * n)
  if (unit === 'months') return addMonths(from, n)
  return addDays(from, n)
}
