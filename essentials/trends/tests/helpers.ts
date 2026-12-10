import { createTestClient } from '@openbase/app-sdk/testing'
import { expect } from 'vitest'
import app from '../openbase.app'

export const admin = () => createTestClient(app, { as: 'admin' })
/** The admin's own agent, connected to the workspace for them. */
export const adminAgent = () => createTestClient(app, { as: 'admin', agent: 'agent' })
export const employee = () => createTestClient(app, { as: 'employee' })
export const manager = () => createTestClient(app, { as: 'manager' })
export type Client = ReturnType<typeof admin>

export const YT = 'https://www.googleapis.com'
export const APIFY = 'https://api.apify.com'
const API = `${YT}/youtube/v3`

let n = 0
export const unique = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++n}`

export type Failure = { status?: number; code?: string; message?: string }
export async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

export type Answer = { match: string; status?: number; headers?: Record<string, string>; body: string }
export const json = (match: string, body: unknown, status = 200): Answer => ({ match, status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

export const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()

export type Video = { id: string; channel: string; views?: number | null; title?: string; seconds?: number; hours?: number }
const video = (v: Video) => ({
  id: v.id,
  snippet: { title: v.title ?? `How we plan meals ${v.id}`, description: 'meal prep for the week', channelId: v.channel, channelTitle: `Channel ${v.channel}`, publishedAt: ago(v.hours ?? 30) },
  statistics: v.views === null ? {} : { viewCount: String(v.views ?? 1_000), likeCount: '10', commentCount: '2' },
  contentDetails: { duration: `PT${v.seconds ?? 40}S` },
})

// Each scripted YouTube answer matches the request's parameters, so a request with a wrong part,
// id list or filter finds no answer and the test notices it.
const ids = (list: string[]) => list.map(encodeURIComponent).join('%2C')
const SEARCH = `GET ${API}/search?part=id&type=video&videoDuration=short&order=viewCount&publishedAfter=`
const VIDEOS = (list: string[]) => `GET ${API}/videos?part=snippet%2Cstatistics%2CcontentDetails&id=${ids(list)}`

export const yt = {
  search: (found: string[]) => json(SEARCH, { items: found.map((videoId) => ({ id: { kind: 'youtube#video', videoId } })) }),
  /** videos.list answering for these videos, asked for in this order (or in `asked`). */
  videos: (list: Video[], asked?: string[]) => json(VIDEOS(asked ?? list.map((v) => v.id)), { items: list.map(video) }),
  videosRate: (asked: string[]) => json(VIDEOS(asked), { error: { code: 403, errors: [{ reason: 'rateLimitExceeded' }] } }, 403),
  channel: (id: string, subscribers: number | null, uploads = `UU${id}`) =>
    json(`GET ${API}/channels?part=snippet%2Cstatistics%2CcontentDetails&id=${ids([id])}`, {
      items: [{ id, snippet: { title: `Channel ${id}` }, statistics: subscribers === null ? { hiddenSubscriberCount: true } : { subscriberCount: String(subscribers) }, contentDetails: { relatedPlaylists: { uploads } } }],
    }),
  uploads: (found: string[], playlist?: string) =>
    json(`GET ${API}/playlistItems?part=contentDetails&playlistId=${playlist ?? ''}`, { items: found.map((videoId) => ({ contentDetails: { videoId } })) }),
  /** The three calls that measure one creator's usual views. */
  baseline: (channel: string, subscribers: number | null, sample: number[]) => [
    yt.channel(channel, subscribers),
    yt.uploads(
      sample.map((_, i) => `${channel}-s${i}`),
      `UU${channel}`,
    ),
    yt.videos(sample.map((views, i) => ({ id: `${channel}-s${i}`, channel, views }))),
  ],
  rate: () => json(SEARCH, { error: { code: 429, errors: [{ reason: 'rateLimitExceeded' }] } }, 429),
}

export const apify = {
  started: (actor: string, runId: string, datasetId = `ds-${runId}`) => json(`POST ${APIFY}/v2/acts/${actor}/runs?`, { data: { id: runId, status: 'READY', defaultDatasetId: datasetId } }, 201),
  noAnswer: (actor: string) => json(`POST ${APIFY}/v2/acts/${actor}/runs?`, { error: { type: 'gateway-timeout' } }, 504),
  run: (runId: string, status: string, usage: number | null = 0.05) => json(`GET ${APIFY}/v2/actor-runs/${runId}`, { data: { id: runId, status, defaultDatasetId: `ds-${runId}`, ...(usage === null ? {} : { usageTotalUsd: usage }) } }),
  items: (datasetId: string, items: unknown[]) => json(`GET ${APIFY}/v2/datasets/${datasetId}/items?`, items),
  abort: (runId: string, status: string, usage: number | null) =>
    json(`POST ${APIFY}/v2/actor-runs/${runId}/abort`, { data: { id: runId, status, defaultDatasetId: `ds-${runId}`, ...(usage === null ? {} : { usageTotalUsd: usage }) } }),
  /** A start that Apify refuses (here: an input it does not take), so nothing runs. */
  refused: (actor: string) => json(`POST ${APIFY}/v2/acts/${actor}/runs?`, { error: { type: 'invalid-input' } }, 400),
  record: (url: string, text: string) => ({ match: `GET ${url}`, status: 200, headers: { 'content-type': 'text/plain' }, body: text }),
}

export async function script(answers: Answer[]): Promise<void> {
  await admin().http.script(answers, { reset: true })
}

/** YouTube and Apify keys saved and approved, with generous limits unless given. */
export async function sources(opts: { youtube?: boolean; apify?: boolean; dailyUnits?: number; monthlyUsd?: number } = {}): Promise<void> {
  const adm = admin()
  await Promise.all([
    opts.youtube !== false &&
      adm.action('saveProvider', { provider: 'youtube', key: 'test-youtube-key', dailyUnits: opts.dailyUnits ?? 100_000 }).then(() => adm.http.decide(YT, 'approved')),
    opts.apify !== false &&
      adm.action('saveProvider', { provider: 'apify', key: 'test-apify-token', monthlyUsd: opts.monthlyUsd ?? 500 }).then(() => adm.http.decide(APIFY, 'approved')),
  ])
}

type TopicRow = { id: string; name: string; language: string; state: string }

/** A new active topic; every other topic is paused so runs of earlier tests do not follow it. */
export async function topic(input: Record<string, unknown> = {}): Promise<TopicRow> {
  const adm = admin()
  const active = (await adm.collection('topics').list({ where: { state: 'active' }, limit: 200 })) as unknown as TopicRow[]
  await Promise.all(active.map((t) => adm.action('saveTopic', { id: t.id, name: t.name, language: t.language, state: 'paused' })))
  return (await adm.action('saveTopic', { name: unique('Meal prep'), language: 'en', keywords: 'meal prep', platforms: ['youtube'], ideasPerRun: 0, ...input })) as TopicRow
}

export type RunRow = { id: string; topic: string; state: string; step: string; seq: number; lock?: string | null; note?: string | null; error?: string | null; tally?: Record<string, unknown>; started: string; providerUsd?: number | null }

export type JobRow = { id: string; key: string; kind: string; platform: string; state: string; polls?: number | null; costUsd?: number | null; detail?: unknown }
export async function jobsOf(runId: string): Promise<JobRow[]> {
  return (await admin().collection('jobs').list({ where: { run: runId }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 20 })) as unknown as JobRow[]
}

export type ChargeRow = { key: string; state: string; amount: number; actual?: number | null }
export async function chargesOf(runId: string): Promise<ChargeRow[]> {
  return (await admin().collection('charges').list({ where: { run: runId }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 20 })) as unknown as ChargeRow[]
}

/** Approves the revision the reviewer looks at, as the idea screen does. */
export async function approve(client: Client, idea: string): Promise<unknown> {
  const row = (await admin().collection('ideas').get(idea)) as unknown as { revision: number }
  return client.action('approveIdea', { idea, revision: row.revision })
}

export async function runsOf(topicId: string): Promise<RunRow[]> {
  return (await admin().collection('runs').list({ where: { topic: topicId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 20 })) as unknown as RunRow[]
}

export async function settle(): Promise<void> {
  const r = await admin().triggers.settle()
  expect(r.settled).toBe(true)
}

/** Runs the waiting step timer of the run now, as when its time comes. */
export async function nextStep(runId: string): Promise<void> {
  const [run] = (await admin().collection('runs').list({ where: { lock: 'active' }, limit: 1 })) as unknown as RunRow[]
  if (!run || run.id !== runId) return
  await admin().triggers.fire('step', `run:${run.id}:${run.seq}`)
  await settle()
}

export type PostRow = {
  id: string
  platform: string
  externalId: string
  views?: number | null
  measuredAt?: string | null
  transcript?: string | null
  creator?: string | null
  label?: string | null
  multiple?: number | null
  perFollower?: number | null
  viewsPerDay?: number | null
  risePerDay?: number | null
  source: string
  analysis?: Record<string, unknown> | null
  lastRun?: string | null
  shortsCandidate?: boolean | null
  url?: string | null
}

export async function postsOf(topicId: string): Promise<PostRow[]> {
  return (await admin().collection('posts').list({ where: { topic: topicId }, orderBy: { field: 'externalId', direction: 'asc' }, limit: 200 })) as unknown as PostRow[]
}

export type SnapshotRow = { id: string; run: string; views?: number | null; measuredAt: string }
export async function snapshotsOf(postId: string): Promise<SnapshotRow[]> {
  return (await admin().collection('snapshots').list({ where: { post: postId }, orderBy: { field: 'measuredAt', direction: 'desc' }, limit: 50 })) as unknown as SnapshotRow[]
}
