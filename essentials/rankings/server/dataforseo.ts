import type { HttpClient } from '@openbase/app-sdk/server'
import { parseDataForSeoSerp, type AppEngine, type ParsedSerp } from '../shared/visibility'

export const DATAFORSEO_ORIGIN = 'https://api.dataforseo.com'
export const DATAFORSEO_PURPOSE =
  'Checks Google search positions and AI Overviews, and asks the ChatGPT and Gemini apps the buyer questions the workspace tracks.'

export type DataForSeoCredentials = { login: string; password: string }

/** `auth`: wrong login; `budget`: the DataForSEO account is out of money or limits; `rate_limited`: slow down; `origin`: not approved. */
export type DataForSeoErrorKind = 'auth' | 'budget' | 'rate_limited' | 'origin' | 'provider'

export class DataForSeoError extends Error {
  constructor(
    message: string,
    readonly kind: DataForSeoErrorKind,
  ) {
    super(message)
    this.name = 'DataForSeoError'
  }
}

export const SCRAPER_ENGINE: Record<AppEngine, 'chat_gpt' | 'gemini'> = { chatgpt_app: 'chat_gpt', gemini_app: 'gemini' }

type RawTask<T> = { id?: string; status_code?: number; status_message?: string; cost?: number; result?: T[] | null }
type RawBody<T> = { status_code?: number; status_message?: string; cost?: number; tasks?: Array<RawTask<T>> }

function classify(httpStatus: number, code: number | undefined, message: string): DataForSeoErrorKind {
  if (httpStatus === 401 || httpStatus === 403 || code === 40100 || code === 40101 || code === 40102) return 'auth'
  if (httpStatus === 429 || code === 40202) return 'rate_limited'
  if (httpStatus === 402 || /^402|balance|money|payment|limit/i.test(`${code ?? ''} ${message}`)) return 'budget'
  return 'provider'
}

async function call<T>(http: HttpClient, creds: DataForSeoCredentials, method: 'GET' | 'POST', path: string, tasks?: Record<string, unknown>[]): Promise<RawBody<T>> {
  let res: { status: number; body: string }
  try {
    res = await http.fetch({
      method,
      url: `${DATAFORSEO_ORIGIN}/v3${path}`,
      headers: { authorization: `Basic ${btoa(`${creds.login}:${creds.password}`)}`, 'content-type': 'application/json' },
      ...(tasks ? { body: JSON.stringify(tasks) } : {}),
      timeoutMs: 30_000,
    })
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : ''
    const message = err instanceof Error ? err.message : 'DataForSEO could not be reached'
    throw new DataForSeoError(message, code === 'forbidden' ? 'origin' : code === 'rate_limited' ? 'rate_limited' : 'provider')
  }
  let body: RawBody<T> | null = null
  try {
    body = JSON.parse(res.body) as RawBody<T>
  } catch {
    body = null
  }
  if (res.status < 200 || res.status >= 300 || !body || body.status_code !== 20000) {
    const message = body?.status_message ?? `HTTP ${res.status}`
    throw new DataForSeoError(`DataForSEO: ${message}`, classify(res.status, body?.status_code, message))
  }
  return body
}

/** One live Google results page set to `depth`, with the AI Overview loaded. `costUsd` is what DataForSEO charged. */
export async function fetchSerp(
  http: HttpClient,
  creds: DataForSeoCredentials,
  input: { keyword: string; locationCode: number; languageCode: string; depth: number; targetDomains: string[] },
): Promise<{ serp: ParsedSerp; costUsd: number | null }> {
  const body = await call<Record<string, unknown>>(http, creds, 'POST', '/serp/google/organic/live/advanced', [
    {
      keyword: input.keyword.slice(0, 700),
      location_code: input.locationCode,
      language_code: input.languageCode,
      device: 'desktop',
      depth: Math.max(10, Math.min(100, Math.round(input.depth))),
      load_async_ai_overview: true,
    },
  ])
  const task = body.tasks?.[0]
  const costUsd = typeof task?.cost === 'number' ? task.cost : typeof body.cost === 'number' ? body.cost : null
  if (!task || task.status_code !== 20000) {
    const message = task?.status_message ?? 'no task in the answer'
    throw new DataForSeoError(`DataForSEO: ${message}`, classify(200, task?.status_code, message))
  }
  return { serp: parseDataForSeoSerp(task.result?.[0] ?? null, input.targetDomains), costUsd }
}

