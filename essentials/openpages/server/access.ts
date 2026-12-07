import { defineAction } from '@openbase/app-sdk/server'
import { f, type RecordOf } from '@openbase/app-sdk'
import app, { type pages } from '../openbase.app'
import { forbidden, notFound, pageById, refused, requireSpaceAdmin, type Ctx, type PageState } from './engine'
import { guestShares, mayExport } from './space-rules'
import { placesOf, requireShare, sharing } from './tree'

type PageRecord = RecordOf<typeof pages>

const ASKED_MAX = 20
const PEOPLE_READ = 200
const NOTE_MAX = 300
const DAY_MS = 86_400_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const said = (en: string, de: string, nb: string, pl: string, body?: string) => ({
  title: en.slice(0, 200),
  ...(body ? { body } : {}),
  translations: { de: { title: de.slice(0, 200), ...(body ? { body } : {}) }, nb: { title: nb.slice(0, 200), ...(body ? { body } : {}) }, pl: { title: pl.slice(0, 200), ...(body ? { body } : {}) } },
})

function grantsDesign(p: PageRecord, me: { userId: string | null; teams: string[]; isAdmin: boolean }, own: boolean): boolean {
  const rows = own ? (p.rowEditors ?? []) : []
  const rowTeams = own ? (p.rowEditorTeams ?? []) : []
  const people = [...(p.contributors ?? []).filter((id) => !rows.includes(id)), ...(p.editors ?? []), ...(p.privateOf ?? [])]
  const teams = [...(p.contributorTeams ?? []).filter((t) => !rowTeams.includes(t)), ...(p.editorTeams ?? [])]
  return (me.userId !== null && people.includes(me.userId)) || teams.some((t) => me.teams.includes(t)) || p.membersContribute === true || p.membersEdit === true || (me.isAdmin && p.adminManaged === true)
}

export async function designsDatabase(ctx: Ctx, database: PageState): Promise<boolean> {
  if (ctx.user.app || ctx.user.role === 'visitor') return true
  const r = await ctx.db.collection('pages').get(database.id)
  if (!r) return false
  if (!(r.rowEditors ?? []).length && !(r.rowEditorTeams ?? []).length) return true
  const [places, me] = await Promise.all([placesOf(ctx, r), ctx.access.me()])
  if (places.some((p) => grantsDesign(p, me, p.id === r.id))) return true
  const space = places.find((p) => p.kind === 'space')
  if (!space || me.userId === null) return false
  return (await ctx.db.collection('spaceMembers').list({ where: { space: space.id, person: me.userId }, limit: 1 })).length > 0
}

export async function requireDesign(ctx: Ctx, database: PageState): Promise<void> {
  if (!(await designsDatabase(ctx, database))) throw forbidden('You may change the rows of this database, not its title, look, properties, views or automations')
}

async function fullAccessPeople(ctx: Ctx, r: PageRecord): Promise<string[]> {
  const places = await placesOf(ctx, r)
  const out = new Set<string>()
  for (const p of places) for (const id of [...(p.editors ?? []), ...(p.privateOf ?? [])]) out.add(id)
  const space = places.find((p) => p.kind === 'space')
  if (space) for (const m of await ctx.db.collection('spaceMembers').list({ where: { space: space.id }, limit: PEOPLE_READ })) out.add(m.person)
  if (!out.size && places.some((p) => p.adminManaged === true || p.membersEdit === true)) {
    for (const person of await ctx.people.list({ limit: PEOPLE_READ })) if (person.role === 'admin' || person.role === 'owner') out.add(person.id)
  }
  if (!out.size && r.createdBy) out.add(r.createdBy)
  return [...out]
}

