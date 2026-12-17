import { createWorker, defineAction, defineTrigger, OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { f, type AppDefinition, type FileRef } from '@openbase/app-sdk'
import { marked } from 'marked'
import app from '../openbase.app'
import {
  LABEL_PREFIX,
  SPECIAL,
  authChecks,
  formatRecipients,
  headerAddresses,
  isAddress,
  normalizeSubject,
  type Account,
  type BookingItem,
  type Bookings,
  type Folder,
  type Invitation,
  type Message,
  type MessagePage,
  type Original,
  type Person,
  type Summary,
  type Thread,
} from '../shared/mail'
import { parseInvite } from './ics'
import { BOOKING_MODELS, EXTRACT_SCHEMA, EXTRACT_SYSTEM, fromMarkup, fromModel, htmlToText, keyOf, linksOf, type Draft } from './bookings'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>
type RawAccount = Awaited<ReturnType<Ctx['mailboxes']['accounts']>>[number]
type RawSummary = Awaited<ReturnType<Ctx['mailboxes']['list']>>['items'][number]
type RawFolder = Awaited<ReturnType<Ctx['mailboxes']['folders']>>[number]

const SYSTEM_FLAGS = new Set(['\\Seen', '\\Flagged', '\\Answered', '\\Draft', '\\Deleted', '\\Recent'])

function toFolder(raw: RawFolder): Folder {
  const role = raw.name.toUpperCase() === 'INBOX' ? 'inbox' : (raw.specialUse && SPECIAL[raw.specialUse]) || 'other'
  return { id: raw.id, name: raw.name, role, messages: raw.messages, unseen: raw.unseen }
}

const ROLE_ORDER = ['inbox', 'drafts', 'sent', 'archive', 'junk', 'trash', 'other']

function sortFolders(folders: Folder[]): Folder[] {
  return [...folders].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name))
}

function toSummary(raw: RawSummary): Summary {
  const flags = raw.flags ?? []
  return {
    mailbox: raw.mailbox,
    uid: raw.uid,
    messageId: raw.messageId,
    subject: raw.subject,
    from: raw.from,
    to: raw.to,
    cc: raw.cc,
    date: raw.date ?? raw.receivedAt,
    seen: flags.includes('\\Seen'),
    flagged: flags.includes('\\Flagged'),
    answered: flags.includes('\\Answered'),
    draft: flags.includes('\\Draft'),
    labels: flags.filter((x) => !SYSTEM_FLAGS.has(x) && x.startsWith(LABEL_PREFIX)).map((x) => x.slice(LABEL_PREFIX.length)),
    hasAttachments: raw.hasAttachments,
    size: raw.size,
    preview: raw.preview ?? '',
    threadId: raw.threadId ?? `${raw.mailbox}:${raw.uid}`,
  }
}

function compareAccounts(a: { kind: string; name: string; connected?: boolean }, b: { kind: string; name: string; connected?: boolean }): number {
  if (a.kind === b.kind && !!a.connected !== !!b.connected) return a.connected ? 1 : -1
  return a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'person' ? -1 : 1
}

function toAccount(raw: RawAccount, rawFolders: RawFolder[]): Account {
  return {
    id: raw.id,
    kind: raw.kind,
    ...(raw.connected ? { connected: true } : {}),
    name: raw.name,
    addresses: raw.addresses,
    primary: raw.primary,
    canSend: raw.canSend,
    folders: sortFolders(rawFolders.map(toFolder)),
  }
}

async function loadAccounts(ctx: Ctx): Promise<Account[]> {
  const accounts = await ctx.mailboxes.accounts()
  const out = await Promise.all(accounts.map(async (a) => toAccount(a, await ctx.mailboxes.folders(a.id))))
  return out.sort(compareAccounts)
}

async function accountOf(ctx: Ctx, mailbox: string): Promise<{ account: Account; folder: Folder }> {
  const accounts = [...(await ctx.mailboxes.accounts())].sort(compareAccounts)
  for (const raw of accounts) {
    const account = toAccount(raw, await ctx.mailboxes.folders(raw.id))
    const folder = account.folders.find((x) => x.id === mailbox)
    if (folder) return { account, folder }
  }
  throw new OpenBaseError(404, 'not_found', 'No such folder')
}

/** A list as JSON, or written out as text the way people and assistants do: `["a@x.com"]`, `a@x.com, b@y.com`. */
function listFrom(value: string): unknown {
  const text = value.trim()
  if (text.startsWith('[')) {
    try {
      return JSON.parse(text) as unknown
    } catch {
      return value
    }
  }
  return text.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean)
}

function strings(value: unknown, max: number, what: string): string[] {
  if (value == null) return []
  const list = typeof value === 'string' ? listFrom(value) : value
  if (!Array.isArray(list) || list.length > max || list.some((v) => typeof v !== 'string')) throw new OpenBaseError(400, 'invalid', `${what} must be a list of at most ${max} mail addresses`)
  return list as string[]
}

function uidsOf(value: unknown): number[] {
  const raw = typeof value === 'string' ? listFrom(value) : typeof value === 'number' ? [value] : value
  if (!Array.isArray(raw) || !raw.length || raw.length > 500) throw new OpenBaseError(400, 'invalid', 'uids must be 1 to 500 message numbers')
  const list = raw.map((v) => (typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : v))
  if (list.some((v) => typeof v !== 'number' || !Number.isInteger(v) || v < 1)) throw new OpenBaseError(400, 'invalid', 'uids must be 1 to 500 message numbers')
  return list as number[]
}

