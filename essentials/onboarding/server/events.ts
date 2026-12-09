import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { waitingFor, type Mail } from '../engine'
import { cancelRepeats, scheduleRepeat } from './added'
import { followDetails } from './extras'
import { followPayrollPerson, preparePayrollForm } from './payroll'
import { sweepReminders } from './reminders'
import { syncStepEvent } from './step-events'
import { listAll, type Ctx } from './model'
import { finishMail } from './notices'
import { endRun, refreshRun, stepsOf, syncRun, toRunStep } from './runs'
import { forgetMiss } from './start'

/** A moved start, a new manager or another job title reaches the open run (O8). */
export const onEmploymentChanged = defineTrigger(app, { on: { contract: 'employment@1', event: 'changed' }, as: 'app', description: 'Moves deadlines and responsible people with the employment' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  for (const run of await listAll(ctx, 'runs', { employment: event.ref, state: 'open' })) {
    await syncRun(ctx, run)
    await followDetails(ctx, run)
  }
})

/** The person got an account or another work email: their own steps and mails follow. */
export const onEmployeeChanged = defineTrigger(app, { on: { contract: 'employee@1', event: 'changed' }, as: 'app', description: 'Gives the new hire their own steps once they have an account' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  for (const run of await listAll(ctx, 'runs', { employee: event.ref, state: 'open' })) {
    await syncRun(ctx, run)
    await followDetails(ctx, run)
  }
})

/** A hire withdrawn or an employment ended while its onboarding was open: the run is cancelled; done steps stay as evidence. */
export const onEmploymentLeft = defineTrigger(app, { on: { contract: 'employment@1', event: 'left' }, as: 'app', description: 'Cancels the onboarding of an employment that ended' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await cancelRepeats(ctx, event.ref)
  await forgetMiss(ctx, { employment: event.ref })
  for (const run of await listAll(ctx, 'runs', { employment: event.ref, state: 'open' })) {
    await endRun(ctx, run, 'cancel', { closedBy: null, reason: 'employment-ended' })
  }
})

/**
 * After a step changed: the run's counts, its closing once every step is done
 * or skipped, and mails sent "when previous steps are completed" (§3).
 */
export async function afterStep(ctx: Ctx, runId: string): Promise<void> {
  const run = await ctx.db.collection('runs').get(runId)
  if (!run || run.state !== 'open') return
  const steps = await stepsOf(ctx, run.id)
  const all = steps.map(toRunStep)
  for (const s of steps) {
    const mail = s.mail as Mail | null
    if (s.state !== 'open' || mail?.mode !== 'afterSteps' || s.sentAt) continue
    // Without steps named, a mail waits for every step before it.
    const own = toRunStep(s)
    const after = own.after?.length ? own : { after: steps.filter((x) => (x.position ?? 0) < (s.position ?? 0)).map((x) => x.key) }
    if (!waitingFor(after, all).length) await finishMail(ctx, s, run)
  }
  await refreshRun(ctx, run.id)
}

export const onStepChanged = defineTrigger(app, { on: { collection: 'steps', event: 'updated' }, as: 'app', description: 'Keeps the onboarding’s progress and sends mails that wait for other steps' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  const step = await ctx.db.collection('steps').get(event.recordId)
  if (!step) return
  await afterStep(ctx, step.run)
  await scheduleRepeat(ctx, step)
  const fresh = await ctx.db.collection('steps').get(step.id)
  if (!fresh) return
  await syncStepEvent(ctx, fresh)
  await followPayrollPerson(ctx, fresh)
  // A step done or skipped needs nobody any more: its reminders are taken back (OPEN-237).
  if (fresh.state !== 'open') await sweepReminders(ctx, [fresh.id])
})

/** A step joined a run: other apps hear it is assigned (O21); written as the app, whoever added the step. */
export const onStepCreated = defineTrigger(app, { on: { collection: 'steps', event: 'created' }, as: 'app', description: 'Tells the apps HR names that a step was given' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  const step = await ctx.db.collection('steps').get(event.recordId)
  if (!step) return
  await syncStepEvent(ctx, step)
  // A step that hands payroll data to Payroll data gets its form now (OPEN-245).
  await preparePayrollForm(ctx, step)
})
