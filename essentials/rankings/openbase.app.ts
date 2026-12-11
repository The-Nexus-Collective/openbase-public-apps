import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { accountContract, marketContract, messageContract, pageContract } from './shared/contracts'
import { organizationContract } from './shared/crm-contracts'
import { knowledgeContract } from './shared/knowledge'
import { AI_ENGINES, APP_ENGINES, CITATION_SOURCES, RANK_PROVIDERS } from './shared/visibility'
import { SURFACE_TITLES } from './shared/surfaces'

export const MODEL = 'anthropic/claude-sonnet-5.5'
export const ANSWER_ENGINE_MODEL = 'perplexity/sonar'
export const EXTRACT_MODEL = 'openbase:fast'

export const PROMPT_STATUSES = ['active', 'paused', 'archived'] as const
export const PAGE_STATUSES = ['draft', 'published', 'archived'] as const
export const CALCULATOR_STATUSES = ['draft', 'live', 'archived'] as const
export const RUN_STATUSES = ['running', 'collecting', 'completed', 'stopped'] as const
export const ANSWER_TASK_STATUSES = ['waiting', 'done', 'failed'] as const

export const integrations = defineCollection({
  label: 'Settings', titles: { de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    callers: f.apps({ label: 'Apps allowed to draft and publish answer pages' }),
    brandDomain: f.string({ maxLength: 253, label: 'Your website domain' }),
    brandName: f.string({ maxLength: 160, label: 'Brand or product name looked for in AI answers' }),
    brandAliases: f.string({ maxLength: 500, label: 'Other names or domains of your brand' }),
    competitors: f.text({ maxLength: 2_000, label: 'Competitors to watch, names or domains' }),
    rankProvider: f.enum(RANK_PROVIDERS, { label: 'Where search positions come from' }),
    hasSearchAccount: f.boolean({ label: 'DataForSEO account saved' }),
    rankDepth: f.number({ min: 20, max: 100, integer: true, label: 'Search positions checked' }),
    askApps: f.boolean({ label: 'Also ask the ChatGPT and Gemini apps' }),
    monthlyBudgetUsd: f.number({ min: 0, max: 10_000, label: 'Monthly limit for DataForSEO (USD)' }),
    spentUsd: f.number({ min: 0, label: 'Spent at DataForSEO this month (USD)' }),
    spentMonth: f.string({ maxLength: 7, label: 'Month of that spend (YYYY-MM)' }),
    budgetReachedAt: f.datetime({ label: 'Monthly limit reached at' }),
    weeklySummary: f.text({ maxLength: 4_000, label: 'Latest weekly summary' }),
    weeklySummaryAt: f.datetime({ label: 'Weekly summary written at' }),
  },
})

export const searchAccounts = defineCollection({
  label: 'DataForSEO account', titles: { de: 'DataForSEO-Konto', pl: 'Konto DataForSEO', nb: 'DataForSEO-konto' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['admin', 'app'], write: ['admin', 'app'], sensitive: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    login: f.string({ required: true, maxLength: 200, sensitive: 'personal', label: 'DataForSEO API login' }),
    password: f.string({ required: true, maxLength: 400, sensitive: 'personal', label: 'DataForSEO API password' }),
  },
})

