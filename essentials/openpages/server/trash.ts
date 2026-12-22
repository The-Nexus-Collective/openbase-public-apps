import type { RecordOf } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import type { pages } from '../openbase.app'
import { forbidden, notFound, refused, sized, spend, stepBudget, trashDays, type Ctx, type Step } from './engine'
import { dropReminders } from './reminders'
import { fullAccess, type Known } from './tree'

const LISTED = 200
const BATCH = 50
const PAGE = 500
const RETRY_MS = 5 * 60_000
const ERASE_PAGES = 10
const ERASE_KEY = 'erase'

type PageRecord = RecordOf<typeof pages>

export type DeletedPage = {
  id: string
  title: string
  icon: string | null
  kind: 'page' | 'space' | 'database' | 'row'
  trashedAt: string
  trashedBy: string | null
  space: { id: string; title: string; private: boolean } | null
  parent: { id: string; title: string } | null
  restorable: boolean
  erasable: boolean
}

export type Deleted = { pages: DeletedPage[]; total: number; people: string[]; spaces: { id: string; title: string; private: boolean }[]; places: { id: string; title: string }[]; days: number; admin: boolean }

async function mayErase(ctx: Ctx, known: Known): Promise<boolean> {
  return known.can.write && (known.me.isAdmin || fullAccess(ctx, known.record, known))
}

function chunks<T>(list: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))
}

async function withAncestors(ctx: Ctx, rows: PageRecord[]): Promise<Map<string, PageRecord>> {
  const col = ctx.db.collection('pages')
  const known = new Map(rows.map((r) => [r.id, r]))
  const missing = (list: PageRecord[]) => [...new Set(list.flatMap((r) => (r.parent && !known.has(r.parent) ? [r.parent] : [])))]
  let wanted = missing(rows)
  while (wanted.length) {
    const found = (await Promise.all(chunks(wanted, BATCH).map((ids) => col.list({ where: { id: { in: ids } }, limit: BATCH })))).flat()
    for (const r of found) known.set(r.id, r)
    wanted = missing(found)
  }
  return known
}

function pathIn(known: Map<string, PageRecord>, r: PageRecord): PageRecord[] {
  const path: PageRecord[] = []
  for (let p = r.parent ? known.get(r.parent) : undefined; p && !path.includes(p); p = p.parent ? known.get(p.parent) : undefined) path.unshift(p)
  return path
}

async function knownOf(ctx: Ctx, rows: PageRecord[]): Promise<Known[]> {
  const col = ctx.db.collection('pages')
  const [known, me, cans] = await Promise.all([withAncestors(ctx, rows), ctx.access.me(), Promise.all(rows.map((r) => col.can(r.id)))])
  return rows.map((r, i) => ({ record: r, can: cans[i]!, me, path: pathIn(known, r) }))
}

export async function deletedPages(ctx: Ctx, filter: { query: string | null; by: string | null; space: string | null; in?: string | null }): Promise<Deleted> {
  const col = ctx.db.collection('pages')
  const rows = await col.list({ where: { status: 'archived', trashedAt: { empty: false } }, orderBy: { field: 'trashedAt', direction: 'desc' }, limit: LISTED })
  const all: DeletedPage[] = []
  const inside = new Map<string, string[]>()
  const places = new Map<string, { id: string; title: string }>()
  const [checks, days, me] = await Promise.all([knownOf(ctx, rows), trashDays(ctx), ctx.access.me()])
  const erasable = await Promise.all(checks.map((k) => k.record.trashRoot === k.record.id && mayErase(ctx, k)))
  for (const [i, r] of rows.entries()) {
    const path = checks[i]!.path
    inside.set(r.id, path.map((p) => p.id))
    for (const p of path) if (p.kind !== 'space') places.set(p.id, { id: p.id, title: p.title })
    const top = path[0]
    const above = path.at(-1)
    all.push({
      id: r.id,
      title: r.title,
      icon: r.icon ?? null,
      kind: r.kind ?? 'page',
      trashedAt: r.trashedAt ?? r.updatedAt,
      trashedBy: r.trashedBy ?? null,
      space: top?.kind === 'space' ? { id: top.id, title: top.title, private: (top.privateOf ?? []).length > 0 } : r.kind === 'space' ? { id: r.id, title: r.title, private: false } : null,
      parent: above ? { id: above.id, title: above.title } : null,
      restorable: checks[i]!.can.write,
      erasable: erasable[i]!,
    })
  }
  if (filter.in && !places.has(filter.in)) {
    const r = await col.get(filter.in)
    if (r) places.set(r.id, { id: r.id, title: r.title })
  }
  const words = filter.query?.trim().toLowerCase() ?? ''
  const pages = all.filter((p) => (!words || p.title.toLowerCase().includes(words)) && (!filter.by || p.trashedBy === filter.by) && (!filter.space || p.space?.id === filter.space) && (!filter.in || (inside.get(p.id) ?? []).includes(filter.in)))
  const people = [...new Set(all.map((p) => p.trashedBy).filter((p): p is string => p !== null))]
  const spaces = [...new Map(all.flatMap((p) => (p.space ? [[p.space.id, p.space] as const] : []))).values()]
  return { pages, total: all.length, people, spaces, places: [...places.values()], days, admin: me.isAdmin }
}

