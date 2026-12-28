import { defineApp, defineCollection, f, type Principal } from '@openbase/app-sdk'
import { marketContract } from './shared/contracts'
import { organizationContract } from './shared/crm-contracts'
import { socialPostContract } from './shared/social-post'
import {
  CHARGE_STATES,
  IDEA_KINDS,
  IDEA_STATES,
  JOB_KINDS,
  JOB_STATES,
  LABELS,
  PLATFORMS,
  POST_SOURCES,
  PROVIDERS,
  RUN_STARTS,
  RUN_STATES,
  RUN_STEPS,
  TOPIC_STATES,
} from './shared/trends'
import { SURFACE_TITLES } from './shared/surfaces'

export const ANALYSIS_MODEL = 'openbase:fast'
export const IDEAS_MODEL = 'openbase:standard'

const STRATEGISTS: Principal[] = ['role:strategist', 'admin', 'app']

export const settings = defineCollection({
  label: 'Settings', titles: { de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: STRATEGISTS },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    retentionDays: f.number({ min: 7, max: 365, integer: true, label: 'Days posts and measurements are kept unless saved or used by a kept idea' }),
    youtubeKeySaved: f.boolean({ label: 'A YouTube Data API key is saved' }),
    apifyTokenSaved: f.boolean({ label: 'An Apify token is saved' }),
    transcripts: f.boolean({ label: 'Runs buy transcripts of their strongest Instagram and TikTok posts' }),
    postSweep: f.string({ maxLength: 1_000, label: 'Where the daily sweep of posts goes on' }),
    creatorSweep: f.string({ maxLength: 1_000, label: 'Where the daily sweep of creators goes on' }),
  },
})

export const providers = defineCollection({
  label: 'Source accounts', titles: { de: 'Quellkonten', pl: 'Konta źródłowe', nb: 'Kildekontoer' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['admin', 'app'], write: ['admin'], sensitive: ['admin', 'app'] },
  unique: [['provider']],
  fields: {
    provider: f.enum(PROVIDERS, { required: true, label: 'Provider' }),
    key: f.string({ required: true, maxLength: 400, sensitive: 'personal', label: 'API key or token' }),
    monthlyUsd: f.number({ min: 0, max: 10_000, label: 'Monthly limit in USD (Apify)' }),
    dailyUnits: f.number({ min: 0, max: 1_000_000, integer: true, label: 'Quota units per day (YouTube)' }),
  },
})

export const topics = defineCollection({
  label: 'Topics', titles: { de: 'Themen', pl: 'Tematy', nb: 'Emner' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: STRATEGISTS },
  opens: '/topics/:id',
  fields: {
    name: f.string({ required: true, maxLength: 120, search: true, label: 'Name' }),
    language: f.string({ required: true, maxLength: 16, label: 'Language of the posts and ideas (e.g. en, de)' }),
    keywords: f.text({ maxLength: 2_000, label: 'Keywords, one per line' }),
    hashtags: f.text({ maxLength: 2_000, label: 'Hashtags, one per line' }),
    mustMatch: f.text({ maxLength: 1_000, label: 'A post must name one of these' }),
    exclude: f.text({ maxLength: 1_000, label: 'Posts naming one of these are left out' }),
    platforms: f.enums(PLATFORMS, { label: 'Where to listen' }),
    ideasPerRun: f.number({ min: 0, max: 10, integer: true, label: 'Ideas written per run' }),
    state: f.enum(TOPIC_STATES, { required: true, label: 'Listening or paused' }),
    market: f.string({ maxLength: 300, label: 'Playbooks market the content is for (market@1)' }),
    purpose: f.text({ maxLength: 2_000, label: 'What the content is for' }),
    website: f.string({ maxLength: 500, format: 'url', label: 'Website' }),
    audience: f.text({ maxLength: 2_000, label: 'Who it speaks to' }),
    tone: f.text({ maxLength: 1_000, label: 'Tone' }),
    avoid: f.text({ maxLength: 1_000, label: 'What to avoid' }),
    lastRunAt: f.datetime({ label: 'Last run finished' }),
    nextDueAt: f.datetime({ label: 'Next run due' }),
  },
})

