// Shared by Leave, Time and Payroll data: this folder is identical in the three apps, checked by scripts/essentials/rules-core.mjs.
import type { Country, Day, PackBase, Settings, Value } from './types'

/** ISO 3166-1 alpha-2 in capitals, or null for anything else. */
export function countryCode(raw: string | null | undefined): Country | null {
  const c = raw?.trim().toUpperCase() ?? ''
  return /^[A-Z]{2}$/.test(c) ? c : null
}

/**
 * The pack of an employment: by its legal entity's country, or the neutral pack for a country without one, or
 * none. A move to another legal entity is a new employment, so the pack is fixed per employment.
 */
export function packFor<P extends PackBase>(packs: Readonly<Record<Country, P>>, neutral: P, country: string | null | undefined): P {
  const code = countryCode(country)
  return (code && packs[code]) || neutral
}

/** What HR sees about a legal entity's rules: active and reviewed, active but not reviewed (CP1), or none. */
export function rulesState(pack: PackBase, country: string | null | undefined): 'reviewed' | 'not-reviewed' | 'no-country' | 'no-rules' {
  if (pack.country !== null) return pack.reviewed ? 'reviewed' : 'not-reviewed'
  return countryCode(country) ? 'no-rules' : 'no-country'
}

export type SettingRow = { key: string; value: Value; validFrom: Day }

/** Company settings from their dated rows: on a day, the row with the latest `validFrom` not after it. */
export function createSettings(rows: readonly SettingRow[]): Settings {
  const sorted = [...rows].sort((a, b) => b.validFrom.localeCompare(a.validFrom))
  return {
    get<T extends Value>(key: string, on: Day): T | undefined {
      return sorted.find((r) => r.key === key && r.validFrom <= on)?.value as T | undefined
    },
  }
}

/** The base of a pack for a country without rules: no values, no rooms, no flags, nothing kept by law. */
export const NEUTRAL_BASE: PackBase = {
  country: null,
  firstDay: '2023-01-01',
  values: [],
  rooms: [],
  flags: [],
  reviewed: null,
  // No law sets a period: nothing is deleted until HR sets one for the legal entity.
  retention: () => null,
}
