import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { invalidAnswers, missingAnswers, waitingFor, type Answers, type Item, type Mail } from '../engine'
import { conflict, invalid, isHr, requireHr } from './model'
import { handOver } from './handoffs'
import { sendStepMail } from './notices'
import { cancelWelcome } from './welcome'
import { requireStep, requireWork, stepsOf, toRunStep } from './runs'

const merge = (had: unknown, add: Answers) => {
  const out: Answers = { ...((had ?? {}) as Answers) }
  for (const [k, v] of Object.entries(add)) out[k] = v
  return out
}

export const saveAnswers = defineAction(
  app,
  {
    title: 'Save a step',
    description: 'Saves answers to a step’s items (checkboxes, text, URLs, dates, choices, confirmed HR Core details) without completing it; a step can be saved many times until it is done (§2.1). The people responsible for the step and HR (onboarding).',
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
    description: 'Completes a step with its last answers: every required item answered, then the step is done and locked, with who did it and when (§1.3, §4). One of the people responsible is enough. HR (onboarding) may complete any step.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }), answers: f.json({ description: '{ [itemKey]: value }' }) },
    output: { id: f.string({ required: true }), handover: f.string({ description: 'Why HR Leave did not take the previous employer’s figures the step hands over (leave_no_account, leave_not_hr, leave_unavailable); empty when it took them or the step hands none over.' }) },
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
    if (step.kind === 'sign') throw conflict('A document-to-sign step is done when everyone signed; HR skips it with a reason otherwise')
    const saved = await ctx.db.collection('steps').update(step.id, { answers, state: 'done', doneBy: ctx.user.id, doneAt: new Date().toISOString() }, { expectedVersion: step.version })
    const handed = await handOver(ctx, saved)
    return { id: saved.id, handover: handed.leave }
  },
)

export const sendMail = defineAction(
  app,
  {
    title: 'Send a mail step',
    description: 'Sends a mail step whose mode is "manually" from the caller’s own mailbox: to the new hire at their work email, and to the other people named as a notification, each in their language (§3). Then the step is done. The people responsible for the step and HR (onboarding).',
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
    if (step.kind === 'welcome') throw conflict('A welcome is sent with its invitation through sendWelcome')
    const waiting = waitingFor(toRunStep(step), (await stepsOf(ctx, step.run)).map(toRunStep))
    if (waiting.length) throw conflict('The mail waits for other steps first', waiting)
    const found = await ctx.db.collection('runs').get(step.run)
    // A guest's address is HR's and the app's alone: anyone else's mail to the person goes out as the app, at once.
    if (mail.to.some((r) => r.role === 'person') && !(await isHr(ctx)) && (!found || found.guest)) {
      await ctx.timers.set({ trigger: 'mailTimer', key: `mail:${step.id}`, at: new Date().toISOString(), data: { step: step.id } })
      return { mailed: 0, notified: 0, problem: 'queued' }
    }
    const run = { person: null, supervisor: null, buddy: null, mentor: null, values: step.values ?? {}, ...(found ?? {}) }
    const sent = await sendStepMail(ctx, step, run)
    if (sent.problem && !sent.notified) return sent
    await ctx.db.collection('steps').update(step.id, { state: 'done', doneBy: ctx.user.id, doneAt: new Date().toISOString(), sentAt: new Date().toISOString() }, { expectedVersion: step.version })
    return sent
  },
)

export const attachUpload = defineAction(
  app,
  {
    title: 'Upload into a step',
    description: 'Adds a file (PDF, PNG or JPEG, up to 20 MB) to an upload item of an open step, e.g. a signed contract or a certificate. It stays with the step; filing in HR Core’s personnel file comes with the hand-over step. The people responsible for the step and HR (onboarding).',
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
    description: 'Skips an open step with a reason, e.g. the laptop is not needed for this person. Skipped steps count as finished. A legal step is skipped only with a reason, which is kept (O10). HR (onboarding) only.',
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
    await cancelWelcome(ctx, step)
    return { id: (await ctx.db.collection('steps').update(step.id, { state: 'skipped', reason: input.reason.trim(), doneBy: ctx.user.id, doneAt: new Date().toISOString() }, { expectedVersion: step.version })).id }
  },
)

export const reopenStep = defineAction(
  app,
  {
    title: 'Reopen a step',
    description: 'Opens a done or skipped step of an open run again, keeping its answers, e.g. when a document was the wrong one. HR (onboarding) only.',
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

