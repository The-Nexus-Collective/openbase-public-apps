import { OpenBaseError } from '@openbase/app-sdk/server'
import { DIGEST_KEY, staleReminders, type SentReminder } from '../engine'
import { discard, isGone, listAll, type Ctx } from './model'

/** Notes a reminder message and the steps it named, once per key, so it can be taken back later. */
export async function keepReminder(ctx: Ctx, r: SentReminder): Promise<void> {
  const had = await ctx.db.collection('reminders').list({ where: { key: r.key }, limit: 1 })
  if (had.length) return
  await ctx.db.collection('reminders').insert({ key: r.key, day: r.day, person: r.person, team: r.team, steps: [...r.steps] })
}

/**
 * Notes a person's new Monday digest and withdraws their earlier ones (OPEN-237): only the current digest stays
 * unread, whatever the earlier ones listed.
 */
export async function keepDigest(ctx: Ctx, r: SentReminder & { person: string }): Promise<void> {
  for (const old of await listAll(ctx, 'reminders', { person: r.person })) {
    if (!old.key.startsWith(DIGEST_KEY) || old.key === r.key) continue
    await ctx.notifications.withdraw({ key: old.key })
    await discard(ctx, 'reminders', old.id)
  }
  await keepReminder(ctx, r)
}

/**
 * Takes back the reminder messages that no longer matter (OPEN-237): each of their steps is done, skipped, gone or
 * its run closed or cancelled, or a later message to the same person or team named it again. With `steps`, only the
 * messages naming one of them are looked at. Answers how many were taken back.
 */
export async function sweepReminders(ctx: Ctx, only?: readonly string[]): Promise<number> {
  const all = await listAll(ctx, 'reminders')
  const rows = only ? all.filter((r) => (r.steps as string[]).some((s) => only.includes(s))) : all
  if (!rows.length) return 0
  const open = new Set<string>()
  const gone = new Set<string>()
  const runOpen = new Map<string, boolean>()
  for (const id of new Set(rows.flatMap((r) => r.steps as string[]))) {
    const step = await ctx.db.collection('steps').get(id)
    if (!step) gone.add(id)
    if (!step || step.state !== 'open') continue
    if (!runOpen.has(step.run)) runOpen.set(step.run, (await ctx.db.collection('runs').get(step.run))?.state === 'open')
    if (runOpen.get(step.run)) open.add(id)
  }
  // Later messages count for every message, so all are given; only those looked at are taken back.
  const looked = new Map(rows.map((r) => [r.key, r]))
  const stale = staleReminders(all.map((r) => ({ key: r.key, day: r.day, person: r.person ?? null, team: r.team ?? null, steps: r.steps as string[] })), (s) => open.has(s)).filter((r) => looked.has(r.key))
  for (const r of stale) {
    await ctx.notifications.withdraw({ key: r.key })
    await discard(ctx, 'reminders', looked.get(r.key)!.id)
  }
  // A message that stays for other steps forgets the steps that went for good, e.g. with an erased person (OPEN-263).
  const kept = new Set(stale.map((r) => r.key))
  for (const row of rows) {
    const steps = row.steps as string[]
    if (kept.has(row.key) || !steps.some((s) => gone.has(s))) continue
    try {
      await ctx.db.collection('reminders').update(row.id, { steps: steps.filter((s) => !gone.has(s)) }, { expectedVersion: row.version })
    } catch (err) {
      // Another sweep took the message back or changed it first; the next sweep forgets what is still left.
      if (!isGone(err) && !(err instanceof OpenBaseError && err.code === 'conflict')) throw err
    }
  }
  return stale.length
}
