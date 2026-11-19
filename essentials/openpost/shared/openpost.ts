export const NETWORKS = ['linkedin', 'facebook', 'instagram', 'threads', 'x', 'bluesky', 'mastodon', 'tiktok', 'youtube', 'pinterest'] as const
export type Network = (typeof NETWORKS)[number]

export const KINDS = ['post', 'reel', 'story', 'video', 'short', 'pin'] as const
export type Kind = (typeof KINDS)[number]

export const PRIVACY = ['public', 'unlisted', 'private'] as const
export type Privacy = (typeof PRIVACY)[number]

export const VARIANT_STATES = ['draft', 'review', 'scheduled', 'publishing', 'published', 'failed', 'cancelled'] as const
export type VariantState = (typeof VARIANT_STATES)[number]

export const POST_STATES = ['draft', 'review', 'scheduled', 'publishing', 'published', 'partial', 'failed'] as const
export type PostState = (typeof POST_STATES)[number]

export const SCOPES = ['personal', 'workspace'] as const
export type Scope = (typeof SCOPES)[number]

/** Who a channel speaks as inside the account: the account itself, a Page, a company page or a board. */
export type IdentityKind = 'account' | 'pages' | 'instagram' | 'organizations' | 'boards'

export type NetworkSpec = {
  connector: string
  name: string
  kinds: readonly Kind[]
  maxText: number
  /** URLs count as this many characters (X). */
  urlLength?: number
  maxTitle?: number
  titleRequired?: boolean
  images: number
  videos: number
  mixed: boolean
  needsMedia: boolean
  maxImageMb: number
  maxVideoMb: number
  link?: boolean
  privacy?: boolean
  /** Fixed API origins; empty: the account's own server. */
  origins: readonly string[]
  identities: IdentityKind
}

export const SPECS: Record<Network, NetworkSpec> = {
  linkedin: { connector: 'linkedin', name: 'LinkedIn', kinds: ['post'], maxText: 3000, images: 20, videos: 1, mixed: false, needsMedia: false, maxImageMb: 8, maxVideoMb: 1024, origins: ['https://api.linkedin.com', 'https://www.linkedin.com'], identities: 'organizations' },
  facebook: { connector: 'meta', name: 'Facebook', kinds: ['post', 'reel', 'story'], maxText: 63206, images: 10, videos: 1, mixed: false, needsMedia: false, maxImageMb: 10, maxVideoMb: 250, origins: ['https://graph.facebook.com', 'https://rupload.facebook.com'], identities: 'pages' },
  instagram: { connector: 'meta', name: 'Instagram', kinds: ['post', 'reel', 'story'], maxText: 2200, images: 10, videos: 10, mixed: true, needsMedia: true, maxImageMb: 8, maxVideoMb: 300, origins: ['https://graph.facebook.com'], identities: 'instagram' },
  threads: { connector: 'threads', name: 'Threads', kinds: ['post'], maxText: 500, images: 20, videos: 20, mixed: true, needsMedia: false, maxImageMb: 8, maxVideoMb: 1024, origins: ['https://graph.threads.net'], identities: 'account' },
  x: { connector: 'x', name: 'X', kinds: ['post'], maxText: 280, urlLength: 23, images: 4, videos: 1, mixed: false, needsMedia: false, maxImageMb: 5, maxVideoMb: 512, origins: ['https://api.x.com'], identities: 'account' },
  bluesky: { connector: 'bluesky', name: 'Bluesky', kinds: ['post'], maxText: 300, images: 4, videos: 0, mixed: false, needsMedia: false, maxImageMb: 1, maxVideoMb: 0, origins: [], identities: 'account' },
  mastodon: { connector: 'mastodon', name: 'Mastodon', kinds: ['post'], maxText: 500, images: 4, videos: 1, mixed: false, needsMedia: false, maxImageMb: 16, maxVideoMb: 99, origins: [], identities: 'account' },
  tiktok: { connector: 'tiktok', name: 'TikTok', kinds: ['video'], maxText: 2200, images: 0, videos: 1, mixed: false, needsMedia: true, maxImageMb: 0, maxVideoMb: 1024, privacy: true, origins: ['https://open.tiktokapis.com', 'https://open-upload.tiktokapis.com'], identities: 'account' },
  youtube: { connector: 'youtube', name: 'YouTube', kinds: ['video', 'short'], maxText: 5000, maxTitle: 100, titleRequired: true, images: 0, videos: 1, mixed: false, needsMedia: true, maxImageMb: 0, maxVideoMb: 1024, privacy: true, origins: ['https://www.googleapis.com'], identities: 'account' },
  pinterest: { connector: 'pinterest', name: 'Pinterest', kinds: ['pin'], maxText: 500, maxTitle: 100, images: 1, videos: 1, mixed: false, needsMedia: true, maxImageMb: 20, maxVideoMb: 1024, link: true, origins: ['https://api.pinterest.com', 'https://pinterest-media-upload.s3-accelerate.amazonaws.com'], identities: 'boards' },
}

