import { defineAction, OpenBaseError, pageSize } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { type ConversationRef, type FileRef, type MessageRecord, peopleOf, type SavedMessages, type ThreadRow, type Threads } from '../shared/teams'
import type { Ctx } from './slack-ids'

/** How many threads or saved messages a list shows at first. */
const PAGE = 20
/** The most threads a list shows. */
const MOST = 100
/** The most saved messages a list shows, and the most records one read gives. */
const READ = 500
/** The most ids one condition takes. */
const IDS = 50
/** The most entries one post to a journal takes. */
const ENTRIES = 20
/** The most records one atomic write takes. */
const WRITES = 100
/** The replies read to find each thread's newest ones and how many it has. */
const REPLIES = 500
/** The newest replies a thread shows in the list. */
const LATEST = 2
/** People a thread keeps as its followers, as many as a people field holds. */
const FOLLOWERS = 200

const conflicts = (err: unknown) => err instanceof OpenBaseError && err.code === 'conflict'

/** Runs a change that expects a record's version, again from the start when the record changed meanwhile; `last` on the last try. */
export async function onNewest<T>(change: (last: boolean) => Promise<T>): Promise<T> {
  for (let left = 4; ; left--) {
    try {
      return await change(left === 0)
    } catch (err) {
      if (!conflicts(err) || left === 0) throw err
    }
  }
}

/** Changes a message several people change at the same time. */
export async function bumpMessage(ctx: Ctx, id: string, patch: (m: MessageRecord) => Record<string, unknown> | null): Promise<void> {
  const col = ctx.db.collection('messages')
  await onNewest(async () => {
    const m = (await col.get(id)) as unknown as MessageRecord | null
    const p = m && patch(m)
    if (p) await col.update(id, p, { expectedVersion: m.version })
  })
}

/**
 * Who follows a thread: whoever started it, was mentioned in it or replied. They hear about its
 * replies and find it under Threads. An integration's or an imported message carries a person as
 * its author who did not write it, so they do not follow it for that.
 */
export function followersOf(root: MessageRecord): Set<string> {
  return new Set([...(root.bot || root.from ? [] : [root.author]), ...(root.repliers ?? []), ...(root.mentions ?? []), ...(root.followers ?? [])])
}

/** Keeps a new reply on its thread: when it came, who replied (`by`, nobody for an app) and who follows the thread now. */
export async function replied(ctx: Ctx, thread: string, reply: MessageRecord, by: string | null): Promise<void> {
  await bumpMessage(ctx, thread, (root) => {
    const joining = [...(by ? [by] : []), ...(reply.mentions ?? [])]
    const followers = [...new Set([...joining, ...(root.followers ?? [])])].slice(0, FOLLOWERS)
    return {
      lastReplyAt: reply.createdAt,
      ...(by ? { repliers: [by, ...(root.repliers ?? []).filter((p) => p !== by)].slice(0, 10) } : {}),
      ...(joining.length ? { followers } : {}),
    }
  })
}

type ChannelLike = { id: string; kind: 'channel' | 'direct'; name?: string | null; public?: boolean | null; archived?: boolean | null; dmKey?: string | null }

/** Runs `call` for all items, as many at a time as one call takes. */
async function inParts<T, R>(all: T[], size: number, call: (part: T[]) => Promise<R>): Promise<R[]> {
  const parts: T[][] = []
  for (let i = 0; i < all.length; i += size) parts.push(all.slice(i, i + size))
  return Promise.all(parts.map(call))
}

/** Runs `read` for the ids, as many at a time as one condition takes. */
export async function byIds<T>(ids: Iterable<string>, read: (ids: string[]) => Promise<unknown[]>): Promise<T[]> {
  return (await inParts([...new Set(ids)], IDS, read)).flat() as T[]
}

export type UnreadEntry = { person: string; channel: string; count: number; mentions: number; thread?: string; replies?: number }

/** Counts a message as unread for each person, as many at a time as one post takes. */
export async function countUnread(ctx: Ctx, entries: UnreadEntry[]): Promise<void> {
  await inParts(entries, ENTRIES, (part) => ctx.db.collection('unread').post(part))
}

