import { defineAction, OpenBaseError, type DriveFile } from '@openbase/app-sdk/server'
import { f, type FileRef } from '@openbase/app-sdk'
import app from '../openbase.app'
import { sha256Hex } from '../shared/bytes'
import { DOCX, DRAWN, EMAIL, FIELD_TYPES, FIXED, LEVELS, LOCALES, MAX_FIELDS, MAX_KEY, MAX_SIGNERS, MAX_VALUE, VALUE_KEY, defaultSize, normalizeEmail, type FieldType, type FieldValue, type Placement, type Submission } from '../shared/types'
import { embed, pageCount, PdfError } from './pdf'
import { fillDocx, OPTIONAL_WORD_KEYS } from '../shared/word'
import { blankPdf, convertPreview, convertWord, isWord, wordKeysIn, wordKeysOf } from './word'
import { requireSubject, validateOptionalSubject } from './crm'
import { check, blocked, fieldsFor, refuse, signingField } from './sign'
import {
  byToken,
  conflict,
  fieldsOf,
  forbidden,
  invalid,
  listAll,
  loadSettings,
  log,
  mayUse,
  newSecret,
  notFound,
  owns,
  personName,
  progressOf,
  requireDocument,
  requireDraft,
  requireOwner,
  signerName,
  signersOf,
  signingLink,
  turn,
} from './model'
import { finishAt } from './complete'
import type { Ctx, DocumentRecord, FieldRecord, SignerRecord } from './model'

const PDF = 'application/pdf'
const DAY = 86_400_000

export type SignerInput = { id?: string; name?: string | null; address?: string | null; person?: string | null; role?: string | null }

const SIGNERS_HELP =
  'Signers in signing order: a member {"person": "<person id>"} or someone outside {"name": "Ada", "address": "ada@example.com"}; "role" names a signer of a template, e.g. "Customer". Keep "id" of signers that stay.'
const FIELDS_HELP =
  'All fields, replacing the earlier ones: {"id"?, "signer": signer id or null, "type", "page": 1-based, "x", "y", "w", "h": shares 0..1 of the page from its top left, "required"?, "label"?, "options"?: dropdown choices per line, "value"?: label text, "key"?: value field key}.'
const TEMPLATE_VALUES_HELP = 'Text for the value fields of the template, by key: {"employee.firstName": "Ada"}. Every required key needs a value.'
const VALUES_HELP =
  'Values by field id: {"text": "Ada Lovelace"} for text fields and typed signatures, {"checked": true} for checkboxes, {"drawing": {"d": "M10 40 L60 12", "w": 600, "h": 200}} for drawn signatures.'

function refusePdf(e: unknown): never {
  if (e instanceof PdfError) throw invalid(e.message)
  throw e
}

async function checkPdf(bytes: Uint8Array): Promise<number> {
  try {
    return await pageCount(bytes)
  } catch (e) {
    refusePdf(e)
  }
}

function pdfName(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Document'
  return /\.pdf$/i.test(clean) ? clean : `${clean}.pdf`
}

/**
 * A PDF uploaded for the document, or one of the person's drive, as a file of the record. With `copy`
 * the upload went to another field (the create dialog's one upload for PDF and Word) and is copied into `file`.
 */
async function sourceFile(ctx: Ctx, input: { upload?: FileRef | null; drive?: DriveFile | null }, copy = false): Promise<{ file: FileRef; name: string }> {
  if (!input.upload === !input.drive) throw invalid('Give the PDF either as an upload or as a drive file id')
  if (input.upload) {
    const { file, bytes } = await ctx.files.read(input.upload.id)
    await checkPdf(bytes)
    if (!copy) return { file: input.upload, name: file.name }
    return { file: await ctx.files.upload({ collection: 'documents', field: 'file', name: pdfName(file.name), contentType: PDF }, bytes), name: file.name }
  }
  const picked = input.drive!
  if (picked.format !== 'pdf' && picked.mediaType !== PDF) throw invalid(`${picked.name} is not a PDF or Word file (.docx)`)
  await checkPdf(picked.bytes)
  const file = await ctx.files.upload({ collection: 'documents', field: 'file', name: pdfName(picked.name), contentType: PDF }, picked.bytes)
  return { file, name: picked.name }
}

async function driveFile(ctx: Ctx, id: string): Promise<DriveFile> {
  try {
    return await ctx.drive.file(id)
  } catch {
    throw notFound('Drive file')
  }
}

const isDriveWord = (file: DriveFile) => file.format === 'docx' || file.mediaType === DOCX || isWord({ name: file.name })

async function checkPerson(ctx: Ctx, id: string): Promise<void> {
  let person = null
  try {
    person = await ctx.people.get(id)
  } catch {
    person = null
  }
  if (!person) throw invalid('A signer is not a member of the workspace', [id])
}

/** Replaces a draft's signers; fields of removed signers go with them. */
export async function replaceSigners(ctx: Ctx, doc: DocumentRecord, list: SignerInput[]): Promise<SignerRecord[]> {
  if (!Array.isArray(list)) throw invalid('signers must be a list')
  if (list.length > MAX_SIGNERS) throw invalid(`At most ${MAX_SIGNERS} signers`)
  const template = doc.kind === 'template'
  const seen = new Set<string>()
  const clean = []
  for (const [i, s] of list.entries()) {
    const role = s.role?.trim().slice(0, 80) || null
    const person = s.person?.trim() || null
    const address = s.address ? normalizeEmail(s.address) : null
    const name = s.name?.trim().slice(0, 120) || null
    if (template) {
      if (!role) throw invalid(`Signer ${i + 1} of a template needs a role, e.g. "Customer"`)
    } else if (person) {
      if (address) throw invalid(`Signer ${i + 1}: a member signs in the app; give either a member or a mail address`)
      await checkPerson(ctx, person)
    } else {
      if (!address || !EMAIL.test(address)) throw invalid(`Signer ${i + 1} needs a valid mail address`)
      if (!name) throw invalid(`Signer ${i + 1} needs a name`)
    }
    const key = person ?? address ?? `role:${i}`
    if (seen.has(key)) throw invalid(`Signer ${i + 1} is in the list twice`)
    seen.add(key)
    clean.push({ id: s.id ?? null, position: i + 1, role, person: template ? null : person, address: template ? null : address, name: template ? null : name })
  }
  const existing = await signersOf(ctx, doc.id)
  const keep = new Set(clean.map((s) => s.id).filter(Boolean))
  const unknown = clean.filter((s) => s.id && !existing.some((e) => e.id === s.id))
  if (unknown.length) throw invalid('Some signer ids are not signers of this document')
  const fields = await fieldsOf(ctx, doc.id)
  for (const e of existing.filter((e) => !keep.has(e.id))) {
    for (const fl of fields.filter((x) => x.signer === e.id)) await ctx.db.collection('fields').delete(fl.id)
    await ctx.db.collection('signers').delete(e.id)
  }
  // Clear the keys first so that swapping two addresses between signers does not collide.
  for (const e of existing.filter((e) => keep.has(e.id))) await ctx.db.collection('signers').update(e.id, { address: null, person: null })
  for (const s of clean) {
    const data = { position: s.position, role: s.role, person: s.person, address: s.address, name: s.name }
    if (s.id) await ctx.db.collection('signers').update(s.id, data)
    else await ctx.db.collection('signers').insert({ document: doc.id, status: 'pending', ...data })
  }
  return signersOf(ctx, doc.id)
}

