import { refused, requireChange, type Ctx, type PageState } from './engine'
import { addProperty, createDatabase, createView, setCells, updateView } from './database'
import { rowPosition } from './tree'
import { WIKI_PROPERTY } from './wikis'

const MOVED_MAX = 100

export type WikiDatabase = { page: string; wiki: true; database: string; moved: string[]; kept: string[] }
export type WikiNames = { owner: string; verification: string; edited: string; all: string; mine: string; verified: string }

const ENGLISH: WikiNames = { owner: 'Owner', verification: 'Verification', edited: 'Last edited time', all: 'All pages', mine: 'My pages', verified: 'Verified' }

function namesOf(raw: unknown): WikiNames {
  const given = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const pick = (k: keyof WikiNames) => (typeof given[k] === 'string' && (given[k] as string).trim() ? (given[k] as string).trim().slice(0, 100) : ENGLISH[k])
  return { owner: pick('owner'), verification: pick('verification'), edited: pick('edited'), all: pick('all'), mine: pick('mine'), verified: pick('verified') }
}

export async function turnIntoWikiDatabase(ctx: Ctx, page: PageState, given?: unknown): Promise<WikiDatabase> {
  const names = namesOf(given)
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page cannot be changed')
  if (!(page.kind === 'page' || page.kind === null) || !page.parent) throw refused('not_a_page', 'Only a page turns into a wiki')
  await requireChange(ctx, page)
  const pages = ctx.db.collection('pages')
  const children = await pages.list({ where: { parent: page.id, status: 'active', kind: { in: ['page', null] } } as never, orderBy: { field: 'position', direction: 'asc' }, limit: MOVED_MAX })
  const made = await createDatabase(ctx, { parent: page.id, title: page.title })
  const [owner, verification, edited] = [await addProperty(ctx, { database: made.id, name: names.owner, type: 'person' }), await addProperty(ctx, { database: made.id, name: names.verification, type: 'verification' }), await addProperty(ctx, { database: made.id, name: names.edited, type: 'edited' })]
  const shown = [owner.id, verification.id, edited.id]
  await updateView(ctx, { view: made.view, name: names.all, shown })
  await createView(ctx, { database: made.id, name: names.mine, type: 'table', shown, filters: [{ property: owner.id, op: 'has', value: '@me' }] })
  await createView(ctx, { database: made.id, name: names.verified, type: 'table', shown, filters: [{ property: verification.id, op: 'is', value: 'verified' }] })
  const moved: string[] = []
  const kept: string[] = []
  for (const child of children) {
    if ((await pages.list({ where: { parent: child.id, status: 'active' }, limit: 1 })).length || child.locked) {
      kept.push(child.id)
      continue
    }
    const position = await rowPosition(ctx, made.id, null)
    await pages.update(child.id, { parent: made.id, kind: 'row', position } as never)
    await ctx.db.collection('cells').insert({ page: child.id, database: made.id, title: child.title, icon: child.icon ?? null, status: 'active', position } as never)
    if (child.owner) await setCells(ctx, { row: child.id, values: { [owner.id]: [child.owner] } }).catch(() => null)
    for (const v of await ctx.db.collection('verifications').list({ where: { page: child.id, property: WIKI_PROPERTY }, limit: 5 })) await ctx.db.collection('verifications').update(v.id, { database: made.id, property: verification.id })
    moved.push(child.id)
  }
  if (page.wiki !== true) await pages.update(page.id, { wiki: true })
  return { page: page.id, wiki: true, database: made.id, moved, kept }
}
