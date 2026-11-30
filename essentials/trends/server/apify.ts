import type { HttpClient } from '@openbase/app-sdk/server'
import { TRANSCRIPT_USD_PER_MINUTE, type JobKind } from '../shared/trends'
import { cut, parseJson, send, SourceError, type FoundPost } from './sources'
import { APIFY_ORIGIN, numberOf, objectOf, textOf } from './util'

// Every actor, input and output field OpenTrends relies on is pinned here, as documented on
// 2026-11-30 by the actors' input schemas and dataset schemas (api.apify.com/v2/acts/<actor>/builds/default)
// and the Apify API reference (docs.apify.com/api/v2: Run Actor, Get Actor run, Abort Actor run,
// Get dataset items, Get record). Prices are the per-event prices of Apify's free plan, the highest
// tier (api.apify.com/v2/acts/<actor>, pricingInfos), so a reservation never comes out below the charge.
//
// Transcripts: the Reel scraper's `includeTranscript` puts the text into the item's `transcript`;
// the TikTok scraper's `downloadSubtitlesOptions: TRANSCRIBE_ALL_VIDEOS` stores it as a text record
// in the run's key-value store and links it as `videoMeta.transcriptionLink`. Both charge
// 0.048 USD per started minute of each video (events `transcript` and `transcription-minute`).
export const ACTORS = {
  /** apify/instagram-hashtag-scraper: Reels for hashtags, or for keywords with `keywordSearch`. */
  instagramSearch: 'apify~instagram-hashtag-scraper',
  /** apify/instagram-reel-scraper: the newest Reels of a profile, or given Reel addresses. */
  instagramReels: 'apify~instagram-reel-scraper',
  /** clockworks/tiktok-scraper: hashtags, search queries, profiles and given video addresses. */
  tiktok: 'clockworks~tiktok-scraper',
} as const
export type Actor = (typeof ACTORS)[keyof typeof ACTORS]

const PRICES: Record<Actor, { start: number; item: number; minimum: number; transcriptMinute: number }> = {
  'apify~instagram-hashtag-scraper': { start: 0, item: 0.0026, minimum: 0.0026, transcriptMinute: 0 },
  'apify~instagram-reel-scraper': { start: 0.001, item: 0.0026, minimum: 0.0073, transcriptMinute: TRANSCRIPT_USD_PER_MINUTE },
  'clockworks~tiktok-scraper': { start: 0.001, item: 0.0037, minimum: 0.5, transcriptMinute: TRANSCRIPT_USD_PER_MINUTE },
}

/** Minutes billed for one video's transcript: every started minute; a length the source did not give counts as the longest a short video runs. */
export const TRANSCRIPT_MAX_MINUTES = 10
export function transcriptMinutes(durationSec: number | null | undefined): number {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) return TRANSCRIPT_MAX_MINUTES
  return Math.min(TRANSCRIPT_MAX_MINUTES, Math.max(1, Math.ceil(durationSec / 60)))
}

/** The most a run may charge: its items at list price plus the start and the transcript minutes, at least the actor's own minimum. */
export function maxChargeUsd(actor: Actor, items: number, minutes = 0): number {
  const p = PRICES[actor]
  return Math.round(Math.max(p.minimum, p.start + p.item * items + p.transcriptMinute * minutes) * 10_000) / 10_000
}

/** Selected output fields, so a page stays small. */
const FIELDS: Record<Actor, string> = {
  'apify~instagram-hashtag-scraper': 'id,shortCode,url,type,productType,caption,ownerUsername,ownerFullName,ownerId,videoPlayCount,likesCount,commentsCount,sharesCount,timestamp,videoDuration,searchTerm,error',
  'apify~instagram-reel-scraper': 'id,shortCode,url,type,productType,caption,ownerUsername,ownerFullName,ownerId,videoPlayCount,likesCount,commentsCount,sharesCount,timestamp,videoDuration,transcript,error',
  'clockworks~tiktok-scraper': 'id,text,createTimeISO,webVideoUrl,playCount,diggCount,commentCount,shareCount,authorMeta,videoMeta,searchQuery,searchHashtag,error',
}

