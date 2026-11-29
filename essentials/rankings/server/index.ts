import { f } from '@openbase/app-sdk'
import {
  createWorker,
  defineAction,
  definePages,
  defineTrigger,
  OpenBaseError,
  widget,
  type AccessClient,
  type PageResult,
} from '@openbase/app-sdk/server'
import app, { MODEL } from '../openbase.app'

type RawFormatsBridge = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: string; result?: unknown }>
}

async function callContract<T = Record<string, unknown>>(
  formats: unknown,
  contract: string,
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<T | null> {
  const bridge = formats as RawFormatsBridge
  const res = await bridge.call(contract, action, input, options)
  if (res.status === 'none') return null
  return (res.result ?? null) as T | null
}

function normalizeDomain(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]!
    .split(':')[0]!
}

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

function safeJsonParse<T>(raw: string, fallback: T): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
  try {
    return JSON.parse(cleaned) as T
  } catch {
    return fallback
  }
}

async function requireEditorOrAdmin(
  userRole: string,
  access: AccessClient,
  hasCallingApp: boolean,
): Promise<void> {
  if (hasCallingApp || userRole === 'admin' || userRole === 'server') return
  const me = await access.me()
  if (me.isAdmin || me.roles.includes('editor')) return
  throw new OpenBaseError(403, 'forbidden', 'Only SEO & Authority Editors or workspace admins can run this action.')
}

function requireAdminOnly(userRole: string): void {
  if (userRole !== 'admin') {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins can configure page@1 callers and public AI crawler domains.')
  }
}

const configureRankings = defineAction(
  app,
  {
    effect: 'write',
    description: 'Configures primary brand domain, AI-crawler hosting rules and apps permitted to call page@1 (admin only).',
    input: {
      brandDomain: f.string({ required: true, maxLength: 253, label: 'Primary brand domain' }),
      allowAiCrawlersOnDomain: f.boolean({ label: 'Register domain & allow AI crawlers (GPTBot, ClaudeBot, PerplexityBot)' }),
      allowedCallerAppIds: f.apps({ label: 'Allowed page@1 caller app IDs' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)
    const domain = normalizeDomain(input.brandDomain)
    if (!domain.includes('.')) throw new OpenBaseError(400, 'invalid_domain', 'Provide a valid domain.')

    if (input.allowAiCrawlersOnDomain) {
      const existingDomains = await ctx.hosting.domains.list()
      if (!existingDomains.some((d) => d.domain === domain)) {
        await ctx.hosting.domains.add(domain)
      }
      await ctx.hosting.domains.configure({ domain, aiCrawlers: 'allow' })
    }

    const [existing] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
    const patch = {
      scope: 'workspace' as const,
      brandDomain: domain,
      callers: input.allowedCallerAppIds ?? existing?.callers ?? [],
    }
    if (existing) {
      await ctx.db.collection('integrations').update(existing.id, patch)
    } else {
      await ctx.db.collection('integrations').insert(patch)
    }

    return { configured: true, brandDomain: domain }
  },
)

const createVisibilityPrompt = defineAction(
  app,
  {
    effect: 'write',
    description: 'Adds a target organic keyword or AI buyer prompt to track brand ranking and GEO/AEO citation share.',
    input: {
      query: f.string({ required: true, maxLength: 300, label: 'Keyword or AI buyer prompt' }),
      targetDomain: f.string({ maxLength: 253, label: 'Target domain (defaults to configured brand domain)' }),
      market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
      message: f.string({ maxLength: 200, label: 'Playbooks message ref (message@1)' }),
    },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, false)
    const [cfg] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
    const targetDomain = normalizeDomain(input.targetDomain ?? cfg?.brandDomain ?? '')
    if (!targetDomain.includes('.')) {
      throw new OpenBaseError(400, 'missing_domain', 'Provide targetDomain or configure brandDomain first.')
    }

    const prompt = await ctx.db.collection('visibilityPrompts').insert({
      query: input.query.trim(),
      targetDomain,
      market: input.market ?? null,
      message: input.message ?? null,
      status: 'active',
    })
    return { prompt }
  },
)

const checkPromptVisibility = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Checks live organic search results and synthesizes AI answer citations (GEO/AEO) for a tracked prompt, appending to citationLogs.',
    input: {
      promptId: f.string({ required: true, maxLength: 120, label: 'Visibility prompt ID' }),
    },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, false)
    const promptRow = await ctx.db.collection('visibilityPrompts').get(input.promptId)
    if (!promptRow) throw new OpenBaseError(404, 'not_found', 'Visibility prompt not found.')
    if (promptRow.status !== 'active') {
      throw new OpenBaseError(409, 'prompt_inactive', `Prompt is ${promptRow.status}.`)
    }

    const search = await ctx.web.search({ query: promptRow.query, limit: 10 })
    const results = search.results

    let organicRank = 0
    results.forEach((r, idx) => {
      if (organicRank === 0 && normalizeDomain(r.url).endsWith(promptRow.targetDomain)) {
        organicRank = idx + 1
      }
    })

    const aiRes = await ctx.ai.text({
      model: MODEL,
      system: [
        'You evaluate search results for an informational or commercial buyer query as an AI answer engine.',
        'Determine whether the target domain is cited among authoritative sources, list other cited domains, and summarize the answer.',
        'Return JSON: { aiCited: boolean, competitorsCited: string[], answerExcerpt: string }.',
      ].join(' '),
      prompt: JSON.stringify({
        query: promptRow.query,
        targetDomain: promptRow.targetDomain,
        results: results.map((r) => ({ title: r.title, url: r.url, snippet: r.snippet })),
      }),
      output: 'json',
      temperature: 0.1,
      maxTokens: 500,
    })

    const parsed = safeJsonParse<{
      aiCited?: boolean
      competitorsCited?: string[]
      answerExcerpt?: string
    }>(aiRes.text, {})

    const aiCited = Boolean(parsed.aiCited || organicRank > 0)
    const competitorsCited = (parsed.competitorsCited ?? [])
      .map((c) => normalizeDomain(String(c)))
      .filter((c) => c && c !== promptRow.targetDomain)
      .slice(0, 8)
      .join(', ')

    const log = await ctx.db.collection('citationLogs').insert({
      prompt: promptRow.id,
      organicRank,
      aiCited,
      competitorsCited: competitorsCited || null,
      citedUrls: results.map((r) => r.url).join('\n').slice(0, 1_900),
      answerExcerpt: (parsed.answerExcerpt || results[0]?.snippet || '').slice(0, 1_900),
    })

    await ctx.db.collection('visibilityPrompts').update(promptRow.id, {
      latestOrganicRank: organicRank,
      latestAiCited: aiCited,
      lastCheckedAt: new Date().toISOString(),
    })

    return { logId: log.id, organicRank, aiCited, competitorsCited }
  },
)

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

