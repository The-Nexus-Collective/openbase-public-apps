import { editorOf, forbidden, isConflict, notFound, refused, requireChange, type Ctx, type PageState } from './engine'

export const ANALYTICS_SPANS = [30, 90] as const
export type Span = (typeof ANALYTICS_SPANS)[number]

const DAY_MS = 86_400_000
const KEPT_DAYS = 90
const ROWS_PAGE = 500
const ROWS_MAX = 20_000
const PRUNED = 50
const VIEWERS_SHOWN = 50
const EDITORS_SHOWN = 10
const EDITS_READ = 200
const VISITORS_DAYS = 30
const VISITORS_SHOWN = 8
const FRESH_MS = 5 * 60_000

export const fresh = (at: string, now: number) => now - Date.parse(at) < FRESH_MS

export type ViewRow = { person: string; day: string; at: string }
export type Viewer = { person: string; at: string; days: number }
export type Analytics = {
  span: Span
  days: { day: string; viewers: number }[]
  views: number
  viewers: number
  people: Viewer[]
  history: { page: boolean; workspace: boolean; admin: boolean; mine: boolean }
  hidden: number
  editors: Editors
  truncated: boolean
}
export type Editors = { createdBy: string | null; createdAt: string | null; recent: { person: string; at: string }[] }

export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)
const startOf = (day: string) => Date.parse(`${day}T00:00:00.000Z`)

async function workspaceHistory(ctx: Ctx): Promise<boolean> {
  const [s] = await ctx.db.collection('settings').list({ limit: 1 })
  return s?.viewHistory !== false
}

async function pageHistory(ctx: Ctx, page: string): Promise<boolean> {
  return (await ctx.db.collection('pages').get(page))?.viewHistory !== false
}

export type ViewToday = { workspace: boolean; row: { id: string; at: string } | null }

export async function viewToday(ctx: Ctx, page: string, now: number): Promise<ViewToday> {
  const [workspace, [row]] = await Promise.all([workspaceHistory(ctx), ctx.db.collection('pageViews').list({ where: { page, person: ctx.user.id, day: dayOf(now) }, limit: 1 })])
  return { workspace, row: row ? { id: row.id, at: row.at } : null }
}

export async function recordView(ctx: Ctx, page: PageState, on: boolean, today: ViewToday['row'], now: number): Promise<void> {
  if (page.status !== 'active' || !on) return
  const col = ctx.db.collection('pageViews')
  const day = dayOf(now)
  const at = new Date(now).toISOString()
  if (today) {
    if (!fresh(today.at, now)) await col.update(today.id, { at })
    return
  }
  const [made, old] = await Promise.all([
    col.insert({ page: page.id, person: ctx.user.id, day, at }).catch((err: unknown) => {
      if (isConflict(err)) return null
      throw err
    }),
    col.list({ where: { person: ctx.user.id, at: { lt: new Date(startOf(day) - KEPT_DAYS * DAY_MS).toISOString() } }, orderBy: { field: 'at', direction: 'asc' }, limit: PRUNED }),
  ])
  if (made) await Promise.all(old.map((row) => col.delete(row.id)))
}

const PEOPLE_IN = 50

export async function hiddenViewers(ctx: Ctx, people: string[]): Promise<Set<string>> {
  const parts: string[][] = []
  for (let i = 0; i < people.length; i += PEOPLE_IN) parts.push(people.slice(i, i + PEOPLE_IN))
  const lists = await Promise.all(parts.map((part) => ctx.db.collection('viewerSettings').list({ where: { person: { in: part }, hidden: true } as never, limit: PEOPLE_IN })))
  return new Set(lists.flat().map((r) => r.person as string))
}

export async function myViewHistory(ctx: Ctx): Promise<{ shown: boolean }> {
  const [mine] = await ctx.db.collection('viewerSettings').list({ where: { person: ctx.user.id }, limit: 1 })
  return { shown: mine?.hidden !== true }
}

export async function setMyViewHistory(ctx: Ctx, shown: boolean): Promise<{ shown: boolean }> {
  const by = editorOf(ctx)
  if (!by) throw forbidden('Only a person chooses whether their views are shown')
  const col = ctx.db.collection('viewerSettings')
  const [mine] = await col.list({ where: { person: by }, limit: 1 })
  if (mine) await col.update(mine.id, { hidden: !shown })
  else {
    await col.insert({ person: by, hidden: !shown }).catch(async (err: unknown) => {
      if (!isConflict(err)) throw err
      const [raced] = await col.list({ where: { person: by }, limit: 1 })
      if (raced) await col.update(raced.id, { hidden: !shown })
    })
  }
  return { shown }
}

