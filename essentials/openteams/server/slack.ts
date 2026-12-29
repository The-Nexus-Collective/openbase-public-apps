import { strFromU8, unzipSync } from 'fflate'
import { defineAction, defineTrigger, OpenBaseError, pageSize, type ActionContext } from '@openbase/app-sdk/server'
import { f, type AppDefinition, type FileRef, type ImportedRecord } from '@openbase/app-sdk'
import app from '../openbase.app'
import {
  channelName,
  directKey,
  emojify,
  type ImportDecision,
  type ImportFiles,
  type ImportPeopleSummary,
  type ImportPerson,
  type ImportReport,
  type ImportView,
  type ImportWaiting,
  type MessageRecord,
  mentionsIn,
  reachFields,
  slackReach,
  mrkdwn,
  reactionOf,
  undecidedPeople,
  urlsIn,
} from '../shared/teams'
import { keepSlackUser } from './slack-ids'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>

type SlackUser = {
  id: string
  name?: string
  real_name?: string
  is_bot?: boolean
  deleted?: boolean
  profile?: { email?: string; real_name?: string; display_name?: string }
}

type SlackConversation = {
  id: string
  name?: string
  created?: number
  creator?: string
  is_archived?: boolean
  members?: string[]
  topic?: { value?: string }
  purpose?: { value?: string }
}

type SlackFile = { id?: string; name?: string; title?: string; mode?: string; url_private?: string; url_private_download?: string }

type SlackMessage = {
  type?: string
  subtype?: string
  user?: string
  username?: string
  bot_profile?: { name?: string }
  user_profile?: { real_name?: string; display_name?: string }
  text?: string
  ts?: string
  thread_ts?: string
  reactions?: { name?: string; users?: string[] }[]
  files?: SlackFile[]
  edited?: { ts?: string }
}

type Kind = 'public' | 'private' | 'mpim' | 'dm'
type Conversation = SlackConversation & { kind: Kind; folder: string }

type ImportRow = {
  id: string
  owner: string
  file?: FileRef | null
  name?: string | null
  status: ImportView['status']
  conversations?: Record<string, number> | null
  step?: number | null
  stepMessages?: number | null
  report?: Partial<ImportReport> | null
  fileLinks?: number | null
  /** Imports started before their people were records of their own kept them here; moveEarlierPeople moves them. */
  mapping?: Record<string, string | null> | null
  decisions?: Record<string, ImportDecision> | null
  people?: ImportPeopleSummary | null
  waiting?: Record<string, ImportWaiting> | null
}

type PersonRow = {
  id: string
  key: string
  name: string
  email?: string | null
  bot?: boolean | null
  written?: number | null
  conversations?: string[] | null
  person?: string | null
  decision?: ImportDecision | null
  waiting?: ImportWaiting | null
}

type PersonInput = Omit<PersonRow, 'id'>

/**
 * What one call brings over: it stops between batches of messages, also inside a large conversation, and the screen calls again
 * until the import is done. A call stays well short of the time a request may take, and brings over at least one batch, so an
 * import moves on however slow reading the export is.
 */
const MESSAGES_PER_CALL = 1000
const TIME_PER_CALL_MS = 10_000
/** Messages written at once while a call watches its time: small, so a call ends soon after its time is up. */
const MESSAGE_BATCH = 100
const BATCH = 500
const MAX_TEXT = 10000
/** Lines about the conversation itself (joins, topic changes) stay behind; messages, bot posts, files and broadcasts come over. */
const KEPT_SUBTYPES = new Set([undefined, 'bot_message', 'thread_broadcast', 'file_share', 'me_message'])
const META: Record<Kind, string> = { public: 'channels.json', private: 'groups.json', mpim: 'mpims.json', dm: 'dms.json' }

/* ---------- Reading the export ---------- */

type Export = { prefix: string; names: string[]; read(names: string[]): Record<string, Uint8Array> }

const utf8 = new TextDecoder('utf-8', { fatal: true })

/**
 * Slack writes UTF-8 file names without the ZIP's UTF-8 flag, so fflate reads them as latin1 and a
 * channel like "grüße" would find none of its days. A name that is valid UTF-8 read byte by byte is
 * taken as UTF-8; a flagged name or a real latin1 one stays as it is.
 */
function entryName(raw: string): string {
  if (!/^[\0-\xff]*$/.test(raw)) return raw
  try {
    return utf8.decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)))
  } catch {
    return raw
  }
}

function openExport(bytes: Uint8Array): Export {
  const raw = new Map<string, string>()
  try {
    unzipSync(bytes, { filter: (file) => (raw.set(entryName(file.name), file.name), false) })
  } catch {
    throw new OpenBaseError(400, 'invalid', 'The file is not a ZIP archive; export the Slack workspace and upload the ZIP file as it is')
  }
  const names = [...raw.keys()]
  const users = names.find((n) => n === 'users.json' || n.endsWith('/users.json'))
  if (!users) throw new OpenBaseError(400, 'invalid', 'This ZIP file is no Slack export: users.json is missing')
  const prefix = users.slice(0, users.length - 'users.json'.length)
  return {
    prefix,
    names,
    read: (wanted) => {
      const set = new Set(wanted.flatMap((n) => raw.get(prefix + n) ?? []))
      const out = unzipSync(bytes, { filter: (file) => set.has(file.name) })
      return Object.fromEntries(Object.entries(out).map(([k, v]) => [entryName(k).slice(prefix.length), v]))
    },
  }
}

function json<T>(files: Record<string, Uint8Array>, name: string, fallback: T): T {
  const bytes = files[name]
  if (!bytes) return fallback
  try {
    return JSON.parse(strFromU8(bytes)) as T
  } catch {
    throw new OpenBaseError(400, 'invalid', `${name} in the export cannot be read`)
  }
}

