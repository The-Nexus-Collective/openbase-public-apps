import { f } from '@openbase/app-sdk'
import { defineAction, defineTrigger, OpenBaseError, widget } from '@openbase/app-sdk/server'
import app, { ANSWER_ENGINE_MODEL, EXTRACT_MODEL } from '../openbase.app'
import {
  AI_ENGINES,
  APP_ENGINES,
  billingMonth,
  buildBrandIdentity,
  buildWeeklySummary,
  checkBudget,
  computeShareOfVoice,
  dataForSeoLanguage,
  DEFAULT_MONTHLY_BUDGET_USD,
  ENGINE_LABELS,
  ENGINE_ROUTES,
  estimateSerpUsd,
  findMarketLocale,
  LANGUAGE_NAMES,
  LLM_SCRAPER_TASK_USD,
  MARKET_LOCALES,
  normalizeDomain,
  parseEngineAnswer,
  parseListItems,
  positionChange,
  RANK_PROVIDER_LABELS,
  rankInResults,
  round4,
  weekStart,
  type AiEngine,
  type AiOverview,
  type AppEngine,
  type BrandIdentity,
  type CitationSource,
  type MarketLocale,
  type Mover,
  type RankProvider,
} from '../shared/visibility'
import {
  DATAFORSEO_ORIGIN,
  DATAFORSEO_PURPOSE,
  DataForSeoError,
  fetchScraperAnswer,
  fetchSerp,
  postScraperTasks,
  readyScraperTasks,
  type DataForSeoCredentials,
} from './dataforseo'
import { listContract, requireAdminOnly, requireEditorOrAdmin, safeJsonParse, type Ctx } from './util'

const BATCH_SIZE = 3
const BATCH_DELAY_MS = 20_000
const RATE_LIMIT_BACKOFF_MS = 60_000
const COLLECT_DELAY_MS = 120_000
const COLLECT_FETCH = 12
const MAX_COLLECT_ATTEMPTS = 25
const MAX_RUN_PROMPTS = 200
const STALE_RUNNING_MS = 30 * 60_000
const STALE_COLLECTING_MS = (MAX_COLLECT_ATTEMPTS + 5) * COLLECT_DELAY_MS
const DEFAULT_DEPTH = 20
const DAY_MS = 86_400_000

const SOURCES_INSTRUCTION =
  'Answer the question the way you normally would for someone researching it. End with a line "Sources:" followed by the full address of every web page you used, one per line.'

type Settings = NonNullable<Awaited<ReturnType<typeof loadSettings>>>
type Prompt = NonNullable<Awaited<ReturnType<typeof getPrompt>>>
type RunRecord = NonNullable<Awaited<ReturnType<typeof getRun>>>
type PaidAccess = { creds: DataForSeoCredentials; settings: Settings }

const getPrompt = (ctx: Ctx, id: string) => ctx.db.collection('visibilityPrompts').get(id)
const getRun = (ctx: Ctx, id: string) => ctx.db.collection('visibilityRuns').get(id)

async function loadSettings(ctx: Ctx) {
  const [row] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
  return row ?? null
}

async function originStatus(ctx: Ctx): Promise<'approved' | 'pending' | 'rejected' | 'not_requested'> {
  const origins = await ctx.http.origins.list().catch(() => [])
  return origins.find((o) => o.origin === DATAFORSEO_ORIGIN)?.status ?? 'not_requested'
}

/** DataForSEO is used only when chosen, the account is saved and an admin approved the origin. Runs as the app or an admin. */
async function paidAccess(ctx: Ctx, settings: Settings | null): Promise<PaidAccess | null> {
  if (!settings || settings.rankProvider !== 'dataforseo' || !settings.hasSearchAccount) return null
  if ((await originStatus(ctx)) !== 'approved') return null
  const [row] = await ctx.db.collection('searchAccounts').list({ where: { scope: 'workspace' }, limit: 1 }).catch(() => [])
  if (!row?.login || !row.password) return null
  return { creds: { login: row.login, password: row.password }, settings }
}

/** This month's DataForSEO spend, booked on the settings record as calls are made. */
class Spend {
  private spentUsd: number
  private readonly month: string
  reached = false

  constructor(
    private readonly ctx: Ctx,
    private readonly settings: Settings,
  ) {
    this.month = billingMonth()
    this.spentUsd = settings.spentMonth === this.month ? (settings.spentUsd ?? 0) : 0
  }

  async allows(estimateUsd: number): Promise<boolean> {
    const budget = checkBudget({ monthlyBudgetUsd: this.settings.monthlyBudgetUsd ?? DEFAULT_MONTHLY_BUDGET_USD, spentUsd: this.spentUsd, spentMonth: this.month, estimateUsd })
    if (!budget.allowed) await this.markReached()
    return budget.allowed
  }

  async book(costUsd: number): Promise<void> {
    this.spentUsd = round4(this.spentUsd + Math.max(0, costUsd))
    await this.ctx.db.collection('integrations').update(this.settings.id, { spentUsd: this.spentUsd, spentMonth: this.month })
  }

  async markReached(): Promise<void> {
    if (this.reached) return
    this.reached = true
    await this.ctx.db.collection('integrations').update(this.settings.id, { budgetReachedAt: new Date().toISOString() })
  }
}

function identityOf(prompt: Prompt, settings: Settings | null): BrandIdentity {
  return buildBrandIdentity({
    targetDomain: prompt.targetDomain,
    brandDomain: settings?.brandDomain,
    brandName: settings?.brandName,
    brandAliases: settings?.brandAliases,
    competitors: settings?.competitors,
  })
}

function localeOf(prompt: Prompt): MarketLocale | null {
  return findMarketLocale(prompt.countryCode, prompt.languageCode)
}

async function extractRivals(ctx: Ctx, question: string, answer: string, identity: BrandIdentity): Promise<string[]> {
  if (answer.trim().length < 40) return []
  try {
    const res = await ctx.ai.text({
      model: EXTRACT_MODEL,
      system:
        'List the competing products or vendors that the answer below recommends or compares for the buyer question. Copy each name exactly as the answer spells it. Leave out our brand, generic categories, cloud or infrastructure providers, standards and laws.',
      prompt: JSON.stringify({ buyerQuestion: question, ourBrand: identity.brandNames[0] ?? identity.targetDomains[0] ?? '', answer: answer.slice(0, 3_000) }),
      output: { schema: { type: 'object', properties: { competitors: { type: 'array', items: { type: 'string' } } }, required: ['competitors'], additionalProperties: false } },
      temperature: 0,
      maxTokens: 300,
    })
    const parsed = res.json as { competitors?: unknown } | null
    return Array.isArray(parsed?.competitors) ? parsed.competitors.filter((c): c is string => typeof c === 'string').slice(0, 15) : []
  } catch {
    return []
  }
}

