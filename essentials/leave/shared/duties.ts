import { round, type Day, type Facts, type Span } from '../rules/core'
import type { AfterYear, LeavePack, NoticeSent, SickSpan } from '../rules/leave'
import type { CountedDay } from './counting'

/** The string key of a pack's rule code: `de.LD6.notice` → `rule_de-LD6-notice`; a ledger's `pl.PL16.reduction#<id>` names its rule too. */
export const ruleKey = (code: string) => `rule_${code.split('#')[0]!.replace(/[^A-Za-z0-9-]/g, '-')}`

export type DueNotice = { year: number; rule: string; to: 'person' | 'hr'; due: Day; expiresOn: Day | null }

/**
 * The notices a pack schedules that are due by `today` and were not sent yet (LD6, L5, PQ4): one per year, rule
 * and recipient. The pack decides whether a notice goes out at all, e.g. only with days left.
 */
export function noticesDue(input: { pack: LeavePack; facts: Facts; years: readonly number[]; left: (year: number) => number; sent: readonly (NoticeSent & { to: 'person' | 'hr' })[]; sick: readonly SickSpan[]; today: Day }): DueNotice[] {
  const out: DueNotice[] = []
  for (const year of input.years) {
    const after: AfterYear = input.pack.afterYear({ facts: input.facts, year, left: input.left(year), notices: input.sent.filter((n) => n.to === 'person'), sick: input.sick })
    for (const n of after.notices) {
      if (n.on > input.today) continue
      if (input.sent.some((s) => s.year === year && s.rule === n.rule && s.to === n.to)) continue
      out.push({ year, rule: n.rule, to: n.to, due: n.on, expiresOn: after.expiresOn })
    }
  }
  return out
}

/**
 * Certified sickness during approved leave gives the overlapping days back (L8, LD9, PL12): those days take
 * nothing any more. Days given back before stay given back. Answers the new days and what was given back.
 */
export type GivenBack = { date: Day; amount: number; undone?: boolean }

export function giveBack(days: readonly CountedDay[], sick: Span, already: readonly GivenBack[] = []): { days: CountedDay[]; back: GivenBack[] } {
  const back = [...already]
  const given = new Set(already.filter((b) => !b.undone).map((b) => b.date))
  // A day HR took back stays taken (undoGiveBack): the sick note did not cover it.
  const undone = new Set(already.filter((b) => b.undone).map((b) => b.date))
  const out = days.map((d) => {
    if (undone.has(d.date)) return d
    // A day given back once stays given back, also when the absence was counted again since.
    if (given.has(d.date)) return d.amount > 0 ? { ...d, amount: 0 } : d
    if (d.date < sick.from || d.date > sick.to || d.amount <= 0) return d
    back.push({ date: d.date, amount: d.amount })
    return { ...d, amount: 0 }
  })
  return { days: out, back }
}

/** The days of an absence with what was given back restored, for HR undoing a give-back. */
export function restore(days: readonly CountedDay[], back: readonly GivenBack[]): CountedDay[] {
  const byDate = new Map(back.filter((b) => !b.undone).map((b) => [b.date, b.amount]))
  return days.map((d) => (byDate.has(d.date) ? { ...d, amount: round(d.amount + byDate.get(d.date)!, 4) } : d))
}