export async function requestEditAccess(ctx: Ctx, page: PageState, note: string | null): Promise<{ asked: number }> {
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page cannot be shared')
  const me = await ctx.access.me()
  if (!me.userId || ctx.user.app) throw forbidden('Only a person asks for access')
  const can = await ctx.db.collection('pages').can(page.id)
  if (!can.read) throw notFound('Page')
  if (can.write) throw refused('already_edits', 'You may already edit this page')
  const r = await ctx.db.collection('pages').get(page.id)
  if (!r) throw notFound('Page')
  const to = (await fullAccessPeople(ctx, r)).filter((p) => p !== me.userId).slice(0, ASKED_MAX)
  if (!to.length) throw refused('no_one_to_ask', 'No one with full access to this page can be asked')
  const name = (await ctx.people.get(me.userId).catch(() => null))?.name ?? null
  const body = note?.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX) || undefined
  await ctx.notify({
    to,
    record: { collection: 'pages', id: page.id },
    ...(name
      ? said(`${name} asks to edit ${page.title}`, `${name} bittet darum, ${page.title} zu bearbeiten`, `${name} ber om å redigere ${page.title}`, `${name} prosi o możliwość edycji strony ${page.title}`, body)
      : said(`Someone asks to edit ${page.title}`, `Jemand bittet darum, ${page.title} zu bearbeiten`, `Noen ber om å redigere ${page.title}`, `Ktoś prosi o możliwość edycji strony ${page.title}`, body)),
    path: `/pages/${page.id}`,
    key: `access:${page.id}:${me.userId}`,
    group: `page:${page.id}`,
  })
  return { asked: to.length }
}

export async function requestPageAccess(ctx: Ctx, page: string, note: string | null): Promise<{ sent: true }> {
  const me = await ctx.access.me()
  if (!me.userId || !memberAsking(ctx)) throw forbidden('Only a member of the workspace asks for access')
  if (!UUID.test(page)) throw notFound('Page')
  const [can, [s]] = await Promise.all([ctx.db.collection('pages').can(page).catch(() => ({ read: false })), ctx.db.collection('settings').list({ limit: 1 })])
  if (can.read) throw refused('already_reads', 'You may already open this page')
  if (s?.accessRequests === false) throw refused('requests_off', 'Workspace admins turned access requests off')
  const body = note?.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX) || null
  await ctx.timers.set({ trigger: 'tellFollowers', key: `access:${page.toLowerCase()}:${me.userId}`, at: new Date(), data: { page: page.toLowerCase(), requested: { by: me.userId, note: body } } })
  return { sent: true }
}

export async function tellAccessRequested(ctx: Ctx, pageId: string, by: string, note: string | null, now = Date.now()): Promise<string[]> {
  const page = await pageById(ctx, pageId)
  if (!page || page.status !== 'active') return []
  const [s] = await ctx.db.collection('settings').list({ limit: 1 })
  if (s?.accessRequests === false) return []
  const r = await ctx.db.collection('pages').get(page.id)
  if (!r) return []
  const to = (await fullAccessPeople(ctx, r)).filter((p) => p !== by).slice(0, ASKED_MAX)
  if (!to.length) return []
  const name = (await ctx.people.get(by).catch(() => null))?.name ?? null
  const body = note?.slice(0, NOTE_MAX) || undefined
  await ctx.notify({
    to,
    record: { collection: 'pages', id: page.id },
    ...(name
      ? said(`${name} asks to open ${page.title}`, `${name} bittet um Zugriff auf ${page.title}`, `${name} ber om tilgang til ${page.title}`, `${name} prosi o dostęp do strony ${page.title}`, body)
      : said(`Someone asks to open ${page.title}`, `Jemand bittet um Zugriff auf ${page.title}`, `Noen ber om tilgang til ${page.title}`, `Ktoś prosi o dostęp do strony ${page.title}`, body)),
    path: `/pages/${page.id}`,
    key: `open:${page.id}:${by}:${Math.floor(now / DAY_MS)}`,
    group: `page:${page.id}`,
  })
  return to
}

export async function setHideInSearch(ctx: Ctx, page: PageState, hidden: boolean) {
  if (page.status !== 'active') throw refused('page_archived', 'An archived page cannot be shared')
  await requireShare(ctx, page)
  await ctx.db.collection('pages').update(page.id, { hideInSearch: hidden })
  return sharing(ctx, page.id)
}

