import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type { FileRef, RecordOf } from '@openbase/app-sdk'
import app, { type attachments, type PageFont, type PageShow, type pages, type revisions } from '../openbase.app'
import { syncedTargets } from './synced'
import { bodyFits, fitBody, normalizeAlias, parseWikiLinks, REVERT_PREFIX, sha256, slugify, snippetSummary, stripComments } from './wiki'

import type { Envelope } from '../shared/blocks/types'
import { bodyOf, markdownOf, readEnvelope, storeContent } from './content'
import { noteChanges, noteUpdate } from './updates'

export type Ctx = ActionContext<(typeof app)['collections']>

const inFlight = new WeakMap<Ctx, Map<string, Promise<PageRecord[]>>>()

export function pathOf(ctx: Ctx, id: string): Promise<PageRecord[]> {
  const open = inFlight.get(ctx) ?? new Map<string, Promise<PageRecord[]>>()
  inFlight.set(ctx, open)
  const pending = open.get(id) ?? ctx.db.collection('pages').path(id).finally(() => open.delete(id))
  open.set(id, pending)
  return pending.then((chain) => chain.slice())
}
type PageRecord = RecordOf<typeof pages>
type RevisionRecord = RecordOf<typeof revisions>
type AttachmentRecord = RecordOf<typeof attachments>
type RevisionKind = RevisionRecord['kind']
type ActorKind = RevisionRecord['actorKind']

export type PageState = {
  id: string
  slug: string
  title: string
  summary: string
  body: string
  aliases: string[]
  status: 'active' | 'archived'
  summaryBodyLength: number
  version: number
  parent: string | null
  kind: 'page' | 'space' | 'database' | 'row' | null
  privateOf: string[]
  defaultSpace: boolean
  trashRoot: string | null
  content: FileRef | null
  extractedFrom: string | null
  bodyTruncated: boolean
  icon: string | null
  iconImage: string | null
  cover: string | null
  fullWidth: boolean
  smallText: boolean
  font: PageFont
  locked: boolean
  template: boolean
  showBacklinks: PageShow
  showDiscussions: PageShow
  floatingToc: boolean
  inlineComments: boolean
  coverY: number | null
  wiki: boolean
  owner: string | null
}

export function pageState(r: PageRecord): PageState {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    summary: r.summary ?? '',
    body: r.body ?? '',
    aliases: Array.isArray(r.aliases) ? r.aliases.filter((a): a is string => typeof a === 'string') : [],
    status: r.status,
    summaryBodyLength: r.summaryBodyLength ?? 0,
    version: r.version,
    parent: r.parent ?? null,
    kind: r.kind ?? null,
    privateOf: r.privateOf ?? [],
    defaultSpace: r.defaultSpace === true,
    trashRoot: r.trashRoot ?? null,
    content: r.content ?? null,
    extractedFrom: r.extractedFrom ?? null,
    bodyTruncated: r.bodyTruncated === true,
    icon: r.icon ?? null,
    iconImage: r.iconImage ?? null,
    cover: r.cover ?? null,
    fullWidth: r.fullWidth === true,
    smallText: r.smallText === true,
    font: r.font === 'serif' || r.font === 'mono' ? r.font : 'default',
    locked: r.locked === true,
    template: r.template === true,
    showBacklinks: r.showBacklinks ?? 'popover',
    showDiscussions: r.showDiscussions ?? 'expanded',
    floatingToc: r.floatingToc !== false,
    inlineComments: r.inlineComments !== false,
    coverY: typeof r.coverY === 'number' ? r.coverY : null,
    wiki: r.wiki === true,
    owner: r.owner ?? null,
  }
}

export const isConflict = (err: unknown) => err instanceof OpenBaseError && err.status === 409
const conflictOn = (err: unknown, field: string) => err instanceof OpenBaseError && (err.issues ?? []).some((i) => i.startsWith('unique:') && i.includes(field))

export const notFound = (what: string) => new OpenBaseError(404, 'not_found', `${what} not found`)
export const refused = (code: string, message: string) => new OpenBaseError(409, 'conflict', message, [code])

export const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)

export const blankPage = (title: string, slug: string) => ({
  title,
  slug,
  summary: '',
  body: '',
  aliases: [title],
  status: 'active' as const,
  summaryBodyLength: 0,
  membersView: false,
  membersEdit: false,
  adminManaged: false,
})

