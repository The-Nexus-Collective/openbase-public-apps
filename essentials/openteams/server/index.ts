import { createWorker, defineAction, defineTrigger, OpenBaseError, pageSize, type ActionContext } from '@openbase/app-sdk/server'
import { f, type AppDefinition, type Language, type TriggerEvent } from '@openbase/app-sdk'
import app from '../openbase.app'
import { slackActions, slackTriggers } from './slack'
import { openbaseAppActions } from './openbase-apps'
import { slackAppActions } from './slack-apps'
import { slackApi } from './slack-api'
import { reactionEvent, slackEventTriggers } from './slack-events'
import { slackInteractiveActions, slackInteractiveTriggers } from './slack-interactive'
import { bumpMessage, byIds, countUnread, followersOf, onNewest, readHidden, replied, repliesRead, threadActions, type UnreadEntry, unreadIn } from './threads'
import {
  authorIds,
  type BrowseRow,
  calleeOf,
  type ChannelDetail,
  type ChannelRow,
  type LastMessage,
  channelName,
  defaultNotify,
  type Extras,
  directKey,
  draftKeyOf,
  emojify,
  type FileRef,
  type HookRow,
  type LinkCards,
  type LinkPreview,
  MAX_DIRECT,
  MAX_FILES,
  MAX_LINKS,
  MAX_MEMBERS_AT_ONCE,
  type Meeting,
  mentionsIn,
  reachFields,
  type MessageRecord,
  NAME,
  noticeGroup,
  type Notify,
  peopleOf,
  plainText,
  type Posted,
  reactionOf,
  ringable,
  ringOf,
  type Sidebar,
  type Thread,
  urlsIn,
  type WebhookRow,
  type Webhooks,
  webhookText,
} from '../shared/teams'
import { systemText, type SystemEvent } from '../shared/system'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>

type Channel = {
  id: string
  version: number
  createdAt: string
  name?: string | null
  topic?: string | null
  purpose?: string | null
  kind: 'channel' | 'direct'
  public?: boolean | null
  owner: string
  archived?: boolean | null
  mandatory?: boolean | null
  lastMessageAt?: string | null
  dmKey?: string | null
  huddle?: string[] | null
  huddleSession?: string | null
  huddleBy?: string | null
  huddleAt?: string | null
  huddleThread?: string | null
}
type Draft = { id: string; version: number; person: string; key: string; value?: string | null }
type Attachment = { id: string; message?: string | null; draft?: string | null; channel: string; file?: FileRef | null }
type Membership = { id: string; channel: string; person: string; role: 'admin' | 'member' }
type State = {
  id: string
  version: number
  person: string
  channel: string
  lastRead?: string | null
  lastReadAt?: string | null
  readCount?: number | null
  readMentions?: number | null
  muted?: boolean | null
  starred?: boolean | null
  notify?: Notify | null
  huddleDismissed?: string | null
}

const LIMIT = 1000
/** The most people the platform looks up in one call. */
const PEOPLE_AT_ONCE = 200
// Each read is a round trip to the platform; reads of many records go in parallel batches.
const BATCH = 16
const MAX_TEXT = 10000

async function inBatches<T, R>(items: T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += BATCH) out.push(...(await Promise.all(items.slice(i, i + BATCH).map(read))))
  return out
}

function text(value: unknown, max: number, what: string): string {
  if (value == null) return ''
  if (typeof value !== 'string' || value.length > max) throw new OpenBaseError(400, 'invalid', `${what} must be a text of at most ${max} characters`)
  return value.trim()
}

function personList(value: unknown, max: number, what: string): string[] {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > max || value.some((p) => typeof p !== 'string' || !p || p.length > 64)) throw new OpenBaseError(400, 'invalid', `${what} must be a list of at most ${max} people`)
  return [...new Set(value as string[])]
}

function fileList(value: unknown): FileRef[] {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > MAX_FILES) throw new OpenBaseError(400, 'invalid', `files must be a list of at most ${MAX_FILES} files`)
  return (value as unknown[]).map((v) => {
    const o = (v ?? {}) as Partial<FileRef>
    if (typeof o.id !== 'string' || typeof o.name !== 'string') throw new OpenBaseError(400, 'invalid', 'Each file needs the id and name of an upload')
    return { id: o.id, name: o.name, size: Number(o.size) || 0, contentType: typeof o.contentType === 'string' ? o.contentType : 'application/octet-stream' }
  })
}

async function channelOf(ctx: Ctx, id: string): Promise<Channel> {
  const c = (await ctx.db.collection('channels').get(id).catch(() => null)) as unknown as Channel | null
  if (!c) throw new OpenBaseError(404, 'not_found', 'No such channel, or it is not shared with you')
  return c
}

async function membershipOf(ctx: Ctx, channel: string, person: string): Promise<Membership | null> {
  return ((await ctx.db.collection('memberships').list({ where: { channel, person }, limit: 1 }))[0] as unknown as Membership | undefined) ?? null
}

async function membersOf(ctx: Ctx, channel: string): Promise<Membership[]> {
  return (await ctx.db.collection('memberships').list({ where: { channel }, limit: LIMIT })) as unknown as Membership[]
}

async function stateOf(ctx: Ctx, channel: string, person: string): Promise<State | null> {
  return ((await ctx.db.collection('states').list({ where: { channel, person }, limit: 1 }))[0] as unknown as State | undefined) ?? null
}

async function messageOf(ctx: Ctx, id: string): Promise<MessageRecord> {
  const m = (await ctx.db.collection('messages').get(id).catch(() => null)) as unknown as MessageRecord | null
  if (!m || m.deleted) throw new OpenBaseError(404, 'not_found', 'No such message, or it is not shared with you')
  return m
}

/** Members write; people who only read a public channel join it on their first message. */
async function ensureMember(ctx: Ctx, c: Channel): Promise<Membership> {
  const me = ctx.user.id
  const m = await membershipOf(ctx, c.id, me)
  if (m) return m
  if (c.kind !== 'channel' || !c.public) throw new OpenBaseError(403, 'forbidden', 'Only members write in this conversation')
  return join(ctx, c)
}

async function join(ctx: Ctx, c: Channel): Promise<Membership> {
  const me = ctx.user.id
  const m = (await ctx.db.collection('memberships').insert({ channel: c.id, person: me, role: 'member' })) as unknown as Membership
  await ensureState(ctx, c.id, me)
  await systemLine(ctx, c, { kind: 'joined', who: await who(ctx, me) })
  return m
}

async function ensureState(ctx: Ctx, channel: string, person: string): Promise<State> {
  const found = await stateOf(ctx, channel, person)
  if (found) return found
  return (await ctx.db
    .collection('states')
    .insert({ person, channel })
    .catch(async (err: unknown) => {
      if (err instanceof OpenBaseError && err.code === 'conflict') return stateOf(ctx, channel, person)
      throw err
    })) as unknown as State
}

const manages = (c: Channel, m: Pick<Membership, 'role'> | null | undefined, person: string): boolean => Boolean(m && (m.role === 'admin' || c.owner === person))

async function requireAdmin(ctx: Ctx, c: Channel): Promise<void> {
  const m = await membershipOf(ctx, c.id, ctx.user.id)
  if (c.kind === 'direct' || !manages(c, m, ctx.user.id)) throw new OpenBaseError(403, 'forbidden', 'Only the admins of the channel may do this')
}

function writable(c: Channel): void {
  if (c.archived) throw new OpenBaseError(409, 'conflict', 'The channel is archived; unarchive it to write again')
}

async function workspaceAdmin(ctx: Ctx): Promise<boolean> {
  if (ctx.user.role === 'visitor' || ctx.user.agent) return false
  return (await ctx.access.me().catch(() => null))?.isAdmin === true
}

function stays(c: Channel): void {
  if (c.mandatory) throw new OpenBaseError(409, 'conflict', 'Everyone in the workspace is a member of this channel; a workspace admin makes it optional first')
}

async function draftOf(ctx: Ctx, key: string): Promise<Draft | null> {
  return ((await ctx.db.collection('drafts').list({ where: { person: ctx.user.id, key }, limit: 1 }))[0] as unknown as Draft | undefined) ?? null
}

async function draftRows(ctx: Ctx, draft: Draft | null): Promise<Attachment[]> {
  if (!draft) return []
  return (await ctx.db.collection('attachments').list({ where: { draft: draft.id }, orderBy: { field: 'createdAt' }, limit: MAX_FILES * 2 })) as unknown as Attachment[]
}

async function draftFilesOf(ctx: Ctx, key: string): Promise<FileRef[]> {
  return (await draftRows(ctx, await draftOf(ctx, key))).map((r) => r.file).filter((f): f is FileRef => Boolean(f))
}

const who = (ctx: Ctx, person: string) => whoAll(ctx, [person])

async function whoAll(ctx: Ctx, people: string[]): Promise<string> {
  return (await mentionsOf(ctx, people)).join(', ')
}

async function mentionsOf(ctx: Ctx, people: string[]): Promise<string[]> {
  const byId = await names(ctx, people)
  return people.map((p) => `@[${(byId.get(p) ?? '').replace(/[[\]]/g, '')}](person:${p})`)
}

const NOTICE: Record<Language, { someone: string; in: string; thread: string; meeting: string; file: string; huddle: string }> = {
  en: { someone: 'Someone', in: 'in', thread: 'thread', meeting: 'Meeting', file: 'File', huddle: 'is inviting you to a huddle' },
  de: { someone: 'Jemand', in: 'in', thread: 'Thread', meeting: 'Besprechung', file: 'Datei', huddle: 'lädt dich zu einem Huddle ein' },
  pl: { someone: 'Ktoś', in: 'w', thread: 'wątek', meeting: 'Spotkanie', file: 'Plik', huddle: 'zaprasza cię na huddle' },
  nb: { someone: 'Noen', in: 'i', thread: 'tråd', meeting: 'Møte', file: 'Fil', huddle: 'inviterer deg til en huddle' },
}