async function recordAnswer(
  ctx: Ctx,
  input: {
    prompt: Prompt
    engine: AiEngine
    run: string
    locale: MarketLocale | null
    identity: BrandIdentity
    text: string
    sources?: Array<{ url: string; title?: string | null }>
    citationSource: CitationSource
  },
): Promise<void> {
  const rivals = await extractRivals(ctx, input.prompt.query, input.text, input.identity)
  const parsed = parseEngineAnswer(input.text, input.sources, input.identity, rivals)
  await ctx.db.collection('citationLogs').insert({
    prompt: input.prompt.id,
    engine: input.engine,
    brandMentioned: parsed.brandMentioned,
    aiCited: parsed.aiCited,
    competitorsCited: parsed.competitors.join(', ').slice(0, 500) || null,
    citedUrls: parsed.citedUrls.join('\n').slice(0, 4_000) || null,
    citationSource: input.citationSource,
    answerExcerpt: parsed.answerExcerpt || null,
    run: input.run,
    countryCode: input.locale?.countryCode ?? null,
    languageCode: input.locale?.languageCode ?? null,
    checkedAt: new Date().toISOString(),
  })
}

async function recordMissingAnswer(ctx: Ctx, prompt: Prompt, engine: AiEngine, run: string, note: string): Promise<void> {
  const locale = localeOf(prompt)
  await ctx.db.collection('citationLogs').insert({
    prompt: prompt.id,
    engine,
    aiCited: false,
    run,
    countryCode: locale?.countryCode ?? null,
    languageCode: locale?.languageCode ?? null,
    errorNote: note.slice(0, 500),
    checkedAt: new Date().toISOString(),
  })
}

