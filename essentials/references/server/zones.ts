import { localDay, zonesFrom, type Zones } from '../shared/day'
import { formats, quietly, text, type Item } from './hr'
import type { Ctx } from './model'

const cache = new WeakMap<object, Promise<Zones>>()

async function everyOf(ctx: Ctx, format: string): Promise<Item[]> {
  const out: Item[] = []
  let cursor: string | undefined
  for (let page = 0; page < 20; page++) {
    const res = await quietly(() => formats(ctx).list(format, { limit: 100, ...(cursor ? { cursor } : {}) }), { items: [], next: null })
    out.push(...res.items.filter((i) => i.format === format))
    if (!res.next) break
    cursor = res.next
  }
  return out
}

async function read(ctx: Ctx): Promise<Zones> {
  // Dissolved legal entities count too: their people still have days.
  const [entities, locations] = await Promise.all([everyOf(ctx, 'legal-entity@1'), everyOf(ctx, 'location@1')])
  return zonesFrom(
    entities.map((e) => ({ ref: e.ref, timeZone: text(e.timeZone), isDefault: e.isDefault === true })),
    new Map(locations.map((l) => [l.ref, text(l.timeZone)])),
  )
}

/** The time zones HR Core names, read once per action or trigger run. */
export function zonesOf(ctx: Ctx): Promise<Zones> {
  const known = cache.get(ctx)
  if (known) return known
  const zones = read(ctx)
  cache.set(ctx, zones)
  return zones
}

/** Today for a person: in the zone of their employment's work location; without the employment, the company's. */
export const todayOfEmployment = async (ctx: Ctx, e: { location?: string | null; legalEntity?: string | null } | null): Promise<string> => {
  const zones = await zonesOf(ctx)
  return localDay(e ? zones.ofEmployment(e) : zones.company)
}