function contentsOf(ex: Export): { users: SlackUser[]; conversations: Conversation[] } {
  const files = ex.read(['users.json', ...Object.values(META)])
  const users = json<SlackUser[]>(files, 'users.json', [])
  const conversations: Conversation[] = []
  for (const kind of ['public', 'private', 'mpim', 'dm'] as const) {
    const list = json<SlackConversation[]>(files, META[kind], [])
    for (const c of [...list].sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id))) {
      if (!c?.id) continue
      conversations.push({ ...c, kind, folder: kind === 'dm' ? c.id : c.name ?? c.id })
    }
  }
  return { users: Array.isArray(users) ? users : [], conversations }
}

function messagesOf(ex: Export, c: Conversation): SlackMessage[] {
  const days = ex.names
    .filter((n) => n.startsWith(`${ex.prefix}${c.folder}/`) && n.endsWith('.json'))
    .map((n) => n.slice(ex.prefix.length))
    .sort()
  const files = ex.read(days)
  return days
    .flatMap((d) => json<SlackMessage[]>(files, d, []))
    .filter((m) => m?.type === 'message' && typeof m.ts === 'string' && KEPT_SUBTYPES.has(m.subtype))
    .sort((a, b) => Number(a.ts) - Number(b.ts))
}

/* ---------- People ---------- */

function personOf(u: SlackUser): { key: string; name: string; email: string | null; bot: boolean } {
  const name = u.profile?.real_name || u.real_name || u.profile?.display_name || u.name || u.id
  const email = u.profile?.email?.trim().toLowerCase() || null
  return { key: u.id, name: name.slice(0, 80), email, bot: Boolean(u.is_bot) }
}

async function membersByEmail(ctx: Ctx, emails: string[]): Promise<Map<string, string>> {
  const byEmail = new Map<string, string>()
  const unique = [...new Set(emails)]
  for (let i = 0; i < unique.length; i += 200) {
    for (const m of await ctx.people.byEmail(unique.slice(i, i + 200))) byEmail.set(m.email, m.person.id)
  }
  return byEmail
}

async function matchPeople(ctx: Ctx, users: SlackUser[]): Promise<Record<string, string | null>> {
  const mapping: Record<string, string | null> = {}
  const byEmail = await membersByEmail(ctx, users.filter((u) => !u.is_bot).map((u) => personOf(u).email).filter((e): e is string => Boolean(e)))
  for (const u of users) {
    const email = personOf(u).email
    mapping[u.id] = !u.is_bot && email ? byEmail.get(email) ?? null : null
  }
  return mapping
}

const MAX_NAMED_CONVERSATIONS = 5

function labelOf(c: Conversation): string {
  return c.kind === 'public' || c.kind === 'private' ? `#${c.name ?? c.id}` : c.kind === 'dm' ? 'Direktnachricht' : 'Gruppennachricht'
}

const MENTION = /<@([A-Z0-9]+)(?:\|[^>]*)?>/g

/**
 * Everyone of the export with how many messages they wrote and in which
 * conversations, read once when the export is uploaded, and who of them it
 * refers to: authors, reactions and mentions, and for accounts still active
 * in Slack also members and creators of conversations. A deactivated
 * account that was only a member (Slack keeps hundreds of erased ones in
 * default channels) has nothing to bring over and nobody to name.
 */
function summarize(ex: Export, users: SlackUser[], conversations: Conversation[]): { people: ImportPeopleSummary; referenced: Set<string>; links: number } {
  const wrote = new Map<string, { messages: number; conversations: Set<string> }>()
  const referenced = new Set<string>()
  const active = new Set(users.filter((u) => !u.deleted).map((u) => u.id))
  let links = 0
  for (const c of conversations) {
    for (const u of [...(c.members ?? []), ...(c.creator ? [c.creator] : [])]) if (active.has(u)) referenced.add(u)
    for (const m of messagesOf(ex, c)) {
      links += (m.files ?? []).filter((x) => linkOf(x)).length
      if (m.user) referenced.add(m.user)
      for (const r of m.reactions ?? []) for (const u of r.users ?? []) referenced.add(u)
      for (const [, u] of (m.text ?? '').matchAll(MENTION)) referenced.add(u!)
      if (m.subtype === 'bot_message' || !m.user) continue
      const w = wrote.get(m.user) ?? { messages: 0, conversations: new Set<string>() }
      w.messages++
      if (w.conversations.size < MAX_NAMED_CONVERSATIONS) w.conversations.add(labelOf(c))
      wrote.set(m.user, w)
    }
  }
  const people = users.map((u) => {
    const w = wrote.get(u.id)
    return { ...personOf(u), messages: w?.messages ?? 0, conversations: [...(w?.conversations ?? [])] }
  })
  return { people, referenced, links }
}

/* ---------- Converting ---------- */

const toIso = (ts: string | number) => new Date(Number(ts) * 1000).toISOString()

async function uuidOf(key: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`openteams-import:${key}`))).slice(0, 16)
  h[6] = (h[6]! & 0x0f) | 0x50
  h[8] = (h[8]! & 0x3f) | 0x80
  const hex = [...h].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

type Names = { person(key: string | undefined): string | null; name(key: string | undefined): string; decision?(key: string | undefined): ImportDecision | null }

const keptBy = (names: Names, key: string | undefined) => Boolean(key && !names.person(key) && names.decision?.(key) === 'keep')

/** The line a message keeps for a file of the export; it goes once the file itself is attached. */
export const fileNote = (name: string) => `📎 ${name.replace(/[\n\r]/g, ' ').slice(0, 200)}`

const SLACK_FILES = 'https://files.slack.com'
const fileName = (x: SlackFile) => (x.name || x.title || 'Datei').slice(0, 200)

/** Where the export says a file is, when it is still there and at Slack's file address. */
function linkOf(x: SlackFile): string | null {
  if (x.mode === 'tombstone' || x.mode === 'hidden_by_limit') return null
  const raw = x.url_private_download || x.url_private
  if (!raw || raw.length > 2000) return null
  try {
    return new URL(raw).origin === SLACK_FILES ? raw : null
  } catch {
    return null
  }
}

