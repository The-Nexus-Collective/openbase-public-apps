import { quietly, text, type ContractItem } from '../shared/hr'
import { localDay, zonesFrom, type Zones } from '../shared/day'
import { reader, type Ctx } from './model'

const cache = new WeakMap<object, Promise<Zones>>()

async function everyOf(ctx: Ctx, format: string): Promise<ContractItem[]> {
  const out: ContractItem[] = []
  let cursor: string | undefined
  for (let page = 0; page < 20; page++) {
    const res = await quietly(() => reader(ctx).list(format, { limit: 100, ...(cursor ? { cursor } : {}) }), { items: [], next: null })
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

/** Today for a person: in the zone of their employment's work location. */
export const todayOfEmployment = async (ctx: Ctx, e: { location?: string | null; legalEntity?: string | null }): Promise<string> => localDay((await zonesOf(ctx)).ofEmployment(e))

/** Today for one legal entity: its close, settings, retention and exports. */
export const todayOfLegalEntity = async (ctx: Ctx, ref: string | null | undefined): Promise<string> => localDay((await zonesOf(ctx)).ofLegalEntity(ref))

/** Today where no person and no single legal entity is involved. */
export const todayOfCompany = async (ctx: Ctx): Promise<string> => localDay((await zonesOf(ctx)).company)
