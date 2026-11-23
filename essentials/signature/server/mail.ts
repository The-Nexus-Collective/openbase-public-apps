import { OpenBaseError } from '@openbase/app-sdk/server'
import { fill, formatDate, publicStrings } from '../shared/strings'
import { MAIL_STATES } from '../openbase.app'
import { loadSettings, log, personName, signersOf, signingLink, turn } from './model'
import type { Ctx, DocumentRecord, SignerRecord } from './model'

export type MailKind = 'invite' | 'reminder' | 'completed' | 'cancelled' | 'code' | 'forward'
type Sent = (typeof MAIL_STATES)[number]
type Attachment = { name: string; mediaType: string; bytes: Uint8Array }

/** Attachments go along up to this size; larger files are fetched from the signing page. */
const MAX_ATTACHMENTS = 9 * 1024 * 1024

export async function senderAccount(ctx: Ctx): Promise<{ id: string; from?: string } | null> {
  const accounts = (await ctx.mailboxes.accounts()).filter((a) => a.kind === 'shared' && a.canSend)
  if (!accounts.length) return null
  const wanted = (await loadSettings(ctx))?.fromAddress?.trim().toLowerCase()
  const match = wanted ? accounts.find((a) => a.addresses.some((x) => x.toLowerCase() === wanted)) : undefined
  return match ? { id: match.id, from: match.addresses.find((x) => x.toLowerCase() === wanted) } : { id: accounts[0]!.id }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

type Compose = { name: string | null; sender: string; title: string; message?: string | null; link?: string | null; until?: string | null; code?: string; tooLarge?: boolean }

export function compose(kind: MailKind, locale: string, c: Compose): { subject: string; text: string; html: string } {
  const m = publicStrings(locale).mail
  const v = { title: c.title, sender: c.sender, code: c.code ?? '' }
  const subject = fill({ invite: m.inviteSubject, reminder: m.reminderSubject, completed: m.completedSubject, cancelled: m.cancelledSubject, code: m.codeSubject, forward: m.forwardSubject }[kind], v)
  const lead = fill({ invite: m.inviteBody, reminder: m.reminderBody, completed: m.completedBody, cancelled: m.cancelledBody, code: m.codeBody, forward: m.forwardBody }[kind], v)
  const button = kind === 'invite' || kind === 'reminder' ? m.review : m.open
  const showLink = !!c.link && kind !== 'cancelled' && kind !== 'code' && kind !== 'forward'
  const message = (kind === 'invite' || kind === 'reminder') && c.message ? c.message : null
  const until = (kind === 'invite' || kind === 'reminder') && c.until ? fill(m.until, { date: formatDate(c.until, locale) }) : null
  const hello = c.name ? fill(m.hello, { name: c.name }) : null
  const footer = fill(m.footer, v)
  const text = [
    ...(hello ? [hello, ''] : []),
    lead,
    ...(message ? ['', fill(m.messageFrom, v), message] : []),
    ...(until ? ['', until] : []),
    ...(c.tooLarge ? ['', m.tooLarge] : []),
    ...(showLink ? ['', `${button}: ${c.link}`] : []),
    '',
    '—',
    footer,
  ].join('\n')
  const html = `<!doctype html><html lang="${esc(locale)}"><body style="margin:0;background:#f4f4f5;padding:24px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111111">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px">
<p style="margin:0 0 6px;color:#71717a;font-size:13px;letter-spacing:.08em;text-transform:uppercase">OpenSignature</p>
<h1 style="margin:0 0 20px;font-size:22px;line-height:1.25">${esc(c.title)}</h1>
${hello ? `<p style="margin:0 0 8px">${esc(hello)}</p>` : ''}
<p style="margin:0 0 20px;line-height:1.55">${esc(lead)}</p>
${kind === 'code' ? `<p style="margin:0 0 20px;font-family:ui-monospace,Menlo,monospace;font-size:28px;font-weight:700;letter-spacing:.2em">${esc(c.code ?? '')}</p>` : ''}
${message ? `<div style="margin:0 0 20px;padding:12px 16px;border-left:3px solid #7c3aed;background:#faf5ff;border-radius:6px"><p style="margin:0 0 4px;color:#71717a;font-size:13px">${esc(fill(m.messageFrom, v))}</p><p style="margin:0;white-space:pre-wrap;line-height:1.5">${esc(message)}</p></div>` : ''}
${until ? `<p style="margin:0 0 20px;color:#52525b">${esc(until)}</p>` : ''}
${c.tooLarge ? `<p style="margin:0 0 20px;color:#52525b">${esc(m.tooLarge)}</p>` : ''}
${showLink ? `<p style="margin:0 0 8px"><a href="${esc(c.link!)}" style="display:inline-block;background:#6d28d9;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">${esc(button)}</a></p>` : ''}
<p style="margin:28px 0 0;color:#a1a1aa;font-size:12px">${esc(footer)}</p>
</div></body></html>`
  return { subject, text, html }
}

/**
 * Sends one mail from the app's shared mailbox: what came of it, never an error. `busy` when
 * another run is sending the same mail (same idempotency key) right now; that run records it.
 */
export async function deliver(ctx: Ctx, to: string, mail: { subject: string; text: string; html: string }, idempotencyKey: string, attachments: Attachment[] = []): Promise<Sent | 'busy'> {
  try {
    const account = await senderAccount(ctx)
    if (!account) return 'not_set_up'
    const out = await ctx.mailboxes.send({ account: account.id, ...(account.from ? { from: account.from } : {}), to: [to], ...mail, ...(attachments.length ? { attachments } : {}), idempotencyKey })
    return out.suppressed.length ? 'suppressed' : 'sent'
  } catch (err) {
    if (err instanceof OpenBaseError) {
      if (err.code === 'conflict') return 'busy'
      if (err.code === 'limit' || err.status === 429) return 'limit'
      if (err.code === 'not_found' || err.code === 'forbidden' || err.code === 'unavailable') return 'not_set_up'
    }
    return 'failed'
  }
}

/** The finished PDF and certificate as attachments, unless together they are too large to mail. */
export async function finishedFiles(ctx: Ctx, doc: DocumentRecord): Promise<{ attachments: Attachment[]; tooLarge: boolean }> {
  const files = [doc.signed, doc.certificate].filter((f): f is NonNullable<typeof f> => !!f)
  if (files.reduce((n, f) => n + f.size, 0) > MAX_ATTACHMENTS) return { attachments: [], tooLarge: true }
  const attachments: Attachment[] = []
  for (const f of files) {
    const { bytes } = await ctx.files.read(f.id)
    attachments.push({ name: f.name, mediaType: 'application/pdf', bytes })
  }
  return { attachments, tooLarge: false }
}

type Owed = { kind: 'invite' | 'reminder' | 'completed' | 'cancelled'; key: string }

/** The mail a signer is owed now; `mailedKey` remembers the last one that went out. */
export function owed(doc: DocumentRecord, s: SignerRecord, current: boolean): Owed | null {
  if (doc.kind !== 'document' || (!s.person && !s.address)) return null
  const invited = !!s.mailedKey && (s.mailedKey.startsWith('invite:') || s.mailedKey.startsWith('remind:'))
  if (doc.status === 'sent' && s.status === 'pending' && current) {
    const invite = `invite:${s.nonce ?? '-'}`
    if (s.remindAt && invited && (s.mailedKey === invite || s.mailedKey!.startsWith('remind:'))) return { kind: 'reminder', key: `remind:${s.remindAt}` }
    return { kind: 'invite', key: invite }
  }
  if (doc.status === 'completed') return { kind: 'completed', key: 'completed' }
  if (doc.status === 'cancelled' && invited && s.status === 'pending') return { kind: 'cancelled', key: 'cancelled' }
  return null
}

async function notifyMember(ctx: Ctx, doc: DocumentRecord, s: SignerRecord, o: Owed, sender: string): Promise<Sent> {
  const t = publicStrings(doc.language)
  const body = fill({ invite: t.mail.inviteBody, reminder: t.mail.reminderBody, completed: t.mail.completedBody, cancelled: t.mail.cancelledBody }[o.kind], { title: doc.title, sender })
  try {
    await ctx.notify({
      to: [s.person!],
      record: { collection: 'documents', id: doc.id },
      title: doc.title,
      body,
      path: o.kind === 'invite' || o.kind === 'reminder' ? `/sign/${s.id}` : `/documents/${doc.id}`,
      key: `${s.id}:${o.key}`,
      group: `document:${doc.id}`,
    })
    return 'notified'
  } catch {
    return 'failed'
  }
}

/** Sends every signer of the document the mail or notification they are owed, once. Runs as the app. */
export async function syncMail(ctx: Ctx, documentId: string): Promise<void> {
  const doc = await ctx.db.collection('documents').get(documentId)
  if (!doc || doc.kind !== 'document' || doc.status === 'draft') return
  const signers = await signersOf(ctx, doc.id)
  const current = new Set(turn(doc, signers).map((s) => s.id))
  let sender: string | null = null
  let files: Awaited<ReturnType<typeof finishedFiles>> | null = null
  for (const s of signers) {
    const o = owed(doc, s, current.has(s.id))
    if (!o || s.mailedKey === o.key) continue
    sender ??= (await personName(ctx, doc.owner)) ?? 'OpenSignature'
    let state: Sent | 'busy'
    if (s.person) state = await notifyMember(ctx, doc, s, o, sender)
    else {
      if (o.kind === 'completed') files ??= await finishedFiles(ctx, doc)
      const mail = compose(o.kind, doc.language, {
        name: s.name ?? null,
        sender,
        title: doc.title,
        message: doc.message ?? null,
        link: await signingLink(ctx, doc, s),
        until: doc.expiresAt ?? null,
        tooLarge: o.kind === 'completed' && !!files?.tooLarge,
      })
      state = await deliver(ctx, s.address!, mail, `${s.id}:${o.key}`, o.kind === 'completed' ? (files?.attachments ?? []) : [])
    }
    if (state === 'busy') continue
    if (state === 'sent' || state === 'suppressed' || state === 'notified') {
      // Triggers can run side by side; the send is idempotent, so the run that records it first logs it.
      if ((await ctx.db.collection('signers').get(s.id))?.mailedKey === o.key) continue
      await ctx.db.collection('signers').update(s.id, { mailedKey: o.key, mailState: state })
      if (o.kind === 'invite' || o.kind === 'reminder') await log(ctx, { document: doc.id, kind: o.kind === 'invite' ? 'invited' : 'reminded', signer: s })
    } else if (s.mailState !== state) {
      await ctx.db.collection('signers').update(s.id, { mailState: state })
      await log(ctx, { document: doc.id, kind: 'mail_failed', signer: s, detail: state })
    }
  }
}