export const CONNECTORS = [...new Set(Object.values(SPECS).map((s) => s.connector))]

export type Slots = { days: number[]; times: string[] }
export type MediaRef = { id: string; name: string; size: number; contentType: string }

export type Channel = {
  id: string
  version: number
  name: string
  network: Network
  account: string
  scope: Scope
  addedBy: string
  subject: string | null
  target: string
  handle: string | null
  profileUrl: string | null
  origin: string | null
  slots: Slots | null
  timezone: string
  approval: boolean | null
  archived: boolean | null
}

export type Post = {
  id: string
  version: number
  text: string | null
  at: string | null
  state: PostState
  channels: string[]
  author: string
  reviewer: string | null
  reviewNote: string | null
  publishedAt: string | null
  viaAgent: boolean | null
  createdAt: string
  updatedAt: string
}

export type Variant = {
  id: string
  version: number
  post: string
  channel: string
  text: string | null
  kind: Kind
  title: string | null
  link: string | null
  privacy: Privacy | null
  state: VariantState
  step: unknown
  tries: number | null
  remoteId: string | null
  url: string | null
  error: string | null
  publishedAt: string | null
}

export type Media = { id: string; version: number; post: string; file: MediaRef; alt: string | null; position: number }

export type PostDetail = { post: Post; variants: Variant[]; media: Media[]; channels: Channel[] }

export type Identity = { id: string; name: string; handle?: string; url?: string; subject?: string }
export type AccountOption = { id: string; label: string; scope: Scope; origins: string[]; identities: Identity[] | null; error?: string }
export type OriginState = { origin: string; status: 'pending' | 'approved' | 'rejected' | 'missing' }
export type ChannelOptions = { network: Network; accounts: AccountOption[]; origins: OriginState[] }

export type Problem = { code: ProblemCode; max?: number; name?: string }
export type ProblemCode =
  | 'empty'
  | 'tooLong'
  | 'needsMedia'
  | 'noImages'
  | 'noVideo'
  | 'tooManyImages'
  | 'tooManyVideos'
  | 'mixed'
  | 'oneVideo'
  | 'oneFile'
  | 'needsTitle'
  | 'titleTooLong'
  | 'fileTooLarge'
  | 'unsupportedType'
  | 'kind'

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/g

export function textLength(text: string, spec: Pick<NetworkSpec, 'urlLength'>): number {
  if (!spec.urlLength) return [...text].length
  const urls = text.match(URL_IN_TEXT) ?? []
  const rest = text.replace(URL_IN_TEXT, '')
  return [...rest].length + urls.length * spec.urlLength
}

type Typed = Pick<MediaRef, 'contentType'> | { file: Pick<MediaRef, 'contentType'> }
const typeOf = (m: Typed) => ('file' in m ? m.file.contentType : m.contentType)
export const isImage = (m: Typed) => typeOf(m).startsWith('image/')
export const isVideo = (m: Typed) => typeOf(m).startsWith('video/')

/** What keeps a variant from being published on its network, checked before it is scheduled and shown while writing. */
export function problems(network: Network, v: { kind: Kind; text: string; title?: string | null }, media: Pick<MediaRef, 'contentType' | 'size' | 'name'>[]): Problem[] {
  const spec = SPECS[network]
  const out: Problem[] = []
  if (!spec.kinds.includes(v.kind)) out.push({ code: 'kind' })
  const length = textLength(v.text, spec)
  if (length > spec.maxText) out.push({ code: 'tooLong', max: spec.maxText })
  if (!v.text.trim() && !media.length && v.kind === 'post') out.push({ code: 'empty' })
  const title = (v.title ?? '').trim()
  if (spec.titleRequired && !title) out.push({ code: 'needsTitle' })
  if (spec.maxTitle && [...title].length > spec.maxTitle) out.push({ code: 'titleTooLong', max: spec.maxTitle })
  const images = media.filter(isImage)
  const videos = media.filter(isVideo)
  for (const m of media) {
    if (!isImage(m) && !isVideo(m)) out.push({ code: 'unsupportedType', name: m.name })
    else if (isImage(m) && m.size > spec.maxImageMb * 1024 * 1024) out.push({ code: 'fileTooLarge', name: m.name, max: spec.maxImageMb })
    else if (isVideo(m) && m.size > spec.maxVideoMb * 1024 * 1024) out.push({ code: 'fileTooLarge', name: m.name, max: spec.maxVideoMb })
  }
  if (spec.needsMedia && !media.length) out.push({ code: 'needsMedia' })
  if (images.length && !spec.images) out.push({ code: 'noImages' })
  else if (images.length > spec.images) out.push({ code: 'tooManyImages', max: spec.images })
  if (videos.length && !spec.videos) out.push({ code: 'noVideo' })
  else if (videos.length > spec.videos) out.push({ code: 'tooManyVideos', max: spec.videos })
  if (images.length && videos.length && !spec.mixed) out.push({ code: 'mixed' })
  if (['reel', 'video', 'short'].includes(v.kind) && (videos.length !== 1 || images.length)) out.push({ code: 'oneVideo' })
  if ((v.kind === 'story' || v.kind === 'pin') && media.length !== 1) out.push({ code: 'oneFile' })
  return out
}

