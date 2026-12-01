import { OpenBaseError } from '@openbase/app-sdk/server'
import { canWrite, forbidden, notFound, refused, trashDays, pathOf, type Ctx } from './engine'
import { dropReminders } from './reminders'
import { fullAccess } from './tree'

const LISTED = 200
const BATCH = 100
const PAGE = 500
const RETRY_MS = 60 * 60_000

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


async function mayErase(ctx: Ctx, id: string): Promise<boolean> {
  const [r, writable, me] = await Promise.all([ctx.db.collection('pages').get(id), canWrite(ctx, id), ctx.access.me()])
  if (!r || !writable) return false
  return me.isAdmin || fullAccess(ctx, r)
}

export async function deletedPages(ctx: Ctx, filter: { query: string | null; by: string | null; space: string | null; in?: string | null }): Promise<Deleted> {
  const col = ctx.db.collection('pages')
  const rows = await col.list({ where: { status: 'archived', trashedAt: { empty: false } }, orderBy: { field: 'trashedAt', direction: 'desc' }, limit: LISTED })
  const all: DeletedPage[] = []
  const inside = new Map<string, string[]>()
  const places = new Map<string, { id: string; title: string }>()
  const read = await Promise.all(rows.map((r) => Promise.all([pathOf(ctx, r.id), canWrite(ctx, r.id), r.trashRoot === r.id ? mayErase(ctx, r.id) : false])))
  for (const [i, r] of rows.entries()) {
    const [trail, restorable, erasable] = read[i]!
    const path = trail.filter((p) => p.id !== r.id)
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
      restorable,
      erasable,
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
  const [days, me] = await Promise.all([trashDays(ctx), ctx.access.me()])
  return { pages, total: all.length, people, spaces, places: [...places.values()], days, admin: me.isAdmin }
}

export async function deleteForever(ctx: Ctx, ids: string[]): Promise<{ deleted: string[] }> {
  const wanted = [...new Set(ids)]
  if (!wanted.length || wanted.length > LISTED) throw refused('too_many_pages', `Choose 1 to ${LISTED} pages`)
  const col = ctx.db.collection('pages')
  for (const id of wanted) {
    const r = await col.get(id)
    if (!r) throw notFound('Page')
    if (r.status !== 'archived' || !r.trashedAt || r.trashRoot !== r.id) throw refused('not_in_trash', 'Only pages in the trash are deleted forever; delete the page first')
    if (!(await mayErase(ctx, id))) throw forbidden('Only people with full access to a page and workspace admins delete it forever')
  }
  for (const id of wanted) await col.delete(id)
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

export async function emptyTrash(ctx: Ctx, data: { page?: unknown; trashedAt?: unknown; retry?: unknown }): Promise<void> {
  if (typeof data.page !== 'string') return
  if (data.retry === true) return erasePages(ctx, data.page)
  const r = await ctx.db.collection('pages').get(data.page)
  if (!r || r.status !== 'archived' || r.trashRoot !== r.id || r.trashedAt !== data.trashedAt) return
  await ctx.db.collection('pages').delete(r.id)
}

export async function erasing(ctx: Ctx, root: string): Promise<void> {
  try {
    await erasePages(ctx, root)
  } catch (err) {
    await ctx.timers.set({ trigger: 'dropPublished', key: `emptyTrash:${root}`, at: new Date(Date.now() + RETRY_MS), data: { trash: { page: root, retry: true } } })
    throw err
  }
}

async function below(ctx: Ctx, root: string): Promise<string[]> {
  const order: string[] = []
  let level = [root]
  while (level.length) {
    const next: string[] = []
    for (let i = 0; i < level.length; i += BATCH) {
      const parents = level.slice(i, i + BATCH)
      for (let offset = 0; ; offset += PAGE) {
        const rows = await ctx.db.collection('pages').list({ where: { parent: { in: parents } }, limit: PAGE, offset })
        next.push(...rows.map((r) => r.id))
        if (rows.length < PAGE) break
      }
    }
    order.push(...next)
    level = next
  }
  return order.reverse()
}

async function each(list: () => Promise<{ id: string }[]>, drop: (id: string) => Promise<unknown>): Promise<void> {
  for (;;) {
    const rows = await list()
    for (const r of rows) await drop(r.id)
    if (rows.length < PAGE) return
  }
}

async function purged(run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch (err) {
    if (!(err instanceof OpenBaseError && err.status === 404)) throw err
  }
}

async function letGo(ctx: Ctx, ids: string[]): Promise<void> {
  const on = { page: { in: ids } }
  const db = ctx.db
  for (const id of ids) await dropReminders(ctx, id)
  await each(() => db.collection('favorites').list({ where: on, limit: PAGE }), async (id) => (await db.collection('favorites').delete(id), db.collection('favorites').purge(id)))
  await each(() => db.collection('visits').list({ where: on, limit: PAGE }), async (id) => (await db.collection('visits').delete(id), db.collection('visits').purge(id)))
  await each(() => db.collection('pageViews').list({ where: on, limit: PAGE }), async (id) => (await db.collection('pageViews').delete(id), db.collection('pageViews').purge(id)))
  await each(() => db.collection('follows').list({ where: on, limit: PAGE }), async (id) => (await db.collection('follows').delete(id), db.collection('follows').purge(id)))
  await each(() => db.collection('mentions').list({ where: on, limit: PAGE }), async (id) => (await db.collection('mentions').delete(id), db.collection('mentions').purge(id)))
  await each(() => db.collection('pdfExports').list({ where: on, limit: PAGE }), async (id) => (await db.collection('pdfExports').delete(id), db.collection('pdfExports').purge(id)))
  await each(() => db.collection('linkShares').list({ where: on, limit: PAGE }), async (id) => (await db.collection('linkShares').delete(id), db.collection('linkShares').purge(id)))
  await each(
    () => db.collection('imports').list({ where: { parent: { in: ids } }, limit: PAGE }),
    async (id) => {
      await each(() => db.collection('importItems').list({ where: { import: id }, limit: PAGE }), (item) => db.collection('importItems').delete(item))
      await db.collection('imports').delete(id)
      await db.collection('imports').purge(id)
    },
  )
  await each(() => db.collection('importItems').list({ where: on, limit: PAGE }), (id) => db.collection('importItems').update(id, { page: null }))
}

export async function erasePages(ctx: Ctx, root: string): Promise<void> {
  const col = ctx.db.collection('pages')
  const inside = await below(ctx, root)
  for (let i = 0; i < inside.length + 1; i += BATCH) await letGo(ctx, [...inside, root].slice(i, i + BATCH))
  for (const id of inside) {
    await purged(() => col.delete(id))
    await purged(() => col.purge(id))
  }
  await purged(() => col.purge(root))
}
