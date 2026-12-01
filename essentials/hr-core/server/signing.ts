import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f, type FileRef } from '@openbase/app-sdk'
import app from '../openbase.app'
import { inEffect } from '../shared/dates'
import { categoryOf, fileDocument, hrFor, personOf } from './documents'
import type { SigningState } from '../shared/signing'
import { forbidden, hrOfPerson, hrScope, invalid, listAll, notFound, teamMembers, today, type Ctx, type Rec } from './model'
import { nameOf } from './people'

/**
 * Sending documents to sign (ADR 0015). Templates live in the signing app,
 * which holds `signature-request@1`; HR Core fills a template's value keys
 * from what the sending person may read here, sends it as that person, and
 * files the signed PDF into the personnel file when it is completed. HR Core
 * never signs anything itself.
 */

type Called<T> = { status: 'ok'; result: T } | { status: 'none' }
type TemplateValue = { key: string; required: boolean; label?: string | null }
type Template = { id: string; title: string; language?: string | null; order?: string; roles: string[]; values: TemplateValue[] }
type Signer = { role: string; person?: string; name?: string; address?: string }
type Grant = Parameters<Ctx['files']['openDocument']>[0]

/** `ctx.formats` for signature-request@1, which the SDK does not type: HR Core asks it as its manifest says. */
type Signatures = {
  call(format: 'signature-request@1', action: 'templates', input: Record<string, never>): Promise<Called<{ templates: Template[] }>>
  call(
    format: 'signature-request@1',
    action: 'request',
    input: { template: string; values: Record<string, string>; signers: Signer[]; title?: string; message?: string; expiresAt?: string; reference: string },
    options: { idempotencyKey: string },
  ): Promise<Called<{ id: string }>>
  call(format: 'signature-request@1', action: 'cancel', input: { request: string; reason?: string }): Promise<Called<{ id: string }>>
  get(ref: string): Promise<Record<string, unknown> | null>
}
const signatures = (ctx: Ctx): Signatures => ctx.formats as unknown as Signatures

const MAX_VALUE = 500

/** The keys HR Core fills, in the contracts' own field paths (ADR 0015, decision 1); personal details and pay only where the sender reads them. */
export const KNOWN_KEYS = [
  'employee.title', 'employee.firstName', 'employee.lastName', 'employee.displayName', 'employee.workEmail', 'employee.workPhone',
  'employment.personnelNumber', 'employment.startDate', 'employment.seniorityDate', 'employment.probationEndDate', 'employment.contractEndDate',
  'employment.jobTitle', 'employment.jobDescription', 'employment.collectiveAgreement', 'employment.team', 'employment.manager', 'employment.location',
  'legalEntity.name', 'legalEntity.legalForm', 'legalEntity.registerNumber', 'legalEntity.street', 'legalEntity.postalCode', 'legalEntity.city',
  'location.name', 'location.street', 'location.postalCode', 'location.city',
  'workingTime.weeklyHours', 'workingTime.daysPerWeek', 'workingTime.leaveEntitlement',
  'compensation.amount', 'compensation.paymentsPerYear',
  'personalDetails.dateOfBirth', 'personalDetails.birthPlace', 'personalDetails.nationality', 'personalDetails.privateAddress', 'personalDetails.privatePostalCode', 'personalDetails.privateCity',
] as const

const DATE_KEYS = new Set(['startDate', 'seniorityDate', 'probationEndDate', 'contractEndDate', 'dateOfBirth'])

