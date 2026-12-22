import type { RecordOf } from '@openbase/app-sdk'
import type { pages } from '../openbase.app'
import { exportOne, Folder, type Exported } from './exporting'
import { continueLater, forbidden, pageState, sized, type Ctx } from './engine'

export const WORKSPACE_EXPORT_MAX = 5_000
const LIST_AT_ONCE = 500
const STEP_PAGES = 40
const STEP_PAGES_IN_TESTS = 10
const MAX_IN_TESTS = 30
const PARTS_MAX = 200

export type PlannedPage = { id: string; slug: string; path: string }
export type ExportPlan = { pages: PlannedPage[]; cut: boolean }
export type Exporting = { id: string }
export type WorkspaceExport = { id: string; status: 'running' | 'done' | 'failed'; done: number; total: number; cut: boolean; error: string | null; parts: string[]; at: string }

type PageRow = RecordOf<typeof pages>
type PlanRow = Pick<PageRow, 'id' | 'slug' | 'title'> & { parent?: string | null; kind?: PageRow['kind'] | null; template?: boolean | null; noExport?: boolean | null }

export function planExport(rows: PlanRow[], max = WORKSPACE_EXPORT_MAX): ExportPlan {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const below = new Map<string, PlanRow[]>()
  const top: PlanRow[] = []
  for (const r of rows) {
    if (r.kind === 'row' && r.template === true) continue
    const parent = r.parent && byId.has(r.parent) ? r.parent : null
    if (parent) below.set(parent, [...(below.get(parent) ?? []), r])
    else top.push(r)
  }
  const folders = new Map<string, Folder>()
  const folderOf = (path: string) => {
    const f = folders.get(path) ?? new Folder()
    folders.set(path, f)
    return f
  }
  const pages: PlannedPage[] = []
  let cut = false
  const queue: { row: PlanRow; folder: string }[] = top.map((row) => ({ row, folder: '' }))
  for (let i = 0; i < queue.length; i++) {
    const { row, folder } = queue[i]!
    if (row.noExport === true) continue
    if (pages.length >= max) {
      cut = true
      break
    }
    const name = folderOf(folder).page(row.title)
    const path = folder ? `${folder}/${name}` : name
    pages.push({ id: row.id, slug: row.slug, path: `${path}.md` })
    for (const child of below.get(row.id) ?? []) queue.push({ row: child, folder: path })
  }
  return { pages, cut }
}

export function foldersOf(plan: PlannedPage[]): (path: string) => Folder {
  const folders = new Map<string, Folder>()
  const folderOf = (path: string) => {
    const f = folders.get(path) ?? new Folder()
    folders.set(path, f)
    return f
  }
  for (const p of plan) {
    const parts = p.path.slice(0, -3).split('/')
    const name = parts.pop()!
    folderOf(parts.join('/')).keep(name)
  }
  return folderOf
}

async function mayExportAll(ctx: Ctx): Promise<void> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins export the whole workspace')
}

function shown(r: { id: string; status: WorkspaceExport['status']; done?: number | null; total?: number | null; cut?: boolean | null; error?: string | null; createdAt: string }, parts: string[]): WorkspaceExport {
  return { id: r.id, status: r.status, done: r.done ?? 0, total: r.total ?? 0, cut: r.cut === true, error: r.error ?? null, parts, at: r.createdAt }
}

export async function startWorkspaceExport(ctx: Ctx): Promise<WorkspaceExport> {
  await mayExportAll(ctx)
  const col = ctx.db.collection('workspaceExports')
  const mine = await col.list({ where: { person: ctx.user.id }, limit: 20 })
  const running = mine.find((r) => r.status === 'running')
  if (running) return shown(running, [])
  for (const old of mine) {
    for (const part of await ctx.db.collection('exportParts').list({ where: { export: old.id }, limit: PARTS_MAX })) await ctx.db.collection('exportParts').delete(part.id)
    await col.delete(old.id)
  }
  const made = await col.insert({ person: ctx.user.id, status: 'running', done: 0, total: 0 })
  await continueLater(ctx, `workspaceExport:${made.id}`, { exporting: { id: made.id } satisfies Exporting })
  return shown(made, [])
}