/** Slack's text as a message keeps it: mentions of people here as mentions, of others and of channels as their names, files as a note. */
export function slackText(raw: string, names: Names, files: string[] = []): string {
  const text = raw
    .replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (_m, key: string) => {
      const person = names.person(key)
      const name = names.name(key).replace(/[[\]]/g, '')
      return person ? `@[${name}](person:${person})` : `@${name}`
    })
    .replace(/<#[A-Z0-9]+\|([^>]*)>/g, '#$1')
    .replace(/<#([A-Z0-9]+)>/g, '#$1')
    .replace(/<!subteam\^[A-Z0-9]+\|([^>]*)>/g, '$1')
    .replace(/<!date\^[^|>]*\|([^>]*)>/g, '$1')
  const notes = files.map(fileNote)
  return emojify([mrkdwn(text).trim(), ...notes].filter(Boolean).join('\n'), false).slice(0, MAX_TEXT)
}

/** Reactions of people here, and apart from them those of people kept under their Slack name, by Slack id. */
function reactionsOf(m: SlackMessage, names: Names): { here: Record<string, string[]>; slack: Record<string, string[]> } {
  const here: Record<string, string[]> = {}
  const slack: Record<string, string[]> = {}
  for (const r of m.reactions ?? []) {
    const name = (r.name ?? '').replace(/::skin-tone-\d$/, '')
    const emoji = reactionOf(`:${name}:`)
    if (!emoji) continue
    const people = [...new Set((r.users ?? []).map((u) => names.person(u)).filter((p): p is string => Boolean(p)))]
    const kept = [...new Set((r.users ?? []).filter((u) => keptBy(names, u)))]
    if (people.length && (Object.keys(here).length < 50 || here[emoji])) here[emoji] = [...new Set([...(here[emoji] ?? []), ...people])]
    if (kept.length && (Object.keys(slack).length < 50 || slack[emoji])) slack[emoji] = [...new Set([...(slack[emoji] ?? []), ...kept])]
  }
  return { here, slack }
}

/** A channel already here keeps its name; the one from Slack gets "-slack" after it. */
async function freeName(ctx: Ctx, name: string, id: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? name : `${name.slice(0, 60)}-slack${i > 1 ? `-${i}` : ''}`
    const taken = await ctx.db.collection('channels').list({ where: { kind: 'channel', name: candidate }, limit: 2 })
    if (!taken.some((t) => t.id !== id)) return candidate
  }
  return `${name.slice(0, 60)}-${id.slice(0, 8)}`
}

type Built = {
  channel: ImportedRecord | null
  memberships: ImportedRecord[]
  messages: ImportedRecord[]
  files: number
  dropped: number
  dmKey: string | null
  /** Files of the messages still to fetch from Slack. */
  links: ImportedRecord[]
  /** People kept under their Slack name: the channel they were a member of and the messages they reacted to. */
  waiting: Record<string, ImportWaiting>
}

