import { f } from '@openbase/app-sdk'
import { createWorker, defineAction, definePages, OpenBaseError, type PageResult } from '@openbase/app-sdk/server'
import app, { MODEL } from '../openbase.app'
import { callContract, listContract, requireEditorOrAdmin, safeJsonParse } from './util'
import {
  checkPromptVisibility,
  collectAppAnswers,
  configureRankings,
  configureSearchData,
  createVisibilityPrompt,
  promptHistory,
  rankingsOverview,
  refreshWeeklySummary,
  runVisibilityBatch,
  scheduledVisibilitySweep,
  setPromptMarket,
  startVisibilitySweep,
  stopVisibilityRun,
  visibilityInsights,
  writeWeeklySummary,
} from './visibility'

function normalizePath(raw: string): string {
  const trimmed = raw.trim()
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return withSlash.replace(/\/+/g, '/').replace(/\/$/, '') || '/'
}

function escHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const draftPage = defineAction(
  app,
  {
    effect: 'write',
    description: 'Creates or updates a structured SEO/GEO authority page draft (page@1.draft).',
    input: {
      path: f.string({ required: true, maxLength: 200, label: 'URL path' }),
      language: f.string({ required: true, maxLength: 16, label: 'Language code' }),
      title: f.string({ required: true, maxLength: 200, label: 'Page title' }),
      summary: f.text({ maxLength: 1_000, label: 'Meta summary' }),
      body: f.text({ required: true, maxLength: 40_000, label: 'Structured page body' }),
      faqJson: f.text({ maxLength: 20_000, label: 'FAQ JSON-LD items' }),
      sourceObjection: f.string({ maxLength: 400, label: 'Originating buyer objection' }),
      market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
      message: f.string({ maxLength: 200, label: 'Playbooks message ref (message@1)' }),
    },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, Boolean(ctx.user.app))
    const path = normalizePath(input.path)
    if (input.body.trim().length < 10) {
      throw new OpenBaseError(400, 'body_too_short', 'Page body must be at least 10 characters.')
    }

    const [existing] = await ctx.db.collection('seoPages').list({ where: { path }, limit: 1 })
    if (existing) {
      const updated = await ctx.db.collection('seoPages').update(existing.id, {
        language: input.language.trim(),
        title: input.title.trim(),
        summary: input.summary?.trim() ?? existing.summary ?? null,
        body: input.body.trim(),
        faqJson: input.faqJson ?? existing.faqJson ?? null,
        sourceObjection: input.sourceObjection ?? existing.sourceObjection ?? null,
        market: input.market ?? existing.market ?? null,
        message: input.message ?? existing.message ?? null,
      })
      return { id: updated.id, path: updated.path }
    }

    const created = await ctx.db.collection('seoPages').insert({
      path,
      language: input.language.trim(),
      title: input.title.trim(),
      summary: input.summary?.trim() ?? null,
      body: input.body.trim(),
      faqJson: input.faqJson ?? null,
      sourceObjection: input.sourceObjection ?? null,
      market: input.market ?? null,
      message: input.message ?? null,
      listed: false,
      status: 'draft',
    })
    return { id: created.id, path: created.path }
  },
)

const publishPage = defineAction(
  app,
  {
    effect: 'write',
    description: 'Publishes a draft SEO/GEO page so search crawlers, /sitemap.xml, /llms.txt and visitors read it (page@1.publish).',
    input: {
      page: f.string({ required: true, maxLength: 200, label: 'Page ID' }),
    },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, Boolean(ctx.user.app))
    const rawId = input.page.includes(':') ? input.page.split(':').pop()! : input.page
    const row = await ctx.db.collection('seoPages').get(rawId)
    if (!row) throw new OpenBaseError(404, 'not_found', 'SEO page not found.')

    await ctx.db.collection('seoPages').update(row.id, { listed: true })
    const published = row.status === 'draft'
      ? await ctx.db.collection('seoPages').transition(row.id, 'publishSeoPage')
      : row

    if (published.message) {
      await callContract(ctx.formats, 'message@1', 'recordOutcome', {
        message: published.message,
        channel: 'web',
        kind: 'sent',
      })
    }

    return { id: published.id, path: published.path }
  },
)

