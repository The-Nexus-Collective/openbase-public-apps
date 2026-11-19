import type { ConnectorsClient, HttpClient, HttpFileBody } from '@openbase/app-sdk/server'
import { isVideo, SPECS, type Channel, type Identity, type Media, type Network, type Privacy, type Variant } from '../shared/openpost'

/**
 * Publishing on each network through its own API. Every adapter is a step
 * machine: one run does a bounded amount of work (a few requests, at most
 * one large upload part) and either finishes or returns the step to resume
 * from, so a large video or a network that processes media for a while is
 * spread over several timer runs.
 */

export type Io = {
  env: string
  connectors: ConnectorsClient
  http: HttpClient
  files: { link(id: string): Promise<{ url: string }>; read(id: string): Promise<{ bytes: Uint8Array }> }
}

export type Target = { network: Network; account: string; subject?: string | null; origin?: string | null }

export type Job = {
  io: Io
  channel: Channel
  variant: Variant
  text: string
  media: Media[]
  step: Step | null
}

export type Step = Record<string, unknown>
export type Outcome = { done: { remoteId: string; url: string | null } } | { wait: number; step: Step }

/** Publishing cannot go on; the message is shown to people as it is. */
export class PublishError extends Error {}

/** The network asked to come back later (rate limit, still processing an upload part); nothing was created. */
export class RetryLater extends Error {
  constructor(readonly seconds: number, message: string) {
    super(message)
  }
}

const GRAPH = 'https://graph.facebook.com/v23.0'
const THREADS = 'https://graph.threads.net/v1.0'
const LINKEDIN = 'https://api.linkedin.com'
const LINKEDIN_HEADERS = { 'linkedin-version': '202510', 'x-restli-protocol-version': '2.0.0' }
const X = 'https://api.x.com/2'
const TIKTOK = 'https://open.tiktokapis.com/v2'
const YOUTUBE_UPLOAD = 'https://www.googleapis.com/upload/youtube/v3/videos'
const YOUTUBE = 'https://www.googleapis.com/youtube/v3'
const PINTEREST = 'https://api.pinterest.com/v5'
const MB = 1024 * 1024
const UPLOAD_TIMEOUT = 100_000

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type Req = {
  method?: Method
  url: string
  json?: unknown
  headers?: Record<string, string>
  file?: HttpFileBody
  timeoutMs?: number
  /** Statuses that are not errors although not 2xx, e.g. 308 of a resumable upload. */
  ok?: number[]
  /** A 5xx may be repeated: the request creates nothing on its own (an upload part, a status check). */
  repeatable?: boolean
  /** Without the account's credentials, through ctx.http (a storage address the network handed out). */
  plain?: boolean
}
type Res = { status: number; headers: Record<string, string>; data: unknown }

export function at(value: unknown, path: string): unknown {
  let v = value
  for (const key of path.split('.')) {
    if (v === null || typeof v !== 'object') return undefined
    v = (v as Record<string, unknown>)[key]
  }
  return v
}

export function str(value: unknown, path: string): string | null {
  const v = at(value, path)
  return typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null
}

function list(value: unknown, path: string): unknown[] {
  const v = at(value, path)
  return Array.isArray(v) ? v : []
}

function parse(body: string): unknown {
  try {
    return body ? JSON.parse(body) : null
  } catch {
    return null
  }
}

function errorMessage(data: unknown, body: string): string {
  const candidates = [
    str(data, 'error.error_user_msg'),
    str(data, 'error.message'),
    str(data, 'errors.0.message'),
    str(data, 'errors.0.detail'),
    str(data, 'detail'),
    str(data, 'message'),
    str(data, 'error_description'),
    str(data, 'error'),
    str(data, 'title'),
  ]
  const found = candidates.find((c) => c && c !== 'ok')
  return (found ?? body.replace(/\s+/g, ' ').trim()).slice(0, 300) || 'no details'
}

async function send(io: Io, target: Target, r: Req): Promise<Res> {
  const spec = SPECS[target.network]
  const headers: Record<string, string> = { ...(r.headers ?? {}) }
  let body: string | undefined
  if (r.json !== undefined) {
    body = JSON.stringify(r.json)
    headers['content-type'] = 'application/json'
  }
  const method = r.method ?? (body !== undefined || r.file ? 'POST' : 'GET')
  const answer = r.plain
    ? r.file
      ? await io.http.upload({ method: method === 'GET' || method === 'DELETE' ? 'POST' : method, url: r.url, headers, file: r.file, timeoutMs: r.timeoutMs ?? UPLOAD_TIMEOUT })
      : await io.http.fetch({ method, url: r.url, headers, ...(body !== undefined ? { body } : {}), ...(r.timeoutMs ? { timeoutMs: r.timeoutMs } : {}) })
    : await io.connectors.request({
      connector: spec.connector,
      account: target.account,
      ...(target.subject ? { subject: target.subject } : {}),
      method,
      url: r.url,
      headers,
      ...(body !== undefined ? { body } : {}),
      ...(r.file ? { file: r.file } : {}),
      timeoutMs: r.timeoutMs ?? (r.file ? UPLOAD_TIMEOUT : 25_000),
    })
  const data = parse(answer.body)
  if ((answer.status >= 200 && answer.status < 300) || r.ok?.includes(answer.status)) return { status: answer.status, headers: answer.headers, data }
  const message = `${spec.name} answered ${answer.status}: ${errorMessage(data, answer.body)}`
  if (answer.status === 429) throw new RetryLater(Number(answer.headers['retry-after']) || 60, message)
  if (answer.status >= 500 && r.repeatable) throw new RetryLater(30, message)
  throw new PublishError(message)
}

