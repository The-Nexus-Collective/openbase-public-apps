import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { APP_ACTOR_ID, type RecordOf } from '@openbase/app-sdk'
import type app from '../openbase.app'
import { strings, type Key } from '../shared/strings'
import { titleIn } from '../shared/text'
import type { TrailEvent } from '../shared/states'

export type Collections = (typeof app)['collections']
export type Ctx = ActionContext<Collections>
export type Rec<K extends keyof Collections> = RecordOf<Collections[K]>
export type Request = Rec<'requests'>

export const invalid = (message: string, issues?: string[]) => new OpenBaseError(400, 'invalid', message, issues)
export const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)
export const notFound = (what: string) => new OpenBaseError(404, 'not_found', `${what} not found`)
export const conflict = (message: string) => new OpenBaseError(409, 'conflict', message)

export const unique = (ids: Iterable<string>) => [...new Set(ids)]

export async function isAdmin(ctx: Ctx): Promise<boolean> {
  if (ctx.user.app) return false
  const me = await ctx.access.me()
  return me.isAdmin || me.roles.includes('approvalAdmin')
}

export async function requireAdmin(ctx: Ctx): Promise<void> {
  if (!(await isAdmin(ctx))) throw forbidden('Only approval admins change this: workspace admins and people with the role Approval admin')
}

/** Workspace admins and the people given the role: whom a step goes to when nobody else is left. */
export async function approvalAdmins(ctx: Ctx): Promise<string[]> {
  const [assigned, people] = await Promise.all([ctx.access.members('approvalAdmin'), ctx.people.list({ limit: 500 })])
  return unique([...assigned.map((a) => a.userId), ...people.filter((p) => p.role === 'admin').map((p) => p.id)])
}

export async function nameOf(ctx: Ctx, person: string | null | undefined): Promise<string> {
  if (!person) return ''
  return (await ctx.people.get(person))?.name ?? ''
}

let last = 0
/** Milliseconds that rise with every call, so entries written in one action keep their order. */
function stamp(): number {
  const now = Date.now()
  last = now > last ? now : last + 1
  return last
}

export async function record(ctx: Ctx, request: string, what: TrailEvent, entry: { step?: number; people?: string[]; forPerson?: string | null; note?: string | null } = {}): Promise<void> {
  await ctx.db.collection('trail').insert({
    request,
    stamp: stamp(),
    what,
    by: isPerson(ctx) ? ctx.user.id : null,
    step: entry.step ?? 0,
    people: entry.people ?? [],
    forPerson: entry.forPerson ?? null,
    note: entry.note ?? null,
  })
}

/** Whether a person acts, not the app: a calling app or a schedule records no one. */
export function isPerson(ctx: Ctx): boolean {
  return !ctx.user.app && ctx.user.id !== APP_ACTOR_ID
}

/** Tells people about a request, each in their own language: the request's title too, with its dates as they write them (OPEN-226). */
/** Per person, the key of the last reminder they got about a request. */
export function remindersOf(req: Pick<Request, 'reminders'>): Record<string, string> {
  const raw = req.reminders
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
}

/**
 * Takes back the reminders `people` (everyone when left out) got last about a request (OPEN-237): they count as
 * read and leave the badge. Before the next weekly one, and when the request ends.
 */
export async function withdrawReminders(ctx: Ctx, req: Pick<Request, 'reminders'>, people?: readonly string[]): Promise<void> {
  const byKey = new Map<string, string[]>()
  for (const [person, key] of Object.entries(remindersOf(req))) if (!people || people.includes(person)) byKey.set(key, [...(byKey.get(key) ?? []), person])
  for (const [key, to] of byKey) await ctx.notifications.withdraw({ key, to })
}

export async function tell(ctx: Ctx, to: string[], req: Pick<Request, 'id' | 'title' | 'titles' | 'period'>, key: Key, vars: Record<string, string>, notifyKey: string): Promise<void> {
  const people = unique(to)
  if (!people.length) return
  const byLanguage = Object.fromEntries(strings.languages.map((language) => [language, strings.for(language)(key, { title: titleIn(req, language), ...vars })]))
  const { [strings.source]: title = '', ...others } = byLanguage
  const translations = Object.fromEntries(Object.entries(others).map(([language, text]) => [language, { title: text }]))
  await ctx.notify({
    to: people,
    record: { collection: 'requests', id: req.id },
    title,
    translations,
    path: `/requests/${req.id}`,
    key: notifyKey,
    group: `request:${req.id}`,
  })
}
