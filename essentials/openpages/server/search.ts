import type { RecordOf, Where } from '@openbase/app-sdk'
import type { pages } from '../openbase.app'
import { notFound, pathOf, type Ctx } from './engine'
import { namedOn } from './space-rules'
import { rowAtAddress } from './addresses'

type PageRecord = RecordOf<typeof pages>

const MAX_HITS = 20
const DEFAULT_HITS = 10
const WITHIN_POOL = 50
const EXCERPT_MAX = 2_000
const PHRASES_MAX = 3
const AROUND = 120
const PHRASE = /"([^"]{1,200})"/g

export const SEARCH_SORTS = ['best', 'edited', 'created'] as const
export type SearchSort = (typeof SEARCH_SORTS)[number]
export type SearchHit = { page: string; title: string; icon: string | null; excerpt?: string; path: string[]; by: string | null; updatedAt: string; createdAt: string }
export type SearchFilters = { titleOnly?: boolean | null; by?: string | null; since?: string | null; until?: string | null; sort?: SearchSort | null }

export const excerptOf = (text: string) =>
  text
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    .replace(/^[\s\S]*?-->/, ' ')
    .replace(/(^|\s)#{1,6}\s/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, EXCERPT_MAX)

export function phrasesOf(query: string): { phrases: string[]; rest: string } {
  const phrases = [...query.matchAll(PHRASE)].map((m) => m[1]!.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, PHRASES_MAX)
  return { phrases, rest: query.replace(PHRASE, ' ').replace(/"/g, ' ').replace(/\s+/g, ' ').trim() }
}

const flatLower = (text: string) => text.replace(/\s+/g, ' ').toLowerCase()

export const holdsPhrases = (text: string, phrases: string[]) => phrases.every((p) => flatLower(text).includes(p.toLowerCase()))

function phraseExcerpt(body: string, phrase: string): string {
  const text = excerptOf(body)
  const at = text.toLowerCase().indexOf(phrase.toLowerCase())
  if (at < 0) return ''
  return text.slice(Math.max(0, at - AROUND), at + phrase.length + AROUND).trim()
}

export function hiddenFrom(me: { userId: string | null; teams: string[] }, chain: PageRecord[]): boolean {
  const hiding = chain.filter((p) => p.hideInSearch === true)
  if (!hiding.length) return false
  if (me.userId === null) return true
  return !hiding.every((p) => namedOn(p, me.userId!, me.teams))
}

type Found = { record: PageRecord; snippets: { field: string; text: string }[] }

export async function searchPages(ctx: Ctx, input: { query: string; limit?: number | null; within?: string | null } & SearchFilters): Promise<{ hits: SearchHit[] }> {
  const col = ctx.db.collection('pages')
  const limit = Math.min(input.limit ?? DEFAULT_HITS, MAX_HITS)
  const within = input.within ?? null
  const by = input.by ?? null
  const sort = input.sort ?? 'best'
  const { phrases, rest } = phrasesOf(input.query)
  const words = rest || phrases.join(' ')
  const where: Where = { status: 'active' }
  if (input.since || input.until) where.updatedAt = { ...(input.since ? { gte: input.since } : {}), ...(input.until ? { lte: input.until } : {}) }
  const pool = within || by || phrases.length || sort !== 'best' ? WITHIN_POOL : limit
  const orderBy = { field: sort === 'created' ? 'createdAt' : 'updatedAt', direction: 'desc' as const }
  const listed = async (...alternatives: Record<string, { contains: string }>[]): Promise<Found[]> =>
    (await col.list({ where: alternatives.length === 1 ? { ...where, ...alternatives[0] } : { ...where, or: alternatives }, orderBy, limit: pool })).map((record) => ({ record, snippets: [] }))
  const [place, found, addressed, me] = await Promise.all([
    within ? col.get(within) : null,
    input.titleOnly
      ? listed({ title: { contains: phrases[0] ?? words } })
      : phrases.length
        ? listed({ title: { contains: phrases[0]! } }, { body: { contains: phrases[0]! } })
        : col.search({ semantic: words, where, limit: pool }).then((r): Found[] => r.items),
    rowAtAddress(ctx, input.query),
    ctx.access.me(),
  ])
  if (within && place?.status !== 'active') throw notFound('Page')
  const ranked = found.findIndex((f) => f.record.id === addressed)
  if (ranked > 0) found.unshift(...found.splice(ranked, 1))
  const atAddress = addressed && ranked < 0 ? await col.get(addressed) : null
  if (atAddress?.status === 'active') found.unshift({ record: atAddress, snippets: [] })
  if (sort !== 'best') found.sort((a, b) => (sort === 'created' ? b.record.createdAt.localeCompare(a.record.createdAt) : b.record.updatedAt.localeCompare(a.record.updatedAt)))
  const candidates = found.filter(({ record }) => (!by || record.createdBy === by) && (!phrases.length || holdsPhrases(input.titleOnly ? record.title : `${record.title}\n${record.body ?? ''}`, phrases)))
  const hits: SearchHit[] = []
  for (let next = 0; next < candidates.length && hits.length < limit; ) {
    const batch = candidates.slice(next, next + limit - hits.length)
    next += batch.length
    const chains = await Promise.all(batch.map(({ record }) => pathOf(ctx, record.id)))
    batch.forEach(({ record, snippets }, i) => {
      const above = chains[i]!.filter((p) => p.id !== record.id)
      if (within && record.id !== within && !above.some((p) => p.id === within)) return
      if (hiddenFrom(me, [...above, record])) return
      const snippet = snippets.find((s) => s.field === 'body') ?? snippets.find((s) => s.field === 'summary')
      const excerpt = snippet ? excerptOf(snippet.text) : phrases.length ? phraseExcerpt(record.body ?? '', phrases[0]!) : ''
      hits.push({ page: record.id, title: record.title, icon: record.icon ?? null, ...(excerpt ? { excerpt } : {}), path: above.map((p) => p.title), by: record.createdBy, updatedAt: record.updatedAt, createdAt: record.createdAt })
    })
  }
  return { hits }
}
