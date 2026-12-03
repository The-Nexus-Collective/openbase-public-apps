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
  if (!(await isTimeAdmin(ctx))) throw forbidden('Only Time admins change this: workspace admins and people with the role Time admin')
}
