import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { type DatabaseProperty, type DatabaseSchema } from '../openbase.app'
import { atLeast } from '../shared/property-access'
import { addProperty, changeableDatabase, databaseById, relationsOf, schemaOf, withSchema } from './database'
import { canWrite, continueLater, forbidden, isConflict, pageById, refused, spend, stepBudget, type Ctx, type PageState, type Step } from './engine'
import { levelsOf } from './property-access'

export type Pairing = { database: string; property: string; after: string | null }
export type PairChange = { target: PageState; slot: string; add: boolean }
type Other = { database: PageState; schema: DatabaseSchema; prop: DatabaseProperty; writable: boolean }

const LINKS_MAX = 50
const PAGE = 200
const TRIES = 3

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

async function otherSide(ctx: Ctx, database: string, prop: DatabaseProperty): Promise<Other | null> {
  if (prop.type !== 'relation' || !prop.pair || !prop.relation) return null
  const r = await ctx.db.collection('pages').get(prop.relation)
  if (!r || r.kind !== 'database') return null
  const { page, schema, policies } = await databaseById(ctx, r.id)
  const paired = schema.properties.find((p) => p.id === prop.pair && p.type === 'relation' && p.pair === prop.id && p.relation === database)
  if (!paired || page.status !== 'active') return null
  const writable = !page.locked && atLeast((await levelsOf(ctx, policies))(paired), 'write')
  return { database: page, schema, prop: paired, writable }
}

async function mayChange(ctx: Ctx, target: PageState, other: Other): Promise<boolean> {
  return other.writable && !target.locked && (await canWrite(ctx, target.id))
}

export async function pairPlan(ctx: Ctx, database: string, schema: DatabaseSchema, before: Record<string, unknown>, patch: Record<string, unknown>, skip = false): Promise<PairChange[]> {
  const plan: PairChange[] = []
  for (const prop of schema.properties) {
    if (prop.type !== 'relation' || !prop.pair || !(prop.slot in patch)) continue
    const was = new Set(ids(before[prop.slot]))
    const now = new Set(ids(patch[prop.slot]))
    const changed = [...[...now].filter((id) => !was.has(id)).map((id) => ({ id, add: true })), ...[...was].filter((id) => !now.has(id)).map((id) => ({ id, add: false }))]
    if (!changed.length) continue
    const other = await otherSide(ctx, database, prop)
    if (!other) continue
    for (const { id, add } of changed) {
      const target = await pageById(ctx, id)
      if (!target || target.kind !== 'row' || target.parent !== other.database.id || target.status !== 'active') continue
      if (!(await mayChange(ctx, target, other))) {
        if (skip) continue
        throw forbidden(`You may not change "${target.title}" in ${other.database.title}, where ${prop.name} shows as ${other.prop.name}`)
      }
      plan.push({ target, slot: other.prop.slot, add })
    }
  }
  return plan
}

async function linkInto(ctx: Ctx, change: PairChange, row: string): Promise<boolean> {
  const col = ctx.db.collection('relationCells')
  for (let i = 0; i < TRIES; i++) {
    const rel = await relationsOf(ctx, change.target)
    const held = ids((rel as unknown as Record<string, unknown>)[change.slot])
    if (held.includes(row) === change.add) return false
    if (change.add && held.length >= LINKS_MAX) return false
    const next = change.add ? [...held, row] : held.filter((id) => id !== row)
    try {
      await col.update(rel.id, { [change.slot]: next.length ? next : null } as never, { expectedVersion: rel.version })
      return true
    } catch (err) {
      if (!isConflict(err)) throw err
    }
  }
  throw refused('busy', 'A linked row changed at the same time; try again')
}

export async function keepPairs(ctx: Ctx, row: string, plan: PairChange[]): Promise<void> {
  await Promise.all(plan.map((change) => linkInto(ctx, change, row)))
}

function freeName(schema: DatabaseSchema, raw: string): string {
  const base = raw.trim().slice(0, 90) || 'Related'
  const taken = new Set(schema.properties.map((p) => p.name.toLowerCase()))
  let name = base
  for (let i = 2; taken.has(name.toLowerCase()) || name.toLowerCase() === 'title'; i++) name = `${base} ${i}`
  return name
}

function relationOf(schema: DatabaseSchema, id: string): DatabaseProperty {
  const prop = schema.properties.find((p) => p.id === id)
  if (!prop) throw new OpenBaseError(404, 'not_found', 'Property not found')
  if (prop.type !== 'relation' || !prop.relation) throw invalid('Only a relation shows on another database', [id])
  return prop
}

function unpaired(p: DatabaseProperty): DatabaseProperty {
  const next = { ...p }
  delete next.pair
  return next
}

