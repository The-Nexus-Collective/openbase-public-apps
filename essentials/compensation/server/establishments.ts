import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { companyDay, everyOf, placesOf, text, type Item, type Place } from './hr'
import { conflict, invalid, listAll, notFound, requireHr, trimmed, type Ctx } from './model'

const runsOn = (e: Item, day: string) => (text(e.startDate) ?? '9999') <= day && (!text(e.exitDate) || (text(e.exitDate) as string) >= day)

export type Establishment = { id: string | null; name: string | null; locations: string[]; headcount: number }

/**
 * The establishments of every legal entity with their headcount on `day` (§ 12(1) EntgTranspG): HR's groups of
 * locations, and the rest (other locations and people without one) as one more; a legal entity without groups is one.
 */
export async function establishmentsOf(ctx: Ctx, entities: readonly Place[], day: string, employments?: Item[]): Promise<Map<string, Establishment[]>> {
  const [groups, all] = await Promise.all([listAll(ctx, 'establishments'), employments ? Promise.resolve(employments) : everyOf(ctx, 'employment@1')])
  const running = all.filter((e) => runsOn(e, day))
  const out = new Map<string, Establishment[]>()
  for (const entity of entities) {
    const mine = groups.filter((g) => g.legalEntity === entity.ref).sort((a, b) => a.name.localeCompare(b.name))
    const people = running.filter((e) => text(e.legalEntity) === entity.ref)
    const grouped = new Set(mine.flatMap((g) => g.locations ?? []))
    const list: Establishment[] = mine.map((g) => ({ id: g.id, name: g.name, locations: [...(g.locations ?? [])], headcount: people.filter((e) => (g.locations ?? []).includes(text(e.location) ?? '')).length }))
    const rest = people.filter((e) => !grouped.has(text(e.location) ?? '')).length
    if (!mine.length || rest) list.push({ id: null, name: null, locations: [], headcount: rest })
    out.set(entity.ref, list)
  }
  return out
}

/** The headcount of the establishment an employment belongs to. */
export async function headcountAround(ctx: Ctx, employment: Item, day: string): Promise<number> {
  const places = await placesOf(ctx)
  const entity = places.entities.filter((e) => e.ref === text(employment.legalEntity))
  const list = (await establishmentsOf(ctx, entity, day)).get(text(employment.legalEntity) ?? '') ?? []
  const location = text(employment.location) ?? ''
  return (list.find((g) => g.id && g.locations.includes(location)) ?? list.find((g) => !g.id) ?? { headcount: 0 }).headcount
}

export const saveEstablishment = defineAction(
  app,
  {
    title: 'Save an establishment',
    description:
      'An establishment (Betrieb) of a legal entity for the 200-person test of § 12(1) EntgTranspG: a name and HR Core locations of that legal entity, each in one establishment only. Locations in none count together as the rest. HR (compensation).',
    effect: 'write',
    input: {
      establishment: f.ref('establishments', { label: 'Establishment', description: 'Empty adds one.' }),
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
      name: f.string({ required: true, maxLength: 120, label: 'Name' }),
      locations: f.json<string[]>({ required: true, label: 'Locations', description: 'location@1 refs of the legal entity.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const name = trimmed(input.name)
    if (!name) throw invalid('Give the establishment a name', ['name'])
    const places = await placesOf(ctx)
    if (!places.entities.some((e) => e.ref === input.legalEntity)) throw invalid('That is no legal entity of HR Core', ['legalEntity'])
    const locations = Array.isArray(input.locations) ? [...new Set(input.locations.filter((l): l is string => typeof l === 'string'))] : []
    const own = new Set(places.locations.filter((l) => l.legalEntity === input.legalEntity).map((l) => l.ref))
    if (locations.some((l) => !own.has(l))) throw invalid('Only locations of this legal entity', ['locations'])
    const others = (await listAll(ctx, 'establishments', { legalEntity: input.legalEntity })).filter((g) => g.id !== input.establishment)
    if (others.some((g) => g.name === name)) throw conflict('Another establishment has this name')
    if (others.some((g) => (g.locations ?? []).some((l) => locations.includes(l)))) throw conflict('A location belongs to one establishment only')
    const values = { legalEntity: input.legalEntity, name, locations }
    if (input.establishment) {
      if (!(await ctx.db.collection('establishments').get(input.establishment))) throw notFound('Establishment')
      return ctx.db.collection('establishments').update(input.establishment, values)
    }
    return ctx.db.collection('establishments').insert(values)
  },
)

export const deleteEstablishment = defineAction(
  app,
  {
    title: 'Remove an establishment',
    description: 'Removes an establishment; its locations count with the legal entity’s rest again. HR (compensation).',
    effect: 'write',
    input: { establishment: f.ref('establishments', { required: true, label: 'Establishment' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    await ctx.db.collection('establishments').delete(input.establishment)
    return { deleted: true }
  },
)

/** For the duties: the largest establishment of each legal entity today. */
export async function largestOf(ctx: Ctx): Promise<Map<string, number>> {
  const places = await placesOf(ctx)
  const day = companyDay(places.entities)
  const map = await establishmentsOf(ctx, places.entities, day)
  return new Map([...map].map(([ref, list]) => [ref, Math.max(0, ...list.map((g) => g.headcount))]))
}
