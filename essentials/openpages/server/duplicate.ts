import type { RecordOf } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { views as viewsCollection, type cells, type DatabaseSchema } from '../openbase.app'
import { canWrite, continueLater, forbidden, notFound, pageById, refused, requireUnlocked, spend, stepBudget, type Ctx, type PageState, type Step } from './engine'
import { databaseById, ownedSlots, schemaOf } from './database'
import { copyInto } from './look'
import { insertNew, placeBefore, rowPosition, siblingsIn, writableParent } from './tree'
import { saveAutomation } from './automations'
import { levelsOf, policiesOf, writableOnly, type Levels } from './property-access'
import { keepPairs, pairPlan } from './two-way'

type CellRecord = RecordOf<typeof cells>

const RELATION = /^relation\d+$/
const ROWS_PAGE = 100
const IN_MAX = 50
const DUPLICATE_ROWS_MAX = 50
const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
const VIEW_FIELDS = Object.keys(viewsCollection.fields).filter((k) => k !== 'database')

export type Duplicating = { from: string; to: string; rows: boolean; templates: boolean; phase: 'rows' | 'links' }

const selfSlots = (schema: DatabaseSchema, database: string) => schema.properties.filter((p) => p.type === 'relation' && p.relation === database).map((p) => p.slot)

export async function copyForm(ctx: Ctx, from: string, to: { id: string; database: string }): Promise<void> {
  const [form] = await ctx.db.collection('forms').list({ where: { view: from }, limit: 1 })
  if (!form) return
  const audience = form.audience === 'anyone' ? 'database' : form.audience
  await ctx.db.collection('forms').insert({ view: to.id, database: to.database, title: form.title, description: form.description ?? '', questions: form.questions, audience, members: audience === 'workspace', open: form.open ?? true, ...(form.look ? { look: form.look } : {}) } as never)
}

async function copyRow(ctx: Ctx, cell: CellRecord, schema: DatabaseSchema, to: string, position: number, later: string[], levels: Levels): Promise<PageState> {
  const from = await pageById(ctx, cell.page)
  if (!from) throw notFound('Row')
  const owned = ownedSlots(schema)
  const slots = writableOnly(levels, schema, Object.fromEntries(Object.entries(cell).filter(([k, v]) => owned.has(k) && !RELATION.test(k) && v !== null && v !== undefined)))
  const row = await insertNew(ctx, cell.title, { parent: to, kind: 'row', position })
  await ctx.db.collection('cells').insert({ page: row.id, database: to, title: cell.title, icon: cell.icon ?? null, status: 'active', position, ...(cell.template ? { template: true } : {}), ...slots } as never)
  if (cell.template) await ctx.db.collection('pages').update(row.id, { template: true })
  const [rel] = await ctx.db.collection('relationCells').list({ where: { page: cell.page }, limit: 1 })
  const links = rel ? writableOnly(levels, schema, Object.fromEntries(Object.entries(rel).filter(([k, v]) => RELATION.test(k) && owned.has(k) && !later.includes(k) && Array.isArray(v) && v.length))) : {}
  if (Object.keys(links).length) {
    await ctx.db.collection('relationCells').insert({ page: row.id, database: to, ...links } as never)
    await keepPairs(ctx, row.id, await pairPlan(ctx, to, schema, {}, links, true))
  }
  const kept = new Set(schema.properties.map((p) => p.id))
  for (const f of await ctx.db.collection('cellFiles').list({ where: { page: cell.page }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 100 })) {
    if (!kept.has(f.property)) continue
    if (!f.file) {
      if (f.link) await ctx.db.collection('cellFiles').insert({ page: row.id, database: to, property: f.property, link: f.link, ...(typeof f.position === 'number' ? { position: f.position } : {}) })
      continue
    }
    const { bytes } = await ctx.files.read(f.file.id)
    const file = await ctx.files.upload({ collection: 'cellFiles', field: 'file', name: f.file.name, contentType: f.file.contentType }, bytes)
    await ctx.db.collection('cellFiles').insert({ page: row.id, database: to, property: f.property, file, ...(typeof f.position === 'number' ? { position: f.position } : {}) })
  }
  for (const a of await ctx.db.collection('aiFills').list({ where: { page: cell.page }, limit: 50 })) {
    if (kept.has(a.property)) await ctx.db.collection('aiFills').insert({ page: row.id, database: to, property: a.property, input: a.input })
  }
  return copyInto(ctx, from, (await pageById(ctx, row.id)) ?? row)
}

