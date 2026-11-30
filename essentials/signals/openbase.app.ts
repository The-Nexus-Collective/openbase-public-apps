import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { accountContract, ACCOUNT_TIERS, CONTACT_BASES, leadContract, marketContract } from './shared/contracts'
import { knowledgeContract } from './shared/knowledge'
import { COMPANY_SIZES, SENIORITIES } from './shared/people-search'

export { ACCOUNT_TIERS, CONTACT_BASES }
export const MODEL = 'anthropic/claude-sonnet-5.5'

export const STREAM_SOURCES = ['community', 'social', 'jobs', 'news', 'reviews'] as const
export const STREAM_STATUSES = ['active', 'paused', 'archived'] as const
export const CANDIDATE_STATUSES = ['queued', 'enriched', 'promoted', 'discarded'] as const
export const SIGNAL_CATEGORIES = [
  'community_intent',
  'job_change',
  'hiring_signal',
  'plg_milestone',
  'session_friction',
  'website_visit',
  'funding',
  'lead_sourced',
] as const

export const EMAIL_VERDICTS = ['valid', 'catch_all', 'risky', 'invalid', 'unknown'] as const
export const UNCERTAIN_EMAIL_POLICIES = ['skip', 'add'] as const
export const SOURCING_STATUSES = ['active', 'paused'] as const
export const RUN_STATUSES = ['running', 'done', 'pool_full', 'budget_reached', 'exhausted', 'needs_setup', 'failed', 'stopped'] as const
export const PERSON_OUTCOMES = ['added', 'dropped', 'retry'] as const
export const DROP_REASONS = [
  'no_email',
  'personal_address',
  'already_in_pipeline',
  'suppressed',
  'invalid',
  'catch_all',
  'risky',
  'unverifiable',
  'outside_profile',
] as const

export const providerConfig = defineCollection({
  label: 'Signal provider configuration',
  classification: 'sensitive',
  writes: 'actions',
  access: {
    read: ['role:analyst', 'admin', 'app'],
    write: ['admin', 'app'],
    sensitive: ['role:analyst', 'admin', 'app'],
  },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    enrichmentEndpointUrl: f.string({ maxLength: 500, label: 'Firmographic enrichment API URL' }),
    enrichmentApiKey: f.string({ maxLength: 500, sensitive: 'personal', label: 'Firmographic enrichment API key' }),
    replayBaseUrl: f.string({ maxLength: 500, label: 'Session replay app base URL' }),
    consentDomains: f.string({ maxLength: 500, label: 'Domains covered by statistics snippet' }),
    snippetKey: f.string({ maxLength: 80, label: 'Hosting snippet key' }),
    plgHookId: f.string({ maxLength: 120, label: 'PLG milestone webhook ID' }),
    plgHookUrl: f.string({ maxLength: 500, label: 'PLG milestone webhook URL' }),
    replayHookId: f.string({ maxLength: 120, label: 'Session replay webhook ID' }),
    replayHookUrl: f.string({ maxLength: 500, label: 'Session replay webhook URL' }),
    apolloApiKey: f.string({ maxLength: 200, sensitive: 'personal', label: 'Apollo API key' }),
    bouncerApiKey: f.string({ maxLength: 200, sensitive: 'personal', label: 'Bouncer API key' }),
    dailyLookupBudget: f.number({ min: 0, max: 100_000, integer: true, label: 'Paid lookups per day (all markets)' }),
  },
})

export const sourcingPlans = defineCollection({
  label: 'Lead sourcing per market',
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:analyst', 'admin', 'app'],
  },
  unique: [['marketRef']],
  fields: {
    marketRef: f.string({ required: true, maxLength: 300, label: 'Market' }),
    marketName: f.string({ required: true, maxLength: 160, search: true, label: 'Market name' }),
    titles: f.json<string[]>({ label: 'Job titles' }),
    seniorities: f.enums(SENIORITIES, { label: 'Seniority' }),
    industries: f.json<string[]>({ label: 'Industries' }),
    locations: f.json<string[]>({ label: 'Countries or regions' }),
    companySizes: f.enums(COMPANY_SIZES, { label: 'Company size (employees)' }),
    dailyTarget: f.number({ required: true, min: 1, max: 500, integer: true, label: 'Fresh leads to keep ready' }),
    uncertainEmails: f.enum(UNCERTAIN_EMAIL_POLICIES, { required: true, label: 'Addresses the check cannot confirm (catch-all or risky)' }),
    nextPage: f.number({ required: true, min: 1, max: 500, integer: true, label: 'Next search page' }),
    status: f.enum(SOURCING_STATUSES, { required: true, label: 'Daily sourcing' }),
    runsAs: f.person({ label: 'Runs every morning as' }),
  },
})

