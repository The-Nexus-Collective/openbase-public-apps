import type { RecordOf } from '@openbase/app-sdk'
import type { pages, SPACE_ROLES } from '../openbase.app'
import { archivePage, forbidden, isConflict, notFound, pageById, pageState, refused, requireSpaceAdmin, type Ctx, type PageState } from './engine'
import { insertNew, memberFlags, movePage, reachOf, requireShare, sharing, type ShareInput, type Sharing, type SpaceAccess, type SpaceType } from './tree'

export type SpaceRole = (typeof SPACE_ROLES)[number]
type PageRecord = RecordOf<typeof pages>

const MEMBERS_MAX = 500
const CHILDREN_MAX = 200

const everyoneOf = (r: Pick<PageRecord, 'membersView' | 'membersComment' | 'membersContribute' | 'membersEdit'>): SpaceAccess =>
  r.membersEdit === true ? 'full' : r.membersContribute === true ? 'edit' : r.membersComment === true ? 'comment' : r.membersView === true ? 'view' : 'none'

export const typeOf = (r: Pick<PageRecord, 'spaceType' | 'membersView' | 'membersComment' | 'membersContribute' | 'membersEdit'>): SpaceType => r.spaceType ?? (everyoneOf(r) === 'none' ? 'private' : 'open')

function requireShared(page: PageState): void {
  if (page.kind !== 'space' || page.privateOf.length > 0) throw refused('not_a_shared_space', 'Only shared spaces have members')
  if (page.status !== 'active') throw refused('page_archived', 'A deleted space cannot be changed')
}

export async function mayCreateSpaces(ctx: Ctx): Promise<boolean> {
  const me = await ctx.access.me()
  if (me.isAdmin) return true
  if (me.isGuest) return false
  const [s] = await ctx.db.collection('settings').list({ limit: 1 })
  return s?.membersCreateSpaces === true
}

export async function setSpaceCreation(ctx: Ctx, members: boolean): Promise<{ membersCreate: boolean }> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins choose who creates spaces')
  const col = ctx.db.collection('settings')
  const [s] = await col.list({ limit: 1 })
  if (s) await col.update(s.id, { membersCreateSpaces: members })
  else await col.insert({ membersCreateSpaces: members })
  return { membersCreate: members }
}

export async function syncCard(ctx: Ctx, id: string): Promise<void> {
  const r = await ctx.db.collection('pages').get(id)
  const cards = ctx.db.collection('spaceCards')
  const [card] = await cards.list({ where: { space: id }, limit: 1 })
  const type = r ? typeOf(r) : 'private'
  if (!r || r.status !== 'active' || r.kind !== 'space' || (r.privateOf ?? []).length > 0 || type === 'private') {
    if (card) await cards.delete(card.id)
    return
  }
  const shown = { title: r.title, icon: r.icon ?? null, description: r.description ?? null, open: type === 'open' }
  if (!card) await cards.insert({ space: id, ...shown }).catch((err) => { if (!isConflict(err)) throw err })
  else if (card.title !== shown.title || (card.icon ?? null) !== shown.icon || (card.description ?? null) !== shown.description || (card.open === true) !== shown.open) await cards.update(card.id, shown)
}

async function insertSpace(ctx: Ctx, title: string, fields: { access: SpaceAccess; type: SpaceType; icon?: string | null; share?: ShareInput }): Promise<PageState> {
  const me = ctx.user.id
  const admin = (await ctx.access.me()).isAdmin
  const editors = fields.share?.editors ?? []
  const lent = !admin && !editors.includes(me)
  const made = await insertNew(ctx, title, { kind: 'space', adminManaged: true, ...memberFlags(fields.access), spaceType: fields.type, ...(fields.icon ? { icon: fields.icon } : {}), ...fields.share, ...(lent ? { editors: [...editors, me] } : {}) })
  await ctx.db.collection('spaceMembers').insert({ space: made.id, person: me, role: 'owner' })
  if (lent) await ctx.db.collection('pages').update(made.id, { editors })
  return made
}

