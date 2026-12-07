import type { Day } from '../rules/core'
import { localDay, zonesFrom, type ZoneEntity, type Zones } from '../shared/day'
import { formats, type Employment } from './hr'
import type { Ctx } from './model'

/** Reads at most this many pages of 100 legal entities or locations. */
const MAX_PAGES = 20

type Item = Record<string, unknown> & { ref: string }

/** Every record of a contract, or none where no app holds it or HR Core refuses: the days then count in the fallback zone. */
async function quietly(ctx: Ctx, format: string): Promise<Item[]> {
  const out: Item[] = []
  let cursor: string | undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await formats(ctx)
      .list(format, { limit: 100, ...(cursor ? { cursor } : {}) })
      .catch(() => ({ items: [] as Item[], next: null }))
    out.push(...page.items)
    if (!page.next) break
    cursor = page.next
  }
  return out
}

const zoneOf = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

async function read(ctx: Ctx): Promise<Zones> {
  // Dissolved legal entities stay in: their people's past and last days still count in their zone.
  const [entities, locations] = await Promise.all([quietly(ctx, 'legal-entity@1'), quietly(ctx, 'location@1')])
  return zonesFrom(
    entities.map((e): ZoneEntity => ({ ref: e.ref, timeZone: zoneOf(e.timeZone), isDefault: e.isDefault === true })),
    new Map(locations.map((l) => [l.ref, zoneOf(l.timeZone)])),
  )
}

const cache = new WeakMap<object, Promise<Zones>>()

/** HR Core's zones, read once per action or trigger run. */
export function zonesOf(ctx: Ctx): Promise<Zones> {
  let zones = cache.get(ctx)
  if (!zones) {
    zones = read(ctx)
    cache.set(ctx, zones)
  }
  return zones
}

/** The person's day today, in the zone of the employment's location; the company's day without an employment. */
export async function dayOf(ctx: Ctx, employment: Pick<Employment, 'location' | 'legalEntity'> | null): Promise<Day> {
  const zones = await zonesOf(ctx)
  return localDay(employment ? zones.ofEmployment(employment) : zones.company)
}

/** The legal entity's day today; the company's for none or every legal entity (`*`). */
export async function entityDay(ctx: Ctx, legalEntity: string | null | undefined): Promise<Day> {
  return localDay((await zonesOf(ctx)).ofLegalEntity(legalEntity))
}

/** The employment that runs on its person's day, or the next one to start. */
export async function runningEmployment(ctx: Ctx, list: readonly Employment[]): Promise<Employment | null> {
  const zones = await zonesOf(ctx)
  const days = list.map((e) => ({ e, day: localDay(zones.ofEmployment(e)) }))
  return days.find(({ e, day }) => e.start <= day && (!e.exit || day <= e.exit))?.e ?? days.find(({ e, day }) => e.start > day)?.e ?? null
}
