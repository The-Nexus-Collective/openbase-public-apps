import { forbidden, isConflict, refused, requireChange, type Ctx, type PageState } from './engine'

export const ANALYTICS_SPANS = [30, 90] as const
export type Span = (typeof ANALYTICS_SPANS)[number]

const DAY_MS = 86_400_000
const KEPT_DAYS = 90
const ROWS_PAGE = 500
const ROWS_MAX = 20_000
const PRUNED = 50
const VIEWERS_SHOWN = 50

export type ViewRow = { person: string; day: string; at: string }
export type Viewer = { person: string; at: string; days: number }
export type Analytics = {
  span: Span
  days: { day: string; viewers: number }[]
  views: number
  viewers: number
  people: Viewer[]
  history: { page: boolean; workspace: boolean; admin: boolean }
  truncated: boolean
}

export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)
const startOf = (day: string) => Date.parse(`${day}T00:00:00.000Z`)

async function workspaceHistory(ctx: Ctx): Promise<boolean> {
  const [s] = await ctx.db.collection('settings').list({ limit: 1 })
  return s?.viewHistory !== false
}

async function pageHistory(ctx: Ctx, page: string): Promise<boolean> {
  return (await ctx.db.collection('pages').get(page))?.viewHistory !== false
}

export async function recordView(ctx: Ctx, page: PageState, now = Date.now()): Promise<void> {
  if (page.status !== 'active' || !(await workspaceHistory(ctx)) || !(await pageHistory(ctx, page.id))) return
  const col = ctx.db.collection('pageViews')
  const day = dayOf(now)
  const at = new Date(now).toISOString()
  const [have] = await col.list({ where: { page: page.id, person: ctx.user.id, day }, limit: 1 })
  if (have) {
    await col.update(have.id, { at })
    return
  }
  const made = await col.insert({ page: page.id, person: ctx.user.id, day, at }).catch((err: unknown) => {
    if (isConflict(err)) return null
    throw err
  })
  if (!made) return
  const old = await col.list({ where: { person: ctx.user.id, at: { lt: new Date(startOf(day) - KEPT_DAYS * DAY_MS).toISOString() } }, orderBy: { field: 'at', direction: 'asc' }, limit: PRUNED })
  for (const row of old) await col.delete(row.id)
}

export function summarize(rows: ViewRow[], span: Span, now: number, shown: boolean): Pick<Analytics, 'days' | 'views' | 'viewers' | 'people'> {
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
  const listed = [...people.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  return { days, views, viewers: people.size, people: shown ? listed.slice(0, VIEWERS_SHOWN) : [] }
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
  const [workspace, own, me] = await Promise.all([workspaceHistory(ctx), pageHistory(ctx, page.id), ctx.access.me()])
  return { span, ...summarize(rows, span, now, workspace && own), history: { page: own, workspace, admin: me.isAdmin }, truncated }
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