export type SpaceRules = { membersInvite: boolean; ownersArrange: boolean; noPublicLinks: boolean; noGuests: boolean; noExport: boolean }

const rulesOf = (r: PageRecord): SpaceRules => ({ membersInvite: r.membersInvite === true, ownersArrange: r.ownersArrange === true, noPublicLinks: r.noPublicLinks === true, noGuests: r.noGuests === true, noExport: r.noExport === true })

function sharedSpace(page: PageState): void {
  if (page.kind !== 'space' || page.privateOf.length > 0) throw refused('not_a_space', 'Only a shared space has these settings')
}

export async function spaceRules(ctx: Ctx, page: PageState): Promise<SpaceRules & { manage: boolean; guestShares: { id: string; title: string }[] }> {
  sharedSpace(page)
  const r = await ctx.db.collection('pages').get(page.id)
  if (!r) throw notFound('Space')
  const manage = await requireSpaceAdmin(ctx, page).then(() => true, () => false)
  return { ...rulesOf(r), manage, guestShares: manage && r.noGuests === true ? await guestShares(ctx, page.id) : [] }
}

export async function setSpaceRules(ctx: Ctx, page: PageState, input: Partial<SpaceRules>): Promise<SpaceRules> {
  sharedSpace(page)
  await requireSpaceAdmin(ctx, page)
  const patch: Partial<SpaceRules> = {}
  for (const key of ['membersInvite', 'ownersArrange', 'noPublicLinks', 'noGuests', 'noExport'] as const) if (typeof input[key] === 'boolean') patch[key] = input[key]
  return rulesOf(await ctx.db.collection('pages').update(page.id, patch))
}

const memberAsking = (ctx: Ctx): boolean => !ctx.user.app && !ctx.user.agent && !ctx.user.customer && ctx.user.role !== 'guest' && ctx.user.role !== 'visitor'

export async function exportSettings(ctx: Ctx): Promise<{ membersExport: boolean; accessRequests: boolean; mayRequest: boolean; mayExport: boolean; admin: boolean }> {
  const [s] = await ctx.db.collection('settings').list({ limit: 1 })
  const accessRequests = s?.accessRequests !== false
  return { membersExport: s?.membersExport !== false, accessRequests, mayRequest: accessRequests && memberAsking(ctx), mayExport: await mayExport(ctx), admin: (await ctx.access.me()).isAdmin }
}

export async function setAccessRequests(ctx: Ctx, accessRequests: boolean): Promise<{ accessRequests: boolean }> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins change this')
  const col = ctx.db.collection('settings')
  const [s] = await col.list({ limit: 1 })
  if (s) await col.update(s.id, { accessRequests })
  else await col.insert({ accessRequests })
  return { accessRequests }
}

export async function setExportSettings(ctx: Ctx, membersExport: boolean): Promise<{ membersExport: boolean }> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins change this')
  const col = ctx.db.collection('settings')
  const [s] = await col.list({ limit: 1 })
  if (s) await col.update(s.id, { membersExport })
  else await col.insert({ membersExport })
  return { membersExport }
}

async function requirePage(ctx: Ctx, id: unknown): Promise<PageState> {
  const page = typeof id === 'string' ? await pageById(ctx, id) : null
  if (!page) throw notFound('Page')
  return page
}

const requestEditAccessAction = defineAction(
  app,
  {
    description: 'Asks the people with full access to a page to let the person edit it, as Notion\'s Request to edit: they are told with the person\'s name and the optional `note`. For someone who may read or comment on the page but not change it.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), note: f.string({ maxLength: NOTE_MAX }) },
  },
  async (input, ctx) => requestEditAccess(ctx, await requirePage(ctx, input.page), input.note ?? null),
)

