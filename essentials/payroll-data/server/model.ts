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

/** Who besides the payroll roles works on a legal entity: its payroll team and its advisors, stamped on its records. */
export type Scope = { team: string[]; advisors: string[] }

export async function scopeOf(ctx: Ctx, legalEntity: string): Promise<Scope> {
  const rows = await ctx.db.collection('teams').list({ where: { legalEntity }, limit: 5 })
  return {
    team: [...(rows.find((r) => r.kind === 'payroll')?.people ?? [])],
    advisors: [...(rows.find((r) => r.kind === 'advisor')?.people ?? [])],
  }
}

/** The legal entities a person works on without a payroll role: as payroll and as advisor. */
export async function teamsOf(ctx: Ctx, person: string = ctx.user.id): Promise<{ payroll: string[]; advisor: string[] }> {
  if (ctx.user.app) return { payroll: [], advisor: [] }
  const rows = await ctx.db.collection('teams').list({ where: { people: person }, limit: 500 })
  return { payroll: rows.filter((r) => r.kind === 'payroll').map((r) => r.legalEntity), advisor: rows.filter((r) => r.kind === 'advisor').map((r) => r.legalEntity) }
}

/** Payroll for one legal entity: the payroll roles, or the legal entity's payroll team. */
export async function canPayroll(ctx: Ctx, legalEntity: string): Promise<boolean> {
  if (await hasRole(ctx, 'payroll')) return true
  return (await teamsOf(ctx)).payroll.includes(legalEntity)
}

export async function requirePayrollFor(ctx: Ctx, legalEntity: string): Promise<void> {
  if (!(await canPayroll(ctx, legalEntity))) throw forbidden('Only payroll of this legal entity does this')
}

/** Payroll anywhere: a payroll role or a payroll team. */
export async function requireAnyPayroll(ctx: Ctx): Promise<void> {
  if (await hasRole(ctx, 'payroll')) return
  if (!(await teamsOf(ctx)).payroll.length) throw forbidden('Only people with the role Payroll do this')
}

/** The tax advisor or accounting office of a legal entity. */
export async function isAdvisor(ctx: Ctx, legalEntity: string): Promise<boolean> {
  return (await teamsOf(ctx)).advisor.includes(legalEntity)
}
