import { fromMarkdown } from '../shared/blocks/markdown'
import type { Block, Inline } from '../shared/blocks/types'
import { isConflict, notFound, pageById, pagesByIds, type Ctx, type PageState } from './engine'
import { mutedIn } from './comments'
import { readEnvelope } from './content'

export const NOTICE_MS = 30 * 60_000
export const NOTICE_DELAY_MS = 5 * 60_000
const STUCK_MS = 10 * 60_000
const TRIES = 10
const FOLLOWERS_PAGE = 500
const FOLLOWERS_MAX = 5_000
const MENTIONS_READ = 200
const MENTIONS_TOLD = 100
const TEAMS_TOLD = 50
const EDITORS_KEPT = 50
const EDITS_KEPT_MS = 90 * 86_400_000
const EDITS_PRUNED = 50
const UPDATES_PAGES = 200
const UPDATES_FOLLOWS = 1_000
const UPDATES_MAX = 60
const BATCH = 50
const PERSON = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const translate = (en: string, de: string, nb: string, pl: string, body?: string) => ({
  title: en.slice(0, 200),
  translations: {
    de: { title: de.slice(0, 200), ...(body ? { body } : {}) },
    nb: { title: nb.slice(0, 200), ...(body ? { body } : {}) },
    pl: { title: pl.slice(0, 200), ...(body ? { body } : {}) },
  },
})

const chunks = <T,>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size))
const iso = (at: number) => new Date(at).toISOString()

export const isPerson = async (ctx: Ctx, id: string | null | undefined): Promise<boolean> =>
  Boolean(id && PERSON.test(id) && (await ctx.people.get(id).catch(() => null)))

async function nameOf(ctx: Ctx, id: string | null | undefined): Promise<string | null> {
  if (!id) return null
  return (await ctx.people.get(id).catch(() => null))?.name ?? null
}

async function own(ctx: Ctx, page: string, person: string) {
  return (await ctx.db.collection('follows').list({ where: { person, page }, limit: 1 }))[0] ?? null
}

export type FollowComments = 'all' | 'replies'
export const NOTIFY_LEVELS = ['updates', 'comments', 'replies'] as const
export type NotifyLevel = (typeof NOTIFY_LEVELS)[number]

type FollowRow = Awaited<ReturnType<typeof own>>

export function followState(row: FollowRow): { following: boolean; notify: 'off' | 'updates' | FollowComments } {
  return { following: row?.on === true, notify: row?.on !== true ? 'off' : row.updates === true ? 'updates' : row.comments === 'replies' ? 'replies' : 'all' }
}

export async function followOf(ctx: Ctx, page: string): Promise<FollowRow> {
  return own(ctx, page, ctx.user.id)
}

function chosen(comments?: FollowComments | null, level?: NotifyLevel | null): { comments: FollowComments; updates: boolean } | null {
  if (level) return { comments: level === 'replies' ? 'replies' : 'all', updates: level === 'updates' }
  return comments ? { comments, updates: false } : null
}

export async function setFollow(ctx: Ctx, pageId: string, on: boolean, comments?: FollowComments | null, level?: NotifyLevel | null): Promise<{ page: string; following: boolean }> {
  const page = await pageById(ctx, pageId)
  const row = await own(ctx, pageId, ctx.user.id)
  if (!page && on) throw notFound('Page')
  const picked = chosen(comments, level)
  if (row) {
    if (row.on !== on || (picked && (row.comments !== picked.comments || (row.updates === true) !== picked.updates))) await ctx.db.collection('follows').update(row.id, { on, ...(picked ?? {}) })
  } else if (page) {
    await ctx.db.collection('follows').insert({ page: page.id, person: ctx.user.id, on, ...(picked ?? {}) })
  }
  return { page: pageId, following: on }
}

async function repliesOnly(ctx: Ctx, page: string): Promise<Set<string>> {
  const rows = await ctx.db.collection('follows').list({ where: { page, on: true, comments: 'replies' }, limit: FOLLOWERS_MAX })
  return new Set(rows.map((r) => r.person as string))
}

