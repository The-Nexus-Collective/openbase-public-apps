import { f } from '@openbase/app-sdk'
import { defineAction } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { localDay, zonesFrom, type ZoneEntity, type Zones } from '../shared/day'
import { employmentsOfAccount, quietly, runsOn, text, type ContractItem, type Employment } from '../shared/hr'
import { reader, type Ctx } from './model'

/** Reads at most this many pages of 100 legal entities or locations. */
const MAX_PAGES = 20

/** Every record of a contract, or none where no app holds it or HR Core refuses: the days then count in the fallback zone. */
async function all(ctx: Ctx, format: string): Promise<ContractItem[]> {
  const out: ContractItem[] = []
  let cursor: string | undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await quietly(() => reader(ctx).list(format, { limit: 100, ...(cursor ? { cursor } : {}) }), { items: [], next: null })
    out.push(...page.items.filter((item) => item.format === format))
    if (!page.next) break
    cursor = page.next
  }
  return out
}

async function read(ctx: Ctx): Promise<Zones> {
  // Dissolved legal entities stay in: their people's past and last days still count in their zone.
  const [entities, locations] = await Promise.all([all(ctx, 'legal-entity@1'), all(ctx, 'location@1')])
  return zonesFrom(
    entities.map((e): ZoneEntity => ({ ref: e.ref, timeZone: text(e.timeZone), isDefault: e.isDefault === true })),
    new Map(locations.map((l) => [l.ref, text(l.timeZone)])),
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

const jobs = new WeakMap<object, Map<string, Promise<ContractItem | null>>>()

function employmentItem(ctx: Ctx, ref: string): Promise<ContractItem | null> {
  let seen = jobs.get(ctx)
  if (!seen) {
    seen = new Map()
    jobs.set(ctx, seen)
  }
  let item = seen.get(ref)
  if (!item) {
    item = quietly(() => reader(ctx).get(ref), null).then((i) => (i?.format === 'employment@1' ? i : null))
    seen.set(ref, item)
  }
  return item
}

/**
 * The zone of an employment's days by its ref, as stored on Time's own records; without the
 * employment in HR Core, its legal entity's, else the company's.
 */
export async function zoneOfEmployment(ctx: Ctx, employment: string | null | undefined, legalEntity: string | null | undefined, lastResort?: string | null): Promise<string> {
  const zones = await zonesOf(ctx)
  const item = employment ? await employmentItem(ctx, employment) : null
  return zones.ofEmployment({ location: text(item?.location), legalEntity: text(item?.legalEntity) ?? legalEntity ?? null }, lastResort)
}

export type Running = { employment: Employment; zone: string; day: string }

/** A person's employments that run at an instant, each on its own day in its own zone. */
export async function runningAt(ctx: Ctx, person: string, at: string | number | Date, lastResort?: string | null): Promise<Running[]> {
  const [zones, list] = await Promise.all([zonesOf(ctx), employmentsOfAccount(reader(ctx), person)])
  return list
    .map((employment) => {
      const zone = zones.ofEmployment(employment, lastResort)
      return { employment, zone, day: localDay(at, zone) }
    })
    .filter((r) => runsOn(r.employment, r.day))
}

/** The zone of a person's days: their first running employment's; without one, the company's (or `lastResort` where HR Core names none). */
export async function zoneOfPerson(ctx: Ctx, person: string, lastResort?: string | null): Promise<string> {
  const [first] = await runningAt(ctx, person, new Date(), lastResort)
  return first?.zone ?? (await zonesOf(ctx)).ofEmployment({}, lastResort)
}

export const dayZones = defineAction(
  app,
  {
    description:
      'The time zones the screens count today in, as the server does: `company` for days of no one person (the default legal entity’s zone), `mine` for the calling person’s own days (their running employment’s location, else its legal entity, else the company). The device zone counts only where HR Core names none.',
    effect: 'read',
    input: { timeZone: f.string({ maxLength: 60, label: 'Device time zone', description: 'Used only when HR Core names no time zone at all, as for an entry.' }) },
    output: { company: f.string({ required: true }), mine: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const zones = await zonesOf(ctx)
    const mine = ctx.user.app ? zones.company : await zoneOfPerson(ctx, ctx.user.id, input.timeZone)
    return { company: zones.company, mine }
  },
)
