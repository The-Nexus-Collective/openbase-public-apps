import { sha256Hex } from '../shared/bytes'
import { fill, formatMoment, publicStrings } from '../shared/strings'
import { appendPdf, certificatePdf, embed, pageCount, type CertificateSigner } from './pdf'
import { signPdf } from './pdfsign'
import { createCertificate } from './pkcs7'
import { fieldsOf, isUnique, listAll, log, personName, signerName, signersOf } from './model'
import type { Ctx, DocumentRecord, KeyRecord, SignerRecord } from './model'

const DAY = 86_400_000

/** The workspace's signing key, made on first use and renewed shortly before it runs out. Runs as the app. */
export async function ensureKey(ctx: Ctx, now = new Date()): Promise<KeyRecord & { privateKey: string }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const [current] = await ctx.db.collection('keys').list({ where: { scope: 'site' }, limit: 1 })
    if (current?.privateKey && new Date(current.validUntil).getTime() > now.getTime() + DAY) return current as KeyRecord & { privateKey: string }
    const made = await createCertificate({ name: 'OpenSignature', organization: 'OpenBase.one workspace' }, now)
    try {
      const saved = current ? await ctx.db.collection('keys').update(current.id, made, { expectedVersion: current.version }) : await ctx.db.collection('keys').insert({ scope: 'site', ...made })
      return { ...saved, privateKey: made.privateKey }
    } catch (err) {
      if (!isUnique(err)) throw err
    }
  }
  throw new Error('The signing key could not be made')
}

const baseName = (name: string) => name.replace(/\.pdf$/i, '')

async function originalHash(ctx: Ctx, doc: DocumentRecord): Promise<string | null> {
  try {
    const versions = await ctx.files.versions({ collection: 'documents', id: doc.id, field: 'file' })
    const first = versions[versions.length - 1]
    return first ? await sha256Hex((await ctx.files.read(first.id)).bytes) : null
  } catch {
    return null
  }
}

/**
 * Finishes a document every signer signed: flattens the working copy, puts
 * the completion certificate behind it, signs the whole with the workspace's
 * key and keeps the certificate on its own too. Runs as the app.
 */
export async function complete(ctx: Ctx, doc: DocumentRecord, signers: SignerRecord[], now = new Date()): Promise<void> {
  const key = await ensureKey(ctx, now)
  const t = publicStrings(doc.language)
  const { bytes } = await ctx.files.read(doc.file.id)
  const flat = await embed(bytes, [], { flatten: true })
  const fields = await fieldsOf(ctx, doc.id)
  const trail = (await listAll(ctx, 'activities', { document: doc.id })).filter((a) => a.kind !== 'finish_failed')
  const sender = (await personName(ctx, doc.owner)) ?? '—'
  const at = now.toISOString()
  const codeUsed = new Set(trail.filter((a) => a.kind === 'code_sent' && a.signer).map((a) => a.signer!))
  const people: CertificateSigner[] = []
  for (const s of signers) {
    const own = fields.filter((f) => f.signer === s.id && f.type === 'signature')
    const drawn = own.find((f) => f.drawing)?.drawing ?? null
    people.push({
      name: await signerName(ctx, s),
      contact: s.address ?? null,
      via: s.person && !s.byLink ? t.cert.viaApp : codeUsed.has(s.id) ? t.cert.viaCode : t.cert.viaLink,
      signedAt: s.signedAt ? formatMoment(s.signedAt) : null,
      viewedAt: s.viewedAt ? formatMoment(s.viewedAt) : null,
      drawing: drawn,
      typed: drawn ? null : (own.find((f) => f.value)?.value ?? null),
    })
  }
  const original = await originalHash(ctx, doc)
  const certificate = await certificatePdf({
    labels: {
      title: t.cert.title,
      rows: [
        [t.cert.document, doc.title],
        [t.cert.id, doc.id],
        [t.cert.owner, sender],
        [t.cert.sent, doc.sentAt ? formatMoment(doc.sentAt) : '—'],
        [t.cert.completed, formatMoment(at)],
        [t.cert.pages, String(await pageCount(flat))],
        ...(original ? ([[t.cert.original, original]] as Array<[string, string]>) : []),
      ],
      signers: t.cert.signers,
      signedAt: t.cert.signedAt,
      viewedAt: t.cert.viewedAt,
      via: t.cert.via,
      trail: t.cert.trail,
      certificate: t.cert.certificate,
      certificateText: t.cert.certificateText,
      fingerprint: t.cert.fingerprint,
      generated: fill(t.cert.generated, { date: formatMoment(at) }),
    },
    signers: people,
    trail: [
      ...trail.map((a) => ({
        at: formatMoment(a.createdAt),
        text: [t.activity[a.kind], a.name, a.address ? `<${a.address}>` : null, a.kind === 'declined' || a.kind === 'forwarded' ? a.detail : null].filter(Boolean).join(' · '),
      })),
      { at: formatMoment(at), text: t.activity.completed },
    ],
    fingerprint: key.fingerprint,
  })
  const signed = await signPdf(await appendPdf(flat, certificate), key, { name: 'OpenSignature', reason: doc.title, at: now })
  const sha256 = await sha256Hex(signed)
  const base = baseName(doc.file.name)
  const signedRef = await ctx.files.upload({ collection: 'documents', field: 'signed', name: `${base} - signed.pdf`, contentType: 'application/pdf' }, signed)
  const certRef = await ctx.files.upload({ collection: 'documents', field: 'certificate', name: `${base} - certificate.pdf`, contentType: 'application/pdf' }, certificate)
  try {
    await ctx.db.collection('documents').transition(doc.id, 'complete', { data: { signed: signedRef, certificate: certRef, sha256, completedAt: at, signedCount: signers.length, waitingFor: [] } })
  } catch (err) {
    // Two signer updates can finish together; the first run completes, the other one stops here.
    if ((await ctx.db.collection('documents').get(doc.id))?.status === 'completed') return
    throw err
  }
  await ctx.db.collection('activities').insert({ document: doc.id, kind: 'completed', sha256 })
}

