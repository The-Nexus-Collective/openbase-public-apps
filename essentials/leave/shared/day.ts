/**
 * Calendar days in the time zone HR Core names (location@1 and legal-entity@1 `timeZone`, legal-entity@1 `isDefault`).
 * FALLBACK_ZONE counts only when HR Core names none: it is the zone the platform runs app schedules in (SDK `TriggerOn`).
 */
export const FALLBACK_ZONE = 'Europe/Berlin'

const checked = new Map<string, boolean>()

/** Whether `zone` is an IANA time zone this runtime knows. */
export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone) return false
  let ok = checked.get(zone)
  if (ok === undefined) {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: zone })
      ok = true
    } catch {
      ok = false
    }
    checked.set(zone, ok)
  }
  return ok
}

/**
 * The day `at` falls on in `timeZone`, as YYYY-MM-DD; an empty or unknown zone counts in FALLBACK_ZONE. The instant
 * comes from `new Date()`, never a fixed clock: a workspace clock (ADR 0090) shifts Date in test workspaces.
 */
export function localDay(timeZone: string | null | undefined, at: Date = new Date()): string {
  const zone = isTimeZone(timeZone) ? timeZone : FALLBACK_ZONE
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', numberingSystem: 'latn' }).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** A legal entity as far as its days go. */
export type ZoneEntity = { ref: string; timeZone: string | null; isDefault: boolean }

export type Zones = {
  /** The zone of days that belong to no person and no legal entity. */
  company: string
  ofLegalEntity(ref: string | null | undefined): string
  /** The zone of a person's days: their work location's. */
  ofEmployment(e: { location?: string | null; legalEntity?: string | null }): string
}

/**
 * HR Core's rule over what it names: the company counts in the default legal entity's zone, a legal entity in its
 * own (else the company's), an employment in its location's (else its legal entity's). An unknown zone counts as none.
 */
export function zonesFrom(entities: readonly ZoneEntity[], locations: ReadonlyMap<string, string | null>): Zones {
  const own = entities.find((e) => e.isDefault)?.timeZone
  const company = isTimeZone(own) ? own : FALLBACK_ZONE
  const byRef = new Map(entities.map((e) => [e.ref, e.timeZone]))
  const ofLegalEntity = (ref: string | null | undefined): string => {
    const zone = ref ? byRef.get(ref) : null
    return isTimeZone(zone) ? zone : company
  }
  return {
    company,
    ofLegalEntity,
    ofEmployment(e) {
      const zone = e.location ? locations.get(e.location) : null
      return isTimeZone(zone) ? zone : ofLegalEntity(e.legalEntity)
    },
  }
}
