export const PLATFORMS = ['youtube', 'instagram', 'tiktok'] as const
export type Platform = (typeof PLATFORMS)[number]

export const PROVIDERS = ['youtube', 'apify'] as const
export type Provider = (typeof PROVIDERS)[number]

export const TOPIC_STATES = ['active', 'paused'] as const
export const POST_SOURCES = ['discovery', 'watch', 'seed'] as const
export type PostSource = (typeof POST_SOURCES)[number]
export const LABELS = ['none', 'rising', 'strong', 'viral'] as const
export type Label = (typeof LABELS)[number]
export const IDEA_KINDS = ['reel', 'short', 'post'] as const
export type IdeaKind = (typeof IDEA_KINDS)[number]
export const IDEA_STATES = ['new', 'approved', 'dismissed'] as const
export type IdeaState = (typeof IDEA_STATES)[number]
export const RUN_STATES = ['active', 'done', 'failed'] as const
export const RUN_STEPS = ['discover', 'wait', 'ingest', 'baselines', 'score', 'suggest', 'transcripts', 'analyse', 'ideas', 'notify', 'done'] as const
export type RunStep = (typeof RUN_STEPS)[number]
export const RUN_STARTS = ['schedule', 'manual'] as const
export const JOB_KINDS = ['hashtags', 'keywords', 'remeasure', 'baseline', 'transcripts'] as const
export type JobKind = (typeof JOB_KINDS)[number]
// `unknown`: the start was sent but no answer arrived; it may run and charge, so it is never started again by itself.
// `aborting`: aborted for taking too long, asked again until Apify reports it ended and what it charged.
export const JOB_STATES = ['starting', 'running', 'aborting', 'finished', 'failed', 'unknown', 'read'] as const
export type JobState = (typeof JOB_STATES)[number]
export const CHARGE_STATES = ['reserved', 'settled', 'released'] as const

/** What a run kept to say: a source it skipped, a limit it hit, a step it could not finish. */
export const RUN_NOTES = [
  'youtube_missing',
  'youtube_limit',
  'youtube_key_refused',
  'youtube_not_approved',
  'youtube_quota_used_up',
  'youtube_unavailable',
  'apify_missing',
  'apify_limit',
  'apify_start_unknown',
  'apify_start_failed',
  'analysis_failed',
  'no_posts_for_ideas',
  'briefing_from_topic',
  'topic_paused',
  'transcripts_off',
  'transcripts_no_token',
  'transcripts_limit',
] as const
export type RunNote = (typeof RUN_NOTES)[number]

/**
 * The app's own refusals. Actions throw them as the error's `code`; the screens put each into
 * words in the person's language, so the English message is only for agents and logs.
 */
export const REFUSALS = [
  'key_missing',
  'topic_not_found',
  'post_not_found',
  'creator_not_found',
  'idea_not_found',
  'topic_paused',
  'run_not_started',
  'not_a_post_address',
  'not_approved',
  'idea_changed',
  'people_only',
  'no_draft',
  'strategists_only',
  'reviewers_only',
  'admins_only',
  'nothing_to_save',
  'spend_busy',
] as const
export type Refusal = (typeof REFUSALS)[number]

/** Why a pasted post has no measurement yet: no approved source for its platform, or it waits for the next run. */
export const UNMEASURED_REASONS = ['no_source', 'next_run'] as const
export type UnmeasuredReason = (typeof UNMEASURED_REASONS)[number]

export const HOUR_MS = 3_600_000
export const DAY_MS = 86_400_000
/** Younger posts are measured against six hours, so a lucky first hour does not top the list. */
export const MIN_AGE_HOURS = 6
/** `videoDuration=short` only means under four minutes; longer ones are dropped, the rest are Shorts candidates. */
export const SHORTS_MAX_SECONDS = 180
export const LABEL_THRESHOLDS: ReadonlyArray<readonly [Exclude<Label, 'none'>, number]> = [
  ['viral', 10],
  ['strong', 3],
  ['rising', 1.5],
]
export const DEFAULT_RETENTION_DAYS = 90
/** Posts a run analyses per platform, its strongest; transcripts are bought for at most these. */
export const ANALYSED_PER_PLATFORM = 3
/** What Apify charges for a transcript per started minute of video (both actors, free plan, the highest tier). */
export const TRANSCRIPT_USD_PER_MINUTE = 0.048
export const DEFAULT_IDEAS_PER_RUN = 3

