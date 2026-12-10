import { countingEmployment, localDay, turnedElsewhere, zonesFrom, type Zones } from '../shared/zones'
import { listAll, type Ctx, type Rec } from './model'

type Read = { zones: Zones; entities: readonly Rec<'legalEntities'>[]; locations: readonly Rec<'locations'>[] }

async function read(ctx: Ctx): Promise<Read> {
  const [entities, locations] = await Promise.all([listAll(ctx, 'legalEntities'), listAll(ctx, 'locations')])
  return { zones: zonesOfLists(entities, locations), entities, locations }
}

function zonesOfLists(entities: readonly Rec<'legalEntities'>[], locations: readonly Rec<'locations'>[]): Zones {
  return zonesFrom(
    entities.map((e) => ({ id: e.id, createdAt: String(e.createdAt ?? '') })),
    locations.map((l) => ({ id: l.id, legalEntity: l.legalEntity ?? null, timeZone: l.timeZone ?? null, createdAt: String(l.createdAt ?? '') })),
  )
}

const cache = new WeakMap<object, Promise<Read>>()

function readOnce(ctx: Ctx): Promise<Read> {
  let zones = cache.get(ctx)
  if (!zones) {
    zones = read(ctx)
    cache.set(ctx, zones)
  }
  return zones
}

/** The time zones of the workspace, read once per action or trigger run; a change of locations or legal entities reads them again. */
export async function zonesOf(ctx: Ctx): Promise<Zones> {
  return (await readOnce(ctx)).zones
}

/** The legal entities and locations the time zones were read from in this run. */
export async function zoneRecords(ctx: Ctx): Promise<Pick<Read, 'entities' | 'locations'>> {
  const { entities, locations } = await readOnce(ctx)
  return { entities, locations }
}

export type Days = {
  zones: Zones
  company: string
  ofLegalEntity(legalEntity: string | null | undefined): string
  /** The person's day: in the zone of the employment's work location. */
  of(e: { location?: string | null; legalEntity?: string | null }): string
}

/** Today, as the company, each legal entity and each person count it at this moment. */
export async function daysOf(ctx: Ctx): Promise<Days> {
  const zones = await zonesOf(ctx)
  const at = new Date()
  const memo = new Map<string, string>()
  const day = (zone: string) => {
    let d = memo.get(zone)
    if (!d) {
      d = localDay(zone, at)
      memo.set(zone, d)
    }
    return d
  }
  return { zones, company: day(zones.company), ofLegalEntity: (l) => day(zones.ofLegalEntity(l)), of: (e) => day(zones.ofEmployment(e)) }
}

/** Whether a work location's day turned within the last hour, outside the hour the daily run covers. */
export async function zoneTurnedDay(ctx: Ctx): Promise<boolean> {
  return turnedElsewhere((await zonesOf(ctx)).all)
}

/** The person's day today. */
export async function dayOf(ctx: Ctx, e: { location?: string | null; legalEntity?: string | null }): Promise<string> {
  return (await daysOf(ctx)).of(e)
}

export async function companyDay(ctx: Ctx): Promise<string> {
  return (await daysOf(ctx)).company
}

/** A person's day today; the company's for someone without an employment. */
export async function personDay(ctx: Ctx, employee: string): Promise<string> {
  const [days, list] = await Promise.all([daysOf(ctx), listAll(ctx, 'employments', { employee })])
  const e = countingEmployment(list)
  return e ? days.of(e) : days.company
}

export type PersonDay = (employee: string | null | undefined) => string

/** Everyone's day today, for a run over many people. */
export async function personDaysOf(ctx: Ctx, days?: Days): Promise<PersonDay> {
  const [d, list] = await Promise.all([days ?? daysOf(ctx), listAll(ctx, 'employments')])
  const by = new Map<string, Rec<'employments'>[]>()
  for (const e of list) by.set(e.employee, [...(by.get(e.employee) ?? []), e])
  const memo = new Map<string, string>()
  return (employee) => {
    if (!employee) return d.company
    let day = memo.get(employee)
    if (!day) {
      const e = countingEmployment(by.get(employee) ?? [])
      day = e ? d.of(e) : d.company
      memo.set(employee, day)
    }
    return day
  }
}

/**
 * Writes the zones other apps read (legal-entity@1 `timeZone` and
 * `isDefault`) where they changed, after locations or legal entities
 * changed and in the daily run.
 */
export async function refreshZones(ctx: Ctx): Promise<Rec<'legalEntities'>[]> {
  cache.delete(ctx)
  const [entities, locations] = await Promise.all([listAll(ctx, 'legalEntities'), listAll(ctx, 'locations')])
  const zones = zonesOfLists(entities, locations)
  cache.set(ctx, Promise.resolve({ zones, entities, locations }))
  const out: Rec<'legalEntities'>[] = []
  for (const e of entities) {
    const timeZone = zones.named(e.id)
    const isDefault = e.id === zones.defaultLegalEntity
    out.push((e.timeZone ?? null) === timeZone && (e.isDefault ?? false) === isDefault ? e : await ctx.db.collection('legalEntities').update(e.id, { timeZone, isDefault }))
  }
  cache.set(ctx, Promise.resolve({ zones, entities: out, locations }))
  return out
}
