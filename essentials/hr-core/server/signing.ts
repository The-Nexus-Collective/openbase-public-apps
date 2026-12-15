import { defineAction, defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import { customFieldLabel, customFieldOptions, f, type CustomField, type FileRef } from '@openbase/app-sdk'
import app from '../openbase.app'
import { inEffect } from '../shared/dates'
import { proposalLanguage, VALUES } from '../shared/proposal-text'
import { categoryOf, fileDocument, hrFor, personOf } from './documents'
import type { SignRefusal, SigningState } from '../shared/signing'
import { forbidden, hrOfPerson, hrScope, invalid, isAnyHr, listAll, notFound, teamMembers, type Ctx, type HrScope, type Rec } from './model'
import { nameOf } from './people'
import { personDay, zonesOf } from './zones'
import { localDay } from '../shared/zones'

/** A refusal of a send to sign with its own code, which the send dialogs translate (OPEN-311). */
const refused = (code: SignRefusal, message: string, issues?: string[]) => new OpenBaseError(400, code, message, issues)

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
  call(format: 'signature-request@1', action: 'preview', input: { template: string; values: Record<string, string> } | { preview: string }): Promise<Called<HolderPreview>>
  get(ref: string): Promise<Record<string, unknown> | null>
}
type HolderPreview = { preview: string; status: 'ready' | 'converting' | 'failed'; file?: Grant | null }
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

/** Picks the form of a gender variant in a Word template (`{{gender: … | … | …}}`); the signing app reads `female`, `male`, anything else as everyone else. */
export const GENDER_KEY = 'employee.gender'

/** The collections whose fields the workspace adds (ADR 0043), and the source each fills, as `employee.forkliftLicence`. */
const CUSTOM_SOURCES = { employees: 'employee', employments: 'employment', personalDetails: 'personalDetails' } as const
type CustomSource = keyof typeof CUSTOM_SOURCES
const CUSTOM_NAMES = Object.keys(CUSTOM_SOURCES) as CustomSource[]

/** The fields the workspace added that can stand in a document: every type but files, archived ones left out. */
export type SigningFields = Record<CustomSource, CustomField[]>

export async function signingFields(ctx: Ctx): Promise<SigningFields> {
  const lists = await Promise.all(CUSTOM_NAMES.map((c) => ctx.customFields.list(c).catch(() => [] as CustomField[])))
  const usable = (list: CustomField[] | undefined) => (list ?? []).filter((c) => !c.archived && c.type !== 'file')
  return { employees: usable(lists[0]), employments: usable(lists[1]), personalDetails: usable(lists[2]) }
}

const longDate = (iso: string, language: string) => new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))

function text(value: unknown, field: string, language: string): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return new Intl.NumberFormat(language).format(value)
  if (typeof value === 'object' && value && 'amount' in value && 'currency' in value) {
    const money = value as { amount: string; currency: string }
    return new Intl.NumberFormat(language, { style: 'currency', currency: money.currency }).format(Number(money.amount))
  }
  const s = String(value)
  if (DATE_KEYS.has(field) && /^\d{4}-\d{2}-\d{2}$/.test(s)) return longDate(s, language)
  return s.slice(0, MAX_VALUE)
}

/** A value of a field the workspace added, as text in the template's language: choices by their label, people by name, yes or no in words. */
async function customText(ctx: Ctx, c: CustomField, value: unknown, language: string, timeZone: string): Promise<string | null> {
  if (value === null || value === undefined || value === '') return null
  switch (c.type) {
    case 'boolean':
      return typeof value === 'boolean' ? VALUES[value ? 'yes' : 'no']![proposalLanguage(language)] : null
    case 'date':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? longDate(value, language) : null
    case 'datetime':
      return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short', timeZone }).format(new Date(value)) : null
    case 'enum': {
      const options = customFieldOptions(c)
      const label = (v: unknown) => {
        const o = options.find((x) => x.value === v)
        return o ? customFieldLabel(o, language) : String(v)
      }
      return (Array.isArray(value) ? value.map(label).join(', ') : label(value)).slice(0, MAX_VALUE) || null
    }
    case 'person':
    case 'people': {
      const ids = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string')
      const names = await Promise.all(ids.map((id) => ctx.people.get(id).then((p) => p?.name ?? null).catch(() => null)))
      return names.filter(Boolean).join(', ').slice(0, MAX_VALUE) || null
    }
    default:
      return text(value, c.key, language)
  }
}

