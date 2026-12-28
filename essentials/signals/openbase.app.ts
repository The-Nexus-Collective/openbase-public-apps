import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { accountContract, ACCOUNT_TIERS, CONTACT_BASES, leadContract, marketContract, messageContract } from './shared/contracts'
import { organizationContract, personContract } from './shared/crm-contracts'
import { knowledgeContract } from './shared/knowledge'
import { leadV2Contract, targetAccountContract } from './shared/outbound-contracts'
import { COMPANY_SIZES, SENIORITIES } from './shared/people-search'
import { SURFACE_TITLES } from './shared/surfaces'

export { ACCOUNT_TIERS, CONTACT_BASES }
export const MODEL = 'anthropic/claude-sonnet-5.6'
export const FAST_MODEL = 'openbase:fast'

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

export const SOURCING_SOURCES = ['apollo', 'places', 'llm_research'] as const
export const EMAIL_VERDICTS = ['valid', 'catch_all', 'risky', 'invalid', 'unknown'] as const
export const UNCERTAIN_EMAIL_POLICIES = ['skip', 'add'] as const
export const SOURCING_STATUSES = ['active', 'paused'] as const
export const RUN_STATUSES = ['running', 'done', 'pool_full', 'budget_reached', 'exhausted', 'needs_setup', 'failed', 'stopped'] as const
export const PERSON_OUTCOMES = ['added', 'dropped', 'retry', 'pending', 'held'] as const
export const CANDIDATE_STAGES = ['discovered', 'place_lookup', 'extracting', 'ai_extract', 'verifying', 'dossier', 'ingesting', 'done'] as const
export const DOSSIER_STATUSES = ['pending', 'building', 'ready', 'failed'] as const
export const REFRESH_STATUSES = ['idle', 'running', 'done', 'superseded', 'budget_reached', 'failed'] as const
export const BUDGET_STEP_KINDS = ['places_page', 'millionverifier', 'apollo_reveal', 'web_search', 'web_read', 'ai_fast', 'ai_standard'] as const
export const BUDGET_RESERVATION_STATUSES = ['reserved', 'settled', 'uncertain', 'released'] as const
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
  'closed',
  'no_website',
  'platform_domain',
  'redirected_domain',
  'blocked',
  'cooldown',
  'contacted_90d',
  'read_failed',
  'no_dossier',
  'judge_rejected',
  'ambiguous_person',
] as const

export const providerConfig = defineCollection({
  label: 'Signal provider configuration', titles: { de: 'Einstellungen der Signalanbieter', pl: 'Konfiguracja dostawców sygnałów', nb: 'Oppsett for signalleverandører' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['role:analyst', 'admin', 'app'],
    write: ['admin', 'app'],
  },
  unique: [['scope']],
  removed: ['bouncerApiKey', 'googlePlacesApiKey', 'millionVerifierApiKey', 'apolloApiKey', 'enrichmentApiKey'],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    enrichmentEndpointUrl: f.string({ maxLength: 500, label: 'Firmographic enrichment API URL' }),
    replayBaseUrl: f.string({ maxLength: 500, label: 'Session replay app base URL' }),
    consentDomains: f.string({ maxLength: 500, label: 'Domains covered by statistics snippet' }),
    snippetKey: f.string({ maxLength: 80, label: 'Hosting snippet key' }),
    plgHookId: f.string({ maxLength: 120, label: 'PLG milestone webhook ID' }),
    plgHookUrl: f.string({ maxLength: 500, label: 'PLG milestone webhook URL' }),
    replayHookId: f.string({ maxLength: 120, label: 'Session replay webhook ID' }),
    replayHookUrl: f.string({ maxLength: 500, label: 'Session replay webhook URL' }),
    dailyLookupBudget: f.number({ min: 0, max: 100_000, integer: true, label: 'Paid lookups per day (all markets)' }),
  },
})