async function build(ctx: Ctx, ex: Export, c: Conversation, names: Names, importId: string): Promise<Built> {
  const empty: Built = { channel: null, memberships: [], messages: [], files: 0, dropped: 0, dmKey: null, links: [], waiting: {} }
  const members = [...new Set((c.members ?? []).map((u) => names.person(u)).filter((p): p is string => Boolean(p)))]
  const direct = c.kind === 'mpim' || c.kind === 'dm'
  const open = c.kind === 'public'
  if (!open && !members.length) return empty
  const creator = names.person(c.creator)
  const owner = creator && members.includes(creator) ? creator : members[0] ?? ctx.user.id
  const people = members.length ? members : [ctx.user.id]
  const channelId = await uuidOf(`slack:${ctx.env}:${c.id}`)
  const slack = messagesOf(ex, c)
  const created = toIso(c.created ?? slack[0]?.ts ?? 0)

  const roots = new Set(slack.filter((m) => !m.thread_ts || m.thread_ts === m.ts).map((m) => m.ts!))
  const threaded = new Set(slack.filter((m) => m.thread_ts && m.thread_ts !== m.ts).map((m) => m.thread_ts!))
  const ids = new Map<string, string>()
  for (const m of slack) ids.set(m.ts!, await uuidOf(`slack:${ctx.env}:${c.id}:${m.ts}`))
  const rootOf = new Map<ImportedRecord, string>()
  const replies = new Map<string, { at: string; people: string[] }>()
  let files = 0
  let dropped = 0
  let last: string | null = null
  const messages: ImportedRecord[] = []
  const waiting: Record<string, ImportWaiting> = {}
  const links: ImportedRecord[] = []
  const wait = (key: string) => (waiting[key] ??= { channels: [], reactions: [] })
  for (const u of new Set(c.members ?? [])) if (keptBy(names, u)) wait(u).channels.push(channelId)
  for (const m of slack) {
    const parent = m.thread_ts && m.thread_ts !== m.ts && roots.has(m.thread_ts) ? m.thread_ts : null
    const bot = m.subtype === 'bot_message'
    const author = bot ? null : names.person(m.user)
    const at = toIso(m.ts!)
    if (!bot && !author && m.user && names.decision?.(m.user) === 'drop') {
      dropped++
      if (!threaded.has(m.ts!)) continue
      // The replies stay; the thread keeps its start as a removed message, as when someone deletes a message with replies.
      const record: ImportedRecord = { id: ids.get(m.ts!)!, createdAt: at, createdBy: null, data: { channel: channelId, author: ctx.user.id, kind: 'message', text: '', deleted: true, ts: m.ts } }
      messages.push(record)
      rootOf.set(record, m.ts!)
      last = at
      continue
    }
    const fileNames = (m.files ?? []).map(fileName)
    files += fileNames.length
    const text = slackText(m.text ?? '', names, fileNames) || (threaded.has(m.ts!) ? '…' : '')
    if (!text) continue
    const edited = m.edited?.ts && Number(m.edited.ts) > Number(m.ts) ? toIso(m.edited.ts) : null
    const { people: mentioned } = mentionsIn(text)
    const reach = slackReach(m.text ?? '')
    const reactions = reactionsOf(m, names)
    const fromName = author ? null : (bot ? m.bot_profile?.name || m.username : m.user_profile?.real_name || names.name(m.user)) || 'Slack'
    const id = ids.get(m.ts!)!
    for (const key of new Set(Object.values(reactions.slack).flat())) wait(key).reactions.push(id)
    for (const [i, x] of (m.files ?? []).entries()) {
      const url = linkOf(x)
      if (!url) continue
      links.push({
        id: await uuidOf(`slack:${ctx.env}:${c.id}:${m.ts}:file:${x.id ?? i}`),
        createdAt: at,
        createdBy: null,
        data: { owner: ctx.user.id, import: importId, message: id, channel: channelId, name: fileName(x), url, status: 'waiting' },
      })
    }
    const record: ImportedRecord = {
      id,
      createdAt: at,
      createdBy: author,
      ...(edited ? { updatedAt: edited } : {}),
      data: {
        channel: channelId,
        author: author ?? ctx.user.id,
        kind: 'message',
        text,
        ts: m.ts,
        ...(parent ? { parent: ids.get(parent)!, inThread: true } : {}),
        ...(Object.keys(reactions.here).length ? { reactions: reactions.here } : {}),
        ...(Object.keys(reactions.slack).length ? { slackReactions: reactions.slack } : {}),
        ...(mentioned.length ? { mentions: open ? mentioned : mentioned.filter((p) => people.includes(p)) } : {}),
        ...reachFields(reach, !direct),
        ...(urlsIn(text).length ? { hasLink: true } : {}),
        ...(edited ? { edited: true } : {}),
        ...(fromName ? { from: fromName.slice(0, 80) } : {}),
        ...(!bot && !author && m.user ? { fromSlack: m.user.slice(0, 40) } : {}),
      },
    }
    messages.push(record)
    if (!parent) rootOf.set(record, m.ts!)
    if (parent) {
      const r = replies.get(parent) ?? { at, people: [] }
      r.at = at
      if (author) r.people = [author, ...r.people.filter((p) => p !== author)].slice(0, 10)
      replies.set(parent, r)
    } else {
      last = at
    }
  }
  for (const [record, ts] of rootOf) {
    const r = replies.get(ts)
    if (r) Object.assign(record.data, { lastReplyAt: r.at, ...(r.people.length ? { repliers: r.people } : {}) })
  }
  const dmKey = direct && members.length >= 2 && (c.members ?? []).every((u) => names.person(u)) ? directKey(members) : null
  const channel: ImportedRecord = {
    id: channelId,
    createdAt: created,
    createdBy: creator,
    data: direct
      ? { kind: 'direct', owner, slackId: c.id, ...(dmKey ? { dmKey } : {}), ...(last ? { lastMessageAt: last } : {}) }
      : {
          kind: 'channel',
          slackId: c.id,
          name: await freeName(ctx, channelName(c.name ?? '') || 'slack', channelId),
          owner,
          public: open,
          ...(c.topic?.value ? { topic: mrkdwn(c.topic.value).slice(0, 250) } : {}),
          ...(c.purpose?.value ? { purpose: mrkdwn(c.purpose.value).slice(0, 1000) } : {}),
          ...(c.is_archived ? { archived: true } : {}),
          ...(last ? { lastMessageAt: last } : {}),
        },
  }
  const memberships: ImportedRecord[] = []
  for (const p of people) {
    memberships.push({
      id: await uuidOf(`slack:${ctx.env}:${c.id}:member:${p}`),
      createdAt: created,
      createdBy: creator,
      data: { channel: channelId, person: p, role: p === owner && !direct ? 'admin' : 'member' },
    })
  }
  return { channel, memberships, messages, files, dropped, dmKey, links, waiting }
}

/* ---------- The import ---------- */

async function requireAdmin(ctx: Ctx): Promise<void> {
  if (ctx.user.role === 'visitor' || ctx.user.agent || (await ctx.access.me().catch(() => null))?.isAdmin !== true) {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins import from Slack')
  }
}

/** `move`: an action that writes moves the people of an earlier import into records of their own. */
async function importOf(ctx: Ctx, id: string, move = true): Promise<ImportRow> {
  const row = (await ctx.db.collection('imports').get(id).catch(() => null)) as unknown as ImportRow | null
  if (!row || row.owner !== ctx.user.id) throw new OpenBaseError(404, 'not_found', 'Import not found')
  return move ? moveEarlierPeople(ctx, row) : row
}

const PEOPLE_PAGE = 500
/** Channels and reactions a person kept under their Slack name waits for, at most, so their record stays within the record size. */
const MAX_WAITING_CHANNELS = 300
const MAX_WAITING_REACTIONS = 1000

const personId = (importId: string, key: string) => uuidOf(`person:${importId}:${key}`)

export async function peopleRows(ctx: Ctx, row: ImportRow, page = PEOPLE_PAGE): Promise<PersonRow[]> {
  if (row.people?.length) return earlierPeople(row)
  const importId = row.id
  const list = ctx.db.collection('importPeople')
  const rows: PersonRow[] = []
  for (let offset = 0; ; offset += page) {
    const got = (await list.list({ where: { import: importId }, orderBy: { field: 'key' }, limit: page, offset })) as unknown as PersonRow[]
    rows.push(...got)
    if (got.length < page) return rows
  }
}

export function earlierPeople(row: Pick<ImportRow, 'mapping' | 'decisions' | 'people' | 'waiting'>): PersonRow[] {
  const mapping = row.mapping ?? {}
  const decisions = row.decisions ?? {}
  return (row.people ?? []).map((p) => {
    const w = row.waiting?.[p.key]
    const waiting = w ? { channels: w.channels.slice(0, MAX_WAITING_CHANNELS), reactions: w.reactions.slice(0, MAX_WAITING_REACTIONS) } : null
    return { ...p, id: '', written: p.messages, person: mapping[p.key] ?? null, decision: decisions[p.key] ?? null, waiting }
  })
}