async function inThread(ctx: Ctx, thread: string): Promise<Set<string>> {
  const root = await ctx.db.collection('comments').get(thread)
  const replies = await ctx.db.collection('comments').list({ where: { thread }, limit: 500 })
  return new Set([root?.author, ...replies.map((r) => r.author)].filter((a): a is string => typeof a === 'string'))
}

export async function autoFollow(ctx: Ctx, page: string, person: string): Promise<void> {
  if (await own(ctx, page, person)) return
  await followNew(ctx, page, person)
}

export async function followNew(ctx: Ctx, page: string, person: string): Promise<void> {
  await ctx.db
    .collection('follows')
    .insert({ page, person, on: true })
    .catch((err) => {
      if (!isConflict(err)) throw err
    })
}

export async function followersOf(ctx: Ctx, page: string, updates = false): Promise<string[]> {
  const out: string[] = []
  for (let offset = 0; offset < FOLLOWERS_MAX; offset += FOLLOWERS_PAGE) {
    const rows = await ctx.db.collection('follows').list({ where: { page, on: true, ...(updates ? { updates: true } : {}) }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: FOLLOWERS_PAGE, offset })
    out.push(...rows.map((r) => r.person as string))
    if (rows.length < FOLLOWERS_PAGE) break
  }
  return out
}

export async function changedBy(ctx: Ctx, page: PageState, person: string): Promise<void> {
  if (page.status !== 'active' || page.kind === 'row') return
  await Promise.all([autoFollow(ctx, page.id, person), noteChange(ctx, page.id, person)])
}

export async function noteChange(ctx: Ctx, page: string, by: string, now = Date.now()): Promise<void> {
  const col = ctx.db.collection('changes')
  const due = async (at: number) => ctx.timers.set({ trigger: 'tellFollowers', key: `changes:${page}`, at: new Date(at), data: { page } })
  const changes = async () => {
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const row = (await col.list({ where: { page }, limit: 1 }))[0]
      if (!row) {
        const at = now + NOTICE_DELAY_MS
        const made = await col.insert({ page, editors: [by], due: iso(at), toldAt: null }).catch((err) => {
          if (isConflict(err)) return null
          throw err
        })
        if (!made) continue
        await due(at)
        break
      }
      const waiting: string[] = row.editors ?? []
      const stuck = waiting.length > 0 && (!row.due || Date.parse(row.due) < now - STUCK_MS)
      if (waiting.includes(by) && !stuck) break
      const open = waiting.length > 0 && !stuck
      const at = open && row.due ? Date.parse(row.due) : Math.max(now + NOTICE_DELAY_MS, (row.toldAt ? Date.parse(row.toldAt) : 0) + NOTICE_MS)
      const editors = [...waiting.filter((e) => e !== by), by].slice(-EDITORS_KEPT)
      const saved = await col.update(row.id, { editors, due: iso(at) }, { expectedVersion: row.version }).catch((err) => {
        if (isConflict(err)) return null
        throw err
      })
      if (!saved) continue
      if (!open) await due(at)
      break
    }
  }
  await Promise.all([changes(), recordEdit(ctx, page, by, now)])
}

async function recordEdit(ctx: Ctx, page: string, by: string, now: number): Promise<void> {
  const edits = ctx.db.collection('edits')
  const hour = iso(now).slice(0, 13)
  const mine = (await edits.list({ where: { page, by, hour }, limit: 1 }))[0]
  if (mine) {
    await edits.update(mine.id, { at: iso(now) })
    return
  }
  const [, old] = await Promise.all([
    edits.insert({ page, by, hour, at: iso(now) }).catch((err) => {
      if (!isConflict(err)) throw err
    }),
    edits.list({ where: { page, at: { lt: iso(now - EDITS_KEPT_MS) } }, orderBy: { field: 'at', direction: 'asc' }, limit: EDITS_PRUNED }),
  ])
  for (const row of old) await edits.delete(row.id)
}

