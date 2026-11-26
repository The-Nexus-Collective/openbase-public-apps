import type { DiffPart } from '../openbase.app'
import { aroundChanges, changesIn, diffText } from '../shared/diff'
import type { Block } from '../shared/blocks/types'
import { toMarkdown } from '../shared/blocks/markdown'
import { markdownOf, readEnvelope } from './content'
import { stripComments } from './wiki'
import { editorOf, forbidden, isConflict, notFound, refused, requireChange, type Ctx, type PageState } from './engine'

const VERSIONS_MAX = 500

export type PageVersion = { id: string; at: string; by: string | null; current: boolean; name: string | null }
export type VersionDiff = { file: string; before: string | null; changed: string[]; removed: number; changes: number; diff: DiffPart[]; markdown: string; changedMarkdown: string }

async function versionsOf(ctx: Ctx, page: PageState) {
  if (!page.content) return []
  return (await ctx.files.versions({ collection: 'pages', id: page.id, field: 'content' })).slice(0, VERSIONS_MAX)
}

export async function versionHistory(ctx: Ctx, page: PageState): Promise<{ versions: PageVersion[] }> {
  const [files, names] = await Promise.all([versionsOf(ctx, page), ctx.db.collection('versionNames').list({ where: { page: page.id }, limit: VERSIONS_MAX })])
  const named = new Map(names.map((n) => [n.file, n.name]))
  return { versions: files.map((v) => ({ id: v.id, at: v.createdAt, by: v.uploadedBy, current: v.current, name: named.get(v.id) ?? null })) }
}

function flat(blocks: Block[], out: Map<string, string> = new Map()): Map<string, string> {
  for (const b of blocks) {
    out.set(b.id, JSON.stringify([b.type, b.props, b.content ?? null]))
    flat(b.children, out)
  }
  return out
}

export function changedBlocks(before: Block[], after: Block[]): { changed: string[]; removed: number } {
  const was = flat(before)
  const now = flat(after)
  return { changed: [...now].filter(([id, shape]) => was.get(id) !== shape).map(([id]) => id), removed: [...was.keys()].filter((id) => !now.has(id)).length }
}

export function blocksAmong(blocks: Block[], ids: ReadonlySet<string>): Block[] {
  const out: Block[] = []
  for (const b of blocks) {
    if (ids.has(b.id)) out.push(b)
    else out.push(...blocksAmong(b.children, ids))
  }
  return out
}

export async function versionDiff(ctx: Ctx, page: PageState, file: string, before: string | null): Promise<VersionDiff> {
  const files = await versionsOf(ctx, page)
  const at = files.findIndex((v) => v.id === file)
  if (at < 0) throw notFound('Version')
  const prior = before ? files.find((v) => v.id === before) : files[at + 1]
  if (before && !prior) throw notFound('Version')
  const [now, was] = await Promise.all([readEnvelope(ctx.files, file), readEnvelope(ctx.files, prior?.id)])
  if (!now) throw refused('version_unreadable', 'This version cannot be read')
  const blocks = changedBlocks(was?.blocks ?? [], now.blocks)
  const parts = diffText(was ? markdownOf(was) : '', markdownOf(now))
  const changedMarkdown = stripComments(toMarkdown(blocksAmong(now.blocks, new Set(blocks.changed)), now.provenance))
  return { file, before: prior?.id ?? null, ...blocks, changes: changesIn(parts), diff: aroundChanges(parts, 80, 8_000), markdown: stripComments(markdownOf(now)), changedMarkdown }
}

export async function nameVersion(ctx: Ctx, page: PageState, input: { file: string; name: string }): Promise<{ file: string; name: string | null }> {
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page cannot be changed')
  await requireChange(ctx, page)
  const by = editorOf(ctx)
  if (!by) throw forbidden('Only a person names a version')
  if (!(await versionsOf(ctx, page)).some((v) => v.id === input.file)) throw notFound('Version')
  const name = input.name.replace(/\s+/g, ' ').trim().slice(0, 100)
  const col = ctx.db.collection('versionNames')
  const [held] = await col.list({ where: { page: page.id, file: input.file }, limit: 1 })
  if (!name) {
    if (held) await col.delete(held.id)
    return { file: input.file, name: null }
  }
  if (held) await col.update(held.id, { name, by })
  else {
    await col.insert({ page: page.id, file: input.file, name, by }).catch(async (err: unknown) => {
      if (!isConflict(err)) throw err
      const [raced] = await col.list({ where: { page: page.id, file: input.file }, limit: 1 })
      if (raced) await col.update(raced.id, { name, by })
    })
  }
  return { file: input.file, name }
}