/** The key a field names: null for none, false for one that is no dotted path. */
function keyOf(p: Placement): string | null | false {
  if (p.key === undefined || p.key === null) return null
  if (typeof p.key !== 'string') return false
  const key = p.key.trim()
  if (!key) return null
  return key.length <= MAX_KEY && VALUE_KEY.test(key) ? key : false
}

/** Replaces a draft's fields after checking them against its signers and pages. */
export async function replaceFields(ctx: Ctx, doc: DocumentRecord, list: Placement[]): Promise<number> {
  if (!Array.isArray(list)) throw invalid('fields must be a list')
  if (list.length > MAX_FIELDS) throw invalid(`At most ${MAX_FIELDS} fields`)
  const signers = new Set((await signersOf(ctx, doc.id)).map((s) => s.id))
  const pages = await checkPdf((await ctx.files.read(doc.file.id)).bytes)
  const issues: string[] = []
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
  for (const [i, p] of list.entries()) {
    const at = `field ${i + 1}`
    const key = keyOf(p)
    if (!(FIELD_TYPES as readonly string[]).includes(p.type)) issues.push(`${at}: unknown type`)
    if (!Number.isInteger(p.page) || p.page < 1 || p.page > pages) issues.push(`${at}: the PDF has pages 1 to ${pages}`)
    if (![p.x, p.y, p.w, p.h].every(num) || p.x < 0 || p.y < 0 || p.w < 0.005 || p.h < 0.005 || p.x + p.w > 1.001 || p.y + p.h > 1.001) issues.push(`${at}: outside the page`)
    if (p.type === 'label') {
      if (!p.value?.trim()) issues.push(`${at}: a label needs its text`)
    } else if (p.type === 'value') {
      if (doc.kind !== 'template') issues.push(`${at}: value fields belong on templates; a document started from one gets their text`)
      if (!key) issues.push(`${at}: a value field needs its key, e.g. employee.firstName`)
    } else if (!p.signer || !signers.has(p.signer)) issues.push(`${at}: not one of the document's signers`)
    if (key === false) issues.push(`${at}: keys are dotted paths of letters and digits such as employee.firstName, at most ${MAX_KEY} characters`)
    if (p.type === 'dropdown' && !(p.options ?? '').split('\n').some((o) => o.trim())) issues.push(`${at}: a dropdown needs choices`)
    if ((p.label?.length ?? 0) > 120 || (p.options?.length ?? 0) > 2_000 || (p.value?.length ?? 0) > MAX_VALUE) issues.push(`${at}: text too long`)
  }
  if (issues.length) throw invalid('Some fields do not fit', issues.slice(0, 20))
  const existing = await fieldsOf(ctx, doc.id)
  const kept = new Set(list.map((p) => p.id).filter((id): id is string => !!id && existing.some((e) => e.id === id)))
  for (const e of existing.filter((e) => !kept.has(e.id))) await ctx.db.collection('fields').delete(e.id)
  for (const p of list) {
    const key = FIXED.includes(p.type) ? keyOf(p) || null : null
    const data = {
      signer: FIXED.includes(p.type) ? null : p.signer,
      type: p.type,
      page: p.page,
      x: Math.min(1, Math.max(0, p.x)),
      y: Math.min(1, Math.max(0, p.y)),
      w: Math.min(1, p.w),
      h: Math.min(1, p.h),
      required: p.type === 'value' ? (p.required ?? true) : p.type === 'label' ? !!(key && p.required) : (p.required ?? DRAWN.includes(p.type)),
      label: p.label?.trim() || null,
      options: p.type === 'dropdown' ? (p.options ?? '').trim() : null,
      value: p.type === 'label' ? p.value!.trim() : null,
      key,
    }
    if (p.id && kept.has(p.id)) await ctx.db.collection('fields').update(p.id, data)
    else await ctx.db.collection('fields').insert({ document: doc.id, ...data })
  }
  return list.length
}

async function defaults(ctx: Ctx) {
  const s = await loadSettings(ctx)
  return { remindEvery: s?.remindEvery ?? 3, expiresIn: s?.expiresIn ?? 30 }
}

function summary(doc: DocumentRecord, signers: SignerRecord[], me: string) {
  return {
    id: doc.id,
    title: doc.title,
    kind: doc.kind,
    status: doc.status,
    owner: doc.owner,
    updatedAt: doc.updatedAt,
    sentAt: doc.sentAt ?? null,
    completedAt: doc.completedAt ?? null,
    expiresAt: doc.expiresAt ?? null,
    signed: signers.filter((s) => s.status === 'signed').length,
    signers: signers.length,
    myTurn: turn(doc, signers).find((s) => s.person === me)?.id ?? null,
  }
}

// ---------------------------------------------------------------------------