export async function deleteForever(ctx: Ctx, ids: string[]): Promise<{ deleted: string[] }> {
  const wanted = [...new Set(ids)]
  if (!wanted.length || wanted.length > LISTED) throw refused('too_many_pages', `Choose 1 to ${LISTED} pages`)
  const col = ctx.db.collection('pages')
  const found = new Map((await Promise.all(chunks(wanted, BATCH).map((part) => col.list({ where: { id: { in: part } }, limit: BATCH })))).flat().map((r) => [r.id, r]))
  const rows = wanted.map((id) => found.get(id))
  if (rows.some((r) => !r)) throw notFound('Page')
  const present = rows.filter((r): r is PageRecord => r !== undefined)
  if (present.some((r) => r.status !== 'archived' || !r.trashedAt || r.trashRoot !== r.id)) throw refused('not_in_trash', 'Only pages in the trash are deleted forever; delete the page first')
  const allowed = await Promise.all((await knownOf(ctx, present)).map((k) => mayErase(ctx, k)))
  if (allowed.includes(false)) throw forbidden('Only people with full access to a page and workspace admins delete it forever')
  await eraseLater(ctx, RETRY_MS)
  for (const id of wanted) await col.delete(id)
  await eraseLater(ctx, 0)
  return { deleted: wanted }
}

export async function setTrashDays(ctx: Ctx, days: number): Promise<{ days: number }> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins choose how long pages stay in the trash')
  const col = ctx.db.collection('settings')
  const [s] = await col.list({ limit: 1 })
  if (s) await col.update(s.id, { trashDays: days })
  else await col.insert({ trashDays: days })
  return { days }
}

export async function emptyTrash(ctx: Ctx, data: { page?: unknown; trashedAt?: unknown; retry?: unknown; erase?: unknown }): Promise<void> {
  if (data.erase === true || data.retry === true) return erase(ctx)
  if (typeof data.page !== 'string') return
  const r = await ctx.db.collection('pages').get(data.page)
  if (!r || r.status !== 'archived' || r.trashRoot !== r.id || r.trashedAt !== data.trashedAt) return
  await ctx.db.collection('pages').delete(r.id)
  await eraseLater(ctx, 0)
}

async function eraseLater(ctx: Ctx, wait: number): Promise<void> {
  await ctx.timers.set({ trigger: 'dropPublished', key: ERASE_KEY, at: new Date(Date.now() + wait), data: { trash: { erase: true } } })
}

async function erased(ctx: Ctx): Promise<{ roots: string[]; more: boolean }> {
  const rows = await ctx.db.collection('pages').select(['trashRoot', 'trashedAt']).list({ deleted: true, where: { trashedAt: { empty: false } }, orderBy: { field: 'trashedAt', direction: 'asc' }, limit: PAGE })
  const roots = rows.filter((r) => r.trashRoot === r.id).map((r) => r.id)
  return { roots, more: roots.length > 0 && rows.length === PAGE }
}

export async function erase(ctx: Ctx): Promise<void> {
  await eraseLater(ctx, RETRY_MS)
  const step = stepBudget(ctx)
  const { roots, more } = await erased(ctx)
  let failed: unknown = null
  for (const root of roots) {
    try {
      if (!(await eraseTree(ctx, root, step))) return eraseLater(ctx, 0)
    } catch (err) {
      failed ??= err
    }
  }
  if (failed) throw failed
  if (more) return eraseLater(ctx, 0)
  await ctx.timers.cancel({ trigger: 'dropPublished', key: ERASE_KEY })
}

type Inside = { id: string; parent: string }

async function below(ctx: Ctx, root: string): Promise<Inside[]> {
  const order: Inside[] = []
  let level = [root]
  while (level.length) {
    const next: Inside[] = []
    for (let i = 0; i < level.length; i += BATCH) {
      const parents = level.slice(i, i + BATCH)
      for (const deleted of [false, true]) {
        for (let offset = 0; ; offset += PAGE) {
          const rows = await ctx.db.collection('pages').select(['parent']).list({ deleted, where: { parent: { in: parents } }, limit: PAGE, offset })
          next.push(...rows.map((r) => ({ id: r.id, parent: r.parent ?? root })))
          if (rows.length < PAGE) break
        }
      }
    }
    order.push(...next)
    level = next.map((r) => r.id)
  }
  return order
}

