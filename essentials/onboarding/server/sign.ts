import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { textFor, type Answers, type Item, type Texts } from '../engine'
import { onboardingPackFor } from '../rules/registry'
import type { SignDocument } from '../rules/onboarding'
import { LOCALES } from '../shared/onboarding'
import { strings } from '../shared/strings'
import { guestAddressOf } from './guest-address'
import { employmentOf, formats, quietly } from './hr'
import { conflict, forbidden, invalid, isHr, listAll, requireHr, type Ctx } from './model'
import { signDocumentOf } from './packs'
import { again, hrPeople, refreshRun, requireStep, requireWork, type RunRec, type StepRec } from './runs'
import { runDay } from './zones'

/** The OpenSignature template a sign step uses: its document item names it (O11). */
const templateOf = (items: unknown) => ((items ?? []) as Item[]).find((i) => i.type === 'document' && i.key === 'template')?.target ?? null


export const signTemplates = defineAction(
  app,
  {
    title: 'Templates to sign',
    description: 'The templates of the signing app (signature-request@1) the caller may use, with their roles and value keys, for a document-to-sign step. HR (onboarding) only.',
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

/** The new hire as the first signer: their account once they are a member, before that the private email kept while they are a guest (O3). */
async function newHireSigner(ctx: Ctx, run: RunRec, values: Record<string, string | null>): Promise<{ person: string } | { name: string; address: string } | null> {
  if (run.person && !run.guest) return { person: run.person }
  if (!run.guest) return null
  const address = await quietly(() => guestAddressOf(ctx, run.id), null)
  const name = values.name ?? run.name ?? ''
  return address && name ? { name: name.slice(0, 120), address } : null
}

export const sendForSigning = defineAction(
  app,
  {
    title: 'Send a document to sign',
    description:
      'Sends the document of a document-to-sign step from its OpenSignature template (O11), as the caller: the template is filled with the hire’s values (`employee.firstName`, `employee.lastName`, `employee.name`, `employment.startDate`, `employment.jobTitle`, `location.name`, `legalEntity.name`); the new hire signs for the first role (as a member, or before the start at the private email kept while they are a guest), the caller for any other. Only what the country’s form rule lets be signed simply: never a fixed term or a non-compete, and in Poland never the contract (written form, art. 29 § 2 KP). When it is signed, the PDF is filed in the personnel file and the step is done. The step’s responsible people and HR (onboarding).',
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
    if (!run || run.state !== 'open') throw conflict('Only someone who sees the open onboarding sends its documents to sign')
    const template = templateOf(step.items)
    if (!template) throw invalid('The step names no template to sign')
    // The run's country decides the form (O11): only what may be signed simply goes to the signing app.
    // The new hire signs what HR sends; they do not send it to themselves (OPEN-245).
    if (run.person === ctx.user.id && !(await isHr(ctx))) throw forbidden('HR sends this document; you sign it from the mail of the signing app')
    // A contract with a fixed term is a fixed-term contract, whatever the step calls it: HR Core says so now.
    const named = signDocumentOf(step.items)
    const employment = named === 'contract' ? await employmentOf(ctx, run.employment) : null
    const what: SignDocument = employment && (employment.contractEndDate || employment.contractKind === 'fixed-term') ? 'fixedTermContract' : named
    const form = onboardingPackFor(run.country ?? null).formOf(what)
    if (form !== 'simple') throw conflict(`A ${what} needs ${form === 'paper' ? 'paper and a handwritten signature' : 'text form with a receipt'} here; it is never sent for e-signing`)
    const values = (step.values ?? {}) as Record<string, string | null>
    const hire = await newHireSigner(ctx, run, values)
    if (!hire) throw conflict('The new hire signs first: invite them as a guest, or wait until they have an account')
    const list = await quietly(() => formats(ctx).call('signature-request@1', 'templates', {}), { status: 'none' as const })
    const tpl = list.status === 'ok' ? ((list.result.templates ?? []) as { id: string; roles: string[] }[]).find((t) => t.id === template) : undefined
    if (!tpl) throw conflict('The signing app does not offer this template to you')
    const filled: Record<string, string> = Object.fromEntries(
      Object.entries({
        'employee.firstName': values.firstName,
        'employee.lastName': values.lastName,
        'employee.name': values.name,
        'employment.startDate': values.startDate,
        'employment.jobTitle': values.jobTitle,
        'location.name': values.location,
        'legalEntity.name': values.legalEntity,
      }).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1]),
    )
    const signers = tpl.roles.map((role, i) => (i === 0 ? { role, ...hire } : { role, person: ctx.user.id }))
    const lang = 'person' in hire ? ((await ctx.people.get(hire.person))?.locale ?? 'en') : 'en'
    const res = await formats(ctx).call('signature-request@1', 'request', { template, values: filled, signers, title: textFor(step.name as Texts, lang).slice(0, 200), reference: step.id })
    if (res.status !== 'ok' || typeof res.result.id !== 'string') throw conflict('No signing app took the document')
    const request = res.result.id
    // The request is out: it is noted on the step from its latest version.
    await again(async () => {
      const fresh = await ctx.db.collection('steps').get(step.id)
      if (fresh) await ctx.db.collection('steps').update(fresh.id, { answers: { ...((fresh.answers ?? {}) as Answers), signing: request } }, { expectedVersion: fresh.version })
    })
    return { request }
  },
)