export const visibilityPrompts = defineCollection({
  label: 'Tracked questions and keywords', titles: { de: 'Beobachtete Fragen und Keywords', pl: 'Śledzone pytania i słowa kluczowe', nb: 'Fulgte spørsmål og nøkkelord' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:editor', 'admin', 'app'],
  },
  lifecycle: {
    field: 'status',
    initial: 'active',
    transitions: {
      pausePrompt: { from: ['active'], to: 'paused', by: ['role:editor', 'admin', 'app'] },
      resumePrompt: { from: ['paused'], to: 'active', by: ['role:editor', 'admin', 'app'] },
      archivePrompt: { from: ['active', 'paused'], to: 'archived', by: ['role:editor', 'admin', 'app'] },
    },
  },
  fields: {
    query: f.string({ required: true, maxLength: 300, search: true, label: 'Buyer question or search keyword' }),
    market: f.string({ maxLength: 200, label: 'Playbooks market' }),
    marketName: f.string({ maxLength: 120, label: 'Market' }),
    countryCode: f.string({ maxLength: 2, label: 'Country' }),
    languageCode: f.string({ maxLength: 8, label: 'Language' }),
    message: f.string({ maxLength: 200, label: 'Playbooks messaging angle' }),
    targetDomain: f.string({ required: true, maxLength: 253, label: 'Website measured' }),
    latestOrganicRank: f.number({ min: 0, max: 100, integer: true, label: 'Latest search position (0 = not found)' }),
    latestRankProvider: f.enum(RANK_PROVIDERS, { label: 'Source of the latest search position' }),
    latestRankingUrl: f.string({ maxLength: 500, label: 'Page found at that position' }),
    latestAiCited: f.boolean({ label: 'Linked as a source in the latest AI answers' }),
    latestAiMentioned: f.boolean({ label: 'Named in the latest AI answers' }),
    latestAiEngines: f.string({ maxLength: 200, label: 'AI engines of the latest answers' }),
    latestCompetitors: f.string({ maxLength: 500, label: 'Competitors in the latest AI answers' }),
    lastCheckedAt: f.datetime({ label: 'Last checked at' }),
    status: f.enum(PROMPT_STATUSES, { required: true, label: 'Status' }),
  },
})

export const citationLogs = defineCollection({
  label: 'AI answers', titles: { de: 'KI-Antworten', pl: 'Odpowiedzi AI', nb: 'KI-svar' },
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:editor', 'admin', 'app'],
  },
  fields: {
    prompt: f.ref('visibilityPrompts', { required: true, onDelete: 'restrict', label: 'Tracked question' }),
    engine: f.enum(AI_ENGINES, { label: 'AI engine asked' }),
    organicRank: f.number({ min: 0, max: 100, integer: true, label: 'Search position (earlier estimates only)' }),
    brandMentioned: f.boolean({ label: 'Brand named in the answer' }),
    aiCited: f.boolean({ required: true, label: 'Brand linked as a source' }),
    competitorsCited: f.string({ maxLength: 500, label: 'Competitors named or linked' }),
    citedUrls: f.text({ maxLength: 4_000, label: 'Sources of the answer' }),
    citationSource: f.enum(CITATION_SOURCES, { label: 'Where the sources come from' }),
    answerExcerpt: f.text({ maxLength: 4_000, label: 'Answer as given' }),
    run: f.string({ maxLength: 64, label: 'Check run' }),
    countryCode: f.string({ maxLength: 2, label: 'Country' }),
    languageCode: f.string({ maxLength: 8, label: 'Language' }),
    errorNote: f.string({ maxLength: 500, label: 'Why there is no answer' }),
    checkedAt: f.datetime({ label: 'Asked at' }),
  },
})

export const rankChecks = defineCollection({
  label: 'Search positions', titles: { de: 'Suchpositionen', pl: 'Pozycje w wyszukiwarce', nb: 'Søkeposisjoner' },
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['admin', 'app'],
  },
  fields: {
    prompt: f.ref('visibilityPrompts', { required: true, onDelete: 'restrict', label: 'Tracked keyword' }),
    provider: f.enum(RANK_PROVIDERS, { required: true, label: 'Source' }),
    position: f.number({ required: true, min: 0, max: 100, integer: true, label: 'Position (0 = not found)' }),
    depth: f.number({ required: true, min: 1, max: 100, integer: true, label: 'Positions checked' }),
    rankingUrl: f.string({ maxLength: 500, label: 'Page found' }),
    topDomains: f.string({ maxLength: 500, label: 'Top 5 websites' }),
    run: f.string({ maxLength: 64, label: 'Check run' }),
    countryCode: f.string({ maxLength: 2, label: 'Country' }),
    languageCode: f.string({ maxLength: 8, label: 'Language' }),
    note: f.string({ maxLength: 500, label: 'Note' }),
    checkedAt: f.datetime({ required: true, label: 'Checked at' }),
  },
})

