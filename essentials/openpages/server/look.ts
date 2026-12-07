import type { PageFont, PageShow } from '../openbase.app'
import { archivePage, commit, notFound, isConflict, pageById, pagesByIds, pageState, refused, requireChange, requireUnlocked, syncRow, type Ctx, type PageState } from './engine'
import { readEnvelope } from './content'
import type { Block } from '../shared/blocks/types'
import { newPage, placeBefore, siblingsIn } from './tree'
import { noteUpdate } from './updates'
import { copyHeldViews } from './database'
import { requireDesign } from './access'
import { fresh, recordView, viewToday } from './analytics'

const linkedViewBlocks = (blocks: Block[]): string[] => blocks.flatMap((b) => [...(b.type === 'linkedView' ? [b.id] : []), ...linkedViewBlocks(b.children ?? [])])

export const PICTURE_ICON = '🖼️'

const DUPLICATE_MAX = 50
const LISTED = 20
const FAVORITES_READ = 200
const VISITS_READ = 100

export type Look = { icon?: string | null; iconImage?: string | null; cover?: string | null; removeCover?: boolean | null; coverY?: number | null }
export type Options = { fullWidth?: boolean | null; smallText?: boolean | null; locked?: boolean | null; font?: PageFont | null; showBacklinks?: PageShow | null; showDiscussions?: PageShow | null; floatingToc?: boolean | null; inlineComments?: boolean | null }
export type PageLink = { id: string; title: string; icon: string | null; template?: string }

async function ownAsset(ctx: Ctx, page: PageState, id: string): Promise<string> {
  const asset = await ctx.db.collection('assets').get(id)
  if (!asset || asset.page !== page.id) throw refused('not_on_page', 'The picture has to be placed on this page first')
  return asset.id
}

export async function setLook(ctx: Ctx, page: PageState, look: Look): Promise<PageState> {
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page keeps its look')
  await requireChange(ctx, page)
  requireUnlocked(page)
  if (page.kind === 'database') await requireDesign(ctx, page)
  const patch: Record<string, string | number | null> = {}
  if (typeof look.icon === 'string') {
    const icon = look.icon.trim()
    if ([...icon].length > 8) throw refused('icon_too_long', 'An icon is one emoji')
    patch.icon = icon || null
    patch.iconImage = null
  }
  if (look.iconImage) {
    patch.iconImage = await ownAsset(ctx, page, look.iconImage)
    patch.icon = null
  }
  if (look.cover) {
    patch.cover = await ownAsset(ctx, page, look.cover)
    patch.coverY = null
  } else if (look.removeCover) {
    patch.cover = null
    patch.coverY = null
  }
  if (typeof look.coverY === 'number' && (patch.cover !== undefined ? patch.cover !== null : page.cover !== null)) patch.coverY = Math.round(Math.min(100, Math.max(0, look.coverY)))
  if (!Object.keys(patch).length) return page
  const record = await ctx.db.collection('pages').update(page.id, patch)
  await syncRow(ctx, record)
  const looked = pageState(record)
  const shown = (p: PageState) => p.icon ?? (p.iconImage ? PICTURE_ICON : null)
  await noteUpdate(ctx, looked, { by: ctx.user.id, kind: 'icon', before: shown(page), after: shown(looked) })
  return looked
}

export async function setOptions(ctx: Ctx, page: PageState, options: Options): Promise<PageState> {
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page cannot be changed')
  await requireChange(ctx, page)
  if (page.kind === 'database') await requireDesign(ctx, page)
  const patch: Record<string, boolean | string> = {}
  for (const key of ['fullWidth', 'smallText', 'locked', 'floatingToc', 'inlineComments'] as const) if (typeof options[key] === 'boolean') patch[key] = options[key]
  if (options.font) patch.font = options.font
  if (options.showBacklinks) patch.showBacklinks = options.showBacklinks
  if (options.showDiscussions) patch.showDiscussions = options.showDiscussions
  if (!Object.keys(patch).length) return page
  return pageState(await ctx.db.collection('pages').update(page.id, patch))
}

export function relinked(blocks: Block[], files: Map<string, string>): Block[] {
  return blocks.map((b) => {
    const url = typeof b.props.url === 'string' && b.props.url.startsWith('file:') ? files.get(b.props.url.slice(5)) : undefined
    return { ...b, props: url ? { ...b.props, url: `file:${url}` } : b.props, children: relinked(b.children, files) }
  })
}

export type Transform = (blocks: Block[]) => Block[]
export type Filled = { blocks: Transform; text: (text: string) => string }