function clip(s: string, max: number): string {
  if (s.length <= max) return s
  const cut = s.slice(0, max - 1)
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`
}

async function systemLine(ctx: Ctx, c: Channel, event: SystemEvent): Promise<void> {
  await ctx.db.collection('messages').insert({ channel: c.id, author: ctx.user.id, kind: 'system', event, text: systemText(event, 'en') })
}

/** What was counted for a person in a conversation, read or not. */
export type Counted = { count: number; mentions: number; replies: number }
type ReadState = Pick<State, 'lastRead' | 'readCount' | 'readMentions'>

/** What was counted for the person less what they read. */
export function unreadOf(s: ReadState | null, counted: Counted | undefined): { unread: number; mentions: number } {
  return { unread: Math.max(0, (counted?.count ?? 0) - (s?.readCount ?? 0)), mentions: Math.max(0, (counted?.mentions ?? 0) - (s?.readMentions ?? 0)) }
}

/**
 * What reading up to a message changes in the person's state, null when nothing. It keeps how many
 * were counted, also below zero: when reading still took entries off the journal, two devices at
 * once could take them off twice.
 */
export function readPatch(s: ReadState, counted: Counted | undefined, message: string, at: string): Record<string, unknown> | null {
  const readCount = counted?.count ?? 0
  const readMentions = counted?.mentions ?? 0
  if (s.lastRead === message && (s.readCount ?? 0) === readCount && (s.readMentions ?? 0) === readMentions) return null
  return { lastRead: message, lastReadAt: at, readCount, readMentions }
}

async function countsOf(ctx: Ctx, where: Record<string, string>): Promise<Map<string, Counted>> {
  const rows = await ctx.db.collection('unread').balance({ sum: ['count', 'mentions', 'replies'], groupBy: ['channel'], where })
  return new Map(rows.map((r) => [String(r.group.channel), { count: r.sums.count ?? 0, mentions: r.sums.mentions ?? 0, replies: r.sums.replies ?? 0 }]))
}

/** How much of the newest message a row carries: a line in a list, never the whole message. */
const PREVIEW = 300

/** A direct conversation's newest message as its row shows it: a message, not a line about the
 *  conversation, not deleted, not in a thread. Read when the list is, so an edit or a delete
 *  never leaves an old text behind. */
async function lastOf(ctx: Ctx, channel: string): Promise<LastMessage | null> {
  const recent = (await ctx.db.collection('messages').list({ where: { channel, parent: null }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 5 })) as unknown as MessageRecord[]
  const m = recent.find((r) => r.kind === 'message' && !r.deleted)
  return m?.author ? { author: m.author, text: (m.text ?? '').slice(0, PREVIEW), files: Boolean(m.hasFiles) } : null
}

function row(c: Channel, s: State | null, me: string, people: string[], counted: Counted | undefined, last: LastMessage | null = null): ChannelRow {
  return {
    id: c.id,
    kind: c.kind,
    name: c.name ?? '',
    topic: c.topic ?? '',
    public: Boolean(c.public),
    archived: Boolean(c.archived),
    people: people.length === 1 && people[0] === me ? people : people.filter((p) => p !== me),
    lastMessageAt: c.lastMessageAt ?? null,
    ...unreadOf(s, counted),
    muted: Boolean(s?.muted),
    starred: Boolean(s?.starred),
    notify: s?.notify ?? defaultNotify(c.kind),
    huddle: c.huddle ?? [],
    huddleThread: c.huddleThread ?? null,
    ring: ringOf(c, s, me, people),
    last,
  }
}


/* ---------- Reading ---------- */

const sidebar = defineAction(
  app,
  { description: 'The person’s channels and direct messages with unread messages and mentions, starred ones first', effect: 'read', input: {} },
  async (_input, ctx): Promise<Sidebar> => {
    const me = ctx.user.id
    const [mine, stateRows, counts, read, blocked] = await Promise.all([
      ctx.db.collection('memberships').list({ where: { person: me }, limit: LIMIT }) as unknown as Promise<Membership[]>,
      ctx.db.collection('states').list({ where: { person: me }, limit: LIMIT }) as unknown as Promise<State[]>,
      countsOf(ctx, { person: me }),
      repliesRead(ctx),
      blockedBy(ctx, me),
    ])
    const states = new Map(stateRows.map((s) => [s.channel, s]))
    const channels = await byIds<Channel>(mine.map((m) => m.channel), (ids) => ctx.db.collection('channels').list({ where: { id: { in: ids } }, limit: ids.length }))
    const direct = channels.filter((c) => c.kind === 'direct' && !c.archived && Boolean(c.lastMessageAt))
    const lasts = new Map(await inBatches(direct, async (c) => [c.id, await lastOf(ctx, c.id)] as const))
    const rows: ChannelRow[] = []
    for (const c of channels) {
      rows.push(row(c, states.get(c.id) ?? null, me, peopleOf(c), counts.get(c.id), lasts.get(c.id) ?? null))
    }
    const byName = (a: ChannelRow, b: ChannelRow) => a.name.localeCompare(b.name)
    const byRecent = (a: ChannelRow, b: ChannelRow) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '')
    const open = rows.filter((r) => !r.archived)
    return {
      starred: open.filter((r) => r.starred).sort(byName),
      channels: open.filter((r) => !r.starred && r.kind === 'channel').sort(byName),
      direct: open.filter((r) => !r.starred && r.kind === 'direct').sort(byRecent),
      unread: open.filter((r) => !r.muted).reduce((n, r) => n + (r.kind === 'direct' ? r.unread : 0), 0),
      mentions: open.filter((r) => !r.muted).reduce((n, r) => n + r.mentions, 0),
      threads: open.filter((r) => !r.muted).reduce((n, r) => n + Math.max(0, (counts.get(r.id)?.replies ?? 0) - (read.get(r.id) ?? 0)), 0),
      blocked,
    }
  },
)

/** The most records one read returns. */
const ONE_READ = 500

/** How many members each channel has, counted from one read for many channels. More members than a read returns: each half by itself. */
async function membersIn(ctx: Ctx, channels: string[]): Promise<[string, number][]> {
  const memberships = ctx.db.collection('memberships')
  if (channels.length === 1) return [[channels[0]!, await memberships.count({ channel: channels[0]! })]]
  const most = pageSize(ctx, ONE_READ)
  const rows = await memberships.select(['channel']).list({ where: { channel: { in: channels } }, limit: most })
  if (rows.length >= most) {
    const half = Math.ceil(channels.length / 2)
    return (await Promise.all([membersIn(ctx, channels.slice(0, half)), membersIn(ctx, channels.slice(half))])).flat()
  }
  const out = new Map<string, number>()
  for (const { channel } of rows) out.set(String(channel), (out.get(String(channel)) ?? 0) + 1)
  return [...out]
}

const browse = defineAction(
  app,
  { description: 'The public channels of the workspace matching what the person typed, with how many members each has and whether the person is one', effect: 'read', input: { query: f.string({ maxLength: 80 }), archived: f.boolean() } },
  async (input, ctx): Promise<{ items: BrowseRow[] }> => {
    const q = channelName(input.query ?? '')
    const [all, own] = await Promise.all([
      ctx.db.collection('channels').list({ where: { kind: 'channel', public: true }, limit: LIMIT }) as unknown as Promise<Channel[]>,
      ctx.db.collection('memberships').list({ where: { person: ctx.user.id }, limit: LIMIT }) as unknown as Promise<Membership[]>,
    ])
    const mine = new Set(own.map((m) => m.channel))
    const found = all
      .filter((c) => Boolean(c.archived) === Boolean(input.archived))
      .filter((c) => !q || (c.name ?? '').includes(q) || (c.topic ?? '').toLocaleLowerCase().includes(q))
      .slice(0, 200)
    const counts = new Map(await byIds<[string, number]>(found.map((c) => c.id), (ids) => membersIn(ctx, ids)))
    const items: BrowseRow[] = found.map((c) => ({ id: c.id, name: c.name ?? '', topic: c.topic ?? '', purpose: c.purpose ?? '', members: counts.get(c.id) ?? 0, joined: mine.has(c.id), archived: Boolean(c.archived), lastMessageAt: c.lastMessageAt ?? null }))
    return { items: items.sort((a, b) => Number(b.joined) - Number(a.joined) || b.members - a.members || a.name.localeCompare(b.name)) }
  },
)

const channel = defineAction(
  app,
  { description: 'One channel or direct message: name, topic, members, whether everyone is in it, the person’s role, read state, notification settings and the files waiting in their draft', effect: 'read', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx): Promise<ChannelDetail> => {
    const me = ctx.user.id
    const opened = channelOf(ctx, input.id)
    const [c, members, state, pinned, ownCounts, mandate, draftFiles] = await Promise.all([
      opened,
      membersOf(ctx, input.id),
      stateOf(ctx, input.id, me),
      ctx.db.collection('messages').count({ channel: input.id, pinned: true }),
      countsOf(ctx, { person: me, channel: input.id }),
      opened.then((c) => (c.kind === 'channel' ? workspaceAdmin(ctx) : false)),
      draftFilesOf(ctx, draftKeyOf(input.id)),
    ])
    const own = members.find((m) => m.person === me)
    const admin = c.kind === 'channel' && manages(c, own, me)
    const s = own ? state : null
    const counts = own ? ownCounts : new Map<string, Counted>()
    return {
      ...row(c, s, me, members.map((m) => m.person), counts.get(c.id)),
      purpose: c.purpose ?? '',
      owner: c.owner,
      member: Boolean(own),
      admin,
      canConnectHook: canConnectHook(c, Boolean(own), admin || mandate),
      members: members.map((m) => ({ person: m.person, role: m.role })).sort((a, b) => Number(b.role === 'admin') - Number(a.role === 'admin')),
      lastRead: s?.lastRead ?? null,
      pinned,
      mandatory: Boolean(c.mandatory),
      canMandate: mandate,
      draftFiles,
    }
  },
)

const thread = defineAction(
  app,
  { description: 'The message a thread answers, also when it was deleted, so its replies can be shown below it, the files waiting in the person’s draft for the thread, and how many of its replies they have not read', effect: 'read', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx): Promise<Thread> => {
    const m = (await ctx.db.collection('messages').get(input.id).catch(() => null)) as unknown as MessageRecord | null
    if (!m) throw new OpenBaseError(404, 'not_found', 'No such message, or it is not shared with you')
    const root = m.parent ? ((await ctx.db.collection('messages').get(m.parent).catch(() => null)) as unknown as MessageRecord | null) : m
    if (!root) throw new OpenBaseError(404, 'not_found', 'No such message, or it is not shared with you')
    const [draftFiles, unread] = await Promise.all([draftFilesOf(ctx, draftKeyOf(root.channel, root.id)), unreadIn(ctx, root.id)])
    return { root, draftFiles, unread }
  },
)

const extras = defineAction(
  app,
  {
    description: 'For the messages on screen: the files of those that have some and how many replies the threads of the others have',
    effect: 'read',
    input: { files: f.json({ description: 'Ids of messages with files, at most 100' }), threads: f.json({ description: 'Ids of messages with replies, at most 100' }) },
  },
  async (input, ctx): Promise<Extras> => {
    const ids = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string' && x.length <= 64).slice(0, 100) : [])
    const out: Extras = { files: {}, replies: {} }
    const withFiles = ids(input.files)
    const withThreads = ids(input.threads)
    const [files, replies] = await Promise.all([
      inBatches(withFiles, (id) => ctx.db.collection('attachments').list({ where: { message: id }, orderBy: { field: 'createdAt' }, limit: MAX_FILES })),
      inBatches(withThreads, (id) => ctx.db.collection('messages').count({ parent: id })),
    ])
    withFiles.forEach((id, i) => (out.files[id] = (files[i] ?? []).map((r) => r.file as FileRef).filter(Boolean)))
    withThreads.forEach((id, i) => (out.replies[id] = replies[i] ?? 0))
    return out
  },
)

/* ---------- Channels ---------- */

const createChannel = defineAction(
  app,
  {
    description: 'Creates a channel the person manages, public for the whole workspace or private for its members, and adds the people named',
    effect: 'write',
    input: {
      name: f.string({ required: true, maxLength: 80 }),
      topic: f.string({ maxLength: 250 }),
      purpose: f.string({ maxLength: 1000 }),
      public: f.boolean(),
      members: f.json({ description: 'Person ids to add, e.g. ["p1", "p2"]' }),
    },
  },
  async (input, ctx) => {
    const name = channelName(input.name)
    if (!NAME.test(name)) throw new OpenBaseError(400, 'invalid', 'A channel name has letters, digits, - and _ only, e.g. team-nord')
    const taken = await ctx.db.collection('channels').list({ where: { kind: 'channel', name }, limit: 1 })
    if (taken.length) throw new OpenBaseError(409, 'conflict', `A channel named ${name} already exists`)
    const others = personList(input.members, MAX_MEMBERS_AT_ONCE, 'members').filter((p) => p !== ctx.user.id)
    const c = (await ctx.db.collection('channels').insert({
      name,
      kind: 'channel',
      public: input.public !== false,
      owner: ctx.user.id,
      topic: text(input.topic, 250, 'topic'),
      purpose: text(input.purpose, 1000, 'purpose'),
      lastMessageAt: new Date().toISOString(),
    })) as unknown as Channel
    await ctx.db.collection('memberships').insert({ channel: c.id, person: ctx.user.id, role: 'admin' })
    await ensureState(ctx, c.id, ctx.user.id)
    for (const p of others) await ctx.db.collection('memberships').insert({ channel: c.id, person: p, role: 'member' })
    await systemLine(ctx, c, { kind: 'created', who: await who(ctx, ctx.user.id), name })
    return { id: c.id, name }
  },
)

const openDirect = defineAction(
  app,
  { description: 'Opens the direct message with one or more colleagues, creating it the first time', effect: 'write', input: { people: f.json({ required: true, description: 'Person ids, e.g. ["p1"]' }) } },
  async (input, ctx) => directWith(ctx, personList(input.people, MAX_DIRECT, 'people')),
)

/** The direct message of the person with `others`, made the first time; with nobody else it is their own, for notes as in Slack. */
async function directWith(ctx: Ctx, others: string[]): Promise<{ id: string; created: boolean }> {
  const me = ctx.user.id
  const people = [...new Set([me, ...others])]
  if (people.length > MAX_DIRECT + 1) throw new OpenBaseError(400, 'invalid', `A direct message has at most ${MAX_DIRECT + 1} people`)
  const known = await ctx.people.list({ ids: people, limit: people.length })
  if (known.length !== people.length) throw new OpenBaseError(400, 'invalid', 'Everyone in a direct message must be in the workspace')
  const key = directKey(people)
  const existing = async () => (await ctx.db.collection('channels').list({ where: { dmKey: key }, limit: 1 }))[0]
  const found = await existing()
  if (found) return { id: found.id, created: false }
  let c: Channel
  try {
    c = (await ctx.db.collection('channels').insert({ kind: 'direct', public: false, owner: me, dmKey: key, lastMessageAt: new Date().toISOString() })) as unknown as Channel
  } catch (err) {
    // Every device of the person opens their own conversation when the app starts, often at the same time.
    const made = err instanceof OpenBaseError && err.code === 'conflict' ? await existing() : undefined
    if (made) return { id: made.id, created: false }
    throw err
  }
  for (const p of people) await ctx.db.collection('memberships').insert({ channel: c.id, person: p, role: 'member' })
  await ensureState(ctx, c.id, me)
  return { id: c.id, created: true }
}

const updateChannel = defineAction(
  app,
  {
    description: 'Renames a channel or changes its topic, purpose or whether the whole workspace finds it; only its admins, the topic every member',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }), name: f.string({ maxLength: 80 }), topic: f.string({ maxLength: 250 }), purpose: f.string({ maxLength: 1000 }), public: f.boolean() },
  },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.id)
    if (c.kind !== 'channel') throw new OpenBaseError(400, 'invalid', 'Direct messages have no name or topic')
    writable(c)
    if (!(await membershipOf(ctx, c.id, ctx.user.id))) throw new OpenBaseError(403, 'forbidden', 'Only members change the channel')
    const patch: Record<string, unknown> = {}
    const lines: SystemEvent[] = []
    if (input.name != null || input.purpose != null || input.public != null) await requireAdmin(ctx, c)
    if (input.name != null) {
      const name = channelName(input.name)
      if (!NAME.test(name)) throw new OpenBaseError(400, 'invalid', 'A channel name has letters, digits, - and _ only, e.g. team-nord')
      if (name !== c.name) {
        const taken = await ctx.db.collection('channels').list({ where: { kind: 'channel', name }, limit: 1 })
        if (taken.length) throw new OpenBaseError(409, 'conflict', `A channel named ${name} already exists`)
        patch.name = name
        lines.push({ kind: 'renamed', who: await who(ctx, ctx.user.id), name })
      }
    }
    if (input.topic != null) {
      patch.topic = text(input.topic, 250, 'topic')
      lines.push(patch.topic ? { kind: 'topic', who: await who(ctx, ctx.user.id), topic: String(patch.topic) } : { kind: 'topicRemoved', who: await who(ctx, ctx.user.id) })
    }
    if (input.purpose != null) patch.purpose = text(input.purpose, 1000, 'purpose')
    if (input.public != null && input.public !== Boolean(c.public)) {
      if (!input.public) stays(c)
      patch.public = input.public
      lines.push({ kind: input.public ? 'public' : 'private', who: await who(ctx, ctx.user.id) })
    }
    if (Object.keys(patch).length) await ctx.db.collection('channels').update(c.id, patch)
    for (const l of lines) await systemLine(ctx, c, l)
    return { id: c.id }
  },
)

const archiveChannel = defineAction(
  app,
  { description: 'Archives a channel, so it stays to read and search but takes no new messages, or brings it back', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }), archived: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.id)
    await requireAdmin(ctx, c)
    if (Boolean(c.archived) === input.archived) return { id: c.id, archived: input.archived }
    if (input.archived) stays(c)
    if (!input.archived) await ctx.db.collection('channels').update(c.id, { archived: false })
    await systemLine(ctx, c, { kind: input.archived ? 'archived' : 'restored', who: await who(ctx, ctx.user.id) })
    if (input.archived) await ctx.db.collection('channels').update(c.id, { archived: true })
    return { id: c.id, archived: input.archived }
  },
)

const joinChannel = defineAction(
  app,
  { description: 'Joins a public channel', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.id)
    if (c.kind !== 'channel' || !c.public) throw new OpenBaseError(403, 'forbidden', 'Private channels are joined only when a member adds you')
    writable(c)
    if (!(await membershipOf(ctx, c.id, ctx.user.id))) await join(ctx, c)
    return { id: c.id }
  },
)

async function addMember(ctx: Ctx, channel: string, person: string): Promise<boolean> {
  return ctx.db
    .collection('memberships')
    .insert({ channel, person, role: 'member' })
    .then(
      () => true,
      (err: unknown) => {
        if (err instanceof OpenBaseError && err.code === 'conflict') return false
        throw err
      },
    )
}

const setMandatory = defineAction(
  app,
  {
    description: 'Makes a channel one everyone in the workspace is a member of and nobody leaves, adding everyone, or optional again; only workspace admins',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }), mandatory: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.id)
    if (!(await workspaceAdmin(ctx))) throw new OpenBaseError(403, 'forbidden', 'Only workspace admins decide which channels everyone is in')
    if (c.kind !== 'channel') throw new OpenBaseError(400, 'invalid', 'Only a channel can include everyone')
    writable(c)
    if (Boolean(c.mandatory) === input.mandatory) return { id: c.id, mandatory: input.mandatory, added: 0 }
    if (!(await membershipOf(ctx, c.id, ctx.user.id))) {
      await addMember(ctx, c.id, ctx.user.id)
      await ensureState(ctx, c.id, ctx.user.id)
    }
    await ctx.db.collection('channels').update(c.id, input.mandatory ? { mandatory: true, public: true } : { mandatory: false })
    let added = 0
    if (input.mandatory) {
      const present = new Set((await membersOf(ctx, c.id)).map((m) => m.person))
      for (const p of await ctx.people.list({ limit: 200 })) if (!present.has(p.id) && p.role !== 'visitor' && (await addMember(ctx, c.id, p.id))) added++
    }
    await systemLine(ctx, c, { kind: input.mandatory ? 'mandatory' : 'voluntary', who: await who(ctx, ctx.user.id) })
    return { id: c.id, mandatory: input.mandatory, added }
  },
)

const joinMandatory = defineAction(
  app,
  {
    description: 'Called when the app starts: adds the person to every channel everyone in the workspace is a member of that they are not in yet, and makes their own direct message, so it is in the sidebar from the start as in Slack',
    effect: 'write',
    input: {},
  },
  async (_input, ctx) => {
    if (ctx.user.role === 'visitor' || ctx.user.agent) return { joined: [] }
    const me = ctx.user.id
    await directWith(ctx, [])
    const all = (await ctx.db.collection('channels').list({ where: { kind: 'channel', mandatory: true }, limit: LIMIT })) as unknown as Channel[]
    const mine = new Set(((await ctx.db.collection('memberships').list({ where: { person: me }, limit: LIMIT })) as unknown as Membership[]).map((m) => m.channel))
    const joined: string[] = []
    for (const c of all) {
      if (c.archived || mine.has(c.id)) continue
      if (await addMember(ctx, c.id, me)) joined.push(c.id)
      await ensureState(ctx, c.id, me)
    }
    return { joined }
  },
)

const leaveChannel = defineAction(
  app,
  { description: 'Leaves a channel; the last admin hands it on first', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.id)
    if (c.kind === 'direct') throw new OpenBaseError(400, 'invalid', 'A direct message cannot be left; mute it instead')
    const m = await membershipOf(ctx, c.id, ctx.user.id)
    if (!m) return { id: c.id }
    stays(c)
    const members = await membersOf(ctx, c.id)
    if (m.role === 'admin' && members.length > 1 && !members.some((x) => x.person !== m.person && x.role === 'admin')) throw new OpenBaseError(409, 'conflict', 'Make another member admin before you leave')
    await systemLine(ctx, c, { kind: 'left', who: await who(ctx, ctx.user.id) })
    await ctx.db.collection('memberships').delete(m.id)
    return { id: c.id }
  },
)

const addMembers = defineAction(
  app,
  { description: 'Adds colleagues to a channel; in a private channel only its members may', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }), people: f.json({ required: true, description: 'Person ids, e.g. ["p1", "p2"]' }) } },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.id)
    if (c.kind === 'direct') throw new OpenBaseError(400, 'invalid', 'Start a new direct message to talk with more people')
    writable(c)
    if (!(await membershipOf(ctx, c.id, ctx.user.id))) throw new OpenBaseError(403, 'forbidden', 'Only members add people')
    const people = personList(input.people, MAX_MEMBERS_AT_ONCE, 'people')
    const known = await ctx.people.list({ ids: people, limit: Math.max(1, people.length) })
    if (known.length !== people.length) throw new OpenBaseError(400, 'invalid', 'Only people of the workspace can be added')
    const present = new Set((await membersOf(ctx, c.id)).map((m) => m.person))
    const added: string[] = []
    for (const p of people) {
      if (present.has(p)) continue
      await ctx.db.collection('memberships').insert({ channel: c.id, person: p, role: 'member' })
      added.push(p)
    }
    if (added.length) await systemLine(ctx, c, { kind: 'added', who: await who(ctx, ctx.user.id), whom: await whoAll(ctx, added) })
    return { id: c.id, added }
  },
)

const removeMember = defineAction(
  app,
  { description: 'Removes a member from a channel, or changes whether they are an admin; only admins', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }), person: f.string({ required: true, maxLength: 64 }), role: f.enum(['admin', 'member'] as const) } },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.id)
    await requireAdmin(ctx, c)
    const m = await membershipOf(ctx, c.id, input.person)
    if (!m) throw new OpenBaseError(404, 'not_found', 'This person is not a member')
    if (input.role) {
      if (input.role === 'member' && m.role === 'admin' && !(await membersOf(ctx, c.id)).some((x) => x.id !== m.id && x.role === 'admin')) throw new OpenBaseError(409, 'conflict', 'A channel keeps at least one admin')
      await ctx.db.collection('memberships').update(m.id, { role: input.role })
      return { id: c.id }
    }
    if (input.person === ctx.user.id) throw new OpenBaseError(400, 'invalid', 'Leave the channel instead')
    stays(c)
    await ctx.db.collection('memberships').delete(m.id)
    await systemLine(ctx, c, { kind: 'removed', who: await who(ctx, ctx.user.id), whom: await who(ctx, input.person) })
    return { id: c.id }
  },
)

/* ---------- Messages ---------- */

type PostInput = { channel: string; text?: string | null; parent?: string | null; files?: unknown; key?: string | null; alsoInChannel?: boolean | null }

async function postAsPerson(input: PostInput, ctx: Ctx): Promise<Posted> {
  const c = await channelOf(ctx, input.channel)
  writable(c)
  await ensureMember(ctx, c)
  const typed = text(input.text, MAX_TEXT, 'text')
  const body = emojify(typed)
  const files = fileList(input.files)
  if (!body && !files.length) throw new OpenBaseError(400, 'invalid', 'A message needs text or a file')
  let parent: MessageRecord | null = null
  if (input.parent) {
    parent = await messageOf(ctx, input.parent)
    if (parent.channel !== c.id) throw new OpenBaseError(400, 'invalid', 'The thread belongs to another channel')
    if (parent.parent) parent = await messageOf(ctx, parent.parent)
  }
  const { people, ...addressed } = mentionsIn(body)
  const members = await membersOf(ctx, c.id)
  const reach = new Set(members.map((m) => m.person))
  const mentions = c.public ? people : people.filter((p) => reach.has(p))
  const echoed = Boolean(parent && input.alsoInChannel && body)
  const m = (await ctx.db.collection('messages').insert({
    channel: c.id,
    author: ctx.user.id,
    kind: 'message',
    text: body,
    ...(parent ? { parent: parent.id, inThread: true } : {}),
    ...(echoed ? { alsoInChannel: true } : {}),
    ...(files.length ? { hasFiles: true } : {}),
    ...(urlsIn(body).length ? { hasLink: true } : {}),
    ...(mentions.length ? { mentions } : {}),
    ...reachFields(addressed, c.kind === 'channel'),
    ...(input.key ? { key: text(input.key, 80, 'key') } : {}),
  })) as unknown as MessageRecord
  const draft = files.length ? await draftOf(ctx, draftKeyOf(c.id, parent?.id)) : null
  const waiting = await draftRows(ctx, draft)
  const moved: Attachment[] = []
  try {
    for (const file of files) {
      const row = waiting.find((r) => r.file?.id === file.id && !moved.includes(r))
      if (row) {
        await ctx.db.collection('attachments').update(row.id, { message: m.id, draft: null })
        moved.push(row)
      } else {
        await ctx.db.collection('attachments').insert({ message: m.id, channel: c.id, file })
      }
    }
  } catch (err) {
    for (const r of moved) await ctx.db.collection('attachments').update(r.id, { message: null, draft: r.draft }).catch(() => undefined)
    for (const r of await ctx.db.collection('attachments').list({ where: { message: m.id }, limit: MAX_FILES * 2 }).catch(() => [])) await ctx.db.collection('attachments').delete(r.id).catch(() => undefined)
    await ctx.db.collection('messages').delete(m.id).catch(() => undefined)
    throw err
  }
  if (draft && moved.length === waiting.length && (!draft.value?.trim() || draft.value.trim() === typed)) await ctx.db.collection('drafts').delete(draft.id).catch(() => undefined)
  const now = m.createdAt
  if (parent) await replied(ctx, parent.id, m, ctx.user.id)
  if (echoed) {
    const echo = (await ctx.db.collection('messages').insert({ channel: c.id, author: ctx.user.id, kind: 'message', text: body, echo: m.id, echoRoot: parent?.id, ...(urlsIn(body).length ? { hasLink: true } : {}) })) as unknown as MessageRecord
    await ctx.db.collection('channels').update(c.id, { lastMessageAt: echo.createdAt })
    await markRead(ctx, c.id, echo.id, echo.createdAt)
  } else if (!parent) {
    await ctx.db.collection('channels').update(c.id, { lastMessageAt: now })
    await markRead(ctx, c.id, m.id, now)
  }
  return { id: m.id, channel: c.id, parent: parent?.id ?? null }
}

const post = defineAction(
  app,
  {
    description: 'Sends a message to a channel or direct message, or as a reply in the thread of a message, with mentions and files',
    effect: 'write',
    input: {
      channel: f.string({ required: true, maxLength: 64 }),
      text: f.string({ maxLength: MAX_TEXT }),
      parent: f.string({ maxLength: 64 }),
      files: f.json({ description: 'Uploads into attachments.file, e.g. [{ "id": "…", "name": "plan.pdf", "size": 1200, "contentType": "application/pdf" }]' }),
      key: f.string({ maxLength: 80 }),
      alsoInChannel: f.boolean({ description: 'With parent: the reply is also shown in the conversation' }),
    },
  },
  postAsPerson,
)

const setDraftFiles = defineAction(
  app,
  {
    description: 'Keeps the files of the person’s draft for a conversation or thread, with its text, until the message is sent; without files or text the draft goes',
    effect: 'write',
    input: {
      channel: f.string({ required: true, maxLength: 64 }),
      key: f.string({ required: true, maxLength: 80, description: 'The draft key: the channel id, or thread:<id of the thread’s message>' }),
      value: f.string({ maxLength: MAX_TEXT }),
      files: f.json({ description: 'Uploads into attachments.file, as for post' }),
    },
  },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.channel)
    const thread = input.key.startsWith('thread:') ? input.key.slice(7) : null
    if (thread ? (await messageOf(ctx, thread)).channel !== c.id : input.key !== c.id) throw new OpenBaseError(400, 'invalid', 'The draft key names another conversation')
    const files = fileList(input.files)
    const col = ctx.db.collection('drafts')
    let draft = await draftOf(ctx, input.key)
    const rows = await draftRows(ctx, draft)
    const value = input.value ?? draft?.value ?? ''
    const wanted = new Set(files.map((x) => x.id))
    for (const r of rows) if (!r.file || !wanted.has(r.file.id)) await ctx.db.collection('attachments').delete(r.id)
    if (!files.length && !value.trim()) {
      if (draft) await col.delete(draft.id)
      return { draft: null, files: [] }
    }
    if (!draft) {
      draft = (await col.insert({ person: ctx.user.id, key: input.key, value }).catch(async (err: unknown) => {
        if (err instanceof OpenBaseError && err.code === 'conflict') return draftOf(ctx, input.key)
        throw err
      })) as unknown as Draft | null
      if (!draft) throw new OpenBaseError(409, 'conflict', 'The draft changed at the same time; try again')
    }
    if (input.value != null && input.value !== (draft.value ?? '')) await col.update(draft.id, { value: input.value })
    const held = new Set(rows.map((r) => r.file?.id))
    for (const file of files) if (!held.has(file.id)) await ctx.db.collection('attachments').insert({ draft: draft.id, channel: c.id, file })
    return { draft: draft.id, files }
  },
)

/** The top-level copy that shows a thread reply in the conversation. */
async function echoOf(ctx: Ctx, reply: string): Promise<MessageRecord | null> {
  return ((await ctx.db.collection('messages').list({ where: { echo: reply }, limit: 1 }))[0] as unknown as MessageRecord | undefined) ?? null
}

async function editAsPerson(input: { id: string; text: string }, ctx: Ctx): Promise<{ id: string }> {
  const shown = await messageOf(ctx, input.id)
  const m = shown.echo ? await messageOf(ctx, shown.echo) : shown
  if (m.author !== ctx.user.id || m.kind !== 'message' || m.bot || m.from) throw new OpenBaseError(403, 'forbidden', 'Only the author changes a message')
  const c = await channelOf(ctx, m.channel)
  writable(c)
  const body = emojify(text(input.text, MAX_TEXT, 'text'))
  if (!body && !m.hasFiles) throw new OpenBaseError(400, 'invalid', 'A message needs text or a file; delete it instead')
  const { people, ...reach } = mentionsIn(body)
  const hasLink = urlsIn(body).length > 0
  const addressed = reachFields(reach, c.kind === 'channel')
  await ctx.db.collection('messages').update(m.id, { text: body, edited: true, mentions: people, everyone: Boolean(addressed.everyone), here: Boolean(addressed.here), hasLink })
  const echo = m.alsoInChannel ? await echoOf(ctx, m.id) : null
  if (echo) await ctx.db.collection('messages').update(echo.id, { text: body, edited: true, hasLink })
  return { id: shown.id }
}

const editMessage = defineAction(
  app,
  { description: 'Changes the text of one of the person’s own messages', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }), text: f.string({ required: true, maxLength: MAX_TEXT }) } },
  editAsPerson,
)

async function deleteAsPerson(input: { id: string }, ctx: Ctx): Promise<{ id: string; deleted: true }> {
  const m = await messageOf(ctx, input.id)
  const c = await channelOf(ctx, m.channel)
  if (m.bot || m.author !== ctx.user.id) await requireAdmin(ctx, c)
  if (m.echo) {
    await ctx.db.collection('messages').delete(m.id)
    const reply = (await ctx.db.collection('messages').get(m.echo).catch(() => null)) as unknown as MessageRecord | null
    if (reply?.alsoInChannel) await ctx.db.collection('messages').update(reply.id, { alsoInChannel: false })
    return { id: m.id, deleted: true }
  }
  const echo = m.alsoInChannel ? await echoOf(ctx, m.id) : null
  if (echo) await ctx.db.collection('messages').delete(echo.id)
  const files = await ctx.db.collection('attachments').list({ where: { message: m.id }, limit: MAX_FILES * 2 })
  for (const a of files) await ctx.db.collection('attachments').delete(a.id)
  if (!m.parent && (await ctx.db.collection('messages').count({ parent: m.id })) > 0) {
    await ctx.db.collection('messages').update(m.id, { deleted: true, text: '', hasFiles: false, reactions: {}, mentions: [], pinned: false, meeting: '', meetingUrl: '' })
  } else {
    await ctx.db.collection('messages').delete(m.id)
  }
  return { id: m.id, deleted: true }
}

const deleteMessage = defineAction(
  app,
  { description: 'Deletes a message: the author their own, channel admins any; a message with replies leaves a note so the thread stays', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  deleteAsPerson,
)

const react = defineAction(
  app,
  { description: 'Adds the person’s reaction to a message, one emoji or a few words, or takes it back when it is there', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }), emoji: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const emoji = reactionOf(input.emoji)
    if (!emoji) throw new OpenBaseError(400, 'invalid', 'A reaction is one emoji, e.g. 👍, or up to 24 characters on one line')
    const m = await messageOf(ctx, input.id)
    if (m.kind === 'system') throw new OpenBaseError(400, 'invalid', 'Lines about the channel take no reactions')
    const c = await channelOf(ctx, m.channel)
    writable(c)
    await ensureMember(ctx, c)
    const me = ctx.user.id
    let on = false
    await bumpMessage(ctx, m.id, (cur) => {
      const all = { ...(cur.reactions ?? {}) }
      const people = all[emoji] ?? []
      on = !people.includes(me)
      if (on) {
        if (Object.keys(all).length >= 50 && !all[emoji]) throw new OpenBaseError(409, 'conflict', 'A message takes at most 50 different reactions')
        all[emoji] = [me, ...people]
      } else {
        const rest = people.filter((p) => p !== me)
        if (rest.length) all[emoji] = rest
        else delete all[emoji]
      }
      return { reactions: all }
    })
    await reactionEvent(ctx, m, emoji, { person: me }, on)
    return { id: m.id, emoji, on }
  },
)

const pinMessage = defineAction(
  app,
  { description: 'Pins a message to its channel for everyone, or unpins it', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }), pinned: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const m = await messageOf(ctx, input.id)
    const c = await channelOf(ctx, m.channel)
    writable(c)
    if (!(await membershipOf(ctx, c.id, ctx.user.id))) throw new OpenBaseError(403, 'forbidden', 'Only members pin messages')
    if (Boolean(m.pinned) !== input.pinned) {
      await ctx.db.collection('messages').update(m.id, { pinned: input.pinned })
      if (input.pinned) await systemLine(ctx, c, { kind: 'pinned', who: await who(ctx, ctx.user.id) })
    }
    return { id: m.id, pinned: input.pinned }
  },
)

const saveMessage = defineAction(
  app,
  { description: 'Saves a message for later in the person’s own list, or takes it off', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }), saved: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const m = await messageOf(ctx, input.id)
    const me = ctx.user.id
    const found = (await ctx.db.collection('saved').list({ where: { person: me, message: m.id }, limit: 1 }))[0]
    if (input.saved && !found) await ctx.db.collection('saved').insert({ person: me, message: m.id, channel: m.channel })
    if (!input.saved && found) await ctx.db.collection('saved').delete(found.id)
    return { id: m.id, saved: input.saved }
  },
)

/* ---------- Reporting and blocking ---------- */

type Block = { id: string; person: string; blocked: string }

async function blockedBy(ctx: Ctx, person: string): Promise<string[]> {
  return ((await ctx.db.collection('blocks').list({ where: { person }, limit: LIMIT })) as unknown as Block[]).map((b) => b.blocked)
}

const REPORTED: Record<Language, { title: string; direct: string }> = {
  en: { title: 'Message reported', direct: 'a direct message' },
  de: { title: 'Nachricht gemeldet', direct: 'einer Direktnachricht' },
  pl: { title: 'Zgłoszono wiadomość', direct: 'wiadomości bezpośredniej' },
  nb: { title: 'Melding rapportert', direct: 'en direktemelding' },
}

const report = defineAction(
  app,
  {
    description: 'Reports someone else’s message to the workspace admins as abusive or unwanted, with an optional reason; each person reports a message once',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }), reason: f.text({ maxLength: 500 }) },
  },
  async (input, ctx) => {
    const m = await messageOf(ctx, input.id)
    const me = ctx.user.id
    const author = m.author
    if (m.kind !== 'message' || m.bot || !author || author === me) throw new OpenBaseError(400, 'invalid', 'Only messages of others can be reported')
    const c = await channelOf(ctx, m.channel)
    if ((await ctx.db.collection('reports').list({ where: { reporter: me, message: m.id }, limit: 1 })).length) return { id: m.id, reported: true }
    const reason = typeof input.reason === 'string' ? clip(input.reason.trim(), 500) : ''
    const r = await ctx.db.collection('reports').insert({ reporter: me, author, message: m.id, channel: c.id, reason: reason || null })
    const admins = (await ctx.people.list({ limit: 500 })).filter((p) => p.role === 'admin' && p.id !== author).map((p) => p.id)
    if (admins.length) {
      const byId = await names(ctx, [me, author])
      const text = (language: Language) => {
        const x = REPORTED[language]
        const where = c.kind === 'direct' ? x.direct : `#${c.name ?? ''}`
        const lines = [`${byId.get(me) ?? NOTICE[language].someone} → ${byId.get(author) ?? NOTICE[language].someone}, ${where}`, plainText(m.text ?? ''), reason]
        return { title: x.title, body: clip(lines.filter(Boolean).join('\n'), 4000) }
      }
      await ctx.notify({ to: admins, record: { collection: 'reports', id: r.id }, ...text('en'), translations: { de: text('de'), pl: text('pl'), nb: text('nb') }, path: m.parent ? `/t/${m.parent}/m/${m.id}` : `/c/${c.id}/m/${m.id}`, key: `report:${r.id}` })
    }
    return { id: m.id, reported: true }
  },
)