function people(names: string[]): { en: string; de: string; nb: string; pl: string } {
  const [first, ...rest] = names
  if (!first) return { en: 'Someone', de: 'Jemand', nb: 'Noen', pl: 'Ktoś' }
  if (!rest.length) return { en: first, de: first, nb: first, pl: first }
  return { en: `${first} and ${rest.length} more`, de: `${first} und ${rest.length} weitere`, nb: `${first} og ${rest.length} til`, pl: `${first} i ${rest.length} innych` }
}

export async function tellFollowers(ctx: Ctx, pageId: string, now = Date.now()): Promise<string[]> {
  const col = ctx.db.collection('changes')
  let editors: string[] = []
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const row = (await col.list({ where: { page: pageId }, limit: 1 }))[0]
    if (!row || !(row.editors ?? []).length) return []
    const saved = await col.update(row.id, { editors: [], toldAt: iso(now) }, { expectedVersion: row.version }).catch((err) => {
      if (isConflict(err)) return null
      throw err
    })
    if (!saved) continue
    editors = row.editors ?? []
    break
  }
  if (!editors.length) return []
  const page = await pageById(ctx, pageId)
  if (!page || page.status !== 'active') return []
  const names = new Map(await Promise.all(editors.map(async (e) => [e, await nameOf(ctx, e)] as const)))
  const groups = new Map<string, { to: string[]; others: string[] }>()
  for (const follower of await followersOf(ctx, page.id, true)) {
    const others = editors.filter((e) => e !== follower)
    if (!others.length) continue
    const key = others.join(',')
    const group = groups.get(key) ?? { to: [], others }
    group.to.push(follower)
    groups.set(key, group)
  }
  const told: string[] = []
  for (const { to, others } of groups.values()) {
    const first = names.get(others[others.length - 1]!) ?? null
    const named = people(first ? [first, ...others.slice(1)] : [])
    for (const part of chunks(to, 500)) {
      await ctx.notify({
        to: part,
        record: { collection: 'pages', id: page.id },
        ...translate(`${named.en} changed ${page.title}`, `${named.de} hat ${page.title} geändert`, `${named.nb} endret ${page.title}`, `${named.pl} zmienił(a) stronę ${page.title}`),
        path: `/pages/${page.id}`,
        key: `changes:${page.id}:${iso(now)}`,
        group: `page:${page.id}`,
        quiet: true,
      })
      told.push(...part)
    }
  }
  return told
}

export async function tellCommentFollowers(ctx: Ctx, commentId: string): Promise<string[]> {
  const comment = await ctx.db.collection('comments').get(commentId)
  if (!comment || comment.onWords === true) return []
  const page = await pageById(ctx, comment.page)
  if (!page || page.status !== 'active') return []
  const author: string | null = comment.author ?? null
  const reopen = async (thread: string) => {
    const root = await ctx.db.collection('comments').get(thread)
    if (root?.resolved === true) await ctx.db.collection('comments').update(root.id, { resolved: false, resolvedBy: null })
  }
  const mentioned: string[] = comment.mentions ?? []
  const [, , quiet, muted, followers] = await Promise.all([
    author ? autoFollow(ctx, page.id, author) : null,
    comment.thread ? reopen(comment.thread) : null,
    repliesOnly(ctx, page.id),
    comment.thread ? mutedIn(ctx, comment.thread) : new Set<string>(),
    followersOf(ctx, page.id),
  ])
  const wrote = quiet.size && comment.thread ? await inThread(ctx, comment.thread) : new Set<string>()
  const to = followers.filter((p) => p !== author && !mentioned.includes(p) && !muted.has(p) && (!quiet.has(p) || wrote.has(p)))
  if (!to.length) return []
  const name = (await nameOf(ctx, author)) ?? 'Someone'
  const reply = Boolean(comment.thread)
  const text = String(comment.text).slice(0, 4_000)
  for (const part of chunks(to, 500)) {
    await ctx.notify({
      to: part,
      record: { collection: 'comments', id: comment.id },
      ...translate(
        reply ? `${name} replied on ${page.title}` : `${name} commented on ${page.title}`,
        reply ? `${name} hat auf ${page.title} geantwortet` : `${name} hat ${page.title} kommentiert`,
        reply ? `${name} svarte på ${page.title}` : `${name} kommenterte ${page.title}`,
        reply ? `${name} odpowiedział(a) na stronie ${page.title}` : `${name} skomentował(a) stronę ${page.title}`,
        text,
      ),
      body: text,
      path: `/pages/${page.id}?thread=${comment.thread ?? comment.id}`,
      key: `follow-comment:${comment.id}`,
      group: `page:${page.id}`,
      quiet: true,
    })
  }
  return to
}

