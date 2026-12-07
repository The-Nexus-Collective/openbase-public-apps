import { localDay, zonesFrom, type ZoneEntity, type Zones } from '../shared/day'
import { formats, quietly, type Item } from './hr'
import type { Ctx } from './model'

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** Every record of an HR Core format the caller may read, dissolved legal entities too: their people still need a day. */
async function everyOf(ctx: Ctx, format: string): Promise<Item[]> {
  const out: Item[] = []
  let cursor: string | undefined
  for (let page = 0; page < 10; page++) {
    const res = await quietly(() => formats(ctx).list(format, { limit: 100, ...(cursor ? { cursor } : {}) }), { items: [], next: null })
    out.push(...res.items.filter((i) => !i.format || i.format === format))
    if (!res.next) break
    cursor = res.next
  }
  return out
}

const cache = new WeakMap<object, Promise<Zones>>()

/** The zones HR Core names, read once per action or trigger. Without HR Core's answer every day counts in FALLBACK_ZONE. */
export function zonesOf(ctx: Ctx): Promise<Zones> {
  const had = cache.get(ctx)
  if (had) return had
  const read = (async () => {
    const [entities, locations] = await Promise.all([everyOf(ctx, 'legal-entity@1'), everyOf(ctx, 'location@1')])
    const named: ZoneEntity[] = entities.map((e) => ({ ref: e.ref, timeZone: text(e.timeZone), isDefault: e.isDefault === true }))
    return zonesFrom(named, new Map(locations.map((l) => [l.ref, text(l.timeZone)])))
  })()
  cache.set(ctx, read)
  return read
}

/** What a run knows of where its person works: the legal entity, and the location among the facts it copied. */
export type RunPlace = { legalEntity?: string | null; facts?: unknown }

/** The zone a run's days count in: its employment's. */
export function zoneOfRun(zones: Zones, run: RunPlace): string {
  const facts = (run.facts ?? {}) as Record<string, unknown>
  return zones.ofEmployment({ location: text(facts.location), legalEntity: text(run.legalEntity) ?? text(facts.legalEntity) })
}

/** Today for a run's person. */
export async function runDay(ctx: Ctx, run: RunPlace): Promise<string> {
  return localDay(zoneOfRun(await zonesOf(ctx), run))
}

/** Today for the person of an employment. */
export async function employmentDay(ctx: Ctx, employment: { location?: string | null; legalEntity?: string | null }): Promise<string> {
  return localDay((await zonesOf(ctx)).ofEmployment(employment))
}

/** Today for the company: templates, digests, report defaults. */
export async function companyDay(ctx: Ctx): Promise<string> {
  return localDay((await zonesOf(ctx)).company)
}