async function cellOfRow(ctx: Ctx, row: PageState): Promise<CellRecord> {
  const [cell] = await ctx.db.collection('cells').list({ where: { page: row.id }, limit: 1 })
  if (cell) return cell
  const r = await ctx.db.collection('pages').get(row.id)
  return { page: row.id, database: row.parent!, title: row.title, icon: row.icon, status: 'active', position: r?.position ?? 0 } as CellRecord
}

export async function duplicateRows(ctx: Ctx, input: { rows: string[] }): Promise<{ ids: string[] }> {
  const ids = [...new Set(input.rows)]
  if (!ids.length || ids.length > DUPLICATE_ROWS_MAX) throw invalid(`Duplicate 1 to ${DUPLICATE_ROWS_MAX} rows at a time`, ['rows'])
  const made: string[] = []
  for (const id of ids) {
    const row = await pageById(ctx, id)
    if (!row || row.kind !== 'row' || !row.parent) throw notFound('Row')
    if (row.status !== 'active') throw refused('page_archived', 'A deleted row is not copied')
    const { page: db, schema, policies } = await databaseById(ctx, row.parent)
    if (db.status !== 'active') throw refused('page_archived', 'The database is deleted')
    if (!(await canWrite(ctx, db.id))) throw forbidden('You may not add rows to this database')
    requireUnlocked(db)
    const cell = await cellOfRow(ctx, row)
    const [next] = await ctx.db.collection('pages').list({ where: { parent: db.id, kind: 'row', status: 'active', position: { gt: cell.position ?? 0 } }, orderBy: { field: 'position', direction: 'asc' }, limit: 1 })
    const position = await rowPosition(ctx, db.id, next?.id ?? null)
    made.push((await copyRow(ctx, cell, schema, db.id, position, [], await levelsOf(ctx, policies))).id)
  }
  return { ids: made }
}

