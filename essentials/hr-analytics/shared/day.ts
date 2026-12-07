/**
 * Calendar days in the time zone HR Core names (location@1 and legal-entity@1 `timeZone`, legal-entity@1 `isDefault`).
 * FALLBACK_ZONE counts only when HR Core names none: it is the zone the platform runs app schedules in (SDK `TriggerOn`).
 */
export const FALLBACK_ZONE = 'Europe/Berlin'

const known = new Map<string, boolean>()

/** A non-empty IANA zone this runtime knows; anything else counts as no zone. */
export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone) return false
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

/** The day `at` falls on in `timeZone`, as YYYY-MM-DD; an empty or unknown zone counts in FALLBACK_ZONE. */
export function localDay(timeZone: string | null | undefined, at: Date = new Date()): string {
  const zone = isTimeZone(timeZone) ? timeZone : FALLBACK_ZONE
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', numberingSystem: 'latn' }).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

export type ZoneEntity = { ref: string; timeZone: string | null; isDefault: boolean }

export type Zones = {
  /** The zone of days that belong to no person and no single legal entity. */
  company: string
  ofLegalEntity(ref: string | null | undefined): string
  /** The zone of a person's days: their location's, else their legal entity's. */
  ofEmployment(e: { location?: string | null; legalEntity?: string | null }): string
}

/**
 * HR Core's rule over what it names: the company zone is the default legal
 * entity's, a legal entity's is its own else the company's, an employment's
 * is its location's else its legal entity's. FALLBACK_ZONE only when none is named.
 */
export function zonesFrom(entities: readonly ZoneEntity[], locations: ReadonlyMap<string, string | null>): Zones {
  const byRef = new Map(entities.map((e) => [e.ref, e]))
  const fallback = entities.find((e) => e.isDefault)?.timeZone
  const company = isTimeZone(fallback) ? fallback : FALLBACK_ZONE
  const ofLegalEntity = (ref: string | null | undefined): string => {
    const own = ref ? byRef.get(ref)?.timeZone : null
    return isTimeZone(own) ? own : company
  }
  return {
    company,
    ofLegalEntity,
    ofEmployment(e) {
      const own = e.location ? locations.get(e.location) : null
      return isTimeZone(own) ? own : ofLegalEntity(e.legalEntity)
    },
  }
}
