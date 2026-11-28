import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { accountContract, marketContract, messageContract, pageContract } from './shared/contracts'
import { knowledgeContract } from './shared/knowledge'

export const MODEL = 'anthropic/claude-sonnet-5.5'

export const PROMPT_STATUSES = ['active', 'paused', 'archived'] as const
export const PAGE_STATUSES = ['draft', 'published', 'archived'] as const
export const CALCULATOR_STATUSES = ['draft', 'live', 'archived'] as const

export const integrations = defineCollection({
  label: 'App permissions',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    callers: f.apps({ label: 'Apps allowed to draft and publish SEO/GEO pages via page@1' }),
    brandDomain: f.string({ maxLength: 253, label: 'Primary brand domain tracked in SEO & GEO citations' }),
  },
})

export const visibilityPrompts = defineCollection({
  label: 'SEO & GEO visibility prompts',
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
    query: f.string({ required: true, maxLength: 300, search: true, label: 'Keyword or AI buyer prompt' }),
    market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
    message: f.string({ maxLength: 200, label: 'Playbooks message ref (message@1)' }),
    targetDomain: f.string({ required: true, maxLength: 253, label: 'Target domain to measure' }),
    latestOrganicRank: f.number({ min: 0, max: 100, integer: true, label: 'Latest organic position (0 = unranked)' }),
    latestAiCited: f.boolean({ label: 'Cited in AI answer synthesis' }),
    lastCheckedAt: f.datetime({ label: 'Last checked at' }),
    status: f.enum(PROMPT_STATUSES, { required: true, label: 'Status' }),
  },
})

export const citationLogs = defineCollection({
  label: 'Visibility & citation journal',
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:editor', 'admin', 'app'],
  },
  fields: {
    prompt: f.ref('visibilityPrompts', { required: true, onDelete: 'restrict', label: 'Tracked prompt' }),
    organicRank: f.number({ required: true, min: 0, max: 100, integer: true, label: 'Organic rank (0 = unranked)' }),
    aiCited: f.boolean({ required: true, label: 'Brand cited in AI answer' }),
    competitorsCited: f.string({ maxLength: 500, label: 'Competitor domains cited' }),
    citedUrls: f.text({ maxLength: 2_000, label: 'Cited source URLs' }),
    answerExcerpt: f.text({ maxLength: 2_000, label: 'Synthesized answer excerpt' }),
  },
})

export const seoPages = defineCollection({
  label: 'SEO & GEO authority pages',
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
  label: 'Technical SEO & GEO URL audits',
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
  label: 'Interactive campaign calculators',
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
    'Organic SEO & AI answer-engine visibility (GEO/AEO), objection-to-page authority publishing (page@1), live URL auditing and interactive campaign calculators.',
  services: ['ai', 'web', 'http'],
  models: [MODEL],
  site: {
    sitemaps: ['sitemap.xml'],
  },
  roles: {
    editor: {
      label: 'SEO & Authority Editor',
      description: 'Manages SEO/GEO prompts, objection-to-page drafts, live URL audits and interactive campaign calculators.',
      default: 'manager',
    },
  },
  collections: {
    integrations,
    visibilityPrompts,
    citationLogs,
    seoPages,
    urlAudits,
    calculators,
  },
  widgets: {
    visibilityPulse: {
      title: 'SEO & AI Citation Share',
      description: 'Shows tracked organic rankings, AI citation rate, published authority pages and live calculators.',
    },
  },
  contracts: {
    defines: {
      'market@1': marketContract,
      'message@1': messageContract,
      'account@1': accountContract,
      'page@1': pageContract,
      'knowledge@1': knowledgeContract,
    },
    asks: ['market@1', 'message@1', 'account@1', 'knowledge@1'],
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
