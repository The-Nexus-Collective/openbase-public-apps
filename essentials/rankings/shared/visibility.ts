export const AI_ENGINES = ['perplexity_sonar', 'google_ai_overview', 'chatgpt_app', 'gemini_app'] as const
export type AiEngine = (typeof AI_ENGINES)[number]

export const APP_ENGINES = ['chatgpt_app', 'gemini_app'] as const
export type AppEngine = (typeof APP_ENGINES)[number]

export const RANK_PROVIDERS = ['dataforseo', 'web_search'] as const
export type RankProvider = (typeof RANK_PROVIDERS)[number]

export const CITATION_SOURCES = ['engine', 'answer_text'] as const
export type CitationSource = (typeof CITATION_SOURCES)[number]

export const ENGINE_LABELS: Record<AiEngine, string> = {
  perplexity_sonar: 'Perplexity',
  google_ai_overview: 'Google AI Overview',
  chatgpt_app: 'ChatGPT',
  gemini_app: 'Gemini',
}

export const ENGINE_ROUTES: Record<AiEngine, string> = {
  perplexity_sonar: 'Perplexity Sonar searches the web live and answers; asked with your workspace AI budget.',
  google_ai_overview: 'The AI Overview on the Google results page, read with each search position check through DataForSEO.',
  chatgpt_app: 'The ChatGPT app as people use it, asked through DataForSEO; answers arrive within about 45 minutes.',
  gemini_app: 'The Gemini app as people use it, asked through DataForSEO; answers arrive within about 45 minutes.',
}

export const RANK_PROVIDER_LABELS: Record<RankProvider, string> = {
  dataforseo: 'Google via DataForSEO',
  web_search: 'Built-in web search (fallback)',
}

export type MarketLocale = {
  countryCode: string
  name: string
  languageCode: string
  locationCode: number
}

// DataForSEO location codes are Google Ads geo target ids: 2000 + ISO 3166 numeric for countries.
export const MARKET_LOCALES: readonly MarketLocale[] = [
  { countryCode: 'US', name: 'United States', languageCode: 'en', locationCode: 2840 },
  { countryCode: 'GB', name: 'United Kingdom', languageCode: 'en', locationCode: 2826 },
  { countryCode: 'IE', name: 'Ireland', languageCode: 'en', locationCode: 2372 },
  { countryCode: 'CA', name: 'Canada', languageCode: 'en', locationCode: 2124 },
  { countryCode: 'AU', name: 'Australia', languageCode: 'en', locationCode: 2036 },
  { countryCode: 'NZ', name: 'New Zealand', languageCode: 'en', locationCode: 2554 },
  { countryCode: 'IN', name: 'India', languageCode: 'en', locationCode: 2356 },
  { countryCode: 'DE', name: 'Germany', languageCode: 'de', locationCode: 2276 },
  { countryCode: 'AT', name: 'Austria', languageCode: 'de', locationCode: 2040 },
  { countryCode: 'CH', name: 'Switzerland', languageCode: 'de', locationCode: 2756 },
  { countryCode: 'NO', name: 'Norway', languageCode: 'nb', locationCode: 2578 },
  { countryCode: 'SE', name: 'Sweden', languageCode: 'sv', locationCode: 2752 },
  { countryCode: 'DK', name: 'Denmark', languageCode: 'da', locationCode: 2208 },
  { countryCode: 'FI', name: 'Finland', languageCode: 'fi', locationCode: 2246 },
  { countryCode: 'PL', name: 'Poland', languageCode: 'pl', locationCode: 2616 },
  { countryCode: 'CZ', name: 'Czechia', languageCode: 'cs', locationCode: 2203 },
  { countryCode: 'NL', name: 'Netherlands', languageCode: 'nl', locationCode: 2528 },
  { countryCode: 'BE', name: 'Belgium', languageCode: 'nl', locationCode: 2056 },
  { countryCode: 'FR', name: 'France', languageCode: 'fr', locationCode: 2250 },
  { countryCode: 'ES', name: 'Spain', languageCode: 'es', locationCode: 2724 },
  { countryCode: 'PT', name: 'Portugal', languageCode: 'pt', locationCode: 2620 },
  { countryCode: 'IT', name: 'Italy', languageCode: 'it', locationCode: 2380 },
]

