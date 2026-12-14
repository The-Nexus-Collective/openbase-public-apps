import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { discard, isGone, listAll, type Ctx } from './model'
import { sweepReminders } from './reminders'
import { stepsOf, type RunRec } from './runs'
import { forgetMiss } from './start'

/**
 * Removes one run for good (O20): its mail timers, its exit documents, its steps with their uploads and copied
 * values, then the run. A closed or cancelled run is final, so it expires first; only the app can do that. What the
 * law asks to keep (the certificates, the signed documents) was filed in HR Core with its own period. Another erasure
 * of the same person may remove the same records at the same time; what it removed first counts as done (OPEN-295).
 */
async function forgetRun(ctx: Ctx, run: RunRec): Promise<void> {
  const steps = await stepsOf(ctx, run.id)
  for (const s of steps) await ctx.timers.cancel({ trigger: 'mailTimer', key: `mail:${s.id}` })
  for (const d of await listAll(ctx, 'documents', { run: run.id })) await discard(ctx, 'documents', d.id)
  if (run.state === 'closed' || run.state === 'cancelled') await expire(ctx, run)
  for (const s of steps) {
    for (const u of await listAll(ctx, 'uploads', { step: s.id })) await ctx.db.collection('uploads').delete(u.id)
    await discard(ctx, 'steps', s.id)
  }
  await discard(ctx, 'runs', run.id)
  // The reminders that named its steps are taken back and forgotten.
  await sweepReminders(ctx, steps.map((s) => s.id))
}

/** Expires a final run so it can be deleted; one another erasure expired or removed meanwhile needs nothing more. */
async function expire(ctx: Ctx, run: RunRec): Promise<void> {
  try {
    await ctx.db.collection('runs').transition(run.id, 'expire', { expectedVersion: run.version })
  } catch (err) {
    const now = isGone(err) ? null : await ctx.db.collection('runs').get(run.id)
    if (!isGone(err) && now && now.state !== 'expired') throw err
  }
}

/** Everything Offboarding keeps about one person, gone (O20): the apps keep no second personnel file. Answers how many runs went. */
export async function forgetEmployee(ctx: Ctx, employee: string): Promise<number> {
  const runs = await listAll(ctx, 'runs', { employee })
  for (const run of runs) await forgetRun(ctx, run)
  await forgetMiss(ctx, { employee })
  return runs.length
}

/** HR Core reduced a former person to the small record after the retention period. */
export const onEmployeeReduced = defineTrigger(app, { on: { contract: 'employee@1', event: 'reduced' }, as: 'app', description: 'Removes a person’s offboardings when HR Core’s retention ends' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await forgetEmployee(ctx, event.ref)
})

/** HR Core deleted the person for good, or an employment entered by mistake. */
export const onEmployeeErased = defineTrigger(app, { on: { contract: 'employee@1', event: 'erased' }, as: 'app', description: 'Removes a person’s offboardings when HR Core erases the person' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await forgetEmployee(ctx, event.ref)
})
