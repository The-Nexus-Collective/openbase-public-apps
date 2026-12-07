import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { textFor, type Answers, type Item, type Texts } from '../engine'
import { offboardingPackFor } from '../rules/registry'
import type { SignDocument } from '../rules/offboarding'
import { employmentOf, formats, quietly } from './hr'
import { conflict, invalid, listAll, requireHr, type Ctx } from './model'
import { notifyHr } from './notices'
import { refreshRun, requireStep, requireWork, updateStep } from './runs'
import { runDay } from './zones'

/** The OpenSignature template a sign step uses: its document item names it (O11). */
const templateOf = (items: unknown) => ((items ?? []) as Item[]).find((i) => i.type === 'document' && i.key === 'template')?.target ?? null

export const signTemplates = defineAction(
  app,
  {
    title: 'Templates to sign',
    description: 'The templates of the signing app (signature-request@1) the caller may use, with their roles and value keys, for a document-to-sign step. HR (offboarding) only.',
    effect: 'read',
    input: {},
    output: { templates: f.json({ required: true }), available: f.boolean({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const res = await quietly(() => formats(ctx).call('signature-request@1', 'templates', {}), { status: 'none' as const })
    return res.status === 'ok' ? { templates: res.result.templates ?? [], available: true } : { templates: [], available: false }
  },
)

export const sendForSigning = defineAction(
  app,
  {
    title: 'Send a document to sign',
    description:
      'Sends the document of a document-to-sign step from its OpenSignature template (O11), as the caller: the template is filled with the exit’s values (`employee.firstName`, `employee.lastName`, `employee.name`, `employment.exitDate`, `employment.lastWorkingDay`, `employment.exitType`, `employment.jobTitle`, `legalEntity.name`); the person leaving signs for the first role, the caller for any other. Only once the run is shown to the person (O19). Never for a dismissal or a termination agreement: they need paper (§ 623 BGB), and OpenSignature gives simple signatures only. When it is signed, the PDF is filed in the personnel file and the step is done. The step’s responsible people and HR (offboarding).',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }) },
    output: { request: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const { step, run } = await requireStep(ctx, input.step)
    await requireWork(ctx, step)
    if (step.kind !== 'sign') throw invalid('step: a document-to-sign step')
    if (step.state !== 'open') throw conflict('The step is done or skipped')
    if ((step.answers as Answers | null)?.signing) throw conflict('The document is out for signing')
    const values = (step.values ?? {}) as Record<string, string | null>
    const leaver = typeof values.account === 'string' ? values.account : null
    if (!leaver) throw conflict('Show the offboarding to the person first: they sign the document')
    const template = templateOf(step.items)
    if (!template) throw invalid('The step names no template to sign')
    // The run's country decides the form (O11): only what may be signed simply goes to the signing app.
    const what = (((step.items ?? []) as Item[]).find((i) => i.key === 'documentType')?.target ?? 'other') as SignDocument
    const form = offboardingPackFor(run?.country ?? null).formOf(what)
    if (form !== 'simple') throw conflict(`A ${what} needs ${form === 'paper' ? 'paper and a handwritten signature' : 'text form with a receipt'} here; it is never sent for e-signing`)
    const list = await quietly(() => formats(ctx).call('signature-request@1', 'templates', {}), { status: 'none' as const })
    const tpl = list.status === 'ok' ? ((list.result.templates ?? []) as { id: string; roles: string[] }[]).find((t) => t.id === template) : undefined
    if (!tpl) throw conflict('The signing app does not offer this template to you')
    const employment = run ? await employmentOf(ctx, run.employment) : null
    const filled: Record<string, string> = Object.fromEntries(
      Object.entries({
        'employee.firstName': values.firstName,
        'employee.lastName': values.lastName,
        'employee.name': values.name,
        'employment.exitDate': values.exitDate,
        'employment.lastWorkingDay': values.lastWorkingDay,
        'employment.exitType': employment?.exitType ?? null,
        'employment.jobTitle': values.jobTitle,
        'legalEntity.name': values.legalEntity,
      }).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1]),
    )
    const signers = tpl.roles.map((role, i) => ({ role, person: i === 0 ? leaver : ctx.user.id }))
    const lang = (await ctx.people.get(leaver))?.locale ?? 'en'
    const res = await formats(ctx).call('signature-request@1', 'request', { template, values: filled, signers, title: textFor(step.name as Texts, lang).slice(0, 200), reference: step.id })
    if (res.status !== 'ok' || typeof res.result.id !== 'string') throw conflict('No signing app took the document')
    const request = res.result.id
    // The request is out: it is noted on the step from its latest version.
    await updateStep(ctx, step.id, (fresh) => ({ answers: { ...((fresh.answers ?? {}) as Answers), signing: request } }))
    return { request }
  },
)