function text(value: unknown, field: string, language: string): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return new Intl.NumberFormat(language).format(value)
  if (typeof value === 'object' && value && 'amount' in value && 'currency' in value) {
    const money = value as { amount: string; currency: string }
    return new Intl.NumberFormat(language, { style: 'currency', currency: money.currency }).format(Number(money.amount))
  }
  const s = String(value)
  if (DATE_KEYS.has(field) && /^\d{4}-\d{2}-\d{2}$/.test(s)) return new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${s}T00:00:00Z`))
  return s.slice(0, MAX_VALUE)
}

/** Reads a record with the sender's rights: what they may not read stays empty, and a masked field is left out. */
async function readable<K extends 'legalEntities' | 'locations' | 'teams' | 'employees'>(ctx: Ctx, name: K, id: string | null | undefined): Promise<Rec<K> | null> {
  if (!id) return null
  return ctx.db.collection(name).get(id).catch(() => null) as Promise<Rec<K> | null>
}

/** The values HR Core knows for an employment, formatted in the template's language, as the sending person may read them. */
export async function valuesFor(ctx: Ctx, e: Rec<'employments'>, language: string): Promise<Record<string, string>> {
  const day = today()
  const person = await readable(ctx, 'employees', e.employee)
  const entity = await readable(ctx, 'legalEntities', e.legalEntity)
  const location = await readable(ctx, 'locations', e.location)
  const team = await readable(ctx, 'teams', e.team)
  const manager = await readable(ctx, 'employees', e.manager)
  const time = inEffect(await listAll(ctx, 'workingTimes', { employment: e.id }).catch(() => []), e.startDate > day ? e.startDate : day)
  const pay = inEffect(await listAll(ctx, 'payEntries', { employment: e.id }).catch(() => []), e.startDate > day ? e.startDate : day)
  const [details] = await ctx.db.collection('personalDetails').list({ where: { employee: e.employee }, limit: 1 }).catch(() => [])
  const sources: Record<string, Record<string, unknown> | null | undefined> = {
    employee: person as Record<string, unknown> | null,
    employment: { ...(e as Record<string, unknown>), team: team?.name ?? null, manager: manager ? nameOf(manager) : null, location: location?.name ?? null },
    legalEntity: entity as Record<string, unknown> | null,
    location: location as Record<string, unknown> | null,
    workingTime: time as Record<string, unknown> | null,
    compensation: pay as Record<string, unknown> | null,
    personalDetails: details as Record<string, unknown> | undefined,
  }
  const out: Record<string, string> = {}
  for (const key of KNOWN_KEYS) {
    const [source, field] = key.split('.') as [string, string]
    const record = sources[source]
    // A masked field arrives without its value; nothing of it reaches the document.
    if (!record || (record.masked as string[] | undefined)?.includes(field)) continue
    const value = text(record[field], field, language)
    if (value !== null) out[key] = value
  }
  return out
}

async function requireHrToSend(ctx: Ctx, e: Rec<'employments'>, categoryId: string) {
  const person = await personOf(ctx, e.employee)
  const category = await categoryOf(ctx, categoryId)
  if (category.archived) throw invalid('This category takes no new documents')
  if (!(await hrFor(ctx, await hrScope(ctx), person.id, category))) throw forbidden('Only HR of this person sends documents to sign into this category')
  return { person, category }
}

export const signingTemplates = defineAction(
  app,
  {
    title: 'Templates to send to sign',
    description:
      'The templates of the signing app the calling person may use, each with its roles and value keys, and for one employment the values HR Core fills in from what the person may read (`known`). `available` is false when the workspace has no signing app. HR of the person only.',
    effect: 'read',
    input: { employment: f.ref('employments', { required: true, label: 'Employment' }) },
  },
  async (input, ctx) => {
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    if (!(await hrOfPerson(ctx, await hrScope(ctx), e.employee))) throw forbidden('Only HR of this person sends documents to sign')
    const listed = await signatures(ctx).call('signature-request@1', 'templates', {})
    if (listed.status === 'none') return { available: false, templates: [] }
    const templates = []
    for (const t of listed.result.templates) {
      const known = await valuesFor(ctx, e, t.language || 'en')
      templates.push({ ...t, values: t.values.map((v) => ({ ...v, value: known[v.key] ?? null })) })
    }
    return { available: true, templates }
  },
)

export const sendToSign = defineAction(
  app,
  {
    title: 'Send a document to sign',
    description:
      'Sends a template of the signing app to sign for one employment, as the calling person: HR Core fills its value keys from what the person may read, `values` adds or corrects them, `signers` names one signer per role (a member, or a name and address). The signed PDF is filed into the personnel file under `category` once everyone signed. HR of the person for that category. Returns the signing.',
    effect: 'write',
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      template: f.string({ required: true, maxLength: 200, label: 'Template' }),
      category: f.ref('documentCategories', { required: true, label: 'Files into' }),
      title: f.string({ required: true, maxLength: 200, label: 'Title' }),
      signers: f.json<Signer[]>({ required: true, label: 'Signers', description: 'One per role of the template: { role, person } or { role, name, address }.' }),
      values: f.json<Record<string, string>>({ label: 'Values', description: 'Value keys to add or correct, as text.' }),
      message: f.text({ maxLength: 2000, label: 'Message' }),
      expiresAt: f.datetime({ label: 'Sign by' }),
    },
  },
  async (input, ctx) => {
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    const { person, category } = await requireHrToSend(ctx, e, input.category)
    const signers = Array.isArray(input.signers) ? input.signers : []
    if (!signers.length) throw invalid('Name who signs', ['signers: one per role of the template'])
    const listed = await signatures(ctx).call('signature-request@1', 'templates', {})
    if (listed.status === 'none') throw invalid('There is no signing app in this workspace')
    const template = listed.result.templates.find((t) => t.id === input.template)
    if (!template) throw notFound('Template')
    const given = Object.fromEntries(Object.entries(input.values ?? {}).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, (v as string).slice(0, MAX_VALUE)]))
    const values = Object.fromEntries(Object.entries({ ...(await valuesFor(ctx, e, template.language || 'en')), ...given }).filter(([k, v]) => template.values.some((t) => t.key === k) && v.trim()))
    const missing = template.values.filter((v) => v.required && !values[v.key]).map((v) => v.key)
    if (missing.length) throw invalid('Fill in every value the template needs', missing.map((k) => `values.${k}: required`))
    const members = await teamMembers(ctx, await listAll(ctx, 'employments', { employee: person.id }))
    const signing = await ctx.db.collection('signings').insert({ employee: person.id, employment: e.id, title: input.title.trim(), template: template.id, category: category.id, sentBy: ctx.user.id, state: 'sent', hr: members.team })
    try {
      const sent = await signatures(ctx).call(
        'signature-request@1',
        'request',
        { template: template.id, values, signers, title: input.title.trim(), reference: signing.id, ...(input.message ? { message: input.message } : {}), ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}) },
        { idempotencyKey: `sign:${signing.id}` },
      )
      if (sent.status === 'none') throw invalid('There is no signing app in this workspace')
      return await ctx.db.collection('signings').update(signing.id, { request: sent.result.id })
    } catch (err) {
      // A request the signing app refused leaves nothing behind here.
      await ctx.db.collection('signings').delete(signing.id)
      throw err
    }
  },
)

export const cancelSigning = defineAction(
  app,
  {
    title: 'Withdraw a document sent to sign',
    description: 'Withdraws a document still out for signing, as the person who sent it: the signing app tells the signers. Returns the signing.',
    effect: 'write',
    input: { signing: f.ref('signings', { required: true, label: 'Sent to sign' }), reason: f.string({ maxLength: 500, label: 'Reason' }) },
  },
  async (input, ctx) => {
    const s = await ctx.db.collection('signings').get(input.signing)
    if (!s) throw notFound('Signing')
    if (s.sentBy !== ctx.user.id) throw forbidden('Only who sent it withdraws it; the signing app keeps it as theirs')
    if (s.state !== 'sent' || !s.request) return s
    await signatures(ctx).call('signature-request@1', 'cancel', { request: s.request, ...(input.reason ? { reason: input.reason } : {}) })
    return ctx.db.collection('signings').update(s.id, { state: 'cancelled', note: input.reason ?? null })
  },
)

export const personSignings = defineAction(
  app,
  {
    title: 'Documents of a person sent to sign',
    description: 'What was sent to sign for a person that the caller may read, newest first, with where it stands.',
    effect: 'read',
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
  },
  async (input, ctx) => {
    const all = (await listAll(ctx, 'signings', { employee: input.employee })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50)
    // How a request still out ended is read from the signing app as the caller; HR Core stores only what it files.
    const signings = []
    for (const s of all) {
      const item = s.state === 'sent' && s.request ? await signatures(ctx).get(s.request).catch(() => null) : null
      signings.push(item ? { ...s, ...endedAs(item) } : s)
    }
    return { signings }
  },
)

const ENDED = new Set(['declined', 'cancelled', 'expired'])

/** A request out for signing as its holder reports it: ended (declined, withdrawn, expired) with the reason given, or still out. */
function endedAs(item: Record<string, unknown>): { state?: SigningState; note?: string | null } {
  const reason = typeof item.reason === 'string' ? item.reason : null
  if (typeof item.state === 'string' && ENDED.has(item.state)) return { state: item.state as SigningState, note: reason }
  if (item.endedAt && !item.completedAt) return { state: 'ended', note: reason }
  return {}
}

/** The signing a request is about: HR Core sends its own id as the request's reference. */
async function signingOf(ctx: Ctx, ref: string): Promise<{ s: Rec<'signings'>; item: Record<string, unknown> } | null> {
  const item = await signatures(ctx).get(ref)
  const reference = typeof item?.reference === 'string' ? item.reference : null
  const s = reference ? await ctx.db.collection('signings').get(reference).catch(() => null) : null
  if (!s || !item || (s.request && s.request !== ref)) return null
  return { s, item }
}

/** Files the signed PDF as the person who sent it: a copy of its bytes, so the personnel file keeps it whatever the signing app does later. */
async function fileSigned(ctx: Ctx, s: Rec<'signings'>, item: Record<string, unknown>): Promise<void> {
  if (s.state === 'filed') return
  const grant = item.signed as Grant | null | undefined
  if (!grant) {
    // Signed, but the PDF did not reach HR Core (e.g. the sender lost access): the page asks to file it by hand.
    await ctx.db.collection('signings').update(s.id, { state: 'completed' })
    return
  }
  try {
    const { file, bytes } = await ctx.files.openDocument(grant)
    const stored = (await ctx.files.upload({ collection: 'personnelDocuments', field: 'file', name: file.name, contentType: file.contentType ?? 'application/pdf' }, bytes)) as FileRef
    const person = await personOf(ctx, s.employee)
    const category = await categoryOf(ctx, s.category)
    const doc = await fileDocument(ctx, person, category, { title: s.title, date: today(), file: stored, acknowledge: false, source: 'app' })
    await ctx.db.collection('signings').update(s.id, { state: 'filed', document: doc.id, note: null })
  } catch {
    await ctx.db.collection('signings').update(s.id, { state: 'failed' })
  }
}

export const signingCompleted = defineTrigger(
  app,
  { on: { contract: 'signature-request@1', event: 'completed' }, as: 'creator', description: 'Files a signed document into the personnel file, as the person who sent it' },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const found = await signingOf(ctx, event.ref)
    if (found) await fileSigned(ctx, found.s, found.item)
  },
)