export const createDocument = defineAction(
  app,
  {
    description: 'Creates a draft document (or template) from a PDF (an upload or a PDF of the drive) or from a Word file (as word, or either one as source), which the OS turns into the PDF while `converting` is set; with selfSign the person is its only signer',
    effect: 'write',
    input: {
      title: f.string({ maxLength: 200 }),
      upload: f.file({ accept: [PDF], description: 'A PDF uploaded for documents.file' }),
      word: f.file({ accept: [DOCX], description: 'A Word file (.docx) uploaded for documents.source, instead of a PDF; its {{keys}} become value keys of a template' }),
      source: f.file({ accept: [DOCX, PDF], description: 'A PDF or Word file uploaded for documents.source, instead of upload or word: a Word file counts as word, a PDF is copied into documents.file' }),
      drive: f.string({ maxLength: 60, description: 'Id of a PDF or Word file (.docx) in the drive; a Word file counts as word' }),
      kind: f.enum(['document', 'template']),
      language: f.enum(LOCALES),
      selfSign: f.boolean(),
      signers: f.json<SignerInput[]>({ description: SIGNERS_HELP }),
      subject: f.string({ maxLength: 200, description: 'Optional ref of a deal@2 or organization@1 record this document belongs to.' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.role === 'visitor') throw forbidden('Sign in to create documents')
    const kind = input.kind ?? 'document'
    const subject = validateOptionalSubject(input.subject)
    if (kind === 'template' && subject) throw invalid('Templates cannot be linked to a CRM record', ['subject: only documents may link to a CRM record'])
    const picked = input.source as FileRef | null | undefined
    if (picked && (input.upload || input.word || input.drive)) throw invalid('Give one file')
    if (input.word && (input.upload || input.drive)) throw invalid('Give either a PDF or a Word file')
    const drive = input.drive ? await driveFile(ctx, input.drive) : null
    // A Word file from the drive counts as a Word upload (OPEN-312): checked, then its bytes copied to where an upload lands.
    const driveKeys = drive && isDriveWord(drive) ? wordKeysIn(drive.bytes) : null
    const driveWord = drive && driveKeys ? await ctx.files.upload({ collection: 'documents', field: 'source', name: drive.name, contentType: DOCX }, drive.bytes) : null
    const word = picked ? (isWord(picked) ? picked : null) : (driveWord ?? (input.word as FileRef | null | undefined))
    if (word && !isWord(word)) throw invalid('That is not a Word file (.docx)')
    const wordKeys = driveKeys ?? (word ? await wordKeysOf(ctx, word) : null)
    const { file, name } = word
      ? { file: await blankPdf(ctx, word.name), name: word.name }
      : picked
        ? await sourceFile(ctx, { upload: picked }, true)
        : await sourceFile(ctx, { upload: input.upload as FileRef | null | undefined, drive })
    const d = await defaults(ctx)
    const doc = await ctx.db.collection('documents').insert({
      title: (input.title?.trim() || name.replace(/\.(pdf|docx)$/i, '')).slice(0, 200),
      kind,
      owner: ctx.user.id,
      language: input.language ?? 'en',
      file,
      ...(word ? { source: word, wordKeys } : {}),
      ...(subject ? { subject } : {}),
      status: 'draft',
      order: 'sequential',
      remindEvery: d.remindEvery,
      expiresIn: d.expiresIn,
    })
    if (word) await convertWord(ctx, doc, word, null)
    const signers = input.selfSign && kind === 'document' ? [{ person: ctx.user.id }] : (input.signers ?? [])
    if (signers.length) await replaceSigners(ctx, doc, signers)
    return { id: doc.id }
  },
)

export const updateDocument = defineAction(
  app,
  {
    description: "Changes a document's title, message to the signers, signing order, reminders, signing period, language, code check or who it is shared with; templates also whether every member may use them",
    effect: 'write',
    input: {
      document: f.string({ required: true, maxLength: 40 }),
      title: f.string({ maxLength: 200 }),
      message: f.text({ maxLength: 2_000 }),
      order: f.enum(['sequential', 'parallel']),
      remindEvery: f.number({ integer: true, min: 0, max: 30 }),
      expiresIn: f.number({ integer: true, min: 1, max: 365 }),
      language: f.enum(LOCALES),
      verifyEmail: f.boolean(),
      viewers: f.people(),
      public: f.boolean(),
      subject: f.string({ maxLength: 200 }),
    },
  },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    requireOwner(ctx, doc)
    const { document: _id, viewers, ...rest } = input
    if (doc.status !== 'draft' && Object.values(rest).some((v) => v !== undefined)) throw conflict('Once sent, only who it is shared with can change', 'not_draft')
    if (rest.public !== undefined && doc.kind !== 'template') throw invalid('Only templates can be offered to every member')
    if (rest.title !== undefined && !rest.title?.trim()) throw invalid('A document needs a title')
    let validatedSubject: string | null | undefined
    if (rest.subject !== undefined) {
      if (doc.kind !== 'document') throw invalid('Templates cannot be linked to a CRM record', ['subject: only documents may link to a CRM record'])
      validatedSubject = validateOptionalSubject(rest.subject)
    }
    const patch = Object.fromEntries(Object.entries({ ...rest, ...(validatedSubject !== undefined ? { subject: validatedSubject } : {}), ...(viewers !== undefined ? { viewers } : {}) }).filter(([, v]) => v !== undefined))
    if (typeof patch.title === 'string') patch.title = patch.title.trim()
    const saved = await ctx.db.collection('documents').update(doc.id, patch)
    return { id: saved.id, version: saved.version }
  },
)

export const setSigners = defineAction(
  app,
  { description: 'Sets who signs a draft document and in which order (roles for templates); removed signers lose their fields', effect: 'write', input: { document: f.string({ required: true, maxLength: 40 }), signers: f.json<SignerInput[]>({ required: true, description: SIGNERS_HELP }) } },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    requireOwner(ctx, doc)
    requireDraft(doc)
    const signers = await replaceSigners(ctx, doc, input.signers ?? [])
    return { signers: signers.map((s) => ({ id: s.id, position: s.position, name: s.name ?? null, address: s.address ?? null, person: s.person ?? null, role: s.role ?? null })) }
  },
)

export const saveFields = defineAction(
  app,
  { description: 'Places the fields signers fill in on the pages of a draft document or template, replacing the earlier ones', effect: 'write', input: { document: f.string({ required: true, maxLength: 40 }), fields: f.json<Placement[]>({ required: true, description: FIELDS_HELP }) } },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    requireOwner(ctx, doc)
    requireDraft(doc)
    return { saved: await replaceFields(ctx, doc, input.fields ?? []) }
  },
)

/** One signature field at the foot of the last page for each signer without fields. */
async function addSignatureFields(ctx: Ctx, doc: DocumentRecord, missing: SignerRecord[]): Promise<void> {
  const pages = await checkPdf((await ctx.files.read(doc.file.id)).bytes)
  const { w, h } = defaultSize('signature')
  for (const [i, s] of missing.entries()) {
    const column = i % 2
    const row = Math.floor(i / 2)
    const y = 0.9 - row * (h + 0.04)
    if (y < 0.05) throw invalid('Too many signers to place their signatures automatically; place the fields yourself')
    await ctx.db.collection('fields').insert({ document: doc.id, signer: s.id, type: 'signature', page: pages, x: 0.08 + column * 0.46, y, w, h, required: true })
  }
}

export const sendDocument = defineAction(
  app,
  {
    description: 'Sends a draft document for signing: every signer gets a mail with their link when it is their turn, members of the workspace a notification as well. With addSignatureFields, signers without fields get a signature field at the foot of the last page',
    effect: 'write',
    input: { document: f.string({ required: true, maxLength: 40 }), addSignatureFields: f.boolean() },
  },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    requireOwner(ctx, doc)
    requireDraft(doc)
    const sent = await sendDraft(ctx, doc, { addSignatureFields: !!input.addSignatureFields })
    const mine = turn(sent, await signersOf(ctx, doc.id)).find((s) => s.person === ctx.user.id)
    return { status: sent.status, signNow: mine?.id ?? null }
  },
)

/** Sends a draft the person owns: writes the fixed texts into the PDF and starts signing; `expiresAt` overrides the signing period. */
export async function sendDraft(ctx: Ctx, doc: DocumentRecord, opts: { addSignatureFields: boolean; expiresAt?: string }): Promise<DocumentRecord> {
  if (doc.kind !== 'document') throw conflict('Templates are not sent; start a document from it', 'template')
  if (doc.converting) throw conflict('The Word file is still being turned into a PDF; send it once it is done', 'converting')
  const signers = await signersOf(ctx, doc.id)
  if (!signers.length) throw invalid('Add at least one signer')
  const incomplete = signers.filter((s) => !s.person && !(s.address && s.name))
  if (incomplete.length) throw invalid('Every signer needs a name and mail address, or must be a member')
  let fields = await fieldsOf(ctx, doc.id)
  const without = signers.filter((s) => !fields.some((x) => x.signer === s.id))
  if (without.length) {
    if (!opts.addSignatureFields) throw invalid('Some signers have no field to sign', without.map((s) => s.id))
    await addSignatureFields(ctx, doc, without)
    fields = await fieldsOf(ctx, doc.id)
  }
  let file = doc.file
  let { bytes } = await ctx.files.read(doc.file.id)
  const labels = fields.filter((x) => x.type === 'label' && x.value)
  if (labels.length) {
    try {
      bytes = await embed(bytes, labels.map((l) => ({ type: l.type, page: l.page, x: l.x, y: l.y, w: l.w, h: l.h, value: { text: l.value! } })))
    } catch (e) {
      refusePdf(e)
    }
    file = await ctx.files.upload({ collection: 'documents', field: 'file', name: doc.file.name, contentType: PDF }, bytes)
  }
  for (const s of signers) await ctx.db.collection('signers').update(s.id, { nonce: newSecret(12), status: 'pending', mailedKey: null, mailState: null, remindAt: null })
  const now = new Date()
  const progress = await progressOf(ctx, { order: doc.order, status: 'sent' }, signers.map((s) => ({ ...s, status: 'pending' as const })))
  await ctx.db.collection('documents').update(doc.id, { file, linkKey: newSecret(32), ...progress })
  const sent = await ctx.db.collection('documents').transition(doc.id, 'send', {
    data: { sentAt: now.toISOString(), expiresAt: opts.expiresAt ?? new Date(now.getTime() + (doc.expiresIn ?? 30) * DAY).toISOString(), fileSha256: await sha256Hex(bytes) },
  })
  await log(ctx, { document: doc.id, kind: 'sent', actor: ctx.user.id, sha256: sent.fileSha256 ?? null })
  return sent
}

