import { APP_ACTOR_ID, type AccessInfo, type RecordOf } from '@openbase/app-sdk'
import type { pages, SPACE_ACCESS, SPACE_TYPES } from '../openbase.app'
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
  restorePage,
  rootAbove,
  rootOf,
  slugsFor,
  snapshot,
  syncRow,
  type Ctx,
  type PageState,
  pathOf,
  inOrder,
  fewAtOnce,
  continueLater,
  stepBudget,
  type Step,
} from './engine'
import { keepRulesBelow, requireArrange, requireSpaceAllows, spaceForbids } from './space-rules'
import { MAX_PAGE_CHARS, slugify } from './wiki'
import type { Stored } from './content'

export type SpaceAccess = (typeof SPACE_ACCESS)[number]
export type SpaceType = (typeof SPACE_TYPES)[number]
type PageRecord = RecordOf<typeof pages>

const MAX_DEPTH = 20
const TREE_PAGE = 500
const TREE_MAX = 2000
const SHARE_FIELDS = ['viewers', 'viewerTeams', 'commenters', 'commenterTeams', 'contributors', 'contributorTeams', 'editors', 'editorTeams', 'rowEditors', 'rowEditorTeams', 'adders', 'adderTeams'] as const

export const memberFlags = (access: SpaceAccess) => ({ membersView: access === 'view', membersComment: access === 'comment', membersContribute: access === 'edit', membersEdit: access === 'full' })

export type Inherited = {
  from: { id: string; title: string } | null
  viewers: string[]
  viewerTeams: string[]
  commenters: string[]
  commenterTeams: string[]
  contributors: string[]
  contributorTeams: string[]
  editors: string[]
  editorTeams: string[]
  everyone: SpaceAccess
  admins: boolean
}

export type Sharing = {
  viewers: string[]
  viewerTeams: string[]
  commenters: string[]
  commenterTeams: string[]
  contributors: string[]
  contributorTeams: string[]
  editors: string[]
  editorTeams: string[]
  rowEditors: string[]
  rowEditorTeams: string[]
  adders: string[]
  adderTeams: string[]
  everyoneCreates: boolean
  ownRows: boolean
  hideInSearch: boolean
  reach: Reach
  everyone: SpaceAccess
  private: boolean
  own: boolean
  adminManaged: boolean
  mayShare: boolean
  restricted: boolean
  inherited: Inherited | null
}

const LEVELS: SpaceAccess[] = ['none', 'view', 'comment', 'edit', 'full']
const higher = (a: SpaceAccess, b: SpaceAccess): SpaceAccess => (LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b)
const union = (a: string[], b: string[]) => [...new Set([...a, ...b])]

/** The page, then the places above it it takes access from, nearest first, up to the first that stops inheriting. */
export async function placesOf(ctx: Ctx, r: PageRecord, path: PageRecord[] | null = null): Promise<PageRecord[]> {
  const chain = [r]
  if (r.restricted === true) return chain
  for (const p of (path?.slice() ?? (await pathOf(ctx, r.id))).reverse()) {
    chain.push(p)
    if (p.restricted === true) break
  }
  return chain
}

async function inheritedOf(ctx: Ctx, r: PageRecord, path: PageRecord[] | null = null): Promise<Inherited | null> {
  if (!r.parent) return null
  const above = (path?.slice() ?? (await pathOf(ctx, r.id))).reverse()
  const out: Inherited = { from: above[0] ? { id: above[0].id, title: above[0].title } : null, viewers: [], viewerTeams: [], commenters: [], commenterTeams: [], contributors: [], contributorTeams: [], editors: [], editorTeams: [], everyone: 'none', admins: false }
  for (const a of above) {
    const s = sharingOf(a, '')
    out.viewers = union(out.viewers, s.viewers)
    out.viewerTeams = union(out.viewerTeams, s.viewerTeams)
    out.commenters = union(out.commenters, s.commenters)
    out.commenterTeams = union(out.commenterTeams, s.commenterTeams)
    out.contributors = union(out.contributors, s.contributors)
    out.contributorTeams = union(out.contributorTeams, s.contributorTeams)
    out.editors = union(out.editors, union(s.editors, a.privateOf ?? []))
    out.editorTeams = union(out.editorTeams, s.editorTeams)
    out.everyone = higher(out.everyone, s.everyone)
    out.admins ||= s.adminManaged
    if (s.restricted) break
  }
  return out
}

