import { notFound, type Ctx } from './engine'

const MAX_HITS = 20
const DEFAULT_HITS = 10
const WITHIN_POOL = 50
const EXCERPT_MAX = 2_000

export type SearchHit = { page: string; title: string; icon: string | null; excerpt?: string; path: string[]; by: string | null; updatedAt: string }
export type SearchFilters = { titleOnly?: boolean | null; by?: string | null; since?: string | null }

export const excerptOf = (text: string) =>
  text
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    .replace(/^[\s\S]*?-->/, ' ')
    .replace(/(^|\s)#{1,6}\s/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, EXCERPT_MAX)

export async function searchPages(ctx: Ctx, input: { query: string; limit?: number | null; within?: string | null } & SearchFilters): Promise<{ hits: SearchHit[] }> {
  const col = ctx.db.collection('pages')
  const limit = Math.min(input.limit ?? DEFAULT_HITS, MAX_HITS)
  const within = input.within ?? null
  const by = input.by ?? null
  if (within && (await col.get(within))?.status !== 'active') throw notFound('Page')
  const where = { status: 'active' as const, ...(input.since ? { updatedAt: { gte: input.since } } : {}) }
  const pool = within || by ? WITHIN_POOL : limit
  const found = input.titleOnly
    ? (await col.list({ where: { ...where, title: { contains: input.query } }, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: pool })).map((record) => ({ record, snippets: [] as { field: string; text: string }[] }))
    : (await col.search({ semantic: input.query, where, limit: pool })).items
  const hits: SearchHit[] = []
  for (const { record, snippets } of found) {
    if (by && record.createdBy !== by) continue
    const above = (await col.path(record.id)).filter((p) => p.id !== record.id)
    if (within && record.id !== within && !above.some((p) => p.id === within)) continue
    const snippet = snippets.find((s) => s.field === 'body') ?? snippets.find((s) => s.field === 'summary')
    const excerpt = snippet ? excerptOf(snippet.text) : ''
    hits.push({ page: record.id, title: record.title, icon: record.icon ?? null, ...(excerpt ? { excerpt } : {}), path: above.map((p) => p.title), by: record.createdBy, updatedAt: record.updatedAt })
    if (hits.length === limit) break
  }
  return { hits }
}