const done = (remoteId: string | null, url: string | null, network: Network): Outcome => {
  if (!remoteId) throw new PublishError(`${SPECS[network].name} did not say which post it created`)
  return { done: { remoteId, url } }
}

const targetOf = (c: Channel): Target => ({ network: c.network, account: c.account, subject: c.subject, origin: c.origin })

/** An address the network fetches the file from; Instagram and Threads take files only this way. */
async function publicLink(io: Io, file: string, network: Network): Promise<string> {
  const link = (await io.files.link(file)).url
  if (link.startsWith('https://')) return link
  // The file storage of test environments signs no links; the scripted network never fetches them.
  if (io.env.startsWith('test-')) return `https://files.example.com/${link}`
  throw new PublishError(`${SPECS[network].name} fetches images and videos from a public address, and this workspace's file storage gives none`)
}

function base64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(out)
}

// ---------------------------------------------------------------------------
// Who a channel can speak as
// ---------------------------------------------------------------------------

export async function identities(io: Io, network: Network, account: { id: string; origins: string[] }): Promise<Identity[]> {
  const t: Target = { network, account: account.id, origin: account.origins[0] ?? null }
  const get = (url: string, headers?: Record<string, string>) => send(io, t, { url, ...(headers ? { headers } : {}) }).then((r) => r.data)
  switch (network) {
    case 'linkedin': {
      const me = await get('https://api.linkedin.com/v2/userinfo')
      const sub = str(me, 'sub')
      const out: Identity[] = sub ? [{ id: `urn:li:person:${sub}`, name: str(me, 'name') ?? 'LinkedIn' }] : []
      const acls = await get(`${LINKEDIN}/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED`, LINKEDIN_HEADERS).catch(() => null)
      for (const e of list(acls, 'elements').slice(0, 50)) {
        const urn = str(e, 'organization')
        if (!urn) continue
        const org = await get(`${LINKEDIN}/rest/organizations/${encodeURIComponent(urn.split(':').pop() ?? '')}`, LINKEDIN_HEADERS).catch(() => null)
        const vanity = str(org, 'vanityName')
        out.push({ id: urn, name: str(org, 'localizedName') ?? urn, ...(vanity ? { url: `https://www.linkedin.com/company/${vanity}` } : {}) })
      }
      return out
    }
    case 'facebook': {
      const pages = await get(`${GRAPH}/me/accounts?fields=id,name,link&limit=100`)
      return list(pages, 'data').flatMap((p) => {
        const id = str(p, 'id')
        return id ? [{ id, name: str(p, 'name') ?? id, subject: id, url: str(p, 'link') ?? `https://www.facebook.com/${id}` }] : []
      })
    }
    case 'instagram': {
      const pages = await get(`${GRAPH}/me/accounts?fields=id,name,instagram_business_account{id,username}&limit=100`)
      return list(pages, 'data').flatMap((p) => {
        const id = str(p, 'instagram_business_account.id')
        const username = str(p, 'instagram_business_account.username')
        return id ? [{ id, name: username ? `@${username}` : str(p, 'name') ?? id, subject: id, ...(username ? { handle: `@${username}`, url: `https://www.instagram.com/${username}` } : {}) }] : []
      })
    }
    case 'threads': {
      const me = await get(`${THREADS}/me?fields=id,username`)
      const id = str(me, 'id')
      const username = str(me, 'username')
      return id ? [{ id, name: username ? `@${username}` : id, ...(username ? { handle: `@${username}`, url: `https://www.threads.net/@${username}` } : {}) }] : []
    }
    case 'x': {
      const me = await get(`${X}/users/me`)
      const id = str(me, 'data.id')
      const username = str(me, 'data.username')
      return id ? [{ id, name: str(me, 'data.name') ?? id, ...(username ? { handle: `@${username}`, url: `https://x.com/${username}` } : {}) }] : []
    }
    case 'bluesky': {
      const session = await get(`${t.origin}/xrpc/com.atproto.server.getSession`)
      const did = str(session, 'did')
      const handle = str(session, 'handle')
      return did ? [{ id: did, name: handle ? `@${handle}` : did, ...(handle ? { handle: `@${handle}`, url: `https://bsky.app/profile/${handle}` } : {}) }] : []
    }
    case 'mastodon': {
      const me = await get(`${t.origin}/api/v1/accounts/verify_credentials`)
      const id = str(me, 'id')
      const acct = str(me, 'acct')
      const url = str(me, 'url')
      return id ? [{ id, name: str(me, 'display_name') || (acct ? `@${acct}` : id), ...(acct ? { handle: `@${acct}` } : {}), ...(url ? { url } : {}) }] : []
    }
    case 'tiktok': {
      const me = await get(`${TIKTOK}/user/info/?fields=open_id,username,display_name`)
      const id = str(me, 'data.user.open_id')
      const username = str(me, 'data.user.username')
      return id ? [{ id, name: str(me, 'data.user.display_name') ?? username ?? id, ...(username ? { handle: `@${username}`, url: `https://www.tiktok.com/@${username}` } : {}) }] : []
    }
    case 'youtube': {
      const mine = await get(`${YOUTUBE}/channels?part=snippet&mine=true`)
      return list(mine, 'items').flatMap((c) => {
        const id = str(c, 'id')
        const custom = str(c, 'snippet.customUrl')
        return id ? [{ id, name: str(c, 'snippet.title') ?? id, ...(custom ? { handle: custom } : {}), url: `https://www.youtube.com/channel/${id}` }] : []
      })
    }
    case 'pinterest': {
      const user = await get(`${PINTEREST}/user_account`).catch(() => null)
      const username = str(user, 'username')
      const boards = await get(`${PINTEREST}/boards?page_size=100`)
      return list(boards, 'items').flatMap((b) => {
        const id = str(b, 'id')
        return id ? [{ id, name: str(b, 'name') ?? id, ...(username ? { handle: `@${username}`, url: `https://www.pinterest.com/${username}/` } : {}) }] : []
      })
    }
  }
}

