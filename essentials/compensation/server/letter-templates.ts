import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f, type Money } from '@openbase/app-sdk'
import app, { LETTER_CATEGORIES } from '../openbase.app'
import { letterValues, missingValues, unknownKeys } from '../shared/letter-values'
import { strings } from '../shared/strings'
import { formats, placesOf, quietly, text } from './hr'
import { conflict, invalid, listAll, notFound, requireHr, type Ctx, type Rec } from './model'
import { languageOf, todayOf } from './letters'

/**
 * Reward letters from a template (Till, 2026-12-10): the workspace's template app is whoever holds signature-request@1,
 * found through the contract, never by name. Its `preview` fills a template with values and answers the PDF without
 * sending anything; `request` sends it to sign for receipt. Without a chosen template or without that app the base
 * letter stays.
 */
export type Template = { id: string; title: string; language?: string | null; order?: string; roles: string[]; values: { key: string; required: boolean; label?: string | null }[] }
type Grant = Parameters<Ctx['files']['openDocument']>[0]
type HolderPreview = { preview: string; status: 'ready' | 'converting' | 'failed'; file?: Grant | null }
type Called<T> = { status: 'ok'; result: T } | { status: string; result?: undefined }
type Signing = {
  call(format: 'signature-request@1', action: 'templates', input: Record<string, never>): Promise<Called<{ templates: Template[] }>>
  call(format: 'signature-request@1', action: 'preview', input: { template: string; values: Record<string, string> } | { preview: string }): Promise<Called<HolderPreview>>
  call(format: 'signature-request@1', action: 'request', input: Record<string, unknown>, options: { idempotencyKey: string }): Promise<Called<{ id: string }>>
}
const signing = (ctx: Ctx) => ctx.formats as unknown as Signing

/** The templates the caller may use in the template app; `available` false when no app holds the contract. */
export async function templatesOf(ctx: Ctx): Promise<{ available: boolean; templates: Template[] }> {
  const res = await quietly(() => signing(ctx).call('signature-request@1', 'templates', {}), null)
  if (!res || res.status !== 'ok' || !res.result) return { available: false, templates: [] }
  return { available: true, templates: res.result.templates }
}

/** The template setting for a person's legal entity and language: their language's own, else the one for every language. */
export function settingFor(settings: readonly Rec<'letterTemplates'>[], legalEntity: string | null | undefined, language: string): Rec<'letterTemplates'> | null {
  const of = settings.filter((s) => s.legalEntity === legalEntity)
  return of.find((s) => s.language === language) ?? of.find((s) => s.language === 'any') ?? null
}

const per = (language: string) => (interval: string) => strings.for(language)(`per_${interval}` as 'per_month')

/** The values of one row's letter in the person's language. */
export function valuesOf(r: Rec<'participants'>, cycle: string, employer: string, language: string, made: string): Record<string, string> {
  const money = (m: unknown) => (m && typeof m === 'object' && 'amount' in m ? (m as Money) : null)
  return letterValues(
    { person: r.name ?? '', employer, cycle, made, effectiveDate: r.effectiveDate ?? null, base: money(r.base), newBase: money(r.newBase), interval: r.interval ?? null, newJobName: r.newJobName ?? null, newTargetBonus: money(r.newTargetBonus), oneTime: money(r.oneTime), rating: r.rating ?? null, paymentsPerYear: r.paymentsPerYear ?? null, weeklyHours: r.weeklyHours ?? null, targetBonus: money(r.targetBonus), targetRecurrence: r.targetRecurrence ?? null },
    language,
    per(language),
  )
}

/** Asks the template app for the filled PDF; copies it into `into` when ready. Answers the state and, while converting, the preview to ask again. */
export async function fillTemplate(ctx: Ctx, ask: { template: string; values: Record<string, string> } | { preview: string }, into: { collection: 'participants' | 'cycles'; field: 'letter' | 'letterPreview'; name: string }) {
  const res = await quietly(() => signing(ctx).call('signature-request@1', 'preview', ask), null)
  if (!res || res.status !== 'ok' || !res.result) return { state: 'failed' as const, file: null, pending: null }
  if (res.result.status === 'converting') return { state: 'converting' as const, file: null, pending: res.result.preview }
  if (res.result.status !== 'ready' || !res.result.file) return { state: 'failed' as const, file: null, pending: null }
  const { file, bytes } = await ctx.files.openDocument(res.result.file)
  const saved = await ctx.files.upload({ collection: into.collection, field: into.field, name: `${into.name}.pdf`.slice(0, 150), contentType: file.contentType ?? 'application/pdf' }, bytes)
  return { state: 'ready' as const, file: saved, pending: null }
}