export type JobPlan = { actor: Actor; input: Record<string, unknown>; items: number; minutes?: number }

export const SEARCH_RESULTS_PER_TERM = 20
export const SAMPLE_PER_CREATOR = 12

/**
 * What to start for one kind of work on one platform. For `transcripts` the list holds post
 * addresses and `minutes` the transcript minutes to pay for at most.
 */
export function planJob(platform: 'instagram' | 'tiktok', kind: JobKind, list: string[], perTerm = SEARCH_RESULTS_PER_TERM, minutes = 0): JobPlan {
  if (platform === 'instagram') {
    switch (kind) {
      case 'transcripts':
        return { actor: ACTORS.instagramReels, input: { username: list, resultsLimit: 1, includeTranscript: true }, items: list.length, minutes }
      case 'hashtags':
        return { actor: ACTORS.instagramSearch, input: { hashtags: list, resultsType: 'reels', resultsLimit: perTerm }, items: list.length * perTerm }
      case 'keywords':
        return { actor: ACTORS.instagramSearch, input: { hashtags: list, keywordSearch: true, resultsType: 'reels', resultsLimit: perTerm }, items: list.length * perTerm }
      case 'remeasure':
        return { actor: ACTORS.instagramReels, input: { username: list, resultsLimit: 1 }, items: list.length }
      case 'baseline':
        return { actor: ACTORS.instagramReels, input: { username: list, resultsLimit: SAMPLE_PER_CREATOR, skipPinnedPosts: true }, items: list.length * SAMPLE_PER_CREATOR }
    }
  }
  switch (kind) {
    case 'transcripts':
      return { actor: ACTORS.tiktok, input: { postURLs: list, resultsPerPage: 1, downloadSubtitlesOptions: 'TRANSCRIBE_ALL_VIDEOS' }, items: list.length, minutes }
    case 'hashtags':
      return { actor: ACTORS.tiktok, input: { hashtags: list, resultsPerPage: perTerm }, items: list.length * perTerm }
    case 'keywords':
      return { actor: ACTORS.tiktok, input: { searchQueries: list, searchSection: '/video', resultsPerPage: perTerm }, items: list.length * perTerm }
    case 'remeasure':
      return { actor: ACTORS.tiktok, input: { postURLs: list, resultsPerPage: 1 }, items: list.length }
    case 'baseline':
      return {
        actor: ACTORS.tiktok,
        input: { profiles: list, resultsPerPage: SAMPLE_PER_CREATOR, profileSorting: 'latest', excludePinnedPosts: true },
        items: list.length * SAMPLE_PER_CREATOR,
      }
  }
}

function fail(status: number, body: string, what: string): never {
  const err = objectOf(objectOf(parseJson(body)).error)
  const type = textOf(err.type) ?? ''
  const message = `Apify ${what} answered ${status}${type ? ` (${type})` : ''}`
  if (status === 401 || status === 403) throw new SourceError(message, 'auth', status)
  if (status === 402) throw new SourceError(message, 'limit', status)
  if (status === 429) throw new SourceError(message, 'rate', status)
  if (status === 408 || status >= 500) throw new SourceError(message, 'unavailable', status)
  throw new SourceError(message, 'refused', status)
}

const auth = (token: string) => ({ authorization: `Bearer ${token}`, accept: 'application/json' })

export type StartedRun = { runId: string; datasetId: string | null }

/**
 * Starts an actor run without waiting for it. An `unavailable` error means the start may have
 * happened: the caller must treat its outcome as unknown and never start it again by itself.
 */
