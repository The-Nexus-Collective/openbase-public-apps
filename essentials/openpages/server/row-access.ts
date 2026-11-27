import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { ROW_ACCESS_LEVELS, type RowAccessRule, type RuleGrants } from '../openbase.app'
import { continueLater, type Ctx } from './engine'
import { changeableDatabase, schemaOf, valuesOf, withSchema } from './database'
import { requireShare } from './tree'

const RULES_MAX = 3
const BATCH = 100
const FIELDS = { view: 'viewers', comment: 'commenters', edit: 'contributors', full: 'editors' } as const
const RULED = ['person', 'createdBy']

export type RowAccessWork = { database: string; round: number }

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' && v ? [v] : [])
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

export async function syncRowAccess(ctx: Ctx, row: string, database?: string): Promise<boolean> {
  const [page, held] = await Promise.all([ctx.db.collection('pages').get(row), database ? ctx.db.collection('pages').get(database) : null])
  if (!page || page.kind !== 'row' || !page.parent) return false
  const db = held && held.id === page.parent ? held : await ctx.db.collection('pages').get(page.parent)
  if (!db || db.kind !== 'database') return false
  const schema = schemaOf(db)
  const rules = schema.rowAccess ?? []
  const before = page.ruleGrants ?? {}
  if (!rules.length && !Object.keys(before).length) return false
  const [cell] = await ctx.db.collection('cells').list({ where: { page: row }, limit: 1 })
  const values = valuesOf(schema, cell ?? null)
  const grants: RuleGrants = {}
  for (const rule of rules) {
    const prop = schema.properties.find((p) => p.id === rule.property)
    if (!prop) continue
    const field = FIELDS[rule.level]
    grants[field] = [...new Set([...(grants[field] ?? []), ...ids(values[prop.id])])]
  }
  const patch: Record<string, unknown> = {}
  for (const field of Object.values(FIELDS)) {
    const now = page[field] ?? []
    const next = [...new Set([...now.filter((p) => !(before[field] ?? []).includes(p)), ...(grants[field] ?? [])])]
    if (!same(now, next)) patch[field] = next
  }
  const kept = Object.fromEntries(Object.entries(grants).filter(([, v]) => v.length))
  if (!Object.keys(patch).length && JSON.stringify(kept) === JSON.stringify(before)) return false
  await ctx.db.collection('pages').update(page.id, { ...patch, ruleGrants: Object.keys(kept).length ? kept : null } as never)
  return true
}

export async function syncRowsAccess(ctx: Ctx, work: RowAccessWork): Promise<number> {
  const cells = await ctx.db.collection('cells').list({ where: { database: work.database, status: 'active' } as never, orderBy: { field: 'createdAt', direction: 'asc' }, limit: BATCH, offset: work.round * BATCH })
  let changed = 0
  for (const c of cells) if (await syncRowAccess(ctx, c.page)) changed++
  const next = { database: work.database, round: work.round + 1 }
  if (cells.length === BATCH) await continueLater(ctx, `row-access:${work.database}:${next.round}`, { rowAccess: next })
  return changed
}

export async function setRowAccess(ctx: Ctx, input: { database: string; rules: unknown }): Promise<{ rules: RowAccessRule[]; changed: number }> {
  const { page, schema } = await changeableDatabase(ctx, input.database)
  await requireShare(ctx, page)
  if (!Array.isArray(input.rules) || input.rules.length > RULES_MAX) throw invalid(`A database has up to ${RULES_MAX} access rules`, ['rules'])
  const rules: RowAccessRule[] = []
  for (const r of input.rules) {
    const given = r && typeof r === 'object' ? (r as Record<string, unknown>) : {}
    const prop = schema.properties.find((p) => p.id === given.property && RULED.includes(p.type))
    if (!prop) throw invalid('An access rule names a person or Created by property of the database', ['property'])
    if (!(ROW_ACCESS_LEVELS as readonly unknown[]).includes(given.level)) throw invalid('An access rule gives view, comment, edit or full access', ['level'])
    if (rules.some((x) => x.property === prop.id)) throw invalid(`${prop.name} has one rule`, [prop.id])
    rules.push({ property: prop.id, level: given.level as RowAccessRule['level'] })
  }
  await withSchema(ctx, page.id, ({ schema }) => ({ schema: { ...schema, rowAccess: rules }, result: null }))
  return { rules, changed: await syncRowsAccess(ctx, { database: page.id, round: 0 }) }
}

const setRowAccessAction = defineAction(
  app,
  {
    description: 'Sets the page-level access rules of a database, as Notion\'s: `rules` [{ property, level }], up to 3; each gives the people in a person or Created by property of a row view, comment, edit or full access to that row\'s page, also when they may not open the database. Rows follow when their people change; people a rule added are taken off again when they leave the property. Only someone with full access to the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), rules: f.json({ required: true, description: '[{ property: a person or Created by property id, level: view, comment, edit or full }], up to 3; [] removes them.' }) },
  },
  async (input, ctx) => setRowAccess(ctx, input),
)

export const rowAccessActions = {
  setRowAccess: setRowAccessAction,
}