/** Whether a message is hidden from a person who blocked `blocked`; an app's messages never are. */
const hiddenBy = (blocked: Set<string>, m: Pick<MessageRecord, 'author' | 'bot'>) => !m.bot && blocked.has(m.author)

async function blockedBy(ctx: Ctx): Promise<Set<string>> {
  const rows = (await ctx.db.collection('blocks').list({ where: { person: ctx.user.id }, limit: READ })) as unknown as { blocked: string }[]
  return new Set(rows.map((b) => b.blocked))
}

const messagesOf = (ctx: Ctx, ids: Iterable<string>) => byIds<MessageRecord>(ids, (part) => ctx.db.collection('messages').list({ where: { id: { in: part } }, limit: IDS }))

/** The conversations of the messages, for their names beside them. */
async function conversationsOf(ctx: Ctx, messages: Pick<MessageRecord, 'channel'>[]): Promise<Map<string, ConversationRef>> {
  const rows = await byIds<ChannelLike>(messages.map((m) => m.channel), (part) => ctx.db.collection('channels').list({ where: { id: { in: part } }, limit: IDS }))
  const me = ctx.user.id
  return new Map(
    rows.map((c) => {
      const people = peopleOf(c)
      return [c.id, { id: c.id, kind: c.kind, name: c.name ?? '', public: Boolean(c.public), archived: Boolean(c.archived), people: people.length === 1 ? people : people.filter((p) => p !== me) }]
    }),
  )
}

async function filesOf(ctx: Ctx, messages: MessageRecord[]): Promise<Record<string, FileRef[]>> {
  const rows = await byIds<{ message: string; file?: FileRef | null }>(messages.filter((m) => m.hasFiles && !m.deleted).map((m) => m.id), (part) =>
    ctx.db.collection('attachments').list({ where: { message: { in: part } }, orderBy: { field: 'createdAt' }, limit: REPLIES }),
  )
  const out: Record<string, FileRef[]> = {}
  for (const r of rows) if (r.file) (out[r.message] ??= []).push(r.file)
  return out
}

/** How many replies each thread has and its newest ones, oldest first. */
async function repliesOf(ctx: Ctx, threads: string[], blocked: Set<string>): Promise<Map<string, { count: number; latest: string[] }>> {
  const most = pageSize(ctx, REPLIES)
  const messages = ctx.db.collection('messages')
  const listed = (parents: string[]) =>
    messages.select(['parent', 'author', 'bot']).list({ where: { parent: { in: parents } }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: most }) as unknown as Promise<Pick<MessageRecord, 'id' | 'parent' | 'author' | 'bot'>[]>
  const out = new Map(threads.map((id) => [id, { count: 0, latest: [] as string[] }]))
  const keep = (rows: Awaited<ReturnType<typeof listed>>) => {
    for (const r of rows) {
      const t = out.get(r.parent ?? '')
      if (!t || hiddenBy(blocked, r)) continue
      t.count++
      if (t.latest.length < LATEST) t.latest.unshift(r.id)
    }
  }
  // One read holds the replies of a page of threads; only when long threads fill it are its threads read in halves.
  const read = async (ids: string[]): Promise<void> => {
    if (!ids.length) return
    const rows = await listed(ids)
    if (rows.length < most) return keep(rows)
    if (ids.length === 1) {
      keep(rows)
      const t = out.get(ids[0]!)
      if (t) t.count = Math.max(t.count, await messages.count({ parent: ids[0]! }))
      return
    }
    const half = Math.ceil(ids.length / 2)
    await Promise.all([read(ids.slice(0, half)), read(ids.slice(half))])
  }
  for (let i = 0; i < threads.length; i += IDS) await read(threads.slice(i, i + IDS))
  return out
}

const limitOf = (ctx: Ctx, asked: number | null | undefined, most: number) => Math.min(most, Math.max(1, Math.floor(asked ?? pageSize(ctx, PAGE))))

