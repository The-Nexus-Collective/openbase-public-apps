import { BadArchive } from './archive'
import type { Ctx } from './engine'

export type ConfluenceSource = { kind: 'confluence'; account: string; site: string; space: string; spaceId: string; name: string; homepage: string | null }
export type ConfluenceListed = { id: string; title: string; parentId: string | null; parentType?: string | null; position: number; container?: true }
export type ConfluenceSpace = { id: string; key: string; name: string }

export const CONFLUENCE_CONNECTOR = 'http_api'
export const CONFLUENCE_MEDIA = 'https://api.media.atlassian.com'
const SITE = /^https:\/\/[a-z0-9-]+\.atlassian\.net$/i
const SPACES_MAX = 1_000
const CONTAINERS: Record<string, string> = { folder: 'folders', database: 'databases', whiteboard: 'whiteboards', embed: 'embeds' }

export const confluenceSiteOf = (baseUrl: string | undefined): string | null => {
  if (!baseUrl) return null
  try {
    const origin = new URL(baseUrl).origin
    return SITE.test(origin) ? origin : null
  } catch {
    return null
  }
}

export async function confluenceConnections(ctx: Ctx): Promise<{ id: string; label: string; site: string }[]> {
  const accounts = await ctx.connectors.accounts(CONFLUENCE_CONNECTOR)
  return accounts.flatMap((a) => {
    const site = confluenceSiteOf(a.baseUrl)
    return site ? [{ id: a.id, label: a.label, site }] : []
  })
}

export async function confluenceRequest(ctx: Ctx, source: { account: string; site: string }, path: string, timeoutMs = 30_000): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return ctx.connectors.request({ connector: CONFLUENCE_CONNECTOR, account: source.account, url: `${source.site}${path}`, headers: { accept: 'application/json' }, timeoutMs: Math.min(30_000, timeoutMs) })
}

const refused = () => new BadArchive('confluence_denied', 'Confluence refused the connection; check its email and API token')
export const isMissing = (err: unknown): boolean => err instanceof BadArchive && err.code === 'confluence_missing'

export async function confluenceJson<T>(ctx: Ctx, source: { account: string; site: string }, path: string, timeoutMs?: number): Promise<T> {
  const res = await confluenceRequest(ctx, source, path, timeoutMs)
  if (res.status === 401 || res.status === 403) throw refused()
  if (res.status === 404) throw new BadArchive('confluence_missing', 'Confluence does not know this space or page')
  if (res.status < 200 || res.status >= 300) throw new Error(`Confluence answered ${res.status}`)
  return JSON.parse(res.body) as T
}

type Paged<T> = { results: T[]; _links?: { next?: string } }
type Listed = { id: string; title: string; parentId?: string | null; parentType?: string | null; position?: number | null }

const listedOf = (p: Listed): ConfluenceListed => ({ id: String(p.id), title: p.title, parentId: p.parentId ? String(p.parentId) : null, parentType: p.parentType ?? null, position: p.position ?? 0 })

async function spacesPage<T>(ctx: Ctx, source: { account: string; site: string }, path: string): Promise<Paged<T>> {
  try {
    return await confluenceJson<Paged<T>>(ctx, source, path)
  } catch (err) {
    throw isMissing(err) ? refused() : err
  }
}

export async function confluenceSpaces(ctx: Ctx, source: { account: string; site: string }): Promise<ConfluenceSpace[]> {
  const out: ConfluenceSpace[] = []
  let next: string | undefined = '/wiki/api/v2/spaces?limit=250&sort=name'
  while (next && out.length < SPACES_MAX) {
    const page: Paged<{ id: string; key: string; name: string; status?: string }> = await spacesPage(ctx, source, next)
    for (const s of page.results) if (s.status !== 'archived') out.push({ id: String(s.id), key: s.key, name: s.name })
    next = page._links?.next
  }
  return out
}