export function problemText(p: Problem): string {
  switch (p.code) {
    case 'empty': return 'The post has neither text nor media'
    case 'tooLong': return `The text is longer than ${p.max} characters`
    case 'needsMedia': return 'The network takes posts only with an image or a video'
    case 'noImages': return 'The network takes no images here'
    case 'noVideo': return 'The network takes no videos here'
    case 'tooManyImages': return `At most ${p.max} images`
    case 'tooManyVideos': return `At most ${p.max} videos`
    case 'mixed': return 'Images and videos cannot go in one post here'
    case 'oneVideo': return 'This kind of post takes exactly one video'
    case 'oneFile': return 'This kind of post takes exactly one image or video'
    case 'needsTitle': return 'A title is needed'
    case 'titleTooLong': return `The title is longer than ${p.max} characters`
    case 'fileTooLarge': return `${p.name} is larger than ${p.max} MB`
    case 'unsupportedType': return `${p.name} is neither an image nor a video`
    case 'kind': return 'The network does not take this kind of post'
  }
}

export function postState(states: VariantState[]): PostState {
  const live = states.filter((s) => s !== 'cancelled')
  if (!live.length) return 'draft'
  if (live.includes('publishing')) return 'publishing'
  if (live.includes('review')) return 'review'
  if (live.includes('scheduled')) return 'scheduled'
  const published = live.filter((s) => s === 'published').length
  const failed = live.filter((s) => s === 'failed').length
  if (published === live.length) return 'published'
  if (failed && published) return 'partial'
  if (failed) return 'failed'
  return 'draft'
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

export function validSlots(value: unknown): Slots | null {
  if (value === null || value === undefined) return null
  const v = value as Partial<Slots>
  if (!Array.isArray(v.days) || !Array.isArray(v.times)) return null
  const days = [...new Set(v.days)].filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6).sort()
  const times = [...new Set(v.times)].filter((t): t is string => typeof t === 'string' && TIME.test(t)).sort()
  if (days.length !== v.days.length || times.length !== v.times.length || times.length > 24) return null
  return { days, times }
}

export function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

type Parts = { year: number; month: number; day: number; hour: number; minute: number; weekday: number }

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

export function zonedParts(at: Date, timeZone: string): Parts {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return { year: Number(get('year')), month: Number(get('month')), day: Number(get('day')), hour: Number(get('hour')) % 24, minute: Number(get('minute')), weekday: WEEKDAYS[get('weekday')] ?? 0 }
}

/** The instant a wall-clock time has in `timeZone`. */
export function zonedTime(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  let guess = wall
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess), timeZone)
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
    if (shown === wall) break
    guess += wall - shown
  }
  return new Date(guess)
}

/** The first posting time of `slots` after `after` that is not in `taken` (ISO minutes), within 60 days. */
export function nextSlot(slots: Slots, timeZone: string, after: Date, taken: Set<string>): Date | null {
  if (!slots.days.length || !slots.times.length) return null
  const start = zonedParts(after, timeZone)
  for (let offset = 0; offset < 60; offset++) {
    const day = new Date(Date.UTC(start.year, start.month - 1, start.day + offset))
    if (!slots.days.includes(day.getUTCDay())) continue
    for (const time of slots.times) {
      const [h, m] = time.split(':').map(Number) as [number, number]
      const at = zonedTime(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h, m, timeZone)
      if (at.getTime() <= after.getTime()) continue
      if (taken.has(minuteKey(at))) continue
      return at
    }
  }
  return null
}

export const minuteKey = (at: Date | string) => new Date(at).toISOString().slice(0, 16)

export const originOf = (raw: string): string | null => {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' ? u.origin : null
  } catch {
    return null
  }
}

/** The API origins a channel's requests go to. */
export function channelOrigins(network: Network, origin: string | null): string[] {
  const fixed = SPECS[network].origins
  return fixed.length ? [...fixed] : origin ? [origin] : []
}