const block = defineAction(
  app,
  { description: 'Blocks a person for the one who asks, or unblocks them: their messages are hidden and they no longer notify', effect: 'write', input: { person: f.person({ required: true }), blocked: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const me = ctx.user.id
    if (input.person === me) throw new OpenBaseError(400, 'invalid', 'You cannot block yourself')
    const found = (await ctx.db.collection('blocks').list({ where: { person: me, blocked: input.person }, limit: 1 }))[0]
    if (input.blocked && !found) {
      await ctx.db.collection('blocks').insert({ person: me, blocked: input.person })
      await readHidden(ctx, input.person)
    }
    if (!input.blocked && found) await ctx.db.collection('blocks').delete(found.id)
    return { person: input.person, blocked: input.blocked }
  },
)

/* ---------- Read state and settings ---------- */

async function markRead(ctx: Ctx, channel: string, message: string, at: string): Promise<void> {
  const me = ctx.user.id
  await onNewest(async (last) => {
    const s = await ensureState(ctx, channel, me)
    if (s.lastReadAt && s.lastReadAt > at) return
    const patch = readPatch(s, (await countsOf(ctx, { person: me, channel })).get(channel), message, at)
    // Someone sending many messages at once is never refused for it: the last try writes over the others.
    if (patch) await ctx.db.collection('states').update(s.id, patch, last ? undefined : { expectedVersion: s.version })
  })
}

const read = defineAction(
  app,
  { description: 'Remembers the newest message the person has seen in a conversation, so it no longer counts as unread', effect: 'write', input: { channel: f.string({ required: true, maxLength: 64 }), message: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.channel)
    if (!(await membershipOf(ctx, c.id, ctx.user.id))) return { channel: c.id }
    const m = (await ctx.db.collection('messages').get(input.message).catch(() => null)) as unknown as MessageRecord | null
    if (!m || m.channel !== c.id) throw new OpenBaseError(404, 'not_found', 'No such message in this conversation')
    await markRead(ctx, c.id, m.id, m.createdAt)
    return { channel: c.id }
  },
)

const settings = defineAction(
  app,
  {
    description: 'The person’s own settings for a conversation: starred, muted, and whether to be notified about every message, mentions only or nothing',
    effect: 'write',
    input: { channel: f.string({ required: true, maxLength: 64 }), starred: f.boolean(), muted: f.boolean(), notify: f.enum(['all', 'mentions', 'nothing'] as const) },
  },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.channel)
    if (!(await membershipOf(ctx, c.id, ctx.user.id))) throw new OpenBaseError(403, 'forbidden', 'Join the channel first')
    const s = await ensureState(ctx, c.id, ctx.user.id)
    const patch: Record<string, unknown> = {}
    if (input.starred != null) patch.starred = input.starred
    if (input.muted != null) patch.muted = input.muted
    if (input.notify != null) patch.notify = input.notify
    if (Object.keys(patch).length) await ctx.db.collection('states').update(s.id, patch)
    return { channel: c.id }
  },
)