export const creators = defineCollection({
  label: 'Creators', titles: { de: 'Creator', pl: 'Twórcy', nb: 'Skapere' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: STRATEGISTS },
  unique: [['topic', 'platform', 'handle']],
  fields: {
    topic: f.ref('topics', { required: true, label: 'Topic' }),
    platform: f.enum(PLATFORMS, { required: true, label: 'Platform' }),
    handle: f.string({ required: true, maxLength: 200, search: true, label: 'Handle or channel id' }),
    name: f.string({ maxLength: 200, label: 'Shown name' }),
    externalId: f.string({ maxLength: 200, label: 'Id at the platform' }),
    profileUrl: f.string({ maxLength: 500, label: 'Profile address' }),
    followers: f.number({ min: 0, label: 'Followers or subscribers' }),
    baseline: f.number({ min: 0, label: 'Usual views: median of a recent unfiltered sample' }),
    baselineSample: f.number({ min: 0, integer: true, label: 'Posts in that sample' }),
    baselineAt: f.datetime({ label: 'Sample measured at' }),
    postsSeen: f.number({ min: 0, integer: true, label: 'Posts of theirs OpenTrends found by searching' }),
    watch: f.boolean({ label: 'On the watch list' }),
    suggested: f.boolean({ label: 'Suggested: showed up in at least two search hits' }),
    dismissed: f.boolean({ label: 'Not suggested again' }),
  },
})

export const posts = defineCollection({
  label: 'Posts', titles: { de: 'Beiträge', pl: 'Posty', nb: 'Innlegg' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['role:strategist', 'role:reviewer', 'admin', 'app'] },
  unique: [['topic', 'platform', 'externalId']],
  fields: {
    topic: f.ref('topics', { required: true, label: 'Topic' }),
    platform: f.enum(PLATFORMS, { required: true, label: 'Platform' }),
    externalId: f.string({ required: true, maxLength: 200, label: 'Id at the platform' }),
    url: f.string({ maxLength: 1_000, label: 'Address of the original' }),
    creator: f.ref('creators', { label: 'Creator' }),
    caption: f.text({ maxLength: 6_000, label: 'Caption or title and description' }),
    transcript: f.text({ maxLength: 20_000, label: 'Transcript, when the source gives one' }),
    durationSec: f.number({ min: 0, label: 'Length in seconds' }),
    postedAt: f.datetime({ label: 'Posted at' }),
    firstSeenAt: f.datetime({ required: true, label: 'First found at' }),
    views: f.number({ min: 0, label: 'Views at the latest measurement' }),
    likes: f.number({ min: 0, label: 'Likes at the latest measurement' }),
    comments: f.number({ min: 0, label: 'Comments at the latest measurement' }),
    shares: f.number({ min: 0, label: 'Shares at the latest measurement' }),
    measuredAt: f.datetime({ label: 'Latest measurement' }),
    viewsPerDay: f.number({ label: 'Views per day of age' }),
    early: f.boolean({ label: 'Younger than six hours when measured' }),
    multiple: f.number({ label: 'Views as a multiple of the creator\'s usual' }),
    perFollower: f.number({ label: 'Views per follower (only without a sample)' }),
    risePerDay: f.number({ label: 'Views added per day between the last two measurements' }),
    label: f.enum(LABELS, { label: 'rising (1.5×), strong (3×), viral (10×)' }),
    outlier: f.number({ label: 'Outlier rank: ln(× usual) × ln(usual views)' }),
    shortsCandidate: f.boolean({ label: 'A YouTube video up to three minutes: likely a Short, not confirmed' }),
    source: f.enum(POST_SOURCES, { required: true, label: 'Found by searching, on the watch list, or pasted' }),
    foundBy: f.string({ maxLength: 300, label: 'Keyword or hashtag that found it' }),
    lastRun: f.string({ maxLength: 64, label: 'Run that measured it last' }),
    saved: f.boolean({ label: 'Saved: kept beyond the retention period' }),
    dismissed: f.boolean({ label: 'Dismissed: no longer shown' }),
    analysis: f.json({ label: 'What the model read from the caption and transcript' }),
    analyzedAt: f.datetime({ label: 'Analysed at' }),
  },
})

export const snapshots = defineCollection({
  label: 'Measurements', titles: { de: 'Messungen', pl: 'Pomiary', nb: 'Målinger' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: STRATEGISTS },
  unique: [['post', 'run']],
  fields: {
    post: f.ref('posts', { required: true, label: 'Post' }),
    run: f.string({ required: true, maxLength: 64, label: 'Run or hour that measured it' }),
    views: f.number({ min: 0, label: 'Views' }),
    likes: f.number({ min: 0, label: 'Likes' }),
    comments: f.number({ min: 0, label: 'Comments' }),
    shares: f.number({ min: 0, label: 'Shares' }),
    measuredAt: f.datetime({ required: true, label: 'Measured at' }),
  },
})

