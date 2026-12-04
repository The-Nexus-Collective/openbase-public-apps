/** Where the month's variable items come from (P8). */
export const VARIABLE_ITEMS = ['previous-month', 'same-month'] as const
export type VariableItems = (typeof VARIABLE_ITEMS)[number]

/** How the pro rata hint of an entry or exit month divides pay (P7). */
export const PRORATION = ['calendar-days', 'thirty-days', 'working-days'] as const
export type Proration = (typeof PRORATION)[number]

/** HR Core's relationships (`employment@1.relationship`), which a legal entity may keep off payroll. */
export const RELATIONSHIPS = ['employee', 'managing-director', 'apprentice', 'intern', 'working-student', 'contractor'] as const

export type SettingsRow = {
  legalEntity: string
  validFrom: string
  notOnPayroll?: unknown
  variableItems?: VariableItems | null
  payDay?: number | null
  reminderDay?: number | null
  proration?: Proration | null
}

export type Settings = { notOnPayroll: string[]; variableItems: VariableItems; payDay: number | null; reminderDay: number | null; proration: Proration }

export const DEFAULTS: Settings = { notOnPayroll: [], variableItems: 'previous-month', payDay: null, reminderDay: null, proration: 'calendar-days' }

/** The settings of a legal entity on a day: the row with the latest `validFrom` not after it, the defaults for what it leaves empty. */
export function settingsOn(rows: readonly SettingsRow[], legalEntity: string, on: string): Settings {
  const row = rows.filter((r) => r.legalEntity === legalEntity && r.validFrom <= on).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]
  if (!row) return DEFAULTS
  return {
    notOnPayroll: Array.isArray(row.notOnPayroll) ? (row.notOnPayroll as unknown[]).filter((r): r is string => typeof r === 'string') : DEFAULTS.notOnPayroll,
    variableItems: row.variableItems ?? DEFAULTS.variableItems,
    payDay: row.payDay ?? DEFAULTS.payDay,
    reminderDay: row.reminderDay ?? DEFAULTS.reminderDay,
    proration: row.proration ?? DEFAULTS.proration,
  }
}
