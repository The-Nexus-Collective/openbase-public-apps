import { definePages, type PageResult } from '@openbase/app-sdk/server'
import { Marked } from 'marked'
import app, { type SiteLink } from '../openbase.app'
import type { Ctx } from './engine'
import { COLUMNS_HTML, MATH_HTML } from '../shared/blocks/html'
import { bannerOf, homeRedirect, siteNav, siteRecord, type SiteBanner } from './site'

const SLUG = /^\/p\/([a-z0-9-]{1,80})\/?$/
const SITEMAP_MAX = 1_000

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const SAFE_HREF = /^(https?:|mailto:|#|\/p\/[a-z0-9-]{1,80}$)/i
const PICTURE = /^file:([0-9A-Za-z-]{1,64})$/
const STEPS_MAX = 200
const ARROW = /\s*(?:<-->|-\.->|==>|-->|---|--[ox])\s*(?:\|([^|]*)\|)?\s*/
const NODE = /^([A-Za-z0-9_]+)\s*(?:[[({>]+\s*"?([^"\])}]*?)"?\s*[\])}]+)?$/
const MESSAGE = /^\s*([^:]+?)\s*-{1,2}(?:>>|>|x|\))\s*[+-]?\s*([^:]+?)\s*:\s*(.+)$/

function flowSteps(lines: string[]): string[] {
  const names = new Map<string, string>()
  const steps: { from: string; to: string; label: string }[] = []
  for (const line of lines) {
    const parts = line.trim().split(ARROW)
    const nodes: string[] = []
    const labels: string[] = []
    parts.forEach((part, i) => {
      if (i % 2) return void labels.push((part ?? '').trim())
      const node = NODE.exec((part ?? '').trim())
      if (!node?.[1]) return
      if (node[2]?.trim()) names.set(node[1], node[2].trim())
      nodes.push(node[1])
    })
    for (let i = 1; i < nodes.length; i++) steps.push({ from: nodes[i - 1]!, to: nodes[i]!, label: labels[i - 1] ?? '' })
  }
  const named = (id: string) => names.get(id) ?? id
  return steps.map((s) => `${named(s.from)} → ${named(s.to)}${s.label ? `: ${s.label}` : ''}`)
}

export function diagramSteps(source: string): string[] {
  const lines = source
    .split('\n')
    .map((l) => l.replace(/%%.*$/, ''))
    .filter((l) => l.trim())
  const kind = lines[0]?.trim().split(/\s+/)[0] ?? ''
  if (kind === 'graph' || kind === 'flowchart') return flowSteps(lines.slice(1)).slice(0, STEPS_MAX)
  if (kind !== 'sequenceDiagram') return []
  return lines
    .slice(1)
    .flatMap((l) => {
      const m = MESSAGE.exec(l)
      return m ? [`${m[1]} → ${m[2]}: ${m[3]!.trim()}`] : []
    })
    .slice(0, STEPS_MAX)
}