/** Full access, as in Notion: whoever may change the page and is named for full access on it or on a place above it. */
export async function fullAccess(ctx: Ctx, r: PageRecord, known: Known | null = null): Promise<boolean> {
  const col = ctx.db.collection('pages')
  const [access, me, places] = await Promise.all([known?.can ?? col.can(r.id), known?.me ?? ctx.access.me(), placesOf(ctx, r, known?.path)])
  if (!access.write) return false
  if (
    places.some(
      (p) =>
        (me.userId !== null && ((p.editors ?? []).includes(me.userId) || (p.privateOf ?? []).includes(me.userId))) ||
        (p.editorTeams ?? []).some((t) => me.teams.includes(t)) ||
        p.membersEdit === true ||
        (me.isAdmin && p.adminManaged === true),
    )
  )
    return true
  const space = places.find((p) => p.kind === 'space')
  if (!space || me.userId === null) return false
  return (await ctx.db.collection('spaceMembers').list({ where: { space: space.id, person: me.userId }, limit: 1 })).length > 0
}

export async function addsRows(ctx: Ctx, id: string): Promise<boolean> {
  const r = await ctx.db.collection('pages').get(id)
  if (!r || r.kind !== 'database') return false
  const [me, places] = await Promise.all([ctx.access.me(), placesOf(ctx, r)])
  if (me.userId === null) return false
  return places.some((p) => (p.adders ?? []).includes(me.userId!) || (p.adderTeams ?? []).some((t) => me.teams.includes(t)) || (p.membersAdd === true && me.isGuest !== true))
}

export async function requireShare(ctx: Ctx, page: PageState): Promise<void> {
  const [, r] = await Promise.all([requireChange(ctx, page), ctx.db.collection('pages').get(page.id)])
  if (!r || !(await fullAccess(ctx, r))) throw forbidden('Only people with full access share this page')
}

export type Reach = 'private' | 'shared' | 'workspace'

const LISTS = ['viewers', 'viewerTeams', 'commenters', 'commenterTeams', 'contributors', 'contributorTeams', 'editors', 'editorTeams'] as const

async function reachLabel(ctx: Ctx, r: PageRecord, path: PageRecord[] | null = null): Promise<Reach> {
  const places = await placesOf(ctx, r, path)
  if (places.some((p) => p.membersView === true || p.membersComment === true || p.membersContribute === true || p.membersEdit === true)) return 'workspace'
  if (places.some((p) => LISTS.some((k) => (p[k] ?? []).length > 0) || (p.privateOf ?? []).length > 1)) return 'shared'
  const space = places.find((p) => p.kind === 'space' && (p.privateOf ?? []).length === 0)
  if (!space) return 'private'
  return (await ctx.db.collection('spaceMembers').list({ where: { space: space.id }, limit: 2 })).length > 1 ? 'shared' : 'private'
}

function sharingOf(r: PageRecord, me: string, mayShare = false, inherited: Inherited | null = null, reach: Reach = 'private'): Sharing {
  return {
    viewers: r.viewers ?? [],
    viewerTeams: r.viewerTeams ?? [],
    commenters: r.commenters ?? [],
    commenterTeams: r.commenterTeams ?? [],
    contributors: r.contributors ?? [],
    contributorTeams: r.contributorTeams ?? [],
    editors: r.editors ?? [],
    editorTeams: r.editorTeams ?? [],
    rowEditors: r.rowEditors ?? [],
    rowEditorTeams: r.rowEditorTeams ?? [],
    adders: r.adders ?? [],
    adderTeams: r.adderTeams ?? [],
    everyoneCreates: r.membersAdd === true,
    ownRows: r.ownRows === true,
    hideInSearch: r.hideInSearch === true,
    reach,
    everyone: r.membersEdit === true ? 'full' : r.membersContribute === true ? 'edit' : r.membersComment === true ? 'comment' : r.membersView === true ? 'view' : 'none',
    private: (r.privateOf ?? []).length > 0,
    own: (r.privateOf ?? []).includes(me),
    adminManaged: r.adminManaged === true,
    mayShare,
    restricted: r.restricted === true,
    inherited,
  }
}

export type Known = { record: PageRecord; can: { read: boolean; comment: boolean; write: boolean }; me: AccessInfo; path: PageRecord[] }

export async function sharing(ctx: Ctx, id: string, known: Known | null = null): Promise<Sharing> {
  const r = known?.record ?? (await ctx.db.collection('pages').get(id))
  if (!r) throw notFound('Page')
  const [full, inherited, reach] = await Promise.all([fullAccess(ctx, r, known), inheritedOf(ctx, r, known?.path), reachLabel(ctx, r, known?.path)])
  return sharingOf(r, ctx.user.id, full, inherited, reach)
}