const rankingsOverview = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns organic SEO rank metrics, GEO/AEO citation share, published page@1 count and active campaign calculators.',
    input: {},
  },
  async (_input, ctx) => {
    const [prompts, logs, pageRows, audits, calcs] = await Promise.all([
      ctx.db.collection('visibilityPrompts').list({ limit: 100 }),
      ctx.db.collection('citationLogs').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 }),
      ctx.db.collection('seoPages').list({ limit: 100 }),
      ctx.db.collection('urlAudits').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 }),
      ctx.db.collection('calculators').list({ limit: 50 }),
    ])

    const activePrompts = prompts.filter((p) => p.status === 'active')
    const aiCitedCount = activePrompts.filter((p) => p.latestAiCited).length
    const citationSharePct = activePrompts.length > 0 ? Math.round((aiCitedCount / activePrompts.length) * 100) : 0
    const publishedPagesCount = pageRows.filter((p) => p.status === 'published').length
    const draftPagesCount = pageRows.filter((p) => p.status === 'draft').length
    const liveCalculatorsCount = calcs.filter((c) => c.status === 'live').length

    return {
      trackedPromptsCount: activePrompts.length,
      aiCitedCount,
      citationSharePct,
      totalChecks: logs.length,
      publishedPagesCount,
      draftPagesCount,
      auditsCount: audits.length,
      liveCalculatorsCount,
      _widget: widget('visibilityPulse', {}),
    }
  },
)

const scheduledVisibilitySweep = defineTrigger(
  app,
  {
    on: { schedule: 'daily' },
    as: 'app',
    description: 'Runs daily organic & GEO/AEO visibility checks across active prompts.',
  },
  async (_event, ctx) => {
    const active = await ctx.db.collection('visibilityPrompts').list({ where: { status: 'active' }, limit: 15 })
    for (const p of active) {
      const search = await ctx.web.search({ query: p.query, limit: 5 }).catch(() => ({ results: [] }))
      let rank = 0
      search.results.forEach((r, idx) => {
        if (rank === 0 && normalizeDomain(r.url).endsWith(p.targetDomain)) rank = idx + 1
      })
      await ctx.db.collection('visibilityPrompts').update(p.id, {
        latestOrganicRank: rank,
        lastCheckedAt: new Date().toISOString(),
      })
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
    const bridge = ctx.formats as unknown as { list: (format: string, query?: { limit?: number }) => Promise<{ items: Record<string, unknown>[] }> }
    const read = async (format: string) => (await bridge.list(format, { limit: 100 }).catch(() => ({ items: [] }))).items ?? []
    const [markets, messages] = await Promise.all([read('market@1'), read('message@1')])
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
  createVisibilityPrompt,
  checkPromptVisibility,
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
}

export default createWorker(app, { actions, triggers, pages })
