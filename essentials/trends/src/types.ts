import type { IdeaKind, IdeaState, Label, Platform, PostSource, RunStep, UnmeasuredReason } from '../shared/trends'

export type OriginState = 'approved' | 'pending' | 'rejected' | 'missing'

export type SourceView = { saved: boolean; origin: OriginState; used: number; limit: number | null; unit: 'units_per_day' | 'usd_per_month' }

export type RunView = {
  id: string
  topic: string
  state: 'active' | 'done' | 'failed'
  step: RunStep
  started: 'schedule' | 'manual'
  createdAt: string
  finishedAt: string | null
  note: string | null
  error: string | null
  tally: { found?: number; kept?: number; ideas?: number } | null
  providerUsd: number | null
}

export type Overview = {
  missing: string[]
  markets: Array<{ value: string; label: string }>
  retentionDays: number
  transcripts: boolean
  sources: { youtube: SourceView; apify: SourceView }
  active: { id: string; topic: string; step: RunStep; started: string } | null
  runs: RunView[]
}

export type TodayPost = {
  id: string
  url: string | null
  caption: string
  creator: { id: string; name: string; handle: string; baseline: number | null; followers: number | null } | null
  views: number | null
  viewsPerDay: number | null
  early: boolean
  multiple: number | null
  perFollower: number | null
  risePerDay: number | null
  label: Label
  /** null when the length is not known. */
  shortsCandidate: boolean | null
  source: PostSource
  saved: boolean
  postedAt: string | null
}

export type TodayView = {
  topic: { id: string; name: string; lastRunAt: string | null } | null
  topics: Array<{ id: string; name: string }>
  missing: string[]
  platforms: Array<{ platform: Platform; posts: TodayPost[]; bookmarks?: TodayPost[]; unmeasured?: UnmeasuredReason }>
}

export type Topic = {
  id: string
  name: string
  language: string
  state: 'active' | 'paused'
  keywords?: string | null
  hashtags?: string | null
  mustMatch?: string | null
  exclude?: string | null
  platforms?: Platform[] | null
  ideasPerRun?: number | null
  market?: string | null
  purpose?: string | null
  website?: string | null
  audience?: string | null
  tone?: string | null
  avoid?: string | null
  lastRunAt?: string | null
}

export type Idea = {
  id: string
  topic: string
  title: string
  hook?: string | null
  beats?: string | null
  onScreen?: string | null
  caption?: string | null
  hashtags?: string | null
  cta?: string | null
  kind: IdeaKind
  rationale?: string | null
  overlap?: number | null
  state: IdeaState
  revision: number
  approvedRevision?: number | null
  handedRef?: string | null
  handedRevision?: number | null
  handedAt?: string | null
  sources?: string[] | null
  version: number
  createdAt: string
}

export type Creator = {
  id: string
  topic: string
  platform: Platform
  handle: string
  name?: string | null
  profileUrl?: string | null
  followers?: number | null
  baseline?: number | null
  postsSeen?: number | null
  watch?: boolean | null
  suggested?: boolean | null
  dismissed?: boolean | null
}

export type SourcePost = {
  id: string
  platform: Platform
  url?: string | null
  caption?: string | null
  views?: number | null
  viewsPerDay?: number | null
  multiple?: number | null
  creator?: string | null
}

export type HandOver = { status: 'ok' | 'none'; ref: string | null; copy: { caption: string; script: string } }
