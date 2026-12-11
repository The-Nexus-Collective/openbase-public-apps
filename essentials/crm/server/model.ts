import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { APP_ACTOR_ID, f, type RecordOf, type Where } from '@openbase/app-sdk'
import type app from '../openbase.app'
import { MAX_MERGE_HOPS } from '../shared/constants'
import { todayUtc } from '../shared/dates'
import { ownId } from '../shared/normalize'

export type Collections = (typeof app)['collections']
export type Ctx = ActionContext<Collections>
export type Rec<K extends keyof Collections> = RecordOf<Collections[K]>

export const invalid = (message: string, issues?: string[]) => new OpenBaseError(400, 'invalid', message, issues)
export const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)
export const notFound = (what: string) => new OpenBaseError(404, 'not_found', `${what} not found`)
export const conflict = (message: string, issues?: string[], details?: Record<string, unknown>) =>
  new OpenBaseError(409, 'conflict', message, issues, details)

const REF_HELP = 'The record’s id, or its ref from a contract call.'

export const refInput = (label: string, what: string) =>
  f.string({ maxLength: 200, label, description: `${what}. ${REF_HELP}` })

export const requiredRefInput = (label: string, what: string) =>
  f.string({ required: true, maxLength: 200, label, description: `${what}. ${REF_HELP}` })

/** Extracts a local record id from a plain UUID or contract ref, or refuses as invalid naming the field. */
export function requireOwnId(value: string, field: string): string {
  const id = ownId(value)
  if (!id) throw invalid(`Invalid ${field} reference`, [`${field}: expected a record id or contract ref`])
  return id
}

/** Extracts a local record id when supplied (non-null/undefined), or refuses as invalid naming the field. */
export function optionalOwnId(value: string | null | undefined, field: string): string | null {
  if (value === undefined || value === null) return null
  return requireOwnId(value, field)
}

/** Loads a record named by its local id or contract ref; refuses malformed refs as invalid and absent records as not found. */
export async function existingRecord<K extends keyof Collections & string>(
  ctx: Ctx,
  name: K,
  value: string,
  field: string,
  what: string,
): Promise<Rec<K>> {
  const id = requireOwnId(value, field)
  const rec = (await ctx.db.collection(name).get(id)) as Rec<K> | null
  if (!rec) throw notFound(what)
  return rec
}

export const todayDate = () => todayUtc(new Date())

export async function listAll<K extends keyof Collections & string>(
  ctx: Ctx,
  name: K,
  where?: Where,
  opts?: { deleted?: boolean },
): Promise<Rec<K>[]> {
  const out: Rec<K>[] = []
  for (let offset = 0; ; offset += 500) {
    const page = (await ctx.db.collection(name).list({
      ...(where ? { where } : {}),
      ...(opts?.deleted ? { deleted: true } : {}),
      limit: 500,
      offset,
    })) as Rec<K>[]
    out.push(...page)
    if (page.length < 500) return out
  }
}

export async function isAdmin(ctx: Ctx): Promise<boolean> {
  if (ctx.user.app) return false
  if (ctx.user.id === APP_ACTOR_ID) return true
  const me = await ctx.access.me()
  return me.isAdmin || me.roles.includes('crmAdmin')
}

export async function isEditor(ctx: Ctx): Promise<boolean> {
  if (ctx.user.app) return false
  if (ctx.user.id === APP_ACTOR_ID) return true
  const me = await ctx.access.me()
  return me.isAdmin || me.roles.includes('crmAdmin') || me.roles.includes('editor')
}

export async function requireAdmin(ctx: Ctx): Promise<void> {
  if (!(await isAdmin(ctx))) throw forbidden('Only CRM admins or workspace admins may perform this action')
}

export async function requireEditor(ctx: Ctx): Promise<void> {
  if (!(await isEditor(ctx))) throw forbidden('Only CRM editors or admins may change CRM records')
}

export type ReaderGrantState = {
  id: string | null
  version: number | null
  readers: string[]
  callers: string[]
  apps: string[]
}

export function unionAppIds(readers: readonly string[], callers: readonly string[]): string[] {
  return [...new Set([...readers, ...callers])].sort()
}

export async function readerGrant(ctx: Ctx): Promise<ReaderGrantState> {
  const [row] = await ctx.db.collection('readerGrants').list({ limit: 1 })
  if (!row) return { id: null, version: null, readers: [], callers: [], apps: [] }
  return {
    id: row.id,
    version: row.version,
    readers: [...(row.readers ?? [])].sort(),
    callers: [...(row.callers ?? [])].sort(),
    apps: [...(row.apps ?? [])].sort(),
  }
}

/** Contract write actions: allowed for granted app callers or CRM editors/admins. */
export async function requireCallerOrEditor(ctx: Ctx): Promise<void> {
  const caller = ctx.user.app
  if (caller) {
    const grant = await readerGrant(ctx)
    if (!grant.callers.includes(caller.id)) {
      throw forbidden(`${caller.name} is not granted caller access in OpenCRM`)
    }
    return
  }
  await requireEditor(ctx)
}

