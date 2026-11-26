import type { RecordOf } from '@openbase/app-sdk'
import type { pages } from '../openbase.app'
import { forbidden, refused, requireSpaceAdmin, pageState, type Ctx } from './engine'

type PageRecord = RecordOf<typeof pages>

export const SPACE_RULES = ['links', 'guests', 'export'] as const
export type SpaceRule = (typeof SPACE_RULES)[number]

const RULE_FIELD = { links: 'noPublicLinks', guests: 'noGuests', export: 'noExport' } as const

export async function spaceAbove(ctx: Ctx, pageId: string): Promise<PageRecord | null> {
  const chain = await ctx.db.collection('pages').path(pageId)
  const top = chain[0] ?? (await ctx.db.collection('pages').get(pageId))
  return top && top.kind === 'space' && (top.privateOf ?? []).length === 0 ? top : null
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
  const people = [...(r.viewers ?? []), ...(r.commenters ?? []), ...(r.contributors ?? []), ...(r.editors ?? []), ...(r.rowEditors ?? []), ...(r.privateOf ?? [])]
  const named = [...(r.viewerTeams ?? []), ...(r.commenterTeams ?? []), ...(r.contributorTeams ?? []), ...(r.editorTeams ?? []), ...(r.rowEditorTeams ?? [])]
  return people.includes(person) || named.some((t) => teams.includes(t))
}
