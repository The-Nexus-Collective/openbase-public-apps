import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type { RecordOf } from '@openbase/app-sdk'
import type app from '../openbase.app'
import type { ContractReader } from '../shared/hr'

export type Collections = (typeof app)['collections']
export type Ctx = ActionContext<Collections>
export type Rec<K extends keyof Collections> = RecordOf<Collections[K]>

export const invalid = (message: string, issues?: string[]) => new OpenBaseError(400, 'invalid', message, issues)
export const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)
export const notFound = (what: string) => new OpenBaseError(404, 'not_found', `${what} not found`)
export const conflict = (message: string) => new OpenBaseError(409, 'conflict', message)

/** `ctx.formats` for the HR Core contracts, which the SDK does not type. */
export const reader = (ctx: Ctx): ContractReader => ctx.formats as unknown as ContractReader

export type Role = 'payrollAdmin' | 'payroll'

/** Whether the caller has one of the roles; workspace admins have every role. Never the app itself. */
export async function hasRole(ctx: Ctx, ...roles: Role[]): Promise<boolean> {
  if (ctx.user.app) return false
  const me = await ctx.access.me()
  return me.isAdmin || me.roles.includes('payrollAdmin') || roles.some((r) => me.roles.includes(r))
}

/** Settings per legal entity: payroll admins and workspace admins. */
export async function requireAdmin(ctx: Ctx): Promise<void> {
  if (!(await hasRole(ctx))) throw forbidden('Only payroll admins change this: workspace admins and people with the role Payroll admin')
}

/** Master data, closes and exports: payroll admins and the role Payroll. */
export async function requirePayroll(ctx: Ctx): Promise<void> {
  if (!(await hasRole(ctx, 'payroll'))) throw forbidden('Only people with the role Payroll do this')
}