function addresses(value: unknown, what: string): string[] {
  const list = strings(value, 100, what).map((a) => (/<([^<>]+)>\s*$/.exec(a)?.[1] ?? a).trim().toLowerCase()).filter(Boolean)
  const bad = list.filter((a) => !isAddress(a))
  if (bad.length) throw new OpenBaseError(400, 'invalid', `Not a mail address: ${bad.slice(0, 3).join(', ')}`)
  return Array.from(new Set(list))
}

const overview = defineAction(
  app,
  { description: "The person's mail accounts (own and shared) with their folders and unread counts", effect: 'read', input: {} },
  async (_input, ctx) => ({ accounts: await loadAccounts(ctx) }),
)

const messages = defineAction(
  app,
  {
    description: 'Lists mail in a folder, newest first, optionally only unread or matching words; `before` pages to older mail',
    effect: 'read',
    input: {
      folder: f.string({ required: true, maxLength: 200, description: 'Folder id from the overview' }),
      before: f.number({ integer: true, min: 1 }),
      query: f.string({ maxLength: 200 }),
      unread: f.boolean(),
      limit: f.number({ integer: true, min: 1, max: 100 }),
    },
  },
  async (input, ctx): Promise<MessagePage> => {
    const page = await ctx.mailboxes.list({
      mailbox: input.folder,
      before: input.before ?? undefined,
      query: input.query?.trim() || undefined,
      unread: input.unread ?? undefined,
      limit: input.limit ?? 50,
    })
    return { items: page.items.map(toSummary), next: page.next, folder: null, account: null }
  },
)

const STARRED_SCAN = 4

const starred = defineAction(
  app,
  { description: 'Starred mail of one account across its inbox, archive and sent mail, newest first', effect: 'read', input: { account: f.string({ required: true, maxLength: 200 }) } },
  async (input, ctx) => {
    const account = (await loadAccounts(ctx)).find((a) => a.id === input.account)
    if (!account) throw new OpenBaseError(404, 'not_found', 'No such account')
    const scanned = await Promise.all(
      account.folders.filter((x) => x.role === 'inbox' || x.role === 'archive' || x.role === 'sent' || x.role === 'other').map(async (folder) => {
        const flagged: Summary[] = []
        let before: number | undefined
        for (let i = 0; i < STARRED_SCAN; i++) {
          const page = await ctx.mailboxes.list({ mailbox: folder.id, before, limit: 100 })
          flagged.push(...page.items.map(toSummary).filter((s) => s.flagged))
          if (!page.next) break
          before = page.next
        }
        return flagged
      }),
    )
    const found = scanned.flat()
    return { items: found.sort((a, b) => b.date.localeCompare(a.date)) }
  },
)

const search = defineAction(
  app,
  {
    description: 'Searches the folders of the person’s accounts for words in sender, recipients, subject and text; without `account` all accounts',
    effect: 'read',
    input: { account: f.string({ maxLength: 200, description: 'Account id, or one of its addresses or its name' }), query: f.string({ required: true, maxLength: 200 }) },
  },
  async (input, ctx) => {
    const all = await loadAccounts(ctx)
    const wanted = input.account?.trim().toLowerCase()
    const accounts = wanted ? all.filter((a) => a.id === input.account || a.name.toLowerCase() === wanted || a.addresses.includes(wanted)) : all
    if (wanted && !accounts.length) throw new OpenBaseError(404, 'not_found', `No such account; the person's accounts: ${all.map((a) => `${a.name} (${a.id})`).join(', ')}`)
    const query = input.query.trim()
    if (!query) return { items: [] as (Summary & { folder: string })[] }
    const pages = await Promise.all(
      accounts.flatMap((account) =>
        account.folders.filter((x) => x.role !== 'trash' && x.role !== 'junk').map(async (folder) => (await ctx.mailboxes.list({ mailbox: folder.id, query, limit: 50 })).items.map((s) => ({ ...toSummary(s), folder: folder.name }))),
      ),
    )
    return { items: pages.flat().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 150) }
  },
)

async function invitationOf(ctx: Ctx, message: Awaited<ReturnType<Ctx['mailboxes']['read']>>, mine: string[]): Promise<Invitation | null> {
  const part = message.attachments.find((a) => /text\/calendar|application\/ics/i.test(a.mediaType) || /\.ics$/i.test(a.name))
  if (!part || part.size > 512_000) return null
  const file = await ctx.mailboxes.attachment(message.mailbox, message.uid, part.index)
  const parsed = parseInvite(new TextDecoder().decode(file.bytes))
  if (!parsed) return null
  let calendar: string | null = null
  let partstat: string | null = null
  try {
    for (const cal of await ctx.calendars.calendars()) {
      try {
        const ev = await ctx.calendars.event(cal.id, parsed.uid)
        calendar = cal.id
        partstat = ev.attendees.find((a) => mine.includes(a.address.toLowerCase()))?.partstat ?? null
        break
      } catch {
        continue
      }
    }
  } catch {
    calendar = null
  }
  return {
    uid: parsed.uid,
    method: parsed.method,
    summary: parsed.summary,
    start: parsed.start,
    end: parsed.end,
    allDay: parsed.allDay,
    location: parsed.location,
    organizer: parsed.organizer,
    calendar,
    partstat,
    cancelled: parsed.method === 'CANCEL' || parsed.status === 'CANCELLED',
  }
}

function mailGroup(mailbox: string, uid: number): string {
  return `mail:${mailbox}:${uid}`
}

async function readNotifications(ctx: Ctx, mailbox: string, uids: number[]): Promise<void> {
  await Promise.all(uids.map((uid) => ctx.notifications.read({ group: mailGroup(mailbox, uid) })))
}

