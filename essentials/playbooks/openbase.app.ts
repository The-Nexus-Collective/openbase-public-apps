import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { CONTACT_BASES, MESSAGE_CHANNELS, OUTCOME_KINDS, marketContract, messageContract } from './shared/contracts'
import { knowledgeContract } from './shared/knowledge'

export const MODEL = 'anthropic/claude-sonnet-5.5'

export const MARKET_STATUSES = ['active', 'paused'] as const
export const MESSAGE_STATUSES = ['draft', 'testing', 'scaling', 'stopped'] as const
export const MESSAGE_ORIGINS = ['manual', 'proposed'] as const
export const BUDGET_STATUSES = ['planned', 'approved', 'closed'] as const
export const PRODUCT_PROFILE_STATUSES = ['empty', 'researching', 'ready', 'failed'] as const
export const VERDICT_KINDS = ['scale', 'keep_testing', 'stop'] as const
export const VERDICT_STATUSES = ['pending', 'accepted', 'dismissed'] as const
export const FACT_SOURCES = ['person', 'outcome'] as const
export const LESSON_SOURCES = ['person', 'outcome'] as const
export const LESSON_KINDS = ['messaging', 'targeting', 'next_step', 'tone', 'objection', 'other'] as const
export const VERDICT_RULES = ['too_early', 'complaints', 'no_interest', 'below_floor', 'clear_interest', 'unclear'] as const
export const KNOWLEDGE_ITEM_STATUSES = ['proposed', 'active', 'retired'] as const

export type ProductObjection = {
  objection: string
  response: string
}

export type ProductProfileData = {
  whatItIs: string
  whoItIsFor: string[]
  pains: string[]
  proofPoints: string[]
  pricing: string
  differentiators: string[]
  objections: ProductObjection[]
  gaps: string[]
}

export const integrations = defineCollection({
  label: 'App permissions',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    callers: f.apps({ label: 'Apps allowed to report outcomes and fetch market briefings' }),
    readers: f.apps({ label: 'Apps allowed to read playbooks in the background' }),
  },
})