export type Counts = { views: number | null; likes: number | null; comments: number | null; shares: number | null }
export type Measurement = { views: number | null; at: string }

const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

export function ageHours(postedAt: string, measuredAt: string): number | null {
  const a = Date.parse(postedAt)
  const b = Date.parse(measuredAt)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  return Math.max(0, (b - a) / HOUR_MS)
}

/** Views per day of age, the age floored at six hours. */
export function viewsPerDay(views: number | null, postedAt: string | null, measuredAt: string): { perDay: number | null; early: boolean } {
  if (!postedAt) return { perDay: null, early: false }
  const hours = ageHours(postedAt, measuredAt)
  if (hours === null) return { perDay: null, early: false }
  const early = hours < MIN_AGE_HOURS
  if (!finite(views)) return { perDay: null, early }
  return { perDay: views / (Math.max(hours, MIN_AGE_HOURS) / 24), early }
}

/** Views as a multiple of the creator's usual (the median of an unfiltered recent sample). */
export function timesUsual(views: number | null, baseline: number | null): number | null {
  if (!finite(views) || !finite(baseline) || baseline <= 0) return null
  return views / baseline
}

/** Shown under its own name and only where no sample exists: never a stand-in for "× usual". */
export function perFollower(views: number | null, followers: number | null, baseline: number | null): number | null {
  if (finite(baseline) && baseline > 0) return null
  if (!finite(views) || !finite(followers) || followers <= 0) return null
  return views / followers
}

export function labelFor(multiple: number | null): Label {
  if (multiple === null) return 'none'
  for (const [label, at] of LABEL_THRESHOLDS) if (multiple >= at) return label
  return 'none'
}

/** Views added per day between two measurements, over the real time between them. */
export function risePerDay(before: Measurement | null, after: Measurement | null): number | null {
  if (!before || !after || !finite(before.views) || !finite(after.views)) return null
  const a = Date.parse(before.at)
  const b = Date.parse(after.at)
  if (!Number.isFinite(a) || !Number.isFinite(b) || b - a < HOUR_MS / 2) return null
  return (after.views - before.views) / ((b - a) / DAY_MS)
}

/** ln(× usual) × ln(baseline): a big multiple of a big usual ranks above the same multiple of a tiny one. */
export function outlierScore(multiple: number | null, baseline: number | null): number | null {
  if (multiple === null || !finite(baseline) || baseline <= 1 || multiple <= 0) return null
  return Math.log(multiple) * Math.log(baseline)
}

export function median(values: ReadonlyArray<number | null | undefined>): number | null {
  const sorted = values.filter(finite).sort((a, b) => a - b)
  if (!sorted.length) return null
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export type Scored = {
  viewsPerDay: number | null
  early: boolean
  multiple: number | null
  perFollower: number | null
  label: Label
  outlier: number | null
  risePerDay: number | null
}

export function scorePost(input: {
  views: number | null
  postedAt: string | null
  measuredAt: string
  baseline: number | null
  followers: number | null
  previous: Measurement | null
}): Scored {
  const { perDay, early } = viewsPerDay(input.views, input.postedAt, input.measuredAt)
  const multiple = timesUsual(input.views, input.baseline)
  return {
    viewsPerDay: perDay,
    early,
    multiple,
    perFollower: perFollower(input.views, input.followers, input.baseline),
    label: labelFor(multiple),
    outlier: outlierScore(multiple, input.baseline),
    risePerDay: risePerDay(input.previous, { views: input.views, at: input.measuredAt }),
  }
}

/** Terms typed one per line or separated by commas, each once, in the order given. */
export function terms(text: string | null | undefined, max = 20): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of (text ?? '').split(/[\n,]/)) {
    const term = raw.trim().replace(/\s+/g, ' ')
    const key = term.toLowerCase()
    if (!term || seen.has(key)) continue
    seen.add(key)
    out.push(term)
    if (out.length >= max) break
  }
  return out
}