const isMasked = (record: Record<string, unknown>, field: string) => ((record.masked as string[] | undefined) ?? []).includes(field)

/** Reads a record with the sender's rights: what they may not read stays empty, and a masked field is left out. */
async function readable<K extends 'legalEntities' | 'locations' | 'teams' | 'employees'>(ctx: Ctx, name: K, id: string | null | undefined): Promise<Rec<K> | null> {
  if (!id) return null
  return ctx.db.collection(name).get(id).catch(() => null) as Promise<Rec<K> | null>
}

/**
 * The values HR Core knows for an employment, formatted in the template's
 * language, as the sending person may read them: the known keys, the
 * person's gender as the code that picks gender variants, and the fields the
 * workspace added to people, employments and personal details
 * (`employee.forkliftLicence`).
 */
export async function valuesFor(ctx: Ctx, e: Rec<'employments'>, language: string, fields?: SigningFields): Promise<Record<string, string>> {
  const zone = (await zonesOf(ctx)).ofEmployment(e)
  const day = localDay(zone)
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
    if (!record || isMasked(record, field)) continue
    const value = text(record[field], field, language)
    if (value !== null) out[key] = value
  }
  // A sender who may not read the gender sends none: the template then reads its form for everyone else, which tells nothing about the person.
  const privateDetails = sources.personalDetails
  if (privateDetails && !isMasked(privateDetails, 'gender') && typeof privateDetails.gender === 'string') out[GENDER_KEY] = privateDetails.gender
  const added = fields ?? (await signingFields(ctx))
  for (const name of CUSTOM_NAMES) {
    const source = CUSTOM_SOURCES[name]
    const record = sources[source]
    if (!record) continue
    for (const c of added[name]) {
      const key = `${source}.${c.key}`
      // A masked value arrives without itself and is named in `masked`; it never reaches the document.
      if (key in out || (KNOWN_KEYS as readonly string[]).includes(key) || isMasked(record, `$${c.key}`)) continue
      const value = await customText(ctx, c, record[`$${c.key}`], language, zone)
      if (value !== null) out[key] = value
    }
  }
  return out
}

/** Every key HR Core fills, with the label of each field the workspace added, for whoever writes a template. */
export function signingKeys(fields: SigningFields, language: string): { key: string; label: string | null }[] {
  const keys: { key: string; label: string | null }[] = [...KNOWN_KEYS, GENDER_KEY].map((key) => ({ key, label: null }))
  for (const name of CUSTOM_NAMES) {
    for (const c of fields[name]) {
      const key = `${CUSTOM_SOURCES[name]}.${c.key}`
      if (!keys.some((k) => k.key === key)) keys.push({ key, label: customFieldLabel(c, language) })
    }
  }
  return keys
}

async function requireHrToSend(ctx: Ctx, e: Rec<'employments'>, categoryId: string, scope?: HrScope) {
  const person = await personOf(ctx, e.employee)
  const category = await categoryOf(ctx, categoryId)
  if (category.archived) throw refused('categoryArchived', 'This category takes no new documents')
  if (!(await hrFor(ctx, scope ?? (await hrScope(ctx)), person.id, category))) throw forbidden('Only HR of this person sends documents to sign into this category')
  return { person, category }
}