export const letterTemplateOptions = defineAction(
  app,
  {
    description:
      'For the letter settings: whether the workspace has a template app (the holder of signature-request@1), the templates the caller may use there with their value keys and signer roles, which keys Compensation fills, and the template chosen per legal entity and language. HR (compensation).',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [{ available, templates }, settings, places] = await Promise.all([templatesOf(ctx), listAll(ctx, 'letterTemplates'), placesOf(ctx)])
    return {
      available,
      templates: templates.map((t) => ({ id: t.id, name: t.title, language: t.language ?? null, roles: t.roles, keys: t.values.map((v) => v.key), unknown: unknownKeys(t) })),
      settings: settings.map((s) => ({ id: s.id, legalEntity: s.legalEntity, language: s.language, template: s.template ?? null, templateName: s.templateName ?? null, category: s.category, signForReceipt: Boolean(s.signForReceipt), gone: Boolean(s.template) && available && !templates.some((t) => t.id === s.template) })),
      entities: places.entities.map((e) => ({ ref: e.ref, name: e.name })),
      languages: [...strings.languages],
    }
  },
)

export const saveLetterTemplate = defineAction(
  app,
  {
    title: 'Choose a letter template',
    description:
      'Sets the reward letter of a legal entity for one language or every language ("any"): a template of the template app (empty: Compensation’s base letter), the personnel-file category letters go into, and whether the person signs for receipt. HR (compensation).',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
      language: f.string({ required: true, maxLength: 10, label: 'Language', description: 'A language code, or "any".' }),
      template: f.string({ maxLength: 300, label: 'Template', description: 'A template id of the template app; empty: the base letter.' }),
      category: f.enum(LETTER_CATEGORIES, { required: true, label: 'Category' }),
      signForReceipt: f.boolean({ label: 'Signed for receipt' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (input.language !== 'any' && !strings.languages.includes(input.language)) throw invalid('Not a language of the app', ['language'])
    const places = await placesOf(ctx)
    if (!places.entities.some((e) => e.ref === input.legalEntity)) throw invalid('That is no legal entity of HR Core', ['legalEntity'])
    let templateName: string | null = null
    if (input.template) {
      const { templates } = await templatesOf(ctx)
      const t = templates.find((x) => x.id === input.template)
      if (!t) throw invalid('That template is not available to you in the template app', ['template'])
      if (input.signForReceipt && !t.roles.length) throw invalid('This template has no one to sign', ['signForReceipt'])
      templateName = t.title
    }
    const [have] = await ctx.db.collection('letterTemplates').list({ where: { legalEntity: input.legalEntity, language: input.language }, limit: 1 })
    const values = { legalEntity: input.legalEntity, language: input.language, template: input.template || null, templateName, category: input.category, signForReceipt: Boolean(input.template && input.signForReceipt) }
    return have ? ctx.db.collection('letterTemplates').update(have.id, values) : ctx.db.collection('letterTemplates').insert(values)
  },
)

export const previewLetter = defineAction(
  app,
  {
    title: 'Preview a letter',
    description:
      'Fills the chosen template with one person’s values (the first approved change, or the one named) and keeps the PDF on the cycle to look at before making all letters; lists the values the template needs that this letter leaves empty and the keys Compensation does not fill. Nothing is sent. HR (compensation).',
    effect: 'write',
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }), participant: f.ref('participants', { label: 'Person' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await ctx.db.collection('cycles').get(input.cycle)
    if (!c) throw notFound('Cycle')
    const rows = (await listAll(ctx, 'participants', { cycle: c.id })).filter((r) => r.state === 'approved' && (r.newBase || r.newJob || r.newTargetBonus || r.oneTime))
    const r = input.participant ? rows.find((x) => x.id === input.participant) : rows[0]
    if (!r) throw conflict('No approved change to preview')
    const language = await languageOf(ctx, r)
    const setting = settingFor(await listAll(ctx, 'letterTemplates'), r.legalEntity, language)
    if (!setting?.template) return { state: 'base' as const, name: r.name ?? '', missing: [], unknown: [], link: null }
    const { available, templates } = await templatesOf(ctx)
    const t = templates.find((x) => x.id === setting.template)
    if (!t) return { state: available ? ('templateGone' as const) : ('noTemplateApp' as const), name: r.name ?? '', missing: [], unknown: [], link: null }
    const entity = r.legalEntity ? await quietly(() => formats(ctx).get(r.legalEntity!), null) : null
    const values = valuesOf(r, c.name, text(entity?.name) ?? '', language, await todayOf(ctx))
    const filled = await fillTemplate(ctx, { template: t.id, values }, { collection: 'cycles', field: 'letterPreview', name: `${c.name} – ${r.name ?? ''}` })
    if (filled.file) await ctx.db.collection('cycles').update(c.id, { letterPreview: filled.file as never })
    const link = filled.file ? (await ctx.files.link(filled.file.id)).url : null
    return { state: filled.state, name: r.name ?? '', missing: missingValues(t, values), unknown: unknownKeys(t), link }
  },
)

export const sendForReceipt = defineAction(
  app,
  {
    title: 'Send letters to sign for receipt',
    description:
      'Sends each letter made from a template whose setting asks for it to the person to sign for receipt, through the template app (signature-request@1, the template’s first signer role is the person), once. The signed letter is filed instead of the unsigned one. HR (compensation).',
    effect: 'write',
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await ctx.db.collection('cycles').get(input.cycle)
    if (!c) throw notFound('Cycle')
    const [settings, { templates }] = await Promise.all([listAll(ctx, 'letterTemplates'), templatesOf(ctx)])
    const today = await todayOf(ctx)
    let sent = 0
    let skipped = 0
    for (const r of await listAll(ctx, 'participants', { cycle: c.id })) {
      if (r.letterFrom !== 'template' || r.letterRequest || r.letterFiled || !r.employee) continue
      const language = await languageOf(ctx, r)
      const setting = settingFor(settings, r.legalEntity, language)
      const t = setting?.signForReceipt ? templates.find((x) => x.id === setting.template) : undefined
      const person = r.employee ? text((await quietly(() => formats(ctx).get(r.employee!), null))?.account) : null
      if (!t || !t.roles.length || !person) {
        skipped++
        continue
      }
      const entity = r.legalEntity ? await quietly(() => formats(ctx).get(r.legalEntity!), null) : null
      const res = await quietly(
        () =>
          signing(ctx).call(
            'signature-request@1',
            'request',
            { template: t.id, title: `${c.name} – ${r.name ?? ''}`.slice(0, 200), values: valuesOf(r, c.name, text(entity?.name) ?? '', language, today), signers: [{ role: t.roles[0], person }], reference: r.id },
            { idempotencyKey: `receipt:${r.id}` },
          ),
        null,
      )
      if (res?.status === 'ok' && res.result) {
        await ctx.db.collection('participants').update(r.id, { letterRequest: res.result.id, signState: 'sent' })
        sent++
      } else skipped++
    }
    return { sent, skipped }
  },
)

async function rowOfRequest(ctx: Ctx, ref: string): Promise<Rec<'participants'> | null> {
  const [r] = await ctx.db.collection('participants').list({ where: { letterRequest: ref }, limit: 1 })
  return r ?? null
}

export const receiptSigned = defineTrigger(app, { on: { contract: 'signature-request@1', event: 'completed' }, as: 'app', description: 'Marks a reward letter signed for receipt; HR files the signed one' }, async (event, ctx) => {
  if (event.kind !== 'contract') return
  const r = await rowOfRequest(ctx, event.ref)
  if (r) await ctx.db.collection('participants').update(r.id, { signState: 'signed' })
})

export const receiptDeclined = defineTrigger(app, { on: { contract: 'signature-request@1', event: 'declined' }, as: 'app', description: 'Marks a reward letter whose receipt the person declined to sign' }, async (event, ctx) => {
  if (event.kind !== 'contract') return
  const r = await rowOfRequest(ctx, event.ref)
  if (r) await ctx.db.collection('participants').update(r.id, { signState: 'declined' })
})

export const receiptCancelled = defineTrigger(app, { on: { contract: 'signature-request@1', event: 'cancelled' }, as: 'app', description: 'Marks a reward letter whose receipt request was cancelled' }, async (event, ctx) => {
  if (event.kind !== 'contract') return
  const r = await rowOfRequest(ctx, event.ref)
  if (r) await ctx.db.collection('participants').update(r.id, { signState: 'cancelled' })
})

/** The signed letter of a row, copied into Compensation as the HR person filing it (apps never read files as themselves). */
export async function signedCopy(ctx: Ctx, r: Rec<'participants'>): Promise<boolean> {
  if (r.signState !== 'signed' || !r.letterRequest || r.signedLetter) return Boolean(r.signedLetter)
  const request = await quietly(() => formats(ctx).get(r.letterRequest!), null)
  const signed = request?.signed as Grant | null | undefined
  if (!signed) return false
  const { file, bytes } = await ctx.files.openDocument(signed)
  const saved = await ctx.files.upload({ collection: 'participants', field: 'signedLetter', name: file.name ?? 'signed.pdf', contentType: file.contentType ?? 'application/pdf' }, bytes)
  await ctx.db.collection('participants').update(r.id, { signedLetter: saved as never })
  return true
}