export async function createSpace(ctx: Ctx, input: { title: string; access: SpaceAccess; type: SpaceType | null }): Promise<PageState> {
  if (!(await mayCreateSpaces(ctx))) throw forbidden('Only workspace admins create spaces here')
  const type = input.type ?? (input.access === 'none' ? 'private' : 'open')
  const made = await insertSpace(ctx, input.title, { access: type === 'open' ? input.access : 'none', type })
  await syncCard(ctx, made.id)
  return made
}

export async function setSpaceAccess(ctx: Ctx, page: PageState, access: SpaceAccess): Promise<Sharing> {
  if (page.kind !== 'space' || page.privateOf.length > 0) throw refused('not_a_shared_space', 'Only shared spaces have a default for everyone')
  await requireSpaceAdmin(ctx, page)
  await ctx.db.collection('pages').update(page.id, { ...memberFlags(access), ...(access === 'none' ? {} : { spaceType: 'open' as const }) })
  await syncCard(ctx, page.id)
  return sharing(ctx, page.id)
}

export async function setSpaceType(ctx: Ctx, page: PageState, type: SpaceType): Promise<{ id: string; type: SpaceType; access: SpaceAccess }> {
  requireShared(page)
  await requireSpaceAdmin(ctx, page)
  if (page.defaultSpace && type !== 'open') throw refused('workspace_space_open', 'The space of the workspace stays open to everyone')
  const col = ctx.db.collection('pages')
  const r = await col.get(page.id)
  if (!r) throw notFound('Space')
  const access = type === 'open' ? everyoneOf(r) : 'none'
  await col.update(page.id, { spaceType: type, ...memberFlags(access) })
  await syncCard(ctx, page.id)
  return { id: page.id, type, access }
}

async function owners(ctx: Ctx, space: string): Promise<string[]> {
  return (await ctx.db.collection('spaceMembers').list({ where: { space, role: 'owner' }, limit: MEMBERS_MAX })).map((m) => m.person)
}

export type SpaceMember = { person: string; role: SpaceRole }

export async function membersOf(ctx: Ctx, page: PageState): Promise<{ members: SpaceMember[]; type: SpaceType; access: SpaceAccess; manage: boolean; invite: boolean; role: SpaceRole | null }> {
  requireShared(page)
  const r = await ctx.db.collection('pages').get(page.id)
  if (!r) throw notFound('Space')
  const rows = await ctx.db.collection('spaceMembers').list({ where: { space: page.id }, limit: MEMBERS_MAX })
  const members = rows.map((m) => ({ person: m.person, role: m.role })).sort((a, b) => (a.role === b.role ? 0 : a.role === 'owner' ? -1 : 1))
  const manage = await requireSpaceAdmin(ctx, page).then(() => true, () => false)
  const role = members.find((m) => m.person === ctx.user.id)?.role ?? null
  return { members, type: typeOf(r), access: everyoneOf(r), manage, invite: manage || (r.membersInvite === true && role !== null), role }
}

export async function setSpaceMember(ctx: Ctx, page: PageState, person: string, role: SpaceRole | null): Promise<{ members: SpaceMember[] }> {
  requireShared(page)
  const col = ctx.db.collection('spaceMembers')
  const [had] = await col.list({ where: { space: page.id, person }, limit: 1 })
  const adds = role === 'member' && !had
  const manages = await requireSpaceAdmin(ctx, page).then(() => true, (err: unknown) => {
    if (adds) return false
    throw err
  })
  if (!manages) {
    const space = await ctx.db.collection('pages').get(page.id)
    if (space?.membersInvite !== true || !(await roleOf(ctx, page.id, ctx.user.id))) throw forbidden('Only workspace admins and owners of the space manage it')
  }
  if (had?.role === 'owner' && role !== 'owner') {
    const left = await owners(ctx, page.id)
    if (left.length <= 1) throw refused('last_owner', 'A space keeps at least one owner')
  }
  if (role === null) {
    if (had) await col.delete(had.id)
  } else if (had) {
    if (had.role !== role) await col.update(had.id, { role })
  } else await col.insert({ space: page.id, person, role })
  return { members: (await membersOf(ctx, page)).members }
}