async function listTemplates(ctx: Ctx): Promise<Template[] | null> {
  const listed = await signatures(ctx).call('signature-request@1', 'templates', {})
  return listed.status === 'none' ? null : listed.result.templates
}

async function templateOf(ctx: Ctx, id: string): Promise<Template> {
  const templates = await listTemplates(ctx)
  if (!templates) throw refused('noSigningApp', 'There is no signing app in this workspace')
  const template = templates.find((t) => t.id === id)
  if (!template) throw notFound('Template')
  return template
}

/** A template to send: one with no role to sign could never be signed. */
async function signableTemplate(ctx: Ctx, id: string): Promise<Template> {
  const template = await templateOf(ctx, id)
  if (!template.roles.length) throw refused('templateNoSigner', 'The template names no one who signs; add a signer role to it in the signing app', ['template: no signer role'])
  return template
}

/** Texts by key as given, cut to what a value may hold. */
function texts(given: unknown): Record<string, string> {
  if (!given || typeof given !== 'object' || Array.isArray(given)) return {}
  return Object.fromEntries(Object.entries(given).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, (v as string).slice(0, MAX_VALUE)]))
}

/** The values a request carries: only the template's keys, none empty; and the required ones still missing. */
function fillTemplate(template: Template, values: Record<string, string>): { values: Record<string, string>; missing: string[] } {
  const kept = Object.fromEntries(Object.entries(values).filter(([k, v]) => template.values.some((t) => t.key === k) && v.trim()))
  return { values: kept, missing: template.values.filter((v) => v.required && !kept[v.key]).map((v) => v.key) }
}

type Send = { title: string; signers: Signer[]; values: Record<string, string>; message?: string | null; expiresAt?: string | null }

/** Sends one request for one employment and keeps it as a signing; a request the signing app refused leaves nothing behind. */
async function sendOne(ctx: Ctx, e: Rec<'employments'>, person: Rec<'employees'>, category: Rec<'documentCategories'>, template: Template, send: Send): Promise<Rec<'signings'>> {
  const { values, missing } = fillTemplate(template, send.values)
  if (missing.length) throw refused('valuesMissing', 'Fill in every value the template needs', missing.map((k) => `values.${k}: required`))
  const members = await teamMembers(ctx, await listAll(ctx, 'employments', { employee: person.id }))
  const title = send.title.trim()
  const signing = await ctx.db.collection('signings').insert({ employee: person.id, employment: e.id, title, template: template.id, category: category.id, sentBy: ctx.user.id, state: 'sent', hr: members.team })
  try {
    const sent = await signatures(ctx).call(
      'signature-request@1',
      'request',
      { template: template.id, values, signers: send.signers, title, reference: signing.id, ...(send.message ? { message: send.message } : {}), ...(send.expiresAt ? { expiresAt: send.expiresAt } : {}) },
      { idempotencyKey: `sign:${signing.id}` },
    )
    if (sent.status === 'none') throw refused('noSigningApp', 'There is no signing app in this workspace')
    const done = await ctx.db.collection('signings').update(signing.id, { request: sent.result.id })
    // What went out needs no preview any more.
    await dropPreviews(ctx, e.id, template.id)
    return done
  } catch (err) {
    await ctx.db.collection('signings').delete(signing.id)
    throw err
  }
}

const PREVIEW_HOURS = 1

/** The sender's previews of one employment and template; with no template, all of the person's (when the person goes). */
async function dropPreviews(ctx: Ctx, employment: string, template: string): Promise<void> {
  for (const p of await listAll(ctx, 'signingPreviews', { employment, template, sentBy: ctx.user.id }).catch(() => [])) await ctx.db.collection('signingPreviews').delete(p.id).catch(() => undefined)
}

/** Every preview made for a person, whoever made it; the app runs it when the person is deleted. */
export async function dropPersonPreviews(ctx: Ctx, employee: string): Promise<void> {
  for (const p of await listAll(ctx, 'signingPreviews', { employee }).catch(() => [])) await ctx.db.collection('signingPreviews').delete(p.id).catch(() => undefined)
}