async function stepsSigning(ctx: Ctx, ref: string) {
  return (await listAll(ctx, 'steps', { kind: 'sign', state: 'open' })).filter((s) => (s.answers as Answers | null)?.signing === ref)
}

/**
 * Signed by everyone: as the person who sent it, the sealed PDF is filed in the personnel file through HR Core's
 * `employee@1` `file` (contract, Poland part C) and the step is done. When HR Core refuses, the step is done all
 * the same and the PDF stays in the signing app.
 */
export const onSigned = defineTrigger(app, { on: { contract: 'signature-request@1', event: 'completed' }, as: 'creator', description: 'Files a signed exit document and completes its step' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  const request = await quietly(() => formats(ctx).get(event.ref as string), null)
  for (const s of await stepsSigning(ctx, event.ref)) {
    const run = await ctx.db.collection('runs').get(s.run)
    let filed: string | null = null
    if (run && typeof request?.signed === 'string') {
      const day = await runDay(ctx, run)
      const res = await quietly(() => formats(ctx).call('employee@1', 'file', { employee: run.employee, document: request.signed, category: 'contract', ...(run.country === 'PL' ? { part: 'c' } : {}), title: textFor(s.name as Texts, 'en').slice(0, 200), date: day, notify: false }), null)
      filed = res?.status === 'ok' && typeof res.result.id === 'string' ? res.result.id : null
    }
    await updateStep(ctx, s.id, (fresh) => (fresh.state === 'open' ? { state: 'done', doneAt: new Date().toISOString(), doneBy: null, answers: { ...((fresh.answers ?? {}) as Answers), ...(filed ? { filed } : {}) } } : null))
    await refreshRun(ctx, s.run)
  }
})

/** Declined, cancelled or expired: the step forgets the request and HR is told. */
async function signingEnded(ctx: Ctx, ref: string): Promise<void> {
  for (const s of await stepsSigning(ctx, ref)) {
    await updateStep(ctx, s.id, (fresh) => {
      const { signing: _x, ...rest } = (fresh.answers ?? {}) as Answers
      return { answers: rest }
    })
    const run = await ctx.db.collection('runs').get(s.run)
    if (run) await notifyHr(ctx, run, 'signingEndedTitle', 'signingEndedBody', `signing-ended:${s.id}:${ref}`)
  }
}

export const onSignDeclined = defineTrigger(app, { on: { contract: 'signature-request@1', event: 'declined' }, as: 'creator', description: 'Tells HR when a document to sign was declined' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await signingEnded(ctx, event.ref)
})
export const onSignCancelled = defineTrigger(app, { on: { contract: 'signature-request@1', event: 'cancelled' }, as: 'creator', description: 'Tells HR when a document to sign was cancelled' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await signingEnded(ctx, event.ref)
})
export const onSignExpired = defineTrigger(app, { on: { contract: 'signature-request@1', event: 'expired' }, as: 'creator', description: 'Tells HR when a document to sign expired' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await signingEnded(ctx, event.ref)
})
