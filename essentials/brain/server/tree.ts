import type { RecordOf } from '@openbase/app-sdk'
import type { pages, SPACE_ACCESS } from '../openbase.app'
import {
  blankPage,
  canWrite,
  archivePage,
  companySpace,
  editPage,
  forbidden,
  isConflict,
  levelsBelow,
  notFound,
  pageById,
  pageState,
  privateSpace,
  readDriveText,
  refused,
  requireChange,
  rootOf,
  slugsFor,
  snapshot,
  type Ctx,
  type PageState,
} from './engine'
import { bodyFits, slugify } from './wiki'

export type SpaceAccess = (typeof SPACE_ACCESS)[number]
type PageRecord = RecordOf<typeof pages>

const MAX_DEPTH = 20
const TREE_PAGE = 500
const TREE_MAX = 2000
const SWEEP_BATCH = 100
const SWEEP_BUDGET_MS = 60_000
const SHARE_FIELDS = ['viewers', 'viewerTeams', 'editors', 'editorTeams'] as const

async function requireAdmin(ctx: Ctx): Promise<void> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins manage spaces')
}

const memberFlags = (access: SpaceAccess) => ({ membersView: access === 'view', membersEdit: access === 'edit' })

export type Sharing = {
  viewers: string[]
  viewerTeams: string[]
  editors: string[]
  editorTeams: string[]
  everyone: SpaceAccess
  private: boolean
  own: boolean
  adminManaged: boolean
}

function sharingOf(r: PageRecord, me: string): Sharing {
  return {
    viewers: r.viewers ?? [],
    viewerTeams: r.viewerTeams ?? [],
    editors: r.editors ?? [],
    editorTeams: r.editorTeams ?? [],
    everyone: r.membersEdit === true ? 'edit' : r.membersView === true ? 'view' : 'none',
    private: (r.privateOf ?? []).length > 0,
    own: (r.privateOf ?? []).includes(me),
    adminManaged: r.adminManaged === true,
  }
}

export async function sharing(ctx: Ctx, id: string): Promise<Sharing> {
  const r = await ctx.db.collection('pages').get(id)
  if (!r) throw notFound('Page')
  return sharingOf(r, ctx.user.id)
}

async function writableParent(ctx: Ctx, id: string, levels = 0): Promise<PageState> {
  const parent = await pageById(ctx, id)
  if (!parent) throw notFound('Page')
  if (parent.status !== 'active') throw refused('parent_archived', 'The page it should sit in is archived')
  if (!(await canWrite(ctx, parent.id))) throw forbidden('You may not add pages here')
  if ((await ctx.db.collection('pages').path(parent.id)).length + 2 + levels > MAX_DEPTH) throw refused('too_deep', `Pages nest at most ${MAX_DEPTH} levels deep`)
  return parent
}

type Placement = { parent: string; kind: 'page' } | { kind: 'space'; adminManaged: true; membersView: boolean; membersEdit: boolean }

async function insertNew(ctx: Ctx, title: string, placement: Placement): Promise<PageState> {
  for (const slug of slugsFor(slugify(title) || crypto.randomUUID().slice(0, 8))) {
    try {
      const created = pageState(await ctx.db.collection('pages').insert({ ...blankPage(title, slug), position: Date.now(), ...placement }))
      await snapshot(ctx, created, 0, { kind: 'create', actorKind: 'user', actor: ctx.user.id, contribution: null, changeSummary: `Created "${title}"` })
      return created
    } catch (err) {
      if (!isConflict(err)) throw err
    }
  }
  throw refused('title_taken', 'This title could not be used; choose another one')
}

export async function newPage(ctx: Ctx, input: { parent: string; title: string }): Promise<PageState> {
  const parent = await writableParent(ctx, input.parent)
  return insertNew(ctx, input.title, { parent: parent.id, kind: 'page' })
}

export async function importFile(ctx: Ctx, input: { parent: string; file: string }): Promise<PageState> {
  const { name, text } = await readDriveText(ctx, input.file)
  const body = text.trim()
  if (!body) throw refused('empty_file', `${name} has no text to bring in`)
  if (!bodyFits(body)) throw refused('page_too_long', `${name} is too long for one page`)
  const title = (name.replace(/\.[a-z0-9]{1,8}$/i, '').trim() || name).slice(0, 300)
  const blank = await newPage(ctx, { parent: input.parent, title })
  try {
    const page = await editPage(ctx, blank, { body })
    await ctx.db.collection('attachments').insert({ page: page.id, file: input.file, name: name.slice(0, 300) })
    return page
  } catch (err) {
    const left = await pageById(ctx, blank.id)
    if (left?.status === 'active') await archivePage(ctx, left).catch(() => null)
    throw err
  }
}