function parts(root: string, inside: Inside[], most: number): string[][] {
  const children = new Map<string, string[]>()
  for (const r of inside) children.set(r.parent, [...(children.get(r.parent) ?? []), r.id])
  const size = new Map<string, number>()
  for (const id of [...inside.map((r) => r.id).reverse(), root]) size.set(id, 1 + (children.get(id) ?? []).reduce((n, c) => n + (size.get(c) ?? 0), 0))
  const out: string[][] = []
  const open = [root]
  for (let id = open.pop(); id; id = open.pop()) {
    if ((size.get(id) ?? 0) > most) {
      open.push(...(children.get(id) ?? []))
      continue
    }
    const tree = [id]
    for (let i = 0; i < tree.length; i++) tree.push(...(children.get(tree[i]!) ?? []))
    out.push(tree)
  }
  return out
}

async function eraseTree(ctx: Ctx, root: string, step: Step): Promise<boolean> {
  const col = ctx.db.collection('pages')
  for (;;) {
    const inside = await below(ctx, root)
    if (!(await dropImports(ctx, [root, ...inside.map((r) => r.id)], step))) return false
    const taken: string[][] = []
    let count = 0
    for (const part of parts(root, inside, sized(ctx, ERASE_PAGES, 3))) {
      if (taken.length && count + part.length > step.left) break
      taken.push(part)
      count += part.length
    }
    const ids = taken.flat()
    for (let i = 0; i < ids.length; i += BATCH) await letGo(ctx, ids.slice(i, i + BATCH))
    for (const [top] of taken) {
      if (top !== root) await gone(() => col.delete(top!))
      await gone(() => col.purge(top!))
      if (top === root) return true
      if (Date.now() >= step.until) return false
    }
    step.left -= count - 1
    if (!spend(step)) return false
  }
}

async function each<T extends { id: string }>(list: () => Promise<T[]>, drop: (row: T) => Promise<unknown>): Promise<void> {
  for (;;) {
    const rows = await list()
    for (const r of rows) await gone(() => drop(r))
    if (rows.length < PAGE) return
  }
}

async function gone(run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch (err) {
    if (!(err instanceof OpenBaseError && err.status === 404)) throw err
  }
}

async function dropImports(ctx: Ctx, pages: string[], step: Step): Promise<boolean> {
  const imports = ctx.db.collection('imports')
  const items = ctx.db.collection('importItems')
  for (let i = 0; i < pages.length; i += BATCH) {
    for (const r of await imports.list({ where: { parent: { in: pages.slice(i, i + BATCH) } }, limit: PAGE })) {
      for (;;) {
        const held = await items.select(['import']).list({ where: { import: r.id }, limit: PAGE })
        for (const item of held) {
          await gone(() => items.delete(item.id))
          if (!spend(step)) return false
        }
        if (held.length < PAGE) break
      }
      await gone(() => imports.delete(r.id))
      await gone(() => imports.purge(r.id))
    }
  }
  return true
}

async function letGo(ctx: Ctx, ids: string[]): Promise<void> {
  const on = { page: { in: ids } }
  const db = ctx.db
  await dropReminders(ctx, { in: ids })
  await each(() => db.collection('favorites').list({ where: on, limit: PAGE }), async (r) => (await db.collection('favorites').delete(r.id), db.collection('favorites').purge(r.id)))
  await each(() => db.collection('visits').list({ where: on, limit: PAGE }), async (r) => (await db.collection('visits').delete(r.id), db.collection('visits').purge(r.id)))
  await each(() => db.collection('pageViews').list({ where: on, limit: PAGE }), async (r) => (await db.collection('pageViews').delete(r.id), db.collection('pageViews').purge(r.id)))
  await each(() => db.collection('follows').list({ where: on, limit: PAGE }), async (r) => (await db.collection('follows').delete(r.id), db.collection('follows').purge(r.id)))
  await each(() => db.collection('mentions').list({ where: on, limit: PAGE }), async (r) => (await db.collection('mentions').delete(r.id), db.collection('mentions').purge(r.id)))
  await each(() => db.collection('pdfExports').list({ where: on, limit: PAGE }), async (r) => (await db.collection('pdfExports').delete(r.id), db.collection('pdfExports').purge(r.id)))
  await each(() => db.collection('linkShares').list({ where: on, limit: PAGE }), async (r) => (await db.collection('linkShares').delete(r.id), db.collection('linkShares').purge(r.id)))
  await each(() => db.collection('importItems').list({ where: on, limit: PAGE }), (r) => db.collection('importItems').update(r.id, { page: null }))
}