/** Takes in what the signing app answered: once the PDF is there, a copy of it in HR Core's own record, which the shell opens. */
async function keepPreview(ctx: Ctx, preview: Rec<'signingPreviews'>, answer: HolderPreview): Promise<Rec<'signingPreviews'>> {
  if (answer.status === 'converting') return preview.holder === answer.preview ? preview : ctx.db.collection('signingPreviews').update(preview.id, { holder: answer.preview, state: 'converting' })
  if (answer.status === 'failed' || !answer.file) return ctx.db.collection('signingPreviews').update(preview.id, { holder: answer.preview, state: 'failed' })
  try {
    const { file, bytes } = await ctx.files.openDocument(answer.file)
    const stored = (await ctx.files.upload({ collection: 'signingPreviews', field: 'file', name: file.name, contentType: 'application/pdf' }, bytes)) as FileRef
    return await ctx.db.collection('signingPreviews').update(preview.id, { holder: answer.preview, state: 'ready', file: stored })
  } catch {
    return ctx.db.collection('signingPreviews').update(preview.id, { holder: answer.preview, state: 'failed' })
  }
}

export const previewSigning = defineAction(
  app,
  {
    title: 'Preview a document to sign',
    description:
      'The document a template of the signing app becomes for one employment, as the calling person would send it: filled with HR Core’s values as the caller may read them, `defaults` where HR Core has none and `values` over both. The signing app makes it; HR Core keeps a copy only the caller reads, opened like any PDF. `state` is converting while a Word template is turned into its PDF: ask `refreshSigningPreview` again. Replaces the caller’s last preview of the same person and template; deleted when that is sent, with the person, and once older than an hour (by the caller’s next preview, at the latest the next night). Nothing is sent. HR of the person (for `category`, when given).',
    effect: 'write',
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      template: f.string({ required: true, maxLength: 200, label: 'Template' }),
      category: f.ref('documentCategories', { label: 'Files into' }),
      values: f.json<Record<string, string>>({ label: 'Values', description: 'Value keys to add or correct, as text.' }),
      defaults: f.json<Record<string, string>>({ label: 'Values for everyone', description: 'Value keys HR Core leaves empty, as text.' }),
    },
  },
  async (input, ctx) => {
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    const scope = await hrScope(ctx)
    if (input.category) await requireHrToSend(ctx, e, input.category, scope)
    else if (!(await hrOfPerson(ctx, scope, e.employee))) throw forbidden('Only HR of this person sends documents to sign')
    const template = await templateOf(ctx, input.template)
    const { values } = fillTemplate(template, { ...texts(input.defaults), ...(await valuesFor(ctx, e, template.language || 'en')), ...texts(input.values) })
    await dropPreviews(ctx, e.id, template.id)
    await sweepPreviews(ctx, { sentBy: ctx.user.id })
    const preview = await ctx.db.collection('signingPreviews').insert({ employee: e.employee, employment: e.id, template: template.id, sentBy: ctx.user.id, state: 'converting' })
    const answer = await signatures(ctx).call('signature-request@1', 'preview', { template: template.id, values })
    if (answer.status === 'none') {
      await ctx.db.collection('signingPreviews').delete(preview.id)
      throw invalid('The signing app of this workspace shows no previews')
    }
    return keepPreview(ctx, preview, answer.result)
  },
)

