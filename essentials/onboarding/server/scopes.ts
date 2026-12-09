import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { formats, quietly } from './hr'
import { invalid, isHr, isPerson, listAll, requireHr, type Ctx } from './model'

/**
 * HR for onboarding per legal entity (OPEN-242). The role is company-wide; HR may name a holder HR for some legal
 * entities only, as HR Time's HR scope does. Such a holder gets the notices and steps of those entities' runs and
 * sees only those runs in the run list. A legal entity nobody is named for falls to the holders named for none, and
 * when there are none, to every holder.
 */

const legalEntitiesOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** Every holder of HR (onboarding): the role's holders and the workspace admins, who hold it by default. */
export async function allHr(ctx: Ctx): Promise<string[]> {
  const [holders, everyone] = await Promise.all([ctx.access.members('hr'), ctx.people.list({ limit: 500 })])
  return [...new Set([...holders.map((h) => h.userId), ...everyone.filter((p) => p.role === 'admin').map((p) => p.id)])]
}

/** The legal entities each holder is limited to; a holder named for none is not in it. */
export async function scopesOf(ctx: Ctx): Promise<Map<string, string[]>> {
  const rows = await listAll(ctx, 'hrScopes')
  return new Map(rows.map((r) => [r.person, legalEntitiesOf(r.legalEntities)] as const).filter(([, les]) => les.length > 0))
}

/**
 * HR for a run's legal entity: the holders named for it; else the holders named for no legal entity; else every
 * holder, so nothing is left without HR. Without a legal entity, the holders named for none (or every holder).
 */
export function hrFor(all: readonly string[], scopes: ReadonlyMap<string, readonly string[]>, legalEntity: string | null | undefined): string[] {
  const named = legalEntity ? all.filter((p) => scopes.get(p)?.includes(legalEntity)) : []
  if (named.length) return named
  const free = all.filter((p) => !scopes.has(p))
  return free.length ? free : [...all]
}

/** HR for onboarding of one legal entity (OPEN-242); see `hrFor`. */
export async function hrPeople(ctx: Ctx, legalEntity?: string | null): Promise<string[]> {
  const [all, scopes] = await Promise.all([allHr(ctx), scopesOf(ctx)])
  return hrFor(all, scopes, legalEntity)
}

/**
 * Whether HR person `me` keeps what belongs to a legal entity: everything while HR limited them to none; else what
 * they are HR for by `hrFor`, so their list shows exactly the runs whose notices and HR steps they get.
 */
export function keeps(me: string, all: readonly string[], scopes: ReadonlyMap<string, readonly string[]>, legalEntity: string | null | undefined): boolean {
  if (!scopes.has(me)) return true
  return hrFor(all, scopes, legalEntity).includes(me)
}

/** For the calling HR person limited to some legal entities, what they keep (`keeps`); null when they keep everything. */
export async function myScope(ctx: Ctx): Promise<((legalEntity: string | null | undefined) => boolean) | null> {
  if (!isPerson(ctx) || !(await isHr(ctx))) return null
  const scopes = await scopesOf(ctx)
  if (!scopes.has(ctx.user.id)) return null
  const all = await allHr(ctx)
  return (legalEntity) => keeps(ctx.user.id, all, scopes, legalEntity)
}

export const listHrScopes = defineAction(
  app,
  {
    title: 'HR per legal entity',
    description: 'Every holder of HR (onboarding) with the legal entities HR limited them to (none: every legal entity), and the legal entities HR Core shares with their country. HR (onboarding) only.',
    effect: 'read',
    input: {},
    output: { people: f.json({ required: true }), legalEntities: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [all, scopes, everyone, entities] = await Promise.all([
      allHr(ctx),
      scopesOf(ctx),
      ctx.people.list({ limit: 500 }),
      quietly(() => formats(ctx).list('legal-entity@1', { limit: 100 }), { items: [], next: null }),
    ])
    const names = new Map(everyone.map((p) => [p.id, p.name]))
    return {
      people: all.map((id) => ({ id, name: names.get(id) ?? '', legalEntities: scopes.get(id) ?? [] })).sort((a, b) => a.name.localeCompare(b.name)),
      legalEntities: entities.items.map((e) => ({ ref: e.ref, name: typeof e.name === 'string' ? e.name : e.ref, country: typeof e.country === 'string' ? e.country : null })),
    }
  },
)

export const saveHrScope = defineAction(
  app,
  {
    title: 'Make someone HR for legal entities',
    description:
      'Limits a holder of HR (onboarding) to some legal entities (OPEN-242): the reminders, notices and HR steps of onboardings go to them only for people of those legal entities, and their run list shows only those runs. An empty list makes them HR for every legal entity again. A legal entity nobody is named for stays with the holders named for none. HR (onboarding) only.',
    effect: 'write',
    input: { person: f.person({ required: true, label: 'Person' }), legalEntities: f.json({ required: true, label: 'Legal entities', description: 'legal-entity@1 refs; empty: every legal entity.' }) },
    output: { legalEntities: f.number({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!Array.isArray(input.legalEntities) || input.legalEntities.some((x) => typeof x !== 'string')) throw invalid('Name the legal entities', ['legalEntities: a list of legal-entity@1 refs'])
    const wanted = [...new Set(input.legalEntities as string[])]
    if (!(await allHr(ctx)).includes(input.person)) throw invalid('Only a holder of HR (onboarding) is limited to legal entities', ['person: someone with the role HR (onboarding) or a workspace admin'])
    const known = new Set((await quietly(() => formats(ctx).list('legal-entity@1', { limit: 100 }), { items: [], next: null })).items.map((e) => e.ref))
    const unknown = wanted.filter((w) => !known.has(w))
    if (unknown.length) throw invalid('Not legal entities HR Core shares with you', unknown.map((u) => `legalEntities: ${u}`))
    const rows = ctx.db.collection('hrScopes')
    const [had] = await rows.list({ where: { person: input.person }, limit: 1 })
    if (had) await rows.update(had.id, { legalEntities: wanted }, { expectedVersion: had.version })
    else if (wanted.length) await rows.insert({ person: input.person, legalEntities: wanted })
    return { legalEntities: wanted.length }
  },
)
