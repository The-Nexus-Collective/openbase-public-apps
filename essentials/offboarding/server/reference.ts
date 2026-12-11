import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { Anchors, Answers } from '../engine'
import { formats, quietly } from './hr'
import { conflict, invalid, listAll, notFound, requireHr, type Ctx } from './model'
import { notifyHr } from './notices'
import { refreshRun, updateStep } from './runs'

/**
 * Asks the References app for the final reference of a run's employment through `reference@1` `request` (O27), in
 * HR's own call; the step remembers the reference and is done when References issues it. Without References the
 * contract has no holder and HR writes the reference, or the optional Polish opinia (OP31), into the step.
 */
export const askReference = defineAction(
  app,
  {
    title: 'Ask HR References for the reference',
    description:
      'Asks the HR References app for the final job reference of the person leaving (O12, O27), due on the exit; the step is done once HR References issues it, and HR is told if it is cancelled there. Answers whether HR References took it; without HR References, HR writes the reference into the step instead. German legal entities only: in Poland there is no statutory reference (OP31), so the call is refused and HR writes the optional opinia into the step. HR (offboarding) only, and the HR role of HR References for it to take the request.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }) },
    output: { asked: f.boolean({ required: true }), reference: f.string() },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const step = await ctx.db.collection('steps').get(input.step)
    if (!step) throw notFound('Step')
    if (step.kind !== 'reference') throw invalid('step: a reference step')
    if (step.state !== 'open') throw conflict('The step is done or skipped')
    const run = await ctx.db.collection('runs').get(step.run)
    if (!run) throw notFound('Run')
    if (!referencesFor(run.country ?? null)) throw invalid('step: Polish law has no job reference (OP31); write the optional opinia into the step')
    const due = ((run.anchors ?? {}) as Anchors).exit ?? null
    const res = await quietly(() => formats(ctx).call('reference@1', 'request', { employment: run.employment, kind: 'final', ...(due ? { due } : {}), reference: step.id }), { status: 'none' as const })
    if (res.status !== 'ok' || typeof res.result.id !== 'string') return { asked: false }
    const reference = res.result.id
    await updateStep(ctx, step.id, (s) => ({ answers: { ...((s.answers ?? {}) as Answers), reference } }))
    return { asked: true, reference: res.result.id }
  },
)

/** HR References writes German job references (§ 109 GewO); a run of a legal entity in another country writes its opinia here (OP31). */
export const referencesFor = (country: string | null): boolean => !country || country.toUpperCase() === 'DE'

async function stepsAsking(ctx: Ctx, ref: string) {
  return (await listAll(ctx, 'steps', { kind: 'reference', state: 'open' })).filter((s) => (s.answers as Answers | null)?.reference === ref)
}

/** References issued the reference a step asked for: the step is done (the scan is in HR Core's personnel file). */
export const onReferenceIssued = defineTrigger(app, { on: { contract: 'reference@1', event: 'issued' }, as: 'app', description: 'Completes the reference step when HR References issues the reference' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  for (const s of await stepsAsking(ctx, event.ref)) {
    await updateStep(ctx, s.id, (fresh) => (fresh.state === 'open' ? { state: 'done', doneAt: new Date().toISOString(), doneBy: null } : null))
    await refreshRun(ctx, s.run)
  }
})

/** References cancelled it: the step forgets it and HR is told, who asks again or writes the reference here. */
export const onReferenceCancelled = defineTrigger(app, { on: { contract: 'reference@1', event: 'cancelled' }, as: 'app', description: 'Tells HR when HR References cancels a reference a step asked for' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  for (const s of await stepsAsking(ctx, event.ref)) {
    await updateStep(ctx, s.id, (fresh) => {
      const { reference: _r, ...rest } = (fresh.answers ?? {}) as Answers
      return { answers: rest }
    })
    const run = await ctx.db.collection('runs').get(s.run)
    if (run) await notifyHr(ctx, run, 'referenceCancelledTitle', 'referenceCancelledBody', `reference-cancelled:${s.id}`)
  }
})