export async function startRun(http: HttpClient, token: string, plan: JobPlan, maxUsd: number, timeoutSecs: number): Promise<StartedRun> {
  const query = new URLSearchParams({ maxTotalChargeUsd: String(maxUsd), maxItems: String(Math.max(1, plan.items)), timeout: String(timeoutSecs) })
  const res = await send(
    http,
    { method: 'POST', url: `${APIFY_ORIGIN}/v2/acts/${plan.actor}/runs?${query}`, headers: { ...auth(token), 'content-type': 'application/json' }, body: JSON.stringify(plan.input), timeoutMs: 30_000 },
    'Apify',
  )
  if (res.status < 200 || res.status >= 300) fail(res.status, res.body, 'start')
  const data = objectOf(objectOf(parseJson(res.body)).data)
  const runId = textOf(data.id)
  if (!runId) throw new SourceError('Apify start answered without a run id', 'unavailable', res.status)
  return { runId, datasetId: textOf(data.defaultDatasetId) }
}

/** `running` covers every state that is not final (READY, RUNNING, TIMING-OUT, ABORTING): its usage may still grow. */
export type RunState = { status: 'running' | 'succeeded' | 'failed'; datasetId: string | null; usageUsd: number | null }

const ENDED_BADLY = new Set(['FAILED', 'TIMED-OUT', 'ABORTED'])

function stateOf(body: string): RunState {
  const data = objectOf(objectOf(parseJson(body)).data)
  const status = textOf(data.status) ?? ''
  return {
    status: status === 'SUCCEEDED' ? 'succeeded' : ENDED_BADLY.has(status) ? 'failed' : 'running',
    datasetId: textOf(data.defaultDatasetId),
    usageUsd: numberOf(data.usageTotalUsd),
  }
}

export async function runState(http: HttpClient, token: string, runId: string): Promise<RunState> {
  const res = await send(http, { method: 'GET', url: `${APIFY_ORIGIN}/v2/actor-runs/${encodeURIComponent(runId)}`, headers: auth(token), timeoutMs: 20_000 }, 'Apify')
  if (res.status < 200 || res.status >= 300) fail(res.status, res.body, 'run')
  return stateOf(res.body)
}

/** Aborts a run. The answer is the run as Apify then sees it: often still ABORTING, so not yet final. */
export async function abortRun(http: HttpClient, token: string, runId: string): Promise<RunState> {
  const res = await send(http, { method: 'POST', url: `${APIFY_ORIGIN}/v2/actor-runs/${encodeURIComponent(runId)}/abort`, headers: auth(token), timeoutMs: 20_000 }, 'Apify')
  if (res.status < 200 || res.status >= 300) fail(res.status, res.body, 'abort')
  return stateOf(res.body)
}

const RECORD_PREFIX = `${APIFY_ORIGIN}/v2/key-value-stores/`

/**
 * The text of a record an actor linked from its items (the TikTok transcript). Only a record of
 * Apify's key-value stores is read, with the workspace's token; any other address is left alone.
 */
export async function readRecord(http: HttpClient, token: string, url: string, max: number): Promise<string | null> {
  if (!url.startsWith(RECORD_PREFIX)) return null
  const res = await send(http, { method: 'GET', url, headers: { authorization: `Bearer ${token}`, accept: 'text/plain' }, timeoutMs: 20_000 }, 'Apify')
  if (res.status === 404) return null
  if (res.status < 200 || res.status >= 300) fail(res.status, res.body, 'record')
  const text = res.body.trim()
  return text ? text.slice(0, max) : null
}

/** Where the TikTok scraper linked a video's transcript, if it made one. */
export function transcriptLinkOf(raw: unknown): string | null {
  return textOf(objectOf(objectOf(raw).videoMeta).transcriptionLink)
}

/**
 * One page of a dataset. Offsets count every item (no `skipEmpty`), so a page shorter than
 * `limit` is the last one. An answer over 1 MB fails with `too_large`; the caller halves the page.
 */
export async function readItems(http: HttpClient, token: string, actor: Actor, datasetId: string, offset: number, limit: number): Promise<unknown[]> {
  const query = new URLSearchParams({ format: 'json', skipHidden: 'true', offset: String(offset), limit: String(limit), fields: FIELDS[actor] })
  const res = await send(http, { method: 'GET', url: `${APIFY_ORIGIN}/v2/datasets/${encodeURIComponent(datasetId)}/items?${query}`, headers: auth(token), timeoutMs: 30_000 }, 'Apify')
  if (res.status < 200 || res.status >= 300) fail(res.status, res.body, 'dataset')
  const body = parseJson(res.body)
  return Array.isArray(body) ? body : []
}