export async function newSpace(ctx: Ctx, input: { title: string; access: SpaceAccess }): Promise<PageState> {
  await requireAdmin(ctx)
  return insertNew(ctx, input.title, { kind: 'space', adminManaged: true, ...memberFlags(input.access) })
}

export async function setSpaceAccess(ctx: Ctx, page: PageState, access: SpaceAccess): Promise<Sharing> {
  await requireAdmin(ctx)
  if (page.kind !== 'space' || page.privateOf.length > 0) throw refused('not_a_shared_space', 'Only shared spaces have a default for everyone')
  return sharingOf(await ctx.db.collection('pages').update(page.id, memberFlags(access)), ctx.user.id)
}

export async function movePage(ctx: Ctx, page: PageState, parentId: string): Promise<PageState> {
  if (page.kind === 'space') throw refused('space_stays', 'Spaces stay at the top level')
  if (page.status !== 'active') throw refused('page_archived', 'An archived page cannot be moved')
  await requireChange(ctx, page)
  if (page.parent && !(await canWrite(ctx, page.parent))) throw forbidden('You may not take pages out of the place this one sits in')
  const parent = await writableParent(ctx, parentId, await levelsBelow(ctx, page.id))
  const to = await rootOf(ctx, parent)
  if (to.kind !== 'shared' && to.id !== (await rootOf(ctx, page)).id) throw refused('closed_place', 'Pages move into a private or partly shared place only from inside it')
  const own = page.kind === null ? { kind: 'page' as const, membersEdit: false, adminManaged: false } : {}
  return pageState(await ctx.db.collection('pages').update(page.id, { parent: parent.id, position: Date.now(), ...own }))
}

export type ShareInput = { [K in (typeof SHARE_FIELDS)[number]]?: string[] | null }

export async function sharePage(ctx: Ctx, page: PageState, input: ShareInput): Promise<Sharing> {
  if (page.status !== 'active') throw refused('page_archived', 'An archived page cannot be shared')
  await requireChange(ctx, page)
  const patch: ShareInput = {}
  for (const field of SHARE_FIELDS) if (Array.isArray(input[field])) patch[field] = input[field]
  return sharingOf(await ctx.db.collection('pages').update(page.id, patch), ctx.user.id)
}

export type TreeNode = { id: string; slug: string; title: string; parent: string | null; kind: 'page' | 'space'; private: boolean }

export async function tree(ctx: Ctx): Promise<{ nodes: TreeNode[]; truncated: boolean; legacy: number; company: string | null; own: string | null; admin: boolean }> {
  const col = ctx.db.collection('pages')
  const rows: PageRecord[] = []
  for (let offset = 0; offset < TREE_MAX; offset += TREE_PAGE) {
    const batch = await col.list({ where: { status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: TREE_PAGE, offset })
    rows.push(...batch)
    if (batch.length < TREE_PAGE) break
  }
  const company = rows.find((r) => r.defaultSpace === true)?.id ?? null
  const own = rows.find((r) => r.kind === 'space' && (r.privateOf ?? []).includes(ctx.user.id))?.id ?? null
  return {
    nodes: rows.map((r) => ({ id: r.id, slug: r.slug, title: r.title, parent: r.kind ? (r.parent ?? null) : company, kind: r.kind ?? 'page', private: (r.privateOf ?? []).length > 0 })),
    truncated: rows.length >= TREE_MAX,
    legacy: await col.count({ kind: null }),
    company,
    own,
    admin: (await ctx.access.me()).isAdmin,
  }
}

export async function enter(ctx: Ctx): Promise<{ own: string; company: string | null; legacy: number }> {
  const own = await privateSpace(ctx)
  const company = await companySpace(ctx)
  const legacy = await ctx.db.collection('pages').count({ kind: null })
  if (legacy > 0) await ctx.timers.set({ trigger: 'sweep', key: 'sweep', at: new Date() })
  return { own: own.id, company: company?.id ?? null, legacy }
}

export async function sweep(ctx: Ctx): Promise<{ moved: number; left: number }> {
  const col = ctx.db.collection('pages')
  const company = await companySpace(ctx)
  let moved = 0
  const started = Date.now()
  const skipped = new Set<string>()
  while (company && Date.now() - started < SWEEP_BUDGET_MS) {
    const batch = (await col.list({ where: { kind: null }, limit: SWEEP_BATCH })).filter((r) => !skipped.has(r.id))
    if (!batch.length) break
    for (const r of batch) {
      try {
        await col.update(r.id, { parent: company.id, kind: 'page', position: Date.parse(r.createdAt), membersEdit: false, adminManaged: false }, { expectedVersion: r.version })
        moved += 1
      } catch (err) {
        if (!isConflict(err)) throw err
        skipped.add(r.id)
      }
    }
  }
  return { moved, left: await col.count({ kind: null }) }
}