/** The prompt's summary fields follow the newest real answer of each engine. */
async function refreshLatestAnswers(ctx: Ctx, promptId: string): Promise<void> {
  const logs = await ctx.db.collection('citationLogs').list({ where: { prompt: promptId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 40 })
  const latest = new Map<AiEngine, (typeof logs)[number]>()
  for (const log of logs) {
    if (!log.engine || log.errorNote || latest.has(log.engine)) continue
    latest.set(log.engine, log)
  }
  const answers = [...latest.values()]
  await ctx.db.collection('visibilityPrompts').update(promptId, {
    latestAiMentioned: answers.some((a) => a.brandMentioned),
    latestAiCited: answers.some((a) => a.aiCited),
    latestAiEngines: [...latest.keys()].map((e) => ENGINE_LABELS[e]).join(', ').slice(0, 200) || null,
    latestCompetitors: [...new Set(answers.flatMap((a) => parseListItems(a.competitorsCited)))].join(', ').slice(0, 500) || null,
  })
}

async function askAnswerEngine(ctx: Ctx, prompt: Prompt, run: string, identity: BrandIdentity): Promise<void> {
  let text: string
  try {
    const res = await ctx.ai.text({ model: ANSWER_ENGINE_MODEL, system: SOURCES_INSTRUCTION, messages: [{ role: 'user', content: prompt.query }], maxTokens: 1_500 })
    text = res.text.trim()
  } catch (err) {
    await recordMissingAnswer(ctx, prompt, 'perplexity_sonar', run, err instanceof Error ? `Perplexity did not answer: ${err.message}` : 'Perplexity did not answer')
    return
  }
  if (!text) {
    await recordMissingAnswer(ctx, prompt, 'perplexity_sonar', run, 'Perplexity gave an empty answer')
    return
  }
  await recordAnswer(ctx, { prompt, engine: 'perplexity_sonar', run, locale: localeOf(prompt), identity, text, citationSource: 'answer_text' })
}

type RankOutcome = { aiOverview: AiOverview | null; rateLimited: boolean }

async function checkRank(ctx: Ctx, prompt: Prompt, run: string, identity: BrandIdentity, paid: PaidAccess | null, spend: Spend | null): Promise<RankOutcome> {
  const locale = localeOf(prompt)
  const checkedAt = new Date().toISOString()
  const depth = paid?.settings.rankDepth ?? DEFAULT_DEPTH
  let note: string | null = null
  let rateLimited = false

  if (paid && spend && !locale) note = 'This market has no Google location for DataForSEO; the built-in web search was used.'
  if (paid && spend && locale) {
    const estimate = estimateSerpUsd(depth)
    if (spend.reached || !(await spend.allows(estimate))) {
      note = 'Monthly DataForSEO limit reached; the built-in web search was used.'
    } else {
      try {
        const { serp, costUsd } = await fetchSerp(ctx.http, paid.creds, {
          keyword: prompt.query,
          locationCode: locale.locationCode,
          languageCode: dataForSeoLanguage(locale.languageCode),
          depth,
          targetDomains: identity.targetDomains,
        })
        await spend.book(costUsd ?? estimate)
        await ctx.db.collection('rankChecks').insert({
          prompt: prompt.id,
          provider: 'dataforseo',
          position: serp.ownRank,
          depth,
          rankingUrl: serp.ownUrl?.slice(0, 500) ?? null,
          topDomains: [...new Set(serp.results.map((r) => r.domain))].slice(0, 5).join(', ') || null,
          run,
          countryCode: locale.countryCode,
          languageCode: locale.languageCode,
          checkedAt,
        })
        await ctx.db.collection('visibilityPrompts').update(prompt.id, {
          latestOrganicRank: serp.ownRank,
          latestRankProvider: 'dataforseo',
          latestRankingUrl: serp.ownUrl?.slice(0, 500) ?? null,
          lastCheckedAt: checkedAt,
        })
        return { aiOverview: serp.aiOverview, rateLimited: false }
      } catch (err) {
        if (err instanceof DataForSeoError && err.kind === 'budget') await spend.markReached()
        rateLimited = err instanceof DataForSeoError && err.kind === 'rate_limited'
        note = `DataForSEO did not answer (${err instanceof Error ? err.message : 'error'}); the built-in web search was used.`
      }
    }
  }

  try {
    const { results } = await ctx.web.search({ query: prompt.query, limit: 20 })
    const found = rankInResults(results.map((r) => r.url), identity.targetDomains)
    await ctx.db.collection('rankChecks').insert({
      prompt: prompt.id,
      provider: 'web_search',
      position: found.rank,
      depth: Math.max(1, results.length),
      rankingUrl: found.url?.slice(0, 500) ?? null,
      topDomains: [...new Set(results.map((r) => normalizeDomain(r.url)))].slice(0, 5).join(', ') || null,
      run,
      countryCode: locale?.countryCode ?? null,
      languageCode: locale?.languageCode ?? null,
      note: note?.slice(0, 500) ?? null,
      checkedAt,
    })
    await ctx.db.collection('visibilityPrompts').update(prompt.id, {
      latestOrganicRank: found.rank,
      latestRankProvider: 'web_search',
      latestRankingUrl: found.url?.slice(0, 500) ?? null,
      lastCheckedAt: checkedAt,
    })
  } catch {
    await ctx.db.collection('visibilityPrompts').update(prompt.id, { lastCheckedAt: checkedAt })
  }
  return { aiOverview: null, rateLimited }
}

async function queueAppAnswers(ctx: Ctx, prompts: Prompt[], run: string, paid: PaidAccess, spend: Spend): Promise<void> {
  const askable = prompts.map((p) => ({ prompt: p, locale: localeOf(p) })).filter((x): x is { prompt: Prompt; locale: MarketLocale } => x.locale !== null)
  for (const engine of APP_ENGINES) {
    if (askable.length === 0 || spend.reached) return
    const estimate = askable.length * LLM_SCRAPER_TASK_USD
    if (!(await spend.allows(estimate))) return
    let result: Awaited<ReturnType<typeof postScraperTasks>>
    try {
      result = await postScraperTasks(
        ctx.http,
        paid.creds,
        engine,
        askable.map(({ prompt, locale }) => ({ tag: prompt.id, keyword: prompt.query, locationCode: locale.locationCode, languageCode: dataForSeoLanguage(locale.languageCode) })),
      )
    } catch (err) {
      if (err instanceof DataForSeoError && err.kind === 'budget') await spend.markReached()
      for (const { prompt } of askable) await recordMissingAnswer(ctx, prompt, engine, run, `${ENGINE_LABELS[engine]} could not be asked: ${err instanceof Error ? err.message : 'error'}`)
      continue
    }
    await spend.book(result.costUsd ?? estimate)
    for (const [index, posted] of result.posted.entries()) {
      const item = askable[index]
      if (!item) continue
      if ('taskId' in posted) {
        await ctx.db.collection('answerTasks').insert({
          run,
          prompt: item.prompt.id,
          engine,
          taskId: posted.taskId,
          state: 'waiting',
          countryCode: item.locale.countryCode,
          languageCode: item.locale.languageCode,
        })
      } else {
        await recordMissingAnswer(ctx, item.prompt, engine, run, posted.error)
      }
    }
  }
}

async function checkPrompt(ctx: Ctx, prompt: Prompt, run: string, settings: Settings | null, paid: PaidAccess | null, spend: Spend | null): Promise<RankOutcome> {
  const identity = identityOf(prompt, settings)
  const rank = await checkRank(ctx, prompt, run, identity, paid, spend)
  if (rank.aiOverview) {
    await recordAnswer(ctx, {
      prompt,
      engine: 'google_ai_overview',
      run,
      locale: localeOf(prompt),
      identity,
      text: rank.aiOverview.text,
      sources: rank.aiOverview.references,
      citationSource: 'engine',
    })
  }
  await askAnswerEngine(ctx, prompt, run, identity)
  await refreshLatestAnswers(ctx, prompt.id)
  return rank
}

async function failStaleRuns(ctx: Ctx): Promise<boolean> {
  const open = await ctx.db.collection('visibilityRuns').list({ where: { status: { in: ['running', 'collecting'] } }, limit: 10 })
  let blocking = false
  for (const run of open) {
    const age = Date.now() - new Date(run.updatedAt).getTime()
    if (age > (run.status === 'running' ? STALE_RUNNING_MS : STALE_COLLECTING_MS)) {
      await ctx.db.collection('visibilityRuns').update(run.id, { summary: 'Stopped: the check stalled and did not finish.' })
      await ctx.db.collection('visibilityRuns').transition(run.id, 'stopRun')
    } else {
      blocking = true
    }
  }
  return blocking
}

async function startRun(ctx: Ctx, kind: 'manual' | 'weekly', promptIds: string[]) {
  const run = await ctx.db.collection('visibilityRuns').insert({
    kind,
    promptIds: JSON.stringify(promptIds),
    totalPrompts: promptIds.length,
    processedPrompts: 0,
    collectAttempts: 0,
    budgetReached: false,
    status: 'running',
  })
  await ctx.timers.set({ trigger: 'runVisibilityBatch', key: `batch:${run.id}:0`, at: new Date().toISOString(), data: { run: run.id, offset: 0 } })
  return run
}

async function summaryFor(ctx: Ctx): Promise<{ text: string; budgetReached: boolean }> {
  const settings = await loadSettings(ctx)
  const since = new Date(Date.now() - 7 * DAY_MS).toISOString()
  const [prompts, logs, ranks] = await Promise.all([
    ctx.db.collection('visibilityPrompts').list({ where: { status: 'active' }, limit: MAX_RUN_PROMPTS }),
    ctx.db.collection('citationLogs').list({ where: { checkedAt: { gte: since } }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 500 }),
    ctx.db.collection('rankChecks').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 500 }),
  ])
  const answered = logs.filter((l) => l.engine && !l.errorNote)
  const sov = computeShareOfVoice(answered.map((l) => ({ brandMentioned: Boolean(l.brandMentioned), aiCited: l.aiCited, competitors: parseListItems(l.competitorsCited) })))
  const engines = [...new Set(answered.map((l) => (l.engine ? ENGINE_LABELS[l.engine] : '')).filter(Boolean))]

  const byPrompt = new Map<string, typeof ranks>()
  for (const r of ranks) byPrompt.set(r.prompt, [...(byPrompt.get(r.prompt) ?? []), r])
  let top3 = 0
  let top10 = 0
  let top20 = 0
  let ranked = 0
  const gained: Mover[] = []
  const lost: Mover[] = []
  const providers = new Set<RankProvider>()
  for (const p of prompts) {
    const [latest, previous] = byPrompt.get(p.id) ?? []
    if (!latest) continue
    ranked += 1
    providers.add(latest.provider)
    if (latest.position > 0 && latest.position <= 3) top3 += 1
    if (latest.position > 0 && latest.position <= 10) top10 += 1
    if (latest.position > 0 && latest.position <= 20) top20 += 1
    const change = previous ? positionChange(previous.position, latest.position) : null
    if (change && change > 0) gained.push({ query: p.query, from: previous?.position ?? 0, to: latest.position })
    if (change && change < 0) lost.push({ query: p.query, from: previous?.position ?? 0, to: latest.position })
  }
  gained.sort((a, b) => (positionChange(b.from, b.to) ?? 0) - (positionChange(a.from, a.to) ?? 0))
  lost.sort((a, b) => (positionChange(a.from, a.to) ?? 0) - (positionChange(b.from, b.to) ?? 0))

  const gaps = prompts.filter((p) => !p.latestAiMentioned && Boolean(p.latestCompetitors)).map((p) => p.query)
  const budgetReached = Boolean(settings?.budgetReachedAt && settings.budgetReachedAt >= since)
  const text = buildWeeklySummary({
    brandName: settings?.brandName || settings?.brandDomain || prompts[0]?.targetDomain || 'your brand',
    questions: prompts.length,
    markets: [...new Set(prompts.map((p) => p.marketName || p.countryCode || '').filter(Boolean))],
    engines,
    rankSource: [...providers].map((p) => RANK_PROVIDER_LABELS[p]).join(' and ') || 'none',
    sov,
    top3,
    top10,
    top20,
    ranked,
    gained,
    lost,
    gaps,
    budgetReached,
    failedAnswers: logs.filter((l) => l.engine && l.errorNote).length,
  })
  return { text, budgetReached }
}