export const visibilityRuns = defineCollection({
  label: 'Check runs', titles: { de: 'Prüfläufe', pl: 'Przebiegi kontroli', nb: 'Kontrollkjøringer' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:editor', 'admin', 'app'],
  },
  lifecycle: {
    field: 'status',
    initial: 'running',
    transitions: {
      collectRun: { from: ['running'], to: 'collecting', by: ['app'] },
      completeRun: { from: ['running', 'collecting'], to: 'completed', by: ['app'] },
      stopRun: { from: ['running', 'collecting'], to: 'stopped', by: ['role:editor', 'admin', 'app'] },
    },
  },
  fields: {
    kind: f.enum(['manual', 'weekly'], { required: true, label: 'Started by' }),
    promptIds: f.text({ required: true, maxLength: 20_000, label: 'Questions in this run' }),
    totalPrompts: f.number({ required: true, min: 0, integer: true, label: 'Questions' }),
    processedPrompts: f.number({ required: true, min: 0, integer: true, label: 'Questions checked' }),
    collectAttempts: f.number({ min: 0, integer: true, label: 'Times app answers were collected' }),
    budgetReached: f.boolean({ label: 'Monthly DataForSEO limit reached' }),
    summary: f.text({ maxLength: 4_000, label: 'Summary' }),
    completedAt: f.datetime({ label: 'Finished at' }),
    status: f.enum(RUN_STATUSES, { required: true, label: 'Status' }),
  },
})

export const answerTasks = defineCollection({
  label: 'App answers on their way', titles: { de: 'App-Antworten unterwegs', pl: 'Odpowiedzi aplikacji w drodze', nb: 'Appsvar på vei' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['app'],
  },
  fields: {
    run: f.ref('visibilityRuns', { required: true, onDelete: 'restrict', label: 'Check run' }),
    prompt: f.ref('visibilityPrompts', { required: true, onDelete: 'restrict', label: 'Tracked question' }),
    engine: f.enum(APP_ENGINES, { required: true, label: 'App' }),
    taskId: f.string({ required: true, maxLength: 100, label: 'DataForSEO task' }),
    state: f.enum(ANSWER_TASK_STATUSES, { required: true, label: 'State' }),
    countryCode: f.string({ maxLength: 2, label: 'Country' }),
    languageCode: f.string({ maxLength: 8, label: 'Language' }),
  },
})

export const seoPages = defineCollection({
  label: 'SEO & GEO authority pages', titles: { de: 'SEO- & GEO-Autoritätsseiten', pl: 'Strony autorytetu SEO i GEO', nb: 'SEO- og GEO-autoritetssider' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['visitors:listed', 'members', 'app'],
    write: ['role:editor', 'admin', 'app'],
  },
  unique: [['path']],
  lifecycle: {
    field: 'status',
    initial: 'draft',
    transitions: {
      publishSeoPage: { from: ['draft'], to: 'published', by: ['role:editor', 'admin', 'app'] },
      archiveSeoPage: { from: ['draft', 'published'], to: 'archived', by: ['role:editor', 'admin', 'app'] },
      reopenSeoPage: { from: ['archived'], to: 'draft', by: ['role:editor', 'admin', 'app'] },
    },
  },
  fields: {
    path: f.string({ required: true, maxLength: 200, search: true, label: 'Public URL path' }),
    language: f.string({ required: true, maxLength: 16, label: 'BCP-47 language' }),
    title: f.string({ required: true, maxLength: 200, search: true, label: 'Page title' }),
    summary: f.text({ maxLength: 1_000, label: 'Meta & llms.txt summary' }),
    body: f.text({ required: true, maxLength: 40_000, label: 'Structured Markdown/HTML content' }),
    faqJson: f.text({ maxLength: 20_000, label: 'JSON-LD FAQ items ([{ question, answer }])' }),
    sourceObjection: f.string({ maxLength: 400, label: 'Originating buyer objection' }),
    market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
    message: f.string({ maxLength: 200, label: 'Playbooks message ref (message@1)' }),
    listed: f.boolean({ label: 'Listed for public visitors, sitemaps and AI crawlers' }),
    status: f.enum(PAGE_STATUSES, { required: true, label: 'Status' }),
  },
})

export const urlAudits = defineCollection({
  label: 'Technical SEO & GEO URL audits', titles: { de: 'Technische SEO- & GEO-URL-Prüfungen', pl: 'Techniczne audyty URL SEO i GEO', nb: 'Tekniske SEO- og GEO-URL-revisjoner' },
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:editor', 'admin', 'app'],
  },
  fields: {
    url: f.string({ required: true, maxLength: 500, search: true, label: 'Audited URL' }),
    seoScore: f.number({ required: true, min: 0, max: 100, integer: true, label: 'Technical SEO score' }),
    geoScore: f.number({ required: true, min: 0, max: 100, integer: true, label: 'GEO / AI citation readiness score' }),
    wordCount: f.number({ min: 0, integer: true, label: 'Extracted word count' }),
    recommendations: f.text({ required: true, maxLength: 3_000, label: 'Prioritized technical & GEO recommendations' }),
  },
})

