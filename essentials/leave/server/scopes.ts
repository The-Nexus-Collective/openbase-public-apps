import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { formats } from './hr'
import { invalid, listAll, requireHr, type Ctx } from './model'

/**
 * HR for leave per legal entity (OPEN-242), as in HR Onboarding and Offboarding. The roles are company-wide; HR may
 * name a holder HR for some legal entities only. Such a holder hears Leave's notices about people of those legal
 * entities only. A legal entity nobody is named for falls to the holders named for none, and when there are none,
 * to every holder, so no notice is left without HR.
 */

const legalEntitiesOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** HR for leave: the people with the role and the workspace admins. */
async function allHr(ctx: Ctx): Promise<string[]> {
  const [assigned, people] = await Promise.all([ctx.access.members('leaveAdmin'), ctx.people.list({ limit: 500 })])
  return [...new Set([...assigned.map((a) => a.userId), ...people.filter((p) => p.role === 'admin').map((p) => p.id)])]
}

/** HR with the health role: who hears of sick notes and the duties around sickness (BEM). */
async function allHealth(ctx: Ctx): Promise<string[]> {
  return [...new Set((await ctx.access.members('leaveHealth')).map((a) => a.userId))]
}

/** The legal entities each holder is limited to; a holder named for none is not in it. */
export async function scopesOf(ctx: Ctx): Promise<Map<string, string[]>> {
  const rows = await listAll(ctx, 'hrScopes', {})
  return new Map(rows.map((r) => [r.person, legalEntitiesOf(r.legalEntities)] as const).filter(([, les]) => les.length > 0))
}

/**
 * Of `all`, HR for a legal entity: the holders named for it; else the holders named for no legal entity; else every
 * holder. Without a legal entity, the holders named for none (or every holder).
 */
export function hrFor(all: readonly string[], scopes: ReadonlyMap<string, readonly string[]>, legalEntity: string | null | undefined): string[] {
  const named = legalEntity ? all.filter((p) => scopes.get(p)?.includes(legalEntity)) : []
  if (named.length) return named
  const free = all.filter((p) => !scopes.has(p))
  return free.length ? free : [...all]
}

/** HR for leave of a person's legal entity, who hears Leave's notices about them (OPEN-242). */
export async function hrPeople(ctx: Ctx, legalEntity: string | null | undefined): Promise<string[]> {
  const [all, scopes] = await Promise.all([allHr(ctx), scopesOf(ctx)])
  return hrFor(all, scopes, legalEntity)
}

/** HR (leave, health) of a person's legal entity, who hears of their sick notes and the duties around sickness. */
export async function healthPeople(ctx: Ctx, legalEntity: string | null | undefined): Promise<string[]> {
  const [all, scopes] = await Promise.all([allHealth(ctx), scopesOf(ctx)])
  return hrFor(all, scopes, legalEntity)
}

const legalEntityRefs = async (ctx: Ctx) => (await formats(ctx).list('legal-entity@1', { limit: 100 }).catch(() => ({ items: [], next: null }))).items

export const listHrScopes = defineAction(
  app,
  {
    title: 'HR per legal entity',
    description: 'Every holder of HR (leave) or HR (leave, health) with the legal entities HR limited them to (none: every legal entity), and the legal entities HR Core shares. HR for leave.',
    effect: 'read',
    input: {},
    output: { people: f.json({ required: true }), legalEntities: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [hr, health, scopes, everyone, entities] = await Promise.all([allHr(ctx), allHealth(ctx), scopesOf(ctx), ctx.people.list({ limit: 500 }), legalEntityRefs(ctx)])
    const names = new Map(everyone.map((p) => [p.id, p.name]))
    const ids = [...new Set([...hr, ...health])]
    return {
      people: ids.map((id) => ({ id, name: names.get(id) ?? '', legalEntities: scopes.get(id) ?? [] })).sort((a, b) => a.name.localeCompare(b.name)),
      legalEntities: entities.map((e) => ({ ref: e.ref, name: typeof e.name === 'string' ? e.name : e.ref })),
    }
  },
)

export const saveHrScope = defineAction(
  app,
  {
    title: 'Make someone HR for leave of legal entities',
    description:
      'Limits a holder of HR (leave) or HR (leave, health) to some legal entities (OPEN-242): Leave’s notices to HR about a person (expiring days, below zero, sick notes, BEM, permits, recounts) reach them only for people of those legal entities. An empty list makes them HR for every legal entity again. A legal entity nobody is named for stays with the holders named for none. HR for leave.',
    effect: 'write',
    input: { person: f.person({ required: true, label: 'Person' }), legalEntities: f.json({ required: true, label: 'Legal entities', description: 'legal-entity@1 refs; empty: every legal entity.' }) },
    output: { legalEntities: f.number({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!Array.isArray(input.legalEntities) || input.legalEntities.some((x) => typeof x !== 'string')) throw invalid('Name the legal entities', ['legalEntities: a list of legal-entity@1 refs'])
    const wanted = [...new Set(input.legalEntities as string[])]
    const [hr, health] = await Promise.all([allHr(ctx), allHealth(ctx)])
    if (!hr.includes(input.person) && !health.includes(input.person)) throw invalid('Only HR for leave is limited to legal entities', ['person: someone with the role HR (leave) or HR (leave, health), or a workspace admin'])
    const known = new Set((await legalEntityRefs(ctx)).map((e) => e.ref))
    const unknown = wanted.filter((w) => !known.has(w))
    if (unknown.length) throw invalid('Not legal entities HR Core shares with you', unknown.map((u) => `legalEntities: ${u}`))
    const rows = ctx.db.collection('hrScopes')
    const [had] = await rows.list({ where: { person: input.person }, limit: 1 })
    if (had) await rows.update(had.id, { legalEntities: wanted }, { expectedVersion: had.version })
    else if (wanted.length) await rows.insert({ person: input.person, legalEntities: wanted })
    return { legalEntities: wanted.length }
  },
)