export const refreshSigningPreview = defineAction(
  app,
  {
    title: 'Ask again for a preview',
    description: 'A preview still converting, asked again at the signing app; once its PDF is made, HR Core keeps the copy. Only who asked for it. Returns the preview.',
    effect: 'write',
    input: { preview: f.ref('signingPreviews', { required: true, label: 'Preview' }) },
  },
  async (input, ctx) => {
    const preview = await ctx.db.collection('signingPreviews').get(input.preview)
    if (!preview || preview.sentBy !== ctx.user.id) throw notFound('Preview')
    if (preview.state !== 'converting' || !preview.holder) return preview
    const answer = await signatures(ctx).call('signature-request@1', 'preview', { preview: preview.holder })
    if (answer.status === 'none') return ctx.db.collection('signingPreviews').update(preview.id, { state: 'failed' })
    return keepPreview(ctx, preview, answer.result)
  },
)

/** Deletes previews older than an hour: the sender's own when they make the next one, everyone's in the daily run. */
export async function sweepPreviews(ctx: Ctx, where: { sentBy?: string } = {}): Promise<void> {
  const before = new Date(Date.now() - PREVIEW_HOURS * 3_600_000).toISOString()
  for (const p of await listAll(ctx, 'signingPreviews', { ...where, createdAt: { lt: before } }).catch(() => [])) await ctx.db.collection('signingPreviews').delete(p.id).catch(() => undefined)
}
export const signingTemplates = defineAction(
  app,
  {
    title: 'Templates to send to sign',
    description:
      'The templates of the signing app the calling person may use, each with its roles and value keys, and for one employment the values HR Core fills in from what the person may read (`value`). Without `employment`, the templates only. `keys` lists every key HR Core fills, the fields the workspace added with their labels, for whoever writes a template. `available` is false when the workspace has no signing app. HR (of the person, with `employment`) only.',
    effect: 'read',
    input: { employment: f.ref('employments', { label: 'Employment' }) },
  },
  async (input, ctx) => {
    const scope = await hrScope(ctx)
    const e = input.employment ? await ctx.db.collection('employments').get(input.employment) : null
    if (input.employment && !e) throw notFound('Employment')
    if (e ? !(await hrOfPerson(ctx, scope, e.employee)) : !isAnyHr(scope)) throw forbidden('Only HR of this person sends documents to sign')
    const listed = await listTemplates(ctx)
    if (!listed) return { available: false, templates: [], keys: [] }
    const fields = await signingFields(ctx)
    const templates = []
    for (const t of listed) {
      const known = e ? await valuesFor(ctx, e, t.language || 'en', fields) : {}
      templates.push({ ...t, values: t.values.map((v) => ({ ...v, value: known[v.key] ?? null })) })
    }
    const me = await ctx.people.get(ctx.user.id).catch(() => null)
    return { available: true, templates, keys: signingKeys(fields, me?.locale ?? 'en') }
  },
)

export const sendToSign = defineAction(
  app,
  {
    title: 'Send a document to sign',
    description:
      'Sends a template of the signing app to sign for one employment, as the calling person: HR Core fills its value keys from what the person may read, `values` adds or corrects them, `signers` names one signer per role (a member, or a name and address). The signed PDF is filed into the personnel file under `category` once everyone signed. HR of the person for that category. A refusal names its reason as its code: templateNoSigner, noSigner, valuesMissing, categoryArchived, noSigningApp, forbidden. Returns the signing.',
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
    const template = await signableTemplate(ctx, input.template)
    const signers = Array.isArray(input.signers) ? input.signers : []
    if (!signers.length) throw refused('noSigner', 'Name who signs', ['signers: one per role of the template'])
    const values = { ...(await valuesFor(ctx, e, template.language || 'en')), ...texts(input.values) }
    return sendOne(ctx, e, person, category, template, { title: input.title, signers, values, message: input.message, expiresAt: input.expiresAt })
  },
)

/** A signer for every person of a bulk send: the person themself, a member, or someone outside. */
type BulkSigner = { role: string; self?: boolean; person?: string; name?: string; address?: string }

const MAX_BULK = 50

/** The person as their own signer: their account, else their work address. */
function selfSigner(role: string, person: Rec<'employees'>): Signer | null {
  if (person.account) return { role, person: person.account }
  if (person.workEmail) return { role, name: nameOf(person), address: person.workEmail }
  return null
}

