import type { RecordOf } from '@openbase/app-sdk'
import type { pages } from '../openbase.app'
import { continueLater, forbidden, isConflict, refused, requireSpaceAdmin, pageState, spend, stepBudget, pathOf, type Ctx, type Step } from './engine'

type PageRecord = RecordOf<typeof pages>

export const SPACE_RULES = ['links', 'guests', 'export'] as const
export type SpaceRule = (typeof SPACE_RULES)[number]

const RULE_FIELD = { links: 'noPublicLinks', guests: 'noGuests', export: 'noExport' } as const

const MIRRORED = ['noPublicLinks', 'noGuests', 'noExport'] as const
const SHARED_WITH = ['viewers', 'viewerTeams', 'commenters', 'commenterTeams', 'contributors', 'contributorTeams', 'editors', 'editorTeams', 'rowEditors', 'rowEditorTeams', 'adders', 'adderTeams'] as const
const PEOPLE_FIELDS = ['viewers', 'commenters', 'contributors', 'editors', 'rowEditors', 'adders'] as const
const WALK_MAX = 5_000
const IN_MAX = 50
const PAGE_READ = 500
const PEOPLE_READ = 200
const GUEST_SHARES_MAX = 50

const BELOW_FIELDS = ['kind', 'status', 'title', 'restricted', 'membersView', 'membersComment', 'membersContribute', 'membersEdit', 'membersAdd', 'adminManaged', ...SHARED_WITH, ...MIRRORED] as const
type Below = Pick<PageRecord, (typeof BELOW_FIELDS)[number] | 'id'>

const sharedSpace = (r: PageRecord | null | undefined): r is PageRecord => !!r && r.kind === 'space' && (r.privateOf ?? []).length === 0

const ownAccess = (r: Below) =>
  r.kind !== 'space' && (r.restricted === true || r.membersView === true || r.membersComment === true || r.membersContribute === true || r.membersEdit === true || r.membersAdd === true || r.adminManaged === true || SHARED_WITH.some((k) => (r[k] ?? []).length > 0))

export async function spaceAbove(ctx: Ctx, pageId: string): Promise<PageRecord | null> {
  const chain = await pathOf(ctx, pageId)
  const top = chain[0] ?? (await ctx.db.collection('pages').get(pageId))
  if (!top) return null
  if (top.kind === 'space') return sharedSpace(top) ? top : null
  return top.parent ? top : null
}

async function pagesBelow(ctx: Ctx, root: string): Promise<Below[]> {
  const col = ctx.db.collection('pages').select(BELOW_FIELDS)
  const out: Below[] = []
  let level = [root]
  while (level.length && out.length < WALK_MAX) {
    const next: string[] = []
    for (let i = 0; i < level.length && out.length < WALK_MAX; i += IN_MAX) {
      for (let offset = 0; ; offset += PAGE_READ) {
        const rows = await col.list({ where: { parent: { in: level.slice(i, i + IN_MAX) } }, limit: PAGE_READ, offset })
        out.push(...rows)
        next.push(...rows.map((r) => r.id))
        if (rows.length < PAGE_READ || out.length >= WALK_MAX) break
      }
    }
    level = next
  }
  return out
}

function rulesFrom(r: Below, space: PageRecord | null): Partial<Record<(typeof MIRRORED)[number], boolean>> {
  const patch: Partial<Record<(typeof MIRRORED)[number], boolean>> = {}
  for (const key of MIRRORED) if ((r[key] === true) !== (space?.[key] === true)) patch[key] = space?.[key] === true
  return patch
}

export const rulesKey = (r: PageRecord): string => MIRRORED.filter((key) => r[key] === true).join(',')

export async function keepSpaceRules(ctx: Ctx, r: PageRecord): Promise<void> {
  if (r.kind === 'space') {
    if (sharedSpace(r) && (r.keptRules ?? '') !== rulesKey(r)) await keepRulesBelow(ctx, { root: r.id })
    return
  }
  if (!ownAccess(r) && !MIRRORED.some((key) => r[key] === true)) return
  const [top] = await pathOf(ctx, r.id)
  const patch = rulesFrom(r, ownAccess(r) && sharedSpace(top) ? top : null)
  if (Object.keys(patch).length) await ctx.db.collection('pages').update(r.id, patch)
}

export type KeepingRules = { root: string }