/** Minutes until the next try, by how often finishing was tried. After the last one the hourly `finishWaiting` takes over. */
const RETRY_MINUTES = [3, 10, 30]

/**
 * Finishes a sent document once everyone signed. Runs as the app. The platform
 * runs a trigger at most once, so a run that dies halfway would leave the
 * document out for signing for good: the timer for the next try is set before
 * this one starts. A failed try is noted in the trail, each reason once.
 */
export async function advance(ctx: Ctx, documentId: string, tried = 0): Promise<void> {
  const doc = await ctx.db.collection('documents').get(documentId)
  if (!doc || doc.kind !== 'document' || doc.status !== 'sent') return
  const signers = await signersOf(ctx, doc.id)
  if (!signers.length || !signers.every((s) => s.status === 'signed')) return
  const minutes = RETRY_MINUTES[tried]
  if (minutes) await finishAt(ctx, doc.id, new Date(Date.now() + minutes * 60_000), tried + 1)
  try {
    await complete(ctx, doc, signers)
  } catch (err) {
    const detail = (err instanceof Error ? err.message : String(err)).slice(0, 500)
    if (!(await ctx.db.collection('activities').count({ document: doc.id, kind: 'finish_failed', detail }))) await log(ctx, { document: doc.id, kind: 'finish_failed', detail })
  }
}

export async function finishAt(ctx: Ctx, document: string, at: Date, tried: number): Promise<void> {
  await ctx.timers.set({ trigger: 'finish', key: `finish:${document}`, at, data: { document, tried } })
}

/** Has documents finished that are still out although everyone signed, each in a run of its own. Runs as the app. */
export async function finishWaiting(ctx: Ctx): Promise<void> {
  const sent = await listAll(ctx, 'documents', { kind: 'document', status: 'sent' }, { field: 'updatedAt', direction: 'asc' })
  if (!sent.length) return
  const open = new Set((await listAll(ctx, 'signers', { status: 'pending' })).map((s) => s.document))
  const waiting = sent.filter((d) => !open.has(d.id) && d.signerCount !== 0)
  await Promise.all(waiting.slice(0, 50).map((d, i) => finishAt(ctx, d.id, new Date(Date.now() + i * 5_000), RETRY_MINUTES.length)))
}
