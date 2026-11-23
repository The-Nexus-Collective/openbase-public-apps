import { notFound, type Ctx } from './engine'

const MAX_HITS = 20
const DEFAULT_HITS = 10
const WITHIN_POOL = 50
const EXCERPT_MAX = 2_000

export type SearchHit = { page: string; title: string; excerpt?: string; path: string[] }

export const excerptOf = (text: string) =>
  text
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    .replace(/^[\s\S]*?-->/, ' ')
    .replace(/(^|\s)#{1,6}\s/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, EXCERPT_MAX)

export async function searchPages(ctx: Ctx, input: { query: string; limit?: number | null; within?: string | null }): Promise<{ hits: SearchHit[] }> {
  const col = ctx.db.collection('pages')
  const limit = Math.min(input.limit ?? DEFAULT_HITS, MAX_HITS)
  const within = input.within ?? null
  if (within && (await col.get(within))?.status !== 'active') throw notFound('Page')
  const found = await col.search({ semantic: input.query, where: { status: 'active' }, limit: within ? WITHIN_POOL : limit })
  const hits: SearchHit[] = []
  for (const { record, snippets } of found.items) {
    const above = (await col.path(record.id)).filter((p) => p.id !== record.id)
    if (within && record.id !== within && !above.some((p) => p.id === within)) continue
    const snippet = snippets.find((s) => s.field === 'body') ?? snippets.find((s) => s.field === 'summary')
    const excerpt = snippet ? excerptOf(snippet.text) : ''
    hits.push({ page: record.id, title: record.title, ...(excerpt ? { excerpt } : {}), path: above.map((p) => p.title) })
    if (hits.length === limit) break
  }
  return { hits }
}