export const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  de: 'German',
  nb: 'Norwegian',
  sv: 'Swedish',
  da: 'Danish',
  fi: 'Finnish',
  pl: 'Polish',
  cs: 'Czech',
  nl: 'Dutch',
  fr: 'French',
  es: 'Spanish',
  pt: 'Portuguese',
  it: 'Italian',
}

const LOCALE_BY_COUNTRY = new Map(MARKET_LOCALES.map((m) => [m.countryCode, m]))

/** A supported market with the language the questions are asked in; null for a country the rank data has no location for. */
export function findMarketLocale(countryCode?: string | null, languageCode?: string | null): MarketLocale | null {
  const found = LOCALE_BY_COUNTRY.get((countryCode ?? '').trim().toUpperCase())
  if (!found) return null
  const lang = (languageCode ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? ''
  const normalized = lang === 'no' || lang === 'nn' ? 'nb' : lang
  return { ...found, languageCode: normalized && LANGUAGE_NAMES[normalized] ? normalized : found.languageCode }
}

/** DataForSEO names Norwegian `no`; everything else is ISO 639-1 as stored. */
export function dataForSeoLanguage(languageCode: string): string {
  return languageCode === 'nb' ? 'no' : languageCode
}

export function normalizeDomain(value: string): string {
  const trimmed = value.trim().toLowerCase()
  if (!trimmed) return ''
  const withoutProto = trimmed.replace(/^https?:\/\//, '')
  const host = withoutProto.split(/[/?#\s›]/, 1)[0] ?? ''
  return (host.split(':')[0] ?? '').replace(/^www\./, '').replace(/\.$/, '')
}

export function domainMatches(candidate: string, target: string): boolean {
  const c = normalizeDomain(candidate)
  const t = normalizeDomain(target)
  if (!c || !t) return false
  return c === t || c.endsWith(`.${t}`)
}

const TRACKING_PARAM = /^(utm_[a-z0-9_]+|gclid|gbraid|wbraid|fbclid|msclkid|srsltid|mc_cid|mc_eid|_hsenc|_hsmi|igshid|ref|ref_src)$/i

export type CanonicalUrl = { url: string; key: string; domain: string }

export function canonicalUrl(raw: string): CanonicalUrl | null {
  const cleaned = raw.trim().replace(/[.,;:!?)\]*_]+$/, '')
  if (!cleaned) return null
  let parsed: URL
  try {
    parsed = new URL(cleaned)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  parsed.hash = ''
  for (const name of [...parsed.searchParams.keys()]) {
    if (TRACKING_PARAM.test(name)) parsed.searchParams.delete(name)
  }
  const domain = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '')
  if (!domain.includes('.')) return null
  const path = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : ''
  const query = parsed.searchParams.toString()
  return { url: parsed.toString(), key: `${domain}${path}${query ? `?${query}` : ''}`, domain }
}

const URL_IN_TEXT = /https?:\/\/[^\s"'<>)\]]+/gi

export function stripMarkdownImages(markdown: string): string {
  return markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\n{3,}/g, '\n\n')
}

export type CollectedSource = { url: string; domain: string; title: string | null }

/** The engine's own citation list first, then links written into the answer, each page once. */
export function collectSources(engineSources: Array<{ url: string; title?: string | null }> | undefined, text: string): CollectedSource[] {
  const out: CollectedSource[] = []
  const seen = new Set<string>()
  const add = (raw: string, title: string | null) => {
    const c = canonicalUrl(raw)
    if (!c || seen.has(c.key)) return
    seen.add(c.key)
    out.push({ url: c.url, domain: c.domain, title })
  }
  for (const s of engineSources ?? []) add(s.url, s.title ?? null)
  for (const raw of text.match(URL_IN_TEXT) ?? []) add(raw, null)
  return out
}

const GOOGLE_HOST = /^(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/

/**
 * Google sometimes hands results out as `google.com/url?q=<target>` or `google.com/goto?url=<opaque>`.
 * Taken literally every such result belongs to google.com, and the brand's own positions are missed.
 */
export function isGoogleRedirect(url: string): boolean {
  try {
    const u = new URL(url)
    return GOOGLE_HOST.test(u.hostname) && (u.pathname === '/goto' || u.pathname === '/url')
  } catch {
    return false
  }
}

const KNOWN_PLATFORMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^youtube\b/i, 'youtube.com'],
  [/^instagram\b/i, 'instagram.com'],
  [/^facebook\b/i, 'facebook.com'],
  [/^tiktok\b/i, 'tiktok.com'],
  [/^linkedin\b/i, 'linkedin.com'],
  [/^reddit\b/i, 'reddit.com'],
  [/^pinterest\b/i, 'pinterest.com'],
  [/^(?:x|twitter)\b/i, 'x.com'],
  [/^g2\b/i, 'g2.com'],
  [/^capterra\b/i, 'capterra.com'],
]

function hostFromUrl(raw: string): string {
  try {
    return normalizeDomain(new URL(raw).hostname)
  } catch {
    return ''
  }
}

function shownHost(shown: string[], sourceName: string): string {
  for (const value of shown) {
    const v = value.trim()
    if (!v) continue
    let host = ''
    if (/^https?:\/\//i.test(v)) {
      host = hostFromUrl(v.split(/[\s›]/, 1)[0] ?? '')
    } else {
      const token = v.split(/[\s›/]/, 1)[0] ?? ''
      if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(token)) host = normalizeDomain(token)
    }
    if (host && !GOOGLE_HOST.test(host)) return host
  }
  return KNOWN_PLATFORMS.find(([pattern]) => pattern.test(sourceName.trim()))?.[1] ?? ''
}