/** Removes a draft that could not be made or sent, with its signers and fields. */
async function discard(ctx: Ctx, id: string): Promise<void> {
  for (const fl of await fieldsOf(ctx, id)) await ctx.db.collection('fields').delete(fl.id)
  for (const s of await signersOf(ctx, id)) await ctx.db.collection('signers').delete(s.id)
  await ctx.db.collection('documents').delete(id)
}

export const deleteDocument = defineAction(
  app,
  { description: 'Deletes a draft document or a template with its signers and fields; sent documents are kept', effect: 'write', input: { document: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    requireOwner(ctx, doc)
    requireDraft(doc)
    await discard(ctx, doc.id)
    return { deleted: true }
  },
)

export const cancelDocument = defineAction(
  app,
  { description: 'Withdraws a sent document; signers who were asked to sign get a mail that they no longer need to', effect: 'write', input: { document: f.string({ required: true, maxLength: 40 }), reason: f.string({ maxLength: 500 }) } },
  async (input, ctx) => ({ status: (await withdraw(ctx, input.document, input.reason)).status }),
)

async function withdraw(ctx: Ctx, id: string, why: string | null | undefined): Promise<DocumentRecord> {
  const doc = await requireDocument(ctx, id)
  requireOwner(ctx, doc)
  if (doc.kind !== 'document' || doc.status !== 'sent') throw conflict('Only a document out for signing can be withdrawn', 'not_sent')
  const reason = why?.trim() || null
  const done = await ctx.db.collection('documents').transition(doc.id, 'cancel', { data: { reason, endedAt: new Date().toISOString(), waitingFor: [] } })
  await log(ctx, { document: doc.id, kind: 'cancelled', actor: ctx.user.id, detail: reason })
  return done
}

export const remindSigners = defineAction(
  app,
  { description: 'Reminds the signers whose turn it is by mail, members of the workspace also by notification', effect: 'write', input: { document: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    requireOwner(ctx, doc)
    if (doc.status !== 'sent') throw conflict('Only a document out for signing has signers to remind', 'not_sent')
    const due = turn(doc, await signersOf(ctx, doc.id))
    const at = new Date().toISOString()
    for (const s of due) await ctx.db.collection('signers').update(s.id, { remindAt: at })
    return { reminded: due.length }
  },
)

export const finishDocument = defineAction(
  app,
  { description: 'Has the app finish a document again that everyone signed but whose finished PDF was not made', effect: 'write', input: { document: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    requireOwner(ctx, doc)
    const signers = await signersOf(ctx, doc.id)
    if (doc.status !== 'sent' || !signers.length || signers.some((s) => s.status !== 'signed')) throw conflict('Only a document everyone signed can be finished', 'not_signed')
    await finishAt(ctx, doc.id, new Date(), 0)
    return { finishing: true }
  },
)

export const renewLink = defineAction(
  app,
  {
    description: "Gives a signer outside the workspace a new link, optionally at a corrected mail address, and mails it when it is their turn; the old link stops working",
    effect: 'write',
    input: { document: f.string({ required: true, maxLength: 40 }), signer: f.string({ required: true, maxLength: 40 }), address: f.string({ maxLength: 254 }), name: f.string({ maxLength: 120 }) },
  },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    requireOwner(ctx, doc)
    if (doc.status !== 'sent') throw conflict('Only a document out for signing has links', 'not_sent')
    const s = await ctx.db.collection('signers').get(input.signer)
    if (!s || s.document !== doc.id) throw notFound('Signer')
    if (s.person) throw invalid('A member’s link goes only to their own mail')
    if (s.status !== 'pending') throw conflict('The signer is done', 'done')
    const address = input.address ? normalizeEmail(input.address) : null
    if (address && !EMAIL.test(address)) throw invalid('Not a mail address')
    const patch = { nonce: newSecret(12), remindAt: null, mailState: null, ...(address ? { address } : {}), ...(input.name?.trim() ? { name: input.name.trim() } : {}) }
    const renewed = await ctx.db.collection('signers').update(s.id, patch)
    await log(ctx, { document: doc.id, kind: 'link_renewed', signer: renewed, actor: ctx.user.id, ...(address && address !== s.address ? { detail: `${s.address ?? ''} → ${address}` } : {}) })
    return { link: await signingLink(ctx, doc, renewed) }
  },
)

export const signingLinkAction = defineAction(
  app,
  { description: "The personal signing link of a signer outside the workspace, for the owner to pass on themselves", effect: 'read', input: { document: f.string({ required: true, maxLength: 40 }), signer: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    requireOwner(ctx, doc)
    if (doc.status !== 'sent') throw conflict('Only a document out for signing has links', 'not_sent')
    const s = await ctx.db.collection('signers').get(input.signer)
    if (!s || s.document !== doc.id) throw notFound('Signer')
    if (s.person) throw invalid('A member’s link goes only to their own mail')
    return { link: await signingLink(ctx, doc, s) }
  },
)

async function mySigner(ctx: Ctx, id: string): Promise<{ signer: SignerRecord; doc: DocumentRecord }> {
  const signer = await ctx.db.collection('signers').get(id)
  if (!signer || signer.person !== ctx.user.id) throw notFound('Signature request')
  return { signer, doc: await requireDocument(ctx, signer.document) }
}

export const signingTask = defineAction(
  app,
  { description: 'What the person is asked to sign: the document, their fields and whether it is their turn', effect: 'read', input: { signer: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const { signer, doc } = await mySigner(ctx, input.signer)
    const [signers, fields, sender, own] = await Promise.all([signersOf(ctx, doc.id), fieldsOf(ctx, doc.id), personName(ctx, doc.owner), personName(ctx, ctx.user.id)])
    return {
      document: { id: doc.id, title: doc.title, status: doc.status, message: doc.message ?? null, file: doc.file, signed: doc.signed ?? null, language: doc.language, expiresAt: doc.expiresAt ?? null, sender: sender ?? null },
      signer: { id: signer.id, status: signer.status, waiting: !!signer.submission, signedAt: signer.signedAt ?? null },
      blocked: blocked(doc, signer, signers),
      fields: fields.filter((x) => x.signer === signer.id || x.type === 'label').map((x) => signingField(x, x.signer === signer.id)),
      prefill: { name: own ?? '' },
    }
  },
)

export const signAsMember = defineAction(
  app,
  { description: 'Signs a document as the member asked to: their values go into the PDF once the app has written them', effect: 'write', input: { signer: f.string({ required: true, maxLength: 40 }), values: f.json<Record<string, FieldValue>>({ required: true, description: VALUES_HELP }) } },
  async (input, ctx) => {
    const { signer, doc } = await mySigner(ctx, input.signer)
    const reason = blocked(doc, signer, await signersOf(ctx, doc.id))
    if (reason) refuse(reason)
    if (signer.submission) throw conflict('Your signature is being written into the document', 'waiting')
    check(await fieldsFor(ctx, doc.id, signer.id), input.values ?? {})
    const submission: Submission = { kind: 'sign', values: input.values ?? {}, at: new Date().toISOString() }
    await ctx.db.collection('signers').update(signer.id, { submission, viewedAt: signer.viewedAt ?? submission.at })
    return { status: 'signing' }
  },
)

export const declineAsMember = defineAction(
  app,
  { description: 'Declines to sign as the member asked to; the document ends for everyone', effect: 'write', input: { signer: f.string({ required: true, maxLength: 40 }), reason: f.string({ maxLength: 500 }) } },
  async (input, ctx) => {
    const { signer, doc } = await mySigner(ctx, input.signer)
    if (doc.status !== 'sent') refuse('not_open')
    if (signer.status !== 'pending') refuse('done')
    const submission: Submission = { kind: 'decline', reason: input.reason?.trim() ?? '', at: new Date().toISOString() }
    await ctx.db.collection('signers').update(signer.id, { submission })
    return { status: 'declining' }
  },
)

export const markViewed = defineAction(
  app,
  { description: 'Notes that a signer opened the document, once, for the audit trail; members in the app name their signer, everyone else their link', effect: 'write', public: true, input: { signer: f.string({ maxLength: 40 }), token: f.string({ maxLength: 80 }) } },
  async (input, ctx) => {
    let signer: SignerRecord | null = null
    if (input.token) signer = (await byToken(ctx, input.token))?.signer ?? null
    else if (input.signer && ctx.user.role !== 'visitor') signer = (await mySigner(ctx, input.signer)).signer
    if (!signer) throw notFound('Signature request')
    if (signer.viewedAt) return { viewedAt: signer.viewedAt }
    const doc = await requireDocument(ctx, signer.document)
    if (doc.status !== 'sent') return { viewedAt: null }
    const saved = await ctx.db.collection('signers').update(signer.id, { viewedAt: new Date().toISOString() })
    return { viewedAt: saved.viewedAt ?? null }
  },
)

/** The value keys of a template's fields, in reading order: whether a key needs a value, and the hint its first field gives. */
function valueKeys(fields: FieldRecord[], wordKeys: readonly string[] = []): Map<string, { required: boolean; label: string | null }> {
  const keys = new Map<string, { required: boolean; label: string | null }>()
  // A placeholder in a Word template's text needs its value: the text around it reads wrong without one. A gender variant reads right without.
  for (const k of wordKeys) keys.set(k, { required: !OPTIONAL_WORD_KEYS.includes(k), label: null })
  const ordered = fields.filter((x) => x.type === 'value' && x.key).sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)
  for (const x of ordered) {
    const seen = keys.get(x.key!)
    keys.set(x.key!, { required: !!seen?.required || !!x.required, label: seen?.label ?? x.label ?? null })
  }
  return keys
}

/** The text for each value key, checked against the template: no unknown keys, text only, every required key filled. */
function checkValues(keys: Map<string, { required: boolean }>, given: unknown): Map<string, string> {
  const values = given ?? {}
  if (typeof values !== 'object' || Array.isArray(values)) throw invalid('values must be an object of texts by key')
  const out = new Map<string, string>()
  const unknown: string[] = []
  const bad: string[] = []
  for (const [k, v] of Object.entries(values)) {
    if (!keys.has(k)) unknown.push(k.slice(0, MAX_KEY))
    else if (v !== null && (typeof v !== 'string' || v.length > MAX_VALUE)) bad.push(k)
    else if (typeof v === 'string' && v.trim()) out.set(k, v.trim())
  }
  if (unknown.length) throw invalid('Some values fill no field of the template', unknown.slice(0, 20))
  if (bad.length) throw invalid(`Values are texts of at most ${MAX_VALUE} characters`, bad.slice(0, 20))
  const missing = [...keys].filter(([k, d]) => d.required && !out.has(k)).map(([k]) => k)
  if (missing.length) throw invalid('Some required values are missing', missing.slice(0, 20))
  return out
}

/** A template the person may start documents from, or not found for everyone else. */
async function usableTemplate(ctx: Ctx, id: string): Promise<DocumentRecord> {
  if (ctx.user.role === 'visitor') throw forbidden('Sign in to create documents')
  const template = await requireDocument(ctx, id)
  if (template.kind !== 'template') throw invalid('Not a template')
  if (!mayUse(ctx, template)) throw notFound('Template')
  return template
}

type FromTemplate = { title?: string | null; message?: string | null; reference?: string | null; subject?: string | null; expiresIn?: number | null; signers: SignerInput[]; values?: unknown; send?: { expiresAt: string | null } }

/**
 * A draft from a template: its PDF, settings and fields, the signers in its
 * roles in order, and each value field turned into fixed text with its value
 * (optional ones without a value are left out). Nothing is left behind when
 * a signer or value is refused.
 */
async function draftFromTemplate(ctx: Ctx, template: DocumentRecord, input: FromTemplate): Promise<DocumentRecord> {
  const subject = validateOptionalSubject(input.subject)
  const roles = await signersOf(ctx, template.id)
  if (input.signers.length !== roles.length) throw invalid(`The template has ${roles.length} role(s); give one signer for each`, roles.map((r) => r.role ?? ''))
  const fields = await fieldsOf(ctx, template.id)
  const values = checkValues(valueKeys(fields, template.source ? (template.wordKeys ?? []) : []), input.values)
  let copy: FileRef
  let source: FileRef | null = null
  if (template.source) {
    // A Word template is filled in its text, then turned into this document's PDF.
    const word = await ctx.files.read(template.source.id)
    const filled = fillDocx(new Uint8Array(word.bytes), Object.fromEntries(values))
    source = await ctx.files.upload({ collection: 'documents', field: 'source', name: word.file.name, contentType: DOCX }, filled)
    copy = await blankPdf(ctx, word.file.name)
  } else {
    const { file, bytes } = await ctx.files.read(template.file.id)
    copy = await ctx.files.upload({ collection: 'documents', field: 'file', name: file.name, contentType: PDF }, bytes)
  }
  const doc = await ctx.db.collection('documents').insert({
    title: (input.title?.trim() || template.title).slice(0, 200),
    message: input.message?.trim() || template.message || null,
    kind: 'document',
    owner: ctx.user.id,
    language: template.language,
    file: copy,
    ...(source ? { source } : {}),
    status: 'draft',
    order: template.order,
    verifyEmail: template.verifyEmail ?? false,
    remindEvery: template.remindEvery ?? null,
    expiresIn: input.expiresIn ?? template.expiresIn ?? null,
    reference: input.reference?.trim() || null,
    ...(subject ? { subject } : {}),
  })
  try {
    const signers = await replaceSigners(ctx, doc, input.signers.map((s, i) => ({ ...s, id: undefined, role: roles[i]!.role ?? null })))
    const byRole = new Map(roles.map((r, i) => [r.id, signers[i]!.id]))
    const placements: Placement[] = []
    for (const x of fields) {
      const at = { page: x.page, x: x.x, y: x.y, w: x.w, h: x.h, label: x.label ?? null }
      if (x.type === 'value') {
        const text = values.get(x.key ?? '')
        if (text) placements.push({ ...at, signer: null, type: 'label', value: text, key: x.key, required: !!x.required })
      } else {
        placements.push({ ...at, signer: x.signer ? (byRole.get(x.signer) ?? null) : null, type: x.type, required: !!x.required, options: x.options ?? null, value: x.type === 'label' ? (x.value ?? null) : null, key: x.key ?? null })
      }
    }
    await replaceFields(ctx, doc, placements)
    if (source) await convertWord(ctx, doc, source, input.send ?? null)
  } catch (err) {
    await discard(ctx, doc.id)
    throw err
  }
  return (await ctx.db.collection('documents').get(doc.id)) ?? doc
}

export const createFromTemplate = defineAction(
  app,
  {
    description: 'Starts a draft document from a template: its PDF, fields and settings, with the given people in the roles of the template, in order, and the given text in its value fields',
    effect: 'write',
    input: {
      template: f.string({ required: true, maxLength: 40 }),
      title: f.string({ maxLength: 200 }),
      signers: f.json<SignerInput[]>({ required: true, description: `One signer per role of the template, in its order: ${SIGNERS_HELP.slice(SIGNERS_HELP.indexOf(':') + 2)}` }),
      values: f.json<Record<string, string>>({ description: TEMPLATE_VALUES_HELP }),
      subject: f.string({ maxLength: 200 }),
    },
  },
  async (input, ctx) => {
    const template = await usableTemplate(ctx, input.template)
    if (!Array.isArray(input.signers)) throw invalid('signers must be a list')
    const doc = await draftFromTemplate(ctx, template, { title: input.title, signers: input.signers, values: input.values, subject: input.subject })
    return { id: doc.id }
  },
)

export const listTemplates = defineAction(
  app,
  {
    description: 'The templates the person may start documents from (their own, shared with them, or offered to every member), each with its roles in signing order and its value keys, and whether a key needs a value',
    effect: 'read',
  },
  async (_input, ctx) => {
    if (ctx.user.role === 'visitor') return { templates: [] }
    const docs = (await listAll(ctx, 'documents', { kind: 'template' }, { field: 'title', direction: 'asc' })).filter((d) => mayUse(ctx, d))
    const ids = docs.map((d) => d.id)
    const parts = Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50))
    const signersBy = new Map<string, SignerRecord[]>(ids.map((id) => [id, []]))
    const fieldsBy = new Map<string, FieldRecord[]>(ids.map((id) => [id, []]))
    for (const part of parts) {
      const [signers, fields] = await Promise.all([listAll(ctx, 'signers', { document: { in: part } }, { field: 'position', direction: 'asc' }), listAll(ctx, 'fields', { document: { in: part }, type: 'value' })])
      for (const s of signers) signersBy.get(s.document)?.push(s)
      for (const x of fields) fieldsBy.get(x.document)?.push(x)
    }
    return {
      templates: docs.map((d) => ({
        id: d.id,
        title: d.title,
        language: d.language,
        order: d.order,
        roles: signersBy.get(d.id)!.map((s, i) => s.role ?? `${i + 1}`),
        values: [...valueKeys(fieldsBy.get(d.id)!, d.source ? (d.wordKeys ?? []) : [])].map(([key, v]) => ({ key, required: v.required, label: v.label })),
      })),
    }
  },
)

/** The signers in the order of the template's roles, each matched by the role it names; two signers for one role name fill its places in order. */
function inRoleOrder(roles: SignerRecord[], given: SignerInput[]): SignerInput[] {
  const norm = (r: unknown) => (typeof r === 'string' ? r.trim().toLowerCase() : '')
  const left = [...given]
  const out: SignerInput[] = []
  const missing: string[] = []
  for (const r of roles) {
    const i = left.findIndex((s) => norm(s.role) === norm(r.role))
    if (i < 0) missing.push(r.role ?? '')
    else out.push(left.splice(i, 1)[0]!)
  }
  if (missing.length || left.length) {
    throw invalid('Give one signer for each role of the template, named by its role', [...missing.map((r) => `no signer for ${r}`), ...left.map((s) => `${String(s.role ?? '').slice(0, 80)} is no role of the template`)].slice(0, 20))
  }
  return out
}

const REQUEST_SIGNERS_HELP =
  'One signer per role of the template: {"role": "Employee", "person": "<member id>"} or {"role": "Employee", "name": "Ada", "address": "ada@example.com"}.'

export const sendFromTemplate = defineAction(
  app,
  {
    description:
      'Sends a document to sign from a template in one step, as the person: the values fill its value fields, one signer per role. Refuses a level other than simple, a template the person may not use and a missing value for a required key. signature-request@1 request runs this.',
    effect: 'write',
    input: {
      template: f.string({ required: true, maxLength: 40 }),
      values: f.json<Record<string, string>>({ description: TEMPLATE_VALUES_HELP }),
      signers: f.json<SignerInput[]>({ required: true, description: REQUEST_SIGNERS_HELP }),
      title: f.string({ maxLength: 200 }),
      message: f.text({ maxLength: 2_000 }),
      level: f.enum(LEVELS),
      expiresAt: f.datetime(),
      reference: f.string({ maxLength: 200 }),
      subject: f.string({ maxLength: 200 }),
    },
  },
  async (input, ctx) => {
    if (input.level && input.level !== 'simple') throw invalid(`OpenSignature gives simple electronic signatures only, not ${input.level} ones`, ['level: simple'])
    const template = await usableTemplate(ctx, input.template)
    if (!Array.isArray(input.signers) || input.signers.some((s) => !s || typeof s !== 'object')) throw invalid('signers must be a list of signers')
    const signers = inRoleOrder(await signersOf(ctx, template.id), input.signers)
    let expiresAt: string | undefined
    let expiresIn: number | null = null
    if (input.expiresAt) {
      const until = Date.parse(input.expiresAt) - Date.now()
      if (!(until > 0) || until > 365 * DAY) throw invalid('expiresAt lies within the next 365 days')
      expiresAt = new Date(Date.parse(input.expiresAt)).toISOString()
      expiresIn = Math.max(1, Math.ceil(until / DAY))
    }
    const doc = await draftFromTemplate(ctx, template, { title: input.title, message: input.message, reference: input.reference, subject: input.subject, expiresIn, signers, values: input.values, ...(template.source ? { send: { expiresAt: expiresAt ?? null } } : {}) })
    // A Word template's PDF is still being made; the request goes out when it is.
    if (template.source) return { id: doc.id, status: doc.status }
    try {
      const sent = await sendDraft(ctx, doc, { addSignatureFields: true, expiresAt })
      return { id: sent.id, status: sent.status }
    } catch (err) {
      await discard(ctx, doc.id)
      throw err
    }
  },
)

/** How long a preview is kept; the timer deletes it then. */
const PREVIEW_HOURS = 1

type PreviewAnswer = { preview: string; status: 'ready' | 'converting' | 'failed'; file?: string }

async function previewAnswer(ctx: Ctx, preview: { id: string; file?: FileRef | null; converting?: string | null; failed?: boolean | null }): Promise<PreviewAnswer> {
  if (preview.failed) return { preview: preview.id, status: 'failed' }
  if (preview.converting || !preview.file) return { preview: preview.id, status: 'converting' }
  const grant = await ctx.files.grant({ collection: 'previews', id: preview.id, field: 'file' })
  return { preview: preview.id, status: 'ready', file: grant as unknown as string }
}

export const previewFromTemplate = defineAction(
  app,
  {
    description:
      'The document a template becomes with these values, to look at before sending, as the person: with template and values it makes a preview only they read, with preview it answers one made before. A Word template is filled and turned into its PDF (status converting until then); a PDF template gets its values written in. Missing values stay empty. Deleted after an hour. signature-request@1 preview runs this.',
    effect: 'write',
    input: {
      template: f.string({ maxLength: 40 }),
      values: f.json<Record<string, string>>({ description: TEMPLATE_VALUES_HELP }),
      preview: f.string({ maxLength: 40 }),
    },
  },
  async (input, ctx) => {
    if (input.preview) {
      const made = await ctx.db.collection('previews').get(input.preview)
      if (!made || made.owner !== ctx.user.id) throw notFound('Preview')
      return previewAnswer(ctx, made)
    }
    if (!input.template) throw invalid('Name the template or the preview', ['template: required'])
    const template = await usableTemplate(ctx, input.template)
    const fields = await fieldsOf(ctx, template.id)
    const keys = valueKeys(fields, template.source ? (template.wordKeys ?? []) : [])
    // A preview shows what is there; a missing value stays empty instead of refusing it.
    const values = checkValues(new Map([...keys].map(([k, v]) => [k, { ...v, required: false }])), input.values)
    const preview = await ctx.db.collection('previews').insert({ owner: ctx.user.id, template: template.id })
    await ctx.timers.set({ trigger: 'dropPreview', key: `preview:${preview.id}`, at: new Date(Date.now() + PREVIEW_HOURS * 3_600_000), data: { preview: preview.id } })
    if (template.source) {
      const word = await ctx.files.read(template.source.id)
      const filled = fillDocx(new Uint8Array(word.bytes), Object.fromEntries(values))
      const source = await ctx.files.upload({ collection: 'previews', field: 'source', name: word.file.name, contentType: DOCX }, filled)
      await ctx.db.collection('previews').update(preview.id, { source })
      await convertPreview(ctx, preview, source, template.title)
      return { preview: preview.id, status: 'converting' as const }
    }
    let { bytes } = await ctx.files.read(template.file.id)
    const labels = fields.filter((x) => (x.type === 'value' && values.has(x.key ?? '')) || (x.type === 'label' && x.value))
    if (labels.length) {
      try {
        bytes = await embed(bytes, labels.map((l) => ({ type: 'label' as const, page: l.page, x: l.x, y: l.y, w: l.w, h: l.h, value: { text: l.type === 'value' ? values.get(l.key ?? '')! : l.value! } })))
      } catch (e) {
        refusePdf(e)
      }
    }
    const file = await ctx.files.upload({ collection: 'previews', field: 'file', name: template.file.name, contentType: PDF }, bytes)
    return previewAnswer(ctx, await ctx.db.collection('previews').update(preview.id, { file }))
  },
)

export const cancelRequest = defineAction(
  app,
  {
    description: 'Withdraws a document out for signing, as its owner; signature-request@1 cancel runs this',
    effect: 'write',
    input: { request: f.string({ required: true, maxLength: 40 }), reason: f.string({ maxLength: 500 }) },
  },
  async (input, ctx) => {
    const done = await withdraw(ctx, input.request, input.reason)
    return { id: done.id, status: done.status }
  },
)

export const saveAsTemplate = defineAction(
  app,
  { description: 'Makes a template from a document: its original PDF, its fields and settings, with its signers as roles', effect: 'write', input: { document: f.string({ required: true, maxLength: 40 }), title: f.string({ maxLength: 200 }) } },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    requireOwner(ctx, doc)
    const versions = await ctx.files.versions({ collection: 'documents', id: doc.id, field: 'file' })
    const original = versions[versions.length - 1] ?? doc.file
    const { bytes } = await ctx.files.read(original.id)
    const copy = await ctx.files.upload({ collection: 'documents', field: 'file', name: doc.file.name, contentType: PDF }, bytes)
    const template = await ctx.db.collection('documents').insert({
      title: (input.title?.trim() || doc.title).slice(0, 200),
      message: doc.message ?? null,
      kind: 'template',
      owner: ctx.user.id,
      language: doc.language,
      file: copy,
      status: 'draft',
      order: doc.order,
      verifyEmail: doc.verifyEmail ?? false,
      remindEvery: doc.remindEvery ?? null,
      expiresIn: doc.expiresIn ?? null,
    })
    const from = await signersOf(ctx, doc.id)
    const roles = await replaceSigners(ctx, template, await Promise.all(from.map(async (s, i) => ({ role: s.role ?? (s.person ? await signerName(ctx, s) : null) ?? `Signer ${i + 1}` }))))
    const byId = new Map(from.map((s, i) => [s.id, roles[i]!.id]))
    // Text a value filled in becomes a value field again, so the template asks for it anew.
    const placements = (await fieldsOf(ctx, doc.id)).map((x): Placement => {
      const filled = x.type === 'label' && !!x.key
      return { signer: x.signer ? (byId.get(x.signer) ?? null) : null, type: filled ? 'value' : x.type, page: x.page, x: x.x, y: x.y, w: x.w, h: x.h, required: !!x.required, label: x.label ?? null, options: x.options ?? null, value: x.type === 'label' && !filled ? (x.value ?? null) : null, key: x.key ?? null }
    })
    await replaceFields(ctx, template, placements.filter((p) => FIXED.includes(p.type) || p.signer))
    return { id: template.id }
  },
)