function bulkSigners(given: unknown): BulkSigner[] {
  const list = Array.isArray(given) ? given : []
  const out = list.filter((s): s is BulkSigner => !!s && typeof s === 'object' && typeof (s as BulkSigner).role === 'string')
  if (!out.length) throw refused('noSigner', 'Name who signs', ['signers: one per role of the template'])
  return out
}

function employmentIds(given: unknown): string[] {
  const ids = [...new Set((Array.isArray(given) ? given : []).filter((x): x is string => typeof x === 'string'))]
  if (!ids.length) throw invalid('Choose who gets the document', ['employments: at least one'])
  if (ids.length > MAX_BULK) throw invalid(`At most ${MAX_BULK} people at once`, [`employments: at most ${MAX_BULK}`])
  return ids
}

/** What became of one person in a bulk send; `code` and `message` name why nothing went out. */
type Outcome = { employment: string; employee: string | null; name: string | null; status: 'sent' | 'failed'; signing?: string; code?: string; message?: string; missing?: string[] }

function failure(employment: string, person: Rec<'employees'> | null, err: unknown): Outcome {
  // Errors from this app and refusals the signing app answered carry a code; anything else stays unnamed.
  const known = err instanceof OpenBaseError || (!!err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string' && typeof (err as { message?: unknown }).message === 'string')
  const e = err as Partial<OpenBaseError>
  const missing = known && Array.isArray(e.issues) ? e.issues.filter((d) => typeof d === 'string' && d.startsWith('values.')).map((d) => d.slice(7).replace(/: required$/, '')) : []
  return {
    employment,
    employee: person?.id ?? null,
    name: person ? nameOf(person) : null,
    status: 'failed',
    code: known ? String(e.code) : 'failed',
    message: known ? String(e.message).slice(0, 300) : 'The signing app did not take it',
    ...(missing.length ? { missing } : {}),
  }
}

export const signingPlan = defineAction(
  app,
  {
    title: 'Check a document for several people',
    description:
      'Before sending one template to several people: for each employment, the values HR Core fills in from what the caller may read, the required keys still empty after `values` (given for everyone), whether the caller is HR of the person for `category`, and how the person signs as themself (`member` with an account, `address` with a work email, or `none`). Up to 50 employments. HR only.',
    effect: 'read',
    input: {
      employments: f.json<string[]>({ required: true, label: 'Employments', description: 'Ids of the employments, up to 50: ["<employment id>", …].' }),
      template: f.string({ required: true, maxLength: 200, label: 'Template' }),
      category: f.ref('documentCategories', { label: 'Files into' }),
      values: f.json<Record<string, string>>({ label: 'Values for everyone', description: 'Value keys HR Core leaves empty, as text.' }),
    },
  },
  async (input, ctx) => {
    const scope = await hrScope(ctx)
    if (!isAnyHr(scope)) throw forbidden('Only HR sends documents to sign')
    const ids = employmentIds(input.employments)
    const template = await templateOf(ctx, input.template)
    const fields = await signingFields(ctx)
    const shared = texts(input.values)
    const category = input.category ? await categoryOf(ctx, input.category) : null
    const people = []
    for (const id of ids) {
      const e = await ctx.db.collection('employments').get(id).catch(() => null)
      const person = e ? await ctx.db.collection('employees').get(e.employee).catch(() => null) : null
      if (!e || !person || !(await hrOfPerson(ctx, scope, e.employee))) {
        people.push({ employment: id, employee: person?.id ?? null, name: person ? nameOf(person) : null, allowed: false, values: {}, missing: [], signsAs: 'none' as const })
        continue
      }
      const own = await valuesFor(ctx, e, template.language || 'en', fields)
      const { values, missing } = fillTemplate(template, { ...shared, ...own })
      const allowed = category ? !category.archived && (await hrFor(ctx, scope, person.id, category)) : true
      const signsAs = person.account ? ('member' as const) : person.workEmail ? ('address' as const) : ('none' as const)
      people.push({ employment: id, employee: person.id, name: nameOf(person), allowed, values: Object.fromEntries(template.values.map((v) => [v.key, values[v.key] ?? null])), missing, signsAs })
    }
    return { template: { id: template.id, title: template.title, roles: template.roles, values: template.values }, people }
  },
)

export const sendToSignMany = defineAction(
  app,
  {
    title: 'Send a document to sign to several people',
    description:
      'Sends one template of the signing app to several people, one request each, as the calling person, filled with that person’s values from what the caller may read. `values` fill the keys HR Core leaves empty, for everyone. `signers` names one signer per role: { role, self: true } for the person themself (their account, else their work email), { role, person } or { role, name, address }. Each person is checked as a single send is: HR of the person for `category`, every required value. Who cannot be sent to is reported with the reason as a code (signerUnreachable, valuesMissing, forbidden, …); the others go out. Up to 50 employments. Returns one outcome per employment.',
    effect: 'write',
    input: {
      employments: f.json<string[]>({ required: true, label: 'Employments', description: 'Ids of the employments, up to 50: ["<employment id>", …].' }),
      template: f.string({ required: true, maxLength: 200, label: 'Template' }),
      category: f.ref('documentCategories', { required: true, label: 'Files into' }),
      title: f.string({ required: true, maxLength: 200, label: 'Title' }),
      signers: f.json<BulkSigner[]>({ required: true, label: 'Signers', description: 'One per role of the template: { role, self: true }, { role, person } or { role, name, address }.' }),
      values: f.json<Record<string, string>>({ label: 'Values for everyone', description: 'Value keys HR Core leaves empty, as text.' }),
      message: f.text({ maxLength: 2000, label: 'Message' }),
      expiresAt: f.datetime({ label: 'Sign by' }),
    },
  },
  async (input, ctx) => {
    const scope = await hrScope(ctx)
    if (!isAnyHr(scope)) throw forbidden('Only HR sends documents to sign')
    const ids = employmentIds(input.employments)
    const template = await signableTemplate(ctx, input.template)
    const roles = bulkSigners(input.signers)
    const fields = await signingFields(ctx)
    const shared = texts(input.values)
    const outcomes: Outcome[] = []
    for (const id of ids) {
      let person: Rec<'employees'> | null = null
      try {
        const e = await ctx.db.collection('employments').get(id)
        if (!e) throw notFound('Employment')
        const checked = await requireHrToSend(ctx, e, input.category, scope)
        person = checked.person
        const signers: Signer[] = []
        for (const r of roles) {
          const signer = r.self ? selfSigner(r.role, checked.person) : r.person ? { role: r.role, person: r.person } : { role: r.role, name: r.name ?? '', address: r.address ?? '' }
          if (!signer) throw refused('signerUnreachable', 'This person has neither an account nor a work email to sign with', [`signers.${r.role}: no account or work email`])
          signers.push(signer)
        }
        const values = { ...shared, ...(await valuesFor(ctx, e, template.language || 'en', fields)) }
        const signing = await sendOne(ctx, e, checked.person, checked.category, template, { title: input.title, signers, values, message: input.message, expiresAt: input.expiresAt })
        outcomes.push({ employment: id, employee: checked.person.id, name: nameOf(checked.person), status: 'sent', signing: signing.id })
      } catch (err) {
        outcomes.push(failure(id, person, err))
      }
    }
    return { sent: outcomes.filter((o) => o.status === 'sent').length, failed: outcomes.filter((o) => o.status === 'failed').length, outcomes }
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
    const doc = await fileDocument(ctx, person, category, { title: s.title, date: await personDay(ctx, person.id), file: stored, acknowledge: false, source: 'app' })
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