async function writeSummary(ctx: Ctx): Promise<string> {
  const { text } = await summaryFor(ctx)
  const settings = await loadSettings(ctx)
  if (settings) await ctx.db.collection('integrations').update(settings.id, { weeklySummary: text, weeklySummaryAt: new Date().toISOString() })
  return text
}

async function finishRun(ctx: Ctx, run: RunRecord): Promise<void> {
  const summary = await writeSummary(ctx)
  await ctx.db.collection('visibilityRuns').update(run.id, { summary, completedAt: new Date().toISOString() })
  await ctx.db.collection('visibilityRuns').transition(run.id, 'completeRun')
}

export const runVisibilityBatch = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Checks the next few questions of a run: search position, AI Overview and Perplexity now; ChatGPT and Gemini are queued.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { run?: string; offset?: number }
    if (!data.run) return
    const run = await getRun(ctx, data.run)
    if (!run || run.status !== 'running') return

    const ids = safeJsonParse<string[]>(run.promptIds, [])
    const offset = Math.max(0, Number(data.offset ?? 0))
    const slice = ids.slice(offset, offset + BATCH_SIZE)
    const settings = await loadSettings(ctx)
    const paid = await paidAccess(ctx, settings)
    const spend = paid ? new Spend(ctx, paid.settings) : null
    let rateLimited = false
    const checked: Prompt[] = []

    for (const id of slice) {
      const prompt = await getPrompt(ctx, id)
      if (!prompt || prompt.status !== 'active') continue
      try {
        const outcome = await checkPrompt(ctx, prompt, run.id, settings, paid, spend)
        rateLimited ||= outcome.rateLimited
        checked.push(prompt)
      } catch {
        await ctx.db.collection('visibilityPrompts').update(prompt.id, { lastCheckedAt: new Date().toISOString() }).catch(() => undefined)
      }
    }
    if (paid && spend && settings?.askApps && checked.length > 0) await queueAppAnswers(ctx, checked, run.id, paid, spend)

    const next = offset + slice.length
    await ctx.db.collection('visibilityRuns').update(run.id, { processedPrompts: Math.min(ids.length, next), budgetReached: Boolean(run.budgetReached) || Boolean(spend?.reached) })
    if (next < ids.length) {
      const delay = rateLimited ? RATE_LIMIT_BACKOFF_MS : BATCH_DELAY_MS
      await ctx.timers.set({ trigger: 'runVisibilityBatch', key: `batch:${run.id}:${next}`, at: new Date(Date.now() + delay).toISOString(), data: { run: run.id, offset: next } })
      return
    }
    const waiting = await ctx.db.collection('answerTasks').count({ run: run.id, state: 'waiting' })
    if (waiting > 0) {
      await ctx.db.collection('visibilityRuns').transition(run.id, 'collectRun')
      await ctx.timers.set({ trigger: 'collectAppAnswers', key: `collect:${run.id}:1`, at: new Date(Date.now() + COLLECT_DELAY_MS).toISOString(), data: { run: run.id, attempt: 1 } })
      return
    }
    await finishRun(ctx, run)
  },
)

export const collectAppAnswers = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Collects the ChatGPT and Gemini answers DataForSEO has finished, a few at a time.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { run?: string; attempt?: number }
    if (!data.run) return
    const run = await getRun(ctx, data.run)
    if (!run || run.status !== 'collecting') return

    const attempt = Math.max(1, Number(data.attempt ?? 1))
    const last = attempt >= MAX_COLLECT_ATTEMPTS
    const settings = await loadSettings(ctx)
    const account = await ctx.db.collection('searchAccounts').list({ where: { scope: 'workspace' }, limit: 1 })
    const creds = account[0] ? { login: account[0].login, password: account[0].password } : null
    const waiting = await ctx.db.collection('answerTasks').list({ where: { run: run.id, state: 'waiting' }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 500 })

    const ready = new Map<AppEngine, Set<string>>()
    if (creds) {
      for (const engine of APP_ENGINES) {
        if (!waiting.some((t) => t.engine === engine)) continue
        ready.set(engine, await readyScraperTasks(ctx.http, creds, engine).catch(() => new Set<string>()))
      }
    }

    let fetched = 0
    for (const task of waiting) {
      const prompt = await getPrompt(ctx, task.prompt)
      if (!prompt) {
        await ctx.db.collection('answerTasks').update(task.id, { state: 'failed' })
        continue
      }
      const isReady = ready.get(task.engine)?.has(task.taskId) ?? false
      if (!creds || fetched >= COLLECT_FETCH || (!isReady && !last)) {
        if (last || !creds) {
          await ctx.db.collection('answerTasks').update(task.id, { state: 'failed' })
          await recordMissingAnswer(ctx, prompt, task.engine, run.id, creds ? `${ENGINE_LABELS[task.engine]} did not answer in time.` : 'The DataForSEO account was removed before the answer arrived.')
        }
        continue
      }
      fetched += 1
      const answer = await fetchScraperAnswer(ctx.http, creds, task.engine, task.taskId).catch((err: unknown) => ({ status: 'error' as const, message: err instanceof Error ? err.message : 'DataForSEO did not answer' }))
      if (answer.status === 'pending' && !last) continue
      if (answer.status === 'done') {
        await recordAnswer(ctx, {
          prompt,
          engine: task.engine,
          run: run.id,
          locale: findMarketLocale(task.countryCode, task.languageCode),
          identity: identityOf(prompt, settings),
          text: answer.markdown,
          sources: answer.sources,
          citationSource: 'engine',
        })
        await ctx.db.collection('answerTasks').update(task.id, { state: 'done' })
        await refreshLatestAnswers(ctx, prompt.id)
      } else {
        await ctx.db.collection('answerTasks').update(task.id, { state: 'failed' })
        await recordMissingAnswer(ctx, prompt, task.engine, run.id, answer.status === 'error' ? answer.message : `${ENGINE_LABELS[task.engine]} did not answer in time.`)
      }
    }

    await ctx.db.collection('visibilityRuns').update(run.id, { collectAttempts: attempt })
    const left = await ctx.db.collection('answerTasks').count({ run: run.id, state: 'waiting' })
    if (left > 0 && !last) {
      await ctx.timers.set({ trigger: 'collectAppAnswers', key: `collect:${run.id}:${attempt + 1}`, at: new Date(Date.now() + COLLECT_DELAY_MS).toISOString(), data: { run: run.id, attempt: attempt + 1 } })
      return
    }
    await finishRun(ctx, run)
  },
)