export const PAGE_SIZE = 50

export type Page = { offset: number; pageSize: number; skipped: number }

/**
 * Where a job's reading goes on: after a page of `read` items, or after an answer over 1 MB,
 * which halves the page down to a single item and then skips that item.
 */
export function pageAfter(page: Page, outcome: { read: number } | 'too_large'): Page & { done: boolean } {
  // A reading position, not a balance: the next page starts where this one ended.
  if (outcome === 'too_large') {
    if (page.pageSize > 1) return { ...page, pageSize: Math.floor(page.pageSize / 2), done: false }
    const past = page.offset + 1
    const tooLarge = page.skipped + 1
    return { offset: past, pageSize: 1, skipped: tooLarge, done: false }
  }
  const next = page.offset + outcome.read
  return { ...page, offset: next, done: outcome.read < page.pageSize }
}

/** The search term an item was found by, as the actor reports it. */
export function foundByOf(raw: unknown): string | null {
  const item = objectOf(raw)
  const tag = item.searchHashtag
  return textOf(item.searchTerm) ?? textOf(item.searchQuery) ?? textOf(tag) ?? textOf(objectOf(tag).name)
}

const count = (v: unknown): number | null => {
  const n = numberOf(v)
  return n !== null && n >= 0 ? n : null
}

export function mapInstagram(raw: unknown): FoundPost | null {
  const item = objectOf(raw)
  if (textOf(item.error)) return null
  const url = textOf(item.url)
  const code = textOf(item.shortCode) ?? (url ? /\/(?:reel|reels|p)\/([\w-]+)/.exec(url)?.[1] ?? null : null)
  if (!code) return null
  const isVideo = textOf(item.type) === 'Video' || textOf(item.productType) === 'clips' || item.videoPlayCount != null
  if (!isVideo) return null
  const user = textOf(item.ownerUsername)
  return {
    platform: 'instagram',
    externalId: code,
    url: url ?? `https://www.instagram.com/reel/${code}/`,
    caption: cut(textOf(item.caption), 6_000),
    transcript: textOf(item.transcript),
    durationSec: count(item.videoDuration),
    postedAt: textOf(item.timestamp),
    counts: { views: count(item.videoPlayCount), likes: count(item.likesCount), comments: count(item.commentsCount), shares: count(item.sharesCount) },
    creator: user ? { handle: user, name: textOf(item.ownerFullName), externalId: textOf(item.ownerId) ?? (numberOf(item.ownerId)?.toString() ?? null), profileUrl: `https://www.instagram.com/${user}/`, followers: null } : null,
  }
}

export function mapTiktok(raw: unknown): FoundPost | null {
  const item = objectOf(raw)
  if (textOf(item.error)) return null
  const id = textOf(item.id)
  if (!id) return null
  const author = objectOf(item.authorMeta)
  const video = objectOf(item.videoMeta)
  const handle = textOf(author.name)
  const created = textOf(item.createTimeISO)
  return {
    platform: 'tiktok',
    externalId: id,
    url: textOf(item.webVideoUrl) ?? `https://www.tiktok.com/@${handle ?? '_'}/video/${id}`,
    caption: cut(textOf(item.text), 6_000),
    transcript: null,
    durationSec: count(video.duration),
    postedAt: created,
    counts: { views: count(item.playCount), likes: count(item.diggCount), comments: count(item.commentCount), shares: count(item.shareCount) },
    creator: handle
      ? { handle, name: textOf(author.nickName), externalId: textOf(author.id), profileUrl: textOf(author.profileUrl) ?? `https://www.tiktok.com/@${handle}`, followers: count(author.fans) }
      : null,
  }
}

export function mapItem(platform: 'instagram' | 'tiktok', raw: unknown): FoundPost | null {
  return platform === 'instagram' ? mapInstagram(raw) : mapTiktok(raw)
}
