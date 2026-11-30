import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import {
  ACCOUNT_TIERS,
  BUYING_ROLES,
  LEAD_BASES,
  MESSAGE_CHANNELS,
  STAGE_TYPES,
  SUPPRESSION_STATES,
  accountContract,
  dealContract,
  leadContract,
  marketContract,
  messageContract,
} from './shared/contracts'
import { knowledgeContract } from './shared/knowledge'

export const MODEL = 'anthropic/claude-sonnet-5.5'

export const ACCOUNT_STATUSES = ['prospect', 'signaled', 'qualified', 'customer', 'disqualified'] as const
export const LEAD_STATUSES = ['new', 'engaged', 'qualified', 'suppressed', 'closed'] as const
export const DEAL_STATUSES = ['discovery', 'proposal', 'negotiation', 'won', 'lost'] as const
export const PROPOSAL_STATUSES = ['pending', 'approved', 'rejected', 'executed', 'blocked'] as const
export const TRUST_LEVELS = ['manual', 'veto_15m', 'auto'] as const
export const SUPPRESSION_REASONS = ['unsubscribe', 'hard_bounce', 'complaint', 'manual'] as const
export const TOUCH_KINDS = ['sent', 'replied', 'positive_reply', 'ooo', 'bounced', 'unsubscribed', 'meeting_booked', 'note'] as const
export const CALL_STATUSES = ['scheduled', 'analyzed', 'cancelled'] as const
export const ROOM_BUYER_ROLES = ['champion', 'decision_maker', 'procurement', 'legal', 'evaluator'] as const
export const ROOM_BUYER_STATUSES = ['invited', 'viewed', 'approved_scope'] as const
export const SIGNATURE_STATUSES = ['not_started', 'ready_for_signature', 'buyer_requested', 'signed'] as const

export const integrations = defineCollection({
  label: 'App permissions',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    callers: f.apps({ label: 'Apps allowed to ingest, touch, propose and suppress' }),
    readers: f.apps({ label: 'Apps allowed to read accounts, leads and deals in the background' }),
  },
})

export const policies = defineCollection({
  label: 'Trust policies',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['channel', 'kind']],
  fields: {
    channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
    kind: f.string({ required: true, maxLength: 80, label: 'Proposal kind' }),
    trustLevel: f.enum(TRUST_LEVELS, { required: true, label: 'Trust level' }),
    dailyCap: f.number({ required: true, integer: true, min: 1, max: 5_000, label: 'Daily cap' }),
  },
})

export const suppressions = defineCollection({
  label: 'Suppressions',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  unique: [['targetKey']],
  fields: {
    targetKind: f.enum(['email', 'domain'], { required: true, label: 'Target kind' }),
    targetKey: f.string({ required: true, maxLength: 254, search: true, label: 'Normalized email or domain' }),
    reason: f.enum(SUPPRESSION_REASONS, { required: true, label: 'Reason' }),
    note: f.string({ maxLength: 500, label: 'Note' }),
  },
})

