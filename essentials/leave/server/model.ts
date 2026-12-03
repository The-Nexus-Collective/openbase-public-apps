import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { APP_ACTOR_ID, type RecordOf } from '@openbase/app-sdk'
import type app from '../openbase.app'

export type Collections = (typeof app)['collections']
export type Ctx = ActionContext<Collections>
export type Rec<K extends keyof Collections> = RecordOf<Collections[K]>
export type Absence = Rec<'absences'>

export const invalid = (message: string, issues?: string[]) => new OpenBaseError(400, 'invalid', message, issues)
export const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)
export const notFound = (what: string) => new OpenBaseError(404, 'not_found', `${what} not found`)
export const conflict = (message: string, issues?: string[]) => new OpenBaseError(409, 'conflict', message, issues)

/** The day schedules and requests count in. */
export const today = () => new Date().toISOString().slice(0, 10)

/** Whether a person acts, not the app or a schedule. */
export function isPerson(ctx: Ctx): boolean {
  return !ctx.user.app && ctx.user.id !== APP_ACTOR_ID
}

/** HR for leave: workspace admins and the role. The app acting as itself counts as HR. */
export async function isHr(ctx: Ctx): Promise<boolean> {
  if (!isPerson(ctx)) return !ctx.user.app
  const me = await ctx.access.me()
  return me.isAdmin || me.roles.includes('leaveAdmin')
}

export async function requireHr(ctx: Ctx): Promise<void> {
  if (!(await isHr(ctx))) throw forbidden('Only HR for leave changes this: workspace admins and people with the role HR (leave)')
}

/** HR with the health role (sick notes, the kind of sickness, births); the app acting as itself counts. */
export async function isHealth(ctx: Ctx): Promise<boolean> {
  if (!isPerson(ctx)) return !ctx.user.app
  return (await ctx.access.me()).roles.includes('leaveHealth')
}

export async function requireHealth(ctx: Ctx): Promise<void> {
  if (!(await isHealth(ctx))) throw forbidden('Only HR (leave, health) handles health data: sick notes, the kind of sickness and births')
}

/** Whether the caller manages `person` (their reports), as the org chart says. */
export async function manages(ctx: Ctx, person: string): Promise<boolean> {
  if (!isPerson(ctx)) return false
  const me = await ctx.access.me()
  return (me.reports ?? []).includes(person)
}

/** Every record of a collection that matches, in pages of 500. */
export async function listAll<K extends keyof Collections & string>(ctx: Ctx, name: K, where: Record<string, unknown>): Promise<Rec<K>[]> {
  const out: Rec<K>[] = []
  for (let offset = 0; ; offset += 500) {
    const page = (await ctx.db.collection(name).list({ where: where as never, limit: 500, offset })) as Rec<K>[]
    out.push(...page)
    if (page.length < 500) return out
  }
}
