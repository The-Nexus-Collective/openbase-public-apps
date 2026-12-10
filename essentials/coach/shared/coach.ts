/**
 * Coach's action and view types shared between the server (`server/`) and UI (`src/`).
 * Design: docs/designs/meet-coach.md.
 */

export const COACH_MODES = ['sales'] as const
export type CoachMode = (typeof COACH_MODES)[number]

/** Who said a line, seen from the coached person. */
export type CoachSide = 'self' | 'team' | 'other' | 'unknown'

export const CARD_CATEGORIES = [
  'discovery',
  'impact',
  'current_solution',
  'refocus',
  'pricing',
  'objection',
  'numbers',
  'no_fit',
  'next_step',
  'summary',
] as const
export type CardCategory = (typeof CARD_CATEGORIES)[number]

/** Languages the call can be recognised in (BCP 47), the same list the call's captions menu offers. */
export const CALL_LANGUAGES = ['de-DE', 'en-US', 'en-GB', 'fr-FR', 'es-ES', 'it-IT', 'nl-NL', 'pl-PL', 'nb-NO', 'pt-PT', 'tr-TR'] as const
export type CallLanguage = (typeof CALL_LANGUAGES)[number]

/** Something the coach could not use or found odd in its context; shown in the start dialog and the panel. */
export type CoachGap = 'no_facts' | 'no_pricing' | 'no_deal' | 'no_brief' | 'no_customer' | 'facts_unavailable'
export type CoachWarning = { kind: 'conflict'; topic: string; brief: string; approved: string }

export type TargetOption = { ref: string; title: string; subtitle: string | null }

export type BriefOption = { id: string; title: string }

/** `coachSetup({ meeting })`: what the start dialog offers for a `meeting@1` ref. */
export type CoachSetup = {
  off: boolean
  briefs: BriefOption[]
  /** Deals and accounts that fit the meeting's title; empty when no app holds deal@1 / account@1. */
  deals: TargetOption[]
  accounts: TargetOption[]
  canLog: boolean
  callLanguage: CallLanguage
  /** A live session of this person for this meeting, e.g. after a reload. */
  live: string | null
}

/** `startCoach({ meeting, brief?, goal?, deal?, account?, callLanguage, consent: true, roleplay? })`. */
export type CoachStarted = {
  session: string
  /** The lease of this window: only it writes lines and asks for cards. */
  writer: string
  gaps: CoachGap[]
  warnings: CoachWarning[]
}

/** `claimCoachWriter({ session })`: another window takes over once the old lease ran out. */
export type CoachClaim = { writer: string } | { busy: true }

/** `coachHeartbeat({ session, writer })`: renews the writer lease and `lastSeenAt` while the call is quiet. */
export type CoachHeartbeat = { ok: true; writerUntil: string } | { lost: true }

export type CoachLineInput = { side: CoachSide; name: string; text: string; at: string }

/** `addCoachLines({ session, writer, batch, lines })`; `batch` is a fresh id per batch, kept on retries. */
export type CoachLinesAdded = { lastSeq: number } | { lost: true }

export type CoachCard = {
  id: string
  category: CardCategory
  title: string
  /** The sentence to say, in the call language. */
  say: string
  reason: string
  /** Quoted lines the card rests on. */
  evidence: { seq: number; side: CoachSide; name: string; text: string }[]
  feedback: 'helpful' | 'not_relevant' | null
  at: string
}

/**
 * `coachTick({ session, writer, manual })`: `card` when one is shown now; `waited` when the
 * cool-down or another tick held it back (the page asks again on the next line); `lost` when
 * this window no longer writes.
 */
export type CoachTick =
  | { state: 'shown'; card: CoachCard }
  | { state: 'quiet'; reason: string }
  | { state: 'waited' }
  | { state: 'lost' }

export type CoachStatus = 'live' | 'ended' | 'reporting' | 'reported' | 'failed'

export type CoachReportSource = 'transcript' | 'captions'

/** `coachLive({ session })`: the panel's state, re-read when coachCards or coachSessions change. */
export type CoachLive = {
  session: string
  status: CoachStatus
  mode: CoachMode
  roleplay: boolean
  callLanguage: CallLanguage
  current: CoachCard | null
  earlier: CoachCard[]
  lines: number
  /** Lines of the other side so far; 0 after a while means their captions do not reach the coach. */
  otherLines: number
  gaps: CoachGap[]
  warnings: CoachWarning[]
  writerUntil: string | null
}

export type CoachSessionRow = {
  id: string
  meeting: string
  title: string
  status: CoachStatus
  startedAt: string
  endedAt: string | null
  cards: number
  deal: TargetOption | null
}

export type CoachPoint = { text: string; evidence: { seq: number; side: CoachSide; name: string; text: string }[] }

export type CoachPush =
  | { kind: 'next_step'; index: number; text: string; due: string | null; sent: boolean }
  | { kind: 'fact'; index: number; text: string; sent: boolean }

export type CoachPushResult = { sent: true } | { sent: false; reason: 'no_deal' | 'no_log' | 'no_account' }

/** `coachReport({ session })`. */
export type CoachReportView = {
  session: string
  title: string
  status: CoachStatus
  source: CoachReportSource | null
  startedAt: string
  endedAt: string | null
  deal: TargetOption | null
  account: TargetOption | null
  canLog: boolean
  summary: string
  strengths: CoachPoint[]
  missed: CoachPoint[]
  mustAsk: { question: string; asked: boolean; evidence: CoachPoint['evidence'] }[]
  nextTime: CoachPoint[]
  openQuestions: CoachPoint[]
  nextSteps: Extract<CoachPush, { kind: 'next_step' }>[]
  facts: Extract<CoachPush, { kind: 'fact' }>[]
  cards: CoachCard[]
  error: string | null
}

export type CoachBrief = {
  id: string
  title: string
  teams: string[]
  facts: string
  method: string
  mustAsk: string[]
  updatedAt: string
  canEdit: boolean
}

/** `coachHome({})`: the Coaching home page. */
export type CoachHome = {
  off: boolean
  isAdmin: boolean
  sessions: CoachSessionRow[]
  briefs: CoachBrief[]
  notes: string
}
