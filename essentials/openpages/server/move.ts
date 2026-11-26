import { parseEnvelope } from '../shared/blocks/envelope'
import type { Block, Envelope } from '../shared/blocks/types'
import { readEnvelope } from './content'
import { commit, ensureContent, isConflict, notFound, pageById, refused, requireChange, requireUnlocked, type Ctx, type PageState } from './engine'
import { relinked } from './look'

const MOST_BLOCKS = 500
const ATTEMPTS = 3
const COMMENTS_READ = 1_000
const OWN_PAGE = new Set(['subpage', 'database'])

export type Moved = { page: string; blocks: number; comments: number; renamed: Record<string, string> }

function idsIn(blocks: Block[], out: string[] = []): string[] {
  for (const b of blocks) {
    out.push(b.id)
    idsIn(b.children, out)
  }
  return out
}

const holdsPage = (blocks: Block[]): boolean => blocks.some((b) => OWN_PAGE.has(b.type) || holdsPage(b.children))

export function filesIn(blocks: Block[], out = new Set<string>()): Set<string> {
  for (const b of blocks) {
    if (typeof b.props.url === 'string' && b.props.url.startsWith('file:')) out.add(b.props.url.slice(5))
    filesIn(b.children, out)
  }
  return out
}

function renamed(blocks: Block[], taken: Set<string>, names: Map<string, string>): Block[] {
  return blocks.map((b) => {
    const id = taken.has(b.id) ? crypto.randomUUID() : b.id
    if (id !== b.id) names.set(b.id, id)
    taken.add(id)
    return { ...b, id, children: renamed(b.children, taken, names) }
  })
}

const blank = (blocks: Block[]) => blocks.length === 1 && blocks[0]!.type === 'paragraph' && !blocks[0]!.children.length && !(Array.isArray(blocks[0]!.content) && blocks[0]!.content.length)

async function usable(ctx: Ctx, id: string): Promise<PageState> {
  const page = await pageById(ctx, id)
  if (!page) throw notFound('Page')
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page cannot be changed')
  await requireChange(ctx, page)
  requireUnlocked(page)
  return page
}

export async function copyFiles(ctx: Ctx, from: string, to: string, wanted: Set<string>): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  if (!wanted.size) return files
  const assets = ctx.db.collection('assets')
  for (const a of await assets.list({ where: { page: from }, limit: 500 })) {
    if (!wanted.has(a.file.id) || files.has(a.file.id)) continue
    const { bytes } = await ctx.files.read(a.file.id)
    const file = await ctx.files.upload({ collection: 'assets', field: 'file', name: a.file.name, contentType: a.file.contentType }, bytes)
    await assets.insert({ page: to, file })
    files.set(a.file.id, file.id)
  }
  return files
}

async function moveComments(ctx: Ctx, from: string, to: string, ids: Set<string>, names: Map<string, string>): Promise<number> {
  const col = ctx.db.collection('comments')
  const rows = await col.list({ where: { page: from }, limit: COMMENTS_READ })
  const roots = new Set(rows.filter((c) => !c.thread && c.block && ids.has(c.block)).map((c) => c.id))
  let moved = 0
  for (const c of rows) {
    if (!roots.has(c.id) && !(c.thread && roots.has(c.thread))) continue
    const block = c.block ? (names.get(c.block) ?? c.block) : null
    const endBlock = c.endBlock && ids.has(c.endBlock) ? (names.get(c.endBlock) ?? c.endBlock) : null
    try {
      await col.update(c.id, { page: to, block, endBlock, endQuote: endBlock ? (c.endQuote ?? null) : null, span: null })
      moved += 1
    } catch {
      continue
    }
  }
  return moved
}

export async function moveBlocks(ctx: Ctx, input: { from: string; to: string; blocks: unknown }): Promise<Moved> {
  if (input.from === input.to) throw refused('same_page', 'The blocks are already on this page')
  const from = await usable(ctx, input.from)
  let to = await usable(ctx, input.to)
  if (to.kind === 'space' || to.kind === 'database') throw refused('not_a_page', 'Blocks move into a page, not into a space or a database')
  const parsed = Array.isArray(input.blocks) && input.blocks.length ? parseEnvelope(JSON.stringify({ v: 1, blocks: input.blocks, provenance: {} })) : null
  if (!parsed?.blocks.length) throw refused('no_blocks', 'Name the blocks to move')
  const ids = idsIn(parsed.blocks)
  if (ids.length > MOST_BLOCKS) throw refused('too_many_blocks', `Move at most ${MOST_BLOCKS} blocks at a time`)
  if (holdsPage(parsed.blocks)) throw refused('holds_pages', 'A block with a page or a database inside moves with the page menu, not as a block')
  const files = await copyFiles(ctx, from.id, to.id, filesIn(parsed.blocks))
  const names = await append(ctx, await ensureContent(ctx, to), relinked(parsed.blocks, files), `Moved blocks from "${from.title}"`)
  const comments = await moveComments(ctx, from.id, to.id, new Set(ids), names)
  return { page: to.id, blocks: parsed.blocks.length, comments, renamed: Object.fromEntries(names) }
}

async function append(ctx: Ctx, page: PageState, blocks: Block[], summary: string): Promise<Map<string, string>> {
  let to = page
  for (let attempt = 1; ; attempt++) {
    const envelope: Envelope = (await readEnvelope(ctx.files, to.content?.id)) ?? { v: 1, blocks: [], provenance: {} }
    const kept = blank(envelope.blocks) ? [] : envelope.blocks
    const names = new Map<string, string>()
    const moved = renamed(blocks, new Set(idsIn(kept)), names)
    try {
      await commit(ctx, to, { envelope: { ...envelope, blocks: [...kept, ...moved] } }, { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, changeSummary: summary })
      return names
    } catch (err) {
      if (!isConflict(err) || attempt >= ATTEMPTS) throw err
      to = (await pageById(ctx, to.id)) ?? to
    }
  }
}
