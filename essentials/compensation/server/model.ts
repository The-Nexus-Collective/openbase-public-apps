import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { APP_ACTOR_ID, type RecordOf } from '@openbase/app-sdk'
import type app from '../openbase.app'

export type Collections = (typeof app)['collections']
export type Ctx = ActionContext<Collections>
export type Rec<K extends keyof Collections> = RecordOf<Collections[K]>

export const invalid = (message: string, issues?: string[]) => new OpenBaseError(400, 'invalid', message, issues)
export const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)
export const notFound = (what: string) => new OpenBaseError(404, 'not_found', `${what} not found`)
export const conflict = (message: string, issues?: string[]) => new OpenBaseError(409, 'conflict', message, issues)

/** Whether a person acts, not the app or a schedule. */
export function isPerson(ctx: Ctx): boolean {
  return !ctx.user.app && ctx.user.id !== APP_ACTOR_ID
}

/** HR for compensation: workspace admins and the role. Only a person: pay is read as them (C7). */
export async function isHr(ctx: Ctx): Promise<boolean> {
  if (!isPerson(ctx)) return false
  const me = await ctx.access.me()
  return me.isAdmin || me.roles.includes('hr')
}

export async function requireHr(ctx: Ctx): Promise<void> {
  if (!(await isHr(ctx))) throw forbidden('Only HR (compensation) does this: workspace admins and people with the role HR (compensation)')
}

/** Every record of a collection that matches, in pages of 500. */
export async function listAll<K extends keyof Collections & string>(ctx: Ctx, name: K, where: Record<string, unknown> = {}): Promise<Rec<K>[]> {
  const out: Rec<K>[] = []
  for (let offset = 0; ; offset += 500) {
    const page = (await ctx.db.collection(name).list({ where: where as never, limit: 500, offset })) as Rec<K>[]
    out.push(...page)
    if (page.length < 500) return out
  }
}

export const trimmed = (v: string | null | undefined): string | null => (v && v.trim() ? v.trim() : null)

/** The zone the platform runs app schedules in, for a company HR Core names no zone for. */
export const FALLBACK_ZONE = 'Europe/Berlin'

/** The day `at` falls on in `timeZone`, as YYYY-MM-DD; an empty or unknown zone counts in FALLBACK_ZONE. */
export function localDay(timeZone: string | null | undefined, at: Date = new Date()): string {
  let zone = FALLBACK_ZONE
  try {
    if (timeZone) {
      new Intl.DateTimeFormat('en-GB', { timeZone })
      zone = timeZone
    }
  } catch {
    zone = FALLBACK_ZONE
  }
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', numberingSystem: 'latn' }).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** HR for compensation to tell: the holders of the role and the workspace admins, who hold it by default. */
export async function hrPeople(ctx: Ctx): Promise<string[]> {
  const [holders, everyone] = await Promise.all([ctx.access.members('hr'), ctx.people.list({ limit: 500 })])
  return [...new Set([...holders.map((h) => h.userId), ...everyone.filter((p) => p.role === 'admin').map((p) => p.id)])]
}