// ---------------------------------------------------------------------------
// Publishing
// ---------------------------------------------------------------------------

export function publish(job: Job): Promise<Outcome> {
  switch (job.channel.network) {
    case 'mastodon': return mastodon(job)
    case 'bluesky': return bluesky(job)
    case 'x': return x(job)
    case 'linkedin': return linkedin(job)
    case 'facebook': return facebook(job)
    case 'instagram': return containers(job, INSTAGRAM)
    case 'threads': return containers(job, THREADS_FLOW)
    case 'tiktok': return tiktok(job)
    case 'youtube': return youtube(job)
    case 'pinterest': return pinterest(job)
  }
}

const call = (job: Job, r: Req) => send(job.io, targetOf(job.channel), r)

async function mastodon(job: Job): Promise<Outcome> {
  const o = job.channel.origin
  if (!o) throw new PublishError('The channel has no Mastodon server')
  const step = (job.step ?? {}) as { media?: string[]; pending?: string[] }
  let ids = step.media
  if (!ids) {
    ids = []
    const pending: string[] = []
    for (const m of job.media) {
      const r = await call(job, { url: `${o}/api/v2/media`, file: { id: m.file.id, form: { field: 'file', fields: m.alt ? { description: m.alt } : {} } } })
      const id = str(r.data, 'id')
      if (!id) throw new PublishError('Mastodon did not return the id of an uploaded file')
      ids.push(id)
      if (r.status === 202 || !str(r.data, 'url')) pending.push(id)
    }
    if (pending.length) return { wait: 5, step: { media: ids, pending } }
  } else if (step.pending?.length) {
    const still: string[] = []
    for (const id of step.pending) {
      const r = await call(job, { url: `${o}/api/v1/media/${encodeURIComponent(id)}`, ok: [206], repeatable: true })
      if (r.status === 206 || !str(r.data, 'url')) still.push(id)
    }
    if (still.length) return { wait: 5, step: { media: ids, pending: still } }
  }
  const r = await call(job, { url: `${o}/api/v1/statuses`, headers: { 'idempotency-key': job.variant.id }, json: { status: job.text, media_ids: ids, visibility: 'public' } })
  return done(str(r.data, 'id'), str(r.data, 'url'), 'mastodon')
}

export function blueskyFacets(text: string): unknown[] {
  const enc = new TextEncoder()
  const bytes = (s: string) => enc.encode(s).length
  const out: unknown[] = []
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    const uri = m[0].replace(/[.,;:!?)\]]+$/, '')
    const start = bytes(text.slice(0, m.index))
    out.push({ index: { byteStart: start, byteEnd: start + bytes(uri) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri }] })
  }
  for (const m of text.matchAll(/(^|\s)#([^\s#.,;:!?()[\]{}"']{1,64})/gu)) {
    const start = bytes(text.slice(0, (m.index ?? 0) + m[1]!.length))
    const tag = m[2]!
    if (/^\d+$/.test(tag)) continue
    out.push({ index: { byteStart: start, byteEnd: start + bytes(`#${tag}`) }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag }] })
  }
  return out
}

