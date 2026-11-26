import { definePages, type PageResult } from '@openbase/app-sdk/server'
import { Marked } from 'marked'
import app from '../openbase.app'
import { COLUMNS_HTML, MATH_HTML } from '../shared/blocks/html'
import { bannerOf, homeRedirect, siteRecord, type SiteBanner } from './site'

const SLUG = /^\/p\/([a-z0-9-]{1,80})\/?$/
const SITEMAP_MAX = 1_000

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const SAFE_HREF = /^(https?:|mailto:|#|\/p\/[a-z0-9-]{1,80}$)/i
const PICTURE = /^file:([0-9A-Za-z-]{1,64})$/

export function htmlOfMarkdown(markdown: string, url: (path: string) => string, pictures: ReadonlySet<string> = new Set()): string {
  const marked = new Marked({
    gfm: true,
    renderer: {
      html: ({ text }) => esc(text),
      link({ href, title, tokens }) {
        const target = SAFE_HREF.test(href) ? (href.startsWith('/p/') ? url(href) : href) : '#'
        return `<a href="${esc(target)}"${title ? ` title="${esc(title)}"` : ''}>${this.parser.parseInline(tokens)}</a>`
      },
      image({ href, text }) {
        const id = PICTURE.exec(href)?.[1]
        return id && pictures.has(id) ? `<img src="${esc(url(`/api/_files/${id}`))}" alt="${esc(text)}" loading="lazy">` : ''
      },
    },
  }, MATH_HTML, COLUMNS_HTML)
  return marked.parse(markdown, { async: false }) as string
}

export const bannerHtml = (banner: SiteBanner | null) =>
  banner ? `<p class="site-banner">${banner.link ? `<a href="${esc(banner.link)}">${esc(banner.text)}</a>` : esc(banner.text)}</p>` : ''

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
  if (!page) return { head: '<meta name="robots" content="noindex,nofollow">' }
  const title = `${page.icon ? `${page.icon} ` : ''}${page.title}`
  return {
    head: `<title>${esc(title)}</title><meta name="description" content="${esc(page.description ?? '')}"><meta property="og:title" content="${esc(page.title)}"><meta property="og:description" content="${esc(page.description ?? '')}"><link rel="canonical" href="${esc(ctx.url(req.path))}">`,
    body: `${bannerHtml(bannerOf(site))}<article><h1>${esc(title)}</h1>${htmlOfMarkdown(page.body ?? '', (path) => ctx.url(path), new Set((page.copies ?? '').split('\n').filter(Boolean)))}</article>`,
  }
})
