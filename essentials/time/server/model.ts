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

/**
 * Time that overlaps another entry of the person: refused under its own code
 * with the entry it overlaps, so the screen names it in the person's language
 * and nothing takes it for a lost race (`untilSettled` never retries it).
 */
export const overlapping = (other: { id: string; start: string; end: string; workday: string; timeZone?: string | null }) =>
  new OpenBaseError(409, 'overlap', `This time overlaps another entry of the same person, from ${other.start} to ${other.end}`, undefined, {
    entry: { id: other.id, start: other.start, end: other.end, workday: other.workday, timeZone: other.timeZone ?? null },
  })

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

/** Time's HR rights: Time admins, Time setup, Time payroll (§17). */
export async function isTimeHr(ctx: Ctx): Promise<boolean> {
  if (ctx.user.app) return false
  const me = await ctx.access.me()
  return me.isAdmin || ['timeAdmin', 'timeSetup', 'timePayroll'].some((r) => me.roles.includes(r))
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

/** A record another run already deleted for good: gone, which is what was asked ("No deleted record with this id", OPEN-306). */
export const alreadyGone = (err: unknown): boolean => {
  const e = err as { status?: unknown; code?: unknown } | null
  return e?.code === 'not_found' || e?.status === 404
}

type Droppable = { delete(id: string): Promise<unknown>; purge(id: string): Promise<unknown> }

/**
 * Deletes a record and purges it. Runs that overlap (a sweep's next page while
 * the run goes on, an erasure) reach the same record: one another run already
 * deleted is only purged, one it already purged is done.
 */
export async function dropRecord(collection: Droppable, id: string): Promise<void> {
  try {
    await collection.delete(id)
  } catch (err) {
    if (!alreadyGone(err)) throw err
  }
  try {
    await collection.purge(id)
  } catch (err) {
    if (!alreadyGone(err)) throw err
  }
}

/** Runs every step, also after one failed, then answers the first failure: one step never keeps the others from running (OPEN-306). */
export async function everyStep(steps: readonly (() => Promise<void>)[]): Promise<void> {
  let failed: { err: unknown } | null = null
  for (const step of steps) {
    try {
      await step()
    } catch (err) {
      failed ??= { err }
    }
  }
  if (failed) throw failed.err
}

/** How often a computation starts again after another run changed the same records first. */
const ATTEMPTS = 8

/** A write another run beat: the record changed since it was read, or its unique key was taken meanwhile. */
export const lostRace = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === 'conflict'

/**
 * Runs a computation that reads, then writes with the versions it read, and
 * starts it again from the start when another run wrote first: entries saved
 * at the same moment (a seed, an import, several clocks) start one trigger
 * each, and their days, weeks and months overlap.
 */
export async function untilSettled<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work()
    } catch (e) {
      if (!lostRace(e) || attempt >= ATTEMPTS) throw e
      await new Promise((ok) => setTimeout(ok, Math.random() * Math.min(1000, 20 * 2 ** attempt)))
    }
  }
}

/** JSON with object keys sorted, so a stored value (Postgres sorts jsonb keys) compares equal to the same value computed again. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`
  return JSON.stringify(v ?? null)
}

/** Whether a record already holds every field of `data`. */
export const holds = (record: Record<string, unknown>, data: Record<string, unknown>): boolean => Object.entries(data).every(([k, v]) => stable(record[k]) === stable(v))
