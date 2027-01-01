import { OpenBaseError } from '@openbase/app-sdk/server'
import { fill, formatDate, publicStrings } from '../shared/strings'
import { MAIL_STATES } from '../openbase.app'
import { documentLink, loadSettings, log, memberSigningLink, personName, signerName, signersOf, signingLink, turn } from './model'
import type { Ctx, DocumentRecord, SignerRecord } from './model'

export type MailKind = 'invite' | 'reminder' | 'completed' | 'cancelled' | 'code' | 'forward' | 'sent' | 'signed' | 'declined' | 'expired'
export type Recipient = string | { person: string }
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

type Compose = {
  name: string | null
  sender: string
  title: string
  message?: string | null
  link?: string | null
  until?: string | null
  code?: string
  tooLarge?: boolean
  signer?: string | null
  signers?: string | null
  waiting?: string | null
  reason?: string | null
  signed?: number
  total?: number
}

export function compose(kind: MailKind, locale: string, c: Compose): { subject: string; text: string; html: string } {
  const m = publicStrings(locale).mail
  const v = {
    title: c.title,
    sender: c.sender,
    code: c.code ?? '',
    signer: c.signer ?? '',
    signers: c.signers ?? '',
    reason: c.reason ?? '',
    signed: c.signed ?? 0,
    total: c.total ?? 0,
  }
  const subject = fill(
    {
      invite: m.inviteSubject,
      reminder: m.reminderSubject,
      completed: m.completedSubject,
      cancelled: m.cancelledSubject,
      code: m.codeSubject,
      forward: m.forwardSubject,
      sent: m.sentSubject,
      signed: m.signedSubject,
      declined: m.declinedSubject,
      expired: m.expiredSubject,
    }[kind],
    v,
  )
  const lead = fill(
    {
      invite: m.inviteBody,
      reminder: m.reminderBody,
      completed: m.completedBody,
      cancelled: m.cancelledBody,
      code: m.codeBody,
      forward: m.forwardBody,
      sent: m.sentBody,
      signed: m.signedBody,
      declined: m.declinedBody,
      expired: m.expiredBody,
    }[kind],
    v,
  )
  const button = kind === 'invite' || kind === 'reminder' ? m.review : m.open
  const showLink = !!c.link && kind !== 'cancelled' && kind !== 'code' && kind !== 'forward'
  const message = (kind === 'invite' || kind === 'reminder') && c.message ? c.message : null
  const until = (kind === 'invite' || kind === 'reminder' || kind === 'sent') && c.until ? fill(m.until, { date: formatDate(c.until, locale) }) : null
  const waiting = kind === 'signed' && c.waiting ? fill(m.waitingOn, { signers: c.waiting }) : null
  const reason = kind === 'declined' && c.reason ? fill(m.reason, { reason: c.reason }) : null
  const hello = c.name ? fill(m.hello, { name: c.name }) : null
  const footer = fill(m.footer, v)
  const text = [
    ...(hello ? [hello, ''] : []),
    lead,
    ...(message ? ['', fill(m.messageFrom, v), message] : []),
    ...(waiting ? ['', waiting] : []),
    ...(reason ? ['', reason] : []),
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
${waiting ? `<p style="margin:0 0 20px;color:#52525b">${esc(waiting)}</p>` : ''}
${reason ? `<p style="margin:0 0 20px;color:#52525b">${esc(reason)}</p>` : ''}
${until ? `<p style="margin:0 0 20px;color:#52525b">${esc(until)}</p>` : ''}
${c.tooLarge ? `<p style="margin:0 0 20px;color:#52525b">${esc(m.tooLarge)}</p>` : ''}
${showLink ? `<p style="margin:0 0 8px"><a href="${esc(c.link!)}" style="display:inline-block;background:#6d28d9;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">${esc(button)}</a></p>` : ''}
<p style="margin:28px 0 0;color:#a1a1aa;font-size:12px">${esc(footer)}</p>
</div></body></html>`
  return { subject, text, html }
}

/**
 * Sends one mail from the app's shared mailbox, or from the workspace's default
 * `noreply` address when no shared mailbox is set up: what came of it, never an
 * error. `busy` when another run is sending the same mail (same idempotency
 * key) right now; that run records it.
 */
export async function deliver(ctx: Ctx, recipient: Recipient, mail: { subject: string; text: string; html: string }, idempotencyKey: string, attachments: Attachment[] = []): Promise<Sent | 'busy'> {
  try {
    const account = await senderAccount(ctx)
    const out = await ctx.mailboxes.send({
      ...(account ? { account: account.id, ...(account.from ? { from: account.from } : {}) } : {}),
      ...(typeof recipient === 'string' ? { to: [recipient] } : { toPeople: [recipient.person] }),
      ...mail,
      ...(attachments.length ? { attachments } : {}),
      idempotencyKey,
    })
    return out.suppressed.length || out.suppressedPeople?.length ? 'suppressed' : 'sent'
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

/**
 * Sends every signer of the document (external and workspace members) the mail or notification they are owed, once. Runs as the app.
 * Answers what came of each signer's mail in this run; `busy` while another run is sending it.
 */
export async function syncMail(ctx: Ctx, documentId: string): Promise<Map<string, Sent | 'busy'>> {
  const outcome = new Map<string, Sent | 'busy'>()
  const doc = await ctx.db.collection('documents').get(documentId)
  if (!doc || doc.kind !== 'document' || doc.status === 'draft') return outcome
  const signers = await signersOf(ctx, doc.id)
  const current = new Set(turn(doc, signers).map((s) => s.id))
  let sender: string | null = null
  let files: Awaited<ReturnType<typeof finishedFiles>> | null = null
  for (const s of signers) {
    const o = owed(doc, s, current.has(s.id))
    if (!o || s.mailedKey === o.key) continue
    sender ??= (await personName(ctx, doc.owner)) ?? 'OpenSignature'
    let state: Sent | 'busy'
    if (s.person) {
      const notified = await notifyMember(ctx, doc, s, o, sender)
      const selfInvite = o.kind === 'invite' && s.person === doc.owner && signers.length === 1
      if (selfInvite) {
        state = notified
      } else {
        if (o.kind === 'completed') files ??= await finishedFiles(ctx, doc)
        const mail = compose(o.kind, doc.language, {
          name: await personName(ctx, s.person),
          sender,
          title: doc.title,
          message: doc.message ?? null,
          link: o.kind === 'cancelled' ? null : await memberSigningLink(ctx, doc, s),
          until: doc.expiresAt ?? null,
          tooLarge: o.kind === 'completed' && !!files?.tooLarge,
        })
        const mailed = await deliver(ctx, { person: s.person }, mail, `${s.id}:${o.key}`, o.kind === 'completed' ? (files?.attachments ?? []) : [])
        if (mailed === 'busy') state = 'busy'
        else if (mailed === 'sent' || mailed === 'suppressed') state = mailed
        else if (mailed === 'not_set_up' && notified === 'notified') state = 'notified'
        else state = mailed
      }
    } else {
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
    outcome.set(s.id, state)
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
  return outcome
}

async function deliverOwnerMail(ctx: Ctx, doc: DocumentRecord, mail: { subject: string; text: string; html: string }, idempotencyKey: string, attachments: Attachment[] = []): Promise<void> {
  const state = await deliver(ctx, { person: doc.owner }, mail, idempotencyKey, attachments)
  if (state !== 'sent' && state !== 'suppressed' && state !== 'busy') {
    await log(ctx, { document: doc.id, kind: 'mail_failed', actor: doc.owner, detail: state })
  }
}

/** Where a status mail leads the creator: to their own signing page while they still have to sign, which needs no sign-in, else to the document. */
async function ownerLink(ctx: Ctx, doc: DocumentRecord, signers: readonly SignerRecord[]): Promise<string | null> {
  const own = signers.find((s) => s.person === doc.owner && s.status === 'pending')
  return own ? memberSigningLink(ctx, doc, own) : documentLink(ctx, doc)
}

/** Mails the document creator once the document has been sent out for signing. Runs as the app. */
export async function mailOwnerSent(ctx: Ctx, doc: DocumentRecord): Promise<void> {
  const signers = await signersOf(ctx, doc.id)
  if (!signers.length) return
  const owner = await personName(ctx, doc.owner)
  const names = (await Promise.all(signers.map((s) => signerName(ctx, s)))).join(', ')
  const mail = compose('sent', doc.language, {
    name: owner,
    sender: owner ?? 'OpenSignature',
    title: doc.title,
    signers: names,
    until: doc.expiresAt ?? null,
    link: await ownerLink(ctx, doc, signers),
  })
  await deliverOwnerMail(ctx, doc, mail, `owner:${doc.id}:sent`)
}

/** Mails the document creator when one signer signs while others are still pending. Runs as the app. */
export async function mailOwnerSigned(ctx: Ctx, documentId: string, signer: SignerRecord): Promise<void> {
  const doc = await ctx.db.collection('documents').get(documentId)
  if (!doc || doc.kind !== 'document' || doc.status !== 'sent') return
  const signers = await signersOf(ctx, doc.id)
  const pending = signers.filter((s) => s.status === 'pending')
  if (!pending.length) return
  const owner = await personName(ctx, doc.owner)
  const mail = compose('signed', doc.language, {
    name: owner,
    sender: owner ?? 'OpenSignature',
    title: doc.title,
    signer: await signerName(ctx, signer),
    signed: signers.filter((s) => s.status === 'signed').length,
    total: signers.length,
    waiting: (await Promise.all(pending.map((s) => signerName(ctx, s)))).join(', '),
    link: await ownerLink(ctx, doc, signers),
  })
  await deliverOwnerMail(ctx, doc, mail, `owner:${doc.id}:signed:${signer.id}`)
}

/**
 * Mails the document creator once everyone signed, with the signed PDF and
 * completion certificate attached. Skipped if the creator is also one of the
 * signers (syncMail already sends them the completed copy). Runs as the app.
 */
export async function mailOwnerCompleted(ctx: Ctx, doc: DocumentRecord): Promise<void> {
  const signers = await signersOf(ctx, doc.id)
  if (signers.some((s) => s.person === doc.owner)) return
  const owner = await personName(ctx, doc.owner)
  const files = await finishedFiles(ctx, doc)
  const mail = compose('completed', doc.language, {
    name: owner,
    sender: owner ?? 'OpenSignature',
    title: doc.title,
    link: await documentLink(ctx, doc),
    tooLarge: files.tooLarge,
  })
  await deliverOwnerMail(ctx, doc, mail, `owner:${doc.id}:completed`, files.attachments)
}

/** Mails the document creator when a signer declines the document. Runs as the app. */
export async function mailOwnerDeclined(ctx: Ctx, doc: DocumentRecord): Promise<void> {
  const signers = await signersOf(ctx, doc.id)
  const declined = signers.find((s) => s.status === 'declined')
  const owner = await personName(ctx, doc.owner)
  const mail = compose('declined', doc.language, {
    name: owner,
    sender: owner ?? 'OpenSignature',
    title: doc.title,
    signer: declined ? await signerName(ctx, declined) : '—',
    reason: doc.reason ?? null,
    link: await documentLink(ctx, doc),
  })
  await deliverOwnerMail(ctx, doc, mail, `owner:${doc.id}:declined`)
}

/** Mails the document creator when a document expires before everyone signed. Runs as the app. */
export async function mailOwnerExpired(ctx: Ctx, doc: DocumentRecord): Promise<void> {
  const owner = await personName(ctx, doc.owner)
  const mail = compose('expired', doc.language, {
    name: owner,
    sender: owner ?? 'OpenSignature',
    title: doc.title,
    link: await documentLink(ctx, doc),
  })
  await deliverOwnerMail(ctx, doc, mail, `owner:${doc.id}:expired`)
}
