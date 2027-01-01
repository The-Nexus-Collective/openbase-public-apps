import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type { RecordOf } from '@openbase/app-sdk'
import type app from '../openbase.app'
import { fromBase64, toBase64Url } from '../shared/bytes'

export type Ctx = ActionContext<(typeof app)['collections']>
type C = (typeof app)['collections']
export type DocumentRecord = RecordOf<C['documents']>
export type SignerRecord = RecordOf<C['signers']>
export type FieldRecord = RecordOf<C['fields']>
export type ActivityRecord = RecordOf<C['activities']>
export type SettingsRecord = RecordOf<C['settings']>
export type KeyRecord = RecordOf<C['keys']>

export const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
export const notFound = (what: string) => new OpenBaseError(404, 'not_found', `${what} not found`)
export const conflict = (message: string, code = 'conflict') => new OpenBaseError(409, code, message)
export const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)

/** The platform refused a second record with the same values in a unique key. */
export const isUnique = (err: unknown): boolean => err instanceof OpenBaseError && err.code === 'conflict' && !!err.issues?.some((i) => i.startsWith('unique'))
/** Someone changed the record since it was read. */
export const isStale = (err: unknown): boolean => err instanceof OpenBaseError && err.status === 409 && !isUnique(err)

const PAGE = 500

/** Every record matching `where`, page by page. */
export async function listAll<K extends keyof C & string>(ctx: Pick<Ctx, 'db'>, collection: K, where: Record<string, unknown>, order: { field: string; direction: 'asc' | 'desc' } = { field: 'createdAt', direction: 'asc' }): Promise<RecordOf<C[K]>[]> {
  const out: RecordOf<C[K]>[] = []
  for (let offset = 0; ; offset += PAGE) {
    const page = (await ctx.db.collection(collection).list({ where: where as never, limit: PAGE, offset, orderBy: order as never })) as RecordOf<C[K]>[]
    out.push(...page)
    if (page.length < PAGE) return out
  }
}

export async function loadSettings(ctx: Pick<Ctx, 'db'>): Promise<SettingsRecord | null> {
  const [s] = await ctx.db.collection('settings').list({ where: { scope: 'site' }, limit: 1 })
  return s ?? null
}

export async function requireDocument(ctx: Pick<Ctx, 'db'>, id: string): Promise<DocumentRecord> {
  const doc = await ctx.db.collection('documents').get(id)
  if (!doc) throw notFound('Document')
  return doc
}

/** The signers of a document in signing order. */
export async function signersOf(ctx: Pick<Ctx, 'db'>, document: string): Promise<SignerRecord[]> {
  return listAll(ctx, 'signers', { document }, { field: 'position', direction: 'asc' })
}

export async function fieldsOf(ctx: Pick<Ctx, 'db'>, document: string): Promise<FieldRecord[]> {
  return listAll(ctx, 'fields', { document })
}

/** Whose turn it is: everyone still pending when signing in parallel, else the first of them. */
export function turn(doc: Pick<DocumentRecord, 'order' | 'status'>, signers: SignerRecord[]): SignerRecord[] {
  if (doc.status !== 'sent') return []
  const pending = signers.filter((s) => s.status === 'pending')
  return doc.order === 'parallel' ? pending : pending.slice(0, 1)
}

export function newSecret(bytes = 32): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)))
}

async function mac(linkKey: string, signer: string, nonce: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', fromBase64(linkKey) as Uint8Array<ArrayBuffer>, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${signer}:${nonce}`)))
  return toBase64Url(sig.subarray(0, 24))
}

type LinkOf = Pick<SignerRecord, 'id' | 'nonce' | 'person' | 'linkKey'>

/** A member's link has a key of their own that only the app reads; the document's key is readable by its owner. */
const linkKeyOf = (doc: Pick<DocumentRecord, 'linkKey'>, signer: LinkOf) => (signer.person ? signer.linkKey : doc.linkKey)

/** The secret part of a signer's link: the signer's id and a MAC over it and the link version. */
export async function signerToken(doc: Pick<DocumentRecord, 'linkKey'>, signer: LinkOf): Promise<string | null> {
  const key = linkKeyOf(doc, signer)
  if (!key || !signer.nonce) return null
  return `${signer.id}_${await mac(key, signer.id, signer.nonce)}`
}

/** The app host serves a path ending in `.<letters>` as a file rather than the app, so new links join with `_`; links sent with `.` still open. */
export const TOKEN = /^([0-9a-f-]{36})[_.]([A-Za-z0-9_-]{32})$/

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** The signer and document a link opens, or null for a wrong, renewed or foreign link. Reads as the app. */
export async function byToken(ctx: Pick<Ctx, 'db'>, token: string): Promise<{ signer: SignerRecord; doc: DocumentRecord } | null> {
  const m = TOKEN.exec(token)
  if (!m) return null
  const signer = await ctx.db.collection('signers').get(m[1]!)
  if (!signer?.nonce) return null
  const doc = await ctx.db.collection('documents').get(signer.document)
  const key = doc?.kind === 'document' ? linkKeyOf(doc, signer) : null
  if (!doc || !key) return null
  return same(await mac(key, signer.id, signer.nonce), m[2]!) ? { signer, doc } : null
}

