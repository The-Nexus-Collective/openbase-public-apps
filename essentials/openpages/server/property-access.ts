import { OpenBaseError } from '@openbase/app-sdk/server'
import type { FieldAccessLevel, FieldPolicies } from '@openbase/app-sdk'
import type { DatabaseProperty, DatabaseSchema } from '../openbase.app'
import { ACCESS_LEVELS, accessOf, atLeast, EXCEPTIONS_MAX, policyOf, propertyLevel, slotsOfProperty, type AccessException, type Me, type PropertyAccess } from '../shared/property-access'
import { forbidden, isConflict, notFound, pageState, refused, type Ctx } from './engine'
import { isComputed } from './computed'
import { requireShare } from './tree'

const TRIES = 10
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

export type Levels = (prop: { id: string; type: string; slot: string }, values?: Record<string, unknown>) => FieldAccessLevel

const hasSlots = (p: DatabaseProperty) => !!p.slot && !isComputed(p) && !['files', 'uniqueId', 'button', 'verification'].includes(p.type)

export function policiesOf(raw: unknown): FieldPolicies {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as FieldPolicies) : {}
}

/** The caller's level per property under the database's policies; the app acting as itself passes, as on the platform. */
export async function levelsOf(ctx: Ctx, policies: FieldPolicies): Promise<Levels> {
  if (ctx.user.app || !Object.keys(policies).length) return () => 'write'
  const access = await ctx.access.me()
  const me: Me = { id: access.userId, teams: access.teams }
  return (prop, values) => (prop.slot ? propertyLevel(policies, prop, me, values) : 'write')
}

/** What anyone who reaches a row reads of a property: its default. Published pages show only that. */
export const publicLevel = (policies: FieldPolicies, prop: DatabaseProperty): FieldAccessLevel => (prop.slot ? propertyLevel(policies, prop, { id: null, teams: [] }) : 'write')

/** Each property's access as people set it, for the property menu. */
export function propertyAccessOf(schema: DatabaseSchema, policies: FieldPolicies): Record<string, PropertyAccess> {
  const out: Record<string, PropertyAccess> = {}
  for (const p of schema.properties) {
    const a = hasSlots(p) ? accessOf(policies, p, schema.properties) : null
    if (a) out[p.id] = a
  }
  return out
}

/** Only someone who may edit a property everywhere changes or deletes it: that rewrites its values in every row. */
export function requireEditable(levels: Levels, prop: DatabaseProperty): void {
  if (!atLeast(levels(prop), 'write')) throw forbidden(`You may not edit ${prop.name}, so you may not change or delete it`)
}

async function updatePolicies(ctx: Ctx, database: string, change: (policies: FieldPolicies, schema: DatabaseSchema) => FieldPolicies): Promise<FieldPolicies> {
  for (let i = 0; i < TRIES; i++) {
    const r = await ctx.db.collection('pages').get(database)
    if (!r || r.kind !== 'database') throw notFound('Database')
    const next = change(policiesOf(r.fieldAccess), r.schema ?? { properties: [] })
    try {
      await ctx.db.collection('pages').update(r.id, { fieldAccess: Object.keys(next).length ? next : null }, { expectedVersion: r.version })
      return next
    } catch (err) {
      if (!isConflict(err)) throw err
    }
  }
  throw refused('busy', 'The database changed at the same time; try again')
}

/** A property moving to a new slot takes its access along before any value moves. */
export async function carryPolicy(ctx: Ctx, database: string, prop: DatabaseProperty, slot: string): Promise<void> {
  const to = slotsOfProperty({ ...prop, slot })
  const from = slotsOfProperty(prop)
  await updatePolicies(ctx, database, (policies) => {
    const kept = policies[from[0]!]
    const next = { ...policies }
    for (const s of to) {
      if (kept) next[s] = kept
      else delete next[s]
    }
    return next
  })
}

/** Slots emptied for good give up their access, so a new property in them starts open. */
export async function dropPolicies(ctx: Ctx, database: string, slots: string[]): Promise<void> {
  const all = slots.flatMap((slot) => (slot.startsWith('date') ? [slot, slot.replace(/^date/, 'dateEnd')] : [slot]))
  await updatePolicies(ctx, database, (policies) => {
    if (!all.some((s) => s in policies)) return policies
    return Object.fromEntries(Object.entries(policies).filter(([k]) => !all.includes(k)))
  })
}

