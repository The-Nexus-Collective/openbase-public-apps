import type { FileRef } from '@openbase/app-sdk'
import { dateText } from '../shared/blocks/dates'
import type { Block } from '../shared/blocks/types'
import { readEnvelope } from './content'
import { schemaOf } from './database'
import { forbidden, inOrder, isConflict, notFound, pageById, refused, type Ctx, type PageState } from './engine'

const LIST_MAX = 500
const MENTIONS_MAX = 20
const REACTIONS_MAX = 2_000
const REACTIONS_ON_COMMENT = 50
const EMOJI = /^[\p{Extended_Pictographic}\p{Emoji_Component}\u200d\ufe0f]{1,16}$/u
const PICTURE = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u
const MENTION = /@\[[^\]\n]{0,200}\]\(person:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi

export type CommentView = {
  id: string
  author: string | null
  text: string
  at: string
  edited: boolean
  mine: boolean
  removable: boolean
  block: string | null
  quote: string | null
  offset: number | null
  endBlock: string | null
  endQuote: string | null
  span: string | null
  property: string | null
  thread: string | null
  resolved: boolean
  resolvedBy: string | null
  resolvable: boolean
  reactions: Reaction[]
  attachments: FileRef[]
  unread: boolean
  muted: boolean
}

export type Reaction = { emoji: string; count: number; mine: boolean; people: string[] }
export type WordsReaction = { id: string; block: string; quote: string | null; offset: number | null; endBlock: string | null; endQuote: string | null; span: string | null; reactions: Reaction[] }

const BLOCK = /^[A-Za-z0-9_-]{1,64}$/
const QUOTE_MAX = 300
const SPAN = /^[A-Za-z0-9+/]{2,180}={0,2}\.[A-Za-z0-9+/]{2,180}={0,2}$/
const REMOVED_BATCH = 500
const REMOVED_ROUNDS = 40
const FILES_MAX = 10
const FILES_READ = 2_000

const words = (text: string) => text.replace(/\s+/g, ' ').trim()

function blockText(blocks: Block[], id: string): string | null {
  for (const b of blocks) {
    if (b.id === id) {
      const inline = Array.isArray(b.content) ? b.content : b.content ? b.content.rows.flatMap((r) => r.cells.flatMap((c) => c.content)) : []
      return words(inline.map((n) => (n.type === 'text' ? n.text : n.type === 'link' ? n.content.map((c) => c.text).join('') : n.type === 'dateMention' ? dateText(n.props) : n.props.label)).join(''))
    }
    const inside = blockText(b.children, id)
    if (inside !== null) return inside
  }
  return null
}

export function anchorIn(text: string, given: string | null | undefined, hint: number | null | undefined): { quote: string; offset: number | null } {
  const wanted = words(given ?? '').slice(0, QUOTE_MAX)
  if (!wanted || !text.includes(wanted)) return { quote: text.slice(0, QUOTE_MAX), offset: null }
  const near = Math.max(0, Math.min(hint ?? 0, text.length))
  let best = -1
  for (let i = text.indexOf(wanted); i >= 0; i = text.indexOf(wanted, i + 1)) if (best < 0 || Math.abs(i - near) < Math.abs(best - near)) best = i
  return { quote: wanted, offset: best }
}

function idsInOrder(blocks: Block[], out: string[] = []): string[] {
  for (const b of blocks) {
    out.push(b.id)
    idsInOrder(b.children, out)
  }
  return out
}

export function endIn(blocks: Block[], start: string, end: string | null | undefined, given: string | null | undefined): { block: string; quote: string | null } | null {
  if (!end || end === start || !BLOCK.test(end)) return null
  const order = idsInOrder(blocks)
  const from = order.indexOf(start)
  if (from < 0 || order.indexOf(end) <= from) return null
  const text = blockText(blocks, end) ?? ''
  const wanted = words(given ?? '').slice(-QUOTE_MAX)
  return { block: end, quote: wanted && text.includes(wanted) ? wanted : null }
}

type Given = { quote?: string | null; offset?: number | null; endBlock?: string | null; endQuote?: string | null }
type Anchored = { quote: string | null; offset: number | null; endBlock: string | null; endQuote: string | null }

async function anchorOf(ctx: Ctx, page: PageState, block: string, given: Given): Promise<Anchored> {
  const envelope = await readEnvelope(ctx.files, page.content?.id)
  const text = envelope ? blockText(envelope.blocks, block) : null
  if (!envelope || !text) return { quote: null, offset: null, endBlock: null, endQuote: null }
  const start = anchorIn(text, given.quote, given.offset)
  const end = endIn(envelope.blocks, block, given.endBlock, given.endQuote)
  return { quote: start.quote || null, offset: start.offset, endBlock: end?.block ?? null, endQuote: end?.quote ?? null }
}

export const mentionsIn = (text: string): string[] => [...new Set([...text.matchAll(MENTION)].map((m) => m[1]!.toLowerCase()))].slice(0, MENTIONS_MAX)

async function members(ctx: Ctx, ids: string[]): Promise<string[]> {
  const found = await Promise.all(ids.map((id) => ctx.people.get(id).catch(() => null)))
  return ids.filter((_, i) => found[i] !== null)
}

async function readable(ctx: Ctx, id: string): Promise<PageState> {
  const page = await pageById(ctx, id)
  if (!page) throw notFound('Page')
  return page
}

function cleanText(raw: string, files: FileRef[] = []): string {
  const text = raw.trim()
  if (text) return text
  if (files.length) return files.map((f) => f.name).join(', ').slice(0, 4_000)
  throw refused('empty_comment', 'Write something to comment')
}

export function filesGiven(raw: unknown): FileRef[] {
  if (raw === null || raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > FILES_MAX) throw refused('bad_files', `A comment takes up to ${FILES_MAX} files`)
  return raw.map((f) => {
    const file = f as Partial<FileRef> | null
    if (!file || typeof file.id !== 'string' || typeof file.name !== 'string' || typeof file.size !== 'number' || typeof file.contentType !== 'string') throw refused('bad_files', 'Attach files uploaded for commentFiles.file')
    return { id: file.id, name: file.name, size: file.size, contentType: file.contentType }
  })
}

async function filesOn(ctx: Ctx, page: string): Promise<Map<string, FileRef[]>> {
  const rows = await ctx.db.collection('commentFiles').list({ where: { page }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: FILES_READ })
  const out = new Map<string, FileRef[]>()
  for (const r of rows) out.set(r.comment, [...(out.get(r.comment) ?? []), r.file])
  return out
}

async function statesOf(ctx: Ctx, page: string): Promise<Map<string, { unread: boolean; muted: boolean }>> {
  const rows = await ctx.db.collection('threadStates').list({ where: { page, person: ctx.user.id }, limit: LIST_MAX })
  return new Map(rows.map((r) => [r.thread, { unread: r.unread === true, muted: r.muted === true }]))
}

async function dropFiles(ctx: Ctx, comment: string): Promise<void> {
  const col = ctx.db.collection('commentFiles')
  for (const f of await col.list({ where: { comment }, limit: FILES_MAX * 2 })) await col.delete(f.id)
}

export async function setThreadState(ctx: Ctx, input: { id: string; unread?: boolean | null; muted?: boolean | null }): Promise<{ id: string; unread: boolean; muted: boolean }> {
  const root = await ctx.db.collection('comments').get(input.id)
  if (!root) throw notFound('Thread')
  if (root.thread) throw refused('not_a_thread', 'Only a thread is marked, through its first comment')
  await readable(ctx, root.page)
  if (ctx.user.app || ctx.user.customer || ctx.user.role === 'visitor') throw forbidden('Only a person marks a thread')
  const col = ctx.db.collection('threadStates')
  const [held] = await col.list({ where: { thread: root.id, person: ctx.user.id }, limit: 1 })
  const next = {
    unread: typeof input.unread === 'boolean' ? input.unread : held?.unread === true,
    muted: typeof input.muted === 'boolean' ? input.muted : held?.muted === true,
  }
  if (held) {
    if (!next.unread && !next.muted) await col.delete(held.id)
    else await col.update(held.id, next)
  } else if (next.unread || next.muted) {
    await col.insert({ page: root.page, thread: root.id, person: ctx.user.id, ...next }).catch(async (err: unknown) => {
      if (!isConflict(err)) throw err
      const [raced] = await col.list({ where: { thread: root.id, person: ctx.user.id }, limit: 1 })
      if (raced) await col.update(raced.id, next)
    })
  }
  return { id: root.id, ...next }
}

export async function mutedIn(ctx: Ctx, thread: string): Promise<Set<string>> {
  const rows = await ctx.db.collection('threadStates').list({ where: { thread, muted: true }, limit: LIST_MAX })
  return new Set(rows.map((r) => r.person as string))
}

async function tell(ctx: Ctx, page: PageState, id: string, mentions: string[], text: string): Promise<void> {
  const to = mentions.filter((p) => p !== ctx.user.id)
  if (!to.length) return
  const name = (await ctx.people.get(ctx.user.id).catch(() => null))?.name ?? 'Someone'
  await ctx.notify({
    to,
    record: { collection: 'comments', id },
    title: `${name} mentioned you on ${page.title}`.slice(0, 200),
    body: text.slice(0, 4_000),
    path: `/pages/${page.id}`,
    key: `comment:${id}`,
    group: `page:${page.id}`,
    translations: {
      de: { title: `${name} hat dich auf ${page.title} erwähnt`.slice(0, 200), body: text.slice(0, 4_000) },
      nb: { title: `${name} nevnte deg på ${page.title}`.slice(0, 200), body: text.slice(0, 4_000) },
      pl: { title: `${name} wspomniał(a) o tobie na stronie ${page.title}`.slice(0, 200), body: text.slice(0, 4_000) },
    },
  })
}

export async function listComments(ctx: Ctx, pageId: string): Promise<{ comments: CommentView[]; onWords: WordsReaction[]; truncated: boolean; commenting: boolean }> {
  const [page, access, rows, reacted, files, states] = await Promise.all([
    pageById(ctx, pageId),
    ctx.db.collection('pages').can(pageId),
    ctx.db.collection('comments').list({ where: { page: pageId }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: LIST_MAX + 1 }),
    reactionsOn(ctx, pageId),
    filesOn(ctx, pageId),
    statesOf(ctx, pageId),
  ])
  if (!page) throw notFound('Page')
  const writes = access.write
  const kept = rows.slice(0, LIST_MAX)
  return {
    onWords: kept.flatMap((c) =>
      c.onWords === true && c.block
        ? [{ id: c.id, block: c.block, quote: c.quote ?? null, offset: typeof c.offset === 'number' ? c.offset : null, endBlock: c.endBlock ?? null, endQuote: c.endQuote ?? null, span: c.span ?? null, reactions: reacted.get(c.id) ?? [] }]
        : [],
    ),
    comments: kept.filter((c) => c.onWords !== true).map((c) => {
      const mine = c.author === ctx.user.id
      const root = !c.thread
      return {
        id: c.id,
        author: c.author ?? null,
        text: c.text,
        at: c.createdAt,
        edited: c.edited === true,
        mine,
        removable: mine || writes,
        block: c.block ?? null,
        quote: c.quote ?? null,
        offset: typeof c.offset === 'number' ? c.offset : null,
        endBlock: c.endBlock ?? null,
        endQuote: c.endQuote ?? null,
        span: c.span ?? null,
        property: c.property ?? null,
        thread: c.thread ?? null,
        resolved: root && c.resolved === true,
        resolvedBy: root ? (c.resolvedBy ?? null) : null,
        resolvable: root && (mine || writes),
        reactions: reacted.get(c.id) ?? [],
        attachments: files.get(c.id) ?? [],
        unread: root && states.get(c.id)?.unread === true,
        muted: root && states.get(c.id)?.muted === true,
      }
    }),
    truncated: rows.length > LIST_MAX,
    commenting: access.comment,
  }
}

async function reactionsOn(ctx: Ctx, page: string): Promise<Map<string, Reaction[]>> {
  const rows = await ctx.db.collection('reactions').list({ where: { page }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: REACTIONS_MAX })
  const by = new Map<string, Map<string, string[]>>()
  for (const r of rows) {
    const emojis = by.get(r.comment) ?? new Map<string, string[]>()
    emojis.set(r.emoji, [r.person, ...(emojis.get(r.emoji) ?? [])])
    by.set(r.comment, emojis)
  }
  return new Map([...by].map(([comment, emojis]) => [comment, [...emojis].map(([emoji, people]) => ({ emoji, count: people.length, mine: people.includes(ctx.user.id), people }))]))
}

export async function reactToComment(ctx: Ctx, input: { id: string; emoji: string }): Promise<{ id: string; emoji: string; on: boolean }> {
  const emoji = input.emoji.trim()
  if (!EMOJI.test(emoji) || !PICTURE.test(emoji)) throw refused('not_an_emoji', 'React with one emoji')
  const comment = await ctx.db.collection('comments').get(input.id)
  if (!comment) throw notFound('Comment')
  const page = await readable(ctx, comment.page)
  if (page.status !== 'active') throw refused('page_archived', 'Comments on a deleted page stay as they are')
  if (!(await ctx.db.collection('pages').can(page.id)).comment) throw forbidden('This page is shared with you to view; ask for comment access to react')
  const col = ctx.db.collection('reactions')
  const [have] = await col.list({ where: { comment: comment.id, person: ctx.user.id, emoji }, limit: 1 })
  if (have) {
    await col.delete(have.id)
    if (comment.onWords === true && !(await col.count({ comment: comment.id }))) await ctx.db.collection('comments').delete(comment.id)
    return { id: comment.id, emoji, on: false }
  }
  if ((await col.count({ comment: comment.id })) >= REACTIONS_ON_COMMENT) throw refused('too_many_reactions', 'This comment has as many reactions as it can take')
  try {
    await col.insert({ page: page.id, comment: comment.id, person: ctx.user.id, emoji })
  } catch (err) {
    if (!isConflict(err)) throw err
  }
  return { id: comment.id, emoji, on: true }
}

async function dropReactions(ctx: Ctx, comment: string): Promise<void> {
  const col = ctx.db.collection('reactions')
  for (let round = 0; round < REMOVED_ROUNDS; round++) {
    const batch = await col.list({ where: { comment }, limit: REMOVED_BATCH })
    for (const r of batch) await col.delete(r.id)
    if (batch.length < REMOVED_BATCH) break
  }
}

async function rootOf(ctx: Ctx, id: string, page: string) {
  const root = await ctx.db.collection('comments').get(id)
  if (!root || root.page !== page) throw notFound('Thread')
  if (root.thread || root.onWords === true) throw refused('not_a_thread', 'Reply to the first comment of a thread')
  return root
}

export async function reactToWords(ctx: Ctx, input: { page: string; block: string; emoji: string; quote?: string | null; offset?: number | null; endBlock?: string | null; endQuote?: string | null; span?: string | null }): Promise<{ id: string; emoji: string; on: boolean }> {
  const emoji = input.emoji.trim()
  if (!EMOJI.test(emoji) || !PICTURE.test(emoji)) throw refused('not_an_emoji', 'React with one emoji')
  const page = await readable(ctx, input.page)
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page takes no reactions')
  if (!(await ctx.db.collection('pages').can(page.id)).comment) throw forbidden('This page is shared with you to view; ask for comment access to react')
  const block = input.block.trim()
  if (!BLOCK.test(block)) throw refused('bad_block', 'A reaction names a block of the page by its id')
  const anchor = await anchorOf(ctx, page, block, input)
  if (!anchor.quote) throw refused('no_words', 'Select words of the page to react to')
  const col = ctx.db.collection('comments')
  const placed = await col.list({ where: { page: page.id, block, onWords: true }, limit: LIST_MAX })
  const same = placed.find((c) => (c.quote ?? null) === anchor.quote && (c.offset ?? null) === anchor.offset && (c.endBlock ?? null) === anchor.endBlock && (c.endQuote ?? null) === anchor.endQuote)
  const span = input.span && SPAN.test(input.span) ? input.span : null
  const target = same ?? (await col.insert({ page: page.id, author: ctx.user.id, text: emoji, mentions: [], edited: false, block, quote: anchor.quote, offset: anchor.offset, endBlock: anchor.endBlock, endQuote: anchor.endQuote, span, thread: null, onWords: true }))
  return reactToComment(ctx, { id: target.id, emoji })
}

async function propertyOf(ctx: Ctx, page: PageState, given: string | null | undefined): Promise<string | null> {
  const id = given?.trim()
  if (!id) return null
  const db = page.kind === 'row' && page.parent ? await ctx.db.collection('pages').get(page.parent) : null
  if (!db || !schemaOf(db).properties.some((p) => p.id === id)) throw refused('bad_property', 'A thread on a property names a property of the database the row is in')
  return id
}

const later = <T>(pending: Promise<T>): Promise<() => T> =>
  pending.then(
    (value) => () => value,
    (err: unknown) => () => {
      throw err
    },
  )

export async function addComment(ctx: Ctx, input: { page: string; text: string; block?: string | null; quote?: string | null; offset?: number | null; endBlock?: string | null; endQuote?: string | null; span?: string | null; thread?: string | null; property?: string | null; files?: unknown }): Promise<{ id: string }> {
  const said = async () => {
    const files = filesGiven(input.files)
    const text = cleanText(input.text, files)
    return { files, text, mentions: await members(ctx, mentionsIn(text)) }
  }
  const [page, access, saying, rooted] = await inOrder([readable(ctx, input.page), ctx.db.collection('pages').can(input.page), later(said()), later(input.thread ? rootOf(ctx, input.thread, input.page) : Promise.resolve(null))])
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page takes no comments')
  if (!access.comment) throw forbidden('This page is shared with you to view; ask for comment access to comment')
  const { files, text, mentions } = saying()
  const root = rooted()
  const block = root ? (root.block ?? null) : input.block?.trim() || null
  if (block && !BLOCK.test(block)) throw refused('bad_block', 'A thread names a block of the page by its id')
  const [property, anchor] = await Promise.all([root ? (root.property ?? null) : block ? null : propertyOf(ctx, page, input.property), !root && block ? anchorOf(ctx, page, block, input) : null])
  const span = anchor && input.span && SPAN.test(input.span) ? input.span : null
  const made = await ctx.db.collection('comments').insert({ page: page.id, author: ctx.user.id, text, mentions, edited: false, block, quote: anchor?.quote ?? null, offset: anchor?.offset ?? null, endBlock: anchor?.endBlock ?? null, endQuote: anchor?.endQuote ?? null, span, thread: root?.id ?? null, ...(property ? { property } : {}) })
  await Promise.all([...files.map((file) => ctx.db.collection('commentFiles').insert({ page: page.id, comment: made.id, file })), tell(ctx, page, made.id, mentions, text)])
  return { id: made.id }
}

export async function resolveThread(ctx: Ctx, input: { id: string; resolved: boolean }): Promise<{ id: string; resolved: boolean }> {
  const root = await ctx.db.collection('comments').get(input.id)
  if (!root) throw notFound('Thread')
  if (root.thread) throw refused('not_a_thread', 'Only a thread is resolved, through its first comment')
  const page = await readable(ctx, root.page)
  if (page.status !== 'active') throw refused('page_archived', 'Comments on a deleted page stay as they are')
  if (root.author !== ctx.user.id && !(await ctx.db.collection('pages').can(page.id)).write) {
    throw forbidden('Only the person who started a thread, or someone who may change the page, resolves it')
  }
  if ((root.resolved === true) === input.resolved) return { id: root.id, resolved: input.resolved }
  await ctx.db.collection('comments').update(root.id, { resolved: input.resolved, resolvedBy: input.resolved ? ctx.user.id : null }, { expectedVersion: root.version })
  return { id: root.id, resolved: input.resolved }
}

export async function editComment(ctx: Ctx, input: { id: string; text: string }): Promise<{ id: string }> {
  const comment = await ctx.db.collection('comments').get(input.id)
  if (!comment) throw notFound('Comment')
  if (comment.author !== ctx.user.id) throw forbidden('Only the person who wrote a comment changes it')
  const page = await readable(ctx, comment.page)
  if (page.status !== 'active') throw refused('page_archived', 'Comments on a deleted page stay as they are')
  const text = cleanText(input.text)
  const mentions = await members(ctx, mentionsIn(text))
  await ctx.db.collection('comments').update(comment.id, { text, mentions, edited: true }, { expectedVersion: comment.version })
  await tell(ctx, page, comment.id, mentions.filter((p) => !(comment.mentions ?? []).includes(p)), text)
  return { id: comment.id }
}

export async function removeComment(ctx: Ctx, id: string): Promise<{ id: string; removed: true }> {
  const comment = await ctx.db.collection('comments').get(id)
  if (!comment) throw notFound('Comment')
  const writes = (await ctx.db.collection('pages').can(comment.page)).write
  if (comment.author !== ctx.user.id && !writes) {
    throw forbidden('Only the person who wrote a comment, or someone who may change the page, removes it')
  }
  if (!comment.thread) {
    const col = ctx.db.collection('comments')
    if (!writes && (await col.count({ thread: comment.id })) !== (await col.count({ thread: comment.id, author: ctx.user.id }))) {
      throw forbidden('A thread others answered is removed by someone who may change the page')
    }
    for (let round = 0; round < REMOVED_ROUNDS; round++) {
      const replies = await col.list({ where: { thread: comment.id }, limit: REMOVED_BATCH })
      for (const reply of replies) {
        await dropReactions(ctx, reply.id)
        await dropFiles(ctx, reply.id)
        await col.delete(reply.id)
      }
      if (replies.length < REMOVED_BATCH) break
    }
  }
  await dropReactions(ctx, comment.id)
  await dropFiles(ctx, comment.id)
  await ctx.db.collection('comments').delete(comment.id)
  return { id: comment.id, removed: true }
}