export const scheduledVisibilitySweep = defineTrigger(
  app,
  { on: { schedule: 'weekly', weekday: 1, at: '06:00' }, as: 'app', description: 'Checks every active question and keyword once a week and writes the weekly summary.' },
  async (_event, ctx) => {
    if (await failStaleRuns(ctx)) return
    const active = await ctx.db.collection('visibilityPrompts').list({ where: { status: 'active' }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: MAX_RUN_PROMPTS })
    if (active.length > 0) await startRun(ctx, 'weekly', active.map((p) => p.id))
  },
)

async function marketOptions(ctx: Ctx) {
  const markets = await listContract(ctx.formats, 'market@1')
  const fromPlaybooks = markets
    .filter((m) => typeof m.ref === 'string')
    .map((m) => {
      const locale = findMarketLocale(typeof m.code === 'string' ? m.code : null, typeof m.language === 'string' ? m.language : null)
      return {
        value: `market:${String(m.ref)}`,
        label: String(m.name ?? m.code ?? 'Market'),
        countryCode: locale?.countryCode ?? null,
        languageCode: locale?.languageCode ?? null,
        supported: locale !== null,
      }
    })
  const countries = MARKET_LOCALES.map((m) => ({
    value: `country:${m.countryCode}`,
    label: `${m.name} (${LANGUAGE_NAMES[m.languageCode] ?? m.languageCode})`,
    countryCode: m.countryCode,
    languageCode: m.languageCode,
    supported: true,
  }))
  return [...fromPlaybooks, ...countries]
}

export const configureRankings = defineAction(
  app,
  {
    effect: 'write',
    description: 'Sets the brand that AI answers and search results are checked for: website domain, name, other names, competitors; optionally lets AI crawlers read the domain and names the apps allowed to publish answer pages (admin only).',
    input: {
      brandDomain: f.string({ required: true, maxLength: 253, label: 'Your website domain' }),
      brandName: f.string({ maxLength: 160, label: 'Brand or product name' }),
      brandAliases: f.string({ maxLength: 500, label: 'Other names or domains, comma separated' }),
      competitors: f.text({ maxLength: 2_000, label: 'Competitors to watch, names or domains, comma separated' }),
      allowAiCrawlersOnDomain: f.boolean({ label: 'Let AI crawlers (GPTBot, ClaudeBot, PerplexityBot) read this domain' }),
      allowedCallerAppIds: f.apps({ label: 'Apps allowed to draft and publish answer pages' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)
    const domain = normalizeDomain(input.brandDomain)
    if (!domain.includes('.')) throw new OpenBaseError(400, 'invalid_domain', 'Enter a website domain such as example.com.')
    if (input.allowAiCrawlersOnDomain) {
      const existingDomains = await ctx.hosting.domains.list()
      if (!existingDomains.some((d) => d.domain === domain)) await ctx.hosting.domains.add(domain)
      await ctx.hosting.domains.configure({ domain, aiCrawlers: 'allow' })
    }
    const existing = await loadSettings(ctx)
    const keep = (next: string | null | undefined, prev: string | null | undefined) => (next !== undefined && next !== null ? next.trim() || null : prev ?? null)
    const patch = {
      brandDomain: domain,
      brandName: keep(input.brandName, existing?.brandName),
      brandAliases: keep(input.brandAliases, existing?.brandAliases),
      competitors: keep(input.competitors, existing?.competitors),
      callers: input.allowedCallerAppIds ?? existing?.callers ?? [],
    }
    if (existing) await ctx.db.collection('integrations').update(existing.id, patch)
    else await ctx.db.collection('integrations').insert({ scope: 'workspace', rankProvider: 'web_search', rankDepth: DEFAULT_DEPTH, askApps: true, monthlyBudgetUsd: DEFAULT_MONTHLY_BUDGET_USD, ...patch })
    return { configured: true, brandDomain: domain, brandName: patch.brandName }
  },
)

export const configureSearchData = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Chooses where search positions come from: Google via a DataForSEO account (top 20 to 100, AI Overviews, ChatGPT and Gemini app answers, with a monthly spending limit) or the built-in web search. Saves the account and asks an admin to approve api.dataforseo.com (admin only).',
    input: {
      rankProvider: f.enum(['dataforseo', 'web_search'], { required: true, label: 'Source of search positions' }),
      login: f.string({ maxLength: 200, label: 'DataForSEO API login' }),
      password: f.string({ maxLength: 400, label: 'DataForSEO API password' }),
      rankDepth: f.number({ min: 20, max: 100, integer: true, label: 'Search positions checked' }),
      monthlyBudgetUsd: f.number({ min: 0, max: 10_000, label: 'Monthly limit for DataForSEO (USD)' }),
      askApps: f.boolean({ label: 'Also ask the ChatGPT and Gemini apps' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)
    const settings = await loadSettings(ctx)
    const [account] = await ctx.db.collection('searchAccounts').list({ where: { scope: 'workspace' }, limit: 1 })
    const login = input.login?.trim() || account?.login || ''
    const password = input.password?.trim() || account?.password || ''
    let status = await originStatus(ctx)
    if (input.rankProvider === 'dataforseo') {
      if (!login || !password) throw new OpenBaseError(400, 'missing_account', 'Enter the API login and password of your DataForSEO account.')
      if (account) await ctx.db.collection('searchAccounts').update(account.id, { login, password })
      else await ctx.db.collection('searchAccounts').insert({ scope: 'workspace', login, password })
      status = (await ctx.http.origins.request({ origin: DATAFORSEO_ORIGIN, purpose: DATAFORSEO_PURPOSE })).status
    }
    const month = billingMonth()
    const patch = {
      rankProvider: input.rankProvider,
      hasSearchAccount: Boolean(login && password),
      rankDepth: input.rankDepth ?? settings?.rankDepth ?? DEFAULT_DEPTH,
      monthlyBudgetUsd: input.monthlyBudgetUsd ?? settings?.monthlyBudgetUsd ?? DEFAULT_MONTHLY_BUDGET_USD,
      askApps: input.askApps ?? settings?.askApps ?? true,
      spentMonth: month,
      spentUsd: settings?.spentMonth === month ? (settings.spentUsd ?? 0) : 0,
      budgetReachedAt: null,
    }
    if (settings) await ctx.db.collection('integrations').update(settings.id, patch)
    else await ctx.db.collection('integrations').insert({ scope: 'workspace', ...patch })
    return { rankProvider: patch.rankProvider, rankDepth: patch.rankDepth, monthlyBudgetUsd: patch.monthlyBudgetUsd, askApps: patch.askApps, approval: status }
  },
)

async function resolveMarket(ctx: Ctx, input: { market?: string | null; countryCode?: string | null; languageCode?: string | null }): Promise<{ locale: MarketLocale; name: string; domain: string | null }> {
  let country = input.countryCode?.trim().toUpperCase() || null
  let language = input.languageCode?.trim().toLowerCase() || null
  let name: string | null = null
  let domain: string | null = null
  if (input.market) {
    const market = (await listContract(ctx.formats, 'market@1')).find((m) => String(m.ref ?? '') === input.market)
    if (!market) throw new OpenBaseError(404, 'market_not_found', 'That market is not available.')
    name = typeof market.name === 'string' ? market.name : null
    country = country ?? (typeof market.code === 'string' ? market.code.trim().toUpperCase() : null)
    language = language ?? (typeof market.language === 'string' ? market.language : null)
    domain = typeof market.domain === 'string' && market.domain.trim() ? market.domain : null
  }
  if (!country) throw new OpenBaseError(400, 'missing_market', 'Pick the market or country to check this question in.')
  const locale = findMarketLocale(country, language)
  if (!locale) throw new OpenBaseError(400, 'unsupported_country', `Checks for the country ${country} are not available yet.`)
  return { locale, name: name ?? locale.name, domain }
}

export const createVisibilityPrompt = defineAction(
  app,
  {
    effect: 'write',
    description: 'Adds a buyer question or search keyword for one market (a Playbooks market or a country), so AI answers and search positions are checked there every week.',
    input: {
      query: f.string({ required: true, maxLength: 300, label: 'Buyer question or search keyword' }),
      market: f.string({ maxLength: 200, label: 'Playbooks market' }),
      countryCode: f.string({ maxLength: 2, label: 'Country, when no Playbooks market is given (e.g. DE, US, NO)' }),
      languageCode: f.string({ maxLength: 8, label: 'Language, when it differs from the country (e.g. fr for Switzerland)' }),
      targetDomain: f.string({ maxLength: 253, label: 'Website to measure (defaults to the market or brand domain)' }),
      message: f.string({ maxLength: 200, label: 'Playbooks messaging angle' }),
    },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, false)
    const settings = await loadSettings(ctx)
    const market = await resolveMarket(ctx, input)
    const targetDomain = normalizeDomain(input.targetDomain ?? market.domain ?? settings?.brandDomain ?? '')
    if (!targetDomain.includes('.')) throw new OpenBaseError(400, 'missing_domain', 'Set your website domain in the settings first, or enter the website to measure.')

    const prompt = await ctx.db.collection('visibilityPrompts').insert({
      query: input.query.trim(),
      targetDomain,
      market: input.market ?? null,
      marketName: market.name,
      countryCode: market.locale.countryCode,
      languageCode: market.locale.languageCode,
      message: input.message ?? null,
      status: 'active',
    })
    return { prompt }
  },
)

export const setPromptMarket = defineAction(
  app,
  {
    effect: 'write',
    description: 'Moves a tracked question to another market or country; earlier results stay in its history.',
    input: {
      promptId: f.string({ required: true, maxLength: 120, label: 'Tracked question' }),
      market: f.string({ maxLength: 200, label: 'Playbooks market' }),
      countryCode: f.string({ maxLength: 2, label: 'Country, when no Playbooks market is given' }),
      languageCode: f.string({ maxLength: 8, label: 'Language, when it differs from the country' }),
    },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, false)
    const prompt = await getPrompt(ctx, input.promptId)
    if (!prompt) throw new OpenBaseError(404, 'not_found', 'This question is not tracked.')
    const market = await resolveMarket(ctx, input)
    const updated = await ctx.db.collection('visibilityPrompts').update(prompt.id, {
      market: input.market ?? null,
      marketName: market.name,
      countryCode: market.locale.countryCode,
      languageCode: market.locale.languageCode,
    })
    return { prompt: updated }
  },
)

