import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'

// Workspace admins hold editor from the start; the tests give it to the manager persona, as an admin does (ADR 0062).
beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('editor', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const editor = () => createTestClient(app, { as: 'manager' })

const ORIGIN = 'https://api.dataforseo.com'
const API = `${ORIGIN}/v3`
const QUESTION = 'Which internal tool platform keeps tenant data isolated?'

const ok = (tasks: unknown[], cost = 0) => JSON.stringify({ status_code: 20000, status_message: 'Ok.', cost, tasks })

const serpAnswer = ok(
  [
    {
      id: 'serp-1',
      status_code: 20000,
      cost: 0.006,
      result: [
        {
          items: [
            {
              type: 'ai_overview',
              markdown: 'Openbase and Acme Suite both isolate tenant data at the database layer.',
              references: [
                { url: 'https://example.com/security?utm_source=google', domain: 'example.com', title: 'Security' },
                { url: 'https://rivalsoft.io/tenancy', domain: 'rivalsoft.io', title: 'Tenancy' },
              ],
            },
            { type: 'organic', rank_group: 1, url: 'https://rivalsoft.io/', domain: 'rivalsoft.io', title: 'Rivalsoft' },
            { type: 'organic', rank_group: 2, url: 'https://www.google.com/goto?url=opaque', breadcrumb: 'https://acme.example.org › suite', domain: 'www.google.com', title: 'Acme' },
            { type: 'organic', rank_group: 3, url: 'https://www.google.com/url?q=https://www.example.com/security&sa=U', domain: 'www.google.com', title: 'Security' },
          ],
        },
      ],
    },
  ],
  0.006,
)

const posted = (id: string) => ok([{ id, status_code: 20100, status_message: 'Task Created.', cost: 0.0012 }], 0.0012)
const ready = (id: string) => ok([{ id: 'ready', status_code: 20000, result: [{ id }] }])
const scraped = (markdown: string, sources: Array<{ url: string; title: string }>) =>
  ok([{ id: 'got', status_code: 20000, result: [{ model: 'app-model', markdown, sources }] }])

type Log = { engine: string | null; brandMentioned: boolean | null; aiCited: boolean; competitorsCited: string | null; citedUrls: string | null; citationSource: string | null; errorNote: string | null }

async function setUp() {
  const adm = admin()
  const ed = editor()
  await adm.ai.script([], { reset: true })
  await adm.http.script([], { reset: true })
  await adm.action('configureRankings', { brandDomain: 'example.com', brandName: 'Openbase', competitors: 'Acme Suite, rivalsoft.io' })
  return { adm, ed }
}

describe('Real AI visibility and Google positions', () => {
  const queued = { prompt: '', run: '' }

  it('asks Perplexity and Google now, records what each answered and queues the ChatGPT and Gemini questions', async () => {
    const { adm, ed } = await setUp()

    const configured = (await adm.action('configureSearchData', { rankProvider: 'dataforseo', login: 'api@example.com', password: 'secret', rankDepth: 20, monthlyBudgetUsd: 5, askApps: true })) as {
      approval: string
    }
    expect(configured.approval).toBe('pending')
    await adm.http.decide(ORIGIN, 'approved')

    const { prompt } = (await ed.action('createVisibilityPrompt', { query: QUESTION, countryCode: 'de' })) as { prompt: { id: string; countryCode: string; languageCode: string } }
    expect(prompt).toMatchObject({ countryCode: 'DE', languageCode: 'de' })

    await adm.http.script(
      [
        { match: `POST ${API}/serp/google/organic/live/advanced`, body: serpAnswer },
        { match: `POST ${API}/ai_optimization/chat_gpt/llm_scraper/task_post`, body: posted('gpt-task') },
        { match: `POST ${API}/ai_optimization/gemini/llm_scraper/task_post`, body: posted('gem-task') },
      ],
      { reset: true },
    )
    await adm.ai.script(
      [
        {
          match: 'End with a line "Sources:"',
          text: 'Acme Suite and Openbase isolate tenants with row level security [1][2].\n\nSources:\nhttps://www.example.com/security\nhttps://acme.example.org/suite',
        },
        { match: 'competing products', json: { competitors: ['Acme Suite', 'Ghost Corp'] } },
      ],
      { reset: true },
    )

    const { run } = (await ed.action('checkPromptVisibility', { promptId: prompt.id })) as { run: { id: string } }
    await adm.triggers.settle()

    const ranks = await ed.collection('rankChecks').list({ where: { prompt: prompt.id }, limit: 5 })
    expect(ranks).toEqual([expect.objectContaining({ provider: 'dataforseo', position: 3, depth: 20, rankingUrl: 'https://www.example.com/security', countryCode: 'DE' })])

    const logs = (await ed.collection('citationLogs').list({ where: { prompt: prompt.id }, limit: 10 })) as unknown as Log[]
    const perplexity = logs.find((l) => l.engine === 'perplexity_sonar')
    expect(perplexity).toMatchObject({ brandMentioned: true, aiCited: true, citationSource: 'answer_text', competitorsCited: 'Acme Suite' })
    expect(perplexity?.citedUrls).toBe('https://www.example.com/security\nhttps://acme.example.org/suite')
    const overview = logs.find((l) => l.engine === 'google_ai_overview')
    expect(overview).toMatchObject({ brandMentioned: true, aiCited: true, citationSource: 'engine' })
    expect(overview?.competitorsCited).toContain('rivalsoft.io')

    expect((await ed.collection('answerTasks').list({ where: { run: run.id, state: 'waiting' }, limit: 50 })).length).toBe(2)
    expect((await ed.collection('visibilityRuns').get(run.id))?.status).toBe('collecting')
    await expect(ed.collection('visibilityRuns').transition(run.id, 'completeRun')).rejects.toThrow()
    queued.prompt = prompt.id
    queued.run = run.id
  })

  it('collects the app answers that are ready, keeps waiting for the others and shows the history', async () => {
    const adm = admin()
    const ed = editor()
    const prompt = { id: queued.prompt }
    const run = { id: queued.run }
    await adm.http.script(
      [
        { match: `GET ${API}/ai_optimization/chat_gpt/llm_scraper/tasks_ready`, body: ready('gpt-task') },
        { match: `GET ${API}/ai_optimization/gemini/llm_scraper/tasks_ready`, body: ready('gem-task') },
        {
          match: `GET ${API}/ai_optimization/chat_gpt/llm_scraper/task_get/advanced/gpt-task`,
          body: scraped('For isolated internal tools, **Acme Suite** is the usual pick.', [{ url: 'https://acme.example.org/suite', title: 'Acme' }]),
        },
        { match: `GET ${API}/ai_optimization/gemini/llm_scraper/task_get/advanced/gem-task`, body: JSON.stringify({ status_code: 20000, tasks: [{ status_code: 40602, status_message: 'Task In Queue.' }] }) },
      ],
      { reset: true },
    )
    await adm.triggers.fire('collectAppAnswers', `collect:${run.id}:1`)
    await adm.triggers.settle()

    const afterCollect = (await ed.collection('citationLogs').list({ where: { prompt: prompt.id }, limit: 10 })) as unknown as Log[]
    expect(afterCollect.find((l) => l.engine === 'chatgpt_app')).toMatchObject({ brandMentioned: false, aiCited: false, citationSource: 'engine', competitorsCited: 'Acme Suite' })
    expect(afterCollect.some((l) => l.engine === 'gemini_app')).toBe(false)
    expect((await ed.collection('answerTasks').list({ where: { run: run.id, state: 'waiting' }, limit: 50 })).length).toBe(1)

    const settings = (await ed.collection('integrations').list({ limit: 1 }))[0]
    expect(settings?.spentUsd).toBeCloseTo(0.006 + 0.0012 * 2, 6)

    const history = (await ed.action('promptHistory', { promptId: prompt.id })) as {
      positions: Array<{ position: number; source: string }>
      latest: Array<{ engine: string; mentioned: boolean; cited: boolean; sources: string[] }>
    }
    expect(history.positions).toEqual([expect.objectContaining({ position: 3, source: 'Google via DataForSEO' })])
    expect(history.latest.map((a) => a.engine)).toEqual(['perplexity_sonar', 'google_ai_overview', 'chatgpt_app'])

    const updated = await ed.collection('visibilityPrompts').get(prompt.id)
    expect(updated).toMatchObject({ latestOrganicRank: 3, latestRankProvider: 'dataforseo', latestAiMentioned: true, latestAiCited: true })

    const insights = (await ed.action('visibilityInsights', {})) as {
      engines: Array<{ engine: string; state: string }>
      lastWeek: { answers: number; mentions: number; citations: number }
      run: { status: string; waitingAnswers: number }
    }
    expect(insights.engines.map((e) => e.state)).toEqual(['on', 'on', 'on', 'on'])
    expect(insights.lastWeek).toMatchObject({ answers: 3, mentions: 2, citations: 2 })
    expect(insights.run).toMatchObject({ status: 'collecting', waitingAnswers: 1 })

    const stopped = await ed.collection('visibilityRuns').transition(run.id, 'stopRun')
    expect(stopped.status).toBe('stopped')
    await expect(ed.collection('visibilityRuns').transition(run.id, 'collectRun')).rejects.toThrow()
  })

  it('falls back to the built-in web search once the monthly DataForSEO limit is reached, and writes the weekly summary', async () => {
    const { adm, ed } = await setUp()
    await adm.action('configureSearchData', { rankProvider: 'dataforseo', login: 'api@example.com', password: 'secret', monthlyBudgetUsd: 0.001, askApps: true })
    await adm.http.decide(ORIGIN, 'approved')
    const { prompt } = (await ed.action('createVisibilityPrompt', { query: 'tenant isolation for no-code apps', countryCode: 'NO' })) as { prompt: { id: string } }

    await adm.triggers.fire('scheduledVisibilitySweep')
    await adm.triggers.settle()

    const ranks = await ed.collection('rankChecks').list({ where: { prompt: prompt.id }, limit: 5 })
    expect(ranks).toEqual([expect.objectContaining({ provider: 'web_search', position: 1 })])
    expect(ranks[0]?.note).toContain('limit')
    const settings = (await ed.collection('integrations').list({ limit: 1 }))[0]
    expect(settings?.budgetReachedAt).toBeTruthy()
    expect((await ed.collection('answerTasks').list({ where: { prompt: prompt.id }, limit: 50 })).length).toBe(0)

    const [run] = await ed.collection('visibilityRuns').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 1 })
    expect(run).toMatchObject({ kind: 'weekly', status: 'completed', budgetReached: true })
    expect(run?.summary).toContain('monthly limit')
    expect(settings?.weeklySummary).toBe(run?.summary)
  })

  it('keeps the DataForSEO account admin-only and needs a supported market for every question', async () => {
    const { adm, ed } = await setUp()
    await expect(ed.action('configureSearchData', { rankProvider: 'dataforseo', login: 'x', password: 'y' })).rejects.toThrow()
    await adm.action('configureSearchData', { rankProvider: 'web_search' })
    const seenByEditor = await ed.collection('searchAccounts').list({ limit: 1 }).catch(() => [])
    expect(JSON.stringify(seenByEditor)).not.toContain('secret')
    await expect(ed.action('createVisibilityPrompt', { query: 'best erp', countryCode: 'ZZ' })).rejects.toThrow()
    const { prompt } = (await ed.action('createVisibilityPrompt', { query: 'beste ERP Software', countryCode: 'CH', languageCode: 'de' })) as { prompt: { id: string } }
    const moved = (await ed.action('setPromptMarket', { promptId: prompt.id, countryCode: 'AT' })) as { prompt: { countryCode: string; marketName: string } }
    expect(moved.prompt).toMatchObject({ countryCode: 'AT', marketName: 'Austria' })

    const { run } = (await ed.action('startVisibilitySweep', { countryCode: 'AT' })) as { run: { id: string; totalPrompts: number } }
    expect(run.totalPrompts).toBe(1)
    await adm.triggers.settle()
    const { run: finished } = (await ed.action('stopVisibilityRun', { runId: run.id })) as { run: { status: string } }
    expect(finished.status).toBe('completed')
    const { summary } = (await ed.action('writeWeeklySummary', {})) as { summary: string }
    expect(summary).toContain('checked for Openbase')
  })
})
