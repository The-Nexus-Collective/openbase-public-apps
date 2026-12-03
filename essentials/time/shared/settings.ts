/**
 * Company settings of a legal entity (T3, T4, T18). Each record applies from
 * its `validFrom` until the next record of the same legal entity; without
 * one, the defaults apply.
 */

export const LIMITS = {
  closeDay: { min: 1, max: 28 },
  editDays: { min: 0, max: 62 },
  splitHours: { min: 2, max: 14 },
} as const

export type Settings = { closeDay: number; editDays: number; splitHours: number; livePresence: boolean; countDeficits: boolean; coveredHours: number; lowerCap: number; upperCap: number | null; timeOffFactor: number }

export const DEFAULTS: Settings = { closeDay: 10, editDays: 14, splitHours: 4, livePresence: false, countDeficits: true, coveredHours: 0, lowerCap: 0, upperCap: null, timeOffFactor: 1 }

export type SettingsRow = { legalEntity: string; validFrom: string } & { [K in keyof Settings]?: Settings[K] | null }

/** The settings of a legal entity on a day: the latest row from that day back, filled up with the defaults. */
export function settingsOn(rows: readonly SettingsRow[], legalEntity: string, day: string): Settings {
  const row = rows
    .filter((r) => r.legalEntity === legalEntity && r.validFrom <= day)
    .sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0]
  return {
    closeDay: row?.closeDay ?? DEFAULTS.closeDay,
    editDays: row?.editDays ?? DEFAULTS.editDays,
    splitHours: row?.splitHours ?? DEFAULTS.splitHours,
    livePresence: row?.livePresence ?? DEFAULTS.livePresence,
    countDeficits: row?.countDeficits ?? DEFAULTS.countDeficits,
    coveredHours: row?.coveredHours ?? DEFAULTS.coveredHours,
    lowerCap: row?.lowerCap ?? DEFAULTS.lowerCap,
    upperCap: row?.upperCap ?? DEFAULTS.upperCap,
    timeOffFactor: row?.timeOffFactor ?? DEFAULTS.timeOffFactor,
  }
}