export type ResolvedSerpTarget = { url: string; domain: string; redirect: boolean }

/** Where a result really points: the plain target of a redirect link, else the host Google displayed. */
export function resolveSerpTarget(link: string, shown: string[], sourceName = ''): ResolvedSerpTarget {
  if (!isGoogleRedirect(link)) {
    return { url: link, domain: hostFromUrl(link) || shownHost(shown, sourceName), redirect: false }
  }
  const u = new URL(link)
  const plain = u.searchParams.get('q') ?? u.searchParams.get('url') ?? ''
  if (/^https?:\/\//i.test(plain)) {
    const plainHost = hostFromUrl(plain)
    if (plainHost && !GOOGLE_HOST.test(plainHost)) return { url: plain, domain: plainHost, redirect: false }
  }
  return { url: link, domain: shownHost(shown, sourceName), redirect: true }
}

export type OrganicResult = { position: number; url: string; domain: string; title: string }

export type AiOverview = { text: string; references: Array<{ url: string; domain: string; title: string | null }> }

export type ParsedSerp = {
  results: OrganicResult[]
  ownRank: number
  ownUrl: string | null
  aiOverview: AiOverview | null
}

const asString = (v: unknown): string => (typeof v === 'string' ? v : '')
const asObjects = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')) : []

/** One `serp/google/organic/live/advanced` result: organic positions (`rank_group`) and the AI Overview with its references. */
export function parseDataForSeoSerp(result: Record<string, unknown> | null, targetDomains: string[]): ParsedSerp {
  const items = asObjects(result?.items)
  const results: OrganicResult[] = items
    .filter((item) => item.type === 'organic')
    .map((row) => {
      const target = resolveSerpTarget(
        asString(row.url),
        [asString(row.breadcrumb), asString(row.displayed_link), asString(row.domain)],
        asString(row.website_name) || asString(row.source),
      )
      return { position: Number(row.rank_group), url: target.url, domain: target.domain, title: asString(row.title).slice(0, 300) }
    })
    .filter((row) => Number.isInteger(row.position) && row.position > 0 && Boolean(row.domain))
    .sort((a, b) => a.position - b.position)

  const own = results.find((r) => targetDomains.some((d) => domainMatches(r.domain, d)))

  const overviewItem = items.find((item) => item.type === 'ai_overview') ?? null
  let aiOverview: AiOverview | null = null
  if (overviewItem) {
    const rawRefs = [...asObjects(overviewItem.references), ...asObjects(overviewItem.items).flatMap((sub) => asObjects(sub.references))]
    const seen = new Set<string>()
    const references: AiOverview['references'] = []
    for (const ref of rawRefs) {
      const resolved = resolveSerpTarget(asString(ref.url), [asString(ref.domain), asString(ref.displayed_link)], asString(ref.source))
      const canon = canonicalUrl(resolved.url)
      const domain = resolved.domain || canon?.domain || ''
      const key = canon?.key ?? `${domain}:${resolved.url}`
      if (!domain || seen.has(key)) continue
      seen.add(key)
      references.push({ url: canon?.url ?? resolved.url, domain, title: asString(ref.title).trim() || asString(ref.source).trim() || null })
    }
    const parts = [
      asString(overviewItem.markdown).trim(),
      asString(overviewItem.text).trim(),
      ...asObjects(overviewItem.items).map((sub) => asString(sub.markdown).trim() || asString(sub.text).trim()),
    ].filter(Boolean)
    const text = [...new Set(parts)].join('\n\n')
    if (text || references.length) aiOverview = { text: text.slice(0, 3_800), references: references.slice(0, 25) }
  }

  return { results, ownRank: own?.position ?? 0, ownUrl: own?.url ?? null, aiOverview }
}

