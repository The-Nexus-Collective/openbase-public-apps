import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { type BlockChange } from '../openbase.app'
import { parseEnvelope } from '../shared/blocks/envelope'
import { onlySuggests, sameInline } from '../shared/blocks/suggestions'
import { TURN_TYPES } from '../shared/blocks/turns'
import type { Block, Inline } from '../shared/blocks/types'
import { readEnvelope } from './content'
import { forbidden, notFound, pageById, refused, type Ctx, type PageState } from './engine'
import { suggestedOn } from './follow'

const MOST_BLOCKS = 200
const MOST_ROWS = 500
const BLOCK = /^[A-Za-z0-9_-]{1,64}$/

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

export type PendingSuggestion = { id: string; block: string; by: string; base: Inline[]; content: Inline[]; mine: boolean; after?: string; change?: BlockChange }

function askedBlocks(raw: unknown): { id: string; content: Inline[]; after: string | null }[] {
  if (!Array.isArray(raw) || raw.length > MOST_BLOCKS) throw invalid(`Send up to ${MOST_BLOCKS} blocks`, ['blocks'])
  const after = new Map<string, string>()
  const blocks = raw.map((b: unknown) => {
    const item = typeof b === 'object' && b !== null ? (b as { id?: unknown; content?: unknown; after?: unknown }) : {}
    if (typeof item.id !== 'string' || !BLOCK.test(item.id) || !Array.isArray(item.content)) throw invalid('Each block needs its id and its content', ['blocks'])
    if (item.after !== undefined && (typeof item.after !== 'string' || !BLOCK.test(item.after))) throw invalid('A new block names the block it follows', ['blocks'])
    if (typeof item.after === 'string') after.set(item.id, item.after)
    return { id: item.id, type: 'paragraph', props: {}, content: item.content, children: [] }
  })
  const read = parseEnvelope(JSON.stringify({ v: 1, blocks, provenance: {} }))
  if (!read) throw invalid('The blocks could not be read', ['blocks'])
  return read.blocks.map((b) => ({ id: b.id, content: Array.isArray(b.content) ? b.content : [], after: after.get(b.id) ?? null }))
}

function index(blocks: Block[], out = new Map<string, Block>()): Map<string, Block> {
  for (const b of blocks) {
    out.set(b.id, b)
    index(b.children, out)
  }
  return out
}

async function openPage(ctx: Ctx, id: string): Promise<PageState> {
  const page = await pageById(ctx, id)
  if (!page) throw notFound('Page')
  return page
}

export async function suggestEdits(ctx: Ctx, input: { page: string; blocks: unknown }): Promise<{ kept: string[]; stale: string[] }> {
  const page = await openPage(ctx, input.page)
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page takes no suggestions')
  if (page.locked) throw refused('page_locked', 'A locked page takes no suggestions')
  if (!(await ctx.db.collection('pages').can(page.id)).comment) throw forbidden('This page is shared with you to view; ask for comment access to suggest edits')
  const asked = askedBlocks(input.blocks)
  const stored = index((await readEnvelope(ctx.files, page.content?.id))?.blocks ?? [])
  const col = ctx.db.collection('suggestions')
  const have = await col.list({ where: { page: page.id, author: ctx.user.id }, limit: MOST_ROWS })
  const kept: string[] = []
  const stale: string[] = []
  let fresh = 0
  for (const block of asked) {
    if (block.after && !stored.has(block.id)) {
      if (!stored.has(block.after) || !block.content.length || !onlySuggests([], block.content, ctx.user.id)) {
        stale.push(block.id)
        continue
      }
      const row = have.find((r) => r.block === block.id)
      const content = { inline: block.content, after: block.after }
      if (row) await col.update(row.id, { base: { inline: [] }, content })
      else {
        await col.insert({ page: page.id, author: ctx.user.id, block: block.id, base: { inline: [] }, content })
        fresh += 1
      }
      kept.push(block.id)
      continue
    }
    const now = stored.get(block.id)?.content
    if (!Array.isArray(now) || !onlySuggests(now, block.content, ctx.user.id)) {
      stale.push(block.id)
      continue
    }
    if (sameInline(now, block.content)) continue
    const row = have.find((r) => r.block === block.id)
    if (row) await col.update(row.id, { base: { inline: now }, content: { inline: block.content } })
    else {
      await col.insert({ page: page.id, author: ctx.user.id, block: block.id, base: { inline: now }, content: { inline: block.content } })
      fresh += 1
    }
    kept.push(block.id)
  }
  for (const row of have) if (!row.content?.change && !kept.includes(row.block) && !stale.includes(row.block)) await col.delete(row.id)
  if (fresh && !have.length) await suggestedOn(ctx, page.id, ctx.user.id)
  return { kept, stale }
}