const message = defineAction(
  app,
  {
    description: 'Reads one mail with its text, HTML, attachments and a calendar invitation it carries',
    effect: 'read',
    input: { mailbox: f.string({ required: true, maxLength: 200 }), uid: f.number({ required: true, integer: true, min: 1 }) },
  },
  async (input, ctx): Promise<Message> => {
    const [raw, { account }] = await Promise.all([ctx.mailboxes.read(input.mailbox, input.uid), accountOf(ctx, input.mailbox)])
    const mine = account.addresses.map((a) => a.toLowerCase())
    return {
      ...toSummary(raw),
      replyTo: raw.replyTo,
      inReplyTo: raw.inReplyTo,
      references: raw.references,
      text: raw.text,
      html: raw.html,
      attachments: raw.attachments,
      invitation: await invitationOf(ctx, raw, mine).catch(() => null),
      account: account.id,
    }
  },
)

const original = defineAction(
  app,
  {
    description: 'One mail as it came, every header and part, with what the receiving server found about the sender (SPF, DKIM, DMARC)',
    effect: 'read',
    input: { mailbox: f.string({ required: true, maxLength: 200 }), uid: f.number({ required: true, integer: true, min: 1 }) },
  },
  async (input, ctx): Promise<Original> => {
    try {
      const { bytes, size } = await ctx.mailboxes.source(input.mailbox, input.uid)
      const source = new TextDecoder().decode(bytes)
      return { source, size, checks: authChecks(source) }
    } catch (err) {
      if (err instanceof OpenBaseError && err.code === 'limit') return { source: null, size: 0, checks: [] }
      throw err
    }
  },
)

const thread = defineAction(
  app,
  {
    description: 'The conversation a mail belongs to: the earlier and later mail of the same conversation, from inbox, archive, sent mail and the person’s folders',
    effect: 'read',
    input: { mailbox: f.string({ required: true, maxLength: 200 }), uid: f.number({ required: true, integer: true, min: 1 }) },
  },
  async (input, ctx): Promise<Thread> => {
    const [raw, { account }] = await Promise.all([ctx.mailboxes.read(input.mailbox, input.uid), accountOf(ctx, input.mailbox)])
    const self = toSummary(raw)
    const subject = normalizeSubject(raw.subject)
    if (!subject) return { subject: raw.subject, items: [self] }
    const folders = account.folders.filter((x) => x.role === 'inbox' || x.role === 'sent' || x.role === 'archive' || x.role === 'other')
    const pages = await Promise.all(folders.map((x) => ctx.mailboxes.list({ mailbox: x.id, query: subject.slice(0, 120), limit: 30 }).then((p) => p.items).catch(() => [])))
    const seen = new Set<string>()
    const items: Summary[] = []
    for (const s of [raw as RawSummary, ...pages.flat()]) {
      const key = s.messageId ?? `${s.mailbox}:${s.uid}`
      if (seen.has(key) || toSummary(s).threadId !== self.threadId) continue
      seen.add(key)
      items.push(toSummary(s))
    }
    items.sort((a, b) => a.date.localeCompare(b.date))
    return { subject: raw.subject, items: items.slice(-40) }
  },
)

const flag = defineAction(
  app,
  {
    description: 'Marks mail read or unread, starred, or with a label; `add` and `remove` take flags such as \\Seen and \\Flagged or labels starting with $',
    effect: 'write',
    input: { mailbox: f.string({ required: true, maxLength: 200 }), uids: f.json({ required: true, description: 'Message numbers (uid) in that folder, e.g. [412, 415]' }), add: f.json({ description: 'Flags to set, e.g. ["\\Seen"] or ["\\Flagged", "$Project"]' }), remove: f.json({ description: 'Flags to clear, same form as add' }) },
  },
  async (input, ctx) => {
    const add = strings(input.add, 20, 'add')
    const remove = strings(input.remove, 20, 'remove')
    const allowed = (x: string) => SYSTEM_FLAGS.has(x) || /^\$[\p{L}\p{N} _.-]{1,60}$/u.test(x)
    if ([...add, ...remove].some((x) => !allowed(x) || x === '\\Deleted' || x === '\\Recent')) throw new OpenBaseError(400, 'invalid', 'Unknown flag')
    const uids = uidsOf(input.uids)
    const result = await ctx.mailboxes.flag(input.mailbox, uids, { add, remove })
    if (add.includes('\\Seen')) await readNotifications(ctx, input.mailbox, uids)
    return result
  },
)

const move = defineAction(
  app,
  {
    description: 'Moves mail to another folder of the same account, e.g. archive, spam, inbox or a folder of the person',
    effect: 'write',
    input: { mailbox: f.string({ required: true, maxLength: 200 }), uids: f.json({ required: true, description: 'Message numbers (uid) in that folder, e.g. [412, 415]' }), to: f.string({ required: true, maxLength: 200, description: 'Folder id' }) },
  },
  async (input, ctx) => {
    const uids = uidsOf(input.uids)
    const result = await ctx.mailboxes.move(input.mailbox, uids, input.to)
    await readNotifications(ctx, input.mailbox, uids)
    return result
  },
)

const remove = defineAction(
  app,
  { description: 'Moves mail to the trash; mail already in the trash is deleted for good', effect: 'write', input: { mailbox: f.string({ required: true, maxLength: 200 }), uids: f.json({ required: true, description: 'Message numbers (uid) in that folder, e.g. [412, 415]' }) } },
  async (input, ctx) => {
    const uids = uidsOf(input.uids)
    const result = await ctx.mailboxes.remove(input.mailbox, uids)
    await readNotifications(ctx, input.mailbox, uids)
    return result
  },
)

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

function quoteText(text: string): string {
  return text
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n')
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toUTCString()
}

