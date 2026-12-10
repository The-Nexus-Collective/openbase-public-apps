import { localDay, type Ctx } from './model'

/**
 * What Compensation reads from HR Core (ADR 0007) through `ctx.formats`, as the person using it: HR Core decides what
 * they may read, so pay shows only for HR with the pay right (C7). Without HR Core, or when a read is refused, it finds
 * nothing.
 */
export const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export type Item = Record<string, unknown> & { ref: string; format?: string; state?: string | null }
type Loose = {
  get(ref: string): Promise<Item | null>
  list(format: string, query?: { where?: Record<string, string>; limit?: number; cursor?: string }): Promise<{ items: Item[]; next: string | null }>
}
export const formats = (ctx: Ctx) => ctx.formats as unknown as Loose

/** A holder that refuses a read gives nothing; Compensation never fails because HR Core said no. */
export async function quietly<T>(work: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await work()
  } catch {
    return empty
  }
}

/** Every record of a contract the caller may read, up to 5,000, optionally filtered by one field. */
export async function everyOf(ctx: Ctx, format: string, where?: Record<string, string>): Promise<Item[]> {
  const out: Item[] = []
  let cursor: string | undefined
  for (let page = 0; page < 50; page++) {
    const res = await quietly(() => formats(ctx).list(format, { limit: 100, ...(where ? { where } : {}), ...(cursor ? { cursor } : {}) }), { items: [], next: null })
    out.push(...res.items.filter((i) => !i.format || i.format === format))
    if (!res.next) break
    cursor = res.next
  }
  return out
}

export type Job = { ref: string; name: string; family: string | null; track: string | null; level: string | null; levelRank: number | null; grade: string | null }

/**
 * HR Core's job catalog (`job@1`, C2) with the names of each job's family (`job-family@1`) and level (`job-level@1`:
 * track, order, grade), sorted by family, track, level and name.
 */
export async function jobsOf(ctx: Ctx): Promise<Job[]> {
  const [items, families, levels] = await Promise.all([everyOf(ctx, 'job@1'), everyOf(ctx, 'job-family@1'), everyOf(ctx, 'job-level@1')])
  const family = new Map(families.map((f) => [f.ref, text(f.name)]))
  const level = new Map(levels.map((l) => [l.ref, l]))
  const jobs = items.map((i): Job => {
    const l = text(i.level) ? level.get(text(i.level) as string) : undefined
    return { ref: i.ref, name: text(i.name) ?? '', family: text(i.family) ? (family.get(text(i.family) as string) ?? null) : null, track: text(l?.track), level: text(l?.name), levelRank: num(l?.rank), grade: text(l?.grade) }
  })
  return jobs.sort((a, b) => (a.family ?? '').localeCompare(b.family ?? '') || (a.track ?? '').localeCompare(b.track ?? '') || (a.levelRank ?? 0) - (b.levelRank ?? 0) || a.name.localeCompare(b.name))
}

export type Binding = 'none' | 'bound' | 'applying'
/** A legal entity or location of HR Core; `establishment` for a location, the binding and works council for a legal entity. */
export type Place = { ref: string; name: string; legalEntity: string | null; timeZone: string | null; isDefault: boolean; country: string | null; fullTimeHours: number | null; currency: string | null; establishment: string | null; collectiveBinding: Binding; worksCouncil: boolean }

const placeOf = (i: Item): Place => ({
  ref: i.ref,
  name: text(i.name) ?? '',
  legalEntity: text(i.legalEntity),
  timeZone: text(i.timeZone),
  isDefault: i.isDefault === true,
  country: text(i.country),
  fullTimeHours: num(i.fullTimeHours),
  currency: text(i.currency),
  establishment: text(i.establishment),
  collectiveBinding: (['bound', 'applying'] as const).find((b) => b === i.collectiveBinding) ?? 'none',
  worksCouncil: i.worksCouncil === true,
})

/** Legal entities and locations as HR Core names them. */
export async function placesOf(ctx: Ctx): Promise<{ entities: Place[]; locations: Place[] }> {
  const [entities, locations] = await Promise.all([everyOf(ctx, 'legal-entity@1'), everyOf(ctx, 'location@1')])
  return { entities: entities.map(placeOf), locations: locations.map(placeOf) }
}

/** Today for the company: in the zone of HR Core's default legal entity, else the platform's. */
export function companyDay(entities: readonly Place[]): string {
  const main = entities.find((e) => e.isDefault) ?? entities[0]
  return localDay(main?.timeZone)
}

/** The record of a dated contract in effect on a day: the latest that started on or before it and has not ended. */
export function inEffect(items: readonly Item[], day: string): Item | null {
  return (
    [...items]
      .filter((i) => (text(i.validFrom) ?? '') <= day && (!text(i.validTo) || (text(i.validTo) as string) >= day))
      .sort((a, b) => (text(b.validFrom) ?? '').localeCompare(text(a.validFrom) ?? ''))[0] ?? null
  )
}

/** A person's name as HR Core shows it. */
export const nameOf = (p: Item | null | undefined): string => {
  if (!p) return ''
  return text(p.displayName) ?? [text(p.firstName), text(p.lastName)].filter(Boolean).join(' ')
}