/** Stops or restores what a page takes from the place it sits in. Stopping keeps everyone who reaches it now, at their level, as the page's own access, to remove one by one. */
export async function setInherit(ctx: Ctx, page: PageState, inherit: boolean): Promise<Sharing> {
  if (page.status !== 'active') throw refused('page_archived', 'An archived page cannot be shared')
  if (page.kind === 'space' || !page.parent) throw refused('takes_nothing', 'A space takes access from no place above it')
  if (page.kind === 'row') throw refused('row_follows', 'A row follows its database')
  await requireShare(ctx, page)
  const col = ctx.db.collection('pages')
  const r = await col.get(page.id)
  if (!r) throw notFound('Page')
  if (inherit === (r.restricted !== true)) return sharing(ctx, page.id)
  if (inherit) {
    await col.update(page.id, { restricted: false })
    return sharing(ctx, page.id)
  }
  const reach = await reachOf(ctx, r)
  if (!reach) throw refused('takes_nothing', 'This page takes access from no place above it')
  await col.update(page.id, { restricted: true, ...reach })
  return sharing(ctx, page.id)
}

export async function reachOf(ctx: Ctx, r: PageRecord) {
  const from = await inheritedOf(ctx, r)
  if (!from) return null
  const own = sharingOf(r, ctx.user.id)
  return {
    viewers: union(own.viewers, from.viewers),
    viewerTeams: union(own.viewerTeams, from.viewerTeams),
    commenters: union(own.commenters, from.commenters),
    commenterTeams: union(own.commenterTeams, from.commenterTeams),
    contributors: union(own.contributors, from.contributors),
    contributorTeams: union(own.contributorTeams, from.contributorTeams),
    editors: union(own.editors, from.editors),
    editorTeams: union(own.editorTeams, from.editorTeams),
    rowEditors: own.rowEditors,
    rowEditorTeams: own.rowEditorTeams,
    ...memberFlags(higher(own.everyone, from.everyone)),
    adminManaged: own.adminManaged || from.admins,
  }
}

export async function writableParent(ctx: Ctx, id: string, levels = 0): Promise<PageState> {
  const col = ctx.db.collection('pages')
  const place = await col.get(id)
  if (!place) throw notFound('Page')
  const parent = pageState(place)
  if (parent.status !== 'active') throw refused('parent_archived', 'The page it should sit in is archived')
  if (parent.kind === 'row') throw refused('row_holds_none', 'A row of a database holds no pages')
  const [writable, path, arranged] = await Promise.all([canWrite(ctx, parent.id), pathOf(ctx, parent.id), requireArrange(ctx, place).then(() => null, (err: unknown) => err)])
  if (!writable) throw forbidden('You may not add pages here')
  if (arranged) throw arranged
  if (path.length + 2 + levels > MAX_DEPTH) throw refused('too_deep', `Pages nest at most ${MAX_DEPTH} levels deep`)
  return parent
}

type SpacePlacement = { kind: 'space'; adminManaged: true; membersView: boolean; membersComment: boolean; membersContribute: boolean; membersEdit: boolean; spaceType?: SpaceType; icon?: string | null } & ShareInput
type Placement = { parent: string; kind: 'page'; unplaced?: true } | { parent: string; kind: 'row'; position: number; contributors?: string[] } | { parent: string; kind: 'database'; schema: { properties: [] } } | SpacePlacement

export async function insertNew(ctx: Ctx, title: string, placement: Placement, stored: Stored | null = null): Promise<PageState> {
  for (const slug of slugsFor(slugify(title) || crypto.randomUUID().slice(0, 8))) {
    try {
      const created = pageState(await ctx.db.collection('pages').insert({ ...blankPage(title, slug), position: Date.now(), ...placement, ...stored }))
      const person = ctx.user.id === APP_ACTOR_ID || ctx.user.app || ctx.user.role === 'visitor' ? null : ctx.user.id
      await snapshot(ctx, created, 0, { kind: 'create', actorKind: person ? 'user' : 'system', actor: person, changeSummary: `Created "${title}"` })
      return created
    } catch (err) {
      if (!isConflict(err)) throw err
    }
  }
  throw refused('title_taken', 'This title could not be used; choose another one')
}

export async function newPage(ctx: Ctx, input: { parent: string; title: string; inBody?: boolean }, content: Promise<Stored | null> | null = null): Promise<PageState> {
  return pageIn(ctx, await writableParent(ctx, input.parent), input, content)
}

/** A new page in a parent `writableParent` let through. */
export async function pageIn(ctx: Ctx, parent: PageState, input: { title: string; inBody?: boolean }, content: Promise<Stored | null> | null = null): Promise<PageState> {
  if (parent.kind === 'database') throw refused('database_rows', 'A database holds rows; add a row instead')
  const unplaced = input.inBody === true && (parent.kind === 'page' || (parent.kind === null && !!parent.parent))
  return insertNew(ctx, input.title, { parent: parent.id, kind: 'page', ...(unplaced ? { unplaced: true as const } : {}) }, await content)
}

