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

/** HR Core's system categories of the personnel file (`employee@1` `file`). */
export const FILE_CATEGORIES = ['contract', 'reference', 'payroll', 'identity', 'qualification', 'health', 'correspondence', 'other'] as const
export type FileCategory = (typeof FILE_CATEGORIES)[number]

/**
 * Where a field of an exit document takes its value from: HR Core's person, employment or legal entity, the
 * working time, Leave's exit figures (a figure key of `absence-payroll@1` `exit`), a value the pack computes, or
 * HR, who fills what no app holds (garnishments, children's names, a shortened notice) before it is issued.
 */
export type FieldSource =
  | { from: 'employee'; key: 'name' | 'firstName' | 'lastName' }
  | { from: 'employment'; key: 'startDate' | 'exitDate' | 'jobTitle' | 'exitMode' | 'exitLegalBasis' | 'exitType' }
  | { from: 'entity'; key: 'name' }
  | { from: 'workingTime'; key: 'fte' }
  | { from: 'leave'; key: string; unit?: boolean }
  | { from: 'computed'; key: string }
  /** HR Core's base pay and pay components on the last day, read as the HR person (compensation@1, pay-component@1). */
  | { from: 'pay' }
  | { from: 'hr' }

export type DocumentField = {
  key: string
  type: 'text' | 'number' | 'date'
  source: FieldSource
  /** HR must fill it before the document is issued. */
  required?: boolean
  /** Only for a reader with Leave's sick details; left out otherwise (sickness figures, OP24). */
  health?: boolean
  /** Multi-line text (a list of children, a garnishment). */
  multiline?: boolean
  /** Shown only when the person asked for it (OP24: pay on request): the apps' value is a suggestion HR takes over. */
  onRequest?: boolean
}

/**
 * An exit document the app draws (O12): its fields in order, where it is filed in the personnel file and, in
 * Poland, the part. Titles, labels and fixed texts are strings of the app (`doc_<kind>…`), in every language.
 */
export type ExitDocument = { kind: string; obligation: string; category: FileCategory; part?: 'a' | 'b' | 'c' | 'd' | 'e'; fields: readonly DocumentField[]; texts: readonly string[] }

export type OffboardingPack = PackBase & {
  /** The exit documents of the country (DE leave certificate; PL work certificate and retention notice). */
  documents: readonly ExitDocument[]
  /** Values a document computes on the day it is drawn, e.g. the end of the retention period (OP26); empty where none. */
  computed(input: { start: Day; exit: Day; filedReported: boolean | null }): Record<string, Day | number | null>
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