/** Position of the brand among plain web search results (1-based, 0 = not among them). */
export function rankInResults(urls: string[], targetDomains: string[]): { rank: number; url: string | null } {
  const index = urls.findIndex((url) => {
    const target = resolveSerpTarget(url, [])
    return targetDomains.some((own) => domainMatches(target.domain, own))
  })
  return index >= 0 ? { rank: index + 1, url: urls[index] ?? null } : { rank: 0, url: null }
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function containsName(text: string, name: string): boolean {
  const clean = name.trim()
  if (clean.length < 3) return false
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(clean)}(?=[^\\p{L}\\p{N}]|$)`, 'iu').test(text)
}

export function exactSpellingInText(text: string, name: string): string | null {
  const clean = name.trim()
  if (clean.length < 3) return null
  const match = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${escapeRegExp(clean)})(?=[^\\p{L}\\p{N}]|$)`, 'iu').exec(text)
  return match?.[1] ?? null
}

export function competitorKey(name: string): string {
  return name
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\.(com|io|ai|co|de|org|net|app|one|eu|no|pl|uk)$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

export type BrandIdentity = {
  targetDomains: string[]
  brandNames: string[]
  competitors: Array<{ name: string; domain: string | null }>
}

export function parseListItems(raw: string | null | undefined): string[] {
  if (!raw) return []
  return [...new Set(raw.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean))]
}

const looksLikeDomain = (value: string) => value.includes('.') && !value.includes(' ')

export function buildBrandIdentity(input: {
  targetDomain: string
  brandDomain?: string | null
  brandName?: string | null
  brandAliases?: string | null
  competitors?: string | null
}): BrandIdentity {
  const targetDomains = new Set<string>()
  const brandNames = new Set<string>()
  for (const raw of [input.targetDomain, input.brandDomain ?? '']) {
    const d = normalizeDomain(raw)
    if (d.includes('.')) targetDomains.add(d)
  }
  if (input.brandName && input.brandName.trim().length >= 3) brandNames.add(input.brandName.trim())
  for (const alias of parseListItems(input.brandAliases)) {
    if (looksLikeDomain(alias)) {
      const d = normalizeDomain(alias)
      if (d.includes('.')) targetDomains.add(d)
    } else if (alias.length >= 3) {
      brandNames.add(alias)
    }
  }
  const competitors: BrandIdentity['competitors'] = []
  for (const item of parseListItems(input.competitors)) {
    if (looksLikeDomain(item)) {
      const d = normalizeDomain(item)
      if (d.includes('.') && ![...targetDomains].some((own) => domainMatches(d, own))) competitors.push({ name: d, domain: d })
    } else if (item.length >= 2) {
      competitors.push({ name: item, domain: null })
    }
  }
  return { targetDomains: [...targetDomains], brandNames: [...brandNames], competitors }
}