export function hashtagTerms(text: string | null | undefined, max = 20): string[] {
  return terms(text, max * 2)
    .map((t) => t.replace(/^#+/, '').replace(/\s+/g, ''))
    .filter(Boolean)
    .filter((t, i, all) => all.findIndex((o) => o.toLowerCase() === t.toLowerCase()) === i)
    .slice(0, max)
}

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** A post passes when it names one of the must-match terms (if any) and none of the excluded ones. */
export function passesFilter(text: string, mustMatch: string[], exclude: string[]): boolean {
  const hay = fold(text)
  if (exclude.some((t) => hay.includes(fold(t)))) return false
  return !mustMatch.length || mustMatch.some((t) => hay.includes(fold(t)))
}

function words(text: string): string[] {
  return fold(text).match(/[\p{L}\p{N}]+/gu) ?? []
}

function trigrams(text: string): Set<string> {
  const w = words(text)
  const out = new Set<string>()
  for (let i = 0; i + 2 < w.length; i++) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`)
  return out
}

/**
 * Share of the idea's three-word sequences that also appear in its sources: 0 is wording of
 * its own, 1 is copied. Structure may be taken; wording may not.
 */
export function wordOverlap(idea: string, sources: string[]): number {
  const mine = trigrams(idea)
  if (!mine.size) return 0
  const theirs = new Set<string>()
  for (const s of sources) for (const t of trigrams(s)) theirs.add(t)
  let shared = 0
  for (const t of mine) if (theirs.has(t)) shared++
  return Math.round((shared / mine.size) * 1000) / 1000
}

export function monthOf(at: Date): string {
  return at.toISOString().slice(0, 7)
}

export function dayOf(at: Date): string {
  return at.toISOString().slice(0, 10)
}

export function roundUsd(n: number): number {
  return Math.round(n * 10_000) / 10_000
}

/** `PT1M5S` → 65. */
export function isoSeconds(duration: string | null | undefined): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(duration ?? '')
  if (!m || duration === 'P' || duration === 'PT') return null
  return Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3_600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0)
}

export type SeedAddress = { platform: Platform; externalId: string; url: string }

/** The platform and id of a pasted post address, or null for one OpenTrends cannot measure. */
export function parsePostAddress(raw: string): SeedAddress | null {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.)/, '')
  const parts = url.pathname.split('/').filter(Boolean)
  if (host === 'youtube.com') {
    const id = parts[0] === 'shorts' ? parts[1] : parts[0] === 'watch' ? url.searchParams.get('v') : null
    return id && /^[\w-]{6,20}$/.test(id) ? { platform: 'youtube', externalId: id, url: `https://www.youtube.com/shorts/${id}` } : null
  }
  if (host === 'youtu.be') {
    const id = parts[0]
    return id && /^[\w-]{6,20}$/.test(id) ? { platform: 'youtube', externalId: id, url: `https://www.youtube.com/shorts/${id}` } : null
  }
  if (host === 'instagram.com') {
    const at = parts.findIndex((p) => p === 'reel' || p === 'p' || p === 'reels')
    const code = at >= 0 ? parts[at + 1] : null
    return code && /^[\w-]{5,40}$/.test(code) ? { platform: 'instagram', externalId: code, url: `https://www.instagram.com/reel/${code}/` } : null
  }
  if (host === 'tiktok.com') {
    const at = parts.indexOf('video')
    const id = at >= 0 ? parts[at + 1] : null
    return id && /^\d{6,25}$/.test(id) ? { platform: 'tiktok', externalId: id, url: `https://www.tiktok.com/${parts[0] ?? '@_'}/video/${id}` } : null
  }
  return null
}
