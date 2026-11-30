import type { HttpClient } from '@openbase/app-sdk/server'
import { isoSeconds } from '../shared/trends'
import { cut, parseJson, send, SourceError, type FoundPost } from './sources'
import { numberOf, objectOf, textOf, YOUTUBE_ORIGIN } from './util'

// YouTube Data API v3 (developers.google.com/youtube/v3/docs): search.list, videos.list,
// channels.list and playlistItems.list. The key goes in the X-Goog-Api-Key header, never in
// the address. Quota units per call, from the API's quota table.
export const YOUTUBE_UNITS = { search: 100, videos: 1, channels: 1, playlistItems: 1 } as const
const API = `${YOUTUBE_ORIGIN}/youtube/v3`
const MAX_IDS = 50

async function get(http: HttpClient, key: string, path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const query = new URLSearchParams(params).toString()
  const res = await send(http, { method: 'GET', url: `${API}/${path}?${query}`, headers: { 'x-goog-api-key': key, accept: 'application/json' }, timeoutMs: 20_000 }, 'YouTube')
  const body = objectOf(parseJson(res.body))
  if (res.status >= 200 && res.status < 300) return body
  const error = objectOf(body.error)
  const reasons = (Array.isArray(error.errors) ? error.errors : []).map((e) => textOf(objectOf(e).reason) ?? '').join(' ')
  const message = `YouTube answered ${res.status}${reasons ? ` (${reasons.trim()})` : ''}`
  if (/quotaExceeded|dailyLimitExceeded/.test(reasons)) throw new SourceError(message, 'limit', res.status)
  if (/rateLimitExceeded|userRateLimitExceeded/.test(reasons) || res.status === 429) throw new SourceError(message, 'rate', res.status)
  if (res.status === 400 && /keyInvalid|badRequest/.test(reasons)) throw new SourceError(message, reasons.includes('keyInvalid') ? 'auth' : 'provider', res.status)
  if (res.status === 401 || res.status === 403) throw new SourceError(message, 'auth', res.status)
  throw new SourceError(message, res.status >= 500 ? 'unavailable' : 'provider', res.status)
}

const items = (body: Record<string, unknown>): Record<string, unknown>[] => (Array.isArray(body.items) ? body.items.map(objectOf) : [])

/** search.list for short videos about `q`, most viewed first (100 units). */
export async function searchShorts(http: HttpClient, key: string, input: { q: string; publishedAfter: string; language: string; max: number }): Promise<string[]> {
  const body = await get(http, key, 'search', {
    part: 'id',
    type: 'video',
    videoDuration: 'short',
    order: 'viewCount',
    publishedAfter: input.publishedAfter,
    relevanceLanguage: input.language.slice(0, 2).toLowerCase(),
    q: input.q.slice(0, 200),
    maxResults: String(Math.max(1, Math.min(50, input.max))),
  })
  return items(body)
    .map((i) => textOf(objectOf(i.id).videoId))
    .filter((id): id is string => !!id)
}

export function mapVideo(raw: Record<string, unknown>): FoundPost | null {
  const id = textOf(raw.id)
  if (!id) return null
  const snippet = objectOf(raw.snippet)
  const stats = objectOf(raw.statistics)
  const channelId = textOf(snippet.channelId)
  const title = textOf(snippet.title) ?? ''
  const description = textOf(snippet.description) ?? ''
  return {
    platform: 'youtube',
    externalId: id,
    url: `https://www.youtube.com/shorts/${id}`,
    caption: cut([title, description].filter(Boolean).join('\n\n'), 6_000),
    transcript: null,
    durationSec: isoSeconds(textOf(objectOf(raw.contentDetails).duration)),
    postedAt: textOf(snippet.publishedAt),
    counts: { views: numberOf(stats.viewCount), likes: numberOf(stats.likeCount), comments: numberOf(stats.commentCount), shares: null },
    creator: channelId
      ? { handle: channelId, name: textOf(snippet.channelTitle), externalId: channelId, profileUrl: `https://www.youtube.com/channel/${channelId}`, followers: null }
      : null,
  }
}

/** videos.list for up to 50 ids (1 unit). Ids YouTube no longer has are left out. */
export async function videos(http: HttpClient, key: string, ids: string[]): Promise<FoundPost[]> {
  if (!ids.length) return []
  // `maxResults` is not supported together with `id`; up to 50 ids answer in one page.
  const body = await get(http, key, 'videos', { part: 'snippet,statistics,contentDetails', id: ids.slice(0, MAX_IDS).join(',') })
  return items(body)
    .map(mapVideo)
    .filter((p): p is FoundPost => !!p)
}

export type Channel = { id: string; name: string | null; handle: string | null; followers: number | null; uploads: string | null }

/** channels.list for up to 50 channel ids (1 unit): subscribers and the uploads playlist. */
export async function channels(http: HttpClient, key: string, ids: string[]): Promise<Channel[]> {
  if (!ids.length) return []
  const body = await get(http, key, 'channels', { part: 'snippet,statistics,contentDetails', id: ids.slice(0, MAX_IDS).join(',') })
  return items(body).flatMap((c) => {
    const id = textOf(c.id)
    if (!id) return []
    const stats = objectOf(c.statistics)
    const snippet = objectOf(c.snippet)
    return [
      {
        id,
        name: textOf(snippet.title),
        handle: textOf(snippet.customUrl),
        followers: stats.hiddenSubscriberCount === true ? null : numberOf(stats.subscriberCount),
        uploads: textOf(objectOf(objectOf(c.contentDetails).relatedPlaylists).uploads),
      },
    ]
  })
}

/** The newest video ids of an uploads playlist (1 unit), unfiltered: the sample for the creator's usual views. */
export async function latestUploads(http: HttpClient, key: string, playlistId: string, max: number): Promise<string[]> {
  const body = await get(http, key, 'playlistItems', { part: 'contentDetails', playlistId, maxResults: String(Math.max(1, Math.min(50, max))) })
  return items(body)
    .map((i) => textOf(objectOf(i.contentDetails).videoId))
    .filter((id): id is string => !!id)
}