export const editorOf = (ctx: Ctx): string | null => (ctx.user.app || ctx.user.customer || ctx.user.role === 'visitor' ? null : ctx.user.id)

export async function syncRow(ctx: Ctx, r: PageRecord): Promise<void> {
  if (r.kind !== 'row') return
  const [[cell], now] = await Promise.all([ctx.db.collection('cells').list({ where: { page: r.id }, limit: 1 }), ctx.db.collection('pages').get(r.id)])
  if (!cell || !now) return
  const touched = cell.title !== now.title || (cell.icon ?? null) !== (now.icon ?? null)
  const editor = touched ? editorOf(ctx) : null
  await ctx.db.collection('cells').update(cell.id, { title: now.title, icon: now.icon ?? null, status: now.status, position: now.position ?? 0, template: now.template === true ? true : null, ...(editor ? { editedBy: editor } : {}) })
}

export const slugsFor = (base: string) => [base, ...Array.from({ length: 3 }, () => `${base.slice(0, 75)}-${crypto.randomUUID().slice(0, 4)}`)]

export async function inOrder<T extends readonly unknown[] | []>(calls: T): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  const settled = await Promise.allSettled(calls)
  for (const s of settled) if (s.status === 'rejected') throw s.reason
  return settled.map((s) => (s as PromiseFulfilledResult<unknown>).value) as { -readonly [K in keyof T]: Awaited<T[K]> }
}

export async function canWrite(ctx: Ctx, id: string): Promise<boolean> {
  return (await ctx.db.collection('pages').can(id)).write
}

export async function requireSpaceAdmin(ctx: Ctx, page: PageState): Promise<void> {
  if (page.kind !== 'space' || page.privateOf.length > 0) return
  const [me, [owner]] = await Promise.all([ctx.access.me(), ctx.db.collection('spaceMembers').list({ where: { space: page.id, person: ctx.user.id, role: 'owner' }, limit: 1 })])
  if (!me.isAdmin && !owner) throw forbidden('Only workspace admins and owners of the space manage it')
}

export async function requireChange(ctx: Ctx, page: PageState): Promise<void> {
  await inOrder([
    canWrite(ctx, page.id).then((ok) => {
      if (!ok) throw forbidden('You may not change this page')
    }),
    requireSpaceAdmin(ctx, page),
  ])
}

export function requireUnlocked(page: PageState): void {
  if (page.locked) throw refused('page_locked', 'The page is locked; unlock it to change it')
}

export type Root = { id: string; kind: 'shared' | 'private' | 'partial' }

export async function rootOf(ctx: Ctx, page: PageState): Promise<Root> {
  return rootAbove(page, await pathOf(ctx, page.id))
}

export function rootAbove(page: PageState, path: PageRecord[]): Root {
  const [first] = path
  const top = first ? pageState(first) : page
  if (top.kind === 'space') return { id: top.id, kind: top.privateOf.length ? 'private' : 'shared' }
  return { id: top.id, kind: top.kind === null && !top.parent ? 'shared' : 'partial' }
}

// ---------------------------------------------------------------------------
// Pages and revisions
// ---------------------------------------------------------------------------

export async function pageById(ctx: Ctx, id: string): Promise<PageState | null> {
  const r = await ctx.db.collection('pages').get(id)
  return r ? pageState(r) : null
}

const IDS_IN = 50

export async function recordsByIds(ctx: Ctx, ids: readonly string[]): Promise<Map<string, PageRecord>> {
  const wanted = [...new Set(ids)]
  const parts = Array.from({ length: Math.ceil(wanted.length / IDS_IN) }, (_, i) => wanted.slice(i * IDS_IN, (i + 1) * IDS_IN))
  const found = await Promise.all(parts.map((part) => ctx.db.collection('pages').list({ where: { id: { in: part } }, limit: IDS_IN })))
  return new Map(found.flat().map((r) => [r.id, r]))
}

export async function pagesByIds(ctx: Ctx, ids: readonly string[]): Promise<(PageState | null)[]> {
  const found = await recordsByIds(ctx, ids)
  return ids.map((id) => {
    const r = found.get(id)
    return r ? pageState(r) : null
  })
}

export async function pageBySlug(ctx: Ctx, slug: string): Promise<PageState | null> {
  if (!slug) return null
  const [r] = await ctx.db.collection('pages').list({ where: { slug }, limit: 1 })
  return r ? pageState(r) : null
}