type OpenThread = { thread: string; channel: string; counted: number; unread: number }

/**
 * The person's threads with replies they have not read: those counted for them, less those they
 * read. Reading keeps how many were counted instead of taking away what was open, so two devices
 * reading at once keep the same number and no later reply is lost.
 */
async function openThreads(ctx: Ctx, thread: string | { in: string[] } | { empty: false }): Promise<OpenThread[]> {
  const where = { person: ctx.user.id, thread }
  const [counted, read] = await Promise.all([
    ctx.db.collection('unread').balance({ sum: ['replies'], groupBy: ['channel', 'thread'], where }),
    ctx.db.collection('threadReads').balance({ sum: ['replies'], groupBy: ['thread'], where }),
  ])
  const seen = new Map(read.map((r) => [String(r.group.thread), r.sums.replies ?? 0]))
  return counted.flatMap((r) => {
    const id = String(r.group.thread)
    const all = r.sums.replies ?? 0
    const unread = all - (seen.get(id) ?? 0)
    return unread > 0 ? [{ thread: id, channel: String(r.group.channel), counted: all, unread }] : []
  })
}

/** The person's unread replies in one thread. */
export async function unreadIn(ctx: Ctx, thread: string): Promise<number> {
  return (await openThreads(ctx, thread))[0]?.unread ?? 0
}

/** How many replies the person has read, by conversation. */
export async function repliesRead(ctx: Ctx): Promise<Map<string, number>> {
  const rows = await ctx.db.collection('threadReads').balance({ sum: ['replies'], groupBy: ['channel'], where: { person: ctx.user.id } })
  return new Map(rows.map((r) => [String(r.group.channel), r.sums.replies ?? 0]))
}

async function keepRead(ctx: Ctx, open: OpenThread[]): Promise<void> {
  const person = ctx.user.id
  const kept = new Map((await byIds<{ id: string; version: number; thread: string }>(open.map((t) => t.thread), (part) => ctx.db.collection('threadReads').list({ where: { person, thread: { in: part } }, limit: IDS }))).map((r) => [r.thread, r]))
  const operations = open.map((t) => {
    const before = kept.get(t.thread)
    return before
      ? { op: 'update' as const, collection: 'threadReads' as const, id: before.id, patch: { replies: t.counted }, expectedVersion: before.version }
      : { op: 'insert' as const, collection: 'threadReads' as const, data: { person, channel: t.channel, thread: t.thread, replies: t.counted } }
  })
  await inParts(operations, WRITES, (part) => ctx.db.atomic({ operations: part }))
}

/** Marks threads as read, all of the person's open ones or those `only` picks, again when another device did so meanwhile. */
async function readOpen(ctx: Ctx, thread: string | null, only: (open: OpenThread[]) => Promise<OpenThread[]> = async (open) => open): Promise<number> {
  return onNewest(async () => {
    const open = await only(await openThreads(ctx, thread ?? { empty: false }))
    if (open.length) await keepRead(ctx, open)
    return open.length
  })
}

/** Marks the threads read that a block takes from the person's list: those `blocked` started or answered alone. */
export async function readHidden(ctx: Ctx, blocked: string): Promise<void> {
  await readOpen(ctx, null, async (open) => {
    const roots = await byIds<MessageRecord>(open.map((t) => t.thread), (part) => ctx.db.collection('messages').select(['author', 'bot', 'repliers']).list({ where: { id: { in: part } }, limit: IDS }))
    const hidden = new Set(roots.filter((m) => hiddenBy(new Set([blocked]), m) || (m.repliers?.length && m.repliers.every((p) => p === blocked))).map((m) => m.id))
    return open.filter((t) => hidden.has(t.thread))
  })
}