export const sourcingRuns = defineCollection({
  label: 'Lead sourcing runs',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:analyst', 'admin', 'app'],
  },
  fields: {
    plan: f.ref('sourcingPlans', { required: true, label: 'Market' }),
    day: f.date({ required: true, label: 'Day' }),
    started: f.enum(['daily', 'by_hand'], { required: true, label: 'Started' }),
    status: f.enum(RUN_STATUSES, { required: true, label: 'Status' }),
    goal: f.number({ required: true, min: 0, integer: true, label: 'Leads needed' }),
    message: f.string({ maxLength: 500, label: 'What happened' }),
  },
})

export const TALLY_AMOUNTS = ['found', 'verified', 'dropped', 'added', 'lookups', 'pages', 'steps'] as const

/** One entry per run step; a run's results and the paid lookups of a day are balances of it. */
export const sourcingTally = defineCollection({
  label: 'Lead sourcing tally',
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:analyst', 'admin', 'app'],
  },
  fields: {
    run: f.ref('sourcingRuns', { required: true, onDelete: 'restrict', label: 'Run' }),
    day: f.date({ required: true, label: 'Day' }),
    found: f.number({ required: true, min: 0, integer: true, label: 'People found' }),
    verified: f.number({ required: true, min: 0, integer: true, label: 'Emails confirmed' }),
    dropped: f.number({ required: true, min: 0, integer: true, label: 'Left out' }),
    added: f.number({ required: true, min: 0, integer: true, label: 'Added to Pipeline' }),
    lookups: f.number({ required: true, min: 0, integer: true, label: 'Paid lookups used' }),
    pages: f.number({ required: true, min: 0, integer: true, label: 'Search pages read' }),
    steps: f.number({ required: true, min: 0, integer: true, label: 'Steps' }),
  },
  amounts: [...TALLY_AMOUNTS],
})

export const sourcedPeople = defineCollection({
  label: 'People found by lead sourcing',
  classification: 'sensitive',
  writes: 'actions',
  access: {
    read: ['role:analyst', 'admin', 'app'],
    write: ['role:analyst', 'admin', 'app'],
    sensitive: ['role:analyst', 'admin', 'app'],
  },
  unique: [['personKey']],
  fields: {
    personKey: f.string({ required: true, maxLength: 120, label: 'Provider person id' }),
    plan: f.ref('sourcingPlans', { required: true, label: 'Market' }),
    run: f.ref('sourcingRuns', { onDelete: 'nullify', label: 'Run' }),
    emailHash: f.string({ maxLength: 64, label: 'Email fingerprint' }),
    email: f.string({ maxLength: 254, sensitive: 'personal', label: 'Email (kept only until it is checked)' }),
    name: f.string({ maxLength: 160, sensitive: 'personal', label: 'Name (kept only until it is checked)' }),
    jobTitle: f.string({ maxLength: 160, label: 'Job title' }),
    companyName: f.string({ maxLength: 200, label: 'Company' }),
    domain: f.string({ maxLength: 253, label: 'Company domain' }),
    emailVerdict: f.enum(EMAIL_VERDICTS, { label: 'Email check' }),
    verdictDetail: f.string({ maxLength: 60, label: 'Email check detail' }),
    checkedAt: f.datetime({ label: 'Checked at' }),
    attempts: f.number({ min: 0, max: 10, integer: true, label: 'Check attempts' }),
    outcome: f.enum(PERSON_OUTCOMES, { required: true, label: 'Outcome' }),
    dropReason: f.enum(DROP_REASONS, { label: 'Why left out' }),
    leadRef: f.string({ maxLength: 300, label: 'Pipeline lead' }),
  },
})

export const listeningStreams = defineCollection({
  label: 'Listening streams',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:analyst', 'admin', 'app'],
  },
  lifecycle: {
    field: 'status',
    initial: 'active',
    transitions: {
      pauseStream: { from: ['active'], to: 'paused', by: ['role:analyst', 'admin', 'app'] },
      resumeStream: { from: ['paused'], to: 'active', by: ['role:analyst', 'admin', 'app'] },
      archiveStream: { from: ['active', 'paused'], to: 'archived', by: ['role:analyst', 'admin', 'app'] },
    },
  },
  fields: {
    name: f.string({ required: true, maxLength: 160, search: true, label: 'Stream name' }),
    marketRef: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
    sourceKind: f.enum(STREAM_SOURCES, { required: true, label: 'Source kind' }),
    query: f.string({ required: true, maxLength: 400, label: 'Search query' }),
    minIntentWeight: f.number({ required: true, min: 1, max: 100, integer: true, label: 'Minimum intent weight' }),
    status: f.enum(STREAM_STATUSES, { required: true, label: 'Status' }),
    lastScannedAt: f.datetime({ label: 'Last scanned at' }),
  },
})