function personLine(people: Person[]): string {
  return formatRecipients(people)
}

const STYLE = 'font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5'

async function filesFrom(ctx: Ctx, refs: unknown): Promise<{ name: string; mediaType?: string; bytes: Uint8Array }[]> {
  if (refs == null) return []
  if (!Array.isArray(refs) || refs.length > 20) throw new OpenBaseError(400, 'invalid', 'At most 20 attachments')
  const out: { name: string; mediaType?: string; bytes: Uint8Array }[] = []
  for (const ref of refs as FileRef[]) {
    if (!ref || typeof ref !== 'object' || typeof (ref as { id?: unknown }).id !== 'string') throw new OpenBaseError(400, 'invalid', 'Attachment is not a file')
    const { file, bytes } = await ctx.files.read(ref.id)
    out.push({ name: file.name, mediaType: file.contentType, bytes })
  }
  return out
}

type Composed = {
  account: string
  from?: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  text: string
  html: string
  replyTo?: { mailbox: string; uid: number }
  attachments: { name: string; mediaType?: string; bytes: Uint8Array }[]
}

const composeInput = {
  account: f.string({ required: true, maxLength: 200 }),
  from: f.string({ maxLength: 320 }),
  to: f.json({ description: 'Recipient addresses, e.g. ["ada@example.com"]' }),
  cc: f.json({ description: 'Copy addresses, same form as to' }),
  bcc: f.json({ description: 'Blind copy addresses, same form as to' }),
  subject: f.string({ maxLength: 900 }),
  body: f.text({ maxLength: 100_000, description: 'Markdown' }),
  replyMailbox: f.string({ maxLength: 200 }),
  replyUid: f.number({ integer: true, min: 1 }),
  mode: f.enum(['new', 'reply', 'replyAll', 'forward'] as const),
  attachments: f.json({ description: 'FileRefs uploaded into the files collection' }),
  forwardAttachments: f.boolean(),
  draftMailbox: f.string({ maxLength: 200 }),
  draftUid: f.number({ integer: true, min: 1 }),
}

type ComposeInput = {
  account: string
  from?: string | null
  to?: unknown
  cc?: unknown
  bcc?: unknown
  subject?: string | null
  body?: string | null
  replyMailbox?: string | null
  replyUid?: number | null
  mode?: 'new' | 'reply' | 'replyAll' | 'forward' | null
  attachments?: unknown
  forwardAttachments?: boolean | null
}

async function compose(ctx: Ctx, input: ComposeInput): Promise<Composed> {
  const body = input.body ?? ''
  let html = `<div style="${STYLE}">${marked.parse(body, { async: false, gfm: true, breaks: true })}</div>`
  let text = body
  const attachments = await filesFrom(ctx, input.attachments)
  const mode = input.mode ?? 'new'
  let replyTo: Composed['replyTo']
  if (input.replyMailbox && input.replyUid && mode !== 'new') {
    const original = await ctx.mailboxes.read(input.replyMailbox, input.replyUid)
    const who = original.from[0] ? (original.from[0].name || original.from[0].address) : ''
    if (mode === 'forward') {
      const head = [`---------- Forwarded message ----------`, `From: ${personLine(original.from)}`, `Date: ${formatDate(original.date ?? original.receivedAt)}`, `Subject: ${original.subject}`, `To: ${personLine(original.to)}`, ...(original.cc.length ? [`Cc: ${personLine(original.cc)}`] : [])]
      text += `\n\n${head.join('\n')}\n\n${original.text}`
      html += `<br><div style="${STYLE}">${head.map(escapeHtml).join('<br>')}<br><br>${original.html ?? `<pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(original.text)}</pre>`}</div>`
      if (input.forwardAttachments) {
        let total = attachments.reduce((n, a) => n + a.bytes.length, 0)
        for (const part of original.attachments) {
          if (total + part.size > 10_000_000) throw new OpenBaseError(413, 'limit', 'Attachments exceed 10 MB together')
          const file = await ctx.mailboxes.attachment(input.replyMailbox, input.replyUid, part.index)
          attachments.push({ name: file.name, mediaType: file.mediaType, bytes: file.bytes })
          total += file.bytes.length
        }
      }
    } else {
      replyTo = { mailbox: input.replyMailbox, uid: input.replyUid }
      const intro = `On ${formatDate(original.date ?? original.receivedAt)}, ${who} wrote:`
      text += `\n\n${intro}\n${quoteText(original.text)}`
      html += `<br><div style="${STYLE}">${escapeHtml(intro)}</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${original.html ?? `<pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(original.text)}</pre>`}</blockquote>`
    }
  }
  if (attachments.reduce((n, a) => n + a.bytes.length, 0) > 10_000_000) throw new OpenBaseError(413, 'limit', 'Attachments exceed 10 MB together')
  return {
    account: input.account,
    from: input.from?.trim() || undefined,
    to: addresses(input.to, 'to'),
    cc: addresses(input.cc, 'cc'),
    bcc: addresses(input.bcc, 'bcc'),
    subject: (input.subject ?? '').trim(),
    text,
    html,
    replyTo,
    attachments,
  }
}

async function dropDraft(ctx: Ctx, mailbox?: string | null, uid?: number | null) {
  if (!mailbox || !uid) return false
  const { account, folder } = await accountOf(ctx, mailbox)
  if (folder.role !== 'drafts') return false
  const trash = account.folders.find((x) => x.role === 'trash')
  if (!trash) return (await ctx.mailboxes.remove(mailbox, [uid])).removed > 0
  // Other clients can leave drafts in Trash. Only expunge the exact UID returned for this move.
  const { moved } = await ctx.mailboxes.move(mailbox, [uid], trash.id)
  const target = moved.find((m) => m.from === uid)
  if (target) await ctx.mailboxes.remove(trash.id, [target.to])
  return true
}