export function cleanSlug(raw: string): string {
  return slugify(raw.replace(/\.md$/, '').replace(/^pages\//, ''))
}

export type RevisionArgs = { kind: RevisionKind; actorKind: ActorKind; actor: string | null; changeSummary: string }

/**
 * Keeps the page as it was before a change; every revision can be restored.
 * Revision 0 is the creation; every later one is numbered by the page
 * version the change replaced, which no other change can replace too.
 */
export async function snapshot(ctx: Ctx, page: PageState, number: number, args: RevisionArgs): Promise<void> {
  await ctx.db.collection('revisions').insert({
    page: page.id,
    number,
    kind: args.kind,
    actorKind: args.actorKind,
    actor: args.actor,
    title: page.title,
    summary: page.summary,
    body: fitBody(page.body),
    contentBefore: page.content?.id ?? null,
    changeSummary: args.changeSummary.slice(0, 500),
  })
}

/** The links collection mirrors the [[slug]] links of active pages. */
const linkTargets = (body: string, active: boolean) => new Set(active ? [...parseWikiLinks(body).map((l) => l.slug), ...syncedTargets(body)] : [])

const asStored = (page: PageState) => !page.bodyTruncated && (!page.content || page.content.id === page.extractedFrom)

export function linksChanged(before: PageState, after: PageState): boolean {
  if (!asStored(before) || !asStored(after)) return true
  const was = linkTargets(before.body, before.status === 'active')
  const now = linkTargets(after.body, after.status === 'active')
  return was.size !== now.size || [...now].some((t) => !was.has(t))
}

const ATOMIC_MAX = 100

async function syncLinks(ctx: Ctx, pageId: string, body: string, active: boolean, again = true): Promise<void> {
  const want = linkTargets(body, active)
  const have = await ctx.db.collection('links').list({ where: { page: pageId }, limit: 500 })
  const operations = [
    ...have.filter((link) => !want.delete(link.target)).map((link) => ({ op: 'delete' as const, collection: 'links' as const, id: link.id, expectedVersion: link.version })),
    ...[...want].map((target) => ({ op: 'insert' as const, collection: 'links' as const, data: { page: pageId, target } })),
  ]
  try {
    for (let at = 0; at < operations.length; at += ATOMIC_MAX) await ctx.db.atomic({ operations: operations.slice(at, at + ATOMIC_MAX) })
  } catch (err) {
    if (!again || !isConflict(err)) throw err
    await syncLinks(ctx, pageId, body, active, false)
  }
}

const WRITES_AT_ONCE = 5

export async function fewAtOnce<T, R>(items: readonly T[], write: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let at = 0; at < items.length; at += WRITES_AT_ONCE) out.push(...(await Promise.all(items.slice(at, at + WRITES_AT_ONCE).map((item, i) => write(item, at + i)))))
  return out
}

type PagePatch = Partial<Pick<PageState, 'title' | 'summary' | 'body' | 'aliases' | 'status' | 'summaryBodyLength' | 'trashRoot' | 'parent'>> & { trashedAt?: string | null; trashedBy?: string | null; position?: number; envelope?: Envelope }

export async function hydrate(ctx: Ctx, page: PageState): Promise<PageState> {
  if (!page.content || (page.content.id === page.extractedFrom && !page.bodyTruncated)) return page
  const envelope = await readEnvelope(ctx.files, page.content.id)
  return envelope ? { ...page, body: markdownOf(envelope) } : page
}

/** Writes over exactly the state `page` holds; a page someone changed meanwhile answers 409. */
async function writePage(ctx: Ctx, page: PageState, patch: PagePatch): Promise<PageState> {
  const { envelope, ...fields } = patch
  const said = envelope ? { envelope } : fields.body !== undefined ? { body: fields.body } : null
  const stored = said ? await storeContent(ctx.files, fields.title ?? page.title, await readEnvelope(ctx.files, page.content?.id), said) : {}
  const record = await ctx.db.collection('pages').update(page.id, { ...fields, ...stored }, { expectedVersion: page.version })
  const updated = pageState(record)
  await Promise.all([syncRow(ctx, record), (said || patch.status !== undefined) && linksChanged(page, updated) ? syncLinks(ctx, updated.id, updated.body, updated.status === 'active') : null])
  return updated
}

/** A page from before content files gets one written from its body; the text stays as it is. */
export function emptyEnvelope(): Envelope {
  return { v: 1, blocks: [{ id: crypto.randomUUID(), type: 'paragraph', props: {}, content: [], children: [] }], provenance: {} }
}

export async function ensureContent(ctx: Ctx, page: PageState): Promise<PageState> {
  if (page.content) return page
  try {
    return await writePage(ctx, page, page.body.trim() ? { body: page.body } : { envelope: emptyEnvelope() })
  } catch (err) {
    if (!isConflict(err)) throw err
    return (await pageById(ctx, page.id)) ?? page
  }
}

/** A change and its revision, written over the state it was computed from, then kept as that state's revision. */
export async function commit(ctx: Ctx, page: PageState, patch: PagePatch, revision: RevisionArgs): Promise<{ page: PageState; revision: number }> {
  await requireSpaceAdmin(ctx, page)
  const updated = await writePage(ctx, page, patch)
  await Promise.all([snapshot(ctx, page, page.version, revision), revision.kind === 'manual_edit' && revision.actorKind === 'user' ? noteChanges(ctx, page, updated, revision.actor) : null])
  return { page: updated, revision: page.version }
}

export async function companySpace(ctx: Ctx, made: () => void = () => {}): Promise<PageState | null> {
  const col = ctx.db.collection('pages')
  const find = async () => {
    const [r] = await col.list({ where: { defaultSpace: true }, limit: 1 })
    return r ? pageState(r) : null
  }
  const found = await find()
  if (found) return found
  for (const slug of ['company', `company-${crypto.randomUUID().slice(0, 8)}`]) {
    try {
      const created = pageState(await col.insert({ ...blankPage('Company', slug), kind: 'space', position: 0, defaultSpace: true, membersEdit: true, adminManaged: true }))
      await snapshot(ctx, created, 0, { kind: 'create', actorKind: 'system', actor: null, changeSummary: 'Created the space of the workspace' })
      made()
      return created
    } catch (err) {
      if (!isConflict(err)) throw err
      const raced = await find()
      if (raced) return raced
      if (conflictOn(err, 'defaultSpace')) return null
    }
  }
  return null
}

export async function privateSlug(person: string): Promise<string> {
  return `private_${(await sha256(person)).slice(0, 24)}`
}

export async function privateSpace(ctx: Ctx): Promise<PageState> {
  const col = ctx.db.collection('pages')
  const slug = await privateSlug(ctx.user.id)
  const find = async () => {
    const [r] = await col.list({ where: { slug }, limit: 1 })
    return r && r.kind === 'space' && (r.privateOf ?? []).includes(ctx.user.id) ? pageState(r) : null
  }
  const found = await find()
  if (found) return found
  try {
    const created = pageState(await col.insert({ ...blankPage('Private', slug), kind: 'space', position: 0, privateOf: [ctx.user.id] }))
    await snapshot(ctx, created, 0, { kind: 'create', actorKind: 'system', actor: null, changeSummary: 'Created the private space' })
    return created
  } catch (err) {
    if (!isConflict(err)) throw err
    const raced = await find()
    if (!raced) throw err
    return raced
  }
}

export const TRASH_DAYS = 30
const DAY_MS = 86_400_000
const MOVE_MAX = 500
const STEP_MS = 40_000
const STEP_WRITES = 150

export const sized = (ctx: Ctx, size: number, inTests: number): number => (ctx.env.startsWith('test-') ? inTests : size)

export type Step = { left: number; until: number }

export const stepBudget = (ctx: Ctx): Step => ({ left: sized(ctx, STEP_WRITES, 12), until: Date.now() + STEP_MS })

const cascadeStep = (ctx: Ctx): Step => ({ left: sized(ctx, STEP_WRITES, 4), until: Date.now() + STEP_MS })

export function spend(step: Step): boolean {
  step.left -= 1
  return step.left > 0 && Date.now() < step.until
}

export type Cascade = { op: 'trash' | 'restore'; root: string; page: string; revision: RevisionArgs; at?: string | null; skip?: number }

export async function continueLater(ctx: Ctx, key: string, data: Record<string, unknown>): Promise<void> {
  await ctx.timers.set({ trigger: 'continueWork', key, at: new Date(), data })
}

const BELOW_AT_ONCE = 20

async function below(ctx: Ctx, rootId: string, max: number, status: 'active' | 'archived' = 'active'): Promise<{ pages: PageState[]; levels: number }> {
  const pages: PageState[] = []
  let levels = 0
  let level = [rootId]
  while (level.length) {
    const next: string[] = []
    for (let i = 0; i < level.length; i += BELOW_AT_ONCE) {
      const lists = await Promise.all(level.slice(i, i + BELOW_AT_ONCE).map((id) => ctx.db.collection('pages').list({ where: { parent: id, status, kind: { in: ['page', 'space', 'database', null] } }, limit: 500 })))
      for (const r of lists.flat()) {
        pages.push(pageState(r))
        next.push(r.id)
      }
      if (pages.length > max) throw refused('too_many_pages', `More than ${max} pages sit below this one; take parts of it first`)
    }
    if (next.length) levels += 1
    level = next
  }
  return { pages, levels }
}

export async function levelsBelow(ctx: Ctx, id: string, status: 'active' | 'archived' = 'active'): Promise<number> {
  return (await below(ctx, id, MOVE_MAX, status)).levels
}

const WALK_IN = 50
const CHILDREN_READ = 500
const WATCH_MS = 150_000

const open = (step: Step): boolean => step.left > 0 && Date.now() < step.until

async function watchWork(ctx: Ctx, key: string, data: Record<string, unknown>): Promise<void> {
  await ctx.timers.set({ trigger: 'continueWork', key, at: new Date(Date.now() + WATCH_MS), data })
}

async function trashBelow(ctx: Ctx, work: Cascade, step: Step, watch: () => Promise<void>): Promise<Cascade | null> {
  const { root, revision } = work
  const col = ctx.db.collection('pages')
  const lead = await col.get(root)
  if (!lead || lead.status !== 'archived' || lead.trashRoot !== root) return null
  const patch = { status: 'archived' as const, trashRoot: root }
  let at = work.at ?? null
  let skip = work.skip ?? 0
  while (open(step)) {
    const parents = at === null ? [lead] : await col.select(['status']).list({ where: { trashRoot: root, status: 'archived', updatedAt: { gte: at } }, orderBy: { field: 'updatedAt', direction: 'asc' }, limit: sized(ctx, WALK_IN, 2), offset: skip })
    if (!parents.length) return null
    for (;;) {
      if (!open(step)) return { ...work, at, skip }
      const children = await col.list({ where: { parent: { in: parents.map((p) => p.id) }, status: 'active' }, limit: CHILDREN_READ })
      for (const r of children) {
        await watch()
        await commit(ctx, pageState(r), patch, revision)
        if (!spend(step)) return { ...work, at, skip }
      }
      if (children.length < CHILDREN_READ) break
    }
    const last = parents[parents.length - 1]!.updatedAt
    skip = last === at ? skip + parents.length : parents.filter((p) => p.updatedAt === last).length
    at = last
  }
  return { ...work, at, skip }
}

async function restoreBelow(ctx: Ctx, root: string, page: string, revision: RevisionArgs, step: Step, watch: () => Promise<void>): Promise<boolean> {
  const lead = await pageById(ctx, root)
  if (!lead || lead.status !== 'active') return true
  const patch = { status: 'active' as const, trashRoot: null, trashedAt: null }
  for (;;) {
    const batch = (await ctx.db.collection('pages').list({ where: { trashRoot: root, status: 'archived' }, limit: 500 })).filter((r) => r.id !== page)
    for (const r of batch) {
      await watch()
      await commit(ctx, pageState(r), patch, revision)
      if (!spend(step)) return false
    }
    if (batch.length < 499) return true
  }
}

export async function cascade(ctx: Ctx, work: Cascade, step: Step = cascadeStep(ctx)): Promise<boolean> {
  const key = `cascade:${work.root}`
  let watched = false
  const watch = async () => {
    if (watched) return
    watched = true
    await watchWork(ctx, key, { cascade: work })
  }
  const left = work.op === 'trash' ? await trashBelow(ctx, work, step, watch) : (await restoreBelow(ctx, work.root, work.page, work.revision, step, watch)) ? null : work
  if (left) await continueLater(ctx, key, { cascade: left })
  else if (watched) await ctx.timers.cancel({ trigger: 'continueWork', key })
  return !left
}

export async function trashPage(ctx: Ctx, page: PageState, revision: RevisionArgs, step?: Step): Promise<{ page: PageState; revision: number }> {
  if (page.status !== 'active') throw refused('already_archived', 'The page is already archived')
  if (page.kind === 'space' && (page.defaultSpace || page.privateOf.length > 0)) throw refused('space_kept', 'This space cannot be deleted')
  await requireChange(ctx, page)
  const trashedAt = new Date().toISOString()
  const done = await commit(ctx, page, { status: 'archived', trashRoot: page.id, trashedAt, trashedBy: editorOf(ctx) }, revision)
  const [, days] = await Promise.all([cascade(ctx, { op: 'trash', root: page.id, page: page.id, revision: { ...revision, changeSummary: `Deleted with "${page.title}"`.slice(0, 500) } }, step), trashDays(ctx)])
  await ctx.timers.set({ trigger: 'dropPublished', key: `emptyTrash:${page.id}`, at: new Date(Date.parse(trashedAt) + days * DAY_MS), data: { trash: { page: page.id, trashedAt } } })
  return done
}

export type Emptying = { space: string }

export async function emptySpace(ctx: Ctx, space: PageState, step: Step = cascadeStep(ctx)): Promise<number> {
  if (space.kind !== 'space') throw refused('not_a_space', 'Only a space is emptied')
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins empty a space')
  const top = await ctx.db.collection('pages').list({ where: { parent: space.id, status: 'active' }, limit: sized(ctx, WALK_IN, 2) })
  const revision: RevisionArgs = { kind: 'retract', actorKind: 'user', actor: ctx.user.id, changeSummary: `Deleted when "${space.title}" was emptied`.slice(0, 500) }
  let trashed = 0
  for (const r of top) {
    if (!open(step)) break
    await trashPage(ctx, pageState(r), revision, step)
    trashed += 1
    spend(step)
  }
  if (top.length) await continueLater(ctx, `emptySpace:${space.id}`, { emptying: { space: space.id } })
  return trashed
}

export async function continueEmptying(ctx: Ctx, work: Emptying): Promise<void> {
  const space = await pageById(ctx, work.space)
  if (space && space.status === 'active') await emptySpace(ctx, space)
}

export async function trashDays(ctx: Ctx): Promise<number> {
  const [s] = await ctx.db.collection('settings').list({ limit: 1 })
  return s?.trashDays ?? TRASH_DAYS
}

export async function restorePage(ctx: Ctx, page: PageState, revision: RevisionArgs, place: { parent: string; position: number } | null = null): Promise<PageState> {
  if (page.status === 'active') throw refused('not_archived', 'The page is not archived')
  await requireChange(ctx, page)
  const parent = place ? null : page.parent ? await pageById(ctx, page.parent) : null
  if (parent && parent.status !== 'active') throw refused('parent_archived', 'The page it sits in is archived; restore that one first')
  const patch = { status: 'active' as const, trashRoot: null, trashedAt: null, trashedBy: null, ...place }
  const { page: restored } = await commit(ctx, page, patch, revision)
  const root = page.trashRoot
  if (!root) return restored
  await cascade(ctx, { op: 'restore', root, page: page.id, revision: { ...revision, changeSummary: `Restored with "${page.title}"`.slice(0, 500) } })
  return restored
}

// ---------------------------------------------------------------------------
// People changing pages
// ---------------------------------------------------------------------------

export async function editPage(ctx: Ctx, page: PageState, input: { title?: string | null; summary?: string | null; body: string }): Promise<PageState> {
  await requireChange(ctx, page)
  requireUnlocked(page)
  const title = input.title?.trim() || page.title
  const body = input.body.trim()
  if (!bodyFits(body)) throw refused('page_too_long', 'The page is too long for one page; move part of it to another page')
  const own = input.summary?.trim() ?? ''
  // A summary the person wrote stays until the body grows; a snippet is replaced on the next change.
  const patch = { title, body, summary: own || snippetSummary(body, title), summaryBodyLength: own ? body.length : 0 }
  return (await commit(ctx, page, patch, { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, changeSummary: 'Edited' })).page
}

export async function renamePage(ctx: Ctx, page: PageState, title: string, also: () => Promise<void> | null = () => null): Promise<PageState> {
  if (page.status !== 'active') throw refused('page_archived', 'An archived page cannot be renamed')
  await inOrder([also(), requireChange(ctx, page)])
  requireUnlocked(page)
  return (await commit(ctx, page, { title }, { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, changeSummary: `Renamed from "${page.title}"` })).page
}

export async function archivePage(ctx: Ctx, page: PageState): Promise<PageState> {
  return (await trashPage(ctx, page, { kind: 'retract', actorKind: 'user', actor: ctx.user.id, changeSummary: 'Page deleted by user' })).page
}

/**
 * Restores the state a revision kept, as a new revision. Going back to the
 * creation (revision 0) archives the page.
 */
export async function revertPage(ctx: Ctx, page: PageState, number: number): Promise<{ archived: boolean; revision: number }> {
  if (page.status !== 'active') throw refused('page_archived', 'An archived page cannot be reverted')
  await requireChange(ctx, page)
  requireUnlocked(page)
  const [target] = await ctx.db.collection('revisions').list({ where: { page: page.id, number }, limit: 1 })
  if (!target) throw notFound('Revision')
  if (target.number === 0 && target.kind === 'create') {
    const { revision } = await trashPage(ctx, page, { kind: 'retract', actorKind: 'user', actor: ctx.user.id, changeSummary: `${REVERT_PREFIX}0 (archive)` })
    return { archived: true, revision }
  }
  const before = await readEnvelope(ctx.files, target.contentBefore)
  const { revision } = await commit(
    ctx,
    page,
    { title: target.title, summary: target.summary ?? '', ...(before ? { envelope: before } : { body: target.body ?? '' }) },
    { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, changeSummary: `${REVERT_PREFIX}${target.number}` },
  )
  return { archived: false, revision }
}

const EXTRACT_TRIES = 3

export async function extract(ctx: Ctx, pageId: string, by: string | null = null): Promise<'done' | 'in_sync' | 'unreadable' | 'gone'> {
  for (let attempt = 0; ; attempt++) {
    const page = await pageById(ctx, pageId)
    if (!page) return 'gone'
    if (!page.content || page.content.id === page.extractedFrom) return 'in_sync'
    const envelope = await readEnvelope(ctx.files, page.content.id)
    const derived = envelope ? bodyOf(envelope) : null
    const summary = derived && page.summaryBodyLength === 0 ? { summary: snippetSummary(derived.body, page.title) } : {}
    try {
      await ctx.db.collection('pages').update(page.id, { ...derived, ...summary, extractedFrom: page.content.id }, { expectedVersion: page.version })
    } catch (err) {
      if (isConflict(err) && attempt < EXTRACT_TRIES) continue
      if (!derived || !(err instanceof OpenBaseError && err.status === 413)) throw err
      await ctx.db.collection('pages').update(page.id, { extractedFrom: page.content.id, bodyTruncated: true }, { expectedVersion: page.version })
      return 'unreadable'
    }
    if (derived) await syncLinks(ctx, page.id, derived.body, page.status === 'active')
    if (derived && derived.body !== page.body) await noteUpdate(ctx, page, { by, kind: 'text', before: page.body, after: derived.body, file: page.content.id })
    return derived ? 'done' : 'unreadable'
  }
}

/** A page named by id, slug, title or another name of it. */
export async function findPage(ctx: Ctx, by: { page?: string | null; title?: string | null }): Promise<PageState | null> {
  if (by.page) return pageById(ctx, by.page)
  const title = by.title?.trim()
  if (!title) return null
  const bySlug = await pageBySlug(ctx, cleanSlug(title))
  if (bySlug) return bySlug
  const wanted = normalizeAlias(title)
  const active = await ctx.db.collection('pages').list({ where: { status: 'active' }, limit: 500 })
  const hit = active.find((r) => normalizeAlias(r.title) === wanted) ?? active.find((r) => pageState(r).aliases.some((a) => normalizeAlias(a) === wanted))
  return hit ? pageState(hit) : null
}

const IMPORT_MAX_CHARS = 60_000

export async function readDriveText(ctx: Ctx, file: string): Promise<{ name: string; text: string }> {
  let part = await ctx.drive.readText(file, { maxChars: IMPORT_MAX_CHARS })
  const name = part.file.name
  if (part.status !== 'ready') throw refused(`text_${part.status}`, `The text of ${name} cannot be read yet (${part.status})`)
  let text = part.text
  while (part.status === 'ready' && part.next !== undefined && text.length <= IMPORT_MAX_CHARS) {
    part = await ctx.drive.readText(file, { from: part.next, maxChars: IMPORT_MAX_CHARS - text.length + 1 })
    if (part.status !== 'ready') throw refused(`text_${part.status}`, `The rest of the text of ${name} cannot be read yet (${part.status})`)
    text += part.text
  }
  return { name, text }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export type Backlink = { id: string; slug: string; title: string }

export async function backlinks(ctx: Ctx, slug: string, exclude?: string): Promise<Backlink[]> {
  const rows = await ctx.db.collection('links').list({ where: { target: slug }, limit: 200 })
  const ids = [...new Set(rows.map((r) => r.page))].filter((id) => id !== exclude)
  const parts = Array.from({ length: Math.ceil(ids.length / IDS_IN) }, (_, i) => ids.slice(i * IDS_IN, (i + 1) * IDS_IN))
  const pages = (await Promise.all(parts.map((part) => ctx.db.collection('pages').select(['slug', 'title', 'status']).list({ where: { id: { in: part } }, limit: IDS_IN })))).flat()
  const out = pages.filter((page) => page.status === 'active').map((page) => ({ id: page.id, slug: page.slug, title: page.title }))
  return out.sort((a, b) => a.title.localeCompare(b.title)).slice(0, 50)
}

const SLUGS_AT_ONCE = 50

export type LinkedPage = { id: string; title: string; status: 'active' | 'archived'; icon: string | null }

export async function linkedPages(ctx: Ctx, body: string): Promise<Record<string, LinkedPage>> {
  return pagesBySlugs(ctx, parseWikiLinks(body).map((l) => l.slug))
}

export async function pagesBySlugs(ctx: Ctx, given: string[]): Promise<Record<string, LinkedPage>> {
  const slugs = [...new Set(given)].slice(0, 100)
  const parts = Array.from({ length: Math.ceil(slugs.length / SLUGS_AT_ONCE) }, (_, i) => slugs.slice(i * SLUGS_AT_ONCE, (i + 1) * SLUGS_AT_ONCE))
  const found = new Map((await Promise.all(parts.map((part) => ctx.db.collection('pages').select(['slug', 'title', 'status', 'icon']).list({ where: { slug: { in: part } }, limit: SLUGS_AT_ONCE })))).flat().map((r) => [r.slug, r]))
  const out: Record<string, LinkedPage> = {}
  for (const slug of slugs) {
    const r = found.get(slug)
    if (r) out[slug] = { id: r.id, title: r.title, status: r.status, icon: r.icon ?? null }
  }
  return out
}

export async function assetsOf(ctx: Ctx, pageId: string): Promise<FileRef[]> {
  return (await assetRecords(ctx, pageId)).map((a) => a.file)
}

const ASSETS_LISTED = 500

export async function assetRecords(ctx: Ctx, pageId: string) {
  return ctx.db.collection('assets').list({ where: { page: pageId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: ASSETS_LISTED })
}

export type PageLook = { icon: string | null; iconImage: FileRef | null; cover: FileRef | null; coverY: number | null }

type AssetRecord = Awaited<ReturnType<typeof assetRecords>>[number]

export async function lookOf(ctx: Ctx, page: PageState, listed: AssetRecord[] | null = null): Promise<PageLook> {
  const wanted = [...new Set([page.iconImage, page.cover].filter((id): id is string => Boolean(id)))]
  const files = new Map<string, FileRef>()
  const known = new Map((listed ?? []).map((a) => [a.id, a]))
  const whole = listed !== null && listed.length < ASSETS_LISTED
  await Promise.all(
    wanted.map(async (id) => {
      const asset = known.get(id) ?? (whole ? null : await ctx.db.collection('assets').get(id))
      if (asset?.page === page.id) files.set(id, asset.file)
    }),
  )
  return { icon: page.icon, iconImage: page.iconImage ? (files.get(page.iconImage) ?? null) : null, cover: page.cover ? (files.get(page.cover) ?? null) : null, coverY: page.coverY }
}

export async function attachmentsOf(ctx: Ctx, pageId: string, limit = 100): Promise<AttachmentRecord[]> {
  return ctx.db.collection('attachments').list({ where: { page: pageId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit })
}

/** The page as the assistant reads it: provenance comments removed, links left as [[slug]]. */
export function pageMarkdown(page: PageState): string {
  return [`# ${page.title}`, '', page.summary, '', stripComments(page.body)].filter(Boolean).join('\n')
}