export async function suggestedOn(ctx: Ctx, page: string, by: string): Promise<void> {
  await ctx.timers.set({ trigger: 'tellFollowers', key: `suggested:${page}:${by}`, at: new Date(), data: { page, suggested: by } })
}

export async function tellSuggested(ctx: Ctx, pageId: string, by: string, now = Date.now()): Promise<string[]> {
  const page = await pageById(ctx, pageId)
  if (!page || page.status !== 'active') return []
  const quiet = await repliesOnly(ctx, page.id)
  const to = (await followersOf(ctx, page.id)).filter((p) => p !== by && !quiet.has(p))
  if (!to.length) return []
  const name = (await nameOf(ctx, by)) ?? 'Someone'
  for (const part of chunks(to, 500)) {
    await ctx.notify({
      to: part,
      record: { collection: 'pages', id: page.id },
      ...translate(`${name} suggested edits on ${page.title}`, `${name} hat Änderungen an ${page.title} vorgeschlagen`, `${name} foreslo endringer på ${page.title}`, `${name} zaproponował(a) zmiany na stronie ${page.title}`),
      path: `/pages/${page.id}`,
      key: `suggest:${page.id}:${by}:${iso(now)}`,
      group: `page:${page.id}`,
      quiet: true,
    })
  }
  return to
}

function inlineMentions(content: Block['content'], out: string[], kind: 'personMention' | 'groupMention' = 'personMention'): void {
  if (!content) return
  const nodes: Inline[] = Array.isArray(content) ? content : content.rows.flatMap((r) => r.cells.flatMap((c) => c.content))
  for (const node of nodes) if (node.type === kind) out.push(node.props.id.toLowerCase())
}

async function mentionedTeams(ctx: Ctx, page: PageState): Promise<string[]> {
  if (!page.body.includes('@')) return []
  const envelope = await readEnvelope(ctx.files, page.content?.id)
  if (!envelope) return []
  const out: string[] = []
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      inlineMentions(b.content, out, 'groupMention')
      walk(b.children)
    }
  }
  walk(envelope.blocks)
  return [...new Set(out)].filter((id) => PERSON.test(id)).slice(0, TEAMS_TOLD)
}

async function tellTeams(ctx: Ctx, page: PageState, by: string | null): Promise<void> {
  const teams = await mentionedTeams(ctx, page)
  if (!teams.length) return
  const name = await nameOf(ctx, by)
  await ctx.notify({
    teams,
    record: { collection: 'pages', id: page.id },
    ...(name
      ? translate(`${name} mentioned your team on ${page.title}`, `${name} hat dein Team auf ${page.title} erwähnt`, `${name} nevnte teamet ditt på ${page.title}`, `${name} wspomniał(a) o twoim zespole na stronie ${page.title}`)
      : translate(`Your team was mentioned on ${page.title}`, `Dein Team wurde auf ${page.title} erwähnt`, `Teamet ditt ble nevnt på ${page.title}`, `Wspomniano o twoim zespole na stronie ${page.title}`)),
    path: `/pages/${page.id}`,
    key: `mention:${page.id}`,
    group: `page:${page.id}`,
  })
}

export function mentionedIn(body: string): string[] {
  if (!body.includes('](person:')) return []
  const out: string[] = []
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      inlineMentions(b.content, out)
      walk(b.children)
    }
  }
  walk(fromMarkdown(body).blocks)
  return [...new Set(out)]
}