export const checkPromptVisibility = defineAction(
  app,
  {
    effect: 'write',
    description: 'Checks one tracked question now: its search position, the Google AI Overview and Perplexity within a minute; ChatGPT and Gemini answers follow when they arrive.',
    input: { promptId: f.string({ required: true, maxLength: 120, label: 'Tracked question' }) },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, false)
    const prompt = await getPrompt(ctx, input.promptId)
    if (!prompt) throw new OpenBaseError(404, 'not_found', 'This question is not tracked.')
    if (prompt.status !== 'active') throw new OpenBaseError(409, 'prompt_inactive', 'Resume this question before checking it.')
    if (await failStaleRuns(ctx)) throw new OpenBaseError(409, 'run_in_progress', 'A check is already running. Wait for it to finish or stop it.')
    return { run: await startRun(ctx, 'manual', [prompt.id]) }
  },
)

export const startVisibilitySweep = defineAction(
  app,
  {
    effect: 'write',
    description: 'Checks all active questions now, or those of one country, a few at a time.',
    input: { countryCode: f.string({ maxLength: 2, label: 'Only this country' }) },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, false)
    if (await failStaleRuns(ctx)) throw new OpenBaseError(409, 'run_in_progress', 'A check is already running. Wait for it to finish or stop it.')
    const country = input.countryCode?.trim().toUpperCase() || null
    const active = await ctx.db.collection('visibilityPrompts').list({
      where: { status: 'active', ...(country ? { countryCode: country } : {}) },
      orderBy: { field: 'createdAt', direction: 'asc' },
      limit: MAX_RUN_PROMPTS,
    })
    if (active.length === 0) throw new OpenBaseError(400, 'no_active_prompts', 'Add a question or keyword first.')
    return { run: await startRun(ctx, 'manual', active.map((p) => p.id)) }
  },
)

export const stopVisibilityRun = defineAction(
  app,
  {
    effect: 'write',
    description: 'Stops a running check; what was checked so far stays.',
    input: { runId: f.string({ required: true, maxLength: 120, label: 'Check run' }) },
  },
  async (input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, false)
    const run = await getRun(ctx, input.runId)
    if (!run) throw new OpenBaseError(404, 'not_found', 'This check does not exist.')
    if (run.status !== 'running' && run.status !== 'collecting') return { run }
    return { run: await ctx.db.collection('visibilityRuns').transition(run.id, 'stopRun') }
  },
)

