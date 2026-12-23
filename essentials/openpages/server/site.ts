import { OpenBaseError } from '@openbase/app-sdk/server'
import type { Domain, FileRef } from '@openbase/app-sdk'
import { SITE_ICON_TYPES, type SiteLink } from '../openbase.app'
import { forbidden, type Ctx } from './engine'

export type SiteBanner = { text: string; link: string | null }
export type SiteState = { admin: boolean; domain: Domain | null; home: string | null; banner: SiteBanner | null; nav: SiteLink[]; icon: FileRef | null }
type SiteRecord = { id: string; domain?: string | null; home?: string | null; banner?: string | null; bannerLink?: string | null; icon?: FileRef | null }

const HOST = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const SLUG = /^[a-z0-9-]{1,80}$/
const BANNER_MAX = 200
const NAV_MAX = 8
const NAV_LABEL_MAX = 60
const NAV_URL = /^(https:\/\/\S{1,1990}|\/p\/[a-z0-9-]{1,80})$/

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

export async function siteNav(ctx: Pick<Ctx, 'db'>): Promise<SiteLink[]> {
  const rows = await ctx.db.collection('siteLinks').list({ orderBy: { field: 'position', direction: 'asc' }, limit: NAV_MAX })
  return rows.map((r) => ({ label: r.label, url: r.url }))
}

export async function setSiteNav(ctx: Ctx, raw: unknown): Promise<SiteState> {
  await requireAdmin(ctx)
  const links = cleanNav(raw)
  const col = ctx.db.collection('siteLinks')
  for (const old of await col.list({ limit: NAV_MAX * 2 })) await col.delete(old.id)
  for (const [i, l] of links.entries()) await col.insert({ ...l, position: i + 1, shown: true })
  return siteOf(ctx)
}

export function cleanNav(raw: unknown): SiteLink[] {
  if (!Array.isArray(raw)) throw invalid('Navigation links are a list of a label and an address', ['nav'])
  if (raw.length > NAV_MAX) throw invalid(`At most ${NAV_MAX} navigation links`, ['nav'])
  return raw.map((l: unknown, i) => {
    const o = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>
    const label = typeof o.label === 'string' ? o.label.replace(/\s+/g, ' ').trim().slice(0, NAV_LABEL_MAX) : ''
    const url = typeof o.url === 'string' ? o.url.trim() : ''
    if (!label || !NAV_URL.test(url)) throw invalid('Each navigation link has a label and an address starting with https:// or /p/', [`nav.${i}`])
    return { label, url }
  })
}

export const bannerOf = (s: Pick<SiteRecord, 'banner' | 'bannerLink'> | null | undefined): SiteBanner | null => (s?.banner ? { text: s.banner, link: s.bannerLink ?? null } : null)

export function homeRedirect(req: { path: string; url: string }, site: Pick<SiteRecord, 'domain' | 'home'> | null | undefined): string | null {
  if (!site?.domain || !site.home || (req.path !== '/' && req.path !== '')) return null
  try {
    return new URL(req.url).hostname === site.domain ? `/p/${site.home}` : null
  } catch {
    return null
  }
}

export async function siteRecord(ctx: Pick<Ctx, 'db'>): Promise<SiteRecord | null> {
  const [s] = await ctx.db.collection('site').list({ limit: 1 })
  return (s as SiteRecord | undefined) ?? null
}