export const forwardDocument = defineAction(
  app,
  { description: 'Mails the signed PDF and its completion certificate to someone, from the app’s shared mailbox', effect: 'write', input: { document: f.string({ required: true, maxLength: 40 }), address: f.string({ required: true, maxLength: 254 }) } },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    requireOwner(ctx, doc)
    if (doc.status !== 'completed') throw conflict('Only a document everyone signed can be forwarded', 'not_completed')
    const address = normalizeEmail(input.address)
    if (!EMAIL.test(address)) throw invalid('Not a mail address')
    await ctx.db.collection('activities').insert({ document: doc.id, kind: 'forwarded', actor: ctx.user.id, address, detail: address })
    return { status: 'sending' }
  },
)

export const saveToDrive = defineAction(
  app,
  {
    description: 'Saves the signed PDF, the completion certificate or the working copy of a document into the drive',
    effect: 'write',
    input: { document: f.string({ required: true, maxLength: 40 }), file: f.enum(['signed', 'certificate', 'current']), folder: f.string({ maxLength: 60 }) },
  },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    const which = input.file ?? (doc.signed ? 'signed' : 'current')
    const ref = which === 'signed' ? doc.signed : which === 'certificate' ? doc.certificate : doc.file
    if (!ref) throw conflict('The document has no such file yet', 'no_file')
    const { bytes } = await ctx.files.read(ref.id)
    const upload = await ctx.drive.upload(bytes, { mediaType: PDF })
    const outcome = await ctx.drive.command('files.addFile', { name: ref.name, format: 'pdf', mediaType: PDF, content: upload.content, ...(input.folder ? { folder: input.folder } : {}) })
    if (outcome.status === 'approval_required') return { status: 'approval_required', approvalId: outcome.approvalId }
    if (outcome.status !== 'ok') throw new OpenBaseError(outcome.status === 'error' && outcome.error === 'forbidden' ? 403 : 400, outcome.status === 'error' ? outcome.error : 'invalid', outcome.status === 'error' ? outcome.message : 'Not saved')
    const id = (outcome.result.id ?? (outcome.result.file as { id?: string } | undefined)?.id ?? null) as string | null
    return { status: 'saved', file: id, name: ref.name }
  },
)