export const tamCandidates = defineCollection({
  label: 'TAM candidates',
  classification: 'sensitive',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:analyst', 'admin', 'app'],
    sensitive: ['role:analyst', 'admin', 'app'],
  },
  lifecycle: {
    field: 'status',
    initial: 'queued',
    transitions: {
      markEnriched: { from: ['queued'], to: 'enriched', by: ['role:analyst', 'admin', 'app'] },
      promoteCandidate: { from: ['enriched'], to: 'promoted', by: ['role:analyst', 'admin', 'app'] },
      discardCandidate: { from: ['queued', 'enriched'], to: 'discarded', by: ['role:analyst', 'admin', 'app'] },
    },
  },
  fields: {
    companyName: f.string({ required: true, maxLength: 200, search: true, label: 'Company name' }),
    domain: f.string({ required: true, maxLength: 253, search: true, label: 'Normalized domain' }),
    website: f.string({ maxLength: 500, label: 'Company website' }),
    marketRef: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
    source: f.string({ required: true, maxLength: 80, label: 'Discovery source' }),
    tier: f.enum(ACCOUNT_TIERS, { required: true, label: 'Target tier' }),
    industry: f.string({ maxLength: 120, label: 'Industry' }),
    employeeCount: f.number({ min: 0, integer: true, label: 'Estimated employees' }),
    fundingStage: f.string({ maxLength: 120, label: 'Funding stage' }),
    techStack: f.string({ maxLength: 500, label: 'Detected technology stack' }),
    championName: f.string({ maxLength: 160, sensitive: 'personal', label: 'Contact / former champion name' }),
    championEmail: f.string({ maxLength: 254, sensitive: 'personal', label: 'Contact / former champion email' }),
    championRoleTitle: f.string({ maxLength: 160, label: 'New role title' }),
    championPreviousCompany: f.string({ maxLength: 200, label: 'Previous champion company' }),
    icpFitScore: f.number({ min: 0, max: 100, integer: true, label: 'ICP fit score' }),
    dossierSummary: f.text({ maxLength: 4_000, label: 'Waterfall research dossier' }),
    accountRef: f.string({ maxLength: 300, label: 'Pipeline account ref (account@1)' }),
    leadRef: f.string({ maxLength: 300, label: 'Pipeline lead ref (lead@1)' }),
    status: f.enum(CANDIDATE_STATUSES, { required: true, label: 'Status' }),
  },
})

export const signalEvents = defineCollection({
  label: 'Signal events journal',
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:analyst', 'admin', 'app'],
  },
  fields: {
    domain: f.string({ required: true, maxLength: 253, search: true, label: 'Company domain' }),
    companyName: f.string({ maxLength: 200, label: 'Company name' }),
    accountRef: f.string({ maxLength: 300, label: 'Pipeline account ref (account@1)' }),
    leadRef: f.string({ maxLength: 300, label: 'Pipeline lead ref (lead@1)' }),
    stream: f.ref('listeningStreams', { onDelete: 'restrict', label: 'Listening stream' }),
    category: f.enum(SIGNAL_CATEGORIES, { required: true, label: 'Signal category' }),
    weight: f.number({ required: true, min: -100, max: 100, integer: true, label: 'Intent weight' }),
    summary: f.text({ required: true, maxLength: 2_000, label: 'Signal summary' }),
    emailVerdict: f.enum(EMAIL_VERDICTS, { label: 'Email check' }),
    sourceUrl: f.string({ maxLength: 500, label: 'Public source URL' }),
    replayUrl: f.string({ maxLength: 500, label: 'Privacy-masked session replay deep-link' }),
    draftReply: f.text({ maxLength: 3_000, label: 'Suggested helpful response' }),
    proposalId: f.string({ maxLength: 200, label: 'Pipeline proposal ID' }),
  },
})

export default defineApp({
  name: 'Signals',
  description:
    'Lead sourcing from each market’s customer profile with checked business emails, dynamic TAM waterfall enrichment, community/job/champion listening, PLG product-qualified-account signals and privacy-masked session-replay intent for OpenGTM.',
  services: ['ai', 'web', 'http'],
  models: [MODEL],
  roles: {
    analyst: {
      label: 'Signals Analyst',
      description: 'Manages lead sourcing per market, listening streams, TAM enrichment waterfalls, PLG/replay rules and social reply proposals.',
      default: 'manager',
    },
  },
  surfaces: {
    'record:account@1': { title: 'Signals & Replay' },
    'record:lead@1': { title: 'Signals & Replay' },
  },
  collections: {
    providerConfig,
    sourcingPlans,
    sourcingRuns,
    sourcingTally,
    sourcedPeople,
    listeningStreams,
    tamCandidates,
    signalEvents,
  },
  widgets: {
    hotSignals: {
      title: 'Hot Signals & PLG Intent',
      description: 'Live radar of enriched TAM accounts, community intent hits, PLG milestones and session-replay friction.',
    },
  },
  contracts: {
    defines: {
      'market@1': marketContract,
      'account@1': accountContract,
      'lead@1': leadContract,
      'knowledge@1': knowledgeContract,
    },
    asks: ['market@1', 'account@1', 'lead@1', 'knowledge@1'],
  },
})