export type ScraperPost = { tag: string; keyword: string; locationCode: number; languageCode: string }
export type ScraperPosted = { tag: string; taskId: string } | { tag: string; error: string }

/** Queues app questions (standard queue); DataForSEO answers tasks in posting order. */
export async function postScraperTasks(
  http: HttpClient,
  creds: DataForSeoCredentials,
  engine: AppEngine,
  items: ScraperPost[],
): Promise<{ posted: ScraperPosted[]; costUsd: number | null }> {
  if (items.length === 0) return { posted: [], costUsd: 0 }
  const body = await call<never>(
    http,
    creds,
    'POST',
    `/ai_optimization/${SCRAPER_ENGINE[engine]}/llm_scraper/task_post`,
    items.map((i) => ({ keyword: i.keyword.slice(0, 2_000), location_code: i.locationCode, language_code: i.languageCode, tag: i.tag })),
  )
  const posted = items.map((item, index): ScraperPosted => {
    const task = body.tasks?.[index]
    return task?.id && task.status_code === 20100
      ? { tag: item.tag, taskId: task.id }
      : { tag: item.tag, error: `DataForSEO: ${task?.status_message ?? 'no task created'}` }
  })
  return { posted, costUsd: typeof body.cost === 'number' ? body.cost : null }
}

/** Ids of finished tasks not collected yet (free; at most 20 calls a minute). */
export async function readyScraperTasks(http: HttpClient, creds: DataForSeoCredentials, engine: AppEngine): Promise<Set<string>> {
  const body = await call<{ id?: string }>(http, creds, 'GET', `/ai_optimization/${SCRAPER_ENGINE[engine]}/llm_scraper/tasks_ready`)
  const ids = new Set<string>()
  for (const task of body.tasks ?? []) for (const row of task.result ?? []) if (row.id) ids.add(row.id)
  return ids
}

type RawSource = { url?: string | null; title?: string | null }
type RawScraperResult = {
  model?: string | null
  markdown?: string | null
  sources?: RawSource[] | null
  items?: Array<{ markdown?: string | null; sources?: RawSource[] | null }> | null
}

export type ScraperAnswer =
  | { status: 'pending' }
  | { status: 'done'; model: string | null; markdown: string; sources: Array<{ url: string; title: string | null }> }
  | { status: 'error'; message: string }

const TASK_PENDING = new Set([40601, 40602])

export async function fetchScraperAnswer(http: HttpClient, creds: DataForSeoCredentials, engine: AppEngine, taskId: string): Promise<ScraperAnswer> {
  const body = await call<RawScraperResult>(
    http,
    creds,
    'GET',
    `/ai_optimization/${SCRAPER_ENGINE[engine]}/llm_scraper/task_get/advanced/${encodeURIComponent(taskId)}`,
  )
  const task = body.tasks?.[0]
  if (task?.status_code !== undefined && TASK_PENDING.has(task.status_code)) return { status: 'pending' }
  if (!task || task.status_code !== 20000) return { status: 'error', message: `DataForSEO: ${task?.status_message ?? 'no answer'}` }
  const result = task.result?.[0]
  const markdown =
    result?.markdown?.trim() ||
    (result?.items ?? [])
      .map((item) => item.markdown?.trim() ?? '')
      .filter(Boolean)
      .join('\n\n')
  if (!result || !markdown) return { status: 'error', message: 'DataForSEO: the app gave an empty answer' }
  const seen = new Set<string>()
  const sources: Array<{ url: string; title: string | null }> = []
  for (const s of [...(result.sources ?? []), ...(result.items ?? []).flatMap((i) => i.sources ?? [])]) {
    if (!s.url || seen.has(s.url)) continue
    seen.add(s.url)
    sources.push({ url: s.url, title: s.title ?? null })
  }
  return { status: 'done', model: result.model ?? null, markdown, sources }
}
