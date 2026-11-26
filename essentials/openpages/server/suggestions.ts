import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { parseEnvelope } from '../shared/blocks/envelope'
import { onlySuggests, sameInline } from '../shared/blocks/suggestions'
import type { Block, Inline } from '../shared/blocks/types'
import { readEnvelope } from './content'
import { forbidden, notFound, pageById, refused, type Ctx, type PageState } from './engine'
import { suggestedOn } from './follow'

const MOST_BLOCKS = 200
const MOST_ROWS = 500
const BLOCK = /^[A-Za-z0-9_-]{1,64}$/

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

export type PendingSuggestion = { id: string; block: string; by: string; base: Inline[]; content: Inline[]; mine: boolean; after?: string }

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
  for (const row of have) if (!kept.includes(row.block) && !stale.includes(row.block)) await col.delete(row.id)
  if (fresh && !have.length) await suggestedOn(ctx, page.id, ctx.user.id)
  return { kept, stale }
}

export async function pendingSuggestions(ctx: Ctx, pageId: string): Promise<{ suggestions: PendingSuggestion[] }> {
  const page = await openPage(ctx, pageId)
  const rows = await ctx.db.collection('suggestions').list({ where: { page: page.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: MOST_ROWS })
  return {
    suggestions: rows.map((r) => ({ id: r.id, block: r.block, by: r.author ?? '', base: r.base?.inline ?? [], content: r.content?.inline ?? [], mine: r.author === ctx.user.id, ...(r.content?.after ? { after: r.content.after } : {}) })),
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

export const pendingSuggestionsAction = defineAction(
  app,
  {
    description: 'The suggestions on a page that wait for someone who may edit it: the block, who suggested, the block as it was and as suggested.',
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