async function personRow(ctx: Ctx, row: ImportRow, key: string): Promise<PersonRow> {
  const p = (await ctx.db.collection('importPeople').get(await personId(row.id, key)).catch(() => null)) as unknown as PersonRow | null
  if (!p) throw new OpenBaseError(400, 'invalid', 'This person is not in the export')
  return p
}

/** One record per person; ids follow from the import and the Slack id, so storing again skips who is already there. */
async function storePeople(ctx: Ctx, importId: string, owner: string, people: PersonInput[]): Promise<void> {
  const at = new Date().toISOString()
  const records: ImportedRecord[] = []
  for (const p of people) {
    records.push({
      id: await personId(importId, p.key),
      createdAt: at,
      createdBy: owner,
      data: {
        owner,
        import: importId,
        key: p.key,
        name: p.name,
        bot: Boolean(p.bot),
        written: p.written ?? 0,
        conversations: p.conversations ?? [],
        ...(p.email ? { email: p.email.slice(0, 320) } : {}),
        ...(p.person ? { person: p.person } : {}),
        ...(p.decision ? { decision: p.decision } : {}),
        ...(p.waiting ? { waiting: p.waiting } : {}),
      },
    })
  }
  await importAll(ctx, 'importPeople', records)
}

/** An import started before its people were records of their own keeps them on itself until an action that writes moves them. */
async function moveEarlierPeople(ctx: Ctx, row: ImportRow): Promise<ImportRow> {
  if (!row.people?.length) return row
  await storePeople(ctx, row.id, row.owner, earlierPeople(row))
  return (await ctx.db.collection('imports').update(row.id, { people: null, mapping: null, decisions: null, waiting: null })) as unknown as ImportRow
}

export async function removeAll(ctx: Ctx, collection: 'importFiles' | 'importPeople', importId: string, size = 200): Promise<void> {
  const list = ctx.db.collection(collection)
  for (let i = 0; i < 1000; i++) {
    const batch = await list.list({ where: { import: importId }, limit: size })
    for (const r of batch) await list.delete(r.id)
    if (batch.length < size) return
  }
}

async function exportOf(ctx: Ctx, row: ImportRow): Promise<Export> {
  if (!row.file) throw new OpenBaseError(409, 'conflict', 'The import is done; its export was removed')
  return openExport((await ctx.files.read(row.file.id)).bytes)
}

const NO_REPORT: ImportReport = { channels: 0, direct: 0, members: 0, messages: 0, files: 0, skipped: 0, dropped: 0 }

function peopleOf(rows: PersonRow[]): ImportPerson[] {
  return rows.map((p) => ({
    key: p.key,
    name: p.name,
    email: p.email ?? null,
    bot: Boolean(p.bot),
    messages: p.written ?? 0,
    conversations: p.conversations ?? [],
    person: p.person || null,
    decision: p.person ? null : p.decision ?? null,
  }))
}

async function filesApproval(ctx: Ctx): Promise<ImportFiles['approval']> {
  const origin = (await ctx.http.origins.list().catch(() => [])).find((o) => o.origin === SLACK_FILES)
  return origin?.status ?? 'none'
}

async function filesOf(ctx: Ctx, row: ImportRow): Promise<ImportFiles> {
  const list = ctx.db.collection('importFiles')
  const [waiting, done, failed] = await Promise.all((['waiting', 'done', 'failed'] as const).map((status) => list.count({ import: row.id, status })))
  return { origin: SLACK_FILES, links: row.fileLinks ?? 0, waiting: waiting ?? 0, done: done ?? 0, failed: failed ?? 0, approval: await filesApproval(ctx) }
}

async function viewOf(ctx: Ctx, row: ImportRow): Promise<ImportView> {
  const [files, rows] = await Promise.all([filesOf(ctx, row), peopleRows(ctx, row)])
  return view(row, files, rows)
}

function view(row: ImportRow, files: ImportFiles, rows: PersonRow[]): ImportView {
  const people: ImportPerson[] = peopleOf(rows).sort((a, b) => Number(a.bot) - Number(b.bot) || Number(Boolean(a.person)) - Number(Boolean(b.person)) || b.messages - a.messages || a.name.localeCompare(b.name))
  const c = row.conversations ?? {}
  const conversations = { public: c.public ?? 0, private: c.private ?? 0, direct: c.direct ?? 0 }
  return {
    id: row.id,
    name: row.name ?? '',
    status: row.status,
    people,
    undecided: row.status === 'ready' ? undecidedPeople(people).length : 0,
    conversations,
    step: row.step ?? 0,
    total: conversations.public + conversations.private + conversations.direct,
    report: { ...NO_REPORT, ...(row.report ?? {}) },
    files,
  }
}

export async function importAll(ctx: Ctx, collection: 'channels' | 'memberships' | 'messages' | 'importFiles' | 'importPeople', records: ImportedRecord[], size = BATCH): Promise<number> {
  let n = 0
  for (let i = 0; i < records.length; i += size) n += (await ctx.db.collection(collection).import(records.slice(i, i + size) as never)).imported.length
  return n
}

async function importChannel(ctx: Ctx, built: Built): Promise<boolean> {
  try {
    return (await importAll(ctx, 'channels', [built.channel!])) > 0
  } catch (err) {
    if (!(err instanceof OpenBaseError && err.code === 'conflict' && built.dmKey)) throw err
    // A direct message with the same people was started here before the import; the history becomes a conversation of its own.
    const { dmKey: _dmKey, ...data } = built.channel!.data
    return (await importAll(ctx, 'channels', [{ ...built.channel!, data }])) > 0
  }
}