const requestPageAccessAction = defineAction(
  app,
  {
    description: 'Asks the people with full access to a page the person cannot open to share it with them, as Notion\'s Request access on a page with no access, with the optional `note`. Answers the same whether or not the page exists; refused when the person may already open it or workspace admins turned requests off. Only a member of the workspace.',
    effect: 'write',
    input: { page: f.string({ required: true, maxLength: 36 }), note: f.string({ maxLength: NOTE_MAX }) },
  },
  async (input, ctx) => requestPageAccess(ctx, input.page, input.note ?? null),
)

const setAccessRequestsAction = defineAction(
  app,
  {
    description: 'Chooses whether members of the workspace may ask for access to pages they cannot open (`accessRequests`), as Notion\'s admin setting "Allow page access requests"; on when not set. Only workspace admins.',
    effect: 'write',
    input: { accessRequests: f.boolean({ required: true }) },
  },
  async (input, ctx) => setAccessRequests(ctx, input.accessRequests),
)

const setHideInSearchAction = defineAction(
  app,
  {
    description: 'Hides a page and the pages inside it from search for everyone not named on it, as Notion\'s "Hide in search" for a page everyone in the workspace may open (`hidden: true`); `hidden: false` shows it again. People named on the page still find it. Only someone with full access.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), hidden: f.boolean({ required: true }) },
  },
  async (input, ctx) => setHideInSearch(ctx, await requirePage(ctx, input.id), input.hidden),
)

const spaceRulesAction = defineAction(
  app,
  {
    description: 'The permissions and security settings of a shared space: whether members add members, whether only owners change the pages at its top, and whether its pages may go on the web or get share links, be shared with guests or be exported; and whether the person may change them.',
    effect: 'read',
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => spaceRules(ctx, await requirePage(ctx, input.id)),
)

const setSpaceRulesAction = defineAction(
  app,
  {
    description:
      'Changes the permissions and security settings of a shared space, as Notion\'s teamspace settings; each one left out stays. `membersInvite`: members add people as members, not only owners. `ownersArrange`: only owners and admins add, move or remove the pages at the top of the space. `noPublicLinks`: its pages are not published and get no share links. `noGuests`: its pages are not shared with guests. `noExport`: its pages are not exported. Workspace admins and owners of the space.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), membersInvite: f.boolean(), ownersArrange: f.boolean(), noPublicLinks: f.boolean(), noGuests: f.boolean(), noExport: f.boolean() },
  },
  async (input, ctx) =>
    setSpaceRules(ctx, await requirePage(ctx, input.id), {
      ...(input.membersInvite != null ? { membersInvite: input.membersInvite } : {}),
      ...(input.ownersArrange != null ? { ownersArrange: input.ownersArrange } : {}),
      ...(input.noPublicLinks != null ? { noPublicLinks: input.noPublicLinks } : {}),
      ...(input.noGuests != null ? { noGuests: input.noGuests } : {}),
      ...(input.noExport != null ? { noExport: input.noExport } : {}),
    }),
)

const exportSettingsAction = defineAction(
  app,
  {
    description: 'Whether members of the workspace may export pages, whether the person may, and whether they are a workspace admin.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => exportSettings(ctx),
)

const setExportSettingsAction = defineAction(
  app,
  {
    description: 'Chooses whether members of the workspace may export pages as Markdown, HTML or PDF (`membersExport`), as Notion\'s admin setting "Disable export"; admins always may. Only workspace admins.',
    effect: 'write',
    input: { membersExport: f.boolean({ required: true }) },
  },
  async (input, ctx) => setExportSettings(ctx, input.membersExport),
)

export const accessActions = {
  requestEditAccess: requestEditAccessAction,
  requestPageAccess: requestPageAccessAction,
  setAccessRequests: setAccessRequestsAction,
  setHideInSearch: setHideInSearchAction,
  spaceRules: spaceRulesAction,
  setSpaceRules: setSpaceRulesAction,
  exportSettings: exportSettingsAction,
  setExportSettings: setExportSettingsAction,
}