export async function importFile(ctx: Ctx, input: { parent: string; file: string }): Promise<PageState> {
  const { name, text } = await readDriveText(ctx, input.file)
  const body = text.trim()
  if (!body) throw refused('empty_file', `${name} has no text to bring in`)
  if (body.length > MAX_PAGE_CHARS) throw refused('page_too_long', `${name} is too long for one page`)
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

const STEP = 1024
const MIN_GAP = 1

export async function siblingsIn(ctx: Ctx, parentId: string): Promise<PageRecord[]> {
  const col = ctx.db.collection('pages')
  const [rows, [company]] = await Promise.all([col.list({ where: { parent: parentId, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: 500 }), col.list({ where: { defaultSpace: true }, limit: 1 })])
  if (company?.id !== parentId) return rows
  const legacy = await col.list({ where: { parent: null, kind: null, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: 500 })
  return [...rows, ...legacy].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
}

async function renumber(ctx: Ctx, rows: PageRecord[]): Promise<PageRecord[]> {
  const col = ctx.db.collection('pages')
  try {
    return await fewAtOnce(rows, async (r, i) => {
      const position = (i + 1) * STEP
      if ((r.position ?? null) === position) return r
      const moved = await col.update(r.id, { position })
      await syncRow(ctx, moved)
      return moved
    })
  } catch {
    return rows
  }
}

/** The position of a page put before `before` among `siblings` (in order, without the page itself), or after the last one. */
export async function placeBefore(ctx: Ctx, siblings: PageRecord[], before: string | null): Promise<number> {
  const at = before ? siblings.findIndex((r) => r.id === before) : siblings.length
  if (at < 0) throw refused('not_a_sibling', 'The page to put it before is not in that place')
  const gapAt = (rows: PageRecord[]) => {
    const prev = at > 0 ? (rows[at - 1]!.position ?? 0) : null
    const next = at < rows.length ? (rows[at]!.position ?? 0) : null
    if (prev === null && next === null) return { position: Date.now(), tight: false }
    if (next === null) return { position: Math.max(Date.now(), prev! + STEP), tight: false }
    if (prev === null) return { position: next - STEP, tight: false }
    return { position: (prev + next) / 2, tight: next - prev < MIN_GAP * 2 }
  }
  const first = gapAt(siblings)
  const ties = siblings.some((r, i) => i > 0 && (r.position ?? 0) <= (siblings[i - 1]!.position ?? 0))
  if (!first.tight && !ties) return first.position
  return gapAt(await renumber(ctx, siblings)).position
}

export async function movePage(ctx: Ctx, page: PageState, parentId: string, before: string | null = null): Promise<PageState> {
  if (page.kind === 'space') throw refused('space_stays', 'Spaces stay at the top level')
  if (page.status !== 'active') throw refused('page_archived', 'An archived page cannot be moved')
  if (page.kind === 'row' && parentId !== page.parent) throw refused('row_stays', 'A row stays in its database')
  const moving = page.parent !== parentId
  const leave = async () => {
    if (!page.parent) return
    const [writable, from] = await Promise.all([canWrite(ctx, page.parent), moving ? ctx.db.collection('pages').get(page.parent) : null])
    if (!writable) throw forbidden('You may not take pages out of the place this one sits in')
    if (from) await requireArrange(ctx, from)
  }
  const [, , parent, was, above, siblings] = await inOrder([
    requireChange(ctx, page),
    leave(),
    (moving ? levelsBelow(ctx, page.id) : Promise.resolve(0)).then((levels) => writableParent(ctx, parentId, levels)),
    moving ? rootOf(ctx, page) : null,
    moving ? pathOf(ctx, parentId) : null,
    page.kind === 'row' ? null : siblingsIn(ctx, parentId),
  ])
  if (parent.kind === 'database' && page.kind !== 'row') throw refused('database_rows', 'A database holds rows; add a row instead')
  const to = above ? rootAbove(parent, above) : null
  if (was && to && to.kind !== 'shared' && to.id !== was.id) throw refused('closed_place', 'Pages move into a private or partly shared place only from inside it')
  const own = page.kind === null ? { kind: 'page' as const, membersEdit: false, adminManaged: false } : {}
  const position = siblings ? await placeBefore(ctx, siblings.filter((r) => r.id !== page.id), before) : await rowPosition(ctx, parent.id, before === page.id ? null : before)
  const moved = await ctx.db.collection('pages').update(page.id, { parent: parent.id, position, ...own })
  await Promise.all([syncRow(ctx, moved), was && to && to.id !== was.id ? keepRulesBelow(ctx, { root: page.id }) : null])
  return pageState(moved)
}

export async function restoreInto(ctx: Ctx, page: PageState, parentId: string): Promise<PageState> {
  if (page.status === 'active') throw refused('not_archived', 'The page is not archived')
  if (page.kind === 'space') throw refused('space_stays', 'Spaces stay at the top level')
  if (page.kind === 'row') throw refused('row_stays', 'A row stays in its database')
  if (page.trashRoot && page.trashRoot !== page.id) throw refused('deleted_with_another', 'This page was deleted with the page it sits in; restore that one')
  await requireChange(ctx, page)
  const parent = await writableParent(ctx, parentId, await levelsBelow(ctx, page.id, 'archived'))
  if (parent.kind === 'database') throw refused('database_rows', 'A database holds rows; add a row instead')
  const to = await rootOf(ctx, parent)
  if (to.kind !== 'shared' && to.id !== (await rootOf(ctx, page)).id) throw refused('closed_place', 'Pages move into a private or partly shared place only from inside it')
  const position = await placeBefore(ctx, await siblingsIn(ctx, parent.id), null)
  return restorePage(ctx, page, { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, changeSummary: 'Restored into another place' }, { parent: parent.id, position })
}

export type Renumbering = { database: string; floor?: number; top?: number; done?: number }

export async function renumberRows(ctx: Ctx, work: Renumbering, step: Step = stepBudget(ctx)): Promise<boolean> {
  const col = ctx.db.collection('pages')
  const rows = { parent: work.database, kind: 'row' as const, status: 'active' as const }
  const span = work.floor !== undefined && work.top !== undefined ? { floor: work.floor, top: work.top } : await spanOf(ctx, rows)
  if (!span) return true
  const { floor, top } = span
  const slots = Math.floor((top - floor) / STEP) - 1
  let done = work.done ?? 0
  while (done < slots && step.left > 0 && Date.now() < step.until) {
    const batch = await col.list({ where: { ...rows, position: { lte: floor } }, orderBy: { field: 'position', direction: 'desc' }, limit: Math.min(step.left, slots - done) })
    if (!batch.length) return true
    const at = done
    await fewAtOnce(batch, async (r, i) => syncRow(ctx, await col.update(r.id, { position: top - (at + i) * STEP })))
    done += batch.length
    step.left -= batch.length
  }
  if (done >= slots) return true
  await continueLater(ctx, `renumberRows:${work.database}`, { renumbering: { database: work.database, floor, top, done } })
  return false
}

async function spanOf(ctx: Ctx, rows: { parent: string; kind: 'row'; status: 'active' }): Promise<{ floor: number; top: number } | null> {
  const col = ctx.db.collection('pages')
  const [[last], count] = await Promise.all([col.list({ where: rows, orderBy: { field: 'position', direction: 'desc' }, limit: 1 }), col.count(rows)])
  if (!last) return null
  const floor = last.position ?? 0
  return { floor, top: floor + (count + 1) * STEP }
}

/** The position of a row put before the row `before` of its database, or after the last row. */
export async function rowPosition(ctx: Ctx, database: string, before: string | null): Promise<number> {
  const col = ctx.db.collection('pages')
  const rows = { parent: database, kind: 'row' as const, status: 'active' as const }
  if (!before) {
    const [last] = await col.list({ where: rows, orderBy: { field: 'position', direction: 'desc' }, limit: 1 })
    return (last?.position ?? 0) + STEP
  }
  const target = await col.get(before)
  if (!target || target.parent !== database || target.kind !== 'row' || target.status !== 'active') throw refused('not_a_sibling', 'The row to put it before is not in that database')
  const next = target.position ?? 0
  const [prev] = await col.list({ where: { ...rows, position: { lt: next } }, orderBy: { field: 'position', direction: 'desc' }, limit: 1 })
  if (!prev) return next - STEP
  if (next - (prev.position ?? 0) < MIN_GAP * 2) await continueLater(ctx, `renumberRows:${database}`, { renumbering: { database } })
  return ((prev.position ?? 0) + next) / 2
}

export const INVITE_LEVELS = ['full', 'edit', 'content', 'create', 'comment', 'view'] as const
export type InviteLevel = (typeof INVITE_LEVELS)[number]
const LEVEL_FIELD = { full: 'editors', edit: 'contributors', content: 'rowEditors', create: 'adders', comment: 'commenters', view: 'viewers' } as const

const onlyDatabases = (page: PageState, input: ShareInput) => {
  if (page.kind !== 'database' && ((input.rowEditors ?? []).length || (input.rowEditorTeams ?? []).length)) throw refused('content_on_databases', 'Can edit content is a level of databases')
  if (page.kind !== 'database' && ((input.adders ?? []).length || (input.adderTeams ?? []).length)) throw refused('create_on_databases', 'Can create is a level of databases')
}

function keepContentEditors(r: PageRecord, patch: ShareInput): void {
  for (const [rows, writers] of [['rowEditors', 'contributors'], ['rowEditorTeams', 'contributorTeams']] as const) {
    if (patch[rows] == null && patch[writers] == null) continue
    const was = r[rows] ?? []
    const now = patch[rows] ?? was
    const dropped = was.filter((id) => !now.includes(id))
    patch[rows] = now
    patch[writers] = union(patch[writers] ?? (r[writers] ?? []).filter((id) => !dropped.includes(id)), now)
  }
}

async function requireMembers(ctx: Ctx, page: PageState, people: string[]): Promise<void> {
  if (!people.length || !(await spaceForbids(ctx, page.id, 'guests'))) return
  const found = await ctx.people.list({ ids: [...new Set(people)].slice(0, 200), limit: 200 })
  if (found.some((p) => p.role === 'guest')) throw refused('space_no_guests', 'The space this page is in is not shared with guests')
}

/** Shares a page by e-mail, as Notion does: a member who signs in with the address, or a guest from outside the workspace, at the level chosen. Only someone with full access. */
export async function inviteToPage(ctx: Ctx, page: PageState, email: string, level: InviteLevel): Promise<Sharing & { invited: { id: string; name: string; guest: boolean } }> {
  if (page.status !== 'active') throw refused('page_archived', 'An archived page cannot be shared')
  await requireShare(ctx, page)
  if (level === 'content') onlyDatabases(page, { rowEditors: ['-'] })
  if (level === 'create') onlyDatabases(page, { adders: ['-'] })
  await requireSpaceAllows(ctx, page.id, 'guests')
  const { person, guest } = await ctx.people.inviteGuest({ email, collection: 'pages', id: page.id })
  const col = ctx.db.collection('pages')
  const r = await col.get(page.id)
  if (!r) throw notFound('Page')
  const patch: ShareInput = {}
  for (const field of SHARE_FIELDS) {
    if (field.endsWith('Teams')) continue
    const now = (r[field] ?? []).filter((id) => id !== person.id)
    patch[field] = field === LEVEL_FIELD[level] ? [...now, person.id] : now
  }
  if (level === 'content') patch.contributors = [...(patch.contributors ?? []), person.id]
  await col.update(page.id, patch)
  return { ...(await sharing(ctx, page.id)), invited: { id: person.id, name: person.name, guest } }
}

export type ShareInput = { [K in (typeof SHARE_FIELDS)[number]]?: string[] | null }

export async function sharePage(ctx: Ctx, page: PageState, input: ShareInput, everyone?: SpaceAccess, flags: { everyoneCreates?: boolean | null; ownRows?: boolean | null } = {}): Promise<Sharing> {
  if (page.status !== 'active') throw refused('page_archived', 'An archived page cannot be shared')
  await requireShare(ctx, page)
  onlyDatabases(page, input)
  if (page.kind !== 'database' && (flags.everyoneCreates === true || flags.ownRows === true)) throw refused('create_on_databases', 'Can create is a level of databases')
  const patch: ShareInput & Partial<ReturnType<typeof memberFlags>> & { membersAdd?: boolean; ownRows?: boolean } = {}
  for (const field of SHARE_FIELDS) if (Array.isArray(input[field])) patch[field] = input[field]
  if (typeof flags.everyoneCreates === 'boolean') patch.membersAdd = flags.everyoneCreates
  if (typeof flags.ownRows === 'boolean') patch.ownRows = flags.ownRows
  const before = await ctx.db.collection('pages').get(page.id)
  if (before) keepContentEditors(before, patch)
  await requireMembers(ctx, page, SHARE_FIELDS.filter((f) => !f.endsWith('Teams')).flatMap((f) => patch[f] ?? []))
  if (everyone !== undefined) {
    if (page.kind === 'space') throw refused('everyone_from_place', 'Everyone in the workspace reaches a space through its space access')
    Object.assign(patch, memberFlags(everyone))
  }
  await ctx.db.collection('pages').update(page.id, patch)
  return sharing(ctx, page.id)
}

export type TreeNode = { id: string; slug: string; title: string; parent: string | null; kind: 'page' | 'space' | 'database'; private: boolean; icon: string | null; position: number | null; edited: string }
export type TreeView = { id: string; database: string; name: string; type: string }

const VIEWS_IN = 50
const VIEWS_MAX = 500

async function viewsOf(ctx: Ctx, databases: string[]): Promise<TreeView[]> {
  const parts = Array.from({ length: Math.ceil(databases.length / VIEWS_IN) }, (_, i) => databases.slice(i * VIEWS_IN, (i + 1) * VIEWS_IN))
  const found = await Promise.all(parts.map((part) => ctx.db.collection('views').list({ where: { database: { in: part }, holder: null }, orderBy: { field: 'position', direction: 'asc' }, limit: VIEWS_MAX })))
  return found
    .flat()
    .slice(0, VIEWS_MAX)
    .map((v) => ({ id: v.id, database: v.database, name: v.name, type: v.type }))
}

const TREE_FIELDS = ['title', 'slug', 'parent', 'kind', 'privateOf', 'icon', 'position', 'defaultSpace'] as const
type TreeRow = Pick<PageRecord, (typeof TREE_FIELDS)[number] | 'id' | 'updatedAt'>

async function treeRows(ctx: Ctx): Promise<TreeRow[]> {
  const col = ctx.db.collection('pages')
  const at = (offset: number) => col.select(TREE_FIELDS).list({ where: { status: 'active', kind: { in: ['page', 'space', 'database', null] } }, orderBy: { field: 'position', direction: 'asc' }, limit: TREE_PAGE, offset })
  const first = await at(0)
  if (first.length < TREE_PAGE) return first
  const rest = await Promise.all(Array.from({ length: Math.ceil(TREE_MAX / TREE_PAGE) - 1 }, (_, i) => at((i + 1) * TREE_PAGE)))
  const rows = [first]
  for (const batch of rest) {
    rows.push(batch)
    if (batch.length < TREE_PAGE) break
  }
  return rows.flat()
}

export async function tree(ctx: Ctx): Promise<{ nodes: TreeNode[]; views: TreeView[]; truncated: boolean; company: string | null; own: string | null; admin: boolean }> {
  const [rows, me] = await Promise.all([treeRows(ctx), ctx.access.me()])
  const company = rows.find((r) => r.defaultSpace === true)?.id ?? null
  const own = rows.find((r) => r.kind === 'space' && (r.privateOf ?? []).includes(ctx.user.id))?.id ?? null
  const databases = (list: TreeRow[]) => list.filter((r) => r.kind === 'database').map((r) => r.id)
  const [shown, allViews] = await Promise.all([withoutDeletedPlaces(ctx, rows), viewsOf(ctx, databases(rows))])
  const shownDatabases = databases(shown)
  const kept = new Set(shownDatabases)
  const views = shownDatabases.length === databases(rows).length ? allViews : allViews.length < VIEWS_MAX ? allViews.filter((v) => kept.has(v.database)) : await viewsOf(ctx, shownDatabases)
  return {
    views,
    nodes: shown.map((r) => nodeOf(r, company)),
    truncated: rows.length >= TREE_MAX,
    company,
    own,
    admin: me.isAdmin,
  }
}

const nodeOf = (r: TreeRow, company: string | null): TreeNode => ({ id: r.id, slug: r.slug, title: r.title, parent: r.kind ? (r.parent ?? null) : company, kind: r.kind === 'row' ? 'page' : (r.kind ?? 'page'), private: (r.privateOf ?? []).length > 0, icon: r.icon ?? null, position: r.position ?? null, edited: r.updatedAt })

const SIDEBAR_IN = 50
const SIDEBAR_PAGE = 500
const SIDEBAR_PAGES = 4
const SIDEBAR_OPEN = 200
const SHARED_TO_PEOPLE = ['viewers', 'commenters', 'contributors', 'editors', 'adders'] as const
const SHARED_TO_TEAMS = ['viewerTeams', 'commenterTeams', 'contributorTeams', 'editorTeams', 'adderTeams'] as const
const IN_SIDEBAR = ['page', 'space', 'database', null]

const chunks = <T,>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

async function sidebarRows(ctx: Ctx, where: Record<string, unknown>): Promise<TreeRow[]> {
  const col = ctx.db.collection('pages')
  const rows: TreeRow[] = []
  for (let page = 0; page < SIDEBAR_PAGES; page++) {
    const batch = await col.select(TREE_FIELDS).list({ where: { status: 'active', ...where }, orderBy: { field: 'position', direction: 'asc' }, limit: SIDEBAR_PAGE, offset: page * SIDEBAR_PAGE })
    rows.push(...batch)
    if (batch.length < SIDEBAR_PAGE) break
  }
  return rows
}

async function childrenOf(ctx: Ctx, parents: string[]): Promise<TreeRow[]> {
  return (await Promise.all(chunks(parents, SIDEBAR_IN).map((part) => sidebarRows(ctx, { parent: { in: part }, kind: { in: IN_SIDEBAR } })))).flat()
}

async function sharedTops(ctx: Ctx, me: AccessInfo, known: Set<string>): Promise<TreeRow[]> {
  const teams = me.teams.slice(0, SIDEBAR_IN)
  const found = await Promise.all([
    ...SHARED_TO_PEOPLE.map((field) => sidebarRows(ctx, { [field]: ctx.user.id })),
    ...(teams.length ? SHARED_TO_TEAMS.map((field) => sidebarRows(ctx, { [field]: { in: teams } })) : []),
  ])
  const candidates = new Map<string, TreeRow>()
  for (const r of found.flat()) if (!known.has(r.id) && r.kind !== 'space' && r.kind !== 'row') candidates.set(r.id, r)
  const parents = [...new Set([...candidates.values()].flatMap((r) => (r.parent ? [r.parent] : [])))]
  const readable = new Set(parents.length ? (await ctx.db.collection('pages').select(['status']).list({ where: { id: { in: parents.slice(0, SIDEBAR_IN) } }, limit: SIDEBAR_IN })).map((p) => p.id) : [])
  return [...candidates.values()].filter((r) => !r.parent || !readable.has(r.parent))
}

export type Sidebar = { nodes: TreeNode[]; views: TreeView[]; company: string | null; own: string | null; admin: boolean }

export async function sidebar(ctx: Ctx, open: string[], at: string | null): Promise<Sidebar> {
  const me = await ctx.access.me()
  const [spaces, chain] = await Promise.all([sidebarRows(ctx, { kind: 'space' }), at ? ctx.db.collection('pages').path(at).then((rows) => rows.map((r) => r.id), () => []) : Promise.resolve([])])
  const known = new Set(spaces.map((r) => r.id))
  const shared = await sharedTops(ctx, me, known)
  for (const r of shared) known.add(r.id)
  const head = chain[0] ?? at
  const top = head && !known.has(head) ? head : null
  const reached = top ? await sidebarRows(ctx, { id: { in: [top] } }) : []
  const roots = [...spaces, ...shared, ...reached]
  const company = spaces.find((r) => r.defaultSpace === true)?.id ?? null
  const own = spaces.find((r) => (r.privateOf ?? []).includes(ctx.user.id))?.id ?? null
  const expanded = [...new Set([...roots.map((r) => r.id), ...chain, ...(at ? [at] : []), ...open.slice(0, SIDEBAR_OPEN)])]
  const first = await childrenOf(ctx, expanded)
  const asked = new Set(expanded)
  const ahead = await childrenOf(ctx, [...new Set(first.map((r) => r.id))].filter((id) => !asked.has(id)))
  const rows = new Map<string, TreeRow>()
  for (const r of [...roots, ...first, ...ahead]) rows.set(r.id, r)
  const nodes = [...rows.values()].map((r) => nodeOf(r, company))
  return { nodes, views: await viewsOf(ctx, nodes.filter((n) => n.kind === 'database').map((n) => n.id)), company, own, admin: me.isAdmin }
}

export const FIND_KINDS = ['page', 'database', 'space'] as const
export type FindKind = (typeof FIND_KINDS)[number]
const KIND_VALUES: Record<FindKind, (string | null)[]> = { page: ['page', null], database: ['database'], space: ['space'] }

export async function findPages(ctx: Ctx, input: { query: string | null; kinds: FindKind[]; limit: number; ids: string[]; slugs: string[] }): Promise<TreeNode[]> {
  const values = [...new Set(input.kinds.flatMap((k) => KIND_VALUES[k]))]
  const where = {
    status: 'active',
    kind: values.length === 1 ? (values[0] ?? null) : { in: values },
    ...(input.ids.length ? { id: { in: input.ids } } : {}),
    ...(input.slugs.length ? { slug: { in: input.slugs } } : {}),
    ...(input.query ? { title: { contains: input.query } } : {}),
  }
  const rows = await ctx.db.collection('pages').select(TREE_FIELDS).list({ where, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: input.limit })
  return rows.map((r) => nodeOf(r, null))
}

const ORPHAN_CHECKS = 50

async function withoutDeletedPlaces(ctx: Ctx, rows: TreeRow[]): Promise<TreeRow[]> {
  const known = new Set(rows.map((r) => r.id))
  const missing = [...new Set(rows.filter((r) => r.kind && r.parent && !known.has(r.parent)).map((r) => r.parent!))].slice(0, ORPHAN_CHECKS)
  const deleted = new Set<string>()
  const parents = missing.length ? await ctx.db.collection('pages').select(['status']).list({ where: { id: { in: missing } }, limit: ORPHAN_CHECKS }) : []
  for (const parent of parents) if (parent.status !== 'active') deleted.add(parent.id)
  if (!deleted.size) return rows
  const hidden = new Set<string>()
  for (let grew = true; grew; ) {
    grew = false
    for (const r of rows) {
      if (hidden.has(r.id) || !r.parent || !(deleted.has(r.parent) || hidden.has(r.parent))) continue
      hidden.add(r.id)
      grew = true
    }
  }
  return rows.filter((r) => !hidden.has(r.id))
}

export async function enter(ctx: Ctx): Promise<{ own: string | null; company: string | null; fresh: boolean }> {
  if ((await ctx.access.me()).isGuest) return { own: null, company: null, fresh: false }
  const own = await privateSpace(ctx)
  let fresh = false
  const company = await companySpace(ctx, () => {
    fresh = true
  })
  return { own: own.id, company: company?.id ?? null, fresh }
}
