import { sha256Hex } from '../shared/bytes'
import { DRAWN, EMAIL, MAX_PATH, PATH, type Drawing, type FieldValue, type SigningField } from '../shared/types'
import { embed, PdfError, type Embed } from './pdf'
import { conflict, fieldsOf, invalid, isStale, signerName, signersOf, turn } from './model'
import type { Ctx, DocumentRecord, FieldRecord, SignerRecord } from './model'

const ATTEMPTS = 4

export function options(f: Pick<FieldRecord, 'options'>): string[] {
  return (f.options ?? '')
    .split('\n')
    .map((o) => o.trim())
    .filter(Boolean)
}

export function signingField(f: FieldRecord, mine: boolean): SigningField {
  return { id: f.id, type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, required: !!f.required, label: f.label ?? null, options: options(f), value: f.value ?? null, mine }
}

function drawingOk(d: Drawing | undefined): d is Drawing {
  return !!d && typeof d.d === 'string' && d.d.length > 0 && d.d.length <= MAX_PATH && PATH.test(d.d) && d.w > 0 && d.h > 0 && d.w <= 5_000 && d.h <= 5_000
}

type Checked = { items: Embed[]; updates: Array<{ field: FieldRecord; value: string | null; drawing: Drawing | null }>; missing: string[] }

/** Checks what a signer entered against their fields: types, choices and what is required. */
export function check(mine: FieldRecord[], values: Record<string, FieldValue>): Checked {
  const known = new Set(mine.map((f) => f.id))
  const strangers = Object.keys(values).filter((id) => !known.has(id))
  if (strangers.length) throw invalid('Values for fields that are not yours', strangers.slice(0, 5))
  const out: Checked = { items: [], updates: [], missing: [] }
  const issues: string[] = []
  for (const f of mine) {
    if (f.type === 'label') continue
    const v = values[f.id] ?? {}
    const text = typeof v.text === 'string' ? v.text.trim() : ''
    let value: FieldValue | null = null
    if (DRAWN.includes(f.type)) {
      if (v.drawing !== undefined && !drawingOk(v.drawing)) issues.push(`${f.id}: not a drawing`)
      else if (v.drawing) value = { drawing: { d: v.drawing.d, w: v.drawing.w, h: v.drawing.h } }
      else if (text) value = text.length <= 100 ? { text } : (issues.push(`${f.id}: too long`), null)
    } else if (f.type === 'checkbox') {
      value = v.checked ? { checked: true } : null
    } else if (text) {
      if (text.length > 500) issues.push(`${f.id}: too long`)
      else if (f.type === 'email' && !EMAIL.test(text)) issues.push(`${f.id}: not a mail address`)
      else if (f.type === 'number' && !/^-?\d+(?:[.,]\d+)?$/.test(text)) issues.push(`${f.id}: not a number`)
      else if (f.type === 'dropdown' && !options(f).includes(text)) issues.push(`${f.id}: not one of the choices`)
      else value = { text }
    }
    if (!value) {
      if (f.required) out.missing.push(f.id)
      continue
    }
    out.items.push({ type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, value })
    out.updates.push({ field: f, value: value.text ?? (value.checked ? 'true' : null), drawing: value.drawing ?? null })
  }
  if (issues.length) throw invalid('Some fields hold values that do not fit', issues)
  if (out.missing.length) throw invalid(`${out.missing.length} required field(s) are empty`, out.missing)
  return out
}

/** Why the signer cannot sign now, or null. */
export function blocked(doc: DocumentRecord, signer: SignerRecord, signers: SignerRecord[], now = Date.now()): string | null {
  if (doc.status !== 'sent') return 'not_open'
  if (signer.status !== 'pending') return 'done'
  if (doc.expiresAt && new Date(doc.expiresAt).getTime() <= now) return 'expired'
  if (!turn(doc, signers).some((s) => s.id === signer.id)) return 'not_your_turn'
  return null
}

const MESSAGES: Record<string, string> = {
  not_open: 'The document is not open for signing',
  done: 'You signed or declined already',
  expired: 'The time to sign has run out',
  not_your_turn: 'Others sign before you',
}

export function refuse(code: string): never {
  throw conflict(MESSAGES[code] ?? code, code)
}

