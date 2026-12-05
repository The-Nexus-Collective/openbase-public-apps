import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { waitingFor, type Mail } from '../engine'
import { listAll, type Ctx } from './model'
import { finishMail } from './notices'
import { refreshRun, startRun, stepsOf, syncRun, toRunStep } from './runs'

/** HR Core recorded an exit (O8): the run starts with the first template whose rules match (O7), not yet released to the leaver (O19). */
export const onLeaving = defineTrigger(app, { on: { contract: 'employment@1', event: 'leaving' }, as: 'app', description: 'Starts the offboarding of an exit HR Core records' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await startRun(ctx, event.ref, null)
})

/** A moved exit or last working day, a new manager or a withdrawn exit reaches the open run (O8). */
export const onEmploymentChanged = defineTrigger(app, { on: { contract: 'employment@1', event: 'changed' }, as: 'app', description: 'Moves deadlines and responsible people with the exit' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  for (const run of await listAll(ctx, 'runs', { employment: event.ref, state: 'open' })) await syncRun(ctx, run)
})

/** The person got another account or work email: their steps and mails follow. */
export const onEmployeeChanged = defineTrigger(app, { on: { contract: 'employee@1', event: 'changed' }, as: 'app', description: 'Keeps the leaver’s account and work email current' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  for (const run of await listAll(ctx, 'runs', { employee: event.ref, state: 'open' })) await syncRun(ctx, run)
})

/** The employment ended: the run goes on (certificates, retention), but the leaver's steps return to HR and notices to them stop (§15.3). */
export const onEmploymentLeft = defineTrigger(app, { on: { contract: 'employment@1', event: 'left' }, as: 'app', description: 'Hands the leaver’s open steps to HR after the exit' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  for (const run of await listAll(ctx, 'runs', { employment: event.ref, state: 'open' })) await syncRun(ctx, run)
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

export const onStepChanged = defineTrigger(app, { on: { collection: 'steps', event: 'updated' }, as: 'app', description: 'Keeps the offboarding’s progress and sends mails that wait for other steps' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  const step = await ctx.db.collection('steps').get(event.recordId)
  if (step) await afterStep(ctx, step.run)
})
