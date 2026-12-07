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

export async function isTimeAdmin(ctx: Ctx): Promise<boolean> {
  if (ctx.user.app) return false
  const me = await ctx.access.me()
  return me.isAdmin || me.roles.includes('timeAdmin')
}

export async function requireTimeAdmin(ctx: Ctx): Promise<void> {
  if (!(await isTimeAdmin(ctx))) throw forbidden('Only HR Time admins change this: workspace admins and people with the role HR Time admin')
}

async function hasRole(ctx: Ctx, role: 'timeSetup' | 'timePayroll'): Promise<boolean> {
  if (ctx.user.app) return false
  const me = await ctx.access.me()
  return me.isAdmin || me.roles.includes('timeAdmin') || me.roles.includes(role)
}

/** Settings per legal entity and policies: Time admins and the role Time setup (§17). */
export async function requireSetup(ctx: Ctx): Promise<void> {
  if (!(await hasRole(ctx, 'timeSetup'))) throw forbidden('Only HR Time admins and people with the role HR Time setup change this')
}

/** Months, exports and account bookings: Time admins and the role Time payroll (§17). */
export async function requirePayroll(ctx: Ctx): Promise<void> {
  if (!(await hasRole(ctx, 'timePayroll'))) throw forbidden('Only HR Time admins and people with the role HR Time payroll do this')
}

export async function isPayroll(ctx: Ctx): Promise<boolean> {
  return hasRole(ctx, 'timePayroll')
}

/** The legal entities the caller is HR for only (§17); empty for everyone else. */
export async function scopesOf(ctx: Ctx, person: string = ctx.user.id): Promise<Set<string>> {
  if (ctx.user.app) return new Set()
  const [row] = await ctx.db.collection('hrScopes').list({ where: { person }, limit: 1 })
  return new Set(Array.isArray(row?.legalEntities) ? (row.legalEntities as string[]) : [])
}

/** The people who are HR for a legal entity only: stamped on its records so they read them (§17). */
export async function hrTeamFor(ctx: Ctx, legalEntity: string | null | undefined): Promise<string[]> {
  if (!legalEntity) return []
  const rows = await ctx.db.collection('hrScopes').list({ limit: 500 })
  return rows.filter((r) => Array.isArray(r.legalEntities) && (r.legalEntities as string[]).includes(legalEntity)).map((r) => r.person)
}