/** Contract read actions (match, history, pipelines): allowed for granted reader apps or workspace members. */
export async function requireReaderOrMember(ctx: Ctx): Promise<void> {
  const caller = ctx.user.app
  if (caller) {
    const grant = await readerGrant(ctx)
    if (!grant.readers.includes(caller.id)) {
      throw forbidden(`${caller.name} is not granted read access in OpenCRM`)
    }
    return
  }
  if (ctx.user.id === APP_ACTOR_ID) return
  if (ctx.user.role === 'guest') throw forbidden('Guests cannot access OpenCRM')
}

export function canAppReadRecord(ctx: Ctx, record: { readerApps?: readonly string[] | null }): boolean {
  const caller = ctx.user.app
  if (!caller) return true
  return (record.readerApps ?? []).includes(caller.id)
}

export const sameStringList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i])

export async function stampReaderApps(ctx: Ctx, readers: readonly string[]): Promise<number> {
  const sorted = [...new Set(readers)].sort()
  const targets = ['organizations', 'people', 'affiliations', 'deals', 'activities'] as const
  let updated = 0
  const lists = await Promise.all(targets.map((name) => listAll(ctx, name).then((rows) => ({ name, rows }))))
  const pending: Array<{ name: (typeof targets)[number]; id: string }> = []
  for (const { name, rows } of lists) {
    for (const row of rows) {
      const current = [...(row.readerApps ?? [])].sort()
      if (sameStringList(current, sorted)) continue
      pending.push({ name, id: row.id })
    }
  }
  const BATCH = 20
  for (let i = 0; i < pending.length; i += BATCH) {
    await Promise.all(
      pending.slice(i, i + BATCH).map((item) => ctx.db.collection(item.name).update(item.id, { readerApps: sorted } as never)),
    )
    updated += Math.min(BATCH, pending.length - i)
  }
  return updated
}

export async function resolveMergedOrganization(ctx: Ctx, value: string, field = 'organization'): Promise<Rec<'organizations'>> {
  const id = requireOwnId(value, field)
  let current = await ctx.db.collection('organizations').get(id)
  if (!current) throw notFound('Organization')
  const seen = new Set<string>([current.id])
  for (let hop = 0; hop < MAX_MERGE_HOPS && current.state === 'merged' && current.mergedInto; hop++) {
    if (seen.has(current.mergedInto)) break
    seen.add(current.mergedInto)
    const next = await ctx.db.collection('organizations').get(current.mergedInto)
    if (!next) break
    current = next
  }
  return current
}

export async function resolveMergedPerson(ctx: Ctx, value: string, field = 'person'): Promise<Rec<'people'>> {
  const id = requireOwnId(value, field)
  let current = await ctx.db.collection('people').get(id)
  if (!current) throw notFound('Person')
  const seen = new Set<string>([current.id])
  for (let hop = 0; hop < MAX_MERGE_HOPS && current.state === 'merged' && current.mergedInto; hop++) {
    if (seen.has(current.mergedInto)) break
    seen.add(current.mergedInto)
    const next = await ctx.db.collection('people').get(current.mergedInto)
    if (!next) break
    current = next
  }
  return current
}

export async function mergedOrganizationIds(ctx: Ctx, rootId: string): Promise<string[]> {
  const all = await listAll(ctx, 'organizations')
  const children = new Map<string, string[]>()
  for (const org of all) {
    if (org.mergedInto) children.set(org.mergedInto, [...(children.get(org.mergedInto) ?? []), org.id])
  }
  const visited = new Set<string>([rootId])
  const queue = [rootId]
  while (queue.length) {
    const id = queue.shift()!
    for (const child of children.get(id) ?? []) {
      if (visited.has(child)) continue
      visited.add(child)
      queue.push(child)
    }
  }
  return [...visited]
}

export async function mergedPersonIds(ctx: Ctx, rootId: string): Promise<string[]> {
  const all = await listAll(ctx, 'people')
  const children = new Map<string, string[]>()
  for (const p of all) {
    if (p.mergedInto) children.set(p.mergedInto, [...(children.get(p.mergedInto) ?? []), p.id])
  }
  const visited = new Set<string>([rootId])
  const queue = [rootId]
  while (queue.length) {
    const id = queue.shift()!
    for (const child of children.get(id) ?? []) {
      if (visited.has(child)) continue
      visited.add(child)
      queue.push(child)
    }
  }
  return [...visited]
}

export function isConflictError(err: unknown): boolean {
  return err instanceof OpenBaseError && err.code === 'conflict'
}

export async function deleteAndPurge<K extends keyof Collections & string>(ctx: Ctx, collection: K, id: string): Promise<void> {
  await ctx.db.collection(collection).delete(id)
  await ctx.db.collection(collection).purge(id)
}
