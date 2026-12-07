/**
 * Calendar days in the time zone HR Core names (location@1 and legal-entity@1 `timeZone`, legal-entity@1 `isDefault`).
 * FALLBACK_ZONE counts only when HR Core names none: it is the zone the platform runs app schedules in (SDK `TriggerOn`).
 */
export const FALLBACK_ZONE = 'Europe/Berlin'

const checked = new Map<string, boolean>()

/** A non-empty IANA zone this runtime knows. */
export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone) return false
  const known = checked.get(zone)
  if (known !== undefined) return known
  let ok = true
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone })
  } catch {
    ok = false
  }
  checked.set(zone, ok)
  return ok
}

/** The day `at` falls on in `timeZone`, as YYYY-MM-DD; an empty or unknown zone counts in FALLBACK_ZONE. */
export function localDay(timeZone: string | null | undefined, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: isTimeZone(timeZone) ? timeZone : FALLBACK_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', numberingSystem: 'latn' }).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

export type ZoneEntity = { ref: string; timeZone: string | null; isDefault: boolean }
export type Zones = {
  company: string
  ofLegalEntity(ref: string | null | undefined): string
  ofEmployment(e: { location?: string | null; legalEntity?: string | null }): string
}

/**
 * HR Core's rule over what it names: the company counts in the default legal
 * entity's zone, a legal entity in its own or else the company's, a person in
 * their work location's or else their legal entity's.
 */
export function zonesFrom(entities: readonly ZoneEntity[], locations: ReadonlyMap<string, string | null>): Zones {
  const byRef = new Map(entities.map((e) => [e.ref, e.timeZone]))
  const main = entities.find((e) => e.isDefault)?.timeZone
  const company = isTimeZone(main) ? main : FALLBACK_ZONE
  const ofLegalEntity = (ref: string | null | undefined): string => {
    const zone = ref ? byRef.get(ref) : null
    return isTimeZone(zone) ? zone : company
  }
  return {
    company,
    ofLegalEntity,
    ofEmployment: (e) => {
      const zone = e.location ? locations.get(e.location) : null
      return isTimeZone(zone) ? zone : ofLegalEntity(e.legalEntity)
    },
  }
}