/* ---------- Meetings ---------- */

const startMeeting = defineAction(
  app,
  {
    description: 'Starts a video meeting for a conversation, now or at a planned time, through the workspace’s meeting app, and posts it there so everyone can join',
    effect: 'write',
    input: { channel: f.string({ required: true, maxLength: 64 }), title: f.string({ maxLength: 200 }), start: f.datetime(), end: f.datetime(), parent: f.string({ maxLength: 64 }) },
  },
  async (input, ctx): Promise<Meeting> => {
    const c = await channelOf(ctx, input.channel)
    writable(c)
    await ensureMember(ctx, c)
    if (input.start && input.end && input.end < input.start) throw new OpenBaseError(400, 'invalid', 'The meeting must not end before it starts')
    const title =
      text(input.title, 200, 'title') ||
      (c.kind === 'channel' ? `#${c.name ?? ''}` : NOTICE[(await ctx.people.get(ctx.user.id).catch(() => null))?.locale ?? 'en'].meeting)
    const made = await ctx.formats.call('meeting@1', 'schedule', { title, ...(input.start ? { start: input.start } : {}), ...(input.end ? { end: input.end } : {}) })
    if (made.status === 'none') throw new OpenBaseError(409, 'conflict', 'No meeting app is installed in this workspace; ask an admin to install Meet')
    const parent = input.parent ? await messageOf(ctx, input.parent) : null
    if (parent && parent.channel !== c.id) throw new OpenBaseError(400, 'invalid', 'The thread belongs to another channel')
    const m = (await ctx.db.collection('messages').insert({
      channel: c.id,
      author: ctx.user.id,
      kind: 'meeting',
      text: title,
      meeting: made.result.id,
      meetingUrl: made.result.joinUrl,
      ...(input.start ? { meetingStart: input.start } : {}),
      ...(parent ? { parent: parent.id } : {}),
    })) as unknown as MessageRecord
    if (parent) {
      await replied(ctx, parent.id, m, ctx.user.id)
    } else {
      await ctx.db.collection('channels').update(c.id, { lastMessageAt: m.createdAt })
    }
    return { message: m.id, meeting: made.result.id, joinUrl: made.result.joinUrl, guestUrl: made.result.guestUrl ?? null }
  },
)