export const sourcingPlans = defineCollection({
  label: 'Lead sourcing per market and angle', titles: { de: 'Lead-Beschaffung je Markt und Ansatz', pl: 'Pozyskiwanie leadów według rynku i podejścia', nb: 'Leadinnhenting per marked og vinkel' },
  classification: 'personal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:analyst', 'admin', 'app'],
  },
  unique: [['marketRef', 'messageRef', 'source']],
  fields: {
    marketRef: f.string({ required: true, maxLength: 300, label: 'Market' }),
    marketName: f.string({ required: true, maxLength: 160, search: true, label: 'Market name' }),
    messageRef: f.string({ maxLength: 300, label: 'Messaging angle' }),
    messageName: f.string({ maxLength: 160, search: true, label: 'Messaging angle name' }),
    source: f.enum(SOURCING_SOURCES, { label: 'Sourcing source' }),
    titles: f.json<string[]>({ label: 'Job titles' }),
    seniorities: f.enums(SENIORITIES, { label: 'Seniority' }),
    industries: f.json<string[]>({ label: 'Industries' }),
    locations: f.json<string[]>({ label: 'Countries or regions' }),
    companySizes: f.enums(COMPANY_SIZES, { label: 'Company size (employees)' }),
    placesQueries: f.json<string[]>({ label: 'Places search terms' }),
    placesLocalities: f.json<string[]>({ label: 'Priority localities' }),
    onlyThesePlaces: f.boolean({ label: 'Only search listed places' }),
    placesLocalityCursor: f.number({ min: 0, integer: true, label: 'Next locality cursor' }),
    placesQueryCursor: f.number({ min: 0, integer: true, label: 'Next search term cursor' }),
    researchHints: f.json<string[]>({ label: 'LLM research hints' }),
    researchMaxRounds: f.number({ min: 1, max: 8, integer: true, label: 'Max LLM research rounds' }),
    researchRunCapCents: f.number({ min: 1, max: 10_000, integer: true, label: 'Per-run LLM research cap (EUR cents)' }),
    blockedDomains: f.json<string[]>({ label: 'Blocked domains' }),
    blockedPlaceTypes: f.json<string[]>({ label: 'Blocked business types' }),
    dailyTarget: f.number({ required: true, min: 1, max: 500, integer: true, label: 'Fresh leads to keep ready' }),
    uncertainEmails: f.enum(UNCERTAIN_EMAIL_POLICIES, { required: true, label: 'Addresses the check cannot confirm (catch-all or risky)' }),
    nextPage: f.number({ required: true, min: 1, max: 500, integer: true, label: 'Next search page' }),
    status: f.enum(SOURCING_STATUSES, { required: true, label: 'Daily sourcing' }),
    runsAs: f.person({ label: 'Runs every morning as' }),
    lastCollectedAt: f.datetime({ label: 'Last collected at' }),
  },
})

export const marketLocalities = defineCollection({
  label: 'Cached major localities per market', titles: { de: 'Zwischengespeicherte größere Orte je Markt', pl: 'Zapisane większe miejscowości na rynek', nb: 'Mellomlagrede større steder per marked' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:analyst', 'admin', 'app'],
  },
  unique: [['marketRef']],
  fields: {
    marketRef: f.string({ required: true, maxLength: 300, label: 'Market' }),
    countryName: f.string({ maxLength: 160, label: 'Market or country name' }),
    language: f.string({ maxLength: 16, label: 'Market language' }),
    localities: f.json<string[]>({ required: true, label: 'Major localities' }),
    cachedAt: f.datetime({ required: true, label: 'Cached at' }),
  },
})

export const marketBudgets = defineCollection({
  label: 'Per-market sourcing spend caps and usage', titles: { de: 'Ausgabengrenzen und Verbrauch der Beschaffung je Markt', pl: 'Limity wydatków i zużycie pozyskiwania na rynek', nb: 'Utgiftstak og forbruk for innhenting per marked' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:analyst', 'admin', 'app'],
  },
  unique: [['marketRef']],
  fields: {
    marketRef: f.string({ required: true, maxLength: 300, label: 'Market' }),
    marketName: f.string({ maxLength: 160, label: 'Market name' }),
    dailyCapCents: f.number({ required: true, min: 0, max: 100_000_000, integer: true, label: 'Daily spend cap (EUR cents)' }),
    monthlyCapCents: f.number({ required: true, min: 0, max: 1_000_000_000, integer: true, label: 'Monthly spend cap (EUR cents)' }),
    dayKey: f.date({ required: true, label: 'Current UTC day' }),
    daySpentCents: f.number({ required: true, min: 0, integer: true, label: 'Spent and reserved today (EUR cents)' }),
    monthKey: f.string({ required: true, maxLength: 7, label: 'Current UTC month (YYYY-MM)' }),
    monthSpentCents: f.number({ required: true, min: 0, integer: true, label: 'Spent and reserved this month (EUR cents)' }),
    periodCounters: f.json<Record<string, number>>({ label: 'Period-keyed spend counters (day:YYYY-MM-DD, month:YYYY-MM)' }),
    bufferDays: f.number({ min: 1, max: 30, integer: true, label: 'Target lead buffer (days)' }),
  },
})