export const products = defineCollection({
  label: 'Products',
  classification: 'internal',
  writes: 'actions',
  opens: '/products/:id',
  access: { read: ['members', 'field:readers', 'app'], write: ['role:strategist', 'admin', 'app'] },
  unique: [['name']],
  fields: {
    name: f.string({ required: true, maxLength: 160, search: true, label: 'Product name' }),
    website: f.string({ required: true, maxLength: 500, label: 'Product website' }),
    summary: f.text({ maxLength: 1_000, label: 'Team notes', description: 'Optional context; verified website pages take precedence.' }),
    profile: f.text({ maxLength: 16_000, label: 'Product intelligence profile' }),
    profileStructured: f.json<ProductProfileData>({ label: 'Structured product profile' }),
    sourceUrls: f.json<string[]>({ label: 'Extracted website pages' }),
    profileGaps: f.text({ maxLength: 2_000, label: 'Not verified on the website' }),
    profileStatus: f.enum(PRODUCT_PROFILE_STATUSES, { required: true, label: 'Profile status' }),
    profileUpdatedAt: f.datetime({ label: 'Last researched' }),
    profileError: f.string({ maxLength: 500, label: 'Last research note' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const markets = defineCollection({
  label: 'Markets',
  classification: 'internal',
  custom: true,
  writes: 'actions',
  opens: '/markets/:id',
  access: { read: ['members', 'field:readers', 'app'], write: ['role:strategist', 'admin', 'app'] },
  unique: [['code']],
  lifecycle: {
    field: 'status',
    initial: 'active',
    transitions: {
      pause: { from: ['active'], to: 'paused', by: ['role:strategist', 'admin'] },
      resume: { from: ['paused'], to: 'active', by: ['role:strategist', 'admin'] },
    },
  },
  fields: {
    name: f.string({ required: true, maxLength: 160, search: true, label: 'Market name' }),
    code: f.string({ required: true, maxLength: 24, label: 'Market code', description: 'Uppercase region or vertical key such as US, US-FINTECH, ES or DE.' }),
    product: f.string({ maxLength: 160, search: true, label: 'Product or line' }),
    productRef: f.ref('products', { onDelete: 'nullify', label: 'Product' }),
    productUrl: f.string({ maxLength: 500, label: 'Product website' }),
    productProfile: f.text({ maxLength: 16_000, label: 'Product intelligence profile' }),
    productProfileUpdatedAt: f.datetime({ label: 'Product profile updated' }),
    activeFacts: f.text({ maxLength: 8_000, label: 'Confirmed market facts' }),
    activeLessons: f.text({ maxLength: 8_000, label: 'Active market lessons' }),
    language: f.string({ required: true, maxLength: 16, label: 'Primary language' }),
    timeZone: f.string({ maxLength: 60, label: 'Time zone' }),
    currency: f.string({ maxLength: 8, label: 'Currency' }),
    domain: f.string({ maxLength: 160, label: 'Market domain', description: 'Optional regional domain such as openbase.de or es.openbase.one.' }),
    parent: f.ref('markets', { label: 'Parent market' }),
    contactBasis: f.enum(CONTACT_BASES, { required: true, label: 'Legal contact basis' }),
    postalAddress: f.text({ maxLength: 500, label: 'Physical postal address', description: 'Required for opt-out outbound markets (CAN-SPAM).' }),
    icpSummary: f.text({ maxLength: 2_000, search: true, label: 'Ideal customer profile' }),
    slaMinutes: f.number({ integer: true, min: 1, max: 10_080, label: 'Inbound SLA (minutes)' }),
    minSampleSends: f.number({ integer: true, min: 20, max: 10_000, label: 'Sends before an angle is judged', description: 'How many sends an angle needs before scaling or stopping it is proposed (default 100).' }),
    status: f.enum(MARKET_STATUSES, { required: true, label: 'Status' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const messages = defineCollection({
  label: 'Messaging angles',
  classification: 'internal',
  custom: true,
  writes: 'actions',
  opens: '/messages/:id',
  access: { read: ['members', 'field:readers', 'app'], write: ['role:strategist', 'admin', 'app'] },
  unique: [['market', 'name']],
  lifecycle: {
    field: 'status',
    initial: 'draft',
    transitions: {
      startTest: { from: ['draft'], to: 'testing', by: ['role:strategist', 'admin'] },
      scale: { from: ['testing'], to: 'scaling', by: ['role:strategist', 'admin'] },
      stop: { from: ['draft', 'testing', 'scaling'], to: 'stopped', by: ['role:strategist', 'admin'] },
    },
  },
  fields: {
    market: f.ref('markets', { required: true, label: 'Market' }),
    name: f.string({ required: true, maxLength: 160, search: true, label: 'Angle name' }),
    hypothesis: f.text({ required: true, maxLength: 2_000, search: true, label: 'Core hypothesis' }),
    icp: f.text({ maxLength: 2_000, label: 'Target segment & persona' }),
    claims: f.text({ maxLength: 4_000, label: 'Proof-backed claims' }),
    objections: f.text({ maxLength: 4_000, label: 'Expected objections & rebuttals' }),
    avoidPhrases: f.text({ maxLength: 1_000, label: 'Phrases to avoid' }),
    origin: f.enum(MESSAGE_ORIGINS, { label: 'Origin' }),
    proposalRationale: f.text({ maxLength: 1_500, label: 'Why this angle was proposed' }),
    rejectionReason: f.string({ maxLength: 500, label: 'Rejection note' }),
    status: f.enum(MESSAGE_STATUSES, { required: true, label: 'Status' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const outcomes = defineCollection({
  label: 'Channel outcomes',
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  amounts: ['units'],
  access: { read: ['members', 'app'], write: ['role:strategist', 'admin', 'app'] },
  fields: {
    message: f.ref('messages', { required: true, label: 'Messaging angle' }),
    channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
    kind: f.enum(OUTCOME_KINDS, { required: true, label: 'Outcome' }),
    units: f.number({ required: true, integer: true, min: -1, max: 1, label: 'Units' }),
    note: f.string({ maxLength: 500, label: 'Note' }),
  },
})

export const angleVerdicts = defineCollection({
  label: 'Angle evaluation proposals',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['role:strategist', 'admin', 'app'] },
  fields: {
    market: f.ref('markets', { required: true, label: 'Market' }),
    message: f.ref('messages', { required: true, label: 'Messaging angle' }),
    verdict: f.enum(VERDICT_KINDS, { required: true, label: 'Proposed verdict' }),
    rule: f.enum(VERDICT_RULES, { label: 'Rule that fired' }),
    reason: f.text({ required: true, maxLength: 1_500, label: 'Reason' }),
    sent: f.number({ required: true, integer: true, min: 0, label: 'Sends' }),
    replied: f.number({ required: true, integer: true, min: 0, label: 'Replies' }),
    positiveReplies: f.number({ required: true, integer: true, min: 0, label: 'Positive replies' }),
    meetings: f.number({ required: true, integer: true, min: 0, label: 'Meetings' }),
    bounced: f.number({ required: true, integer: true, min: 0, label: 'Bounces' }),
    unsubscribed: f.number({ required: true, integer: true, min: 0, label: 'Unsubscribes' }),
    minSampleSends: f.number({ required: true, integer: true, min: 1, label: 'Minimum sample' }),
    status: f.enum(VERDICT_STATUSES, { required: true, label: 'Status' }),
    decidedBy: f.person({ label: 'Decided by' }),
    decisionNote: f.string({ maxLength: 500, label: 'Decision note' }),
  },
})

export const marketFacts = defineCollection({
  label: 'Market facts',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['members', 'field:readers', 'app'], write: ['role:strategist', 'admin', 'app'] },
  lifecycle: {
    field: 'status',
    initial: 'proposed',
    transitions: {
      confirmFact: { from: ['proposed', 'retired'], to: 'active', by: ['role:strategist', 'admin'] },
      retireFact: { from: ['proposed', 'active'], to: 'retired', by: ['role:strategist', 'admin'] },
    },
  },
  fields: {
    market: f.ref('markets', { required: true, label: 'Market' }),
    question: f.string({ required: true, maxLength: 500, search: true, label: 'Topic or question' }),
    answer: f.text({ required: true, maxLength: 2_000, search: true, label: 'Confirmed fact' }),
    source: f.enum(FACT_SOURCES, { required: true, label: 'Source' }),
    status: f.enum(KNOWLEDGE_ITEM_STATUSES, { required: true, label: 'Status' }),
    recordedBy: f.person({ label: 'Recorded by' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const marketLessons = defineCollection({
  label: 'Market lessons',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['members', 'field:readers', 'app'], write: ['role:strategist', 'admin', 'app'] },
  lifecycle: {
    field: 'status',
    initial: 'proposed',
    transitions: {
      confirmLesson: { from: ['proposed', 'retired'], to: 'active', by: ['role:strategist', 'admin'] },
      retireLesson: { from: ['proposed', 'active'], to: 'retired', by: ['role:strategist', 'admin'] },
    },
  },
  fields: {
    market: f.ref('markets', { required: true, label: 'Market' }),
    number: f.number({ required: true, integer: true, min: 1, label: 'Lesson number' }),
    text: f.text({ required: true, maxLength: 500, search: true, label: 'Lesson' }),
    appliesTo: f.string({ maxLength: 200, label: 'Applies to' }),
    kind: f.enum(LESSON_KINDS, { required: true, label: 'Category' }),
    source: f.enum(LESSON_SOURCES, { required: true, label: 'Source' }),
    sourceMessage: f.ref('messages', { onDelete: 'nullify', label: 'Related angle' }),
    status: f.enum(KNOWLEDGE_ITEM_STATUSES, { required: true, label: 'Status' }),
    recordedBy: f.person({ label: 'Recorded by' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const budgets = defineCollection({
  label: 'Channel budgets',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['role:strategist', 'admin', 'app'] },
  unique: [['market', 'channel', 'period']],
  lifecycle: {
    field: 'status',
    initial: 'planned',
    transitions: {
      approveBudget: { from: ['planned'], to: 'approved', by: ['admin'] },
      closeBudget: { from: ['planned', 'approved'], to: 'closed', by: ['role:strategist', 'admin'] },
    },
  },
  fields: {
    market: f.ref('markets', { required: true, label: 'Market' }),
    channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
    period: f.string({ required: true, maxLength: 24, label: 'Period', description: 'Month or quarter key such as 2026-12 or 2027-Q1.' }),
    plannedAmount: f.number({ required: true, min: 0, label: 'Planned budget' }),
    currency: f.string({ required: true, maxLength: 8, label: 'Currency' }),
    notes: f.text({ maxLength: 1_000, label: 'Allocation notes' }),
    status: f.enum(BUDGET_STATUSES, { required: true, label: 'Status' }),
  },
})

export const reviews = defineCollection({
  label: 'Weekly GTM council',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['role:strategist', 'admin', 'app'] },
  unique: [['week']],
  fields: {
    week: f.string({ required: true, maxLength: 20, label: 'ISO week', description: 'Week label such as 2026-W48.' }),
    summary: f.text({ required: true, maxLength: 4_000, search: true, label: 'Performance summary' }),
    decisions: f.text({ required: true, maxLength: 4_000, label: 'Capital & playbook decisions' }),
    topMessage: f.ref('messages', { label: 'Winning angle' }),
    author: f.person({ label: 'Recorded by' }),
  },
})

export default defineApp({
  name: 'Playbooks',
  subtitle: 'Products, markets, messaging angles and what works',
  description:
    'Defines target markets, grounded product intelligence profiles, messaging hypotheses, outcome-based angle evaluations, confirmed market facts and lessons, channel budgets and weekly GTM council reviews for the OpenGTM suite.',
  icon: 'chart',
  color: 'purple',
  category: 'sales',
  services: ['ai', 'web'],
  models: [MODEL],
  roles: {
    strategist: {
      label: 'Strategist',
      description: 'Manages products, target markets, messaging experiments, market facts and lessons, channel budgets and weekly GTM council reviews.',
      default: 'manager',
    },
  },
  collections: {
    integrations,
    products,
    markets,
    messages,
    outcomes,
    angleVerdicts,
    marketFacts,
    marketLessons,
    budgets,
    reviews,
  },
  widgets: {
    cockpit: {
      title: 'GTM Cockpit',
      description: 'Active markets, messaging angle conversion rates, evaluation proposals and approved budgets.',
    },
  },
  contracts: {
    defines: {
      'market@1': marketContract,
      'message@1': messageContract,
      'knowledge@1': knowledgeContract,
    },
    asks: ['knowledge@1'],
    holds: {
      'market@1': {
        collection: 'markets',
        fields: {
          name: 'name',
          code: 'code',
          product: 'product',
          language: 'language',
          timeZone: 'timeZone',
          currency: 'currency',
          domain: 'domain',
          parent: 'parent',
          contactBasis: 'contactBasis',
          postalAddress: 'postalAddress',
          icpSummary: 'icpSummary',
          slaMinutes: 'slaMinutes',
          productUrl: 'productUrl',
          productProfile: 'productProfile',
          productProfileUpdatedAt: 'productProfileUpdatedAt',
          activeFacts: 'activeFacts',
          activeLessons: 'activeLessons',
        },
        states: {
          active: ['active'],
          paused: ['paused'],
        },
        actions: {
          getBriefing: 'getMarketBriefing',
        },
        callers: 'integrations.callers',
      },
      'message@1': {
        collection: 'messages',
        fields: {
          market: 'market',
          name: 'name',
          hypothesis: 'hypothesis',
          icp: 'icp',
          claims: 'claims',
          objections: 'objections',
          avoidPhrases: 'avoidPhrases',
        },
        states: {
          draft: ['draft'],
          testing: ['testing'],
          scaling: ['scaling'],
          stopped: ['stopped'],
        },
        actions: {
          recordOutcome: 'recordOutcome',
        },
        callers: 'integrations.callers',
      },
    },
  },
})
