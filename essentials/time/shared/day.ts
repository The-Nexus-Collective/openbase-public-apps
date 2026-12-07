/**
 * Calendar days in the time zone HR Core names (location@1 and legal-entity@1 `timeZone`, legal-entity@1 `isDefault`).
 * FALLBACK_ZONE counts only when HR Core names none: it is the zone the platform runs app schedules in (SDK `TriggerOn`).
 */
export const FALLBACK_ZONE = 'Europe/Berlin'

const known = new Map<string, boolean>()

/** A non-empty IANA zone this runtime knows; anything else counts as no zone. */
export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone || zone.length > 60) return false
  const hit = known.get(zone)
  if (hit !== undefined) return hit
  let ok = true
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone })
  } catch {
    ok = false
  }
  known.set(zone, ok)
  return ok
}

/**
 * The calendar day an instant falls on in a time zone, as YYYY-MM-DD; an empty or unknown zone counts in
 * FALLBACK_ZONE. Time keeps the instant first: an entry's workday is the day of its start, not of now.
 */
export function localDay(instant: string | number | Date, timeZone: string | null | undefined): string {
  const zone = isTimeZone(timeZone) ? timeZone : FALLBACK_ZONE
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', numberingSystem: 'latn' }).formatToParts(new Date(instant))
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** Today in a time zone. The instant comes from `new Date()`, which a workspace clock (ADR 0090) shifts in test workspaces. */
export function today(timeZone: string | null | undefined): string {
  return localDay(new Date(), timeZone)
}

export type ZoneEntity = { ref: string; timeZone: string | null; isDefault: boolean }

export type Zones = {
  /** The zone of days that belong to no person and no single legal entity. */
  company: string
  ofLegalEntity(ref: string | null | undefined): string
  /**
   * The zone of a person's days: their location's, else their legal entity's. `lastResort` (the zone a device
   * sent) counts only where HR Core names no zone at all, before FALLBACK_ZONE.
   */
  ofEmployment(e: { location?: string | null; legalEntity?: string | null }, lastResort?: string | null): string
}

/**
 * HR Core's rule over what it names: the company zone is the default legal
 * entity's, a legal entity's is its own else the company's, an employment's
 * is its location's else its legal entity's. FALLBACK_ZONE only when none is named.
 */
export function zonesFrom(entities: readonly ZoneEntity[], locations: ReadonlyMap<string, string | null>): Zones {
  const byRef = new Map(entities.map((e) => [e.ref, e]))
  const named = entities.find((e) => e.isDefault)?.timeZone
  const company = isTimeZone(named) ? named : FALLBACK_ZONE
  const namedOf = (ref: string | null | undefined): string | null => {
    const own = ref ? byRef.get(ref)?.timeZone : null
    if (isTimeZone(own)) return own
    return isTimeZone(named) ? named : null
  }
  return {
    company,
    ofLegalEntity: (ref) => namedOf(ref) ?? FALLBACK_ZONE,
    ofEmployment(e, lastResort) {
      const own = e.location ? locations.get(e.location) : null
      if (isTimeZone(own)) return own
      return namedOf(e.legalEntity) ?? (isTimeZone(lastResort) ? lastResort : FALLBACK_ZONE)
    },
  }
}