const send = defineAction(
  app,
  {
    description: 'Sends a mail from one of the accounts: new, as a reply (to the sender or everyone) or forwarded, with attachments; the body is Markdown',
    effect: 'write',
    input: { ...composeInput, key: f.string({ required: true, maxLength: 120, description: 'Idempotency key: the same key sends once' }) },
  },
  async (input, ctx) => {
    const mail = await compose(ctx, input)
    if (!mail.to.length && !mail.cc.length && !mail.bcc.length) throw new OpenBaseError(400, 'invalid', 'Add at least one recipient')
    const result = await ctx.mailboxes.send({ ...mail, idempotencyKey: input.key })
    await dropDraft(ctx, input.draftMailbox, input.draftUid).catch(() => undefined)
    return result
  },
)

const saveDraft = defineAction(
  app,
  {
    description: 'Saves the mail being written as a draft and replaces the previous version of the same draft',
    effect: 'write',
    input: composeInput,
  },
  async (input, ctx) => {
    const mail = await compose(ctx, input)
    const saved = await ctx.mailboxes.draft(mail)
    if (input.draftMailbox && input.draftUid && !(input.draftMailbox === saved.mailbox && input.draftUid === saved.uid)) await dropDraft(ctx, input.draftMailbox, input.draftUid).catch(() => undefined)
    return saved
  },
)

const discardDraft = defineAction(
  app,
  { description: 'Deletes a draft for good', effect: 'write', input: { mailbox: f.string({ required: true, maxLength: 200 }), uid: f.number({ required: true, integer: true, min: 1 }) } },
  async (input, ctx) => {
    return { removed: await dropDraft(ctx, input.mailbox, input.uid) }
  },
)

/** The blind copies a draft keeps: a mail's read leaves them out, its source has them. */
async function draftBcc(ctx: Ctx, mailbox: string, uid: number): Promise<Person[]> {
  try {
    const { bytes } = await ctx.mailboxes.source(mailbox, uid)
    return headerAddresses(new TextDecoder().decode(bytes), 'bcc').map((address) => ({ name: '', address }))
  } catch (err) {
    // TODO: a draft over 10 MB cannot be read whole; its blind copies need the mail service to name them.
    if (err instanceof OpenBaseError && err.code === 'limit') return []
    throw err
  }
}

const draft = defineAction(
  app,
  {
    description: 'Opens a draft to continue writing it: recipients with blind copies, subject, text and the files attached',
    effect: 'read',
    input: { mailbox: f.string({ required: true, maxLength: 200 }), uid: f.number({ required: true, integer: true, min: 1 }) },
  },
  async (input, ctx) => {
    const [raw, { account }, bcc] = await Promise.all([ctx.mailboxes.read(input.mailbox, input.uid), accountOf(ctx, input.mailbox), draftBcc(ctx, input.mailbox, input.uid)])
    return {
      account: account.id,
      from: raw.from[0]?.address ?? null,
      to: raw.to,
      cc: raw.cc,
      bcc,
      subject: raw.subject,
      body: raw.text,
      inReplyTo: raw.inReplyTo,
      attachments: raw.attachments.map(({ index, name, size }) => ({ index, name, size })),
    }
  },
)

