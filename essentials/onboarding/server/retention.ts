import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { cancelRepeats } from './added'
import { eraseGuestAddress } from './guest-address'
import { forgetStepEvent } from './step-events'
import { sweepReminders } from './reminders'
import { listAll, type Ctx } from './model'
import { stepsOf, type RunRec } from './runs'
import { forgetMiss } from './start'

/**
 * Removes one run for good (O20): its mail timers, the guest's address, its steps with their uploads and copied
 * values, then the run. A closed or cancelled run is final, so it expires first; only the app can do that.
 */
async function forgetRun(ctx: Ctx, run: RunRec): Promise<void> {
  const steps = await stepsOf(ctx, run.id)
  for (const s of steps) {
    await ctx.timers.cancel({ trigger: 'mailTimer', key: `mail:${s.id}` })
    await ctx.timers.cancel({ trigger: 'welcomeTimer', key: `welcome:${s.id}` })
    await ctx.timers.cancel({ trigger: 'payrollTimer', key: `payroll:${s.id}` })
  }
  await eraseGuestAddress(ctx, run.id)
  const current = run.state === 'closed' || run.state === 'cancelled' ? await ctx.db.collection('runs').transition(run.id, 'expire', { expectedVersion: run.version }) : run
  for (const s of steps) {
    // Uploads point at their step; they go first, and the step's purge takes them along (they inherit from it).
    for (const u of await listAll(ctx, 'uploads', { step: s.id })) await ctx.db.collection('uploads').delete(u.id)
    // The payroll form and what the person entered go with the step; what was handed in is Payroll data's (OPEN-263).
    for (const e of await listAll(ctx, 'payrollEntries', { step: s.id })) {
      await ctx.db.collection('payrollEntries').delete(e.id)
      await ctx.db.collection('payrollEntries').purge(e.id)
    }
    await forgetStepEvent(ctx, s.id)
    await ctx.db.collection('steps').delete(s.id)
    await ctx.db.collection('steps').purge(s.id)
  }
  await ctx.db.collection('runs').delete(current.id)
  await ctx.db.collection('runs').purge(current.id)
  // The reminders that named its steps are taken back and forgotten.
  await sweepReminders(ctx, steps.map((s) => s.id))
}

/**
 * Everything Onboarding keeps about one person, gone (O20): the apps keep no second personnel file, so their runs
 * follow HR Core's retention of the person. What the law asks to keep was filed in HR Core with its own period.
 * Answers how many runs went.
 */
export async function forgetEmployee(ctx: Ctx, employee: string): Promise<number> {
  const runs = await listAll(ctx, 'runs', { employee })
  for (const employment of new Set(runs.map((r) => r.employment))) await cancelRepeats(ctx, employment)
  for (const run of runs) await forgetRun(ctx, run)
  await forgetMiss(ctx, { employee })
  return runs.length
}

/** HR Core reduced a former person to the small record after the retention period. */
export const onEmployeeReduced = defineTrigger(app, { on: { contract: 'employee@1', event: 'reduced' }, as: 'app', description: 'Removes a person’s onboardings when HR Core’s retention ends' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await forgetEmployee(ctx, event.ref)
})

/** HR Core deleted the person for good, or a hire entered by mistake; only the name is left there until the next day. */
export const onEmployeeErased = defineTrigger(app, { on: { contract: 'employee@1', event: 'erased' }, as: 'app', description: 'Removes a person’s onboardings when HR Core erases the person' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await forgetEmployee(ctx, event.ref)
})