export async function tellMentioned(ctx: Ctx, page: PageState, by: string | null): Promise<string[]> {
  if (page.status !== 'active') return []
  const named = mentionedIn(page.body)
    .filter((p) => p !== by)
    .slice(0, MENTIONS_READ)
  const col = ctx.db.collection('mentions')
  const [, listed, name] = await Promise.all([
    tellTeams(ctx, page, by),
    Promise.all(chunks(named, BATCH).map((part) => col.list({ where: { page: page.id, person: { in: part } }, limit: BATCH }))),
    named.length ? nameOf(ctx, by) : null,
  ])
  if (!named.length) return []
  const told = new Set(listed.flat().map((row) => row.person as string))
  const fresh = named.filter((p) => !told.has(p))
  const members = (await Promise.all(fresh.map(async (p) => ((await isPerson(ctx, p)) ? p : null)))).filter((p): p is string => p !== null).slice(0, MENTIONS_TOLD)
  const made = await Promise.all(
    members.map((person) =>
      col.insert({ page: page.id, person }).then(
        () => person,
        (err: unknown) => {
          if (isConflict(err)) return null
          throw err
        },
      ),
    ),
  )
  const to = made.filter((p): p is string => p !== null)
  if (!to.length) return []
  await ctx.notify({
    to,
    record: { collection: 'pages', id: page.id },
    ...(name
      ? translate(`${name} mentioned you on ${page.title}`, `${name} hat dich auf ${page.title} erwähnt`, `${name} nevnte deg på ${page.title}`, `${name} wspomniał(a) o tobie na stronie ${page.title}`)
      : translate(`You were mentioned on ${page.title}`, `Du wurdest auf ${page.title} erwähnt`, `Du ble nevnt på ${page.title}`, `Wspomniano o tobie na stronie ${page.title}`)),
    path: `/pages/${page.id}`,
    key: `mention:${page.id}`,
    group: `page:${page.id}`,
  })
  return to
}

export type Update =
  | { kind: 'change'; id: string; page: { id: string; title: string; icon: string | null }; by: string | null; at: string }
  | { kind: 'comment'; id: string; page: { id: string; title: string; icon: string | null }; by: string | null; at: string; text: string; thread: string | null }

async function followedPages(ctx: Ctx): Promise<PageState[]> {
  const out: PageState[] = []
  for (let offset = 0; offset < UPDATES_FOLLOWS && out.length < UPDATES_PAGES; offset += UPDATES_PAGES) {
    const rows = await ctx.db.collection('follows').list({ where: { person: ctx.user.id, on: true }, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: UPDATES_PAGES, offset })
    const pages = await pagesByIds(ctx, rows.map((r) => r.page as string))
    out.push(...pages.filter((p): p is PageState => p !== null && p.status === 'active'))
    if (rows.length < UPDATES_PAGES) break
  }
  return out.slice(0, UPDATES_PAGES)
}

export async function updatesOf(ctx: Ctx): Promise<{ updates: Update[]; following: number }> {
  const pages = await followedPages(ctx)
  const byId = new Map(pages.map((p) => [p.id, { id: p.id, title: p.title, icon: p.icon }]))
  const me = ctx.user.id
  const out: Update[] = []
  const read = await Promise.all(
    chunks([...byId.keys()], BATCH).map((ids) =>
      Promise.all([
        ctx.db.collection('edits').list({ where: { page: { in: ids } }, orderBy: { field: 'at', direction: 'desc' }, limit: UPDATES_MAX * 2 }),
        ctx.db.collection('comments').list({ where: { page: { in: ids } }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: UPDATES_MAX * 2 }),
      ]),
    ),
  )
  for (const [edits, comments] of read) {
    for (const e of edits) if (e.by !== me) out.push({ kind: 'change', id: e.id, page: byId.get(e.page as string)!, by: (e.by as string | null) ?? null, at: e.at as string })
    for (const c of comments) if (c.author !== me && c.onWords !== true) out.push({ kind: 'comment', id: c.id, page: byId.get(c.page as string)!, by: (c.author as string | null) ?? null, at: c.createdAt, text: String(c.text).slice(0, 300), thread: (c.thread as string | null) ?? null })
  }
  out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  return { updates: out.slice(0, UPDATES_MAX), following: byId.size }
}