export const writeWeeklySummary = defineAction(
  app,
  { effect: 'write', description: 'Writes the plain-language summary of the last seven days again from the checks made.', input: {} },
  async (_input, ctx) => {
    await requireEditorOrAdmin(ctx.user.role, ctx.access, false)
    const { text } = await summaryFor(ctx)
    await ctx.timers.set({ trigger: 'refreshWeeklySummary', key: 'summary', at: new Date().toISOString(), data: {} })
    return { summary: text }
  },
)

export const refreshWeeklySummary = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Saves a freshly written weekly summary for everyone.' },
  async (event, ctx) => {
    if (event.kind === 'timer') await writeSummary(ctx)
  },
)

type EngineState = 'on' | 'needs_setup' | 'off' | 'unavailable'

export const visibilityInsights = defineAction(
  app,
  {
    effect: 'read',
    description: 'Everything the visibility screen shows: engines and how they are reached, share of voice, weekly trends, competitors, each question with its position and AI result, the running check and the markets to pick from.',
    input: { countryCode: f.string({ maxLength: 2, label: 'Only this country' }) },
  },
  async (input, ctx) => {
    const since = new Date(Date.now() - 12 * 7 * DAY_MS).toISOString()
    const [settings, prompts, logs, ranks, runs, approval, markets, catalog] = await Promise.all([
      loadSettings(ctx),
      ctx.db.collection('visibilityPrompts').list({ where: { status: { in: ['active', 'paused'] } }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: MAX_RUN_PROMPTS }),
      ctx.db.collection('citationLogs').list({ where: { checkedAt: { gte: since } }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 500 }),
      ctx.db.collection('rankChecks').list({ where: { checkedAt: { gte: since } }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 500 }),
      ctx.db.collection('visibilityRuns').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 1 }),
      originStatus(ctx),
      marketOptions(ctx),
      ctx.ai.models({ capability: 'text' }).catch(() => []),
    ])
    const country = input.countryCode?.trim().toUpperCase() || null
    const shown = country ? prompts.filter((p) => p.countryCode === country) : prompts
    const ids = new Set(shown.map((p) => p.id))
    const answers = logs.filter((l) => ids.has(l.prompt) && l.engine && !l.errorNote)
    const positions = ranks.filter((r) => ids.has(r.prompt))

    const toSov = (rows: typeof answers) =>
      computeShareOfVoice(rows.map((l) => ({ brandMentioned: Boolean(l.brandMentioned), aiCited: l.aiCited, competitors: parseListItems(l.competitorsCited) })))
    const lastWeek = new Date(Date.now() - 7 * DAY_MS).toISOString()
    const fourWeeks = new Date(Date.now() - 28 * DAY_MS).toISOString()

    const weeks = new Map<string, { answers: typeof answers; positions: number[] }>()
    for (const l of answers) {
      const w = weekStart(l.checkedAt ?? l.createdAt)
      weeks.set(w, { answers: [...(weeks.get(w)?.answers ?? []), l], positions: weeks.get(w)?.positions ?? [] })
    }
    for (const r of positions) {
      const w = weekStart(r.checkedAt)
      if (r.position > 0) weeks.set(w, { answers: weeks.get(w)?.answers ?? [], positions: [...(weeks.get(w)?.positions ?? []), r.position] })
    }
    const trend = [...weeks.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([week, b]) => {
        const sov = toSov(b.answers)
        return {
          week,
          answers: sov.answers,
          mentionRatePct: sov.answers ? sov.mentionRatePct : null,
          citationRatePct: sov.answers ? sov.citationRatePct : null,
          shareOfVoicePct: sov.answers ? sov.shareOfVoicePct : null,
          averagePosition: b.positions.length ? Math.round((b.positions.reduce((s, n) => s + n, 0) / b.positions.length) * 10) / 10 : null,
        }
      })

    const ranksByPrompt = new Map<string, typeof positions>()
    for (const r of positions) ranksByPrompt.set(r.prompt, [...(ranksByPrompt.get(r.prompt) ?? []), r])
    const rows = shown.map((p) => {
      const [latest, previous] = ranksByPrompt.get(p.id) ?? []
      return {
        id: p.id,
        query: p.query,
        market: p.marketName ?? p.countryCode ?? '',
        language: p.languageCode ? (LANGUAGE_NAMES[p.languageCode] ?? p.languageCode) : '',
        status: p.status,
        position: p.latestOrganicRank ?? null,
        change: latest && previous ? positionChange(previous.position, latest.position) : null,
        positionSource: p.latestRankProvider ? RANK_PROVIDER_LABELS[p.latestRankProvider] : null,
        mentioned: p.latestAiMentioned ?? null,
        cited: p.latestAiCited ?? null,
        engines: p.latestAiEngines ?? '',
        competitors: p.latestCompetitors ?? '',
        lastCheckedAt: p.lastCheckedAt ?? null,
      }
    })

    const paidReady = settings?.rankProvider === 'dataforseo' && Boolean(settings.hasSearchAccount) && approval === 'approved'
    const sonar = catalog.find((m) => m.id === ANSWER_ENGINE_MODEL)
    const engineState = (engine: AiEngine): { state: EngineState; note: string } => {
      if (engine === 'perplexity_sonar') {
        return sonar?.unavailable ? { state: 'unavailable', note: `Not available in this workspace: ${sonar.unavailable}` } : { state: 'on', note: 'Asked on every check.' }
      }
      if (!paidReady) {
        return {
          state: 'needs_setup',
          note:
            settings?.rankProvider === 'dataforseo' && approval !== 'approved'
              ? 'Waiting for an admin to approve api.dataforseo.com under Admin, Outgoing requests.'
              : 'Needs a DataForSEO account in the settings.',
        }
      }
      if (engine !== 'google_ai_overview' && !settings?.askApps) return { state: 'off', note: 'Turned off in the settings.' }
      return { state: 'on', note: engine === 'google_ai_overview' ? 'Read with every search position check, when Google shows one.' : 'Asked on every check; answers arrive within about 45 minutes.' }
    }

    const latestRun = runs[0]
    const waiting = latestRun && latestRun.status === 'collecting' ? await ctx.db.collection('answerTasks').count({ run: latestRun.id, state: 'waiting' }) : 0
    const month = billingMonth()
    const latestPositions = shown.map((p) => p.latestOrganicRank ?? 0)

    return {
      settings: {
        brandDomain: settings?.brandDomain ?? '',
        brandName: settings?.brandName ?? '',
        brandAliases: settings?.brandAliases ?? '',
        competitors: settings?.competitors ?? '',
        rankProvider: (settings?.rankProvider ?? 'web_search') as RankProvider,
        rankSource: RANK_PROVIDER_LABELS[paidReady ? 'dataforseo' : 'web_search'],
        hasSearchAccount: Boolean(settings?.hasSearchAccount),
        approval,
        rankDepth: settings?.rankDepth ?? DEFAULT_DEPTH,
        askApps: settings?.askApps ?? true,
        monthlyBudgetUsd: settings?.monthlyBudgetUsd ?? DEFAULT_MONTHLY_BUDGET_USD,
        spentUsd: settings?.spentMonth === month ? (settings.spentUsd ?? 0) : 0,
        budgetReachedAt: settings?.spentMonth === month ? (settings.budgetReachedAt ?? null) : null,
        weeklySummary: settings?.weeklySummary ?? null,
        weeklySummaryAt: settings?.weeklySummaryAt ?? null,
      },
      engines: AI_ENGINES.map((engine) => ({ engine, label: ENGINE_LABELS[engine], route: ENGINE_ROUTES[engine], ...engineState(engine) })),
      lastWeek: toSov(answers.filter((l) => (l.checkedAt ?? l.createdAt) >= lastWeek)),
      competitors: toSov(answers.filter((l) => (l.checkedAt ?? l.createdAt) >= fourWeeks)).competitors,
      positions: {
        tracked: shown.length,
        top3: latestPositions.filter((n) => n > 0 && n <= 3).length,
        top10: latestPositions.filter((n) => n > 0 && n <= 10).length,
        top20: latestPositions.filter((n) => n > 0 && n <= 20).length,
      },
      trend,
      rows,
      run: latestRun
        ? {
            id: latestRun.id,
            kind: latestRun.kind,
            status: latestRun.status,
            totalPrompts: latestRun.totalPrompts,
            processedPrompts: latestRun.processedPrompts,
            waitingAnswers: waiting,
            budgetReached: Boolean(latestRun.budgetReached),
            summary: latestRun.summary ?? null,
            createdAt: latestRun.createdAt,
            completedAt: latestRun.completedAt ?? null,
          }
        : null,
      markets,
      countries: [...new Set(prompts.map((p) => p.countryCode).filter((c): c is string => Boolean(c)))]
        .map((code) => ({ value: code, label: findMarketLocale(code)?.name ?? code }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    }
  },
)

