import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { invalidAnswers, missingAnswers, waitingFor, type Answers, type Item, type Mail } from '../engine'
import { conflict, invalid, isHr, requireHr } from './model'
import { sendStepMail } from './notices'
import { requireStep, requireWork, stepsOf, toRunStep, updateStep } from './runs'

const merge = (had: unknown, add: Answers) => {
  const out: Answers = { ...((had ?? {}) as Answers) }
  for (const [k, v] of Object.entries(add)) out[k] = v
  return out
}

export const saveAnswers = defineAction(
  app,
  {
    title: 'Save a step',
    description: 'Saves answers to a step’s items (checkboxes, text, URLs, dates, choices, confirmed HR Core details) without completing it; a step can be saved many times until it is done (§2.1). The people responsible for the step and HR (offboarding).',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }), answers: f.json({ required: true, description: '{ [itemKey]: value }' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const { step } = await requireStep(ctx, input.step)
    await requireWork(ctx, step)
    if (step.state !== 'open') throw conflict('The step is closed; HR reopens it to change it')
    const answers = (input.answers ?? {}) as Answers
    if (typeof answers !== 'object' || Array.isArray(answers)) throw invalid('answers: { item: value }')
    const bad = invalidAnswers((step.items ?? []) as Item[], answers)
    if (bad.length) throw invalid('Some answers do not fit their item', bad)
    return { id: (await ctx.db.collection('steps').update(step.id, { answers: merge(step.answers, answers) }, { expectedVersion: step.version })).id }
  },
)

export const completeStep = defineAction(
  app,
  {
    title: 'Complete a step',
    description: 'Completes a step with its last answers: every required item answered, then the step is done and locked, with who did it and when (§1.3, §4). One of the people responsible is enough. HR (offboarding) may complete any step.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }), answers: f.json({ description: '{ [itemKey]: value }' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const { step } = await requireStep(ctx, input.step)
    await requireWork(ctx, step)
    if (step.state !== 'open') throw conflict('The step is already done or skipped')
    const add = (input.answers ?? {}) as Answers
    const items = (step.items ?? []) as Item[]
    const bad = invalidAnswers(items, add)
    if (bad.length) throw invalid('Some answers do not fit their item', bad)
    const answers = merge(step.answers, add)
    const missing = missingAnswers(items, answers)
    if (missing.length) throw invalid('Required items are not answered yet', missing)
    if ((step.mail as Mail | null)?.mode && !(await isHr(ctx))) throw conflict('A mail step is done when its mail is sent')
    if (step.kind === 'document') throw conflict('An exit document step is done when its document is issued; HR skips it with a reason otherwise')
    if (step.kind === 'sign') throw conflict('A document-to-sign step is done when everyone signed; HR skips it with a reason otherwise')
    const saved = await ctx.db.collection('steps').update(step.id, { answers, state: 'done', doneBy: ctx.user.id, doneAt: new Date().toISOString() }, { expectedVersion: step.version })
    return { id: saved.id }
  },
)

export const sendMail = defineAction(
  app,
  {
    title: 'Send a mail step',
    description: 'Sends a mail step whose mode is "manually" from the caller’s own mailbox: to the leaver at their work email once HR released the run to them, and to the other people named as a notification, each in their language (§3). Then the step is done. The people responsible for the step and HR (offboarding).',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }) },
    output: { mailed: f.number({ required: true }), notified: f.number({ required: true }), problem: f.string() },
  },
  async (input, ctx) => {
    const { step } = await requireStep(ctx, input.step)
    await requireWork(ctx, step)
    if (step.state !== 'open') throw conflict('The step is already done or skipped')
    const mail = step.mail as Mail | null
    if (!mail) throw invalid('The step has no mail')
    const waiting = waitingFor(toRunStep(step), (await stepsOf(ctx, step.run)).map(toRunStep))
    if (waiting.length) throw conflict('The mail waits for other steps first', waiting)
    // A responsible person who may not read the run sends with what the step carries (O19).
    const run = (await ctx.db.collection('runs').get(step.run)) ?? { person: null, supervisor: null, released: false, values: step.values ?? {} }
    const sent = await sendStepMail(ctx, step, run)
    if (sent.problem && !sent.notified) return sent
    // The mail is out: the step is marked done from its latest version, whatever changed it meanwhile.
    await updateStep(ctx, step.id, (s) => (s.state === 'open' ? { state: 'done', doneBy: ctx.user.id, doneAt: new Date().toISOString(), sentAt: new Date().toISOString() } : null))
    return sent
  },
)

export const attachUpload = defineAction(
  app,
  {
    title: 'Upload into a step',
    description: 'Adds a file (PDF, PNG or JPEG, up to 20 MB) to an upload item of an open step, e.g. the signed termination agreement or a delivery receipt. It stays with the step. The people responsible for the step and HR (offboarding).',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }), item: f.string({ required: true, maxLength: 80 }), file: f.file({ required: true, accept: ['application/pdf', 'image/png', 'image/jpeg'] }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const { step } = await requireStep(ctx, input.step)
    await requireWork(ctx, step)
    if (step.state !== 'open') throw conflict('The step is closed')
    const item = ((step.items ?? []) as Item[]).find((i) => i.key === input.item)
    if (!item || item.type !== 'upload') throw invalid('item: an upload item of this step')
    const made = await ctx.db.collection('uploads').insert({ step: step.id, item: item.key, file: input.file as never, by: ctx.user.id })
    await ctx.db.collection('steps').update(step.id, { answers: merge(step.answers, { [item.key]: made.id }) }, { expectedVersion: step.version })
    return { id: made.id }
  },
)

export const skipStep = defineAction(
  app,
  {
    title: 'Skip a step',
    description: 'Skips an open step with a reason, e.g. the person had no company phone. Skipped steps count as finished. A legal step is skipped only with a reason, which is kept (O10). HR (offboarding) only.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }), reason: f.text({ required: true, maxLength: 2000 }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const { step } = await requireStep(ctx, input.step)
    if (step.state !== 'open') throw conflict('The step is already done or skipped')
    if (!input.reason.trim()) throw invalid('reason: why the step is skipped')
    await ctx.timers.cancel({ trigger: 'mailTimer', key: `mail:${step.id}` })
    return { id: (await ctx.db.collection('steps').update(step.id, { state: 'skipped', reason: input.reason.trim(), doneBy: ctx.user.id, doneAt: new Date().toISOString() }, { expectedVersion: step.version })).id }
  },
)

export const reopenStep = defineAction(
  app,
  {
    title: 'Reopen a step',
    description: 'Opens a done or skipped step of an open run again, keeping its answers, e.g. when a document was the wrong one. HR (offboarding) only.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const { step, run } = await requireStep(ctx, input.step)
    if (step.state === 'open') throw conflict('The step is open')
    if (run && run.state !== 'open') throw conflict('The run is closed; closed runs never reopen (O9)')
    return { id: (await ctx.db.collection('steps').update(step.id, { state: 'open', reason: null, doneBy: null, doneAt: null }, { expectedVersion: step.version })).id }
  },
)

