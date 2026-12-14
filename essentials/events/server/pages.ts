import { definePages } from '@openbase/app-sdk/server'
import type { PageContext, PageResult } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { esc, renderPage } from '../shared/render'
import type { LandingModel } from '../shared/render'
import { publicStrings, formatRange } from '../shared/strings'
import { landingModel } from './model'
import type { EventRecord } from './model'

type PCtx = PageContext<(typeof app)['collections']>

function jsonLd(model: LandingModel, event: EventRecord, url: string, image: string | null): string {
  const e = model.event
  const place = e.venue || e.address ? { '@type': 'Place', name: e.venue ?? e.address, ...(e.address ? { address: e.address } : {}) } : null
  const virtual = e.online ? { '@type': 'VirtualLocation', url } : null
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: e.title,
    ...(e.summary ? { description: e.summary } : {}),
    startDate: e.startsAt,
    ...(e.endsAt ? { endDate: e.endsAt } : {}),
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: place && virtual ? 'https://schema.org/MixedEventAttendanceMode' : virtual ? 'https://schema.org/OnlineEventAttendanceMode' : 'https://schema.org/OfflineEventAttendanceMode',
    location: [place, virtual].filter(Boolean),
    ...(image ? { image: [image] } : {}),
    ...(e.organizer ? { organizer: { '@type': 'Organization', name: e.organizer } } : {}),
    url,
    offers: model.tickets.map((t) => ({
      '@type': 'Offer',
      name: t.name,
      url,
      ...(t.state === 'ended' ? { availability: 'https://schema.org/Discontinued' } : {}),
      ...(t.price ? { description: t.price } : {}),
      ...(t.salesEnd ? { validThrough: t.salesEnd } : {}),
    })),
    inLanguage: event.language,
  }
  return JSON.stringify(data).replace(/</g, '\\u003c')
}

async function eventPage(ctx: PCtx, slug: string, path: string): Promise<PageResult> {
  const [event] = await ctx.db.collection('events').list({ where: { slug, published: true }, limit: 1 })
  if (!event) return { status: 404, head: '<title>Not found</title><meta name="robots" content="noindex">' }
  const model = await landingModel(ctx, event, new Date(), { counted: false })
  const url = ctx.url(path)
  // Only pictures the live version shows: a picture added since must not reach the page before a version uses it.
  const shown = JSON.stringify(model.doc).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []
  const firstPicture = shown.map((id) => model.assets[id]).find((a) => a && a.contentType.startsWith('image/') && a.contentType !== 'image/svg+xml')
  const image = event.socialImage ? ctx.files.url(event.socialImage.id) : firstPicture ? ctx.files.url(firstPicture.file) : null
  const title = event.seoTitle ?? event.title
  const description = event.seoDescription ?? event.summary ?? event.tagline ?? formatRange(event.startsAt, event.endsAt, event.language, event.timeZone)
  const head = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:locale" content="${esc(event.language)}">`,
    ...(image ? [`<meta property="og:image" content="${esc(image)}">`, `<meta name="twitter:image" content="${esc(image)}">`] : []),
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
    `<script type="application/ld+json">${jsonLd(model, event, url, image)}</script>`,
  ].join('')
  const { html, css } = renderPage(model, { mode: 'static', fileUrl: (id) => ctx.files.url(id) })
  return { head, body: `<style>${css.replace(/<\/style/gi, '')}</style>${html}` }
}

async function index(ctx: PCtx): Promise<PageResult> {
  const now = Date.now()
  const events = (await ctx.db.collection('events').list({ where: { published: true }, orderBy: { field: 'startsAt', direction: 'asc' }, limit: 200 })).filter(
    (e) => new Date(e.endsAt ?? e.startsAt).getTime() >= now,
  )
  const lang = events[0]?.language ?? 'en'
  const s = publicStrings(lang)
  const items = events
    .map(
      (e) =>
        `<li><a href="${esc(ctx.url(`/e/${e.slug}`))}"><strong>${esc(e.title)}</strong></a><br><span>${esc(formatRange(e.startsAt, e.endsAt, e.language, e.timeZone))}</span>${e.venue ? ` · <span>${esc(e.venue)}</span>` : ''}${
          e.summary ? `<p>${esc(e.summary)}</p>` : ''
        }</li>`,
    )
    .join('')
  return {
    head: `<title>Events</title><link rel="canonical" href="${esc(ctx.url('/'))}"><meta name="description" content="${esc(events.map((e) => e.title).join(' · ').slice(0, 160) || 'Events')}">`,
    body: `<main lang="${esc(lang)}"><h1>Events</h1>${items ? `<ul>${items}</ul>` : `<p>${esc(s.notYet)}</p>`}</main>`,
  }
}

async function sitemap(ctx: PCtx): Promise<PageResult> {
  const events = await ctx.db.collection('events').list({ where: { published: true }, limit: 1000 })
  const urls = [`<url><loc>${esc(ctx.url('/'))}</loc></url>`, ...events.map((e) => `<url><loc>${esc(ctx.url(`/e/${e.slug}`))}</loc><lastmod>${esc(e.updatedAt)}</lastmod></url>`)].join('')
  return { contentType: 'application/xml', content: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>` }
}

export const pages = definePages(app, async (req, ctx) => {
  if (req.path === '/sitemap.xml') return sitemap(ctx)
  if (req.path === '/' || req.path === '' || req.path === '/e' || req.path === '/e/') return index(ctx)
  const slug = /^\/e\/([a-z0-9-]{1,80})\/?$/.exec(req.path)?.[1]
  if (slug) return eventPage(ctx, slug, `/e/${slug}`)
  if (req.path.startsWith('/r/') || req.path.startsWith('/i/')) return { head: '<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">' }
  return null
})