function folds(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** People in the person's received and sent mail whose name or address contains the query; newest mail first. */
async function correspondentsMatching(ctx: Ctx, query: string): Promise<Person[]> {
  const q = folds(query)
  const own = new Set<string>()
  const folders: string[] = []
  for (const a of await ctx.mailboxes.accounts()) {
    for (const address of a.addresses) own.add(address.toLowerCase())
    for (const folder of (await ctx.mailboxes.folders(a.id)).map(toFolder)) if (folder.role === 'inbox' || folder.role === 'sent' || folder.role === 'archive') folders.push(folder.id)
  }
  const pages = await Promise.all(folders.map((mailbox) => ctx.mailboxes.list({ mailbox, query, limit: 20 }).then((p) => p.items).catch(() => [])))
  const found = new Map<string, Person & { at: string }>()
  for (const s of pages.flat()) {
    const at = s.date ?? s.receivedAt
    for (const p of [...s.from, ...s.to, ...s.cc]) {
      const address = p.address.toLowerCase()
      if (own.has(address) || !(folds(p.name).includes(q) || address.includes(q))) continue
      const known = found.get(address)
      if (!known || known.at < at) found.set(address, { name: p.name || known?.name || '', address, at })
    }
  }
  return [...found.values()].sort((a, b) => b.at.localeCompare(a.at)).map(({ name, address }) => ({ name, address }))
}

const suggest = defineAction(
  app,
  {
    description: 'Mail addresses of people matching a name or part of an address: from the contacts, the workspace directory and the mail the person has sent and received',
    effect: 'read',
    input: { query: f.string({ required: true, maxLength: 120 }) },
  },
  async (input, ctx) => {
    const q = input.query.trim()
    if (q.length < 1) return { items: [] as Person[] }
    const [contacts, correspondents] = await Promise.all([ctx.contacts.list({ query: q, limit: 20 }).catch(() => []), correspondentsMatching(ctx, q).catch(() => [])])
    const out: (Person & { org: string })[] = []
    for (const c of contacts) for (const e of c.emails) if (!out.some((p) => p.address === e.value.toLowerCase())) out.push({ name: c.name, address: e.value.toLowerCase(), org: c.org })
    for (const p of correspondents) if (!out.some((x) => x.address === p.address)) out.push({ ...p, org: '' })
    return { items: out.slice(0, 8) }
  },
)

const openAttachment = defineAction(
  app,
  {
    description: 'Keeps an attachment of a mail as a file the person can open, preview or save to their files',
    effect: 'write',
    input: { mailbox: f.string({ required: true, maxLength: 200 }), uid: f.number({ required: true, integer: true, min: 1 }), index: f.number({ required: true, integer: true, min: 0 }) },
  },
  async (input, ctx) => {
    const raw = await ctx.mailboxes.read(input.mailbox, input.uid)
    const messageId = raw.messageId ?? `${input.mailbox}:${input.uid}`
    const kept = await ctx.db.collection('files').list({ where: { person: ctx.user.id, messageId, part: input.index, purpose: 'received' }, limit: 1 })
    if (kept[0]?.file) return { file: kept[0].file as FileRef, record: kept[0].id }
    const part = await ctx.mailboxes.attachment(input.mailbox, input.uid, input.index)
    const file = await ctx.files.upload({ collection: 'files', field: 'file', name: part.name, contentType: part.mediaType }, part.bytes)
    const record = await ctx.db.collection('files').insert({ person: ctx.user.id, file, name: part.name, messageId: messageId.slice(0, 500), part: input.index, purpose: 'received' })
    return { file, record: record.id }
  },
)

const respond = defineAction(
  app,
  {
    description: 'Answers a calendar invitation that came by mail: accept, maybe or decline',
    effect: 'write',
    input: {
      mailbox: f.string({ required: true, maxLength: 200 }),
      uid: f.number({ required: true, integer: true, min: 1 }),
      answer: f.enum(['ACCEPTED', 'TENTATIVE', 'DECLINED'] as const, { required: true }),
    },
  },
  async (input, ctx) => {
    const { account } = await accountOf(ctx, input.mailbox)
    const raw = await ctx.mailboxes.read(input.mailbox, input.uid)
    const invitation = await invitationOf(ctx, raw, account.addresses.map((a) => a.toLowerCase()))
    if (!invitation) throw new OpenBaseError(404, 'not_found', 'This mail carries no invitation')
    let calendar = invitation.calendar
    if (!calendar) {
      const part = raw.attachments.find((a) => /text\/calendar|application\/ics/i.test(a.mediaType) || /\.ics$/i.test(a.name))!
      const ics = new TextDecoder().decode((await ctx.mailboxes.attachment(input.mailbox, input.uid, part.index)).bytes)
      const calendars = await ctx.calendars.calendars()
      const target = calendars.find((c) => c.account === account.id && c.isDefault) ?? calendars.find((c) => c.isDefault) ?? calendars[0]
      if (!target) throw new OpenBaseError(409, 'conflict', 'No calendar to put the invitation in')
      const body = ics.replace(/^METHOD:.*\r?\n/im, '')
      await ctx.calendars.put({ calendar: target.id, ics: body })
      calendar = target.id
    }
    const answer = await ctx.calendars.respond(calendar, invitation.uid, input.answer)
    return { partstat: answer.partstat, calendar }
  },
)

/* ---------- Bookings a mail confirms ---------- */

type RawMessage = Awaited<ReturnType<Ctx['mailboxes']['read']>>

const bookingTarget = { mailbox: f.string({ required: true, maxLength: 200 }), uid: f.number({ required: true, integer: true, min: 1 }) }

function messageKey(raw: RawMessage): string {
  return (raw.messageId ?? `${raw.mailbox}:${raw.uid}`).slice(0, 500)
}

async function ownCalendar(ctx: Ctx): Promise<string | null> {
  try {
    const own = new Set((await ctx.mailboxes.accounts()).filter((a) => a.kind === 'person').map((a) => a.id))
    const cals = (await ctx.calendars.calendars()).filter((c) => own.has(c.account))
    return (cals.find((c) => c.isDefault) ?? cals[0])?.id ?? null
  } catch {
    return null
  }
}

function eventUid(key: string): string {
  return `booking-${key}@mail.openbase`
}

type Found = { source: 'markup' | 'ai' | 'none'; items: Draft[] }

/**
 * Markup is read without asking. The AI reads a mail only after the person said yes (`aiBookings`);
 * before they answered it is `ask`, after a no `off`. Neither is kept, so a later yes reads the mail.
 */
async function detect(ctx: Ctx, raw: RawMessage, role: string): Promise<Found | 'ask' | 'off' | null> {
  const markup = fromMarkup(raw.html)
  if (Array.isArray(markup)) return { source: 'markup', items: markup }
  if (role === 'junk' || role === 'trash' || role === 'drafts') return { source: 'none', items: [] }
  const body = (raw.text?.trim() || (raw.html ? htmlToText(raw.html) : '')).slice(0, 14_000)
  if (body.length < 40) return { source: 'none', items: [] }
  const prefs = (await ctx.db.collection('settings').list({ limit: 1 }))[0]
  if (prefs?.aiBookings !== true) return prefs?.aiBookings === false ? 'off' : 'ask'
  const links = linksOf(raw.html)
  const prompt = [
    `Subject: ${raw.subject}`,
    `From: ${raw.from.map((p) => `${p.name} <${p.address}>`).join(', ')}`,
    `Sent: ${raw.date ?? raw.receivedAt}`,
    '',
    body,
    ...(links.length ? ['', 'Links in the email:', ...links] : []),
  ].join('\n')
  try {
    const answer = await ctx.ai.text({ model: BOOKING_MODELS, system: EXTRACT_SYSTEM, prompt, output: { schema: EXTRACT_SCHEMA }, maxTokens: 3000, temperature: 0, variant: { reasoning: 'off' } })
    return { source: 'ai', items: fromModel(answer.json) }
  } catch (err) {
    if (err instanceof OpenBaseError && err.code === 'invalid_answer') return { source: 'none', items: [] }
    return null
  }
}

async function bookingsOf(ctx: Ctx, mailbox: string, uid: number, run: boolean): Promise<{ raw: RawMessage; record: { id: string; hidden: boolean; source: 'markup' | 'ai' | 'none'; items: Draft[] } | null; ask?: boolean }> {
  const [raw, { folder }] = await Promise.all([ctx.mailboxes.read(mailbox, uid), accountOf(ctx, mailbox)])
  const message = messageKey(raw)
  const kept = (await ctx.db.collection('bookings').list({ where: { message }, limit: 1 }))[0]
  if (kept) return { raw, record: { id: kept.id, hidden: Boolean(kept.hidden), source: kept.source as 'markup' | 'ai' | 'none', items: (kept.items as Draft[] | null) ?? [] } }
  if (!run) return { raw, record: null }
  const found = await detect(ctx, raw, folder.role)
  if (found === 'ask') return { raw, record: null, ask: true }
  if (!found || found === 'off') return { raw, record: null }
  try {
    const row = await ctx.db.collection('bookings').insert({ person: ctx.user.id, message, source: found.source, items: found.items, hidden: false })
    return { raw, record: { id: row.id, hidden: false, ...found } }
  } catch {
    const again = (await ctx.db.collection('bookings').list({ where: { message }, limit: 1 }))[0]
    return { raw, record: again ? { id: again.id, hidden: Boolean(again.hidden), source: again.source as 'markup' | 'ai' | 'none', items: (again.items as Draft[] | null) ?? [] } : { id: '', hidden: false, ...found } }
  }
}

const bookings = defineAction(
  app,
  {
    description: 'The trips, stays and reservations a mail confirms (flights, trains, hotels, rental cars, tables, tickets), read from its markup or once with AI after the person allowed it (`ask` while they have not answered), and whether each is in the person’s calendar',
    effect: 'read',
    input: bookingTarget,
  },
  async (input, ctx): Promise<Bookings> => {
    const { record, ask = false } = await bookingsOf(ctx, input.mailbox, input.uid, true)
    if (!record || !record.items.length) return { items: [], source: record?.source ?? 'none', calendar: null, hidden: record?.hidden ?? false, ask }
    const calendar = await ownCalendar(ctx)
    const items: BookingItem[] = await Promise.all(
      record.items.map(async (d) => {
        const key = await keyOf(d)
        const inCalendar = calendar ? await ctx.calendars.event(calendar, eventUid(key)).then((e) => e.status !== 'CANCELLED', () => false) : false
        return { ...d, key, inCalendar }
      }),
    )
    return { items, source: record.source, calendar, hidden: record.hidden, ask: false }
  },
)

const TEXT = {
  de: { open: '„', close: '“', flight: 'Flug nach', train: 'Zug nach', bus: 'Bus nach', boat: 'Fähre nach', hotel: 'Aufenthalt im', car: 'Mietwagen', restaurant: 'Tisch', event: '', confirmation: 'Bestätigung', seat: 'Sitzplatz', travellers: 'Reisende', manage: 'Buchung verwalten', fromMail: 'Aus der E-Mail', pickUp: 'Abholung', dropOff: 'Rückgabe', newMail: 'Neue Mail' },
  en: { open: '“', close: '”', flight: 'Flight to', train: 'Train to', bus: 'Bus to', boat: 'Ferry to', hotel: 'Stay at', car: 'Rental car', restaurant: 'Table', event: '', confirmation: 'Confirmation', seat: 'Seat', travellers: 'Travellers', manage: 'Manage booking', fromMail: 'From the email', pickUp: 'Pick-up', dropOff: 'Drop-off', newMail: 'New mail' },
  pl: { open: '„', close: '”', flight: 'Lot do', train: 'Pociąg do', bus: 'Autobus do', boat: 'Prom do', hotel: 'Pobyt w', car: 'Wynajem auta', restaurant: 'Stolik', event: '', confirmation: 'Potwierdzenie', seat: 'Miejsce', travellers: 'Podróżni', manage: 'Zarządzaj rezerwacją', fromMail: 'Z wiadomości', pickUp: 'Odbiór', dropOff: 'Zwrot', newMail: 'Nowa wiadomość' },
  nb: { open: '«', close: '»', flight: 'Fly til', train: 'Tog til', bus: 'Buss til', boat: 'Ferje til', hotel: 'Opphold på', car: 'Leiebil', restaurant: 'Bord', event: '', confirmation: 'Bekreftelse', seat: 'Sete', travellers: 'Reisende', manage: 'Administrer bestilling', fromMail: 'Fra e-posten', pickUp: 'Henting', dropOff: 'Levering', newMail: 'Ny e-post' },
} as const

function placeLine(p: BookingItem['from']): string {
  if (!p) return ''
  return p.code && !p.name.includes(p.code) ? `${p.name} (${p.code})` : p.name
}

function eventOf(d: Draft, subject: string, locale: keyof typeof TEXT) {
  const t = TEXT[locale]
  const leg = d.kind === 'flight' || d.kind === 'train' || d.kind === 'bus' || d.kind === 'boat'
  const dest = d.to ? d.to.city ?? d.to.name : d.title
  const summary = leg ? `${t[d.kind]} ${dest}${d.number ? ` (${d.number})` : ''}` : d.kind === 'event' ? d.title : d.kind === 'hotel' ? `${t.hotel} ${d.title}` : `${t[d.kind]}: ${d.title}`
  const location = leg || d.kind === 'car' ? placeLine(d.from) : [d.place?.name, d.place?.address].filter(Boolean).join(', ')
  const description = [
    d.confirmation ? `${t.confirmation}: ${d.confirmation}` : '',
    [d.provider, leg ? d.number : null].filter(Boolean).join(' '),
    leg && d.from && d.to ? `${placeLine(d.from)} → ${placeLine(d.to)}` : '',
    d.kind === 'car' && d.to ? `${t.dropOff}: ${placeLine(d.to)}` : '',
    d.seat ? `${t.seat}: ${d.seat}` : '',
    d.travellers.length ? `${t.travellers}: ${d.travellers.join(', ')}` : '',
    d.manageUrl ? `${t.manage}: ${d.manageUrl}` : '',
    '',
    `${t.fromMail} ${t.open}${subject}${t.close}`,
  ].filter((x, i, all) => x || (i > 0 && all[i - 1])).join('\n').trim()
  if (d.allDay) {
    const startDay = d.start.slice(0, 10)
    const last = (d.end ?? d.start).slice(0, 10)
    const end = new Date(Date.parse(`${last}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    return { start: startDay, end, allDay: true, summary, location, description, transparent: true }
  }
  const end = d.end ?? new Date(Date.parse(d.start) + 3_600_000).toISOString()
  return { start: d.start, end, summary, location, description, transparent: d.kind === 'hotel' }
}

const addBooking = defineAction(
  app,
  {
    description: 'Puts one booking a mail confirms into the person’s calendar, or updates the entry made for it before',
    effect: 'write',
    input: { ...bookingTarget, key: f.string({ required: true, maxLength: 64 }), locale: f.enum(['en', 'de', 'pl', 'nb'] as const) },
  },
  async (input, ctx): Promise<{ calendar: string; uid: string }> => {
    const { raw, record } = await bookingsOf(ctx, input.mailbox, input.uid, false)
    let item: Draft | null = null
    for (const d of record?.items ?? []) if ((await keyOf(d)) === input.key) item = d
    if (!item) throw new OpenBaseError(404, 'not_found', 'The mail has no such booking')
    const calendar = await ownCalendar(ctx)
    if (!calendar) throw new OpenBaseError(409, 'conflict', 'You have no calendar to put it in')
    const uid = eventUid(input.key)
    if (item.cancelled) {
      await ctx.calendars.remove(calendar, uid).catch(() => undefined)
      return { calendar, uid }
    }
    await ctx.calendars.put({ calendar, uid, event: eventOf(item, raw.subject, input.locale ?? 'en') })
    return { calendar, uid }
  },
)

const removeBooking = defineAction(
  app,
  {
    description: 'Takes the calendar entry made for a booking out of the person’s calendar again',
    effect: 'write',
    input: { key: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<{ removed: boolean }> => {
    const calendar = await ownCalendar(ctx)
    if (!calendar) return { removed: false }
    const removed = await ctx.calendars.remove(calendar, eventUid(input.key)).then(() => true, () => false)
    return { removed }
  },
)

const hideBookings = defineAction(
  app,
  {
    description: 'Hides the bookings recognised in a mail when they are wrong, or shows them again',
    effect: 'write',
    input: { ...bookingTarget, hidden: f.boolean({ required: true }) },
  },
  async (input, ctx): Promise<{ hidden: boolean }> => {
    const { record } = await bookingsOf(ctx, input.mailbox, input.uid, false)
    if (!record?.id) throw new OpenBaseError(404, 'not_found', 'Nothing was recognised in this mail')
    await ctx.db.collection('bookings').update(record.id, { hidden: input.hidden })
    return { hidden: input.hidden }
  },
)

/** One record per person and mailbox that changes when mail arrives, so open lists reload by themselves. */
const arrived = defineTrigger(app, { on: { mail: 'received' }, as: 'actor', description: 'Tells the person’s open mail screens that new mail is there and notifies them of it' }, async (event, ctx) => {
  if (event.kind !== 'mail') return
  const arrivals = ctx.db.collection('arrivals')
  const where = { person: ctx.user.id, account: event.account.id }
  const at = event.at
  let record = (await arrivals.list({ where, limit: 1 }))[0]
  if (!record) {
    try {
      record = await arrivals.insert({ ...where, at })
    } catch {
      record = (await arrivals.list({ where, limit: 1 }))[0]
    }
  }
  if (!record) return
  if (!record.at || record.at < at) await arrivals.update(record.id, { at })
  const mail = await ctx.mailboxes.read(event.mailbox, event.uid).catch((err: unknown) => {
    if (err instanceof OpenBaseError && err.status === 404) return null
    throw err
  })
  if (!mail || mail.flags?.includes('\\Seen')) return
  const sender = mail.from[0]
  const body = [mail.subject, mail.preview].filter(Boolean).join('\n') || undefined
  const text = (language: keyof typeof TEXT) => ({ title: sender?.name || sender?.address || mail.subject || TEXT[language].newMail, body })
  await ctx.notify({
    to: [ctx.user.id],
    record: { collection: 'arrivals', id: record.id },
    ...text('en'),
    translations: { de: text('de'), pl: text('pl'), nb: text('nb') },
    path: `/m/${encodeURIComponent(event.mailbox)}/${event.uid}`,
    key: mailGroup(event.mailbox, event.uid),
    group: mailGroup(event.mailbox, event.uid),
  })
})

export default createWorker(app, {
  actions: { overview, messages, starred, search, message, original, thread, flag, move, remove, send, saveDraft, discardDraft, draft, suggest, openAttachment, respond, bookings, addBooking, removeBooking, hideBookings },
  triggers: { arrived },
})