export async function workspaceExportOf(ctx: Ctx): Promise<WorkspaceExport | null> {
  const [last] = await ctx.db.collection('workspaceExports').list({ where: { person: ctx.user.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 1 })
  if (!last) return null
  const parts = last.status === 'done' ? await ctx.db.collection('exportParts').list({ where: { export: last.id }, orderBy: { field: 'number', direction: 'asc' }, limit: PARTS_MAX }) : []
  return shown(last, parts.flatMap((p) => (p.file ? [p.file.id] : [])))
}

async function allPages(ctx: Ctx): Promise<PlanRow[]> {
  const rows: PlanRow[] = []
  for (let offset = 0; ; offset += LIST_AT_ONCE) {
    const got = await ctx.db.collection('pages').select(['slug', 'title', 'parent', 'kind', 'template', 'noExport']).list({ where: { status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: LIST_AT_ONCE, offset })
    rows.push(...got.map((r) => ({ id: r.id, slug: r.slug, title: r.title, parent: r.parent ?? null, kind: r.kind ?? null, template: r.template ?? null, noExport: r.noExport ?? null })))
    if (got.length < LIST_AT_ONCE || rows.length > WORKSPACE_EXPORT_MAX * 2) return rows
  }
}

async function step(ctx: Ctx, work: Exporting): Promise<void> {
  const col = ctx.db.collection('workspaceExports')
  const held = await col.get(work.id)
  if (!held || held.status !== 'running') return
  if (!held.plan) {
    const plan = planExport(await allPages(ctx), sized(ctx, WORKSPACE_EXPORT_MAX, MAX_IN_TESTS))
    const file = await ctx.files.upload({ collection: 'workspaceExports', field: 'plan', name: 'plan.json', contentType: 'application/json' }, JSON.stringify(plan.pages))
    await col.update(held.id, { plan: file, total: plan.pages.length, cut: plan.cut })
    if (plan.pages.length) await continueLater(ctx, `workspaceExport:${held.id}`, { exporting: work })
    else await col.update(held.id, { status: 'done' })
    return
  }
  const plan = JSON.parse((await ctx.files.readText(held.plan.id)).text) as PlannedPage[]
  const from = held.done ?? 0
  const batch = plan.slice(from, from + sized(ctx, STEP_PAGES, STEP_PAGES_IN_TESTS))
  const at = { folderOf: foldersOf(plan), bySlug: new Map(plan.map((p) => [p.slug, p.path])), fileIds: false }
  const out: Exported = { pages: [], tables: [], files: [] }
  for (const p of batch) {
    const row = await ctx.db.collection('pages').get(p.id)
    if (!row || row.status !== 'active') continue
    await exportOne(ctx, { page: pageState(row), path: p.path, folder: p.path.slice(0, -3) }, at, out)
  }
  const number = Math.floor(from / sized(ctx, STEP_PAGES, STEP_PAGES_IN_TESTS)) + 1
  const file = await ctx.files.upload({ collection: 'exportParts', field: 'file', name: `part-${number}.json`, contentType: 'application/json' }, JSON.stringify(out))
  await ctx.db.collection('exportParts').insert({ export: held.id, person: held.person, number, file })
  const done = from + batch.length
  await col.update(held.id, { done, ...(done >= plan.length ? { status: 'done' as const } : {}) })
  if (done < plan.length) await continueLater(ctx, `workspaceExport:${held.id}`, { exporting: work })
}

export async function continueExport(ctx: Ctx, work: Exporting): Promise<void> {
  try {
    await step(ctx, work)
  } catch (err) {
    await ctx.db
      .collection('workspaceExports')
      .update(work.id, { status: 'failed', error: (err instanceof Error ? err.message : String(err)).slice(0, 500) })
      .catch((e) => console.error('openpages: marking a workspace export failed', e))
  }
}
