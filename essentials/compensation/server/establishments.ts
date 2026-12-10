import { everyOf, inEffect, text, type Item, type Place } from './hr'
import type { Ctx } from './model'

const runsOn = (e: Item, day: string) => (text(e.startDate) ?? '9999') <= day && (!text(e.exitDate) || (text(e.exitDate) as string) >= day)

export type Establishment = { id: string | null; name: string | null; locations: string[]; headcount: number }

/**
 * The establishments of every legal entity with their headcount on `day` (§ 12(1) EntgTranspG), as HR keeps them in
 * HR Core (establishment@1, location@1.establishment): those in effect, and the rest (other locations and people
 * without one) as one more; a legal entity without establishments is one.
 */
export async function establishmentsOf(ctx: Ctx, places: { entities: readonly Place[]; locations: readonly Place[] }, day: string, employments?: Item[]): Promise<Map<string, Establishment[]>> {
  const [groups, all] = await Promise.all([everyOf(ctx, 'establishment@1'), employments ? Promise.resolve(employments) : everyOf(ctx, 'employment@1')])
  const running = all.filter((e) => runsOn(e, day))
  const current = groups.filter((g) => inEffect([g], day) || (!text(g.validFrom) && (!text(g.validTo) || (text(g.validTo) as string) >= day)))
  const out = new Map<string, Establishment[]>()
  for (const entity of places.entities) {
    const mine = current.filter((g) => text(g.legalEntity) === entity.ref).sort((a, b) => (text(a.name) ?? '').localeCompare(text(b.name) ?? ''))
    const people = running.filter((e) => text(e.legalEntity) === entity.ref)
    const locationsOf = (g: Item) => places.locations.filter((l) => l.establishment === g.ref).map((l) => l.ref)
    const list: Establishment[] = mine.map((g) => {
      const locations = locationsOf(g)
      return { id: g.ref, name: text(g.name), locations, headcount: people.filter((e) => locations.includes(text(e.location) ?? '')).length }
    })
    const grouped = new Set(list.flatMap((g) => g.locations))
    const rest = people.filter((e) => !grouped.has(text(e.location) ?? '')).length
    if (!mine.length || rest) list.push({ id: null, name: null, locations: [], headcount: rest })
    out.set(entity.ref, list)
  }
  return out
}

/** The headcount of the establishment an employment belongs to. */
export async function headcountAround(ctx: Ctx, places: { entities: readonly Place[]; locations: readonly Place[] }, employment: Item, day: string): Promise<number> {
  const entity = places.entities.filter((e) => e.ref === text(employment.legalEntity))
  const list = (await establishmentsOf(ctx, { entities: entity, locations: places.locations }, day)).get(text(employment.legalEntity) ?? '') ?? []
  const location = text(employment.location) ?? ''
  return (list.find((g) => g.id && g.locations.includes(location)) ?? list.find((g) => !g.id) ?? { headcount: 0 }).headcount
}