export type ParsedAnswer = {
  brandMentioned: boolean
  aiCited: boolean
  citedUrls: string[]
  competitors: string[]
  answerExcerpt: string
}

/**
 * What one real answer says about the brand. Mentioned: its name or domain is in the text or among the sources.
 * Cited: a source points at one of its domains. Competitors: the configured ones found in text or sources, plus
 * names a model pulled out of the answer that appear in it with that exact spelling.
 */
export function parseEngineAnswer(
  rawText: string,
  engineSources: Array<{ url: string; title?: string | null }> | undefined,
  identity: BrandIdentity,
  extractedRivals: string[] = [],
): ParsedAnswer {
  const text = stripMarkdownImages(rawText).trim()
  const sources = collectSources(engineSources, text)
  const citedDomains = [...new Set(sources.map((s) => s.domain))]
  const lower = text.toLowerCase()

  const aiCited = citedDomains.some((host) => identity.targetDomains.some((own) => domainMatches(host, own)))
  const brandMentioned =
    aiCited || identity.targetDomains.some((own) => lower.includes(own)) || identity.brandNames.some((name) => containsName(text, name))

  const ownKeys = new Set([...identity.targetDomains, ...identity.brandNames].map(competitorKey))
  const found = new Map<string, string>()
  const add = (label: string) => {
    const key = competitorKey(label)
    if (key.length < 2 || ownKeys.has(key) || found.has(key)) return
    found.set(key, label.trim())
  }
  for (const comp of identity.competitors) {
    const domainHit = comp.domain !== null && (citedDomains.some((h) => domainMatches(h, comp.domain ?? '')) || lower.includes(comp.domain))
    if (domainHit || containsName(text, comp.name)) add(comp.name)
  }
  for (const candidate of extractedRivals) {
    const spelling = exactSpellingInText(text, candidate)
    if (spelling) add(spelling)
  }

  return {
    brandMentioned,
    aiCited,
    citedUrls: sources.map((s) => s.url).slice(0, 30),
    competitors: [...found.values()].slice(0, 12),
    answerExcerpt: text.slice(0, 3_800),
  }
}

export const SERP_PAGE_USD = 0.002
export const LLM_SCRAPER_TASK_USD = 0.0012
export const DEFAULT_MONTHLY_BUDGET_USD = 20

export function estimateSerpUsd(depth: number): number {
  return round4(Math.ceil(Math.max(10, depth) / 10) * SERP_PAGE_USD + SERP_PAGE_USD)
}

export function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000
}

export function billingMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7)
}

export type BudgetState = { allowed: boolean; spentUsd: number; remainingUsd: number; month: string }

/** Whether a paid call of `estimateUsd` still fits this month's cap; spend of an earlier month counts as zero. */
export function checkBudget(input: { monthlyBudgetUsd: number; spentUsd: number; spentMonth: string | null | undefined; estimateUsd: number; now?: Date }): BudgetState {
  const month = billingMonth(input.now)
  const spentUsd = input.spentMonth === month ? Math.max(0, input.spentUsd) : 0
  const cap = Math.max(0, input.monthlyBudgetUsd)
  return {
    allowed: cap > 0 && spentUsd + input.estimateUsd <= cap + 1e-9,
    spentUsd,
    remainingUsd: Math.max(0, round4(cap - spentUsd)),
    month,
  }
}

export type CompetitorShare = { name: string; count: number; sharePct: number }

export type ShareOfVoice = {
  answers: number
  mentions: number
  citations: number
  mentionRatePct: number
  citationRatePct: number
  shareOfVoicePct: number
  competitors: CompetitorShare[]
}

