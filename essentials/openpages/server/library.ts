import type { SpaceAccess, SpaceType } from './tree'
import { forbidden, pageById, refused, requireSpaceAdmin, type Ctx, type PageState } from './engine'
import { mayCreateSpaces, syncCard, typeOf, type SpaceRole } from './spaces'
import { publishedListing } from './publish'

const SHARED = ['viewers', 'commenters', 'contributors', 'editors'] as const
const TEAMS = ['viewerTeams', 'commenterTeams', 'contributorTeams', 'editorTeams'] as const
const PAGE = 500
const MAX_SPACES = 2000
const IDS_IN = 50

export type SpaceRow = { id: string; title: string; icon: string | null; description: string; access: SpaceAccess; people: number; teams: number; company: boolean; type: SpaceType; role: SpaceRole | null; manage: boolean; readable: boolean }

async function every<T>(read: (offset: number) => Promise<T[]>): Promise<T[]> {
  const out: T[] = []
  for (let offset = 0; offset < MAX_SPACES; offset += PAGE) {
    const batch = await read(offset)
    out.push(...batch)
    if (batch.length < PAGE) break
  }
  return out
}

const accessOf = (r: { membersEdit?: boolean | null; membersContribute?: boolean | null; membersComment?: boolean | null; membersView?: boolean | null }): SpaceAccess =>
  r.membersEdit === true ? 'full' : r.membersContribute === true ? 'edit' : r.membersComment === true ? 'comment' : r.membersView === true ? 'view' : 'none'

export async function spacesOf(ctx: Ctx): Promise<{ spaces: SpaceRow[]; admin: boolean; create: boolean; membersCreate: boolean }> {
  const [me, rows, cards, [s], create] = await Promise.all([
    ctx.access.me(),
    every((offset) => ctx.db.collection('pages').list({ where: { kind: 'space', status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: PAGE, offset })),
    every((offset) => ctx.db.collection('spaceCards').list({ limit: PAGE, offset })),
    ctx.db.collection('settings').list({ limit: 1 }),
    mayCreateSpaces(ctx),
  ])
  const admin = me.isAdmin
  const shared = rows.filter((r) => (r.privateOf ?? []).length === 0)
  const ids = shared.map((r) => r.id)
  const parts = Array.from({ length: Math.ceil(ids.length / IDS_IN) }, (_, i) => ids.slice(i * IDS_IN, (i + 1) * IDS_IN))
  const members = (await Promise.all(parts.map((part) => every((offset) => ctx.db.collection('spaceMembers').list({ where: { space: { in: part } }, limit: PAGE, offset }))))).flat()
  const roles = new Map(members.filter((m) => m.person === ctx.user.id).map((m) => [m.space, m.role]))
  const spaces: SpaceRow[] = shared
    .map((r) => {
      const role = roles.get(r.id) ?? null
      return {
        id: r.id,
        title: r.title,
        icon: r.icon ?? null,
        description: r.description ?? '',
        access: accessOf(r),
        people: new Set([...SHARED.flatMap((k) => r[k] ?? []), ...members.filter((m) => m.space === r.id).map((m) => m.person)]).size,
        teams: new Set(TEAMS.flatMap((k) => r[k] ?? [])).size,
        company: r.defaultSpace === true,
        type: typeOf(r),
        role,
        manage: admin || role === 'owner',
        readable: true,
      }
    })
  const seen = new Set(spaces.map((s) => s.id))
  for (const c of cards) {
    if (seen.has(c.space)) continue
    spaces.push({ id: c.space, title: c.title, icon: c.icon ?? null, description: c.description ?? '', access: 'none', people: 0, teams: 0, company: false, type: c.open === true ? 'open' : 'closed', role: null, manage: false, readable: false })
  }
  return { spaces, admin, create, membersCreate: s?.membersCreateSpaces === true }
}

export async function describeSpace(ctx: Ctx, page: PageState, description: string): Promise<{ id: string; description: string }> {
  if (page.kind !== 'space' || page.privateOf.length > 0) throw refused('not_a_shared_space', 'Only shared spaces have a description')
  if (page.status !== 'active') throw refused('page_archived', 'A deleted space cannot be changed')
  await requireSpaceAdmin(ctx, page)
  const text = description.trim().slice(0, 500)
  await ctx.db.collection('pages').update(page.id, { description: text })
  await syncCard(ctx, page.id)
  return { id: page.id, description: text }
}

export async function noteShareLink(ctx: Ctx, page: string, link: { id: string; expiresAt: string | null }): Promise<void> {
  await ctx.db.collection('linkShares').insert({ page, link: link.id, ...(link.expiresAt ? { expiresAt: link.expiresAt } : {}) })
}

export async function noteRevoked(ctx: Ctx, link: string): Promise<void> {
  const col = ctx.db.collection('linkShares')
  const [r] = await col.list({ where: { link }, limit: 1 })
  if (r && !r.revokedAt) await col.update(r.id, { revokedAt: new Date().toISOString() })
}

export type LinkedPage = { page: string; title: string | null; links: number; ends: string | null; by: string[] }
export type PublicForm = { view: string; database: string; title: string; open: boolean }

export function linkedPages(rows: { page: string; createdBy: string | null; expiresAt?: string | null; revokedAt?: string | null }[], now: string): Omit<LinkedPage, 'title'>[] {
  const live = rows.filter((r) => !r.revokedAt && (!r.expiresAt || r.expiresAt > now))
  const by = new Map<string, Omit<LinkedPage, 'title'>>()
  for (const r of live) {
    const had = by.get(r.page) ?? { page: r.page, links: 0, ends: null, by: [] }
    const ends = r.expiresAt ?? null
    by.set(r.page, {
      page: r.page,
      links: had.links + 1,
      ends: had.links === 0 ? ends : had.ends === null || ends === null ? null : had.ends > ends ? had.ends : ends,
      by: r.createdBy && !had.by.includes(r.createdBy) ? [...had.by, r.createdBy] : had.by,
    })
  }
  return [...by.values()]
}

export async function publicOverview(ctx: Ctx): Promise<{ published: Awaited<ReturnType<typeof publishedListing>>; forms: PublicForm[]; links: LinkedPage[] }> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins see the public pages of the workspace')
  const published = await publishedListing(ctx)
  const forms = (await every((offset) => ctx.db.collection('forms').list({ where: { audience: 'anyone' }, limit: PAGE, offset }))).map((f) => ({ view: f.view, database: f.database, title: f.title, open: f.open !== false }))
  const made = await every((offset) => ctx.db.collection('linkShares').list({ where: { revokedAt: null }, limit: PAGE, offset }))
  const links: LinkedPage[] = []
  for (const l of linkedPages(made, new Date().toISOString())) {
    const page = await pageById(ctx, l.page)
    if (page?.status === 'active' || !page) links.push({ ...l, title: page?.title ?? null })
  }
  return { published, forms, links }
}