async function requireAdmin(ctx: Ctx): Promise<void> {
  if (!(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins change the published site')
}

async function saveSite(ctx: Ctx, fields: Partial<Omit<SiteRecord, 'id'>>): Promise<SiteRecord> {
  const col = ctx.db.collection('site')
  const held = await siteRecord(ctx)
  return (held ? await col.update(held.id, { ...fields, shown: true }) : await col.insert({ ...fields, shown: true })) as SiteRecord
}

async function domainOf(ctx: Ctx, name: string | null | undefined): Promise<Domain | null> {
  if (!name) return null
  return (await ctx.hosting.domains.list()).find((d) => d.domain === name) ?? null
}

export async function siteOf(ctx: Ctx): Promise<SiteState> {
  const s = await siteRecord(ctx)
  const admin = (await ctx.access.me()).isAdmin
  return { admin, domain: admin ? await domainOf(ctx, s?.domain) : null, home: s?.home ?? null, banner: bannerOf(s), nav: await siteNav(ctx), icon: s?.icon ?? null }
}

export async function setSiteDomain(ctx: Ctx, raw: string | null): Promise<SiteState> {
  await requireAdmin(ctx)
  const held = await siteRecord(ctx)
  const name = raw ? raw.trim().toLowerCase().replace(/\.$/, '') : null
  if (name && !HOST.test(name)) throw invalid('A domain is a name like www.example.com, without https:// or a path', ['domain'])
  if (held?.domain && held.domain !== name) await ctx.hosting.domains.remove(held.domain)
  if (name) {
    const domain = await ctx.hosting.domains.add(name)
    if (!domain.routes.some((r) => r.path === '/')) await ctx.hosting.domains.route({ domain: name, path: '/' })
  }
  await saveSite(ctx, { domain: name })
  return siteOf(ctx)
}

export async function checkSiteDomain(ctx: Ctx): Promise<SiteState> {
  await requireAdmin(ctx)
  const held = await siteRecord(ctx)
  if (!held?.domain) throw invalid('Add a domain first', ['domain'])
  const checked = await ctx.hosting.domains.check(held.domain)
  if (checked.status === 'verified' && !checked.routes.some((r) => r.path === '/')) await ctx.hosting.domains.route({ domain: held.domain, path: '/' })
  return siteOf(ctx)
}

export async function setSite(ctx: Ctx, input: { home?: string | null; banner?: string | null; bannerLink?: string | null }): Promise<SiteState> {
  await requireAdmin(ctx)
  const fields: Partial<Omit<SiteRecord, 'id'>> = {}
  if (input.home !== undefined) {
    const home = input.home ? input.home.trim() : null
    if (home) {
      if (!SLUG.test(home)) throw invalid('The home page is the address of a published page', ['home'])
      const [page] = await ctx.db.collection('published').list({ where: { slug: home, live: true }, limit: 1 })
      if (!page) throw invalid('The home page is a page on the web', ['home'])
    }
    fields.home = home
  }
  if (input.banner !== undefined) fields.banner = input.banner ? input.banner.trim().slice(0, BANNER_MAX) || null : null
  if (input.bannerLink !== undefined) {
    const link = input.bannerLink ? input.bannerLink.trim() : null
    if (link && (!/^https:\/\/\S+$/i.test(link) || link.length > 2_000)) throw invalid('The banner links to an address starting with https://', ['bannerLink'])
    fields.bannerLink = link
  }
  await saveSite(ctx, fields)
  return siteOf(ctx)
}

export async function setSiteIcon(ctx: Ctx, icon: FileRef | null): Promise<SiteState> {
  await requireAdmin(ctx)
  if (icon && !SITE_ICON_TYPES.includes(icon.contentType)) throw invalid('The site icon is a PNG, ICO, GIF, JPEG or WebP picture', ['icon'])
  await saveSite(ctx, { icon })
  return siteOf(ctx)
}

export type SiteHit = { slug: string; title: string; icon: string | null; snippet: string }

const SEARCH_MAX = 20
const SEARCH_QUERY_MAX = 200

export const plainSnippet = (text: string) =>
  text
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '')
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/[#*_`>|~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()

export async function searchSite(ctx: Pick<Ctx, 'db'>, raw: string): Promise<SiteHit[]> {
  const query = raw.replace(/\s+/g, ' ').trim().slice(0, SEARCH_QUERY_MAX)
  if (!query) return []
  const found = await ctx.db.collection('published').search({ query, where: { listed: true }, limit: SEARCH_MAX })
  return found.items.map(({ record, snippets }) => ({
    slug: record.slug,
    title: record.title,
    icon: record.icon ?? null,
    snippet: plainSnippet((snippets.find((s) => s.field === 'body') ?? snippets[0])?.text ?? record.description ?? ''),
  }))
}