export async function editorsOf(ctx: Ctx, page: string): Promise<Editors> {
  const record = await ctx.db.collection('pages').get(page)
  const rows = await ctx.db.collection('edits').list({ where: { page }, orderBy: { field: 'at', direction: 'desc' }, limit: EDITS_READ })
  const seen = new Map<string, string>()
  for (const r of rows) if (r.by && !seen.has(r.by)) seen.set(r.by, r.at)
  return { createdBy: record?.createdBy ?? null, createdAt: record?.createdAt ?? null, recent: [...seen].slice(0, EDITORS_SHOWN).map(([person, at]) => ({ person, at })) }
}

export function summarize(rows: ViewRow[], span: Span, now: number, shown: boolean, hidden: ReadonlySet<string> = new Set()): Pick<Analytics, 'days' | 'views' | 'viewers' | 'people' | 'hidden'> {
  const today = startOf(dayOf(now))
  const days = Array.from({ length: span }, (_, i) => ({ day: dayOf(today - (span - 1 - i) * DAY_MS), viewers: 0 }))
  const index = new Map(days.map((d, i) => [d.day, i]))
  const people = new Map<string, Viewer>()
  let views = 0
  for (const row of rows) {
    const at = index.get(row.day)
    if (at === undefined) continue
    days[at]!.viewers += 1
    views += 1
    const seen = people.get(row.person)
    if (!seen) people.set(row.person, { person: row.person, at: row.at, days: 1 })
    else people.set(row.person, { person: row.person, at: seen.at > row.at ? seen.at : row.at, days: seen.days + 1 })
  }
  const listed = [...people.values()].filter((p) => !hidden.has(p.person)).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  return { days, views, viewers: people.size, people: shown ? listed.slice(0, VIEWERS_SHOWN) : [], hidden: shown ? people.size - listed.length : 0 }
}

export async function pageAnalytics(ctx: Ctx, page: PageState, span: Span, now = Date.now()): Promise<Analytics> {
  if (!(await ctx.db.collection('pages').can(page.id)).write) throw forbidden('Only someone who may change a page sees how it was viewed')
  const since = new Date(startOf(dayOf(now)) - (span - 1) * DAY_MS).toISOString()
  const rows: ViewRow[] = []
  let truncated = false
  for (let offset = 0; ; offset += ROWS_PAGE) {
    const found = await ctx.db.collection('pageViews').list({ where: { page: page.id, at: { gte: since } }, orderBy: { field: 'at', direction: 'desc' }, limit: ROWS_PAGE, offset })
    rows.push(...found.map((r) => ({ person: r.person as string, day: r.day, at: r.at })))
    if (found.length < ROWS_PAGE) break
    if (rows.length >= ROWS_MAX) {
      truncated = true
      break
    }
  }
  const [workspace, own, me, mine, hidden, editors] = await Promise.all([workspaceHistory(ctx), pageHistory(ctx, page.id), ctx.access.me(), myViewHistory(ctx), hiddenViewers(ctx, [...new Set(rows.map((r) => r.person))]), editorsOf(ctx, page.id)])
  return { span, ...summarize(rows, span, now, workspace && own, hidden), history: { page: own, workspace, admin: me.isAdmin, mine: mine.shown }, editors, truncated }
}

export async function recentVisitors(ctx: Ctx, page: string, now = Date.now()): Promise<{ people: { person: string; at: string }[] }> {
  const since = new Date(startOf(dayOf(now)) - (VISITORS_DAYS - 1) * DAY_MS).toISOString()
  const [record, access, workspace, rows] = await Promise.all([
    ctx.db.collection('pages').get(page),
    ctx.db.collection('pages').can(page),
    workspaceHistory(ctx),
    ctx.db.collection('pageViews').list({ where: { page, at: { gte: since } }, orderBy: { field: 'at', direction: 'desc' }, limit: ROWS_PAGE }),
  ])
  if (!record) throw notFound('Page')
  if (!access.write || !workspace || record.viewHistory === false) return { people: [] }
  const last = new Map<string, string>()
  for (const r of rows) if (r.person !== ctx.user.id && !last.has(r.person as string)) last.set(r.person as string, r.at)
  const hidden = await hiddenViewers(ctx, [...last.keys()])
  return { people: [...last].filter(([person]) => !hidden.has(person)).slice(0, VISITORS_SHOWN).map(([person, at]) => ({ person, at })) }
}

export async function setViewHistory(ctx: Ctx, page: PageState, on: boolean): Promise<{ page: string; on: boolean }> {
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page cannot be changed')
  await requireChange(ctx, page)
  await ctx.db.collection('pages').update(page.id, { viewHistory: on })
  return { page: page.id, on }
}

export async function setWorkspaceViewHistory(ctx: Ctx, on: boolean): Promise<{ on: boolean }> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins turn view history on or off for everyone')
  const col = ctx.db.collection('settings')
  const [s] = await col.list({ limit: 1 })
  if (s) await col.update(s.id, { viewHistory: on })
  else await col.insert({ viewHistory: on })
  return { on }
}