export const calculators = defineCollection({
  label: 'Interactive campaign calculators', titles: { de: 'Interaktive Kampagnenrechner', pl: 'Interaktywne kalkulatory kampanii', nb: 'Interaktive kampanjekalkulatorer' },
  classification: 'internal',
  writes: 'actions',
  repos: true,
  access: {
    read: ['members', 'app'],
    write: ['role:editor', 'admin', 'app'],
  },
  unique: [['slug']],
  lifecycle: {
    field: 'status',
    initial: 'draft',
    transitions: {
      launchCalculator: { from: ['draft'], to: 'live', by: ['role:editor', 'admin', 'app'] },
      archiveCalculator: { from: ['draft', 'live'], to: 'archived', by: ['role:editor', 'admin', 'app'] },
    },
  },
  fields: {
    name: f.string({ required: true, maxLength: 160, search: true, label: 'Calculator name' }),
    slug: f.string({ required: true, maxLength: 80, label: 'URL slug' }),
    market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
    formulaSummary: f.text({ required: true, maxLength: 2_000, label: 'Interactive ROI / sizing model specification' }),
    gitUrl: f.string({ maxLength: 500, label: 'Record repository Git URL' }),
    status: f.enum(CALCULATOR_STATUSES, { required: true, label: 'Status' }),
  },
})

export default defineApp({
  name: 'Rankings',
  description:
    'Asks real AI answer engines your buyer questions and tracks Google search positions per market, publishes public answer pages (page@1), audits live URLs and creates interactive calculators.',
  services: ['ai', 'web', 'http'],
  models: [MODEL, ANSWER_ENGINE_MODEL, EXTRACT_MODEL],
  site: {
    sitemaps: ['sitemap.xml'],
  },
  roles: {
    editor: {
      label: 'SEO & Authority Editor', titles: { de: 'SEO- und Authority-Redaktion', pl: 'Redakcja SEO i autorytetu', nb: 'SEO- og autoritetsredaksjon' },
      description: 'Manages tracked questions and keywords, checks, answer pages, live URL audits and interactive calculators.', descriptions: { de: 'Verwaltet beobachtete Fragen und Keywords, Prüfungen, Antwortseiten, Live-URL-Prüfungen und interaktive Rechner.', pl: 'Zarządza śledzonymi pytaniami i słowami kluczowymi, kontrolami, stronami odpowiedzi, audytami URL na żywo i interaktywnymi kalkulatorami.', nb: 'Styrer fulgte spørsmål og nøkkelord, kontroller, svarsider, revisjoner av live-URL-er og interaktive kalkulatorer.' },
      default: 'admin',
    },
  },
  surfaces: {
    'nav:organization@1': { title: SURFACE_TITLES.nav.en, titles: SURFACE_TITLES.nav },
  },
  collections: {
    integrations,
    searchAccounts,
    visibilityPrompts,
    citationLogs,
    rankChecks,
    visibilityRuns,
    answerTasks,
    seoPages,
    urlAudits,
    calculators,
  },
  widgets: {
    visibilityPulse: {
      title: 'Search & AI Visibility',
      description: 'Shows tracked questions, AI citation share, share of voice and published answer pages.',
    },
  },
  contracts: {
    defines: {
      'market@1': marketContract,
      'message@1': messageContract,
      'account@1': accountContract,
      'page@1': pageContract,
      'knowledge@1': knowledgeContract,
      'organization@1': organizationContract,
    },
    asks: ['market@1', 'message@1', 'organization@1', 'knowledge@1'],
    holds: {
      'page@1': {
        collection: 'seoPages',
        fields: {
          market: 'market',
          path: 'path',
          language: 'language',
          title: 'title',
          summary: 'summary',
          message: 'message',
        },
        states: {
          draft: ['draft'],
          published: ['published'],
          archived: ['archived'],
        },
        actions: {
          draft: 'draftPage',
          publish: 'publishPage',
        },
        callers: 'integrations.callers',
      },
    },
  },
})