/** The fields one signer fills in. */
export async function fieldsFor(ctx: Pick<Ctx, 'db'>, doc: string, signer: string): Promise<FieldRecord[]> {
  return (await fieldsOf(ctx, doc)).filter((f) => f.signer === signer)
}

/**
 * Puts a signature into the PDF: checks the turn and the values, writes them
 * onto a new version of the working copy and marks the signer signed.
 * Retried when someone else signed in between. `byLink` when the signer came
 * through their link: then nobody was signed in, and the trail names no actor.
 * Runs as the app.
 */
export async function applySignature(ctx: Ctx, signerId: string, values: Record<string, FieldValue>, opts: { byLink?: boolean } = {}, now = new Date()): Promise<SignerRecord> {
  for (let attempt = 1; ; attempt++) {
    const signer = await ctx.db.collection('signers').get(signerId)
    if (!signer) throw conflict('No such signer', 'not_found')
    const doc = await ctx.db.collection('documents').get(signer.document)
    if (!doc) throw conflict('No such document', 'not_found')
    const reason = blocked(doc, signer, await signersOf(ctx, doc.id), now.getTime())
    if (reason) refuse(reason)
    const checked = check(await fieldsFor(ctx, doc.id, signer.id), values)
    const { bytes } = await ctx.files.read(doc.file.id)
    if (doc.fileSha256 && (await sha256Hex(bytes)) !== doc.fileSha256) throw conflict('The PDF was changed outside OpenSignature since it was sent', 'changed')
    let out: Uint8Array
    try {
      out = await embed(bytes, checked.items)
    } catch (e) {
      if (e instanceof PdfError) throw invalid(e.message)
      throw e
    }
    const sha = await sha256Hex(out)
    const file = await ctx.files.upload({ collection: 'documents', field: 'file', name: doc.file.name, contentType: 'application/pdf' }, out)
    const at = now.toISOString()
    const name = (await signerName(ctx, signer)).slice(0, 120)
    // Files cannot take part in atomic writes; the working copy's version is what orders signers.
    try {
      await ctx.db.collection('documents').update(doc.id, { file, fileSha256: sha }, { expectedVersion: doc.version })
    } catch (err) {
      if (isStale(err) && attempt < ATTEMPTS) continue
      throw err
    }
    await ctx.db.collection('signers').update(signer.id, { status: 'signed', signedAt: at, submission: null, ...(signer.person && opts.byLink ? { byLink: true } : {}) })
    for (const u of checked.updates) await ctx.db.collection('fields').update(u.field.id, { value: u.value, drawing: u.drawing, filledAt: at })
    await ctx.db.collection('activities').insert({
      document: doc.id,
      signer: signer.id,
      kind: 'signed',
      name,
      ...(signer.address ? { address: signer.address } : {}),
      ...(signer.person && !opts.byLink ? { actor: signer.person } : {}),
      sha256: sha,
    })
    return (await ctx.db.collection('signers').get(signer.id))!
  }
}

/** A signer declines: the document ends for everyone. Runs as the app. */
export async function applyDecline(ctx: Ctx, signerId: string, reason: string, opts: { byLink?: boolean } = {}, now = new Date()): Promise<void> {
  const signer = await ctx.db.collection('signers').get(signerId)
  if (!signer) throw conflict('No such signer', 'not_found')
  const doc = await ctx.db.collection('documents').get(signer.document)
  if (!doc) throw conflict('No such document', 'not_found')
  if (doc.status !== 'sent') refuse('not_open')
  if (signer.status !== 'pending') refuse('done')
  const at = now.toISOString()
  const text = reason.trim().slice(0, 500)
  await ctx.db.collection('signers').update(signer.id, { status: 'declined', declinedAt: at, reason: text || null, submission: null })
  await ctx.db.collection('documents').transition(doc.id, 'decline', { data: { reason: text || null, endedAt: at, waitingFor: [] } })
  await ctx.db.collection('activities').insert({
    document: doc.id,
    signer: signer.id,
    kind: 'declined',
    name: (await signerName(ctx, signer)).slice(0, 120),
    ...(signer.address ? { address: signer.address } : {}),
    ...(signer.person && !opts.byLink ? { actor: signer.person } : {}),
    ...(text ? { detail: text } : {}),
  })
}
