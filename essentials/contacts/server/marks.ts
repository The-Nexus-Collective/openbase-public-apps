import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type { AppDefinition } from '@openbase/app-sdk'
import type app from '../openbase.app'
import { rowKey } from '../shared/contacts'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>
export type Ref = { book: string; uid: string }
/** What the app keeps about one contact of the person. */
export type Mark = Ref & { starred: boolean; labels: string[] }

const PAGE = 500

async function all<K extends 'starred' | 'labelled' | 'labels'>(ctx: Ctx, name: K, where: Record<string, string> = {}) {
  const c = ctx.db.collection(name)
  const out: Awaited<ReturnType<typeof c.list>> = []
  for (let offset = 0; ; offset += PAGE) {
    const page = await c.list({ where: { person: ctx.user.id, ...where }, limit: PAGE, offset })
    out.push(...page)
    if (page.length < PAGE) return out
  }
}

async function ensure(ctx: Ctx, name: 'starred' | 'labelled', data: Record<string, string>) {
  const where = { person: ctx.user.id, ...data }
  if ((await all(ctx, name, data))[0]) return
  if (name === 'starred') await ctx.db.collection('starred').insert(where as { person: string; addressbook: string; uid: string })
  else await ctx.db.collection('labelled').insert(where as { person: string; label: string; addressbook: string; uid: string })
}

export async function ownLabels(ctx: Ctx): Promise<Map<string, string>> {
  return new Map((await all(ctx, 'labels')).map((l) => [l.id, l.name]))
}

export async function checkLabels(ctx: Ctx, ids: string[]) {
  const own = await ownLabels(ctx)
  for (const id of ids) if (!own.has(id)) throw new OpenBaseError(404, 'not_found', 'No such label')
}

export async function overview(ctx: Ctx) {
  const [stars, links, labels] = await Promise.all([all(ctx, 'starred'), all(ctx, 'labelled'), all(ctx, 'labels')])
  return {
    starred: stars.map((s) => rowKey(s.addressbook, s.uid)),
    labels: labels.map((l) => ({ id: l.id, name: l.name })).sort((a, b) => a.name.localeCompare(b.name)),
    links: links.map((l) => ({ label: l.label, key: rowKey(l.addressbook, l.uid) })),
  }
}

export async function setStar(ctx: Ctx, refs: Ref[], on: boolean) {
  for (const r of refs) {
    if (on) await ensure(ctx, 'starred', { addressbook: r.book, uid: r.uid })
    else for (const s of await all(ctx, 'starred', { addressbook: r.book, uid: r.uid })) await ctx.db.collection('starred').delete(s.id)
  }
}

export async function setLabel(ctx: Ctx, refs: Ref[], label: string, on: boolean) {
  for (const r of refs) {
    if (on) await ensure(ctx, 'labelled', { label, addressbook: r.book, uid: r.uid })
    else for (const l of await all(ctx, 'labelled', { label, addressbook: r.book, uid: r.uid })) await ctx.db.collection('labelled').delete(l.id)
  }
}

/** Makes the contact's labels exactly `labels`. */
export async function setLabelsOf(ctx: Ctx, r: Ref, labels: string[]) {
  const now = await all(ctx, 'labelled', { addressbook: r.book, uid: r.uid })
  for (const l of now) if (!labels.includes(l.label)) await ctx.db.collection('labelled').delete(l.id)
  for (const id of labels) if (!now.some((l) => l.label === id)) await ensure(ctx, 'labelled', { label: id, addressbook: r.book, uid: r.uid })
}

/** Removes what the app keeps about the contacts and says what it was, to bring it back. */
export async function forget(ctx: Ctx, refs: Ref[]): Promise<Mark[]> {
  const out: Mark[] = []
  for (const r of refs) {
    const stars = await all(ctx, 'starred', { addressbook: r.book, uid: r.uid })
    const links = await all(ctx, 'labelled', { addressbook: r.book, uid: r.uid })
    for (const s of stars) await ctx.db.collection('starred').delete(s.id)
    for (const l of links) await ctx.db.collection('labelled').delete(l.id)
    if (stars.length || links.length) out.push({ ...r, starred: stars.length > 0, labels: links.map((l) => l.label) })
  }
  return out
}

export async function remember(ctx: Ctx, marks: Mark[]) {
  const own = await ownLabels(ctx)
  for (const m of marks) {
    if (m.starred) await setStar(ctx, [m], true)
    for (const l of m.labels) if (own.has(l)) await setLabel(ctx, [m], l, true)
  }
}

/** Moves the marks of `from` onto `to`, e.g. when a contact moves to another address book or is merged. */
export async function carry(ctx: Ctx, from: Ref[], to: Ref) {
  const marks = await forget(ctx, from.filter((r) => r.book !== to.book || r.uid !== to.uid))
  await remember(ctx, marks.map((m) => ({ ...m, book: to.book, uid: to.uid })))
}

export function marksInput(raw: unknown): Mark[] {
  if (raw == null) return []
  if (!Array.isArray(raw) || raw.length > 500) throw new OpenBaseError(400, 'invalid', 'marks must be at most 500 entries')
  return raw.map((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    if (typeof o.book !== 'string' || typeof o.uid !== 'string' || !o.book || !o.uid || o.book.length > 200 || o.uid.length > 300) throw new OpenBaseError(400, 'invalid', 'each mark needs book and uid')
    const labels = Array.isArray(o.labels) ? o.labels.filter((l): l is string => typeof l === 'string' && l.length <= 100).slice(0, 200) : []
    return { book: o.book, uid: o.uid, starred: o.starred === true, labels }
  })
}

export async function deleteLabel(ctx: Ctx, id: string) {
  const label = await ctx.db.collection('labels').get(id)
  if (!label || label.person !== ctx.user.id) throw new OpenBaseError(404, 'not_found', 'No such label')
  const links = await all(ctx, 'labelled', { label: id })
  for (const l of links) await ctx.db.collection('labelled').delete(l.id)
  await ctx.db.collection('labels').delete(id)
  return { name: label.name, items: links.map((l) => ({ book: l.addressbook, uid: l.uid })) }
}

export async function restoreLabel(ctx: Ctx, name: string, refs: Ref[]) {
  const c = ctx.db.collection('labels')
  const label = (await c.list({ where: { person: ctx.user.id, name }, limit: 1 }))[0] ?? (await c.insert({ person: ctx.user.id, name }))
  await setLabel(ctx, refs, label.id, true)
  return { id: label.id }
}