export async function copyInto(ctx: Ctx, from: PageState, to: PageState, filled?: Filled): Promise<PageState> {
  const assets = ctx.db.collection('assets')
  const records = new Map<string, string>()
  const files = new Map<string, string>()
  for (const a of await assets.list({ where: { page: from.id }, limit: 500 })) {
    const { bytes } = await ctx.files.read(a.file.id)
    const file = await ctx.files.upload({ collection: 'assets', field: 'file', name: a.file.name, contentType: a.file.contentType }, bytes)
    const made = await assets.insert({ page: to.id, file })
    records.set(a.id, made.id)
    files.set(a.file.id, file.id)
  }
  const envelope = await readEnvelope(ctx.files, from.content?.id)
  let page = to
  if (envelope) {
    const copied = { ...envelope, blocks: filled ? filled.blocks(relinked(envelope.blocks, files)) : relinked(envelope.blocks, files) }
    page = (await commit(ctx, page, { envelope: copied, summary: filled ? filled.text(from.summary) : from.summary }, { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, changeSummary: `Copied from "${from.title}"` })).page
    const held = linkedViewBlocks(envelope.blocks)
    if (held.length) await copyHeldViews(ctx, from.id, to.id, held).catch((err: unknown) => console.error('openpages: linked views not copied', err))
  }
  const look = {
    icon: from.icon,
    iconImage: from.iconImage ? (records.get(from.iconImage) ?? null) : null,
    cover: from.cover ? (records.get(from.cover) ?? null) : null,
    fullWidth: from.fullWidth,
    smallText: from.smallText,
    font: from.font,
  }
  const looked = await ctx.db.collection('pages').update(page.id, look)
  await syncRow(ctx, looked)
  return pageState(looked)
}

type Copying = { from: PageState; under: string; position: number | null }

type Below = { from: string; children: { page: PageState; position: number | null }[] }