const generateObjectionPage = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Turns a recurring sales call or email objection into a Brain-grounded SEO/GEO comparison page with structured FAQ JSON-LD.',
    input: {
      objection: f.string({ required: true, maxLength: 400, label: 'Recurring buyer objection or question' }),
      path: f.string({ required: true, maxLength: 200, label: 'Target URL path (e.g. /compare/governance)' }),
      language: f.string({ maxLength: 16, label: 'Language code (default en)' }),
      market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
      message: f.string({ maxLength: 200, label: 'Playbooks message ref (message@1)' }),
    },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, false)
    const brainRes = await callContract<{ hits?: Array<{ title: string; excerpt?: string }> }>(
      ctx.formats,
      'knowledge@1',
      'search',
      { query: input.objection, limit: 5 },
    )
    const brainFacts = (brainRes?.hits ?? [])
      .map((h) => `${h.title}: ${h.excerpt ?? ''}`)
      .join('\n')
      .slice(0, 2_500)

    const aiRes = await ctx.ai.text({
      model: MODEL,
      system: [
        'You author clear, factual B2B technical authority and comparison pages optimized for both human buyers and AI answer-engine citation.',
        'Ground every factual claim strictly in the provided Company Brain excerpts; never fabricate benchmarks, certifications, or competitor weaknesses.',
        'Return JSON: { title: string, summary: string, bodyMarkdown: string, faqs: [{ question: string, answer: string }] }.',
      ].join(' '),
      prompt: JSON.stringify({
        objection: input.objection,
        language: input.language ?? 'en',
        brainFacts,
      }),
      output: 'json',
      temperature: 0.2,
      maxTokens: 1_500,
    })

    const parsed = safeJsonParse<{
      title?: string
      summary?: string
      bodyMarkdown?: string
      faqs?: Array<{ question: string; answer: string }>
    }>(aiRes.text, {})

    const path = normalizePath(input.path)
    const title = (parsed.title || input.objection).slice(0, 200)
    const summary = (parsed.summary || `Verified architectural guide addressing: ${input.objection}`).slice(0, 950)
    const body = (parsed.bodyMarkdown || `# ${title}\n\n${summary}`).slice(0, 39_000)
    const faqJson = JSON.stringify(parsed.faqs ?? [])

    const created = await ctx.db.collection('seoPages').insert({
      path,
      language: (input.language ?? 'en').trim(),
      title,
      summary,
      body,
      faqJson,
      sourceObjection: input.objection.slice(0, 400),
      market: input.market ?? null,
      message: input.message ?? null,
      listed: false,
      status: 'draft',
    })

    return { page: created }
  },
)

const auditUrl = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Crawls a live URL via ctx.web.read and evaluates technical SEO metadata, heading hierarchy, factual density and GEO/AEO citation readiness.',
    input: {
      url: f.string({ required: true, maxLength: 500, label: 'URL to audit' }),
    },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, false)
    const page = await ctx.web.read({ url: input.url.trim(), fresh: true })
    const words = page.markdown.trim().split(/\s+/).filter(Boolean).length

    const aiRes = await ctx.ai.text({
      model: MODEL,
      system: [
        'You audit web page content for technical search engine optimization (SEO) and AI answer-engine citation readiness (GEO/AEO).',
        'Assess heading clarity, direct question-answering structure, verifiable specificity, and metadata completeness.',
        'Return JSON: { seoScore: integer 0..100, geoScore: integer 0..100, recommendations: string }.',
      ].join(' '),
      prompt: JSON.stringify({
        url: page.finalUrl,
        title: page.title,
        wordCount: words,
        markdownExcerpt: page.markdown.slice(0, 3_000),
      }),
      output: 'json',
      temperature: 0.1,
      maxTokens: 600,
    })

    const parsed = safeJsonParse<{
      seoScore?: number
      geoScore?: number
      recommendations?: string
    }>(aiRes.text, {})

    const audit = await ctx.db.collection('urlAudits').insert({
      url: page.finalUrl || input.url.trim(),
      seoScore: Math.max(0, Math.min(100, Math.round(Number(parsed.seoScore ?? 75)))),
      geoScore: Math.max(0, Math.min(100, Math.round(Number(parsed.geoScore ?? 70)))),
      wordCount: words,
      recommendations: (parsed.recommendations || 'Add structured FAQ schema and concise summary paragraphs.').slice(0, 2_900),
    })

    return { audit }
  },
)

