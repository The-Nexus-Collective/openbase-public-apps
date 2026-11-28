import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { CONTACT_BASES, MESSAGE_CHANNELS, OUTCOME_KINDS, marketContract, messageContract } from './shared/contracts'

export const MARKET_STATUSES = ['active', 'paused'] as const
export const MESSAGE_STATUSES = ['draft', 'testing', 'scaling', 'stopped'] as const
export const BUDGET_STATUSES = ['planned', 'approved', 'closed'] as const

export const integrations = defineCollection({
  label: 'App permissions',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    callers: f.apps({ label: 'Apps allowed to report outcomes' }),
    readers: f.apps({ label: 'Apps allowed to read playbooks in the background' }),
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
    language: f.string({ required: true, maxLength: 16, label: 'Primary language' }),
    timeZone: f.string({ maxLength: 60, label: 'Time zone' }),
    currency: f.string({ maxLength: 8, label: 'Currency' }),
    domain: f.string({ maxLength: 160, label: 'Market domain', description: 'Optional regional domain such as openbase.de or es.openbase.one.' }),
    parent: f.ref('markets', { label: 'Parent market' }),
    contactBasis: f.enum(CONTACT_BASES, { required: true, label: 'Legal contact basis' }),
    postalAddress: f.text({ maxLength: 500, label: 'Physical postal address', description: 'Required for opt-out outbound markets (CAN-SPAM).' }),
    icpSummary: f.text({ maxLength: 2_000, search: true, label: 'Ideal customer profile' }),
    slaMinutes: f.number({ integer: true, min: 1, max: 10_080, label: 'Inbound SLA (minutes)' }),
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
  subtitle: 'Markets, messaging angles and GTM capital allocation',
  description: 'Defines target markets, legal contact regimes, ICPs, messaging hypotheses, channel budgets and weekly GTM council reviews for the OpenGTM suite.',
  icon: 'chart',
  color: 'purple',
  category: 'sales',
  roles: {
    strategist: {
      label: 'Strategist',
      description: 'Manages target markets, messaging experiments, channel budgets and weekly GTM council reviews.',
      default: 'manager',
    },
  },
  collections: {
    integrations,
    markets,
    messages,
    outcomes,
    budgets,
    reviews,
  },
  widgets: {
    cockpit: {
      title: 'GTM Cockpit',
      description: 'Active markets, messaging angle conversion rates and approved budgets.',
    },
  },
  contracts: {
    defines: {
      'market@1': marketContract,
      'message@1': messageContract,
    },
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
        },
        states: {
          active: ['active'],
          paused: ['paused'],
        },
        actions: {},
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