export const budgetReservations = defineCollection({
  label: 'Paid step budget reservations', titles: { de: 'Budgetreservierungen für bezahlte Schritte', pl: 'Rezerwacje budżetu płatnych kroków', nb: 'Budsjettreservasjoner for betalte steg' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['role:analyst', 'admin', 'app'],
    write: ['role:analyst', 'admin', 'app'],
  },
  fields: {
    marketRef: f.string({ required: true, maxLength: 300, label: 'Market' }),
    dayKey: f.date({ required: true, label: 'UTC day' }),
    monthKey: f.string({ required: true, maxLength: 7, label: 'UTC month' }),
    stepKind: f.enum(BUDGET_STEP_KINDS, { required: true, label: 'Paid step kind' }),
    status: f.enum(BUDGET_RESERVATION_STATUSES, { required: true, label: 'Reservation status' }),
    reservedCents: f.number({ required: true, min: 0, integer: true, label: 'Reserved EUR cents' }),
    actualCents: f.number({ min: 0, integer: true, label: 'Settled EUR cents' }),
    runRef: f.string({ maxLength: 120, label: 'Run ID' }),
  },
})

export const sourcingRuns = defineCollection({
  label: 'Lead sourcing runs', titles: { de: 'Läufe der Lead-Beschaffung', pl: 'Przebiegi pozyskiwania leadów', nb: 'Kjøringer av leadinnhenting' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:analyst', 'admin', 'app'],
  },
  unique: [['activeLockKey'], ['scheduleSlotKey']],
  fields: {
    plan: f.ref('sourcingPlans', { required: true, label: 'Sourcing plan' }),
    day: f.date({ required: true, label: 'Day' }),
    started: f.enum(['daily', 'weekly', 'by_hand'], { required: true, label: 'Started' }),
    status: f.enum(RUN_STATUSES, { required: true, label: 'Status' }),
    goal: f.number({ required: true, min: 0, integer: true, label: 'Leads needed' }),
    message: f.string({ maxLength: 500, label: 'What happened' }),
    runState: f.json<Record<string, unknown>>({ label: 'Non-personal run phase and counts' }),
    activeLockKey: f.string({ maxLength: 160, label: 'Active run lock key' }),
    scheduleSlotKey: f.string({ maxLength: 200, label: 'Schedule slot deduplication key' }),
  },
})

export const sourcingRunWorkspaces = defineCollection({
  label: 'Temporary sourcing run working data', titles: { de: 'Temporäre Arbeitsdaten von Beschaffungsläufen', pl: 'Tymczasowe dane robocze przebiegów pozyskiwania', nb: 'Midlertidige arbeidsdata for innhentingskjøringer' },
  classification: 'sensitive',
  writes: 'actions',
  trash: { purgeAfterDays: 1 },
  access: {
    owner: 'initiator',
    read: ['owner', 'admin', 'app'],
    write: ['owner', 'admin', 'app'],
    sensitive: ['owner', 'admin', 'app'],
  },
  unique: [['runId']],
  fields: {
    runId: f.string({ required: true, maxLength: 120, label: 'Sourcing run ID' }),
    initiator: f.person({ label: 'Run initiator' }),
    expiresAt: f.datetime({ required: true, label: 'Working data expires at' }),
    workingData: f.json<Record<string, unknown>>({
      sensitive: 'personal',
      label: 'Temporary research excerpts and candidate working state',
    }),
  },
})

export const TALLY_AMOUNTS = ['found', 'gatesPassed', 'emailsFound', 'verified', 'dossiersReady', 'dropped', 'added', 'lookups', 'pages', 'steps'] as const