export const runs = defineCollection({
  label: 'Runs', titles: { de: 'Durchläufe', pl: 'Przebiegi', nb: 'Kjøringer' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: STRATEGISTS },
  unique: [['lock']],
  fields: {
    topic: f.ref('topics', { required: true, label: 'Topic' }),
    lock: f.string({ maxLength: 16, label: '"active" while the run goes on: one at a time per workspace' }),
    state: f.enum(RUN_STATES, { required: true, label: 'State' }),
    step: f.enum(RUN_STEPS, { required: true, label: 'Step' }),
    started: f.enum(RUN_STARTS, { required: true, label: 'Started by the schedule or by hand' }),
    startedBy: f.person({ label: 'Started by' }),
    seq: f.number({ required: true, min: 0, integer: true, label: 'Number of the step timer' }),
    attempts: f.number({ min: 0, integer: true, label: 'Failed tries of the current step' }),
    nextAttemptAt: f.datetime({ label: 'Next step due' }),
    deadline: f.datetime({ label: 'Given up after' }),
    cursor: f.json({ label: 'How far each step got' }),
    tally: f.json({ label: 'Posts found, kept and measured, ideas written, model cost' }),
    providerUsd: f.number({ min: 0, label: 'Provider cost (USD)' }),
    modelCents: f.number({ min: 0, label: 'Model cost (EUR cents)' }),
    note: f.text({ maxLength: 2_000, label: 'What was missing or skipped' }),
    error: f.string({ maxLength: 500, label: 'Why it stopped' }),
    finishedAt: f.datetime({ label: 'Finished at' }),
  },
})

export const jobs = defineCollection({
  label: 'Provider runs', titles: { de: 'Anbieterläufe', pl: 'Przebiegi dostawców', nb: 'Leverandørkjøringer' },
  classification: 'internal',
  writes: 'actions',
  // Strategists write only through removing a creator, which takes the creator out of job details.
  access: { read: ['members', 'app'], write: STRATEGISTS },
  unique: [['key']],
  fields: {
    run: f.ref('runs', { required: true, label: 'Run' }),
    key: f.string({ required: true, maxLength: 200, label: 'Run, platform and kind' }),
    platform: f.enum(PLATFORMS, { required: true, label: 'Platform' }),
    kind: f.enum(JOB_KINDS, { required: true, label: 'What it gathers' }),
    actor: f.string({ required: true, maxLength: 100, label: 'Apify actor' }),
    state: f.enum(JOB_STATES, { required: true, label: 'State' }),
    providerRunId: f.string({ maxLength: 100, label: 'Apify run id' }),
    datasetId: f.string({ maxLength: 100, label: 'Apify dataset id' }),
    polls: f.number({ min: 0, integer: true, label: 'Times asked whether it finished' }),
    offset: f.number({ min: 0, integer: true, label: 'Items read so far' }),
    pageSize: f.number({ min: 1, integer: true, label: 'Items read per page' }),
    skipped: f.number({ min: 0, integer: true, label: 'Items too large to read' }),
    deadline: f.datetime({ label: 'Aborted after' }),
    costUsd: f.number({ min: 0, label: 'What Apify charged (USD)' }),
    detail: f.json({ label: 'Record ids asked for; samples by creator record id while read' }),
    error: f.string({ maxLength: 500, label: 'Why it failed' }),
  },
})

export const budgets = defineCollection({
  label: 'Spend', titles: { de: 'Ausgaben', pl: 'Wydatki', nb: 'Forbruk' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: STRATEGISTS },
  unique: [['provider', 'period']],
  fields: {
    provider: f.enum(PROVIDERS, { required: true, label: 'Provider' }),
    period: f.string({ required: true, maxLength: 10, label: 'Month (Apify, YYYY-MM) or day (YouTube, YYYY-MM-DD)' }),
    used: f.number({ required: true, min: 0, label: 'Reserved and spent: USD for Apify, quota units for YouTube' }),
  },
})

export const charges = defineCollection({
  label: 'Reservations', titles: { de: 'Reservierungen', pl: 'Rezerwacje', nb: 'Reservasjoner' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: STRATEGISTS },
  unique: [['key']],
  fields: {
    key: f.string({ required: true, maxLength: 200, label: 'What the reservation is for' }),
    provider: f.enum(PROVIDERS, { required: true, label: 'Provider' }),
    period: f.string({ required: true, maxLength: 10, label: 'Period' }),
    run: f.ref('runs', { label: 'Run' }),
    amount: f.number({ required: true, min: 0, label: 'Reserved before the request' }),
    actual: f.number({ min: 0, label: 'Charged in the end' }),
    state: f.enum(CHARGE_STATES, { required: true, label: 'reserved (counts as spent), settled or released' }),
  },
})

