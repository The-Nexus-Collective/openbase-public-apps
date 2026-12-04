import type { Day, Facts } from '../rules/core'
import type { PayrollPack, RecordClass } from '../rules/payroll'
import { lastOf } from './close'

/**
 * Which records of an employment are past their retention (PD45–PD49, PL32,
 * PL91): each record class asks the country pack until when it is kept, from
 * the day it concerns. A record whose period is not known yet (still
 * employed) or not set (no country rules) is kept; so is everything a hold
 * covers.
 */
export type Kept = { id: string; class: RecordClass; date: Day }

export function expired(input: { pack: PayrollPack; facts: Facts; today: Day; held: boolean; rows: readonly Kept[] }): string[] {
  if (input.held) return []
  return input.rows
    .filter((r) => {
      const until = input.pack.retention({ record: r.class, facts: input.facts, date: r.date })
      return until !== null && until < input.today
    })
    .map((r) => r.id)
}

/** The day a record of each kind concerns: a month's figures its last day, an export the day it was made, master data the day it was valid from. */
export const dayOfFigures = (forMonth: string): Day => lastOf(forMonth)