export async function duplicateDatabase(ctx: Ctx, input: { id: string; title: string; rows: boolean; views: boolean; automations: boolean; templates: boolean; into?: { parent: string; position: number | null } }): Promise<{ id: string; copying: boolean }> {
  const { page, schema, policies } = await databaseById(ctx, input.id)
  if (page.status !== 'active') throw refused('page_archived', 'A deleted database is not copied')
  const parent = input.into?.parent ?? page.parent
  if (!parent) throw refused('no_place', 'This database sits in no page; move it into one first')
  await writableParent(ctx, parent)
  const siblings = input.into ? [] : await siblingsIn(ctx, parent)
  const next = siblings[siblings.findIndex((r) => r.id === page.id) + 1]
  const position = input.into ? input.into.position : await placeBefore(ctx, siblings, next?.id ?? null)
  const made = await insertNew(ctx, input.title, { parent, kind: 'database', schema: { properties: [] } })
  const own = schema.properties.map((p) => (p.type === 'relation' && p.relation === page.id ? { ...p, relation: made.id } : p))
  await ctx.db.collection('pages').update(made.id, { ...(position === null ? {} : { position }), ...(Object.keys(policies).length ? { fieldAccess: policies } : {}), schema: { properties: own, ...(schema.subItems ? { subItems: schema.subItems } : {}), ...(schema.dependencies ? { dependencies: schema.dependencies } : {}), ...(schema.pageLayout ? { pageLayout: schema.pageLayout } : {}) } })
  await copyInto(ctx, page, (await pageById(ctx, made.id)) ?? made)
  const shown = input.views ? await ctx.db.collection('views').list({ where: { database: page.id, holder: null }, orderBy: { field: 'position', direction: 'asc' }, limit: 100 }) : []
  for (const v of shown) {
    const fields = Object.fromEntries(Object.entries(v).filter(([k, x]) => VIEW_FIELDS.includes(k) && x !== null && x !== undefined))
    const copy = await ctx.db.collection('views').insert({ ...fields, database: made.id } as never)
    await copyForm(ctx, v.id, { id: copy.id, database: made.id })
  }
  if (!shown.length) await ctx.db.collection('views').insert({ database: made.id, name: 'Table', type: 'table', position: 1 })
  if (input.automations) {
    for (const a of await ctx.db.collection('automations').list({ where: { database: page.id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 50 })) {
      if (!a.rule) continue
      const steps = a.rule.steps.map((s) => (s.kind === 'addRow' && s.database === page.id ? { ...s, database: made.id } : s))
      await saveAutomation(ctx, { database: made.id, name: a.name, trigger: a.rule.trigger, conditions: a.rule.conditions, steps, zone: a.zone ?? null, on: a.on ?? false, also: a.rule.also ?? null, match: a.rule.match ?? null }).catch(() => null)
    }
  }
  if (!input.rows && !input.templates) return { id: made.id, copying: false }
  const done = await continueDuplicating(ctx, { from: page.id, to: made.id, rows: input.rows, templates: input.templates, phase: 'rows' })
  return { id: made.id, copying: !done }
}

async function copiesOf(ctx: Ctx, to: string, from: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (let i = 0; i < from.length; i += IN_MAX) {
    for (const c of await ctx.db.collection('rowCopies').list({ where: { database: to, from: { in: from.slice(i, i + IN_MAX) } }, limit: IN_MAX })) out.set(c.from, c.to)
  }
  return out
}

async function copyRows(ctx: Ctx, work: Duplicating, step: Step): Promise<boolean> {
  const source = await ctx.db.collection('pages').get(work.from)
  if (!source) return true
  const schema = schemaOf(source)
  const later = selfSlots(schema, work.from)
  const into = await ctx.db.collection('pages').get(work.to)
  const levels = await levelsOf(ctx, policiesOf(into?.fieldAccess))
  const which = work.rows && work.templates ? {} : work.rows ? { template: null } : { template: true }
  for (let offset = 0; ; offset += ROWS_PAGE) {
    const batch = await ctx.db.collection('cells').list({ where: { database: work.from, status: 'active', ...which } as never, orderBy: { field: 'createdAt', direction: 'asc' }, limit: ROWS_PAGE, offset })
    const copied = await copiesOf(ctx, work.to, batch.map((c) => c.page))
    for (const cell of batch) {
      if (copied.has(cell.page)) continue
      const row = await copyRow(ctx, cell, schema, work.to, cell.position ?? 0, later, levels)
      await ctx.db.collection('rowCopies').insert({ database: work.to, from: cell.page, to: row.id })
      if (cell.page === schema.defaultTemplate) {
        const target = await ctx.db.collection('pages').get(work.to)
        if (target) await ctx.db.collection('pages').update(target.id, { schema: { ...schemaOf(target), defaultTemplate: row.id } })
      }
      if (!spend(step)) return false
    }
    if (batch.length < ROWS_PAGE) return true
  }
}

async function linkRows(ctx: Ctx, work: Duplicating, step: Step): Promise<boolean> {
  const source = await ctx.db.collection('pages').get(work.from)
  const later = source ? selfSlots(schemaOf(source), work.from) : []
  for (;;) {
    const batch = await ctx.db.collection('rowCopies').list({ where: { database: work.to, linked: null }, limit: ROWS_PAGE })
    if (!batch.length) break
    for (const c of batch) {
      const [rel] = later.length ? await ctx.db.collection('relationCells').list({ where: { page: c.from }, limit: 1 }) : []
      const wanted = rel ? later.filter((slot) => Array.isArray((rel as Record<string, unknown>)[slot]) && ((rel as Record<string, unknown>)[slot] as string[]).length) : []
      if (rel && wanted.length) {
        const targets = await copiesOf(ctx, work.to, [...new Set(wanted.flatMap((slot) => (rel as Record<string, unknown>)[slot] as string[]))])
        const patch = Object.fromEntries(wanted.map((slot) => [slot, ((rel as Record<string, unknown>)[slot] as string[]).map((id) => targets.get(id)).filter((id): id is string => !!id)]).filter(([, ids]) => (ids as string[]).length))
        if (Object.keys(patch).length) {
          const [mine] = await ctx.db.collection('relationCells').list({ where: { page: c.to }, limit: 1 })
          if (mine) await ctx.db.collection('relationCells').update(mine.id, patch as never)
          else await ctx.db.collection('relationCells').insert({ page: c.to, database: work.to, ...patch } as never)
        }
      }
      await ctx.db.collection('rowCopies').update(c.id, { linked: true })
      if (!spend(step)) return false
    }
  }
  for (;;) {
    const batch = await ctx.db.collection('rowCopies').list({ where: { database: work.to }, limit: ROWS_PAGE })
    if (!batch.length) return true
    for (const c of batch) {
      await ctx.db.collection('rowCopies').delete(c.id)
      if (!spend(step)) return false
    }
  }
}

export async function continueDuplicating(ctx: Ctx, work: Duplicating, step: Step = stepBudget(ctx)): Promise<boolean> {
  const target = await ctx.db.collection('pages').get(work.to)
  if (!target || target.status !== 'active') return true
  if (work.phase === 'rows') {
    if (!(await copyRows(ctx, work, step))) {
      await continueLater(ctx, `duplicate:${work.to}`, { duplicating: work })
      return false
    }
    work = { ...work, phase: 'links' }
  }
  if (!(await linkRows(ctx, work, step))) {
    await continueLater(ctx, `duplicate:${work.to}`, { duplicating: work })
    return false
  }
  return true
}
