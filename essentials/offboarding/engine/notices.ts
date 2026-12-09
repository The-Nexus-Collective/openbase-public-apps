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
 * A step is named in a reminder at most once a week, whatever its template says (OPEN-237): a template's shorter
 * `every` counts as a week.
 */
export const REMINDER_WEEK = 7

/**
 * The reminder to send on `today` for an open step (O14), if any:
 * - `before`: once, from `lead` days before the deadline until the deadline;
 * - `overdue`: the day after the deadline, then every `every` days, never sooner than a week.
 * `lastSent` is the day the last reminder went out for this step; no reminder follows within a week of it.
 */
export function reminderDue(step: Pick<RunStep, 'state' | 'due' | 'legal'>, today: Day, lastSent: Day | null, reminders: Reminders = DEFAULT_REMINDERS): 'before' | 'overdue' | null {
  if (step.state !== 'open' || !step.due) return null
  if (lastSent && daysBetween(lastSent, today) < REMINDER_WEEK) return null
  const { due } = step
  if (today <= due) {
    const from = addDays(due, -Math.max(0, reminders.lead))
    return today >= from && (!lastSent || lastSent < from) ? 'before' : null
  }
  if (droppedOut(step, today)) return null
  if (!lastSent || lastSent <= due) return 'overdue'
  return daysBetween(lastSent, today) >= Math.max(REMINDER_WEEK, reminders.every) ? 'overdue' : null
}

/** A step a reminder names today, and which reminder it is. */
export type Reminded<S> = { step: S; kind: 'before' | 'overdue' }

/**
 * The day's reminders grouped by whom they go to (OPEN-237): each responsible person and each responsible team gets
 * one message naming all its steps, never one per step. A person also in a responsible team hears it through both.
 */
export function remindersByRecipient<S extends { people?: readonly string[] | null; teams?: readonly string[] | null }>(due: readonly Reminded<S>[]): { people: Map<string, Reminded<S>[]>; teams: Map<string, Reminded<S>[]> } {
  const people = new Map<string, Reminded<S>[]>()
  const teams = new Map<string, Reminded<S>[]>()
  for (const r of due) {
    for (const p of new Set(r.step.people ?? [])) people.set(p, [...(people.get(p) ?? []), r])
    for (const t of new Set(r.step.teams ?? [])) teams.set(t, [...(teams.get(t) ?? []), r])
  }
  return { people, teams }
}

/**
 * The notification key of a day's reminder to one person or team (`to`): the same steps on the same day give the
 * same key, so a night that runs again sends nothing twice, while steps that became due later that day still go out.
 */
export function reminderKey(to: string, day: Day, steps: readonly string[]): string {
  return `remind:${to}:${day}:${stepsHash(steps)}`
}

/** Keys of the Monday digest begin with this; a digest is replaced by the next one, never by a daily reminder. */
export const DIGEST_KEY = 'digest:'

/**
 * The notification key of a person's Monday digest: the same steps on the same day give the same key, so a retried
 * run sends it once. A new digest withdraws the earlier ones of that person (OPEN-237).
 */
export function digestKey(person: string, day: Day, steps: readonly string[]): string {
  return `${DIGEST_KEY}${person}:${day}:${stepsHash(steps)}`
}

function stepsHash(steps: readonly string[]): string {
  let h = 0x811c9dc5
  for (const c of [...steps].sort().join(',')) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0
  return h.toString(36)
}

/** A reminder message as it was sent: whom it went to and the steps it named. */
export type SentReminder = { key: string; day: Day; person: string | null; team: string | null; steps: readonly string[] }

/**
 * The reminder messages that no longer matter (OPEN-237): every step they named is no longer open (done, skipped,
 * its run closed or cancelled, or gone), or was named again in a later message of the same kind (daily reminder or
 * digest) to the same person or team. The inbox keeps at most the latest reminder of each open step.
 */
export function staleReminders(sent: readonly SentReminder[], stillOpen: (step: string) => boolean): SentReminder[] {
  // Digests and daily reminders are apart: one never takes the other back.
  const to = (r: SentReminder) => `${r.key.startsWith(DIGEST_KEY) ? 'd' : 'r'}:${r.person ? `p:${r.person}` : `t:${r.team ?? ''}`}`
  const byRecipient = new Map<string, SentReminder[]>()
  for (const r of sent) byRecipient.set(to(r), [...(byRecipient.get(to(r)) ?? []), r])
  const stale: SentReminder[] = []
  for (const list of byRecipient.values()) {
    const ordered = [...list].sort((a, b) => a.day.localeCompare(b.day))
    const later = new Set<string>()
    for (let i = ordered.length - 1; i >= 0; i--) {
      const r = ordered[i]!
      if (r.steps.every((s) => !stillOpen(s) || later.has(s))) stale.push(r)
      for (const s of r.steps) later.add(s)
    }
  }
  return stale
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