async function bluesky(job: Job): Promise<Outcome> {
  const o = job.channel.origin
  if (!o) throw new PublishError('The channel has no Bluesky server')
  const images: unknown[] = []
  for (const m of job.media) {
    const r = await call(job, { url: `${o}/xrpc/com.atproto.repo.uploadBlob`, headers: { 'content-type': m.file.contentType }, file: { id: m.file.id } })
    const blob = at(r.data, 'blob')
    if (!blob) throw new PublishError('Bluesky did not return the uploaded image')
    images.push({ alt: m.alt ?? '', image: blob })
  }
  const facets = blueskyFacets(job.text)
  const record = {
    $type: 'app.bsky.feed.post',
    text: job.text,
    createdAt: new Date().toISOString(),
    ...(facets.length ? { facets } : {}),
    ...(images.length ? { embed: { $type: 'app.bsky.embed.images', images } } : {}),
  }
  const r = await call(job, { url: `${o}/xrpc/com.atproto.repo.createRecord`, json: { repo: job.channel.target, collection: 'app.bsky.feed.post', record } })
  const uri = str(r.data, 'uri')
  const key = uri?.split('/').pop()
  const profile = job.channel.handle?.replace(/^@/, '') ?? job.channel.target
  return done(uri, key ? `https://bsky.app/profile/${profile}/post/${key}` : null, 'bluesky')
}

const X_CHUNK = 4 * MB
const X_CHUNKS_PER_RUN = 8

async function x(job: Job): Promise<Outcome> {
  const step = (job.step ?? {}) as { media?: string[]; video?: { id: string; next: number; finalized?: boolean } }
  const video = job.media.find(isVideo)
  let media = step.media ?? []
  if (video) {
    const v = step.video ?? { id: '', next: 0 }
    if (!v.id) {
      const r = await call(job, { url: `${X}/media/upload/initialize`, json: { media_type: video.file.contentType, total_bytes: video.file.size, media_category: 'tweet_video' } })
      v.id = str(r.data, 'data.id') ?? ''
      if (!v.id) throw new PublishError('X did not return the id of the upload')
    }
    const parts = Math.ceil(video.file.size / X_CHUNK)
    if (v.next < parts) {
      for (let n = 0; n < X_CHUNKS_PER_RUN && v.next < parts; n++, v.next++) {
        const start = v.next * X_CHUNK
        const end = Math.min(video.file.size, start + X_CHUNK)
        await call(job, { url: `${X}/media/upload/${v.id}/append`, file: { id: video.file.id, range: { start, end }, form: { field: 'media', fields: { segment_index: String(v.next) } } }, repeatable: true })
      }
      return { wait: 0, step: { video: v } }
    }
    if (!v.finalized) {
      const r = await call(job, { method: 'POST', url: `${X}/media/upload/${v.id}/finalize` })
      v.finalized = true
      const state = str(r.data, 'data.processing_info.state')
      if (state && state !== 'succeeded') return { wait: Number(at(r.data, 'data.processing_info.check_after_secs')) || 5, step: { video: v } }
    } else {
      const r = await call(job, { url: `${X}/media/upload?media_id=${v.id}&command=STATUS`, repeatable: true })
      const state = str(r.data, 'data.processing_info.state')
      if (state === 'failed') throw new PublishError(`X could not process the video: ${str(r.data, 'data.processing_info.error.message') ?? 'no details'}`)
      if (state && state !== 'succeeded') return { wait: Number(at(r.data, 'data.processing_info.check_after_secs')) || 5, step: { video: v } }
    }
    media = [v.id]
  } else if (!step.media) {
    for (const m of job.media) {
      const r = await call(job, { url: `${X}/media/upload`, file: { id: m.file.id, form: { field: 'media', fields: { media_category: 'tweet_image' } } } })
      const id = str(r.data, 'data.id')
      if (!id) throw new PublishError('X did not return the id of an uploaded image')
      media.push(id)
    }
  }
  const r = await call(job, { url: `${X}/tweets`, json: { text: job.text, ...(media.length ? { media: { media_ids: media } } : {}) } })
  const id = str(r.data, 'data.id')
  const handle = job.channel.handle?.replace(/^@/, '')
  return done(id, id ? (handle ? `https://x.com/${handle}/status/${id}` : `https://x.com/i/web/status/${id}`) : null, 'x')
}