/* ---------- Huddles ---------- */

/**
 * The huddle of a conversation is the meeting room of its record: whoever may read the conversation
 * joins it. While it goes on, `huddleThread` names its line, whose thread is the huddle's chat, as
 * in Slack: what was written there stays in the conversation once the call ended.
 */
async function keepHuddle(e: TriggerEvent, ctx: Ctx): Promise<void> {
  if (e.kind !== 'meeting') return
  const status = e.event === 'ended' ? null : await ctx.meetings.status({ collection: 'channels', record: e.recordId }).catch(() => null)
  if (e.event !== 'ended' && !status) return
  const inside = [...new Set((status?.participants ?? []).filter((p) => p.kind === 'member' && p.id).map((p) => p.id as string))]
  const c = (await ctx.db.collection('channels').get(e.recordId).catch(() => null)) as unknown as Channel | null
  if (!c) return
  const before = c.huddle ?? []
  const line = e.event !== 'left' ? await huddleLine(e, ctx, c, inside) : null
  const thread = e.event === 'ended' ? null : (line ?? c.huddleThread ?? null)
  const patch: Record<string, unknown> = {}
  if (before.length !== inside.length || !before.every((p) => inside.includes(p))) patch.huddle = inside
  if ((c.huddleThread ?? null) !== thread) patch.huddleThread = thread
  const starting = e.event !== 'ended' && Boolean(e.session) && inside.length > 0 && c.huddleSession !== e.session
  if (e.event === 'ended' && c.huddleSession) Object.assign(patch, { huddleSession: null, huddleBy: null, huddleAt: null })
  if (starting) Object.assign(patch, { huddleSession: e.session, huddleBy: inside[0], huddleAt: e.at })
  if (Object.keys(patch).length) await ctx.db.collection('channels').update(c.id, patch)
  if (starting) await ringPush(ctx, c, inside[0]!, inside, e.session!)
  else if (c.huddleSession && c.huddleBy) {
    const callee = calleeOf(c, peopleOf(c), c.huddleBy)
    if (callee && (e.event === 'ended' || inside.includes(callee))) await ctx.notifications.withdraw({ key: `huddle:${c.huddleSession}` })
  }
}