export const accounts = defineCollection({
  label: 'Accounts',
  classification: 'personal',
  custom: true,
  writes: 'actions',
  opens: '/accounts/:id',
  access: { read: ['members', 'field:readers', 'app'], write: ['role:rep', 'admin', 'app'] },
  unique: [['domain']],
  lifecycle: {
    field: 'status',
    initial: 'prospect',
    transitions: {
      markSignaled: { from: ['prospect'], to: 'signaled', by: ['role:rep', 'admin', 'app'] },
      qualifyAccount: { from: ['prospect', 'signaled'], to: 'qualified', by: ['role:rep', 'admin', 'app'] },
      promoteCustomer: { from: ['prospect', 'signaled', 'qualified'], to: 'customer', by: ['role:rep', 'admin', 'app'] },
      disqualifyAccount: { from: ['prospect', 'signaled', 'qualified'], to: 'disqualified', by: ['role:rep', 'admin', 'app'] },
    },
  },
  fields: {
    name: f.string({ required: true, maxLength: 200, search: true, label: 'Company name' }),
    domain: f.string({ required: true, maxLength: 253, search: true, label: 'Domain' }),
    website: f.string({ maxLength: 500, label: 'Website' }),
    market: f.string({ maxLength: 300, label: 'Market ref' }),
    owner: f.person({ label: 'Account owner' }),
    tier: f.enum(ACCOUNT_TIERS, { label: 'Tier' }),
    industry: f.string({ maxLength: 120, search: true, label: 'Industry' }),
    employeeRange: f.string({ maxLength: 60, label: 'Employees' }),
    country: f.string({ maxLength: 10, label: 'Country' }),
    intentScore: f.number({ min: -100, max: 1_000, label: 'Derived intent score' }),
    summary: f.text({ maxLength: 2_000, search: true, label: 'Account dossier summary' }),
    status: f.enum(ACCOUNT_STATUSES, { required: true, label: 'Status' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const signals = defineCollection({
  label: 'Signals',
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  amounts: ['weight'],
  access: { read: ['members', 'app'], write: ['role:rep', 'admin', 'app'] },
  fields: {
    account: f.ref('accounts', { required: true, label: 'Account' }),
    kind: f.string({ required: true, maxLength: 80, label: 'Signal kind' }),
    source: f.string({ required: true, maxLength: 80, label: 'Source' }),
    weight: f.number({ required: true, min: -100, max: 100, label: 'Signal weight' }),
    summary: f.text({ required: true, maxLength: 1_000, label: 'Summary' }),
    sourceUrl: f.string({ maxLength: 500, label: 'Source URL' }),
  },
})

export const facts = defineCollection({
  label: 'Enriched facts',
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  amounts: ['confidence'],
  access: { read: ['members', 'app'], write: ['role:rep', 'admin', 'app'] },
  fields: {
    account: f.ref('accounts', { required: true, label: 'Account' }),
    lead: f.ref('leads', { label: 'Contact' }),
    factKey: f.string({ required: true, maxLength: 80, label: 'Fact attribute' }),
    factValue: f.text({ required: true, maxLength: 1_000, search: true, label: 'Fact value' }),
    source: f.string({ required: true, maxLength: 120, label: 'Source' }),
    confidence: f.number({ required: true, integer: true, min: 0, max: 100, label: 'Confidence %' }),
    evidenceUrl: f.string({ maxLength: 500, label: 'Evidence URL' }),
  },
})

export const leads = defineCollection({
  label: 'Leads',
  classification: 'personal',
  custom: true,
  writes: 'actions',
  opens: '/leads/:id',
  access: { read: ['role:rep', 'admin', 'field:readers', 'app'], write: ['role:rep', 'admin', 'app'] },
  unique: [['contactEmail']],
  lifecycle: {
    field: 'status',
    initial: 'new',
    transitions: {
      engageLead: { from: ['new'], to: 'engaged', by: ['role:rep', 'admin', 'app'] },
      qualifyLead: { from: ['new', 'engaged'], to: 'qualified', by: ['role:rep', 'admin', 'app'] },
      suppressLead: { from: ['new', 'engaged', 'qualified'], to: 'suppressed', by: ['role:rep', 'admin', 'app'] },
      closeLead: { from: ['new', 'engaged', 'qualified'], to: 'closed', by: ['role:rep', 'admin', 'app'] },
    },
  },
  fields: {
    contactEmail: f.string({ required: true, maxLength: 254, search: true, label: 'Work email' }),
    name: f.string({ required: true, maxLength: 160, search: true, label: 'Full name' }),
    account: f.ref('accounts', { label: 'Account' }),
    market: f.string({ maxLength: 300, label: 'Market ref' }),
    owner: f.person({ label: 'Owner' }),
    jobTitle: f.string({ maxLength: 160, search: true, label: 'Job title' }),
    role: f.enum(BUYING_ROLES, { label: 'Buying role' }),
    linkedinUrl: f.string({ maxLength: 500, label: 'LinkedIn URL' }),
    stageType: f.enum(STAGE_TYPES, { required: true, label: 'Stage type' }),
    score: f.number({ min: -100, max: 1_000, label: 'Derived score' }),
    scoreReasons: f.text({ maxLength: 1_000, label: 'Score explanation' }),
    responseDue: f.datetime({ label: 'SLA due' }),
    basis: f.enum(LEAD_BASES, { required: true, label: 'Contact basis' }),
    suppressionState: f.enum(SUPPRESSION_STATES, { required: true, label: 'Suppression state' }),
    clickId: f.string({ maxLength: 200, label: 'Ad click ID' }),
    clickNetwork: f.string({ maxLength: 40, label: 'Ad network' }),
    source: f.string({ maxLength: 80, label: 'First source' }),
    status: f.enum(LEAD_STATUSES, { required: true, label: 'Status' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const touches = defineCollection({
  label: 'Touches',
  kind: 'journal',
  classification: 'personal',
  writes: 'actions',
  amounts: ['points'],
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  fields: {
    lead: f.ref('leads', { required: true, label: 'Lead' }),
    channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
    direction: f.enum(['outbound', 'inbound'], { required: true, label: 'Direction' }),
    kind: f.enum(TOUCH_KINDS, { required: true, label: 'Touch kind' }),
    points: f.number({ required: true, integer: true, min: -100, max: 100, label: 'Score points' }),
    subject: f.string({ maxLength: 300, label: 'Subject' }),
    summary: f.text({ required: true, maxLength: 2_000, label: 'Summary' }),
    externalId: f.string({ maxLength: 200, label: 'External message id' }),
    message: f.string({ maxLength: 300, label: 'Message ref' }),
    actor: f.person({ label: 'Actor' }),
  },
})

export const stageHistory = defineCollection({
  label: 'Stage transitions',
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  amounts: ['dwellMinutes'],
  access: { read: ['members', 'app'], write: ['role:rep', 'admin', 'app'] },
  fields: {
    entityKind: f.enum(['lead', 'deal'], { required: true, label: 'Entity kind' }),
    entityRef: f.string({ required: true, maxLength: 120, label: 'Entity ID' }),
    fromStage: f.string({ required: true, maxLength: 60, label: 'From stage' }),
    toStage: f.string({ required: true, maxLength: 60, label: 'To stage' }),
    dwellMinutes: f.number({ required: true, integer: true, min: 0, label: 'Dwell minutes' }),
    note: f.string({ maxLength: 400, label: 'Transition note' }),
  },
})

export const proposals = defineCollection({
  label: 'Approval queue',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  lifecycle: {
    field: 'status',
    initial: 'pending',
    transitions: {
      approveProposal: { from: ['pending'], to: 'approved', by: ['role:rep', 'admin', 'app'] },
      rejectProposal: { from: ['pending', 'approved'], to: 'rejected', by: ['role:rep', 'admin', 'app'] },
      markExecuted: { from: ['approved'], to: 'executed', by: ['role:rep', 'admin', 'app'] },
      blockProposal: { from: ['pending'], to: 'blocked', by: ['role:rep', 'admin', 'app'] },
    },
  },
  fields: {
    lead: f.ref('leads', { required: true, label: 'Lead' }),
    channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
    kind: f.string({ required: true, maxLength: 80, label: 'Kind' }),
    subject: f.string({ maxLength: 300, label: 'Proposed subject' }),
    body: f.text({ required: true, maxLength: 20_000, label: 'Proposed body' }),
    rationale: f.text({ maxLength: 1_000, label: 'Why now' }),
    senderAddress: f.string({ maxLength: 254, label: 'Sender mailbox address' }),
    message: f.string({ maxLength: 300, label: 'Message ref' }),
    assignee: f.person({ label: 'Assigned rep' }),
    vetoDeadline: f.datetime({ label: 'Auto-approve after' }),
    blockReason: f.string({ maxLength: 500, label: 'Policy or suppression note' }),
    status: f.enum(PROPOSAL_STATUSES, { required: true, label: 'Status' }),
  },
})

export const deals = defineCollection({
  label: 'Deals',
  classification: 'personal',
  custom: true,
  writes: 'actions',
  opens: '/deals/:id',
  access: { read: ['role:rep', 'admin', 'field:readers', 'app'], write: ['role:rep', 'admin', 'app'] },
  lifecycle: {
    field: 'status',
    initial: 'discovery',
    transitions: {
      sendProposal: { from: ['discovery'], to: 'proposal', by: ['role:rep', 'admin'] },
      enterNegotiation: { from: ['discovery', 'proposal'], to: 'negotiation', by: ['role:rep', 'admin'] },
      markWon: { from: ['discovery', 'proposal', 'negotiation'], to: 'won', by: ['role:rep', 'admin'] },
      markLost: { from: ['discovery', 'proposal', 'negotiation'], to: 'lost', by: ['role:rep', 'admin'] },
    },
  },
  fields: {
    title: f.string({ required: true, maxLength: 200, search: true, label: 'Deal title' }),
    account: f.ref('accounts', { required: true, label: 'Account' }),
    market: f.string({ maxLength: 300, label: 'Market ref' }),
    owner: f.person({ label: 'Deal owner' }),
    amount: f.number({ min: 0, label: 'Deal value' }),
    currency: f.string({ maxLength: 8, label: 'Currency' }),
    stageType: f.enum(STAGE_TYPES, { required: true, label: 'Stage type' }),
    closeDate: f.date({ label: 'Expected close' }),
    lostReason: f.string({ maxLength: 300, label: 'Lost reason' }),
    dealRoomNotes: f.text({ maxLength: 4_000, label: 'Shared Deal Room brief' }),
    signatureStatus: f.enum(SIGNATURE_STATUSES, { label: 'Signature status' }),
    status: f.enum(DEAL_STATUSES, { required: true, label: 'Stage' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const dealRooms = defineCollection({
  label: 'Deal Rooms',
  classification: 'internal',
  links: true,
  writes: 'actions',
  opens: '/rooms/:id',
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  fields: {
    deal: f.ref('deals', { required: true, label: 'Deal' }),
    headline: f.string({ required: true, maxLength: 200, label: 'Headline' }),
    brief: f.text({ required: true, maxLength: 8_000, label: 'Buyer-facing mutual action plan' }),
    commercialSummary: f.text({ maxLength: 4_000, label: 'Commercial options' }),
    securitySummary: f.text({ maxLength: 4_000, label: 'Security & architecture overview' }),
  },
})

export const roomBuyers = defineCollection({
  label: 'Deal Room stakeholders',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  unique: [['room', 'buyerEmail']],
  fields: {
    room: f.ref('dealRooms', { required: true, label: 'Deal Room' }),
    buyerName: f.string({ required: true, maxLength: 160, search: true, label: 'Stakeholder name' }),
    buyerEmail: f.string({ required: true, maxLength: 254, search: true, label: 'Stakeholder email' }),
    buyerRole: f.enum(ROOM_BUYER_ROLES, { required: true, label: 'Stakeholder role' }),
    lastResponse: f.text({ maxLength: 2_000, label: 'Latest stakeholder note' }),
    status: f.enum(ROOM_BUYER_STATUSES, { required: true, label: 'Portal state' }),
  },
})

export const calls = defineCollection({
  label: 'Deal calls & briefings',
  classification: 'personal',
  writes: 'actions',
  opens: '/calls/:id',
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  lifecycle: {
    field: 'status',
    initial: 'scheduled',
    transitions: {
      analyzeComplete: { from: ['scheduled'], to: 'analyzed', by: ['role:rep', 'admin', 'app'] },
      cancelCall: { from: ['scheduled'], to: 'cancelled', by: ['role:rep', 'admin'] },
    },
  },
  fields: {
    deal: f.ref('deals', { required: true, label: 'Deal' }),
    account: f.ref('accounts', { required: true, label: 'Account' }),
    callTitle: f.string({ required: true, maxLength: 200, search: true, label: 'Call title' }),
    host: f.person({ label: 'Host' }),
    scheduledAt: f.datetime({ label: 'Scheduled start' }),
    guestUrl: f.string({ maxLength: 500, label: 'Guest join link' }),
    recording: f.file({ label: 'Call recording', accept: ['video/mp4', 'audio/*'], maxSizeMb: 2_000 }),
    transcript: f.file({ label: 'Call transcript', accept: ['text/plain'], maxSizeMb: 50 }),
    meddicSummary: f.text({ maxLength: 4_000, search: true, label: 'MEDDIC qualification summary' }),
    extractedObjections: f.text({ maxLength: 2_000, label: 'Surfaced objections' }),
    competitorsMentioned: f.string({ maxLength: 500, label: 'Competitors mentioned' }),
    nextSteps: f.text({ maxLength: 2_000, label: 'Agreed next steps' }),
    status: f.enum(CALL_STATUSES, { required: true, label: 'Status' }),
  },
})

export default defineApp({
  name: 'Pipeline',
  subtitle: 'Accounts, leads, approval queue, calls & Deal Rooms',
  description:
    'Event-sourced revenue hub of OpenGTM: account graph, append-only signal, touch, fact and stage journals, workspace suppressions, central approval queue, AI call intelligence and customer-portal Deal Rooms.',
  icon: 'kanban',
  color: 'blue',
  category: 'sales',
  services: ['ai', 'meetings'],
  models: [MODEL],
  customers: {
    collection: 'roomBuyers',
  },
  roles: {
    rep: {
      label: 'Account Executive',
      description: 'Works accounts, leads, the approval queue, video calls and active deals.',
      default: 'manager',
    },
  },
  collections: {
    integrations,
    policies,
    suppressions,
    accounts,
    signals,
    facts,
    leads,
    touches,
    stageHistory,
    proposals,
    deals,
    dealRooms,
    roomBuyers,
    calls,
  },
  widgets: {
    queue: {
      title: 'My Revenue Queue',
      description: 'Pending outbound and follow-up proposals, hot accounts and open deal pipeline.',
    },
  },
  contracts: {
    defines: {
      'market@1': marketContract,
      'message@1': messageContract,
      'account@1': accountContract,
      'lead@1': leadContract,
      'deal@1': dealContract,
      'knowledge@1': knowledgeContract,
    },
    asks: ['market@1', 'message@1', 'knowledge@1'],
    holds: {
      'account@1': {
        collection: 'accounts',
        fields: {
          name: 'name',
          domain: 'domain',
          website: 'website',
          market: 'market',
          owner: 'owner',
          tier: 'tier',
          industry: 'industry',
          employeeRange: 'employeeRange',
          country: 'country',
          intentScore: 'intentScore',
          summary: 'summary',
        },
        states: {
          prospect: ['prospect'],
          signaled: ['signaled'],
          qualified: ['qualified'],
          customer: ['customer'],
          disqualified: ['disqualified'],
        },
        actions: {
          upsert: 'upsertAccount',
          signal: 'signalAccount',
        },
        callers: 'integrations.callers',
      },
      'lead@1': {
        collection: 'leads',
        fields: {
          email: 'contactEmail',
          name: 'name',
          account: 'account',
          market: 'market',
          owner: 'owner',
          jobTitle: 'jobTitle',
          role: 'role',
          linkedinUrl: 'linkedinUrl',
          stageType: 'stageType',
          score: 'score',
          scoreReasons: 'scoreReasons',
          responseDue: 'responseDue',
          basis: 'basis',
          suppressionState: 'suppressionState',
          clickId: 'clickId',
          clickNetwork: 'clickNetwork',
        },
        states: {
          new: ['new'],
          engaged: ['engaged'],
          qualified: ['qualified'],
          suppressed: ['suppressed'],
          closed: ['closed'],
        },
        actions: {
          ingest: 'ingestLead',
          touch: 'logTouch',
          propose: 'proposeTouch',
          suppress: 'suppressAddress',
          checkSuppression: 'checkSuppression',
          proposalStatus: 'getProposalStatus',
        },
        callers: 'integrations.callers',
      },
      'deal@1': {
        collection: 'deals',
        fields: {
          title: 'title',
          account: 'account',
          market: 'market',
          owner: 'owner',
          amount: 'amount',
          currency: 'currency',
          stageType: 'stageType',
          closeDate: 'closeDate',
          lostReason: 'lostReason',
        },
        states: {
          open: ['discovery', 'proposal', 'negotiation'],
          won: ['won'],
          lost: ['lost'],
        },
        actions: {
          open: 'openDeal',
        },
        callers: 'integrations.callers',
      },
    },
  },
})
