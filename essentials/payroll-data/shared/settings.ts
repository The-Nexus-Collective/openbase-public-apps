import type { ReadablePart } from './exports'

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
  fourEyes?: boolean | null
  exportColumns?: unknown
}

export type Settings = { notOnPayroll: string[]; variableItems: VariableItems; payDay: number | null; reminderDay: number | null; proration: Proration; fourEyes: boolean; exportColumns: ReadablePart[] }

export const DEFAULTS: Settings = { notOnPayroll: [], variableItems: 'previous-month', payDay: null, reminderDay: null, proration: 'calendar-days', fourEyes: false, exportColumns: [] }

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
    fourEyes: row.fourEyes ?? DEFAULTS.fourEyes,
    exportColumns: Array.isArray(row.exportColumns) ? (row.exportColumns as ReadablePart[]) : DEFAULTS.exportColumns,
  }
}

export const CLOSE_STATES = ['open', 'inApproval', 'closed'] as const
export type CloseState = (typeof CLOSE_STATES)[number]
/** Why a close waiting for four eyes has no request in the Approvals app: no Approvals app, no second payroll person, or the request failed. */
export const APPROVAL_ISSUES = ['noApprovals', 'noSecond', 'failed'] as const
export type ApprovalIssue = (typeof APPROVAL_ISSUES)[number]
export const FIGURE_KINDS = ['month', 'correction'] as const

export const EXPORT_KINDS = ['readable', 'month-file', 'people', 'absences', 'hours', 'pay', 'datev-lodas'] as const
export const EXPORT_STATUSES = ['draft', 'final', 'updated'] as const

/** Payroll for one legal entity only, and its tax advisor or accounting office (section 13). */
export const TEAM_KINDS = ['payroll', 'advisor'] as const
export type TeamKind = (typeof TEAM_KINDS)[number]