/**
 * A huddle started in a direct message between two also reaches the other person's devices
 * while the app is closed, as Slack rings: a call, so the iPhone program rings with the system's
 * call screen until they join, say Not now or the huddle ends. An open app rings from the
 * conversation's `ring`. Their status (busy, quiet time) keeps it silent, as for every notification.
 */
async function ringPush(ctx: Ctx, c: Channel, caller: string, inside: string[], session: string): Promise<void> {
  const callee = calleeOf(c, peopleOf(c), caller)
  if (!callee || inside.includes(callee)) return
  const s = ((await ctx.db.collection('states').list({ where: { channel: c.id, person: callee }, limit: 1 }))[0] as unknown as State | undefined) ?? null
  if (!ringable(s)) return
  const name = (await names(ctx, [caller])).get(caller)
  const text = (language: Language) => ({ title: clip(name || NOTICE[language].someone, 200), body: NOTICE[language].huddle })
  await ctx.notify({ to: [callee], record: { collection: 'channels', id: c.id }, ...text('en'), translations: { de: text('de'), pl: text('pl'), nb: text('nb') }, path: `/c/${c.id}`, key: `huddle:${session}`, group: noticeGroup(c.id), call: true })
}

const dismissHuddle = defineAction(
  app,
  {
    description: 'Not now, as in Slack: stops the huddle ringing for the person on all their devices without telling anyone; it stays to join from the conversation',
    effect: 'write',
    input: { channel: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => {
    const me = ctx.user.id
    const c = await channelOf(ctx, input.channel)
    if (!(await membershipOf(ctx, c.id, me))) throw new OpenBaseError(403, 'forbidden', 'Join the channel first')
    const session = c.huddleSession
    if (!session) return { channel: c.id, session: null }
    const s = await ensureState(ctx, c.id, me)
    if (s.huddleDismissed !== session) await ctx.db.collection('states').update(s.id, { huddleDismissed: session })
    await ctx.notifications.withdraw({ key: `huddle:${session}`, to: [me] })
    return { channel: c.id, session }
  },
)

/**
 * The conversation's line about a huddle: who started it, and once it ended who was in it and
 * how long it lasted, from the room's attendance. One line per meeting of the room (`huddle`,
 * unique), written by whichever of the start and the first joins comes when someone is in it:
 * the room usually starts before anyone's join is kept. Changed in place when it ends, so its
 * thread stays where it was; written then if its start was missed. Returns its id; null while
 * nobody of the workspace was in it.
 */
async function huddleLine(e: Extract<TriggerEvent, { kind: 'meeting' }>, ctx: Ctx, c: Channel, inside: string[]): Promise<string | null> {
  const session = e.session
  if (!session) return null
  const col = ctx.db.collection('messages')
  const line = ((await col.list({ where: { channel: c.id, huddle: session }, limit: 1 }))[0] as unknown as MessageRecord | undefined) ?? null
  if (e.event !== 'ended' && line) return line.id
  const attended = (await ctx.meetings.attendance({ collection: 'channels', record: c.id, session }).catch(() => []))
    .filter((a) => a.kind === 'member' && a.personId)
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
  const people = [...new Set([...attended.map((a) => a.personId as string), ...inside])]
  const first = people[0]
  if (!first) return line?.id ?? null
  // Another trigger of the same huddle wrote it first: that one is the line, changed as this one would.
  const write = async (event: SystemEvent): Promise<string | null> => {
    const made = await col.insert({ channel: c.id, author: first, kind: 'system', huddle: session, event, text: systemText(event, 'en') }).catch((err: unknown) => {
      if (err instanceof OpenBaseError && err.code === 'conflict') return null
      throw err
    })
    return made ? made.id : huddleLine(e, ctx, c, inside)
  }
  if (e.event !== 'ended') return write({ kind: 'huddleStarted', who: await who(ctx, first), session })
  const from = Date.parse(attended[0]?.joinedAt ?? line?.createdAt ?? e.at)
  const to = Math.max(Date.parse(e.at), ...attended.map((a) => Date.parse(a.leftAt ?? e.at)))
  const event: SystemEvent = { kind: 'huddleEnded', people: await mentionsOf(ctx, people.slice(0, 20)), minutes: Math.max(1, Math.round((to - from) / 60_000)), session }
  if (!line) return write(event)
  await col.update(line.id, { event, text: systemText(event, 'en') })
  return line.id
}

const huddle = (event: 'started' | 'joined' | 'left' | 'ended') =>
  defineTrigger(app, { on: { meeting: { collection: 'channels', event } }, as: 'app', description: 'Keeps who is in a conversation’s huddle, for the header and the sidebar, and its line in the conversation, whose thread is its chat' }, keepHuddle)

/* ---------- Unread and notifications ---------- */

async function names(ctx: Ctx, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) return new Map()
  const people = await ctx.people.list({ ids: unique, limit: unique.length }).catch(() => [])
  return new Map(people.map((p) => [p.id, p.name]))
}

/**
 * Who of `people` is online now (a window or the phone app open and in use; not away or busy),
 * for `@here`. Null when that cannot be read, so `@here` reaches every member rather than nobody.
 */
async function onlineOf(ctx: Ctx, people: string[]): Promise<Set<string> | null> {
  try {
    const online = new Set<string>()
    for (let i = 0; i < people.length; i += PEOPLE_AT_ONCE) {
      const ids = people.slice(i, i + PEOPLE_AT_ONCE)
      for (const p of await ctx.people.list({ ids, limit: ids.length })) if (p.availability === 'online') online.add(p.id)
    }
    return online
  } catch {
    return null
  }
}

function wantsNotice(s: State | null, direct: boolean, mentioned: boolean): boolean {
  if (s?.muted) return mentioned && direct
  const notify = s?.notify ?? defaultNotify(direct ? 'direct' : 'channel')
  if (notify === 'nothing') return false
  return direct || mentioned || notify === 'all'
}

const delivered = defineTrigger(
  app,
  { on: { collection: 'messages', event: 'created' }, as: 'app', description: 'Counts a new message as unread for the other members and notifies those who want to hear about it' },
  async (e, ctx) => {
    if (e.kind !== 'record') return
    const m = (await ctx.db.collection('messages').get(e.recordId)) as unknown as MessageRecord | null
    if (!m || m.kind === 'system' || m.deleted) return
    const c = (await ctx.db.collection('channels').get(m.channel)) as unknown as Channel | null
    if (!c) return
    const direct = c.kind === 'direct'
    const members = await membersOf(ctx, c.id)
    const states = new Map(((await ctx.db.collection('states').list({ where: { channel: c.id }, limit: LIMIT })) as unknown as State[]).map((s) => [s.person, s]))
    const mentioned = new Set(m.mentions ?? [])
    const online = m.everyone && m.here ? await onlineOf(ctx, members.map((x) => x.person)) : null
    const root = m.parent ? ((await ctx.db.collection('messages').get(m.parent)) as unknown as MessageRecord | null) : null
    const followers = root ? followersOf(root) : new Set<string>()
    // An app's messages reach everyone; a person's skip those who blocked them, and so does the count in a thread that person started.
    const authors = [...new Set([m, ...(root ? [root] : [])].flatMap(authorIds))]
    const blocks = authors.length ? ((await ctx.db.collection('blocks').list({ where: { blocked: { in: authors } }, limit: LIMIT })) as unknown as Block[]) : []
    const blocking = new Set(m.bot ? [] : blocks.filter((b) => b.blocked === m.author).map((b) => b.person))
    const hiding = new Set(!root || root.bot ? [] : blocks.filter((b) => b.blocked === root.author).map((b) => b.person))
    const to: string[] = []
    const entries: UnreadEntry[] = []
    for (const member of members) {
      const p = member.person
      if ((p === m.author && !m.bot) || blocking.has(p)) continue
      const named = mentioned.has(p) || (Boolean(m.everyone) && (!online || online.has(p)))
      const s = states.get(p) ?? null
      if (!root) {
        if (s?.lastReadAt && s.lastReadAt >= m.createdAt) continue
        entries.push({ person: p, channel: c.id, count: 1, mentions: (named || direct) && !m.echo ? 1 : 0 })
        if (!m.echo && wantsNotice(s, direct, named)) to.push(p)
      } else if (followers.has(p) || named) {
        // @channel and @here notify, but only who follows the thread finds it under Threads.
        if ((followers.has(p) || mentioned.has(p)) && !hiding.has(p)) entries.push({ person: p, channel: c.id, count: 0, mentions: 0, thread: root.id, replies: 1 })
        if (!s?.muted && s?.notify !== 'nothing') to.push(p)
      }
    }
    await countUnread(ctx, entries)
    if (c.public && !m.echo) for (const p of mentioned) if ((m.bot || p !== m.author) && !blocking.has(p) && !members.some((x) => x.person === p)) to.push(p)
    if (!to.length) return
    const author = m.bot || m.from || (m.author && (await names(ctx, [m.author])).get(m.author))
    const text = (language: Language) => {
      const x = NOTICE[language]
      const who = author || x.someone
      const where = direct ? who : `${who} ${x.in} #${c.name ?? ''}`
      return { title: clip(root ? `${where} (${x.thread})` : where, 200), body: clip(m.kind === 'meeting' ? `${x.meeting}: ${m.text ?? ''}` : plainText(m.text ?? '') || (m.hasFiles ? x.file : ''), 4000) }
    }
    const path = root ? `/t/${root.id}/m/${m.id}` : `/c/${c.id}/m/${m.id}`
    await ctx.notify({ to: [...new Set(to)].slice(0, 500), record: { collection: 'messages', id: m.id }, ...text('en'), translations: { de: text('de'), pl: text('pl'), nb: text('nb') }, path, key: `message:${m.id}`, group: noticeGroup(c.id) })
  },
)

/* ---------- Link previews ---------- */

function description(markdown: string): string | undefined {
  for (const block of markdown.split(/\n\s*\n/)) {
    const line = block.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#>*_`|-]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (line.length >= 40) return line.length > 200 ? `${line.slice(0, 199).trimEnd()}…` : line
  }
  return undefined
}

async function previewOf(ctx: Ctx, url: string): Promise<LinkPreview | null> {
  try {
    const page = await ctx.web.read({ url })
    const site = new URL(page.finalUrl || url).hostname.replace(/^www\./, '')
    const title = (page.title ?? '').trim().slice(0, 200) || site
    const about = description(page.markdown ?? '')
    return { url, title, ...(about ? { description: about } : {}), site }
  } catch {
    return null
  }
}

const PREVIEWS = 'Reads the web addresses of a message once and keeps a title and a short description beside it'

const previewed = defineTrigger(app, { on: { collection: 'messages', event: 'created' }, as: 'app', description: PREVIEWS }, (e, ctx) => preview(e, ctx))
const repreviewed = defineTrigger(app, { on: { collection: 'messages', event: 'updated' }, as: 'app', description: PREVIEWS }, (e, ctx) => preview(e, ctx))

async function preview(e: TriggerEvent, ctx: Ctx): Promise<void> {
  if (e.kind !== 'record') return
  const m = (await ctx.db.collection('messages').get(e.recordId)) as unknown as MessageRecord | null
  if (!m || m.kind !== 'message' || m.deleted || m.echo) return
  const urls = urlsIn(m.text ?? '', MAX_LINKS)
  const before = m.linkUrls ?? []
  if (urls.length === before.length && urls.every((u, i) => u === before[i])) return
  const known = m.links ?? {}
  const links: LinkCards = {}
  for (const url of urls) {
    const found = known[url] ?? (await previewOf(ctx, url))
    if (!found) continue
    const { title, description, site } = found
    links[url] = { title, ...(description ? { description } : {}), ...(site ? { site } : {}) }
  }
  await ctx.db.collection('messages').update(m.id, { links, linkUrls: urls })
  const echo = m.alsoInChannel ? await echoOf(ctx, m.id) : null
  if (echo) await ctx.db.collection('messages').update(echo.id, { links })
}

/* ---------- Integrations ---------- */

// A former member can still read a private channel as its owner. Only public channels allow self-joining.
function canConnectHook(c: Channel, member: boolean, admin: boolean): boolean {
  return c.kind === 'channel' && !c.archived && admin && (member || Boolean(c.public))
}

// Keep the existing target format so deployed hooks work across upgrades and rollbacks.
const hookTarget = (channel: string, person: string) => `${channel}:${person}`

function parseTarget(target: string): { channel: string; person: string } | null {
  const [channel, person, ...rest] = target.split(':')
  return channel && person && !rest.length ? { channel, person } : null
}

async function hookRows(ctx: Ctx, channel: string): Promise<HookRow[]> {
  const hooks = await ctx.hooks.list()
  return hooks
    .filter((h) => h.action === 'incoming' && parseTarget(h.target)?.channel === channel)
    .map((h) => ({ id: h.id, name: h.name, createdBy: h.createdBy, createdAt: h.createdAt, lastUsedAt: h.lastUsedAt ?? null }))
}

const hooks = defineAction(
  app,
  { description: 'Lists integrations for channel members and for workspace admins viewing public channels', effect: 'read', input: { channel: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx): Promise<HookRow[]> => {
    const c = await channelOf(ctx, input.channel)
    const member = await membershipOf(ctx, c.id, ctx.user.id)
    if (!member && !(c.kind === 'channel' && c.public && (await workspaceAdmin(ctx)))) return []
    return hookRows(ctx, c.id)
  },
)

const createHook = defineAction(
  app,
  {
    description: 'Connects an integration and returns its posting address once. Channel admins can connect it to their channel. Workspace admins can connect it to public channels without joining and to private channels they belong to.',
    effect: 'write',
    input: { channel: f.string({ required: true, maxLength: 64 }), name: f.string({ required: true, maxLength: 80 }) },
  },
  async (input, ctx) => {
    const c = await channelOf(ctx, input.channel)
    writable(c)
    if (c.kind !== 'channel') throw new OpenBaseError(400, 'invalid', 'Integrations post into channels')
    const m = await membershipOf(ctx, c.id, ctx.user.id)
    const admin = manages(c, m, ctx.user.id) || (await workspaceAdmin(ctx))
    if (!canConnectHook(c, Boolean(m), admin)) throw new OpenBaseError(403, 'forbidden', 'Only the admins of the channel or the workspace may do this')
    const name = text(input.name, 80, 'name')
    if (!name) throw new OpenBaseError(400, 'invalid', 'An integration needs a name')
    const made = await ctx.hooks.create({ action: 'incoming', target: hookTarget(c.id, ctx.user.id), name })
    // Only members can write a system line. The Webhooks page always records the installer.
    if (m) {
      try {
        await systemLine(ctx, c, { kind: 'hookConnected', who: await who(ctx, ctx.user.id), name })
      } catch (err) {
        // The secret cannot be recovered if this action fails before returning it.
        await ctx.hooks.revoke(made.hook.id)
        throw err
      }
    }
    return { url: made.url, hook: { id: made.hook.id, name: made.hook.name, createdBy: made.hook.createdBy, createdAt: made.hook.createdAt, lastUsedAt: null } satisfies HookRow }
  },
)

const webhooks = defineAction(
  app,
  { description: 'Lists the integrations of all channels the person is in, and for workspace admins those of every channel, with the channels the person may connect one to', effect: 'read', input: {} },
  async (_input, ctx): Promise<Webhooks> => {
    const me = ctx.user.id
    const [all, own, admin, shared] = await Promise.all([
      ctx.hooks.list(),
      ctx.db.collection('memberships').list({ where: { person: me }, limit: LIMIT }) as unknown as Promise<Membership[]>,
      workspaceAdmin(ctx),
      ctx.db.collection('channels').list({ where: { kind: 'channel' }, limit: LIMIT }) as unknown as Promise<Channel[]>,
    ])
    const memberships = new Map(own.map((m) => [m.channel, m]))
    const byId = new Map(shared.filter((c) => c.public || memberships.has(c.id)).map((c) => [c.id, c]))
    const allowed = (c: Channel | undefined) => admin || Boolean(c && manages(c, memberships.get(c.id), me))
    const items = all.flatMap((h): WebhookRow[] => {
      const channel = h.action === 'incoming' ? parseTarget(h.target)?.channel : undefined
      if (!channel || (!admin && !memberships.has(channel))) return []
      const c = byId.get(channel)
      return [{ id: h.id, name: h.name, createdBy: h.createdBy, createdAt: h.createdAt, lastUsedAt: h.lastUsedAt ?? null, channel, channelName: c?.name ?? null, removable: allowed(c) }]
    })
    const channels = shared.filter((c) => canConnectHook(c, memberships.has(c.id), allowed(c))).map((c) => ({ id: c.id, name: c.name ?? '' }))
    return { items, channels: channels.sort((a, b) => a.name.localeCompare(b.name)) }
  },
)

const revokeHook = defineAction(
  app,
  { description: 'Disconnects an integration; its address stops working at once. For admins of the channel and of the workspace', effect: 'write', input: { channel: f.string({ required: true, maxLength: 64 }), id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const [c, m, admin] = await Promise.all([
      ctx.db.collection('channels').get(input.channel).catch(() => null) as unknown as Promise<Channel | null>,
      membershipOf(ctx, input.channel, ctx.user.id),
      workspaceAdmin(ctx),
    ])
    if (!admin) {
      if (!c) throw new OpenBaseError(404, 'not_found', 'No such channel, or it is not shared with you')
      if (!manages(c, m, ctx.user.id)) throw new OpenBaseError(403, 'forbidden', 'Only the admins of the channel or the workspace may do this')
    }
    const hook = (await hookRows(ctx, input.channel)).find((h) => h.id === input.id)
    if (!hook) throw new OpenBaseError(404, 'not_found', 'Integration not found')
    await ctx.hooks.revoke(hook.id)
    // Only members write into a channel, so a workspace admin from outside leaves no line there.
    if (c && m) await systemLine(ctx, c, { kind: 'hookRemoved', who: await who(ctx, ctx.user.id), name: hook.name })
    return { id: hook.id }
  },
)

const incoming = defineAction(
  app,
  {
    description: 'A message sent to an integration address: text, or Slack-style blocks and attachments',
    effect: 'write',
    hook: true,
    input: {
      target: f.string({ required: true, maxLength: 200 }),
      payload: f.json({
        description: 'What the sender posted to the hook, as chat webhooks send it: { text } in mrkdwn, optionally attachments [{ pretext, title, title_link, text, fields: [{ title, value }] }] and blocks [{ type: header | section | context | divider, text: { text } }], e.g. { "text": "Build *passed*" }',
      }),
    },
  },
  async (input, ctx) => {
    const target = parseTarget(input.target)
    const c = target ? ((await ctx.db.collection('channels').get(target.channel).catch(() => null)) as unknown as Channel | null) : null
    if (!target || !c) throw new OpenBaseError(404, 'not_found', 'Channel not found')
    if (c.archived) throw new OpenBaseError(409, 'archived', 'The channel is archived')
    const { text: body, ...reach } = webhookText(input.payload)
    const clipped = body.slice(0, MAX_TEXT).trim()
    if (!clipped) throw new OpenBaseError(400, 'invalid', 'The message has no text')
    const bot = (ctx.user.agent?.name ?? '').trim().slice(0, 80) || 'Integration'
    const { people } = mentionsIn(clipped)
    const m = (await ctx.db.collection('messages').insert({
      channel: c.id,
      kind: 'message',
      text: clipped,
      bot,
      ...(urlsIn(clipped).length ? { hasLink: true } : {}),
      ...(people.length ? { mentions: people } : {}),
      ...reachFields(reach, c.kind === 'channel'),
    })) as unknown as MessageRecord
    await ctx.db.collection('channels').update(c.id, { lastMessageAt: m.createdAt })
    return { id: m.id }
  },
)

export default createWorker(app, {
  actions: {
    sidebar,
    browse,
    channel,
    thread,
    extras,
    createChannel,
    openDirect,
    updateChannel,
    archiveChannel,
    setMandatory,
    joinMandatory,
    joinChannel,
    leaveChannel,
    addMembers,
    removeMember,
    post,
    setDraftFiles,
    editMessage,
    deleteMessage,
    react,
    pinMessage,
    saveMessage,
    report,
    block,
    read,
    settings,
    dismissHuddle,
    startMeeting,
    hooks,
    webhooks,
    createHook,
    revokeHook,
    incoming,
    ...threadActions,
    ...slackActions,
    ...slackAppActions,
    ...openbaseAppActions({ post: postAsPerson, edit: editAsPerson, remove: deleteAsPerson }),
    ...slackInteractiveActions,
    slackApi,
  },
  triggers: { delivered, previewed, repreviewed, huddleStarted: huddle('started'), huddleJoined: huddle('joined'), huddleLeft: huddle('left'), huddleEnded: huddle('ended'), ...slackTriggers, ...slackEventTriggers, ...slackInteractiveTriggers },
})