/** Where signers' links point: the configured public address, else the app's own. */
export async function siteUrl(ctx: Ctx): Promise<string | null> {
  const settings = await loadSettings(ctx)
  const configured = settings?.siteUrl?.trim()
  if (configured && /^https:\/\//i.test(configured)) return configured.replace(/\/+$/, '')
  return appUrl(ctx)
}

async function appUrl(ctx: Ctx): Promise<string | null> {
  try {
    const { apiUrl } = await ctx.apiKeys.address()
    const base = apiUrl.replace(/\/api\/v1\/?$/, '').replace(/\/+$/, '')
    return /^https?:\/\//.test(base) ? base : null
  } catch {
    return null
  }
}

/** An address that opens the file for a few minutes without signing in. The platform answers one relative to the app where its file store signs none. */
export async function fileUrl(ctx: Ctx, file: { id: string } | null | undefined): Promise<string | null> {
  if (!file) return null
  const { url } = await ctx.files.link(file.id)
  if (/^https?:\/\//.test(url)) return url
  const base = await appUrl(ctx)
  return base ? `${base}/${url.replace(/^\/+/, '')}` : null
}

export async function signingLink(ctx: Ctx, doc: DocumentRecord, signer: SignerRecord): Promise<string | null> {
  const token = await signerToken(doc, signer)
  const base = await siteUrl(ctx)
  return token && base ? `${base}/s/${token}` : null
}

/** A member's link, for their own mail only. Makes their key the first time; runs as the app. */
export async function memberSigningLink(ctx: Ctx, doc: DocumentRecord, signer: SignerRecord): Promise<string | null> {
  if (signer.linkKey) return signingLink(ctx, doc, signer)
  try {
    return await signingLink(ctx, doc, await ctx.db.collection('signers').update(signer.id, { linkKey: newSecret(32) }, { expectedVersion: signer.version }))
  } catch (err) {
    if (!isStale(err)) throw err
    const fresh = await ctx.db.collection('signers').get(signer.id)
    return fresh ? memberSigningLink(ctx, doc, fresh) : null
  }
}

export async function documentLink(ctx: Ctx, doc: Pick<DocumentRecord, 'id'>): Promise<string | null> {
  const base = await siteUrl(ctx)
  return base ? `${base}/documents/${doc.id}` : null
}

/** The person's name as the workspace knows it, for mails and the certificate. */
export async function personName(ctx: Ctx, id: string | null | undefined): Promise<string | null> {
  if (!id) return null
  try {
    return (await ctx.people.get(id))?.name ?? null
  } catch {
    return null
  }
}

/** A signer's display name: the member's name, the given name, the address or the role. */
export async function signerName(ctx: Ctx, s: SignerRecord): Promise<string> {
  return (s.person ? await personName(ctx, s.person) : null) ?? s.name ?? s.address ?? s.role ?? '—'
}

export async function log(ctx: Ctx, entry: { document: string; kind: ActivityRecord['kind']; signer?: SignerRecord | null; actor?: string | null; detail?: string | null; sha256?: string | null }): Promise<void> {
  const s = entry.signer
  await ctx.db.collection('activities').insert({
    document: entry.document,
    kind: entry.kind,
    ...(s ? { signer: s.id, name: (await signerName(ctx, s)).slice(0, 120), ...(s.address ? { address: s.address } : {}) } : {}),
    ...(entry.actor ? { actor: entry.actor } : {}),
    ...(entry.detail ? { detail: entry.detail.slice(0, 500) } : {}),
    ...(entry.sha256 ? { sha256: entry.sha256 } : {}),
  })
}

export function owns(ctx: Ctx, doc: DocumentRecord): boolean {
  return ctx.user.role !== 'visitor' && doc.owner === ctx.user.id
}

export function requireOwner(ctx: Ctx, doc: DocumentRecord): void {
  if (!owns(ctx, doc)) throw forbidden('Only the owner of the document may do this')
}

export function requireDraft(doc: DocumentRecord): void {
  if (doc.status !== 'draft') throw conflict('The document was sent already; it can no longer be changed', 'not_draft')
}

/** Whether the person may start documents from a template: their own, one shared with them, or one offered to every member. */
export function mayUse(ctx: Ctx, doc: DocumentRecord): boolean {
  if (ctx.user.role === 'visitor' || doc.kind !== 'template') return false
  return doc.owner === ctx.user.id || !!doc.public || (doc.viewers ?? []).includes(ctx.user.id)
}

export type Progress = { signerCount: number; signedCount: number; waitingFor: string[] }

/** How far signing got, as other apps read it: how many sign, how many signed, and the roles (or names) whose turn it is. */
export async function progressOf(ctx: Ctx, doc: Pick<DocumentRecord, 'order' | 'status'>, signers: SignerRecord[]): Promise<Progress> {
  return {
    signerCount: signers.length,
    signedCount: signers.filter((s) => s.status === 'signed').length,
    waitingFor: await Promise.all(turn(doc, signers).map(async (s) => (s.role ?? (await signerName(ctx, s))).slice(0, 120))),
  }
}

/** Writes how far signing got into a document out for signing, when it changed. Runs as the app. */
export async function syncProgress(ctx: Ctx, id: string): Promise<void> {
  const doc = await ctx.db.collection('documents').get(id)
  if (!doc || doc.kind !== 'document' || doc.status !== 'sent') return
  const next = await progressOf(ctx, doc, await signersOf(ctx, doc.id))
  if (doc.signerCount === next.signerCount && doc.signedCount === next.signedCount && JSON.stringify(doc.waitingFor ?? []) === JSON.stringify(next.waitingFor)) return
  try {
    await ctx.db.collection('documents').update(doc.id, next)
  } catch (err) {
    // A document that ended meanwhile keeps the progress its end wrote.
    if ((await ctx.db.collection('documents').get(doc.id))?.status === 'sent') throw err
  }
}