export async function joinSpace(ctx: Ctx, id: string): Promise<{ id: string; role: SpaceRole }> {
  const me = await ctx.access.me()
  if (me.isGuest || !me.userId) throw forbidden('Only members of the workspace join spaces')
  const r = await ctx.db.collection('pages').get(id)
  const open = r ? r.kind === 'space' && r.status === 'active' && (r.privateOf ?? []).length === 0 && typeOf(r) === 'open' : await openCard(ctx, id)
  if (!open) throw refused('join_by_invitation', 'This space takes new members by invitation')
  try {
    await ctx.db.collection('spaceMembers').insert({ space: id, person: me.userId, role: 'member' })
  } catch (err) {
    if (!isConflict(err)) throw err
  }
  return { id, role: (await roleOf(ctx, id, me.userId)) ?? 'member' }
}

async function openCard(ctx: Ctx, id: string): Promise<boolean> {
  const [card] = await ctx.db.collection('spaceCards').list({ where: { space: id }, limit: 1 })
  if (!card) throw notFound('Space')
  return card.open === true
}

async function roleOf(ctx: Ctx, space: string, person: string): Promise<SpaceRole | null> {
  const [m] = await ctx.db.collection('spaceMembers').list({ where: { space, person }, limit: 1 })
  return m?.role ?? null
}

export async function leaveSpace(ctx: Ctx, id: string): Promise<{ id: string; left: boolean }> {
  const col = ctx.db.collection('spaceMembers')
  const [mine] = await col.list({ where: { space: id, person: ctx.user.id }, limit: 1 })
  if (!mine) return { id, left: false }
  if (mine.role === 'owner' && (await owners(ctx, id)).length <= 1) throw refused('last_owner', 'A space keeps at least one owner; make someone else owner first')
  await col.delete(mine.id)
  return { id, left: true }
}

export async function turnIntoSpace(ctx: Ctx, page: PageState): Promise<PageState> {
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page cannot be turned into a space')
  if ((page.kind !== 'page' && page.kind !== null) || page.template) throw refused('not_a_page', 'Only pages turn into spaces')
  const parent = page.parent ? await pageById(ctx, page.parent) : null
  if (!parent || parent.kind !== 'space') throw refused('not_top_level', 'Only a page at the top of a space turns into a space')
  if (!(await mayCreateSpaces(ctx))) throw forbidden('Only workspace admins create spaces here')
  await requireShare(ctx, page)
  if (!(await ctx.db.collection('pages').can(parent.id)).write) throw forbidden('You may not take pages out of the place this one sits in')
  const col = ctx.db.collection('pages')
  const inside = (await col.list({ where: { parent: page.id, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: CHILDREN_MAX + 1 })).map(pageState)
  if (inside.length > CHILDREN_MAX) throw refused('too_many_pages', `A page with more than ${CHILDREN_MAX} pages inside does not turn into a space`)
  for (const child of inside) if (!(await col.can(child.id)).write) throw forbidden('You may not move every page inside this one')
  const r = await col.get(page.id)
  if (!r) throw notFound('Page')
  const reach = (await reachOf(ctx, r))!
  const access = everyoneOf(reach)
  const share: ShareInput = { viewers: reach.viewers, viewerTeams: reach.viewerTeams, commenters: reach.commenters, commenterTeams: reach.commenterTeams, contributors: reach.contributors, contributorTeams: reach.contributorTeams, editors: reach.editors, editorTeams: reach.editorTeams }
  const space = await insertSpace(ctx, page.title, { access, type: access === 'none' ? 'private' : 'open', icon: page.icon, share })
  for (const child of inside) await movePage(ctx, child, space.id)
  const fresh = await pageById(ctx, page.id)
  if (fresh && fresh.body.trim()) await movePage(ctx, fresh, space.id, inside[0]?.id ?? null)
  else if (fresh) await archivePage(ctx, fresh)
  await syncCard(ctx, space.id)
  return space
}
