import { OpenBaseError } from '@openbase/app-sdk/server'
import type { RecordOf } from '@openbase/app-sdk'
import type { pages } from '../openbase.app'
import { editorOf, forbidden, isConflict, refused, requireChange, pathOf, type Ctx, type PageState } from './engine'

export const WIKI_PROPERTY = 'wiki'
const VERIFIED_DAYS_MAX = 400
const DAY_MS = 86_400_000
const verifyKey = (page: string) => `verify:${page}:${WIKI_PROPERTY}`

type PageRecord = RecordOf<typeof pages>

export type Verified = { by: string; at: string; until: string | null; expired: boolean }
export type WikiState = { root: { id: string; title: string }; owner: string | null; verified: Verified | null }

const isPlain = (page: PageState) => page.kind === 'page' || page.kind === null

async function rootOf(ctx: Ctx, page: PageState, path: PageRecord[] | null = null): Promise<{ id: string; title: string } | null> {
  if (!isPlain(page)) return null
  const above = (path ?? (await pathOf(ctx, page.id))).filter((p) => p.id !== page.id)
  const root = [...above].reverse().find((p) => p.wiki === true && p.status === 'active')
  return root ? { id: root.id, title: root.title } : null
}

export async function wikiOf(ctx: Ctx, page: PageState, path: PageRecord[] | null = null): Promise<WikiState | null> {
  if (!isPlain(page)) return null
  const [root, [v]] = await Promise.all([rootOf(ctx, page, path), ctx.db.collection('verifications').list({ where: { page: page.id, property: WIKI_PROPERTY }, limit: 1 })])
  if (!root) return null
  return { root, owner: page.owner, verified: v ? { by: v.by as string, at: v.at, until: v.until ?? null, expired: v.expired === true } : null }
}

async function inWiki(ctx: Ctx, page: PageState): Promise<{ id: string; title: string }> {
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page cannot be changed')
  await requireChange(ctx, page)
  const root = await rootOf(ctx, page)
  if (!root) throw refused('not_in_wiki', 'Only a page inside a wiki has an owner and a verification')
  return root
}

export async function turnIntoWiki(ctx: Ctx, page: PageState, on: boolean): Promise<{ page: string; wiki: boolean }> {
  if (page.status !== 'active') throw refused('page_archived', 'A deleted page cannot be changed')
  if (!isPlain(page) || !page.parent) throw refused('not_a_page', 'Only a page turns into a wiki')
  await requireChange(ctx, page)
  if (page.wiki !== on) await ctx.db.collection('pages').update(page.id, { wiki: on })
  return { page: page.id, wiki: on }
}

export async function setPageOwner(ctx: Ctx, page: PageState, owner: string | null): Promise<WikiState> {
  await inWiki(ctx, page)
  if (owner && !(await ctx.people.get(owner).catch(() => null))) throw new OpenBaseError(422, 'invalid', 'The owner is a person of the workspace', ['owner'])
  const updated = await ctx.db.collection('pages').update(page.id, { owner })
  return (await wikiOf(ctx, { ...page, owner: updated.owner ?? null }))!
}

export async function verifyPage(ctx: Ctx, page: PageState, untilAt: string | null): Promise<WikiState> {
  const root = await inWiki(ctx, page)
  const by = editorOf(ctx)
  if (!by) throw forbidden('Only a person verifies a page')
  const until = untilAt ? Date.parse(untilAt) : null
  if (until !== null && (!Number.isFinite(until) || until <= Date.now() || until > Date.now() + VERIFIED_DAYS_MAX * DAY_MS)) throw new OpenBaseError(422, 'invalid', `A page is verified until a time within the next ${VERIFIED_DAYS_MAX} days`, ['until'])
  const fields = { by, at: new Date().toISOString(), until: until === null ? null : new Date(until).toISOString(), expired: false }
  const col = ctx.db.collection('verifications')
  const find = async () => (await col.list({ where: { page: page.id, property: WIKI_PROPERTY }, limit: 1 }))[0] ?? null
  const held = await find()
  let saved = held ? await col.update(held.id, fields) : null
  if (!saved) {
    try {
      saved = await col.insert({ page: page.id, database: root.id, property: WIKI_PROPERTY, ...fields })
    } catch (err) {
      const raced = isConflict(err) ? await find() : null
      if (!raced) throw err
      saved = await col.update(raced.id, fields)
    }
  }
  if (fields.until) await ctx.timers.set({ trigger: 'expireVerification', key: verifyKey(page.id), at: fields.until, data: { verification: saved.id, until: fields.until } })
  else await ctx.timers.cancel({ trigger: 'expireVerification', key: verifyKey(page.id) })
  return (await wikiOf(ctx, page))!
}

export async function unverifyPage(ctx: Ctx, page: PageState): Promise<WikiState> {
  await inWiki(ctx, page)
  const col = ctx.db.collection('verifications')
  for (const v of await col.list({ where: { page: page.id, property: WIKI_PROPERTY }, limit: 5 })) await col.delete(v.id)
  await ctx.timers.cancel({ trigger: 'expireVerification', key: verifyKey(page.id) })
  return (await wikiOf(ctx, page))!
}