const createCalculator = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Creates an interactive ROI or sizing campaign calculator record with its own isolated OpenBase code repository (repos: true) and returns a coding-agent connection link.',
    input: {
      name: f.string({ required: true, maxLength: 160, label: 'Calculator name' }),
      slug: f.string({ required: true, maxLength: 80, label: 'URL slug' }),
      formulaSummary: f.text({ required: true, maxLength: 2_000, label: 'Calculation inputs, formulas & CTA spec' }),
      market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
    },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, false)
    const slug = input.slug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
    if (!slug) throw new OpenBaseError(400, 'invalid_slug', 'Provide a valid URL slug.')

    const created = await ctx.db.collection('calculators').insert({
      name: input.name.trim(),
      slug,
      formulaSummary: input.formulaSummary.trim(),
      market: input.market ?? null,
      status: 'draft',
    })

    const repo = await ctx.repos.create({
      collection: 'calculators',
      id: created.id,
      name: created.name,
    })
    const connection = await ctx.repos.connect({
      collection: 'calculators',
      id: created.id,
    })

    const updated = await ctx.db.collection('calculators').update(created.id, {
      gitUrl: repo.gitUrl,
    })

    return {
      calculator: updated,
      gitUrl: repo.gitUrl,
      connectUrl: connection.url,
    }
  },
)

export const pages = definePages(app, async (req, ctx): Promise<PageResult> => {
  if (req.path === '/sitemap.xml') {
    const published = await ctx.db.collection('seoPages').list({ where: { listed: true }, limit: 500 })
    const urls = published
      .map((p) => `<url><loc>${escHtml(ctx.url(p.path))}</loc><lastmod>${escHtml(p.updatedAt)}</lastmod></url>`)
      .join('')
    return {
      contentType: 'application/xml',
      content: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`,
    }
  }

  if (req.path === '/llms.txt') {
    const published = await ctx.db.collection('seoPages').list({ where: { listed: true }, limit: 500 })
    const lines = [
      '# Authority & Technical Documentation Index',
      '',
      ...published.map((p) => `- [${p.title}](${ctx.url(p.path)}): ${p.summary ?? ''}`),
    ]
    return {
      contentType: 'text/plain',
      content: lines.join('\n'),
    }
  }

  const normalized = normalizePath(req.path)
  const [page] = await ctx.db.collection('seoPages').list({ where: { path: normalized, listed: true }, limit: 1 })
  if (!page) return null

  const faqs = safeJsonParse<Array<{ question?: string; answer?: string }>>(page.faqJson ?? '[]', [])
  const jsonLd: Record<string, unknown> =
    faqs.length > 0
      ? {
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: faqs
            .filter((q) => q.question && q.answer)
            .map((q) => ({
              '@type': 'Question',
              name: q.question,
              acceptedAnswer: { '@type': 'Answer', text: q.answer },
            })),
        }
      : {
          '@context': 'https://schema.org',
          '@type': 'Article',
          headline: page.title,
          description: page.summary ?? '',
          inLanguage: page.language,
        }

  const head = [
    `<title>${escHtml(page.title)}</title>`,
    `<meta name="description" content="${escHtml(page.summary ?? page.title)}" />`,
    `<link rel="canonical" href="${escHtml(ctx.url(page.path))}" />`,
    `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`,
  ].join('')

  const paragraphs = page.body
    .split(/\n{2,}/)
    .map((block) => `<p>${escHtml(block.trim())}</p>`)
    .join('')

  const body = `<main><article lang="${escHtml(page.language)}"><h1>${escHtml(page.title)}</h1>${paragraphs}</article></main>`
  return { status: 200, head, body }
})

const formChoices = defineAction(
  app,
  {
    effect: 'read',
    description: 'Lists the Playbooks markets and messaging angles an authority page can be written for, by name, so nobody types references.',
    input: {},
  },
  async (_input, ctx) => {
    const [markets, messages] = await Promise.all([listContract(ctx.formats, 'market@1'), listContract(ctx.formats, 'message@1')])
    return {
      markets: markets.filter((m) => typeof m.ref === 'string').map((m) => ({ value: String(m.ref), label: String(m.name ?? m.code ?? 'Market') })),
      messages: messages
        .filter((m) => typeof m.ref === 'string')
        .map((m) => ({ value: String(m.ref), label: String(m.name ?? 'Angle'), market: typeof m.market === 'string' ? m.market : null })),
    }
  },
)

export const actions = {
  configureRankings,
  configureSearchData,
  createVisibilityPrompt,
  setPromptMarket,
  checkPromptVisibility,
  startVisibilitySweep,
  stopVisibilityRun,
  writeWeeklySummary,
  visibilityInsights,
  promptHistory,
  draftPage,
  publishPage,
  generateObjectionPage,
  auditUrl,
  createCalculator,
  rankingsOverview,
  formChoices,
}

export const triggers = {
  scheduledVisibilitySweep,
  runVisibilityBatch,
  collectAppAnswers,
  refreshWeeklySummary,
}

export default createWorker(app, { actions, triggers, pages })