function cleanAccess(raw: unknown, schema: DatabaseSchema, prop: DatabaseProperty): PropertyAccess {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('Access is { default, except }')
  const a = raw as { default?: unknown; except?: unknown }
  const level = (v: unknown, path: string): FieldAccessLevel => {
    if (typeof v !== 'string' || !(ACCESS_LEVELS as readonly string[]).includes(v)) throw invalid(`${path} is none, read or write`, [path])
    return v as FieldAccessLevel
  }
  const except = Array.isArray(a.except) ? a.except : []
  if (except.length > EXCEPTIONS_MAX) throw invalid(`A property has at most ${EXCEPTIONS_MAX} exceptions`)
  const seen = new Set<string>()
  const out: AccessException[] = except.map((e: unknown, i: number) => {
    const x = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>
    const lv = level(x.level, `except.${i}.level`)
    const key = typeof x.person === 'string' ? `p:${x.person}` : typeof x.team === 'string' ? `t:${x.team}` : typeof x.property === 'string' ? `f:${x.property}` : null
    if (!key || seen.has(key)) throw invalid('Each exception names one person, team or person property once', [`except.${i}`])
    seen.add(key)
    if (typeof x.person === 'string') {
      if (!UUID.test(x.person)) throw invalid('Not a person', [`except.${i}.person`])
      return { person: x.person, level: lv }
    }
    if (typeof x.team === 'string') {
      if (!UUID.test(x.team)) throw invalid('Not a team', [`except.${i}.team`])
      return { team: x.team, level: lv }
    }
    const owner = schema.properties.find((p) => p.id === x.property && p.type === 'person')
    if (!owner) throw invalid('Not a person property of this database', [`except.${i}.property`])
    if (prop.type === 'relation') throw invalid('A relation cannot give access by a person property', [`except.${i}.property`])
    return { property: owner.id, level: lv }
  })
  return { default: level(a.default ?? 'write', 'default'), except: out }
}

/**
 * Sets who may see or edit one property, as Notion's property access: a
 * default for everyone who reaches the row, and exceptions for people, teams
 * and the people a person property names. Only people with full access on
 * the database do. `null` gives the property back to the database's access.
 */
export async function setPropertyAccess(ctx: Ctx, input: { database: string; property: string; access: unknown }): Promise<PropertyAccess | null> {
  const r = await ctx.db.collection('pages').get(input.database)
  if (!r || r.kind !== 'database') throw notFound('Database')
  const page = pageState(r)
  if (page.status !== 'active') throw refused('page_archived', 'The database is deleted')
  await requireShare(ctx, page)
  const schema: DatabaseSchema = r.schema ?? { properties: [] }
  const prop = schema.properties.find((p) => p.id === input.property)
  if (!prop) throw notFound('Property')
  if (!hasSlots(prop)) throw refused('property_access', 'Only properties that keep values in their rows have access of their own')
  if ((schema.converting ?? []).some((c) => c.property === prop.id)) throw refused('converting', `${prop.name} is changing its type; try again in a moment`)
  const access = input.access === null ? null : cleanAccess(input.access, schema, prop)
  const slots = slotsOfProperty(prop)
  const next = await updatePolicies(ctx, page.id, (policies, now) => {
    const current = now.properties.find((p) => p.id === prop.id)
    if (!current || current.slot !== prop.slot) throw refused('busy', 'The property changed at the same time; try again')
    const out = { ...policies }
    for (const s of slots) {
      if (access && (access.default !== 'write' || access.except.length)) out[s] = policyOf(access, now.properties)
      else delete out[s]
    }
    return out
  })
  return accessOf(next, prop, schema.properties)
}

/** Slots of the values a person writes that their levels let them write, so copies and templates never fail on a property they may not edit. */
export function writableOnly(levels: Levels, schema: DatabaseSchema, values: Record<string, unknown>): Record<string, unknown> {
  const blocked = new Set(schema.properties.filter((p) => hasSlots(p) && !atLeast(levels(p, values), 'write')).flatMap(slotsOfProperty))
  return Object.fromEntries(Object.entries(values).filter(([k]) => !blocked.has(k)))
}