export async function confluenceSpace(ctx: Ctx, source: { account: string; site: string }, key: string): Promise<{ id: string; name: string; homepage: string | null }> {
  const found = await spacesPage<{ id: string; name: string; homepageId?: string | null }>(ctx, source, `/wiki/api/v2/spaces?keys=${encodeURIComponent(key)}`)
  const space = found.results[0]
  if (!space) throw new BadArchive('confluence_missing', 'Confluence does not know this space')
  return { id: String(space.id), name: space.name, homepage: space.homepageId ? String(space.homepageId) : null }
}

export async function confluencePages(ctx: Ctx, source: ConfluenceSource, from: string | null, until: number): Promise<{ pages: ConfluenceListed[]; next: string | null }> {
  const pages: ConfluenceListed[] = []
  let next: string | null = from ?? `/wiki/api/v2/spaces/${source.spaceId}/pages?limit=250&status=current`
  while (next && Date.now() < until) {
    const page: Paged<Listed> = await confluenceJson(ctx, source, next)
    pages.push(...page.results.map(listedOf))
    next = page._links?.next ?? null
  }
  return { pages, next }
}

async function confluenceContainer(ctx: Ctx, source: ConfluenceSource, id: string, type: string): Promise<ConfluenceListed> {
  try {
    return { ...listedOf(await confluenceJson<Listed>(ctx, source, `/wiki/api/v2/${CONTAINERS[type]}/${id}`)), container: true }
  } catch (err) {
    if (!isMissing(err)) throw err
    await confluenceSpace(ctx, source, source.space)
    return { id, title: type, parentId: null, position: 0, container: true }
  }
}

export function missingContainers(pages: ConfluenceListed[]): Map<string, string> {
  const known = new Set(pages.map((p) => p.id))
  return new Map(pages.flatMap((p) => (p.parentId && p.parentType && CONTAINERS[p.parentType] && !known.has(p.parentId) ? [[p.parentId, p.parentType] as const] : [])))
}

export async function withContainers(ctx: Ctx, source: ConfluenceSource, listed: ConfluenceListed[], until: number): Promise<ConfluenceListed[]> {
  const pages = [...listed]
  let missing = [...missingContainers(pages)]
  while (missing.length && Date.now() < until) {
    pages.push(await confluenceContainer(ctx, source, ...missing[0]!))
    missing = [...missingContainers(pages)]
  }
  return pages
}

export function confluenceOrder(pages: ConfluenceListed[], homepage: string | null): ConfluenceListed[] {
  const ids = new Set(pages.map((p) => p.id))
  const below = new Map<string | null, ConfluenceListed[]>()
  for (const p of pages) {
    const parent = p.parentId && ids.has(p.parentId) ? p.parentId : null
    below.set(parent, [...(below.get(parent) ?? []), p])
  }
  const out: ConfluenceListed[] = []
  const walk = (parent: string | null) => {
    const kids = (below.get(parent) ?? []).sort((a, b) => (a.id === homepage ? -1 : b.id === homepage ? 1 : a.position - b.position))
    for (const k of kids) {
      out.push(k)
      walk(k.id)
    }
  }
  walk(null)
  return out
}

export const pageIdOf = (href: string): string | null => /\/wiki\/spaces\/[^/]+\/pages\/(\d+)/.exec(href)?.[1] ?? /[?&]pageId=(\d+)/.exec(href)?.[1] ?? null

export const downloadPathOf = (href: string, site: string): string | null => {
  const path = href.startsWith(site) ? href.slice(site.length) : href
  return /^\/wiki\/download\/(attachments|thumbnails)\//.test(path) ? path : null
}

export const shownFileOf = (href: string, site: string): { path: string; name: string } | null => {
  const path = href.startsWith(site) ? href.slice(site.length) : href
  if (!path.startsWith('/wiki/')) return null
  const shown = new globalThis.URL(path, site).searchParams.get('preview') ?? ''
  const [, page, file, name] = /^\/(\d+)\/(\d+)\/(.+)$/.exec(shown) ?? []
  return page && file && name ? { path: `/wiki/rest/api/content/${page}/child/attachment/att${file}/download`, name } : null
}