async function subtree(ctx: Ctx, root: string): Promise<Below[]> {
  const out: Below[] = []
  let count = 1
  let level = [root]
  while (level.length) {
    const next: string[] = []
    for (const from of level) {
      const children = (await ctx.db.collection('pages').list({ where: { parent: from, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: 500 })).map((r) => ({ page: pageState(r), position: r.position ?? null }))
      count += children.length
      if (count > DUPLICATE_MAX) throw refused('too_many_pages', `More than ${DUPLICATE_MAX} pages would be copied; copy parts of it`)
      out.push({ from, children })
      next.push(...children.filter((c) => c.page.kind !== 'database').map((c) => c.page.id))
    }
    level = next
  }
  return out
}

async function copyOne(ctx: Ctx, { from, under, position }: Copying, title: string, filled?: Filled): Promise<PageState> {
  const made = await newPage(ctx, { parent: under, title })
  const placed = position === null ? made : pageState(await ctx.db.collection('pages').update(made.id, { position }))
  return copyInto(ctx, from, placed, filled)
}

async function placeOf(ctx: Ctx, page: PageState): Promise<string> {
  if (page.parent) return page.parent
  if (page.kind === null) {
    const [company] = await ctx.db.collection('pages').list({ where: { defaultSpace: true }, limit: 1 })
    if (company) return company.id
  }
  throw refused('no_place', 'This page sits in no space; move it into one first')
}

export type CopyDatabase = (database: PageState, into: { parent: string; position: number | null }) => Promise<unknown>

export async function duplicatePage(ctx: Ctx, page: PageState, input: { title: string; children: boolean; database: CopyDatabase }): Promise<PageState> {
  if (page.kind === 'space') throw refused('space_stays', 'A space is not copied; copy the pages inside it')
  if (page.kind === 'database' || page.kind === 'row') throw refused('database_not_copied', 'A database is copied with Duplicate database, a row with Duplicate rows')
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page is not copied')
  const under = await placeOf(ctx, page)
  const below = input.children ? await subtree(ctx, page.id) : []
  const siblings = await siblingsIn(ctx, under)
  const next = siblings[siblings.findIndex((r) => r.id === page.id) + 1]
  const position = await placeBefore(ctx, siblings, next?.id ?? null)
  return copyTree(ctx, page, below, { under, position, title: input.title, database: input.database })
}

async function copyTree(ctx: Ctx, page: PageState, below: Below[], at: { under: string; position: number | null; title: string; filled?: Filled; titled?: (title: string) => string; database?: CopyDatabase }): Promise<PageState> {
  const copy = await copyOne(ctx, { from: page, under: at.under, position: at.position }, at.title, at.filled)
  const copies = new Map([[page.id, copy.id]])
  try {
    for (const { from, children } of below) {
      const under = copies.get(from)
      if (!under) continue
      for (const { page: child, position } of children) {
        if (child.kind === 'database' && at.database) await at.database(child, { parent: under, position })
        else if (child.kind !== 'database' && child.kind !== 'row') copies.set(child.id, (await copyOne(ctx, { from: child, under, position }, at.titled ? at.titled(child.title) : child.title, at.filled)).id)
      }
    }
  } catch (err) {
    const left = await pageById(ctx, copy.id)
    if (left?.status === 'active') await archivePage(ctx, left).catch(() => null)
    throw err
  }
  return copy
}

export async function pageFromTemplate(ctx: Ctx, template: PageState, input: { parent: string; title: string; children: boolean; filled: Filled; titled: (title: string) => string }): Promise<PageState> {
  const below = input.children ? await subtree(ctx, template.id) : []
  if (below.some((b) => b.children.some((c) => c.page.kind === 'database' || c.page.kind === 'row'))) throw refused('database_not_copied', 'Databases and their rows are not copied yet; use the template without the pages inside it')
  return copyTree(ctx, template, below, { under: input.parent, position: null, title: input.title, filled: input.filled, titled: input.titled })
}

const linkOf = (page: PageState): PageLink => ({ id: page.id, title: page.title, icon: page.icon, ...(page.template && page.kind === 'row' && page.parent ? { template: page.parent } : {}) })

async function listed(ctx: Ctx, ids: string[]): Promise<PageLink[]> {
  const pages = await pagesByIds(ctx, ids)
  return pages.filter((page): page is PageState => page?.status === 'active').map(linkOf)
}

export async function setFavorite(ctx: Ctx, pageId: string, on: boolean): Promise<{ favorite: boolean }> {
  const col = ctx.db.collection('favorites')
  const [have] = await col.list({ where: { person: ctx.user.id, page: pageId }, limit: 1 })
  if (on && !have) {
    const page = await pageById(ctx, pageId)
    if (!page) throw notFound('Page')
    if (page.status !== 'active') throw refused('page_archived', 'A deleted page is not kept as a favourite')
    await col.insert({ page: page.id, person: ctx.user.id, position: Date.now() }).catch((err: unknown) => {
      if (!isConflict(err)) throw err
    })
  }
  if (!on && have) await col.delete(have.id)
  return { favorite: on }
}

export async function favoritesOf(ctx: Ctx): Promise<PageLink[]> {
  const rows = await ctx.db.collection('favorites').list({ where: { person: ctx.user.id }, orderBy: { field: 'position', direction: 'asc' }, limit: FAVORITES_READ })
  return listed(ctx, rows.map((r) => r.page))
}

export async function isFavorite(ctx: Ctx, pageId: string): Promise<boolean> {
  return (await ctx.db.collection('favorites').list({ where: { person: ctx.user.id, page: pageId }, limit: 1 })).length > 0
}

export async function visit(ctx: Ctx, id: string, now = Date.now()): Promise<void> {
  const col = ctx.db.collection('visits')
  const at = new Date(now).toISOString()
  const [record, [newest], [have], view] = await Promise.all([
    ctx.db.collection('pages').get(id),
    col.list({ where: { person: ctx.user.id }, orderBy: { field: 'at', direction: 'desc' }, limit: 1 }),
    col.list({ where: { person: ctx.user.id, page: id }, limit: 1 }),
    viewToday(ctx, id, now),
  ])
  if (!record) throw notFound('Page')
  const page = pageState(record)
  const noted = async () => {
    if (have) {
      if (newest?.id !== have.id || !fresh(have.at, now)) await col.update(have.id, { at })
      return
    }
    await col.insert({ page: page.id, person: ctx.user.id, at }).catch((err: unknown) => {
      if (!isConflict(err)) throw err
    })
  }
  await Promise.all([noted(), recordView(ctx, page, view.workspace && record.viewHistory !== false, view.row, now)])
}

export async function lastOpened(ctx: Ctx): Promise<string | null> {
  const rows = await ctx.db.collection('visits').list({ where: { person: ctx.user.id }, orderBy: { field: 'at', direction: 'desc' }, limit: LISTED })
  const pages = await pagesByIds(ctx, rows.map((r) => r.page))
  return pages.find((page) => page?.status === 'active')?.id ?? null
}

export async function recentOf(ctx: Ctx): Promise<PageLink[]> {
  const rows = await ctx.db.collection('visits').list({ where: { person: ctx.user.id }, orderBy: { field: 'at', direction: 'desc' }, limit: VISITS_READ })
  const out: PageLink[] = []
  for (let i = 0; i < rows.length && out.length < LISTED; i += LISTED) {
    const pages = await pagesByIds(ctx, rows.slice(i, i + LISTED).map((r) => r.page))
    for (const page of pages) if (out.length < LISTED && page?.status === 'active') out.push(linkOf(page))
  }
  return out
}
