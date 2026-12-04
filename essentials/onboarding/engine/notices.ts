// Shared by Onboarding and Offboarding (O1): this folder is identical in both apps, checked by scripts/essentials/engine-copies.mjs.
import { addDays, addMonths, daysBetween } from './deadlines'
import { DEFAULT_REMINDERS, type Day, type Reminders, type RunStep } from './types'

/**
 * Whether an overdue step has left the digest and the reminders (O14): after three
 * months, unless it is a legal step. Legal steps never drop out.
 */
export function droppedOut(step: Pick<RunStep, 'due' | 'legal'>, today: Day): boolean {
  return !step.legal && !!step.due && step.due < addMonths(today, -3)
}

/**
 * The reminder to send on `today` for an open step (O14), if any:
 * - `before`: once, from `lead` days before the deadline until the deadline;
 * - `overdue`: the day after the deadline, then every `every` days.
 * `lastSent` is the day the last reminder went out for this step.
 */
export function reminderDue(step: Pick<RunStep, 'state' | 'due' | 'legal'>, today: Day, lastSent: Day | null, reminders: Reminders = DEFAULT_REMINDERS): 'before' | 'overdue' | null {
  if (step.state !== 'open' || !step.due) return null
  const { due } = step
  if (today <= due) {
    const from = addDays(due, -Math.max(0, reminders.lead))
    return today >= from && (!lastSent || lastSent < from) ? 'before' : null
  }
  if (droppedOut(step, today)) return null
  if (!lastSent || lastSent <= due) return 'overdue'
  return daysBetween(lastSent, today) >= Math.max(1, reminders.every) ? 'overdue' : null
}

export type Digest<S> = { upcoming: S[]; overdue: S[] }

/**
 * One person's Monday digest (§6): their open steps due in the next `days` days and
 * those overdue, without steps that dropped out (O14). Empty when there is nothing,
 * so no mail is sent; unlike Personio, overdue steps alone still make a digest.
 */
export function digestFor<S extends Pick<RunStep, 'state' | 'due' | 'legal'>>(steps: readonly S[], today: Day, days = 7): Digest<S> {
  const until = addDays(today, days)
  const open = steps.filter((s) => s.state === 'open' && s.due)
  const byDue = (a: S, b: S) => (a.due ?? '').localeCompare(b.due ?? '')
  return {
    upcoming: open.filter((s) => (s.due as Day) >= today && (s.due as Day) <= until).sort(byDue),
    overdue: open.filter((s) => (s.due as Day) < today && !droppedOut(s, today)).sort(byDue),
  }
}
