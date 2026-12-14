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

/** HR for references (O19): workspace admins and the role. The app acting as itself counts. */
export async function isHr(ctx: Ctx): Promise<boolean> {
  if (!isPerson(ctx)) return !ctx.user.app
  const me = await ctx.access.me()
  return me.isAdmin || me.roles.includes('hr')
}

export async function requireHr(ctx: Ctx): Promise<void> {
  if (!(await isHr(ctx))) throw forbidden('Only HR for references changes this: workspace admins and people with the role HR (references)')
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

/**
 * Deletes a record and erases it for good (O20). An erasure of the same person may run twice at once (HR Core's
 * `reduced` and `erased`, or one run again): the platform refuses to purge a record that is gone, which here means it
 * is done (OPEN-295).
 */
export async function discard<K extends keyof Collections & string>(ctx: Ctx, name: K, id: string): Promise<void> {
  await ctx.db.collection(name).delete(id)
  try {
    await ctx.db.collection(name).purge(id)
  } catch (err) {
    if (!(err instanceof OpenBaseError && err.code === 'not_found')) throw err
  }
}