export const ideas = defineCollection({
  label: 'Ideas', titles: { de: 'Ideen', pl: 'Pomysły', nb: 'Ideer' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['role:reviewer', 'admin', 'app'] },
  unique: [['run', 'slot']],
  opens: '/ideas/:id',
  fields: {
    topic: f.ref('topics', { required: true, label: 'Topic' }),
    run: f.ref('runs', { label: 'Run that wrote it' }),
    slot: f.number({ min: 0, integer: true, label: 'Place in that run' }),
    sources: f.refs('posts', { onDelete: 'remove', label: 'Posts it takes its structure from' }),
    title: f.string({ required: true, maxLength: 200, search: true, label: 'Title' }),
    hook: f.text({ maxLength: 1_000, label: 'Hook' }),
    beats: f.text({ maxLength: 4_000, label: 'Script, one beat per line' }),
    onScreen: f.text({ maxLength: 2_000, label: 'Text on screen, one per line' }),
    caption: f.text({ maxLength: 4_000, label: 'Caption' }),
    hashtags: f.string({ maxLength: 500, label: 'Hashtags' }),
    cta: f.string({ maxLength: 300, label: 'Call to action' }),
    kind: f.enum(IDEA_KINDS, { required: true, label: 'reel, short or post' }),
    rationale: f.text({ maxLength: 2_000, label: 'What it takes from the sources: structure and format, never wording' }),
    overlap: f.number({ min: 0, max: 1, label: 'Share of its wording found in the sources' }),
    state: f.enum(IDEA_STATES, { required: true, label: 'new, approved or dismissed' }),
    revision: f.number({ required: true, min: 1, integer: true, label: 'Revision' }),
    approvedRevision: f.number({ min: 1, integer: true, label: 'Revision that was approved' }),
    reviewer: f.person({ label: 'Approved or dismissed by' }),
    note: f.text({ maxLength: 2_000, label: 'Reviewer\'s note' }),
    handedRef: f.string({ maxLength: 300, label: 'Draft it became (social-post@1)' }),
    handedRevision: f.number({ min: 1, integer: true, label: 'Revision handed over' }),
    handedAt: f.datetime({ label: 'Handed over at' }),
  },
})

export default defineApp({
  name: 'OpenTrends',
  description:
    'Always-on social listening: finds what is going viral on YouTube Shorts, Instagram Reels and TikTok for each topic, measures posts again over time, suggests creators and writes content ideas for a person to approve; approved ideas become drafts in OpenPost.',
  subtitle: 'What goes viral in your niche, and ideas from it',
  icon: 'chart',
  color: 'pink',
  category: 'sales',
  services: ['ai', 'http'],
  models: [ANALYSIS_MODEL, IDEAS_MODEL],
  roles: {
    strategist: { label: 'Strategist', titles: { de: 'Strategie', pl: 'Strateg', nb: 'Strategi' }, description: 'Sets topics, sources, watch list and retention; starts runs', descriptions: { de: 'Legt Themen, Quellen, Beobachtungsliste und Aufbewahrung fest; startet Durchläufe.', pl: 'Ustala tematy, źródła, listę obserwowanych i okres przechowywania; uruchamia przebiegi.', nb: 'Bestemmer emner, kilder, overvåkingsliste og oppbevaring; starter kjøringer.' }, default: 'admin' },
    reviewer: { label: 'Reviewer', titles: { de: 'Prüfung', pl: 'Recenzent', nb: 'Gjennomgang' }, description: 'Approves, edits, dismisses and hands over ideas', descriptions: { de: 'Gibt Ideen frei, bearbeitet, verwirft und übergibt sie.', pl: 'Zatwierdza, edytuje, odrzuca i przekazuje pomysły.', nb: 'Godkjenner, redigerer, avviser og overleverer ideer.' }, default: 'admin' },
  },
  surfaces: {
    'nav:organization@1': { title: SURFACE_TITLES.nav.en, titles: SURFACE_TITLES.nav },
  },
  collections: { settings, providers, topics, creators, posts, snapshots, runs, jobs, budgets, charges, ideas },
  contracts: {
    defines: { 'market@1': marketContract, 'social-post@1': socialPostContract, 'organization@1': organizationContract },
    asks: ['market@1', 'social-post@1', 'organization@1'],
    callsAsApp: ['market@1'],
  },
})
