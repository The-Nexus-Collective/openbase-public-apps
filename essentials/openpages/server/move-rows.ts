import { OpenBaseError } from '@openbase/app-sdk/server'
import type { DatabaseProperty, DatabaseSchema } from '../openbase.app'
import { canWrite, forbidden, refused, requireChange, requireUnlocked, rootOf, type Ctx, type PageState } from './engine'
import { checkValues, databaseById, rowById, rowValues, setCells, type RowValues } from './database'
import { placeBefore, rowPosition, siblingsIn, writableParent } from './tree'

const ROWS_MAX = 50
const CARRIED = ['text', 'number', 'date', 'select', 'multi', 'status', 'checkbox', 'url', 'email', 'phone', 'place', 'person']
const ROW_RECORDS = ['cellFiles', 'verifications', 'aiFills'] as const

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

function carriedValue(from: DatabaseProperty, to: DatabaseProperty, v: unknown): unknown {
  if (v === null || v === undefined || (Array.isArray(v) && !v.length)) return undefined
  const labelled = (id: unknown) => (from.options ?? []).find((o) => o.id === id)?.label.toLowerCase()
  const option = (id: unknown) => (to.options ?? []).find((o) => o.label.toLowerCase() === labelled(id))?.id
  if (to.type === 'select' || to.type === 'status') return option(v)
  if (to.type === 'multi') {
    const ids = (v as string[]).map(option).filter((x): x is string => !!x)
    return ids.length ? ids : undefined
  }
  if (to.type === 'date') {
    const d = v as { start: string; end: string | null; time?: string; endTime?: string }
    return d.time ? `${d.start}T${d.time}` : d.start
  }
  return v
}

export function carriedValues(from: DatabaseSchema, into: DatabaseSchema, values: RowValues): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const to of into.properties) {
    const source = from.properties.find((p) => p.name.toLowerCase() === to.name.toLowerCase() && p.type === to.type && CARRIED.includes(p.type))
    if (!source) continue
    const v = carriedValue(source, to, values[source.id])
    if (v === undefined) continue
    out[to.id] = v
    const d = values[source.id] as { end?: string | null; endTime?: string } | null
    if (to.type === 'date' && d?.end) out[`${to.id}:end`] = d.endTime ? `${d.end}T${d.endTime}` : d.end
  }
  return out
}

async function fitting(ctx: Ctx, schema: DatabaseSchema, values: Record<string, unknown>): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  for (const [id, v] of Object.entries(values)) {
    if (id.endsWith(':end')) continue
    const one = { [id]: v, ...(values[`${id}:end`] !== undefined ? { [`${id}:end`]: values[`${id}:end`] } : {}) }
    const ok = await checkValues(ctx, schema, one).then(() => true, () => false)
    if (ok) Object.assign(out, one)
  }
  return out
}

async function dropRowRecords(ctx: Ctx, row: string): Promise<void> {
  for (const collection of ['cells', 'relationCells'] as const) for (const r of await ctx.db.collection(collection).list({ where: { page: row }, limit: 5 })) await ctx.db.collection(collection).delete(r.id)
  for (const collection of ROW_RECORDS) for (const r of await ctx.db.collection(collection).list({ where: { page: row }, limit: 100 })) await ctx.db.collection(collection).delete(r.id)
}

async function moveOne(ctx: Ctx, id: string, target: PageState): Promise<boolean> {
  const row = await rowById(ctx, id)
  if (row.status !== 'active') throw refused('page_archived', 'The row is deleted')
  await requireChange(ctx, row)
  requireUnlocked(row)
  if (!(await canWrite(ctx, row.parent!))) throw forbidden('You may not take rows out of this database')
  if (row.parent === target.id) return false
  const to = await rootOf(ctx, target)
  if (to.kind !== 'shared' && to.id !== (await rootOf(ctx, row)).id) throw refused('closed_place', 'Pages move into a private or partly shared place only from inside it')
  const { schema: from } = await databaseById(ctx, row.parent!)
  const before = await rowValues(ctx, from, row)
  const pages = ctx.db.collection('pages')
  if (target.kind !== 'database') {
    const position = await placeBefore(ctx, await siblingsIn(ctx, target.id), null)
    await dropRowRecords(ctx, row.id)
    await pages.update(row.id, { parent: target.id, position, kind: 'page', template: null } as never)
    return true
  }
  const { schema: into } = await databaseById(ctx, target.id)
  const values = await fitting(ctx, into, carriedValues(from, into, before))
  const position = await rowPosition(ctx, target.id, null)
  await dropRowRecords(ctx, row.id)
  await pages.update(row.id, { parent: target.id, position })
  await ctx.db.collection('cells').insert({ page: row.id, database: target.id, title: row.title, icon: row.icon ?? null, status: 'active', position } as never)
  if (Object.keys(values).length) await setCells(ctx, { row: row.id, values })
  return true
}

export async function moveRows(ctx: Ctx, input: { rows: unknown; to: string }): Promise<{ moved: string[] }> {
  const ids = Array.isArray(input.rows) ? [...new Set(input.rows.filter((x): x is string => typeof x === 'string' && !!x))] : []
  if (!ids.length || ids.length > ROWS_MAX) throw invalid(`Move 1 to ${ROWS_MAX} rows at once`, ['rows'])
  const target = await writableParent(ctx, input.to)
  if (target.kind !== 'database') requireUnlocked(target)
  const moved: string[] = []
  for (const id of ids) if (await moveOne(ctx, id, target)) moved.push(id)
  return { moved }
}
