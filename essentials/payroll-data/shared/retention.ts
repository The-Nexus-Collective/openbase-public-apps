import { addDays, type Day, type Facts } from '../rules/core'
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

/** HR Core's answer for a Polish employment (`employment@1` `polishRetention`): 10 or 50 years, and the first day the documentation may go. */
export type PolishRetention = { years: number | null; deleteFrom: Day | null }

/**
 * HR Core's answer, where there is one (PL32, OP34): its 50 years count as HR's flag `records-50-years`, which
 * still forces 50 where HR set it, and no employee documentation goes before HR Core's first day of destruction.
 * Exports are tax vouchers and keep their own period.
 */
export function expired(input: { pack: PayrollPack; facts: Facts; today: Day; held: boolean; rows: readonly Kept[]; hrCore?: PolishRetention | null }): string[] {
  if (input.held) return []
  const answer = input.hrCore ?? null
  const facts: Facts = answer?.years === 50 ? { ...input.facts, flags: [...input.facts.flags, { kind: 'records-50-years', from: input.facts.start, to: null }] } : input.facts
  const notBefore = answer?.deleteFrom ? addDays(answer.deleteFrom, -1) : null
  return input.rows
    .filter((r) => {
      const until = input.pack.retention({ record: r.class, facts, date: r.date })
      const kept = until && notBefore && r.class !== 'export' && until < notBefore ? notBefore : until
      return kept !== null && kept < input.today
    })
    .map((r) => r.id)
}

/** The day a record of each kind concerns: a month's figures its last day, an export the day it was made, master data the day it was valid from. */
export const dayOfFigures = (forMonth: string): Day => lastOf(forMonth)