const startSlackImport = defineAction(
  app,
  {
    description: 'Reads a Slack export a workspace admin uploaded, counts who wrote how many messages where, and matches its people to the workspace by e-mail address; nothing is brought over yet',
    effect: 'write',
    input: { file: f.json({ required: true, description: 'The uploaded export in imports.file: { "id": "…", "name": "slack.zip", "size": 1200, "contentType": "application/zip" }' }) },
  },
  async (input, ctx): Promise<ImportView> => {
    await requireAdmin(ctx)
    const file = input.file as Partial<FileRef> | null
    if (!file || typeof file.id !== 'string') throw new OpenBaseError(400, 'invalid', 'file must be the uploaded export')
    const ex = openExport((await ctx.files.read(file.id)).bytes)
    const { users, conversations } = contentsOf(ex)
    const mapping = await matchPeople(ctx, users)
    const summary = summarize(ex, users, conversations)
    const row = (await ctx.db.collection('imports').insert({
      owner: ctx.user.id,
      source: 'slack',
      file: file as FileRef,
      name: String(file.name ?? 'slack.zip').slice(0, 200),
      status: 'ready',
      fileLinks: summary.links,
      conversations: {
        public: conversations.filter((c) => c.kind === 'public').length,
        private: conversations.filter((c) => c.kind === 'private').length,
        direct: conversations.filter((c) => c.kind === 'mpim' || c.kind === 'dm').length,
      },
      step: 0,
    })) as unknown as ImportRow
    try {
      // People the export leaves no trace of (accounts Slack erased, people who left) are not listed; anyone matched here stays.
      const listed = summary.people.filter((p) => summary.referenced.has(p.key) || mapping[p.key])
      await storePeople(ctx, row.id, ctx.user.id, listed.map((p) => ({ ...p, written: p.messages, person: mapping[p.key] ?? null })))
    } catch (err) {
      await removeAll(ctx, 'importPeople', row.id).catch(() => undefined)
      await ctx.db.collection('imports').delete(row.id).catch(() => undefined)
      throw err
    }
    return viewOf(ctx, row)
  },
)

const slackImport = defineAction(
  app,
  { description: 'One of the admin’s Slack imports: the people of the export, who they are here or what happens with their messages, the conversations and how far the import is', effect: 'read', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx): Promise<ImportView> => {
    await requireAdmin(ctx)
    return viewOf(ctx, await importOf(ctx, input.id, false))
  },
)

const setImportPerson = defineAction(
  app,
  {
    description: 'Says who a person of the Slack export is in the workspace, or that they have no account here, before the import starts',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }), key: f.string({ required: true, maxLength: 40 }), person: f.string({ maxLength: 64, description: 'The person here; empty when they have no account' }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const row = await importOf(ctx, input.id)
    if (row.status !== 'ready') throw new OpenBaseError(409, 'conflict', 'The import has started; the people are set')
    const p = await personRow(ctx, row, input.key)
    if (input.person && !(await ctx.people.get(input.person))) throw new OpenBaseError(400, 'invalid', 'No member of this workspace with this id')
    await ctx.db.collection('importPeople').update(p.id, { person: input.person || null })
    return { key: input.key, person: input.person ?? null }
  },
)

const decideImportPerson = defineAction(
  app,
  {
    description:
      'Decides, before the import starts, what happens with the messages of someone of the Slack export who has no account here: keep them under their Slack name, so the admin can name the person later, or leave them out',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 64 }),
      key: f.string({ required: true, maxLength: 40 }),
      decision: f.enum(['keep', 'drop'] as const, { description: 'keep or drop; empty takes the decision back' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const row = await importOf(ctx, input.id)
    if (row.status !== 'ready') throw new OpenBaseError(409, 'conflict', 'The import has started; the people are set')
    const p = await personRow(ctx, row, input.key)
    if (p.bot) throw new OpenBaseError(400, 'invalid', 'Messages of apps keep their name; there is nothing to decide')
    if (p.person) throw new OpenBaseError(409, 'conflict', 'This person has an account here; their messages come over under it')
    await ctx.db.collection('importPeople').update(p.id, { decision: input.decision ?? null })
    return { key: input.key, decision: input.decision ?? null }
  },
)

