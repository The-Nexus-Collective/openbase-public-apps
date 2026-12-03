/**
 * Days off the law owes for work on a day (G5, PL30, PL36, PL38), and
 * whether they were given. Pure: the core gathers the days and asks.
 */

export type OwedState = 'open' | 'given' | 'overdue'

/** One day off owed, as kept on the workday that caused it. */
export type OwedDay = { kind: string; rule: string; because: string; from: string; to: string; state: OwedState; givenOn?: string; supplement?: number }

export type DayFacts = {
  /** Days with time worked. */
  worked: ReadonlySet<string>
  /** Planned days by date: hours and why (`personDays`). */
  plan: ReadonlyMap<string, { hours: number; reason: string }>
  /** Days with an absence from Leave. */
  absent: ReadonlySet<string>
}

const weekday = (day: string) => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay()
  return w === 0 ? 7 : w
}

function eachDay(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10))
  return out
}

/**
 * The day that gives what is owed, or none:
 * - `rest-day` (Germany, § 11 (3) ArbZG): any weekday from Monday to Saturday
 *   without work that is not a public holiday;
 * - `day-off` (Poland): a planned working day the person was given off: an
 *   absence from Leave on it (the day off HR books there), or a company day;
 * - `company-day` (Poland, PQ10): a company day HR set in HR Core.
 */
export function givenOn(o: Pick<OwedDay, 'kind' | 'because' | 'from' | 'to'>, facts: DayFacts, today: string): string | null {
  const last = o.to < today ? o.to : today
  for (const day of eachDay(o.from, last)) {
    if (day === o.because) continue
    const plan = facts.plan.get(day)
    if (o.kind === 'company-day') {
      if (plan?.reason === 'company-day') return day
      continue
    }
    if (facts.worked.has(day)) continue
    if (o.kind === 'rest-day' && weekday(day) <= 6 && plan?.reason !== 'holiday') return day
    if (o.kind === 'day-off' && ((plan && plan.hours > 0 && facts.absent.has(day)) || plan?.reason === 'company-day')) return day
  }
  return null
}

/** The state of what is owed today: given, still open in its span, or overdue once the span is over. */
export function settle(o: OwedDay, facts: DayFacts, today: string): OwedDay {
  const day = givenOn(o, facts, today)
  if (day) return { ...o, state: 'given', givenOn: day }
  const { givenOn: _, ...rest } = o
  return { ...rest, state: o.to < today ? 'overdue' : 'open' }
}
