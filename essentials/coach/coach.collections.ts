import { defineCollection, f } from '@openbase/app-sdk'
import {
  CALL_LANGUAGES,
  CARD_CATEGORIES,
  COACH_MODES,
  type CoachGap,
  type CoachPoint,
  type CoachReportSource,
  type CoachSide,
  type CoachWarning,
} from './shared/coach'

export const COACH_STATUSES = ['live', 'ended', 'reporting', 'reported', 'failed'] as const
export const COACH_SIDES = ['self', 'team', 'other', 'unknown'] as const satisfies readonly CoachSide[]
export const CARD_DECISIONS = ['shown', 'suppressed', 'retired'] as const
export const CARD_FEEDBACK = ['helpful', 'not_relevant'] as const
export const REPORT_SOURCES = ['transcript', 'captions'] as const satisfies readonly CoachReportSource[]
export const REPORT_STATUSES = ['done', 'failed'] as const

export type ContextItemStatus = 'approved' | 'brief' | 'record' | 'research' | 'stale'

export type ContextItemKind =
  | 'meeting'
  | 'goal'
  | 'notes'
  | 'deal'
  | 'account'
  | 'market_facts'
  | 'market_profile'
  | 'market_lessons'
  | 'knowledge'
  | 'brief_facts'
  | 'brief_method'
  | 'brief_must_ask'

export type CoachContextItem = {
  id: string
  kind: ContextItemKind
  title: string
  content: string
  source: string
  status: ContextItemStatus
}

export type CoachContextSnapshot = {
  items: CoachContextItem[]
  briefMethod: string
  mustAsk: string[]
  /** What the coach does not know, and where the brief contradicts approved facts, as found at the start. */
  gaps: CoachGap[]
  warnings: CoachWarning[]
}

export type StateEntryKind = 'fact' | 'customer_claim' | 'interpretation'

export type CoachStateEntry = {
  text: string
  kind: StateEntryKind
  evidence: number[]
}

export type SalesCoachState = {
  phase: string
  topic: string
  goals: CoachStateEntry[]
  problems: CoachStateEntry[]
  currentSolutions: CoachStateEntry[]
  numbers: CoachStateEntry[]
  decisionCriteria: CoachStateEntry[]
  objections: CoachStateEntry[]
  offeredTerms: CoachStateEntry[]
  openQuestions: CoachStateEntry[]
  nextSteps: CoachStateEntry[]
}

export type StoredReportNextStep = {
  text: string
  due: string | null
  evidence: CoachPoint['evidence']
}

export type StoredReportFact = {
  text: string
  evidence: CoachPoint['evidence']
}

export type StoredCoachReport = {
  summary: string
  strengths: CoachPoint[]
  missed: CoachPoint[]
  mustAsk: { question: string; asked: boolean; evidence: CoachPoint['evidence'] }[]
  nextTime: CoachPoint[]
  openQuestions: CoachPoint[]
  nextSteps: StoredReportNextStep[]
  facts: StoredReportFact[]
}

export type StoredPushes = {
  nextSteps: number[]
  facts: number[]
  logUnsupported?: boolean
}

export const coachBriefs = defineCollection({
  label: 'Coaching briefs', titles: { de: 'Coaching-Aufträge', pl: 'Zlecenia coachingowe', nb: 'Coachingoppdrag' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members:allMembers', 'field:teams', 'app'],
    write: ['members:allMembers', 'field:teams', 'app'],
  },
  fields: {
    title: f.string({ required: true, maxLength: 200, label: 'Title' }),
    teams: f.teams({ label: 'Teams that read and edit this brief; empty means everyone' }),
    allMembers: f.boolean({ label: 'Open to the whole workspace when no teams are listed' }),
    facts: f.text({ maxLength: 20_000, label: 'Facts and pricing' }),
    method: f.text({ maxLength: 10_000, label: 'Coaching method' }),
    mustAsk: f.json<string[]>({ label: 'Must-ask questions' }),
    language: f.string({ maxLength: 16, label: 'Language' }),
  },
})

