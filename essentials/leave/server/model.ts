import { OpenBaseError, pageSize, type ActionContext } from '@openbase/app-sdk/server'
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

/** Whether a write collided with an existing record holding the same unique key. */
export const isUniqueConflict = (err: unknown, key: string): boolean =>
  err instanceof OpenBaseError && err.status === 409 && (err.issues ?? []).includes(`unique: ${key}`)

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

/** The platform answers at most this many people by id in one call. */
const PEOPLE_PER_CALL = 200

/**
 * The display names of the people an answer names, read once for the whole answer, so a reader (the assistant, an
 * agent) gets who it is beside each person reference without asking again: one call for up to 200 people, a page of
 * 200 at a time for more. A person the workspace no longer has answers no name.
 */
export async function peopleNames(ctx: Ctx, ids: Iterable<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set([...ids].filter((id): id is string => typeof id === 'string' && id.length > 0))]
  const names = new Map<string, string>()
  const size = pageSize(ctx, PEOPLE_PER_CALL)
  for (let at = 0; at < wanted.length; at += size) {
    const page = wanted.slice(at, at + size)
    for (const p of await ctx.people.list({ ids: page, limit: page.length })) names.set(p.id, p.name)
  }
  return names
}