/** One entry per run step; a run's funnel counts and the paid lookups of a day are balances of it. */
export const sourcingTally = defineCollection({
  label: 'Lead sourcing tally', titles: { de: 'Zählung der Lead-Beschaffung', pl: 'Licznik pozyskiwania leadów', nb: 'Opptelling av leadinnhenting' },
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
    found: f.number({ required: true, min: 0, integer: true, label: 'Candidates found' }),
    gatesPassed: f.number({ required: true, min: 0, integer: true, backfill: 0, label: 'Passed gates' }),
    emailsFound: f.number({ required: true, min: 0, integer: true, backfill: 0, label: 'Emails extracted' }),
    verified: f.number({ required: true, min: 0, integer: true, label: 'Emails confirmed' }),
    dossiersReady: f.number({ required: true, min: 0, integer: true, backfill: 0, label: 'Dossiers ready' }),
    dropped: f.number({ required: true, min: 0, integer: true, label: 'Left out' }),
    added: f.number({ required: true, min: 0, integer: true, label: 'Added to Pipeline' }),
    lookups: f.number({ required: true, min: 0, integer: true, label: 'Paid lookups used' }),
    pages: f.number({ required: true, min: 0, integer: true, label: 'Search pages read' }),
    steps: f.number({ required: true, min: 0, integer: true, label: 'Steps' }),
  },
  amounts: [...TALLY_AMOUNTS],
})