export const listDocuments = defineAction(
  app,
  {
    description: 'Lists documents the person may see, newest first: all, their drafts, sent ones, completed ones, templates, or the ones waiting for their signature (toSign); with query only titles holding it',
    effect: 'read',
    input: { view: f.enum(['all', 'toSign', 'drafts', 'sent', 'completed', 'ended', 'templates']), query: f.string({ maxLength: 100 }), limit: f.number({ integer: true, min: 1, max: 200 }) },
  },
  async (input, ctx) => {
    const me = ctx.user.id
    const view = input.view ?? 'all'
    const limit = input.limit ?? 50
    let docs: DocumentRecord[]
    if (view === 'toSign') {
      const mine = await listAll(ctx, 'signers', { person: me, status: 'pending' })
      docs = (await Promise.all(mine.map((s) => ctx.db.collection('documents').get(s.document)))).filter((d): d is DocumentRecord => !!d && d.status === 'sent')
    } else {
      const where: Record<string, unknown> =
        view === 'templates' ? { kind: 'template' } : view === 'drafts' ? { kind: 'document', status: 'draft', owner: me } : view === 'sent' ? { kind: 'document', status: 'sent' } : view === 'completed' ? { kind: 'document', status: 'completed' } : { kind: 'document' }
      docs = (await ctx.db.collection('documents').list({ where: where as never, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 500 })) as DocumentRecord[]
      if (view === 'ended') docs = docs.filter((d) => ['declined', 'cancelled', 'expired'].includes(d.status))
    }
    const q = input.query?.trim().toLowerCase()
    if (q) docs = docs.filter((d) => d.title.toLowerCase().includes(q))
    const shown = docs.slice(0, limit)
    const ids = shown.map((d) => d.id)
    const parts = Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50))
    const signersBy = new Map<string, SignerRecord[]>(ids.map((id) => [id, []]))
    for (const part of await Promise.all(parts.map((part) => listAll(ctx, 'signers', { document: { in: part } }, { field: 'position', direction: 'asc' })))) for (const s of part) signersBy.get(s.document)?.push(s)
    const items = []
    for (const d of shown) {
      const item = summary(d, signersBy.get(d.id)!, me)
      if (view === 'toSign' && !item.myTurn) continue
      items.push(item)
    }
    return { items }
  },
)