async function stepsSigning(ctx: Ctx, ref: string): Promise<StepRec[]> {
  return (await listAll(ctx, 'steps', { kind: 'sign', state: 'open' })).filter((s) => (s.answers as Answers | null)?.signing === ref)
}

/**
 * Signed by everyone: as the person who sent it, the sealed PDF is filed in the personnel file through HR Core's
 * `employee@1` `file` (contract; in Poland part B, the course of the employment) and the step is done. When HR Core
 * refuses, the step is done all the same and the PDF stays in the signing app.
 */
export const onSigned = defineTrigger(app, { on: { contract: 'signature-request@1', event: 'completed' }, as: 'creator', description: 'Files a signed onboarding document and completes its step' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  const request = await quietly(() => formats(ctx).get(event.ref as string), null)
  for (const s of await stepsSigning(ctx, event.ref)) {
    const run = await ctx.db.collection('runs').get(s.run)
    let filed: string | null = null
    if (run && typeof request?.signed === 'string') {
      const day = await runDay(ctx, run)
      const res = await quietly(() => formats(ctx).call('employee@1', 'file', { employee: run.employee, document: request.signed, category: 'contract', ...(run.country === 'PL' ? { part: 'b' } : {}), title: textFor(s.name as Texts, 'en').slice(0, 200), date: day, notify: false }), null)
      filed = res?.status === 'ok' && typeof res.result.id === 'string' ? res.result.id : null
    }
    await again(async () => {
      const fresh = await ctx.db.collection('steps').get(s.id)
      if (fresh?.state !== 'open') return
      await ctx.db.collection('steps').update(fresh.id, { state: 'done', doneAt: new Date().toISOString(), doneBy: null, answers: { ...((fresh.answers ?? {}) as Answers), ...(filed ? { filed } : {}) } }, { expectedVersion: fresh.version })
    })
    await refreshRun(ctx, s.run)
  }
})

/** Declined, cancelled or expired: the step forgets the request and HR is told, in each one's language. */
async function signingEnded(ctx: Ctx, ref: string): Promise<void> {
  for (const s of await stepsSigning(ctx, ref)) {
    await again(async () => {
      const fresh = await ctx.db.collection('steps').get(s.id)
      if (!fresh) return
      const { signing: _x, ...rest } = (fresh.answers ?? {}) as Answers
      await ctx.db.collection('steps').update(fresh.id, { answers: rest }, { expectedVersion: fresh.version })
    })
    const run = await ctx.db.collection('runs').get(s.run)
    const one = (l: (typeof LOCALES)[number]) => ({ title: strings.for(l)('signingEndedTitle', { name: run?.name ?? '' }).slice(0, 200), body: strings.for(l)('signingEndedBody').slice(0, 4000) })
    await ctx.notify({ to: await hrPeople(ctx, run?.legalEntity), ...one('en'), translations: Object.fromEntries(LOCALES.filter((l) => l !== 'en').map((l) => [l, one(l)])), key: `signing-ended:${s.id}:${ref}`, path: `/steps/${s.id}`, record: { collection: 'steps', id: s.id } })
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
