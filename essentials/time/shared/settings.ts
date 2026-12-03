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

export type Settings = { closeDay: number; editDays: number; splitHours: number; livePresence: boolean; weekly: boolean; approvalExpiryDays: number; countDeficits: boolean; coveredHours: number; lowerCap: number; upperCap: number | null; timeOffFactor: number; clock: boolean; timesheet: boolean; account: boolean; managersCorrect: boolean }

export const DEFAULTS: Settings = { closeDay: 10, editDays: 14, splitHours: 4, livePresence: false, weekly: false, approvalExpiryDays: 30, countDeficits: true, coveredHours: 0, lowerCap: 0, upperCap: null, timeOffFactor: 1, clock: true, timesheet: true, account: true, managersCorrect: true }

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
    weekly: row?.weekly ?? DEFAULTS.weekly,
    approvalExpiryDays: row?.approvalExpiryDays ?? DEFAULTS.approvalExpiryDays,
    countDeficits: row?.countDeficits ?? DEFAULTS.countDeficits,
    coveredHours: row?.coveredHours ?? DEFAULTS.coveredHours,
    lowerCap: row?.lowerCap ?? DEFAULTS.lowerCap,
    upperCap: row?.upperCap ?? DEFAULTS.upperCap,
    timeOffFactor: row?.timeOffFactor ?? DEFAULTS.timeOffFactor,
    clock: DEFAULTS.clock,
    timesheet: DEFAULTS.timesheet,
    account: DEFAULTS.account,
    managersCorrect: DEFAULTS.managersCorrect,
  }
}

/** The fields a policy may set for the people assigned to it, over their legal entity's settings. */
export const POLICY_FIELDS = ['editDays', 'splitHours', 'weekly', 'countDeficits', 'coveredHours', 'lowerCap', 'upperCap', 'timeOffFactor', 'clock', 'timesheet', 'account', 'managersCorrect'] as const
export type PolicyField = (typeof POLICY_FIELDS)[number]
export type PolicyRow = { id: string } & { [K in PolicyField]?: Settings[K] | null }
export type AssignmentRow = { person: string; policy: string; from: string; to?: string | null }

/** The assignment of a person on a day: the latest one started by then and not ended; none falls back to the legal entity. */
export function assignmentOn(rows: readonly AssignmentRow[], person: string, day: string): AssignmentRow | null {
  return rows.filter((a) => a.person === person && a.from <= day && (!a.to || day <= a.to)).sort((a, b) => (a.from < b.from ? 1 : -1))[0] ?? null
}

/** A legal entity's settings with the person's policy laid over them: each field the policy sets wins. */
export function withPolicy(base: Settings, policy: PolicyRow | null): Settings {
  if (!policy) return base
  const out: Settings = { ...base }
  for (const k of POLICY_FIELDS) {
    const v = policy[k]
    if (v !== null && v !== undefined) (out as Record<string, unknown>)[k] = v
  }
  return out
}