export const promptHistory = defineAction(
  app,
  {
    effect: 'read',
    description: 'One tracked question over time: search positions, each AI engine\'s answers with what they said, the sources they gave and the competitors they named.',
    input: { promptId: f.string({ required: true, maxLength: 120, label: 'Tracked question' }) },
  },
  async (input, ctx) => {
    const prompt = await getPrompt(ctx, input.promptId)
    if (!prompt) throw new OpenBaseError(404, 'not_found', 'This question is not tracked.')
    const [logs, ranks] = await Promise.all([
      ctx.db.collection('citationLogs').list({ where: { prompt: prompt.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 }),
      ctx.db.collection('rankChecks').list({ where: { prompt: prompt.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 }),
    ])
    const answers = logs
      .filter((l) => l.engine)
      .map((l) => ({
        id: l.id,
        engine: l.engine as AiEngine,
        engineLabel: ENGINE_LABELS[l.engine as AiEngine],
        checkedAt: l.checkedAt ?? l.createdAt,
        mentioned: Boolean(l.brandMentioned),
        cited: l.aiCited,
        competitors: parseListItems(l.competitorsCited),
        sources: (l.citedUrls ?? '').split('\n').map((u) => u.trim()).filter(Boolean),
        sourcesFrom: l.citationSource ?? null,
        answer: l.answerExcerpt ?? '',
        missing: l.errorNote ?? null,
      }))
    const latest = AI_ENGINES.map((engine) => answers.find((a) => a.engine === engine)).filter((a): a is (typeof answers)[number] => Boolean(a))

    const weeks = new Map<string, Partial<Record<AiEngine, { mentioned: boolean; cited: boolean }>>>()
    for (const a of [...answers].reverse()) {
      if (a.missing) continue
      const w = weekStart(a.checkedAt)
      weeks.set(w, { ...(weeks.get(w) ?? {}), [a.engine]: { mentioned: a.mentioned, cited: a.cited } })
    }

    return {
      prompt: { id: prompt.id, query: prompt.query, market: prompt.marketName ?? prompt.countryCode ?? '', targetDomain: prompt.targetDomain, status: prompt.status },
      positions: [...ranks].reverse().map((r) => ({
        checkedAt: r.checkedAt,
        position: r.position,
        depth: r.depth,
        source: RANK_PROVIDER_LABELS[r.provider],
        url: r.rankingUrl ?? null,
        topDomains: r.topDomains ?? '',
        note: r.note ?? null,
      })),
      latest,
      weeks: [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, byEngine]) => ({ week, byEngine })),
      answers: answers.slice(0, 40),
      shareOfVoice: computeShareOfVoice(answers.filter((a) => !a.missing).map((a) => ({ brandMentioned: a.mentioned, aiCited: a.cited, competitors: a.competitors }))),
    }
  },
)

export const rankingsOverview = defineAction(
  app,
  { effect: 'read', description: 'Key numbers: tracked questions, how often AI answers name and link the brand, Google top 10, published answer pages and live calculators.', input: {} },
  async (_input, ctx) => {
    const [prompts, pageRows, audits, calcs] = await Promise.all([
      ctx.db.collection('visibilityPrompts').list({ where: { status: 'active' }, limit: MAX_RUN_PROMPTS }),
      ctx.db.collection('seoPages').list({ limit: 100 }),
      ctx.db.collection('urlAudits').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 }),
      ctx.db.collection('calculators').list({ limit: 50 }),
    ])
    const checked = prompts.filter((p) => p.latestAiEngines)
    const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0)
    return {
      trackedPromptsCount: prompts.length,
      aiMentionedCount: checked.filter((p) => p.latestAiMentioned).length,
      aiCitedCount: checked.filter((p) => p.latestAiCited).length,
      mentionRatePct: pct(checked.filter((p) => p.latestAiMentioned).length, checked.length),
      citationSharePct: pct(checked.filter((p) => p.latestAiCited).length, checked.length),
      top10Count: prompts.filter((p) => (p.latestOrganicRank ?? 0) > 0 && (p.latestOrganicRank ?? 0) <= 10).length,
      publishedPagesCount: pageRows.filter((p) => p.status === 'published').length,
      draftPagesCount: pageRows.filter((p) => p.status === 'draft').length,
      auditsCount: audits.length,
      liveCalculatorsCount: calcs.filter((c) => c.status === 'live').length,
      _widget: widget('visibilityPulse', {}),
    }
  },
)
