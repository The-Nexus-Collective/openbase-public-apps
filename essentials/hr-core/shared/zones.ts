import { isTimeZone, todayIn } from './dates'

/**
 * Which time zone counts a calendar day (OPEN-209). A person's day is their
 * work location's; a legal entity's day is its main location's, the oldest
 * of its locations with a time zone; the company's day, for what belongs to
 * no person and no single legal entity, is the default legal entity's (the
 * oldest), else the oldest location's with a time zone in the workspace.
 * FALLBACK_ZONE counts only where no location names a zone: it is the zone
 * the platform runs app schedules in (SDK `TriggerOn`).
 */
export const FALLBACK_ZONE = 'Europe/Berlin'

export type ZoneLocation = { id: string; legalEntity?: string | null; timeZone?: string | null; createdAt: string }
export type ZoneLegalEntity = { id: string; createdAt: string }

export type Zones = {
  company: string
  /** Every zone a day is counted in: the company's and each work location's. */
  all: string[]
  /** The default legal entity: the oldest one. */
  defaultLegalEntity: string | null
  /** The zone a legal entity names for other apps (legal-entity@1 `timeZone`): null while no location has one. */
  named(legalEntity: string): string | null
  ofLegalEntity(legalEntity: string | null | undefined): string
  ofEmployment(e: { location?: string | null; legalEntity?: string | null }): string
}

const oldestFirst = (a: { id: string; createdAt: string }, b: { id: string; createdAt: string }) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

export function zonesFrom(entities: readonly ZoneLegalEntity[], locations: readonly ZoneLocation[]): Zones {
  const zoned = [...locations].filter((l) => isTimeZone(l.timeZone ?? '')).sort(oldestFirst)
  const byLocation = new Map(zoned.map((l) => [l.id, l.timeZone!]))
  const main = new Map<string, string>()
  for (const l of zoned) if (l.legalEntity && !main.has(l.legalEntity)) main.set(l.legalEntity, l.timeZone!)
  const defaultLegalEntity = [...entities].sort(oldestFirst)[0]?.id ?? null
  const companyNamed = (defaultLegalEntity ? main.get(defaultLegalEntity) : undefined) ?? zoned[0]?.timeZone ?? null
  const company = companyNamed ?? FALLBACK_ZONE
  const named = (legalEntity: string) => main.get(legalEntity) ?? companyNamed
  const ofLegalEntity = (legalEntity: string | null | undefined) => (legalEntity ? main.get(legalEntity) : undefined) ?? company
  return {
    company,
    all: [...new Set([company, ...byLocation.values()])],
    defaultLegalEntity,
    named,
    ofLegalEntity,
    ofEmployment: (e) => (e.location ? byLocation.get(e.location) : undefined) ?? ofLegalEntity(e.legalEntity),
  }
}

const RANK: Record<string, number> = { active: 3, leaving: 3, hired: 2, left: 1 }

/** The employment whose work location counts a person's day: a running one, else one about to start, else the latest. */
export function countingEmployment<E extends { state: string; startDate: string }>(list: readonly E[]): E | undefined {
  return [...list].sort((a, b) => (RANK[b.state] ?? 0) - (RANK[a.state] ?? 0) || b.startDate.localeCompare(a.startDate))[0]
}

/** The day `at` falls on in `timeZone`. The instant comes from `new Date()`, so a workspace clock that shifts it (ADR 0090) keeps working. */
export function localDay(timeZone: string, at: Date = new Date()): string {
  return todayIn(isTimeZone(timeZone) ? timeZone : FALLBACK_ZONE, at)
}

/** The hour of the day (0 to 23) at `at` in a time zone. */
export function localHour(timeZone: string, at: Date = new Date()): number {
  const zone = isTimeZone(timeZone) ? timeZone : FALLBACK_ZONE
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23', numberingSystem: 'latn' }).formatToParts(at).find((p) => p.type === 'hour')?.value
  return Number(hour ?? 0)
}

/**
 * Whether the hourly run must apply the day: some zone's day turned within
 * the last hour, and not the platform's, where the daily run does it at the
 * same time.
 */
export function turnedElsewhere(zones: readonly string[], at: Date = new Date()): boolean {
  if (localHour(FALLBACK_ZONE, at) === 0) return false
  return zones.some((z) => localHour(z, at) === 0)
}