export async function keepRulesBelow(ctx: Ctx, work: KeepingRules, step: Step = stepBudget(ctx)): Promise<boolean> {
  const col = ctx.db.collection('pages')
  const root = await col.get(work.root)
  if (!root) return true
  const space = root.kind === 'space'
  if (space && !sharedSpace(root)) return true
  const holder = space ? root : root.parent ? await spaceAbove(ctx, root.parent) : null
  for (const r of [...(space ? [] : [root]), ...(await pagesBelow(ctx, root.id))]) {
    const patch = ownAccess(r) ? rulesFrom(r, holder) : {}
    if (!Object.keys(patch).length) continue
    await col.update(r.id, patch).catch(() => null)
    if (!spend(step)) {
      await continueLater(ctx, `keepRules:${root.id}`, { keepingRules: work })
      return false
    }
  }
  if (space && (root.keptRules ?? '') !== rulesKey(root)) {
    await col.update(root.id, { keptRules: rulesKey(root) }, { expectedVersion: root.version }).catch((err: unknown) => {
      if (!isConflict(err)) throw err
    })
  }
  return true
}

export async function guestShares(ctx: Ctx, space: string): Promise<{ id: string; title: string }[]> {
  const pages = (await pagesBelow(ctx, space)).filter((r) => r.status === 'active')
  const named = [...new Set(pages.flatMap((r) => PEOPLE_FIELDS.flatMap((k) => r[k] ?? [])))]
  const guests = new Set<string>()
  for (let i = 0; i < named.length; i += PEOPLE_READ) for (const p of await ctx.people.list({ ids: named.slice(i, i + PEOPLE_READ), limit: PEOPLE_READ })) if (p.role === 'guest') guests.add(p.id)
  if (!guests.size) return []
  return pages
    .filter((r) => PEOPLE_FIELDS.some((k) => (r[k] ?? []).some((id) => guests.has(id))))
    .slice(0, GUEST_SHARES_MAX)
    .map((r) => ({ id: r.id, title: r.title }))
}

export async function spaceForbids(ctx: Ctx, pageId: string, rule: SpaceRule): Promise<boolean> {
  return (await spaceAbove(ctx, pageId))?.[RULE_FIELD[rule]] === true
}

const RULE_REFUSAL = {
  links: ['space_no_links', 'The space this page is in does not put pages on the web or share them by link'],
  guests: ['space_no_guests', 'The space this page is in is not shared with guests'],
  export: ['space_no_export', 'The space this page is in does not let its pages be exported'],
} as const

export async function requireSpaceAllows(ctx: Ctx, pageId: string, rule: SpaceRule): Promise<void> {
  if (!(await spaceForbids(ctx, pageId, rule))) return
  const [code, message] = RULE_REFUSAL[rule]
  throw refused(code, message)
}

export async function mayExport(ctx: Ctx): Promise<boolean> {
  if ((await ctx.access.me()).isAdmin) return true
  const [s] = await ctx.db.collection('settings').list({ limit: 1 })
  return s?.membersExport !== false
}

export async function requireExport(ctx: Ctx, pageIds: string[]): Promise<void> {
  if (!(await mayExport(ctx))) throw forbidden('Only workspace admins export pages here')
  const seen = new Set<string>()
  for (const id of pageIds) {
    const space = await spaceAbove(ctx, id)
    if (!space || seen.has(space.id)) continue
    seen.add(space.id)
    if (space.noExport === true) throw refused(RULE_REFUSAL.export[0], RULE_REFUSAL.export[1])
  }
}

export async function requireArrange(ctx: Ctx, place: PageRecord): Promise<void> {
  if (place.kind !== 'space' || place.ownersArrange !== true) return
  await requireSpaceAdmin(ctx, pageState(place)).catch(() => {
    throw forbidden('Only owners of the space change its pages at the top')
  })
}

export function namedOn(r: PageRecord, person: string, teams: string[]): boolean {
  const people = [...(r.viewers ?? []), ...(r.commenters ?? []), ...(r.contributors ?? []), ...(r.editors ?? []), ...(r.rowEditors ?? []), ...(r.adders ?? []), ...(r.privateOf ?? [])]
  const named = [...(r.viewerTeams ?? []), ...(r.commenterTeams ?? []), ...(r.contributorTeams ?? []), ...(r.editorTeams ?? []), ...(r.rowEditorTeams ?? []), ...(r.adderTeams ?? [])]
  return people.includes(person) || named.some((t) => teams.includes(t))
}