export const readDocument = defineAction(
  app,
  { description: 'One document with its signers, how far signing got, its fields and its audit trail', effect: 'read', input: { document: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    const doc = await requireDocument(ctx, input.document)
    const [signers, fields, trail] = await Promise.all([signersOf(ctx, doc.id), fieldsOf(ctx, doc.id), listAll(ctx, 'activities', { document: doc.id })])
    const current = new Set(turn(doc, signers).map((s) => s.id))
    return {
      document: {
        ...summary(doc, signers, ctx.user.id),
        message: doc.message ?? null,
        order: doc.order,
        language: doc.language,
        verifyEmail: !!doc.verifyEmail,
        remindEvery: doc.remindEvery ?? 0,
        expiresIn: doc.expiresIn ?? null,
        reason: doc.reason ?? null,
        sha256: doc.sha256 ?? null,
        file: doc.file,
        signedFile: doc.signed ?? null,
        certificate: doc.certificate ?? null,
        viewers: doc.viewers ?? [],
        public: !!doc.public,
        reference: doc.reference ?? null,
        subject: doc.subject ?? null,
        mine: owns(ctx, doc),
        converting: Boolean(doc.converting),
        wordKeys: doc.source ? (doc.wordKeys ?? []) : null,
      },
      signers: await Promise.all(
        signers.map(async (s) => ({
          id: s.id,
          position: s.position,
          name: await signerName(ctx, s),
          address: s.address ?? null,
          person: s.person ?? null,
          role: s.role ?? null,
          status: s.status,
          current: current.has(s.id),
          viewedAt: s.viewedAt ?? null,
          signedAt: s.signedAt ?? null,
          reason: s.reason ?? null,
          mailState: s.mailState ?? null,
          fields: fields.filter((x) => x.signer === s.id).length,
        })),
      ),
      fields: fields.map((x) => ({ id: x.id, signer: x.signer ?? null, type: x.type as FieldType, page: x.page, x: x.x, y: x.y, w: x.w, h: x.h, required: !!x.required, label: x.label ?? null, options: x.options ?? null, value: x.value ?? null, key: x.key ?? null, filled: !!x.filledAt })),
      activity: trail.map((a) => ({ at: a.createdAt, kind: a.kind, name: a.name ?? null, address: a.address ?? null, actor: a.actor ?? null, detail: a.detail ?? null })),
    }
  },
)

export const requestsForSubject = defineAction(
  app,
  {
    description: 'Lists signature requests linked to a deal@2 or organization@1 record that the calling person may read, newest first, paged',
    effect: 'read',
    input: {
      subject: f.string({ required: true, maxLength: 200, description: 'Full ref of a deal@2 or organization@1 record.' }),
      limit: f.number({ integer: true, min: 1, max: 100, description: 'Page size (default 25, max 100).' }),
      cursor: f.string({ maxLength: 200, description: 'Cursor returned as next from an earlier page.' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.role === 'visitor') throw forbidden('Sign in to view signature requests')
    const subject = requireSubject(input.subject)
    const limit = input.limit ?? 25
    const page = await ctx.db.collection('documents').window({
      where: { kind: 'document', subject },
      orderBy: { field: 'createdAt', direction: 'desc' },
      limit,
      ...(input.cursor ? { after: input.cursor } : {}),
    })
    const docs = page.items as DocumentRecord[]
    const ids = docs.map((d) => d.id)
    const parts = Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50))
    const signersBy = new Map<string, SignerRecord[]>(ids.map((id) => [id, []]))
    for (const part of await Promise.all(parts.map((part) => listAll(ctx, 'signers', { document: { in: part } }, { field: 'position', direction: 'asc' })))) {
      for (const s of part) signersBy.get(s.document)?.push(s)
    }
    const me = ctx.user.id
    return {
      items: docs.map((d) => {
        const list = signersBy.get(d.id) ?? []
        return {
          id: d.id,
          title: d.title,
          state: d.status,
          status: d.status,
          signerCount: list.length,
          signedCount: list.filter((s) => s.status === 'signed').length,
          sentAt: d.sentAt ?? null,
          completedAt: d.completedAt ?? null,
          expiresAt: d.expiresAt ?? null,
          owner: d.owner,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
          myTurn: turn(d, list).find((s) => s.person === me)?.id ?? null,
        }
      }),
      next: page.hasAfter ? (page.after ?? null) : null,
    }
  },
)