/** LinkedIn's "little text": reserved characters escaped, hashtags kept as hashtags. */
export function linkedinCommentary(text: string): string {
  const escape = (s: string) => s.replace(/[\\|{}@[\]()<>#*_~]/g, (c) => `\\${c}`)
  let out = ''
  let last = 0
  for (const m of text.matchAll(/(^|\s)#([\p{L}\p{N}_]{1,100})/gu)) {
    const start = (m.index ?? 0) + m[1]!.length
    out += escape(text.slice(last, start)) + `{hashtag|\\#|${escape(m[2]!)}}`
    last = start + 1 + m[2]!.length
  }
  return out + escape(text.slice(last))
}

const LINKEDIN_PARTS_PER_RUN = 6

async function linkedin(job: Job): Promise<Outcome> {
  const author = job.channel.target
  const step = (job.step ?? {}) as {
    images?: string[]
    video?: { urn: string; token: string; parts: { url: string; first: number; last: number }[]; next: number; etags: string[]; finalized?: boolean }
  }
  const h = LINKEDIN_HEADERS
  const video = job.media.find(isVideo)
  let content: unknown
  if (video) {
    let v = step.video
    if (!v) {
      const r = await call(job, { url: `${LINKEDIN}/rest/videos?action=initializeUpload`, headers: h, json: { initializeUploadRequest: { owner: author, fileSizeBytes: video.file.size, uploadCaptions: false, uploadThumbnail: false } } })
      const parts = list(r.data, 'value.uploadInstructions').map((p) => ({ url: str(p, 'uploadUrl') ?? '', first: Number(at(p, 'firstByte')), last: Number(at(p, 'lastByte')) }))
      v = { urn: str(r.data, 'value.video') ?? '', token: str(r.data, 'value.uploadToken') ?? '', parts, next: 0, etags: [] }
      if (!v.urn || !parts.length || parts.some((p) => !p.url)) throw new PublishError('LinkedIn did not say where the video goes')
    }
    if (v.next < v.parts.length) {
      for (let n = 0; n < LINKEDIN_PARTS_PER_RUN && v.next < v.parts.length; n++, v.next++) {
        const part = v.parts[v.next]!
        const r = await call(job, { method: 'PUT', url: part.url, headers: { 'content-type': 'application/octet-stream' }, file: { id: video.file.id, range: { start: part.first, end: part.last + 1 } }, repeatable: true })
        v.etags.push(r.headers.etag ?? '')
      }
      return { wait: 0, step: { video: v } }
    }
    if (!v.finalized) {
      await call(job, { url: `${LINKEDIN}/rest/videos?action=finalizeUpload`, headers: h, json: { finalizeUploadRequest: { video: v.urn, uploadToken: v.token, uploadedPartIds: v.etags } } })
      v.finalized = true
      return { wait: 10, step: { video: v } }
    }
    const r = await call(job, { url: `${LINKEDIN}/rest/videos/${encodeURIComponent(v.urn)}`, headers: h, repeatable: true })
    const status = str(r.data, 'status')
    if (status === 'PROCESSING_FAILED') throw new PublishError('LinkedIn could not process the video')
    if (status !== 'AVAILABLE') return { wait: 15, step: { video: v } }
    content = { media: { id: v.urn } }
  } else if (job.media.length) {
    const images = step.images ?? []
    for (const m of job.media.slice(images.length)) {
      const r = await call(job, { url: `${LINKEDIN}/rest/images?action=initializeUpload`, headers: h, json: { initializeUploadRequest: { owner: author } } })
      const url = str(r.data, 'value.uploadUrl')
      const image = str(r.data, 'value.image')
      if (!url || !image) throw new PublishError('LinkedIn did not say where the image goes')
      await call(job, { method: 'PUT', url, headers: { 'content-type': m.file.contentType }, file: { id: m.file.id }, repeatable: true })
      images.push(image)
    }
    const alt = (i: number) => job.media[i]?.alt ?? ''
    content = images.length === 1
      ? { media: { id: images[0], ...(alt(0) ? { altText: alt(0) } : {}) } }
      : { multiImage: { images: images.map((id, i) => ({ id, ...(alt(i) ? { altText: alt(i) } : {}) })) } }
  }
  const r = await call(job, {
    url: `${LINKEDIN}/rest/posts`,
    headers: h,
    json: {
      author,
      commentary: linkedinCommentary(job.text),
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
      ...(content ? { content } : {}),
    },
  })
  const urn = r.headers['x-restli-id'] ?? str(r.data, 'id')
  return done(urn, urn ? `https://www.linkedin.com/feed/update/${urn}` : null, 'linkedin')
}

async function facebookUpload(job: Job, page: string, m: Media): Promise<string> {
  const r = await call(job, { url: `${GRAPH}/${page}/photos`, file: { id: m.file.id, form: { field: 'source', fields: { published: 'false', ...(m.alt ? { alt_text_custom: m.alt } : {}) } } } })
  const id = str(r.data, 'id')
  if (!id) throw new PublishError('Facebook did not return the id of an uploaded photo')
  return id
}

async function facebookVideo(job: Job, page: string, path: 'video_reels' | 'video_stories', m: Media, finish: Record<string, string>): Promise<string> {
  const started = await call(job, { url: `${GRAPH}/${page}/${path}`, json: { upload_phase: 'start' } })
  const id = str(started.data, 'video_id')
  if (!id) throw new PublishError('Facebook did not return the id of the video')
  await call(job, { url: `https://rupload.facebook.com/video-upload/v23.0/${id}`, headers: { offset: '0', file_size: String(m.file.size) }, file: { id: m.file.id } })
  const finished = await call(job, { url: `${GRAPH}/${page}/${path}`, json: { upload_phase: 'finish', video_id: id, ...finish } })
  return str(finished.data, 'post_id') ?? id
}

async function facebook(job: Job): Promise<Outcome> {
  const page = job.channel.target
  const kind = job.variant.kind
  const video = job.media.find(isVideo)
  if (kind === 'reel') {
    if (!video) throw new PublishError('A reel needs a video')
    const id = await facebookVideo(job, page, 'video_reels', video, { video_state: 'PUBLISHED', description: job.text })
    return done(id, `https://www.facebook.com/reel/${id}`, 'facebook')
  }
  if (kind === 'story') {
    const m = job.media[0]
    if (!m) throw new PublishError('A story needs an image or a video')
    if (isVideo(m)) {
      const id = await facebookVideo(job, page, 'video_stories', m, {})
      return done(id, `https://www.facebook.com/stories/${page}`, 'facebook')
    }
    const photo = await facebookUpload(job, page, m)
    const r = await call(job, { url: `${GRAPH}/${page}/photo_stories`, json: { photo_id: photo } })
    return done(str(r.data, 'post_id') ?? photo, `https://www.facebook.com/stories/${page}`, 'facebook')
  }
  if (video) {
    const r = await call(job, { url: `${GRAPH}/${page}/videos`, file: { id: video.file.id, form: { field: 'source', fields: { description: job.text } } } })
    const id = str(r.data, 'id')
    return done(id, id ? `https://www.facebook.com/${page}/videos/${id}` : null, 'facebook')
  }
  const photos: string[] = []
  for (const m of job.media) photos.push(await facebookUpload(job, page, m))
  const r = await call(job, { url: `${GRAPH}/${page}/feed`, json: { message: job.text, ...(photos.length ? { attached_media: photos.map((id) => ({ media_fbid: id })) } : {}) } })
  const id = str(r.data, 'id')
  return done(id, id ? `https://www.facebook.com/${id}` : null, 'facebook')
}

/** Instagram and Threads: containers made from public file addresses, checked until processed, then published. */
type Flow = {
  network: 'instagram' | 'threads'
  base: string
  user: (job: Job) => string
  caption: 'caption' | 'text'
  status: 'status_code' | 'status'
  item: (job: Job, m: Media, url: string, carousel: boolean) => Record<string, unknown>
  text: (job: Job) => Record<string, unknown> | null
  publish: string
}

const INSTAGRAM: Flow = {
  network: 'instagram',
  base: GRAPH,
  user: (job) => job.channel.target,
  caption: 'caption',
  status: 'status_code',
  item: (job, m, url, carousel) => {
    const kind = job.variant.kind
    if (kind === 'story') return isVideo(m) ? { media_type: 'STORIES', video_url: url } : { media_type: 'STORIES', image_url: url }
    if (carousel) return isVideo(m) ? { media_type: 'VIDEO', video_url: url, is_carousel_item: true } : { image_url: url, is_carousel_item: true }
    if (isVideo(m)) return { media_type: 'REELS', video_url: url, share_to_feed: true }
    return { image_url: url, ...(m.alt ? { alt_text: m.alt } : {}) }
  },
  text: () => null,
  publish: 'media_publish',
}

const THREADS_FLOW: Flow = {
  network: 'threads',
  base: THREADS,
  user: () => 'me',
  caption: 'text',
  status: 'status',
  item: (_job, m, url, carousel) => ({ media_type: isVideo(m) ? 'VIDEO' : 'IMAGE', [isVideo(m) ? 'video_url' : 'image_url']: url, ...(carousel ? { is_carousel_item: true } : {}), ...(m.alt && !isVideo(m) ? { alt_text: m.alt } : {}) }),
  text: (job) => ({ media_type: 'TEXT', text: job.text }),
  publish: 'threads_publish',
}

async function containers(job: Job, flow: Flow): Promise<Outcome> {
  const name = SPECS[flow.network].name
  const user = flow.user(job)
  const step = (job.step ?? {}) as { items?: string[]; parent?: string }
  const carousel = job.media.length > 1 && job.variant.kind === 'post'
  const create = async (fields: Record<string, unknown>) => {
    const r = await call(job, { url: `${flow.base}/${user}/${flow.network === 'threads' ? 'threads' : 'media'}`, json: fields })
    const id = str(r.data, 'id')
    if (!id) throw new PublishError(`${name} did not return the id of the container`)
    return id
  }
  const caption = job.variant.kind === 'story' || !job.text ? {} : { [flow.caption]: job.text }
  const ready = async (id: string) => {
    const r = await call(job, { url: `${flow.base}/${id}?fields=${flow.status},error_message`, repeatable: true })
    const status = str(r.data, flow.status)
    if (status === 'ERROR' || status === 'EXPIRED') throw new PublishError(`${name} could not process the media: ${str(r.data, 'error_message') ?? status}`)
    return !status || status === 'FINISHED' || status === 'PUBLISHED'
  }
  if (!step.items) {
    const items: string[] = []
    if (!job.media.length) {
      const text = flow.text(job)
      if (!text) throw new PublishError(`${name} needs an image or a video`)
      items.push(await create(text))
    }
    for (const m of job.media) {
      const url = await publicLink(job.io, m.file.id, flow.network)
      items.push(await create({ ...flow.item(job, m, url, carousel), ...(carousel ? {} : caption) }))
    }
    return { wait: job.media.some(isVideo) ? 15 : 3, step: { items } }
  }
  for (const id of step.items) if (!(await ready(id))) return { wait: 15, step }
  let container = step.items[0]!
  if (carousel) {
    if (!step.parent) {
      const parent = await create({ media_type: 'CAROUSEL', children: step.items.join(','), ...caption })
      return { wait: 3, step: { ...step, parent } }
    }
    if (!(await ready(step.parent))) return { wait: 10, step }
    container = step.parent
  }
  const r = await call(job, { url: `${flow.base}/${user}/${flow.publish}`, json: { creation_id: container } })
  const id = str(r.data, 'id')
  if (!id) throw new PublishError(`${name} did not say which post it created`)
  const link = await call(job, { url: `${flow.base}/${id}?fields=permalink`, repeatable: true }).catch(() => null)
  return done(id, link ? str(link.data, 'permalink') : null, flow.network)
}

const TIKTOK_PRIVACY: Record<Privacy, string> = { public: 'PUBLIC_TO_EVERYONE', unlisted: 'FOLLOWER_OF_CREATOR', private: 'SELF_ONLY' }
const TIKTOK_CHUNKS_PER_RUN = 3

export function tiktokChunks(size: number): { chunk: number; count: number } {
  if (size <= 64 * MB) return { chunk: size, count: 1 }
  const chunk = 32 * MB
  return { chunk, count: Math.floor(size / chunk) }
}

async function tiktok(job: Job): Promise<Outcome> {
  const video = job.media.find(isVideo)
  if (!video) throw new PublishError('TikTok takes a video')
  const step = (job.step ?? {}) as { publish?: string; upload?: string; next?: number }
  const checked = async (r: Promise<Res>) => {
    const res = await r
    const code = str(res.data, 'error.code')
    if (code && code !== 'ok') throw new PublishError(`TikTok refused: ${str(res.data, 'error.message') ?? code}`)
    return res
  }
  const { chunk, count } = tiktokChunks(video.file.size)
  if (!step.publish) {
    const info = await checked(call(job, { url: `${TIKTOK}/post/publish/creator_info/query/`, json: {} }))
    const allowed = list(info.data, 'data.privacy_level_options').filter((o): o is string => typeof o === 'string')
    const wanted = TIKTOK_PRIVACY[job.variant.privacy ?? 'public']
    if (allowed.length && !allowed.includes(wanted)) throw new PublishError(`TikTok allows this account to post only as ${allowed.join(', ')}; choose another audience`)
    const r = await checked(call(job, {
      url: `${TIKTOK}/post/publish/video/init/`,
      json: {
        post_info: { title: job.text, privacy_level: wanted, disable_duet: false, disable_comment: false, disable_stitch: false },
        source_info: { source: 'FILE_UPLOAD', video_size: video.file.size, chunk_size: chunk, total_chunk_count: count },
      },
    }))
    const publish = str(r.data, 'data.publish_id')
    const upload = str(r.data, 'data.upload_url')
    if (!publish || !upload) throw new PublishError('TikTok did not say where the video goes')
    return { wait: 0, step: { publish, upload, next: 0 } }
  }
  let next = step.next ?? 0
  if (next < count) {
    for (let n = 0; n < TIKTOK_CHUNKS_PER_RUN && next < count; n++, next++) {
      const start = next * chunk
      const end = next === count - 1 ? video.file.size : start + chunk
      await call(job, { method: 'PUT', url: step.upload!, headers: { 'content-type': video.file.contentType, 'content-range': `bytes ${start}-${end - 1}/${video.file.size}` }, file: { id: video.file.id, range: { start, end } }, ok: [206], repeatable: true })
    }
    return { wait: next < count ? 0 : 10, step: { ...step, next } }
  }
  const r = await checked(call(job, { url: `${TIKTOK}/post/publish/status/fetch/`, json: { publish_id: step.publish }, repeatable: true }))
  const status = str(r.data, 'data.status')
  if (status === 'FAILED') throw new PublishError(`TikTok could not publish the video: ${str(r.data, 'data.fail_reason') ?? 'no details'}`)
  if (status !== 'PUBLISH_COMPLETE') return { wait: 15, step }
  const id = str(r.data, 'data.publicaly_available_post_id.0') ?? str(r.data, 'data.publicly_available_post_id.0')
  const handle = job.channel.handle?.replace(/^@/, '')
  return done(id ?? step.publish!, id && handle ? `https://www.tiktok.com/@${handle}/video/${id}` : null, 'tiktok')
}

const YOUTUBE_CHUNK = 32 * MB
const YOUTUBE_CHUNKS_PER_RUN = 2

async function youtube(job: Job): Promise<Outcome> {
  const video = job.media.find(isVideo)
  if (!video) throw new PublishError('YouTube takes a video')
  const step = (job.step ?? {}) as { upload?: string; offset?: number }
  if (!step.upload) {
    const r = await call(job, {
      url: `${YOUTUBE_UPLOAD}?uploadType=resumable&part=snippet,status`,
      headers: { 'x-upload-content-length': String(video.file.size), 'x-upload-content-type': video.file.contentType },
      json: {
        snippet: { title: job.variant.title ?? '', description: job.text, categoryId: '22' },
        status: { privacyStatus: job.variant.privacy ?? 'public', selfDeclaredMadeForKids: false },
      },
    })
    const upload = r.headers.location
    if (!upload) throw new PublishError('YouTube did not say where the video goes')
    return { wait: 0, step: { upload, offset: 0 } }
  }
  let offset = step.offset ?? 0
  for (let n = 0; n < YOUTUBE_CHUNKS_PER_RUN; n++) {
    const end = Math.min(video.file.size, offset + YOUTUBE_CHUNK)
    const r = await call(job, { method: 'PUT', url: step.upload, headers: { 'content-type': video.file.contentType, 'content-range': `bytes ${offset}-${end - 1}/${video.file.size}` }, file: { id: video.file.id, range: { start: offset, end } }, ok: [308], repeatable: true })
    if (r.status !== 308) {
      const id = str(r.data, 'id')
      return done(id, id ? (job.variant.kind === 'short' ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`) : null, 'youtube')
    }
    const range = /bytes=0-(\d+)/.exec(r.headers.range ?? '')
    offset = range ? Number(range[1]) + 1 : end
  }
  return { wait: 0, step: { ...step, offset } }
}

async function pinterest(job: Job): Promise<Outcome> {
  const m = job.media[0]
  if (!m) throw new PublishError('A pin needs an image or a video')
  const step = (job.step ?? {}) as { media?: string; uploaded?: boolean }
  let source: Record<string, unknown>
  if (isVideo(m)) {
    if (!step.media) {
      const r = await call(job, { url: `${PINTEREST}/media`, json: { media_type: 'video' } })
      const media = str(r.data, 'media_id')
      const upload = str(r.data, 'upload_url')
      const params = at(r.data, 'upload_parameters')
      if (!media || !upload) throw new PublishError('Pinterest did not say where the video goes')
      const fields = Object.fromEntries(Object.entries((params ?? {}) as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<string, string>
      await send(job.io, targetOf(job.channel), { url: upload, file: { id: m.file.id, form: { field: 'file', fields } }, plain: true })
      return { wait: 10, step: { media, uploaded: true } }
    }
    const r = await call(job, { url: `${PINTEREST}/media/${encodeURIComponent(step.media)}`, repeatable: true })
    const status = str(r.data, 'status')
    if (status === 'failed') throw new PublishError('Pinterest could not process the video')
    if (status !== 'succeeded') return { wait: 15, step }
    source = { source_type: 'video_id', media_id: step.media, cover_image_key_frame_time: 0 }
  } else {
    const link = (await job.io.files.link(m.file.id)).url
    source = link.startsWith('https://')
      ? { source_type: 'image_url', url: link }
      : { source_type: 'image_base64', content_type: m.file.contentType, data: base64((await job.io.files.read(m.file.id)).bytes) }
  }
  const r = await call(job, {
    url: `${PINTEREST}/pins`,
    json: {
      board_id: job.channel.target,
      ...(job.variant.title ? { title: job.variant.title } : {}),
      ...(job.text ? { description: job.text } : {}),
      ...(job.variant.link ? { link: job.variant.link } : {}),
      ...(m.alt ? { alt_text: m.alt.slice(0, 500) } : {}),
      media_source: source,
    },
  })
  const id = str(r.data, 'id')
  return done(id, id ? `https://www.pinterest.com/pin/${id}/` : null, 'pinterest')
}