export function diagramHtml(source: string): string {
  const steps = diagramSteps(source)
  const list = steps.length ? `<ol class="diagram-steps">${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''
  return `<figure class="diagram">${list}<pre><code class="language-mermaid">${esc(source)}</code></pre></figure>\n`
}

export function htmlOfMarkdown(markdown: string, url: (path: string) => string, pictures: ReadonlySet<string> = new Set()): string {
  const marked = new Marked({
    gfm: true,
    renderer: {
      html: ({ text }) => esc(text),
      link({ href, title, tokens }) {
        const target = SAFE_HREF.test(href) ? (href.startsWith('/p/') ? url(href) : href) : '#'
        return `<a href="${esc(target)}"${title ? ` title="${esc(title)}"` : ''}>${this.parser.parseInline(tokens)}</a>`
      },
      code({ text, lang }) {
        return lang?.trim().toLowerCase() === 'mermaid' ? diagramHtml(text) : false
      },
      image({ href, text }) {
        const id = PICTURE.exec(href)?.[1]
        return id && pictures.has(id) ? `<img src="${esc(url(`/api/_files/${id}`))}" alt="${esc(text)}" loading="lazy">` : ''
      },
    },
  }, MATH_HTML, COLUMNS_HTML)
  return marked.parse(markdown, { async: false }) as string
}

const TRAIL_MAX = 40

type Crumb = { slug: string; title: string }

async function trailOf(ctx: Pick<Ctx, 'db'>, above: string | null): Promise<Crumb[]> {
  const out: Crumb[] = []
  for (let at = above; at && out.length < TRAIL_MAX && !out.some((p) => p.slug === at); ) {
    const [up] = await ctx.db.collection('published').list({ where: { slug: at, listed: true }, limit: 1 })
    if (!up) break
    out.unshift({ slug: up.slug, title: up.title })
    at = up.above ?? null
  }
  return out
}

export const navHtml = (links: SiteLink[], url: (path: string) => string) =>
  links.length ? `<nav class="site-nav">${links.map((l) => `<a href="${esc(l.url.startsWith('/p/') ? url(l.url) : l.url)}">${esc(l.label)}</a>`).join(' ')}</nav>` : ''

export const trailHtml = (trail: Crumb[], url: (path: string) => string) =>
  trail.length ? `<nav class="breadcrumbs">${trail.map((p) => `<a href="${esc(url(`/p/${p.slug}`))}">${esc(p.title)}</a>`).join(' / ')}</nav>` : ''

export const bannerHtml = (banner: SiteBanner | null) =>
  banner ? `<p class="site-banner">${banner.link ? `<a href="${esc(banner.link)}">${esc(banner.text)}</a>` : esc(banner.text)}</p>` : ''

export const iconHtml = (icon: { id: string; contentType: string } | null | undefined, url: (path: string) => string) =>
  icon ? `<link rel="icon" type="${esc(icon.contentType)}" href="${esc(url(`/api/_files/${icon.id}`))}">` : ''

export const pages = definePages(app, async (req, ctx): Promise<PageResult> => {
  const site = await siteRecord(ctx)
  const home = homeRedirect(req, site)
  if (home) return { redirect: home, status: 302 }
  if (req.path === '/sitemap.xml') {
    const rows = await ctx.db.collection('published').list({ where: { listed: true }, limit: SITEMAP_MAX })
    const urls = rows.map((r) => `<url><loc>${esc(ctx.url(`/p/${r.slug}`))}</loc><lastmod>${esc(r.updatedAt)}</lastmod></url>`).join('')
    return { contentType: 'application/xml', content: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>` }
  }
  const slug = SLUG.exec(req.path)?.[1]
  if (!slug) return null
  const [page] = await ctx.db.collection('published').list({ where: { slug, listed: true }, limit: 1 })
  const icon = iconHtml(site?.icon, (path) => ctx.url(path))
  if (!page) return { head: `<meta name="robots" content="noindex,nofollow">${icon}` }
  const title = `${page.icon ? `${page.icon} ` : ''}${page.title}`
  const shown = new Set((page.copies ?? '').split('\n').filter(Boolean))
  const image = page.image && shown.has(page.image) ? `<meta property="og:image" content="${esc(ctx.url(`/api/_files/${page.image}`))}">` : ''
  const trail = await trailOf(ctx, page.above ?? null)
  const url = (path: string) => ctx.url(path)
  return {
    head: `<title>${esc(page.seoTitle || title)}</title><meta name="description" content="${esc(page.description ?? '')}"><meta property="og:title" content="${esc(page.seoTitle || page.title)}"><meta property="og:description" content="${esc(page.description ?? '')}">${image}<link rel="canonical" href="${esc(ctx.url(req.path))}">${icon}`,
    body: `${bannerHtml(bannerOf(site))}${navHtml(await siteNav(ctx), url)}${trailHtml(trail, url)}<article><h1>${esc(title)}</h1>${htmlOfMarkdown(page.body ?? '', url, shown)}</article>`,
  }
})