export const coachSessions = defineCollection({
  label: 'Coaching sessions', titles: { de: 'Coaching-Sitzungen', pl: 'Sesje coachingowe', nb: 'Coachingøkter' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  opens: '/r/:id',
  // Deleting a session is never refused for its lines, cards and report; the purge right after erases them with it.
  trash: {},
  fields: {
    meeting: f.string({ required: true, maxLength: 300, label: 'Meeting ref (meeting@1)' }),
    occurrence: f.string({ maxLength: 120, label: 'Meeting occurrence session id' }),
    person: f.person({ required: true, label: 'Coached person' }),
    mode: f.enum(COACH_MODES, { required: true, label: 'Coaching mode' }),
    brief: f.ref('coachBriefs', { onDelete: 'nullify', label: 'Coach brief' }),
    title: f.string({ required: true, maxLength: 200, label: 'Meeting title at start' }),
    goal: f.text({ maxLength: 2_000, label: 'Call goal' }),
    callLanguage: f.enum(CALL_LANGUAGES, { required: true, label: 'Call language' }),
    roleplay: f.boolean({ label: 'Role-play mode' }),
    consentAt: f.datetime({ required: true, label: 'Consent confirmed at' }),
    status: f.enum(COACH_STATUSES, { required: true, label: 'Status' }),
    reportClaim: f.string({ maxLength: 100, label: 'Active report lease id' }),
    reportUntil: f.datetime({ label: 'Report lease until' }),
    lastSeenAt: f.datetime({ required: true, label: 'Last line or heartbeat time' }),
    context: f.json<CoachContextSnapshot>({ label: 'Context snapshot' }),
    state: f.json<SalesCoachState>({ label: 'Rolling coaching state' }),
    stateVersion: f.number({ required: true, min: 0, integer: true, label: 'State version' }),
    lastSeq: f.number({ required: true, min: 0, integer: true, label: 'Last line sequence' }),
    writer: f.string({ maxLength: 100, label: 'Writer lease id' }),
    writerUntil: f.datetime({ label: 'Writer lease until' }),
    tickClaim: f.string({ maxLength: 100, label: 'Active tick claim id' }),
    tickUntil: f.datetime({ label: 'Tick claim until' }),
    lastCardAt: f.datetime({ label: 'Last shown card time' }),
    lastCardSeq: f.number({ min: 0, integer: true, label: 'Last shown card sequence' }),
    ticks: f.json<number[]>({ label: 'Recent tick timestamps for rate guard' }),
    deal: f.string({ maxLength: 300, label: 'Linked deal@1 ref' }),
    dealTitle: f.string({ maxLength: 200, label: 'Linked deal title' }),
    dealSubtitle: f.string({ maxLength: 200, label: 'Linked deal subtitle' }),
    account: f.string({ maxLength: 300, label: 'Linked account@1 ref' }),
    accountTitle: f.string({ maxLength: 200, label: 'Linked account title' }),
    accountSubtitle: f.string({ maxLength: 200, label: 'Linked account subtitle' }),
    reportDueAt: f.datetime({ label: 'Deadline for waiting on meeting transcript' }),
    startedAt: f.datetime({ required: true, label: 'Started at' }),
    endedAt: f.datetime({ label: 'Ended at' }),
    error: f.string({ maxLength: 200, label: 'Report error code' }),
  },
})

export const coachLines = defineCollection({
  label: 'Coaching lines', titles: { de: 'Coaching-Zeilen', pl: 'Wiersze coachingu', nb: 'Coachinglinjer' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['session'] },
  unique: [['session', 'seq'], ['session', 'key']],
  fields: {
    session: f.ref('coachSessions', { required: true, label: 'Session' }),
    seq: f.number({ required: true, min: 1, integer: true, label: 'Sequence number' }),
    key: f.string({ required: true, maxLength: 160, label: 'Batch idempotency key' }),
    side: f.enum(COACH_SIDES, { required: true, label: 'Speaker side' }),
    name: f.string({ maxLength: 160, label: 'Speaker name' }),
    text: f.text({ required: true, maxLength: 1_000, label: 'Spoken line' }),
    at: f.datetime({ required: true, label: 'Spoken at' }),
  },
})

export const coachCards = defineCollection({
  label: 'Coaching cards', titles: { de: 'Coaching-Karten', pl: 'Karty coachingowe', nb: 'Coachingkort' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['session'] },
  fields: {
    session: f.ref('coachSessions', { required: true, label: 'Session' }),
    triggerSeq: f.number({ required: true, min: 0, integer: true, label: 'Triggering line sequence' }),
    category: f.enum(CARD_CATEGORIES, { required: true, label: 'Category' }),
    title: f.string({ maxLength: 120, label: 'Title' }),
    say: f.string({ maxLength: 300, label: 'Suggested sentence' }),
    reason: f.string({ maxLength: 400, label: 'Reason' }),
    evidence: f.json<number[]>({ label: 'Evidence line sequences' }),
    sources: f.json<string[]>({ label: 'Context source ids' }),
    expiresAfter: f.number({ min: 1, max: 100, integer: true, label: 'Expires after lines' }),
    decision: f.enum(CARD_DECISIONS, { required: true, label: 'Decision' }),
    suppressedBecause: f.string({ maxLength: 80, label: 'Suppression reason' }),
    feedback: f.enum(CARD_FEEDBACK, { label: 'Feedback' }),
    costCents: f.number({ min: 0, label: 'Model cost in EUR cents' }),
  },
})

export const coachReports = defineCollection({
  label: 'Coaching reports', titles: { de: 'Coaching-Berichte', pl: 'Raporty coachingowe', nb: 'Coachingrapporter' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'], inherit: ['session'] },
  unique: [['session']],
  fields: {
    session: f.ref('coachSessions', { required: true, label: 'Session' }),
    source: f.enum(REPORT_SOURCES, { required: true, label: 'Transcript source' }),
    content: f.json<StoredCoachReport>({ label: 'Report content' }),
    pushes: f.json<StoredPushes>({ label: 'Pushed CRM items' }),
    status: f.enum(REPORT_STATUSES, { required: true, label: 'Report status' }),
    error: f.string({ maxLength: 200, label: 'Failure code' }),
    costCents: f.number({ min: 0, label: 'Model cost in EUR cents' }),
  },
})

export const coachNotes = defineCollection({
  label: 'Private coaching notes', titles: { de: 'Private Coaching-Notizen', pl: 'Prywatne notatki coachingowe', nb: 'Private coachingnotater' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    text: f.text({ maxLength: 4_000, label: 'Notes' }),
  },
})

export const coachSettings = defineCollection({
  label: 'Coaching settings', titles: { de: 'Coaching-Einstellungen', pl: 'Ustawienia coachingu', nb: 'Coachinginnstillinger' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'] as const, { required: true, label: 'Scope' }),
    off: f.boolean({ label: 'Coach switched off for the workspace' }),
  },
})

export const coachCollections = {
  coachBriefs,
  coachSessions,
  coachLines,
  coachCards,
  coachReports,
  coachNotes,
  coachSettings,
}