export const CHANGE_PREFIX = 'b-'
const CHANGE_KINDS = ['move', 'turn', 'add', 'remove'] as const

const blockId = (v: unknown): string | null => (typeof v === 'string' && BLOCK.test(v) ? v : null)

function parentOf(blocks: Block[], id: string, parent: string | null = null): string | null | undefined {
  for (const b of blocks) {
    if (b.id === id) return parent
    const inside = parentOf(b.children, id, b.id)
    if (inside !== undefined) return inside
  }
  return undefined
}

function oneBlock(raw: unknown): Block | null {
  const read = parseEnvelope(JSON.stringify({ v: 1, blocks: [raw], provenance: {} }))
  return read?.blocks.length === 1 ? read.blocks[0]! : null
}

function cleanChange(raw: unknown, block: string, stored: Map<string, Block>, blocks: Block[]): BlockChange {
  const item = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const kind = CHANGE_KINDS.find((k) => k === item.kind)
  if (!kind) throw invalid('A block change is a move, a turn into another type, an added block or a removed block', ['change'])
  if (kind === 'add') {
    const after = blockId(item.after)
    const made = oneBlock(item.block)
    if (!after || !stored.has(after)) throw invalid('An added block follows a block of the page', ['change'])
    if (!made || made.id !== block || stored.has(block) || made.type === 'synced') throw invalid('An added block is one new block with its own id', ['change'])
    return { kind, after, block: made }
  }
  const was = stored.get(block)
  if (!was) throw invalid('The block is not on the page', ['block'])
  if (kind === 'remove') return { kind }
  if (kind === 'turn') {
    if (!Array.isArray(was.content) || typeof item.type !== 'string' || !TURN_TYPES.includes(item.type)) throw invalid('A block with text turns into another block with text', ['change'])
    const turned = oneBlock({ ...was, type: item.type, props: typeof item.props === 'object' && item.props !== null ? item.props : {} })
    if (!turned || turned.type === was.type || turned.type === 'synced') throw invalid('The block turns into another type the page knows', ['change'])
    return { kind, type: turned.type, props: turned.props }
  }
  const after = item.after === null || item.after === undefined ? null : blockId(item.after)
  const before = item.before === null || item.before === undefined ? null : blockId(item.before)
  const parent = item.parent === null || item.parent === undefined ? null : blockId(item.parent)
  if ((after && !stored.has(after)) || (before && !stored.has(before)) || (parent && !stored.has(parent)) || (!after && !before && !parent)) throw invalid('A moved block names where it goes', ['change'])
  if ([after, before, parent].includes(block)) throw invalid('A block does not move next to itself', ['change'])
  if (after && parentOf(blocks, after) !== parent) throw invalid('A moved block goes beside a block of the same parent', ['change'])
  return { kind, after, before, parent }
}

export async function suggestBlockChange(ctx: Ctx, input: { page: string; block: string; change: unknown }): Promise<{ id: string }> {
  const page = await openPage(ctx, input.page)
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page takes no suggestions')
  if (page.locked) throw refused('page_locked', 'A locked page takes no suggestions')
  if (!(await ctx.db.collection('pages').can(page.id)).comment) throw forbidden('This page is shared with you to view; ask for comment access to suggest edits')
  if (!BLOCK.test(input.block) || input.block.length > 64 - CHANGE_PREFIX.length) throw invalid('Name the block the change is for', ['block'])
  const blocks = (await readEnvelope(ctx.files, page.content?.id))?.blocks ?? []
  const change = cleanChange(input.change, input.block, index(blocks), blocks)
  const key = `${CHANGE_PREFIX}${input.block}`
  const col = ctx.db.collection('suggestions')
  const [row] = await col.list({ where: { page: page.id, author: ctx.user.id, block: key }, limit: 1 })
  const content = { inline: [], change }
  if (row) {
    await col.update(row.id, { base: { inline: [] }, content })
    return { id: row.id }
  }
  const any = await col.list({ where: { page: page.id, author: ctx.user.id }, limit: 1 })
  const made = await col.insert({ page: page.id, author: ctx.user.id, block: key, base: { inline: [] }, content })
  if (!any.length) await suggestedOn(ctx, page.id, ctx.user.id)
  return { id: made.id }
}