const rematchImportPeople = defineAction(
  app,
  {
    description: 'Matches the people of the Slack export who have no account here by e-mail address again, after the admin invited them; people already set stay as they are',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<ImportView> => {
    await requireAdmin(ctx)
    const row = await importOf(ctx, input.id)
    if (row.status !== 'ready') throw new OpenBaseError(409, 'conflict', 'The import has started; the people are set')
    const open = (await peopleRows(ctx, row)).filter((p) => !p.bot && !p.person && p.email)
    if (!open.length) return viewOf(ctx, row)
    const byEmail = await membersByEmail(ctx, open.map((p) => p.email!))
    for (const p of open) {
      const person = byEmail.get(p.email!)
      if (person) await ctx.db.collection('importPeople').update(p.id, { person })
    }
    return viewOf(ctx, row)
  },
)

const runSlackImport = defineAction(
  app,
  {
    description:
      'Brings the next conversations of a Slack import over with their messages, threads, reactions, authors and times; call again until it is done. It starts only when every person without an account who wrote messages has a decision',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<ImportView> => {
    await requireAdmin(ctx)
    const row = await importOf(ctx, input.id)
    if (row.status === 'done') return viewOf(ctx, row)
    const rows = await peopleRows(ctx, row)
    const undecided = undecidedPeople(peopleOf(rows)).length
    if (undecided) throw new OpenBaseError(409, 'conflict', `${undecided} people of the export have no account here and no decision yet; decide for each of them first`)
    const ex = await exportOf(ctx, row)
    const { conversations } = contentsOf(ex)
    const byKey = new Map(rows.map((p) => [p.key, p]))
    const names: Names = {
      person: (key) => (key ? byKey.get(key)?.person || null : null),
      name: (key) => (key && byKey.get(key) ? byKey.get(key)!.name : key ?? 'Slack'),
      decision: (key) => {
        const p = key ? byKey.get(key) : undefined
        return p && !p.bot && !p.person ? p.decision ?? null : null
      },
    }
    const report: ImportReport = { ...NO_REPORT, ...(row.report ?? {}) }
    const waiting = new Map<string, ImportWaiting>()
    let step = row.step ?? 0
    let offset = row.stepMessages ?? 0
    let moved = 0
    const started = Date.now()
    const full = () => moved >= pageSize(ctx, MESSAGES_PER_CALL) || (moved > 0 && Date.now() - started > TIME_PER_CALL_MS)
    while (step < conversations.length && !full()) {
      const c = conversations[step]!
      const built = await build(ctx, ex, c, names, row.id)
      if (!built.channel) {
        report.skipped++
        step++
        offset = 0
        continue
      }
      if (offset === 0) {
        if (await importChannel(ctx, built)) report[c.kind === 'public' || c.kind === 'private' ? 'channels' : 'direct']++
        report.members += await importAll(ctx, 'memberships', built.memberships)
      }
      // Messages come in time order, so a thread's start is brought over before its replies.
      while (offset < built.messages.length && !full()) {
        const batch = built.messages.slice(offset, offset + pageSize(ctx, MESSAGE_BATCH))
        report.messages += await importAll(ctx, 'messages', batch)
        offset += batch.length
        moved += batch.length
      }
      if (offset < built.messages.length) break
      await importAll(ctx, 'importFiles', built.links)
      report.files += built.files
      report.dropped += built.dropped
      for (const [key, w] of Object.entries(built.waiting)) {
        const before = waiting.get(key) ?? byKey.get(key)?.waiting ?? { channels: [], reactions: [] }
        waiting.set(key, {
          channels: [...new Set([...before.channels, ...w.channels])].slice(0, MAX_WAITING_CHANNELS),
          reactions: [...new Set([...before.reactions, ...w.reactions])].slice(0, MAX_WAITING_REACTIONS),
        })
      }
      step++
      offset = 0
    }
    for (const [key, w] of waiting) {
      const p = byKey.get(key)
      if (p) await ctx.db.collection('importPeople').update(p.id, { waiting: w })
    }
    const done = step >= conversations.length
    if (done) for (const p of rows) if (p.person && !p.bot) await keepSlackUser(ctx, p.person, p.key)
    const next = (await ctx.db.collection('imports').update(row.id, { step, stepMessages: offset, report, status: done ? 'done' : 'running', ...(done ? { file: null } : {}) })) as unknown as ImportRow
    return viewOf(ctx, next)
  },
)

export const RELINK_TRIGGER = 'relinked'
const RELINK_BATCH = 200

type Relink = { import: string; key: string; person: string; round?: number }

const assignImportPerson = defineAction(
  app,
  {
    description:
      'After a Slack import, names who someone kept under their Slack name is here: their messages, reactions and channels move to that person in the background',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }), key: f.string({ required: true, maxLength: 40 }), person: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const row = await importOf(ctx, input.id)
    if (row.status !== 'done') throw new OpenBaseError(409, 'conflict', 'The import is not done; set the person before it starts')
    const p = await personRow(ctx, row, input.key)
    if (p.bot || p.person || p.decision !== 'keep') {
      throw new OpenBaseError(409, 'conflict', 'Only people kept under their Slack name can be named after the import')
    }
    if (!(await ctx.people.get(input.person))) throw new OpenBaseError(400, 'invalid', 'No member of this workspace with this id')
    await ctx.db.collection('importPeople').update(p.id, { person: input.person })
    await keepSlackUser(ctx, input.person, input.key)
    const data: Relink = { import: row.id, key: input.key, person: input.person }
    await ctx.timers.set({ trigger: RELINK_TRIGGER, key: `relink:${row.id}:${input.key}:0`.slice(0, 200), at: new Date(), data })
    return { key: input.key, person: input.person }
  },
)

/** Moves what someone kept under their Slack name wrote, reacted to and was a member of to the person the admin named, a batch at a time. */
const relinked = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Moves messages, reactions and channels of someone kept under their Slack name to the person the admin named after the import' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data as Relink
    const row = (await ctx.db.collection('imports').get(data.import).catch(() => null)) as unknown as ImportRow | null
    if (!row) return
    // A timer cannot move an earlier import's people (only an admin's action imports), so it reads them where they are.
    const earlier = Boolean(row.people?.length)
    const p = earlier
      ? earlierPeople(row).find((x) => x.key === data.key) ?? null
      : ((await ctx.db.collection('importPeople').get(await personId(row.id, data.key)).catch(() => null)) as unknown as PersonRow | null)
    if (!p || p.person !== data.person) return
    const messages = ctx.db.collection('messages')
    let more = false
    const waiting = earlier ? row.waiting?.[data.key] : p.waiting
    if (waiting) {
      for (const channel of waiting.channels) {
        const there = await ctx.db.collection('memberships').list({ where: { channel, person: data.person }, limit: 1 })
        if (!there.length && (await ctx.db.collection('channels').get(channel).catch(() => null))) {
          await ctx.db.collection('memberships').insert({ channel, person: data.person, role: 'member' })
        }
      }
      for (const id of waiting.reactions.slice(0, RELINK_BATCH)) {
        const m = (await messages.get(id).catch(() => null)) as unknown as MessageRecord | null
        if (!m?.slackReactions) continue
        const reactions: Record<string, string[]> = { ...(m.reactions ?? {}) }
        const slack: Record<string, string[]> = {}
        for (const [emoji, keys] of Object.entries(m.slackReactions)) {
          if (keys.includes(data.key)) reactions[emoji] = [data.person, ...(reactions[emoji] ?? []).filter((p) => p !== data.person)]
          const rest = keys.filter((k) => k !== data.key)
          if (rest.length) slack[emoji] = rest
        }
        await messages.update(id, { reactions, slackReactions: Object.keys(slack).length ? slack : null })
      }
      const rest = waiting.reactions.slice(RELINK_BATCH)
      const left = rest.length ? { channels: [], reactions: rest } : null
      if (earlier) {
        const { [data.key]: _done, ...others } = row.waiting ?? {}
        await ctx.db.collection('imports').update(row.id, { waiting: left ? { ...others, [data.key]: left } : others })
      } else await ctx.db.collection('importPeople').update(p.id, { waiting: left })
      more = rest.length > 0
    }
    const authored = await messages.list({ where: { fromSlack: data.key }, limit: RELINK_BATCH })
    for (const m of authored) await messages.update(m.id, { author: data.person, from: null, fromSlack: null })
    if (more || authored.length === RELINK_BATCH) {
      const round = (data.round ?? 0) + 1
      await ctx.timers.set({ trigger: RELINK_TRIGGER, key: `relink:${row.id}:${data.key}:${round}`.slice(0, 200), at: new Date(), data: { ...data, round } })
    }
  },
)