const mark = (id: string, pair: string | null) => ({ schema }: { schema: DatabaseSchema }) => ({
  schema: { ...schema, properties: schema.properties.map((p) => (p.id !== id ? p : pair ? { ...p, pair } : unpaired(p))) },
  result: null,
})

export async function unpairOther(ctx: Ctx, prop: DatabaseProperty): Promise<void> {
  if (prop.type !== 'relation' || !prop.pair || !prop.relation) return
  const other = await databaseById(ctx, prop.relation).catch(() => null)
  if (other?.schema.properties.some((p) => p.id === prop.pair && p.pair === prop.id)) await withSchema(ctx, other.page.id, mark(prop.pair, null)).catch(() => null)
}

export async function setTwoWay(ctx: Ctx, input: { database: string; property: string; on: boolean; name?: string | null }): Promise<{ property: DatabaseProperty; paired: DatabaseProperty | null; filling: boolean }> {
  const { page, schema } = await changeableDatabase(ctx, input.database)
  const prop = relationOf(schema, input.property)
  if ([schema.subItems?.property, schema.dependencies?.property].includes(prop.id)) throw refused('linked_rows', `${prop.name} holds sub-items or dependencies, which already show both ways`)
  const target = await changeableDatabase(ctx, prop.relation!)
  const live = target.schema.properties.find((p) => p.id === prop.pair && p.pair === prop.id && p.relation === page.id) ?? null
  if (!input.on) {
    if (live) await withSchema(ctx, target.page.id, mark(live.id, null))
    if (prop.pair) await withSchema(ctx, page.id, mark(prop.id, null))
    return { property: unpaired(prop), paired: null, filling: false }
  }
  if (live) return { property: prop, paired: live, filling: false }
  const made = await addProperty(ctx, { database: target.page.id, name: freeName(target.schema, input.name || page.title), type: 'relation', relation: page.id })
  await withSchema(ctx, target.page.id, mark(made.id, prop.id))
  await withSchema(ctx, page.id, mark(prop.id, made.id))
  const done = await continuePairing(ctx, { database: page.id, property: prop.id, after: null })
  return { property: { ...prop, pair: made.id }, paired: { ...made, pair: prop.id }, filling: !done }
}

export async function continuePairing(ctx: Ctx, work: Pairing, step: Step = stepBudget(ctx)): Promise<boolean> {
  const db = await ctx.db.collection('pages').get(work.database)
  if (!db || db.kind !== 'database') return true
  const prop = schemaOf(db).properties.find((p) => p.id === work.property)
  const other = prop ? await otherSide(ctx, db.id, prop) : null
  if (!prop || !other) return true
  const allowed = new Map<string, boolean>()
  let after = work.after
  for (;;) {
    const start = after
    const batch = await ctx.db.collection('relationCells').list({ where: { database: db.id, [prop.slot]: { empty: false }, ...(after ? { createdAt: { gte: after } } : {}) } as never, orderBy: { field: 'createdAt', direction: 'asc' }, limit: PAGE })
    for (const rel of batch) {
      for (const id of ids((rel as unknown as Record<string, unknown>)[prop.slot])) {
        const target = await pageById(ctx, id)
        if (!target || target.kind !== 'row' || target.parent !== other.database.id || target.status !== 'active') continue
        if (!allowed.has(id)) allowed.set(id, await mayChange(ctx, target, other))
        if (!allowed.get(id)) continue
        if ((await linkInto(ctx, { target, slot: other.prop.slot, add: true }, rel.page)) && !spend(step)) {
          await continueLater(ctx, `pair:${db.id}:${prop.id}`, { pairing: { ...work, after: rel.createdAt } })
          return false
        }
      }
      after = rel.createdAt
    }
    if (batch.length < PAGE || after === start) return true
  }
}

const setTwoWayAction = defineAction(
  app,
  {
    description:
      'Shows a relation on the database it links to, as Notion\'s "Show on": `on` adds a relation property there (`name`, the database\'s title when left out) that lists the rows linking to each row, kept in step on every write from either side; rows linked before are added in steps. A change that would touch a linked row the person may not change is refused; filling in rows linked before skips those rows. Off keeps both properties and their values and stops keeping them in step. Only someone who may change both databases does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), property: f.string({ required: true, maxLength: 40 }), on: f.boolean({ required: true }), name: f.string({ maxLength: 100 }) },
  },
  async (input, ctx) => setTwoWay(ctx, { database: input.database, property: input.property, on: input.on, name: input.name ?? null }),
)

export const twoWayActions = {
  setTwoWay: setTwoWayAction,
}