/** Share of voice: the brand's mentions among all brand and competitor mentions, each counted once per answer. */
export function computeShareOfVoice(answers: Array<{ brandMentioned: boolean; aiCited: boolean; competitors: string[] }>): ShareOfVoice {
  let mentions = 0
  let citations = 0
  let competitorMentions = 0
  const counts = new Map<string, { name: string; count: number }>()
  for (const a of answers) {
    if (a.brandMentioned) mentions += 1
    if (a.aiCited) citations += 1
    const seen = new Set<string>()
    for (const raw of a.competitors) {
      const key = competitorKey(raw)
      if (!key || seen.has(key)) continue
      seen.add(key)
      competitorMentions += 1
      const prev = counts.get(key)
      counts.set(key, { name: prev?.name ?? raw.trim(), count: (prev?.count ?? 0) + 1 })
    }
  }
  const total = mentions + competitorMentions
  const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0)
  return {
    answers: answers.length,
    mentions,
    citations,
    mentionRatePct: pct(mentions, answers.length),
    citationRatePct: pct(citations, answers.length),
    shareOfVoicePct: pct(mentions, total),
    competitors: [...counts.values()]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 8)
      .map((c) => ({ name: c.name, count: c.count, sharePct: pct(c.count, total) })),
  }
}

/** Monday of the ISO week of a date, as YYYY-MM-DD (UTC). */
export function weekStart(iso: string): string {
  const d = new Date(iso)
  const day = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - day)
  return d.toISOString().slice(0, 10)
}

export type Mover = { query: string; from: number; to: number }

/** Two consecutive positions of one keyword: 0 means not found in the checked depth. */
export function positionChange(previous: number, latest: number): number | null {
  if (previous <= 0 && latest <= 0) return null
  if (previous <= 0) return 101 - latest
  if (latest <= 0) return -(101 - previous)
  return previous - latest
}

export function buildWeeklySummary(input: {
  brandName: string
  questions: number
  markets: string[]
  engines: string[]
  rankSource: string
  sov: ShareOfVoice
  top3: number
  top10: number
  top20: number
  ranked: number
  gained: Mover[]
  lost: Mover[]
  gaps: string[]
  budgetReached: boolean
  failedAnswers: number
}): string {
  const lines: string[] = []
  const where = input.markets.length ? ` in ${input.markets.join(', ')}` : ''
  lines.push(`${input.questions} ${input.questions === 1 ? 'question' : 'questions'}${where} checked for ${input.brandName}.`)
  if (input.sov.answers > 0) {
    lines.push(
      `AI answers (${input.engines.join(', ') || 'none'}): ${input.brandName} came up in ${input.sov.mentions} of ${input.sov.answers} answers (${input.sov.mentionRatePct}%) and was linked as a source in ${input.sov.citations} (${input.sov.citationRatePct}%). Share of voice against the competitors named: ${input.sov.shareOfVoicePct}%.`,
    )
    const rivals = input.sov.competitors.slice(0, 3)
    if (rivals.length) lines.push(`Named most often instead: ${rivals.map((c) => `${c.name} (${c.count}×)`).join(', ')}.`)
  } else {
    lines.push('No AI answers came back this week.')
  }
  if (input.ranked > 0) {
    lines.push(`Search positions (${input.rankSource}): ${input.top3} in the top 3, ${input.top10} in the top 10, ${input.top20} in the top 20 of ${input.ranked} keywords.`)
  }
  const up = input.gained[0]
  if (up) lines.push(`Biggest gain: "${up.query}" ${up.from > 0 ? `from #${up.from}` : 'from not found'} to #${up.to}.`)
  const down = input.lost[0]
  if (down) lines.push(`Biggest drop: "${down.query}" from #${down.from} to ${down.to > 0 ? `#${down.to}` : 'not found'}.`)
  const gap = input.gaps[0]
  if (gap) lines.push(`Next step: answer "${gap}" on a public page; competitors appear there and ${input.brandName} does not.`)
  if (input.failedAnswers > 0) lines.push(`${input.failedAnswers} AI ${input.failedAnswers === 1 ? 'answer' : 'answers'} did not arrive and are left out.`)
  if (input.budgetReached) lines.push('The monthly limit for paid search data was reached; the rest used the built-in web search.')
  return lines.join('\n')
}
