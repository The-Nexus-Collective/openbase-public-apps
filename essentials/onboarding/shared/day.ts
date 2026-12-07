/**
 * Calendar days in the time zone HR Core names (location@1 and legal-entity@1 `timeZone`, legal-entity@1 `isDefault`).
 * FALLBACK_ZONE counts only when HR Core names none: it is the zone the platform runs app schedules in (SDK `TriggerOn`).
 */
export const FALLBACK_ZONE = 'Europe/Berlin'

/** A non-empty IANA zone the runtime knows. */
export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone) return false
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

const zoneOr = (zone: string | null | undefined) => (isTimeZone(zone) ? zone : FALLBACK_ZONE)

function wallClock(timeZone: string, at: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', numberingSystem: 'latn' }).formatToParts(at)
  return Object.fromEntries(parts.map((p) => [p.type, p.value]))
}

/**
 * The day `at` falls on in `timeZone`, as YYYY-MM-DD; an empty or unknown zone counts in FALLBACK_ZONE.
 * The instant comes from `new Date()`, never a stored clock: a workspace clock (ADR 0090) moves `Date` in test workspaces.
 */
export function localDay(timeZone: string | null | undefined, at: Date = new Date()): string {
  const c = wallClock(zoneOr(timeZone), at)
  return `${c.year}-${c.month}-${c.day}`
}

/** The instant the clocks in `timeZone` show `time` (HH:MM) on `day`, as ISO; at a skipped hour, the hour after. */
export function atLocalTime(day: string, time: string, timeZone: string | null | undefined): string {
  const zone = zoneOr(timeZone)
  const wanted = Date.parse(`${day}T${time}:00.000Z`)
  const offsetAt = (ms: number) => {
    const c = wallClock(zone, new Date(ms))
    return Date.UTC(Number(c.year), Number(c.month) - 1, Number(c.day), Number(c.hour), Number(c.minute), Number(c.second)) - ms
  }
  // The offset at a first guess can differ from the offset at the answer around a clock change: a second pass settles it.
  const first = wanted - offsetAt(wanted)
  return new Date(wanted - offsetAt(first)).toISOString()
}

export type ZoneEntity = { ref: string; timeZone: string | null; isDefault: boolean }

export type Zones = {
  /** The company's zone: the default legal entity's. */
  company: string
  ofLegalEntity(ref: string | null | undefined): string
  /** A person's day: their location's zone, else their legal entity's. */
  ofEmployment(e: { location?: string | null; legalEntity?: string | null }): string
}

/**
 * HR Core's rule over what it names: the company zone is the default legal entity's, else FALLBACK_ZONE; a legal
 * entity counts in its own zone, else the company's; an employment in its location's, else its legal entity's.
 * An unknown zone counts as none.
 */
export function zonesFrom(entities: readonly ZoneEntity[], locations: ReadonlyMap<string, string | null>): Zones {
  const byEntity = new Map(entities.filter((e) => isTimeZone(e.timeZone)).map((e) => [e.ref, e.timeZone as string]))
  const fallback = entities.find((e) => e.isDefault && isTimeZone(e.timeZone))?.timeZone
  const company = isTimeZone(fallback) ? fallback : FALLBACK_ZONE
  const ofLegalEntity = (ref: string | null | undefined) => (ref ? byEntity.get(ref) : undefined) ?? company
  return {
    company,
    ofLegalEntity,
    ofEmployment: (e) => {
      const own = e.location ? locations.get(e.location) : null
      return isTimeZone(own) ? own : ofLegalEntity(e.legalEntity)
    },
  }
}