const requestSlackFiles = defineAction(
  app,
  {
    description: 'Asks a workspace admin to approve Slack’s file address for the app, so the files the export names can be fetched',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<ImportView> => {
    await requireAdmin(ctx)
    const row = await importOf(ctx, input.id)
    await ctx.http.origins.request({ origin: SLACK_FILES, purpose: 'Fetches the images and documents of a Slack export into Teams' })
    return viewOf(ctx, row)
  },
)

export const FILES_TRIGGER = 'fetchedFiles'
const FILES_PER_RUN = 10
/** The platform allows an app 120 requests a minute to one origin; at 1.5 s a file, three stay below it. */
const FILES_AT_ONCE = 3
const RATE_PAUSE_MS = 30_000

type FilesRun = { import: string; round?: number }

const fetchSlackFiles = defineAction(
  app,
  {
    description:
      'Starts fetching the files of a Slack import from Slack in the background; each is attached to its message in place of the note with its name. Needs Slack’s file address approved',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx): Promise<ImportView> => {
    await requireAdmin(ctx)
    const row = await importOf(ctx, input.id)
    const files = await filesOf(ctx, row)
    if (files.approval !== 'approved') throw new OpenBaseError(409, 'conflict', `${SLACK_FILES} is not approved for Teams yet; a workspace admin approves it under Admin, Outgoing requests`)
    if (row.status !== 'done') throw new OpenBaseError(409, 'conflict', 'The files come once the import is done')
    if (files.waiting) {
      const data: FilesRun = { import: row.id, round: 0 }
      await ctx.timers.set({ trigger: FILES_TRIGGER, key: `files:${row.id}:0`, at: new Date(), data })
    }
    return view(row, files, await peopleRows(ctx, row))
  },
)

/** Fetches a few files of an import, three messages at a time, attaches them, and sets itself again while files wait; it pauses when the app's request rate is reached. */
const fetchedFiles = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Fetches the next files of a Slack import from Slack and attaches them to their messages' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data as FilesRun
    const links = ctx.db.collection('importFiles')
    const messages = ctx.db.collection('messages')
    const batch = await links.list({ where: { import: data.import, status: 'waiting' }, limit: FILES_PER_RUN })
    let pause = false
    let withdrawn = false
    const errors: unknown[] = []
    const stopped = () => pause || withdrawn || errors.length > 0
    const copy = async (l: (typeof batch)[number]) => {
      const m = l.message ? ((await messages.get(l.message).catch(() => null)) as unknown as MessageRecord | null) : null
      if (!m || m.deleted || !l.channel) {
        await links.update(l.id, { status: 'failed' })
        return
      }
      if (stopped()) return
      let got: Awaited<ReturnType<typeof ctx.http.download>> | null = null
      try {
        got = await ctx.http.download({ url: l.url, collection: 'attachments', field: 'file', name: l.name })
      } catch (err) {
        if (err instanceof OpenBaseError && err.code === 'rate_limited') {
          pause = true
          return
        }
        // Slack redirects a file it does not hand over to a login page, and the platform refuses that address like one nobody approved: only a withdrawn approval stops the rest.
        if (err instanceof OpenBaseError && err.code === 'forbidden' && (await filesApproval(ctx)) !== 'approved') {
          withdrawn = true
          return
        }
      }
      if (got?.status === 429) {
        pause = true
        return
      }
      if (!got?.file) {
        await links.update(l.id, { status: 'failed' })
        return
      }
      await ctx.db.collection('attachments').insert({ message: m.id, channel: l.channel, file: got.file })
      const lines = (m.text ?? '').split('\n')
      const note = lines.indexOf(fileNote(l.name))
      if (note >= 0) lines.splice(note, 1)
      await messages.update(m.id, { hasFiles: true, text: lines.join('\n').trim() })
      await links.update(l.id, { status: 'done' })
    }
    // Files of one message change the same text, so they follow each other.
    const groups = [...new Set(batch.map((l) => l.message))].map((id) => batch.filter((l) => l.message === id))
    await Promise.all(
      Array.from({ length: FILES_AT_ONCE }, async () => {
        for (let group = groups.shift(); group; group = groups.shift()) {
          for (const l of group) {
            if (stopped()) return
            await copy(l).catch((err) => errors.push(err))
          }
        }
      }),
    )
    if (errors.length) throw errors[0]
    if (withdrawn) return
    if (pause || batch.length === FILES_PER_RUN) {
      const round = (data.round ?? 0) + 1
      await ctx.timers.set({ trigger: FILES_TRIGGER, key: `files:${data.import}:${round}`, at: new Date(Date.now() + (pause ? RATE_PAUSE_MS : 0)), data: { ...data, round } })
    }
  },
)

const discardImport = defineAction(
  app,
  { description: 'Removes one of the admin’s Slack imports with its export and the file addresses not fetched yet; what was brought over stays', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const row = await importOf(ctx, input.id)
    await removeAll(ctx, 'importFiles', row.id)
    await removeAll(ctx, 'importPeople', row.id)
    await ctx.db.collection('imports').delete(row.id)
    return { id: row.id, deleted: true }
  },
)

export const slackActions = {
  startSlackImport,
  slackImport,
  setImportPerson,
  decideImportPerson,
  rematchImportPeople,
  runSlackImport,
  assignImportPerson,
  requestSlackFiles,
  fetchSlackFiles,
  discardImport,
}
export const slackTriggers = { [RELINK_TRIGGER]: relinked, [FILES_TRIGGER]: fetchedFiles }