export async function pendingSuggestions(ctx: Ctx, pageId: string): Promise<{ suggestions: PendingSuggestion[] }> {
  const page = await openPage(ctx, pageId)
  const rows = await ctx.db.collection('suggestions').list({ where: { page: page.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: MOST_ROWS })
  return {
    suggestions: rows.map((r) => ({ id: r.id, block: r.block, by: r.author ?? '', base: r.base?.inline ?? [], content: r.content?.inline ?? [], mine: r.author === ctx.user.id, ...(r.content?.after ? { after: r.content.after } : {}), ...(r.content?.change ? { change: r.content.change } : {}) })),
  }
}

export async function settleSuggestions(ctx: Ctx, input: { page: string; ids: string[] }): Promise<{ settled: number }> {
  const page = await openPage(ctx, input.page)
  const writes = (await ctx.db.collection('pages').can(page.id)).write
  const col = ctx.db.collection('suggestions')
  let settled = 0
  for (const id of new Set(input.ids)) {
    const row = await col.get(id)
    if (!row || row.page !== page.id) continue
    if (!writes && row.author !== ctx.user.id) throw forbidden('Only someone who may change the page settles the suggestions of others')
    await col.delete(row.id)
    settled += 1
  }
  return { settled }
}

export const suggestEditsAction = defineAction(
  app,
  {
    description:
      'Keeps what the person suggests for blocks of a page they may comment on: each block with its text as it would read, where added words carry `suggestAdd`, removed words `suggestDel` and changed formatting `suggestFormat` styles naming the person; a whole block suggested for removal has all its words removed. A new paragraph they suggest adding has a new id, `after` the block it follows and only added words. The page itself does not change; someone who may edit takes the suggestions in. Blocks whose text changed since, or that change more than suggestions, come back as `stale`. The list is the person\'s whole set for the page: their earlier suggestions on blocks not listed are withdrawn.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), blocks: f.json<unknown[]>({ required: true }) },
  },
  async (input, ctx) => suggestEdits(ctx, { page: input.page, blocks: input.blocks }),
)

export const suggestBlockChangeAction = defineAction(
  app,
  {
    description:
      'Keeps a suggestion for a whole block of a page the person may comment on, for someone who may edit to accept or reject: `change` is { kind: move, after, before, parent } to move the block beside another block (`after` the block it follows, `before` the one it goes before, `parent` the block it sits in, null at the top), { kind: turn, type, props } to turn it into another type, { kind: add, after, block } for a new block such as a picture or an embed after another one (`block` the new block with its id), or { kind: remove } to take the block away. One change per block and person; a new one replaces the earlier one. The page itself does not change.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), block: f.string({ required: true, maxLength: 64 }), change: f.json({ required: true }) },
  },
  async (input, ctx) => suggestBlockChange(ctx, { page: input.page, block: input.block, change: input.change }),
)

export const pendingSuggestionsAction = defineAction(
  app,
  {
    description: 'The suggestions on a page that wait for someone who may edit it: the block, who suggested, the block as it was and as suggested, and for a whole block its `change` (moved, turned, added or removed).',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => pendingSuggestions(ctx, input.page),
)

export const settleSuggestionsAction = defineAction(
  app,
  {
    description: 'Removes waiting suggestions once the editor took them into the page or they no longer fit; people who may edit settle any, others only their own.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), ids: f.json<string[]>({ required: true }) },
  },
  async (input, ctx) => settleSuggestions(ctx, { page: input.page, ids: Array.isArray(input.ids) ? input.ids.filter((id): id is string => typeof id === 'string' && BLOCK.test(id)).slice(0, MOST_ROWS) : [] }),
)
