import { DEFAULT_REMIND_DAYS, nextOccurrence, reminderTime } from '../shared/occasions'
import type { Ctx, OccasionRecord } from './model'

export const REMIND_TRIGGER = 'remind'

export type ReminderData = { occasion: string; on: string }

const timerKey = (id: string) => `remind:${id}`

function sameTime(a: string | null | undefined, b: Date | null): boolean {
  if (!a || !b) return !a && !b
  return new Date(a).getTime() === b.getTime()
}

/**
 * The reminder of an occasion: some days before its next date, or right
 * away when that moment has passed but the date has not. An occasion already
 * reminded of this time (its next reminder lies after the date) moves on to
 * the following year. `nextReminder` holds only moments still ahead, so
 * writing it settles after one round.
 */
export async function planReminder(ctx: Ctx, occasion: OccasionRecord, now: Date = new Date()): Promise<void> {
  const days = occasion.remindDays ?? DEFAULT_REMIND_DAYS
  let on = nextOccurrence(occasion, now)
  let at = on ? reminderTime(on, days) : null
  if (on && at && at <= now && occasion.nextReminder && new Date(occasion.nextReminder) > now) {
    on = nextOccurrence(occasion, now, on)
    at = on ? reminderTime(on, days) : null
  }
  if (!on || !at) {
    await ctx.timers.cancel({ trigger: REMIND_TRIGGER, key: timerKey(occasion.id) })
    if (occasion.nextReminder) await ctx.db.collection('occasions').update(occasion.id, { nextReminder: null })
    return
  }
  const data: ReminderData = { occasion: occasion.id, on }
  await ctx.timers.set({ trigger: REMIND_TRIGGER, key: timerKey(occasion.id), at: at > now ? at : now, data })
  const stored = at > now ? at : null
  if (!sameTime(occasion.nextReminder, stored)) await ctx.db.collection('occasions').update(occasion.id, { nextReminder: stored ? stored.toISOString() : null })
}

/** Tells the owner that an occasion is coming, then plans next year's reminder of a yearly one. */
export async function sendReminder(ctx: Ctx, data: ReminderData, now: Date = new Date()): Promise<void> {
  const occasion = await ctx.db.collection('occasions').get(data.occasion)
  if (!occasion?.owner) return
  if (nextOccurrence(occasion, now) !== data.on) return
  const recipient = occasion.recipient ? await ctx.db.collection('recipients').get(occasion.recipient) : null
  await ctx.notify({
    to: [occasion.owner],
    record: { collection: 'occasions', id: occasion.id },
    title: occasion.title,
    body: `${data.on}${recipient ? ` · ${recipient.name}` : ''}`,
    path: `/occasions?focus=${occasion.id}`,
    key: `${occasion.id}:${data.on}`,
    group: 'occasions',
  })
  if (!occasion.yearly) return
  const following = nextOccurrence(occasion, now, data.on)
  if (!following) return
  const at = reminderTime(following, occasion.remindDays ?? DEFAULT_REMIND_DAYS)
  const next: ReminderData = { occasion: occasion.id, on: following }
  await ctx.timers.set({ trigger: REMIND_TRIGGER, key: timerKey(occasion.id), at: at > now ? at : now, data: next })
  if (at > now && !sameTime(occasion.nextReminder, at)) await ctx.db.collection('occasions').update(occasion.id, { nextReminder: at.toISOString() })
}
