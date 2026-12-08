import { defineAction } from '@openbase/app-sdk/server'
import { f, type FileRef } from '@openbase/app-sdk'
import app from '../openbase.app'
import { missingAnswers, type Answers, type Item } from '../engine'
import { DETAIL_FIELDS } from '../shared/onboarding'
import { formats, quietly } from './hr'
import { invalid, listAll, notFound, requireHr, type Ctx } from './model'
import { again, type RunRec, type StepRec } from './runs'

/** HR's file for a library step's document item. */
export const attachLibraryFile = defineAction(
  app,
  {
    title: 'Add a document to a library step',
    description:
      'Puts a file (PDF, PNG or JPEG, up to 20 MB) into a document item of a library step, e.g. the company handbook, replacing the one it had. Each new run copies it into its step, so the people the step names open it there; runs started before keep their copy. HR (onboarding) only.',
    effect: 'write',
    input: { step: f.string({ required: true, maxLength: 80 }), item: f.string({ required: true, maxLength: 80 }), file: f.file({ required: true, accept: ['application/pdf', 'image/png', 'image/jpeg'] }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const step = await ctx.db.collection('library').get(input.step)
    if (!step) throw notFound('Step')
    if (!((step.items ?? []) as Item[]).some((i) => i.key === input.item && i.type === 'document')) throw invalid('item: a document item of this step')
    for (const had of await listAll(ctx, 'libraryFiles', { step: step.id, item: input.item })) await ctx.db.collection('libraryFiles').delete(had.id)
    return { id: (await ctx.db.collection('libraryFiles').insert({ step: step.id, item: input.item, file: input.file as never })).id }
  },
)

/**
 * A run's step gets its own copy of the library's documents (a file belongs to one record): the people the step names
 * read it through the step, as they read uploads; it goes with the step (O20).
 */
export async function copyDocuments(ctx: Ctx, made: StepRec): Promise<void> {
  const items = ((made.items ?? []) as Item[]).filter((i) => i.type === 'document')
  if (!items.length || !made.step) return
  for (const item of items) {
    const [lib] = await listAll(ctx, 'libraryFiles', { step: made.step, item: item.key })
    const ref = lib?.file as FileRef | null | undefined
    if (!ref) continue
    const read = await quietly(() => ctx.files.read(ref.id), null)
    if (!read) continue
    const copy = await ctx.files.upload({ collection: 'uploads', field: 'file', name: read.file.name, contentType: read.file.contentType }, read.bytes)
    await ctx.db.collection('uploads').insert({ step: made.id, item: item.key, file: copy as never, by: null })
  }
}

/** The personal details a detail item waits for: `personal-details:street,city` names them; without names the person or HR confirms it. */
export function detailFields(item: Item): string[] {
  const [target, list] = (item.target ?? '').split(':')
  if (target !== 'personal-details' || !list) return []
  return list.split(',').filter((x) => (DETAIL_FIELDS as readonly string[]).includes(x))
}

/**
 * A detail item is answered once HR Core holds every personal detail it names (O4): Onboarding asks HR Core which are
 * still empty, never their values. A step whose required items are then all answered is done.
 */
export async function followDetails(ctx: Ctx, run: Pick<RunRec, 'id' | 'employment' | 'state'>, steps?: StepRec[]): Promise<void> {
  if (run.state !== 'open') return
  for (const step of steps ?? (await listAll(ctx, 'steps', { run: run.id, state: 'open' }))) {
    if (step.state !== 'open') continue
    const items = (step.items ?? []) as Item[]
    const waiting = items.filter((i) => i.type === 'detail' && detailFields(i).length && (step.answers as Answers | null)?.[i.key] !== true)
    if (!waiting.length) continue
    const filled: string[] = []
    for (const item of waiting) {
      const res = await quietly(() => formats(ctx).call('employment@1', 'missingPersonalDetails', { employment: run.employment, fields: detailFields(item) }), { status: 'none' as const })
      if (res.status === 'ok' && Array.isArray(res.result.missing) && res.result.missing.length === 0) filled.push(item.key)
    }
    if (!filled.length) continue
    await again(async () => {
      const fresh = await ctx.db.collection('steps').get(step.id)
      if (!fresh || fresh.state !== 'open') return
      const answers = { ...((fresh.answers ?? {}) as Answers), ...Object.fromEntries(filled.map((k) => [k, true])) }
      const done = missingAnswers(items, answers).length === 0 ? { state: 'done' as const, doneAt: new Date().toISOString(), doneBy: null } : {}
      await ctx.db.collection('steps').update(fresh.id, { answers, ...done }, { expectedVersion: fresh.version })
    })
  }
}

/** The mailboxes HR may name as a mail step's sender: shared ones, which a step sent by the app can use too. */
export const mailSenders = defineAction(
  app,
  {
    title: 'Mailboxes for mail steps',
    description: 'The shared mailboxes a mail step may be sent from, with their name and address; the signature is the mailbox’s own. HR (onboarding) only.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const all = await quietly(() => ctx.mail.senders(), [])
    return { items: all.filter((s) => s.kind === 'shared').map((s) => ({ id: s.id, name: s.name, address: s.address })) }
  },
)