export const sourcedPeople = defineCollection({
  label: 'People found by lead sourcing', titles: { de: 'Durch Lead-Beschaffung gefundene Personen', pl: 'Osoby znalezione przy pozyskiwaniu leadów', nb: 'Personer funnet ved leadinnhenting' },
  classification: 'sensitive',
  writes: 'actions',
  access: {
    read: ['role:analyst', 'admin', 'app'],
    write: ['role:analyst', 'admin', 'app'],
    sensitive: ['role:analyst', 'admin', 'app'],
  },
  unique: [['personKey']],
  fields: {
    personKey: f.string({ required: true, maxLength: 160, label: 'Provider candidate key' }),
    plan: f.ref('sourcingPlans', { required: true, label: 'Sourcing plan' }),
    run: f.ref('sourcingRuns', { onDelete: 'nullify', label: 'Run' }),
    stage: f.enum(CANDIDATE_STAGES, { label: 'Processing stage' }),
    workState: f.json<Record<string, unknown>>({ sensitive: 'personal', label: 'Temporary extraction state' }),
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
    dossierStatus: f.enum(DOSSIER_STATUSES, { label: 'Dossier status' }),
    dossierFactsCount: f.number({ min: 0, integer: true, label: 'Dossier facts written' }),
    dossierBuiltAt: f.datetime({ label: 'Dossier built at' }),
    accountRef: f.string({ maxLength: 300, label: 'Pipeline account (legacy account@1)' }),
    leadRef: f.string({ maxLength: 300, label: 'Pipeline lead (legacy lead@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization (organization@1)' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person (person@1)' }),
    targetAccountRef: f.string({ maxLength: 300, label: 'Pipeline target account (target-account@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Pipeline lead (lead@2)' }),
  },
})

export const dossierRefreshes = defineCollection({
  label: 'Lead dossier refreshes', titles: { de: 'Aktualisierungen von Lead-Dossiers', pl: 'Odświeżenia dossier leadów', nb: 'Oppdateringer av lead-dossierer' },
  classification: 'sensitive',
  writes: 'actions',
  access: {
    read: ['role:analyst', 'admin', 'app'],
    write: ['role:analyst', 'admin', 'app'],
    sensitive: ['role:analyst', 'admin', 'app'],
  },
  unique: [['leadRef']],
  fields: {
    leadRef: f.string({ required: true, maxLength: 300, label: 'Pipeline lead' }),
    accountRef: f.string({ maxLength: 300, label: 'Pipeline account (legacy account@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization (organization@1)' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person (person@1)' }),
    targetAccountRef: f.string({ maxLength: 300, label: 'Pipeline target account (target-account@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Pipeline lead (lead@2)' }),
    marketRef: f.string({ maxLength: 300, label: 'Market' }),
    lastHandledRequestedAt: f.datetime({ label: 'Last handled dossier request timestamp' }),
    completedAt: f.datetime({ label: 'Last refresh completed at' }),
    status: f.enum(REFRESH_STATUSES, { required: true, label: 'Refresh status' }),
    factsCount: f.number({ min: 0, integer: true, label: 'Facts written' }),
    refreshState: f.json<Record<string, unknown>>({ sensitive: 'personal', label: 'Temporary refresh state' }),
  },
})

export const listeningStreams = defineCollection({
  label: 'Listening streams', titles: { de: 'Listening-Streams', pl: 'Strumienie nasłuchu', nb: 'Lyttestrømmer' },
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
  label: 'TAM candidates', titles: { de: 'TAM-Kandidaten', pl: 'Kandydaci TAM', nb: 'TAM-kandidater' },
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
    accountRef: f.string({ maxLength: 300, label: 'Pipeline account ref (legacy account@1)' }),
    leadRef: f.string({ maxLength: 300, label: 'Pipeline lead ref (legacy lead@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref (organization@1)' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref (person@1)' }),
    targetAccountRef: f.string({ maxLength: 300, label: 'Pipeline target account ref (target-account@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Pipeline lead ref (lead@2)' }),
    status: f.enum(CANDIDATE_STATUSES, { required: true, label: 'Status' }),
  },
})

export const signalEvents = defineCollection({
  label: 'Signal events journal', titles: { de: 'Journal der Signalereignisse', pl: 'Dziennik zdarzeń sygnałów', nb: 'Logg over signalhendelser' },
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
    accountRef: f.string({ maxLength: 300, label: 'Pipeline account ref (legacy account@1)' }),
    leadRef: f.string({ maxLength: 300, label: 'Pipeline lead ref (legacy lead@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref (organization@1)' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref (person@1)' }),
    targetAccountRef: f.string({ maxLength: 300, label: 'Pipeline target account ref (target-account@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Pipeline lead ref (lead@2)' }),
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

export const crmSyncState = defineCollection({
  label: 'CRM contract sync state', titles: { de: 'Stand des CRM-Abgleichs', pl: 'Stan synchronizacji z CRM', nb: 'Status for CRM-synkronisering' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['role:analyst', 'admin', 'app'],
    write: ['role:analyst', 'admin', 'app'],
  },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    leadSyncCursor: f.string({ maxLength: 300, label: 'lead@2 changes cursor' }),
    lastReconciledAt: f.datetime({ label: 'Last legacy ref reconcile at' }),
  },
})

export default defineApp({
  name: 'Signals',
  description:
    'Lead sourcing per market and messaging angle via Google Places, weekly agentic LLM web research and Apollo, MillionVerifier email checks, cited lead dossiers with refresh triggers, demand-based allocation and per-market EUR spend caps, dynamic TAM waterfall enrichment, community/job/champion listening, PLG signals and session-replay intent for OpenGTM.',
  services: ['ai', 'web', 'http'],
  connectors: ['http_api'],
  models: [MODEL, FAST_MODEL],
  roles: {
    analyst: {
      label: 'Signals Analyst', titles: { de: 'Signalanalyse', pl: 'Analityk sygnałów', nb: 'Signalanalyse' },
      description: 'Manages lead sourcing per market and angle, listening streams, TAM enrichment waterfalls, PLG/replay rules and social reply proposals.', descriptions: { de: 'Verwaltet Lead-Beschaffung je Markt und Ansatz, Listening-Streams, TAM-Anreicherungskaskaden, PLG-/Replay-Regeln und Vorschläge für Antworten in sozialen Medien.', pl: 'Zarządza pozyskiwaniem leadów według rynku i podejścia, strumieniami nasłuchu, kaskadami wzbogacania TAM, regułami PLG/replay i propozycjami odpowiedzi w mediach społecznościowych.', nb: 'Styrer leadinnhenting per marked og vinkel, lyttestrømmer, TAM-berikingskaskader, PLG-/replay-regler og forslag til svar i sosiale medier.' },
      default: 'admin',
    },
  },
  surfaces: {
    'nav:organization@1': { title: SURFACE_TITLES.nav.en, titles: SURFACE_TITLES.nav },
    'record:organization@1': { title: SURFACE_TITLES.record.en, titles: SURFACE_TITLES.record },
    'record:person@1': { title: SURFACE_TITLES.record.en, titles: SURFACE_TITLES.record },
  },
  collections: {
    providerConfig,
    sourcingPlans,
    marketLocalities,
    marketBudgets,
    budgetReservations,
    sourcingRuns,
    sourcingRunWorkspaces,
    sourcingTally,
    sourcedPeople,
    dossierRefreshes,
    listeningStreams,
    tamCandidates,
    signalEvents,
    crmSyncState,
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
      'message@1': messageContract,
      'account@1': accountContract,
      'lead@1': leadContract,
      'target-account@1': targetAccountContract,
      'lead@2': leadV2Contract,
      'organization@1': organizationContract,
      'person@1': personContract,
      'knowledge@1': knowledgeContract,
    },
    asks: ['market@1', 'message@1', 'target-account@1', 'lead@2', 'organization@1', 'person@1', 'knowledge@1'],
    callsAsApp: ['market@1', 'message@1', 'target-account@1', 'lead@2', 'organization@1'],
  },
})