const threads = defineAction(
  app,
  {
    description: 'The threads the person follows because they started them, replied or were mentioned, the one with the newest reply first, each with its newest replies, how many it has and how many the person has not read',
    effect: 'read',
    input: { limit: f.number({ integer: true, min: 1, max: MOST, description: 'How many threads, 20 when not given' }) },
  },
  async (input, ctx): Promise<Threads> => {
    const me = ctx.user.id
    const limit = limitOf(ctx, input.limit, MOST)
    const [followed, blocked] = await Promise.all([
      ctx.db.collection('messages').select(['author', 'bot']).list({
        where: { parent: null, lastReplyAt: { empty: false }, or: [{ author: me, bot: null, from: null }, { repliers: me }, { mentions: me }, { followers: me }] },
        orderBy: { field: 'lastReplyAt', direction: 'desc' },
        limit: READ,
      }) as unknown as Promise<Pick<MessageRecord, 'id' | 'author' | 'bot'>[]>,
      blockedBy(ctx),
    ])
    const shown = followed.filter((m) => !hiddenBy(blocked, m))
    const ids = shown.slice(0, limit).map((m) => m.id)
    const [found, replies, open] = await Promise.all([messagesOf(ctx, ids), repliesOf(ctx, ids, blocked), byIds<OpenThread>(ids, (part) => openThreads(ctx, { in: part }))])
    const roots = new Map(found.map((m) => [m.id, m]))
    const [conversations, newest] = await Promise.all([conversationsOf(ctx, found), messagesOf(ctx, [...replies.values()].flatMap((r) => r.latest))])
    const latest = new Map(newest.map((m) => [m.id, m]))
    const unread = new Map(open.map((t) => [t.thread, t.unread]))
    const items = ids.flatMap((id): ThreadRow[] => {
      const root = roots.get(id)
      const channel = root && conversations.get(root.channel)
      const r = replies.get(id)
      if (!root || !channel || !r?.count) return []
      return [{ root, channel, replies: r.count, latest: r.latest.map((x) => latest.get(x)).filter((m): m is MessageRecord => Boolean(m)), unread: unread.get(id) ?? 0 }]
    })
    return { items, files: await filesOf(ctx, items.flatMap((t) => [t.root, ...t.latest])), more: shown.length > limit && limit < MOST }
  },
)

const readThreads = defineAction(
  app,
  { description: 'Marks the replies of a thread as read for the person, or those of all their threads', effect: 'write', input: { thread: f.string({ maxLength: 64, description: 'The id of the thread’s message; without it every thread' }) } },
  async (input, ctx) => ({ threads: await readOpen(ctx, input.thread ?? null) }),
)

const savedMessages = defineAction(
  app,
  {
    description: 'The messages the person saved and may still read, the last saved first, with their conversations and files; none of people they blocked',
    effect: 'read',
    input: { limit: f.number({ integer: true, min: 1, max: READ, description: 'How many messages, 20 when not given' }) },
  },
  async (input, ctx): Promise<SavedMessages> => {
    const limit = limitOf(ctx, input.limit, READ)
    const [saved, blocked] = await Promise.all([
      ctx.db.collection('saved').list({ where: { person: ctx.user.id, message: { empty: false } }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: READ }) as unknown as Promise<{ message: string; createdAt: string }[]>,
      blockedBy(ctx),
    ])
    // Which of them the person may see comes before the page, or a page of others would look like the end.
    const known = await byIds<MessageRecord>(saved.map((s) => s.message), (part) => ctx.db.collection('messages').select(['author', 'bot', 'deleted']).list({ where: { id: { in: part } }, limit: IDS }))
    const visible = new Set(known.filter((m) => !m.deleted && !hiddenBy(blocked, m)).map((m) => m.id))
    const shown = saved.filter((s) => visible.has(s.message))
    const page = shown.slice(0, limit)
    const found = await messagesOf(ctx, page.map((s) => s.message))
    const messages = new Map(found.map((m) => [m.id, m]))
    const [conversations, files] = await Promise.all([conversationsOf(ctx, found), filesOf(ctx, found)])
    const items = page.flatMap((s) => {
      const message = messages.get(s.message)
      const channel = message && conversations.get(message.channel)
      return message && channel ? [{ message, channel, savedAt: s.createdAt }] : []
    })
    return { items, files, more: shown.length > limit && limit < READ }
  },
)

export const threadActions = { threads, readThreads, savedMessages }
