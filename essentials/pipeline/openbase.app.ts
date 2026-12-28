import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import {
  ACCOUNT_TIERS,
  BUYING_ROLES,
  DOSSIER_FACT_KINDS,
  LEAD_BASES,
  MESSAGE_CHANNELS,
  STAGE_TYPES,
  SUPPRESSION_STATES,
  TOUCH_KINDS,
  accountContract,
  dealContract,
  leadContract,
  marketContract,
  messageContract,
} from './shared/contracts'
import { knowledgeContract } from './shared/knowledge'
import { activityContract, affiliationContract, crmDealContract, organizationContract, personContract } from './shared/crm-contracts'
import {
  OUTBOUND_CONTRACTS,
  OUTBOUND_LEAD_STATUSES,
  TARGET_ACCOUNT_STATUSES,
} from './shared/outbound-contracts'
import { SURFACE_TITLES } from './shared/surfaces'

export { DOSSIER_FACT_KINDS, TOUCH_KINDS }
export const MODEL = 'anthropic/claude-sonnet-5.6'

export const WORKSPACE_POLICY_KEY = 'workspace'
export const MIN_VETO_MINUTES = 15
export const MAX_VETO_MINUTES = 240
export const DEFAULT_VETO_MINUTES = 15

export const ACCOUNT_STATUSES = ['prospect', 'signaled', 'qualified', 'customer', 'disqualified'] as const
export const LEAD_STATUSES = ['new', 'engaged', 'qualified', 'suppressed', 'closed'] as const
export const DEAL_STATUSES = ['discovery', 'proposal', 'negotiation', 'won', 'lost'] as const
export const PROPOSAL_STATUSES = ['pending', 'approved', 'rejected', 'executed', 'blocked'] as const
export const TRUST_LEVELS = ['manual', 'veto_15m', 'auto'] as const
export const SUPPRESSION_REASONS = ['unsubscribe', 'hard_bounce', 'complaint', 'manual'] as const
export const BLOCKLIST_KINDS = ['domain', 'place_type'] as const
export const DECISION_SOURCES = ['human', 'auto', 'veto', 'system', 'app'] as const
export const CALL_STATUSES = ['scheduled', 'analyzed', 'cancelled'] as const
export const ROOM_BUYER_ROLES = ['champion', 'decision_maker', 'procurement', 'legal', 'evaluator'] as const
export const ROOM_BUYER_STATUSES = ['invited', 'viewed', 'approved_scope'] as const
export const SIGNATURE_STATUSES = ['not_started', 'ready_for_signature', 'buyer_requested', 'signed'] as const
export const CRM_MOVE_KINDS = ['account', 'lead', 'deal'] as const
export const CRM_MOVE_STATUSES = ['moved', 'failed', 'conflict'] as const
export { OUTBOUND_LEAD_STATUSES, TARGET_ACCOUNT_STATUSES }

export const integrations = defineCollection({
  label: 'App permissions', titles: { de: 'App-Berechtigungen', pl: 'Uprawnienia aplikacji', nb: 'Apptillatelser' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    callers: f.apps({ label: 'Apps allowed to ingest, touch, propose and suppress' }),
    readers: f.apps({ label: 'Apps allowed to read accounts, leads and deals in the background' }),
    dossierReaders: f.apps({ label: 'Apps allowed to read personal dossier facts' }),
  },
})

export const policies = defineCollection({
  label: 'Trust policies', titles: { de: 'Vertrauensregeln', pl: 'Zasady zaufania', nb: 'Tillitsregler' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['marketKey', 'channel', 'kind']],
  fields: {
    marketKey: f.string({
      maxLength: 300,
      label: 'Market scope key',
    }),
    market: f.string({ maxLength: 300, label: 'Market ref' }),
    channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
    kind: f.string({ required: true, maxLength: 80, label: 'Proposal kind' }),
    trustLevel: f.enum(TRUST_LEVELS, { required: true, label: 'Trust level' }),
    vetoMinutes: f.number({
      integer: true,
      min: MIN_VETO_MINUTES,
      max: MAX_VETO_MINUTES,
      label: 'Veto window (minutes)',
    }),
    dailyCap: f.number({ required: true, integer: true, min: 1, max: 5_000, label: 'Daily cap' }),
    rehabSince: f.datetime({ label: 'In rehab since' }),
    rehabReason: f.string({ maxLength: 500, label: 'Rehab reason' }),
    preRehabTrustLevel: f.enum(TRUST_LEVELS, { label: 'Trust level before rehab' }),
    preRehabDailyCap: f.number({ integer: true, min: 1, max: 5_000, label: 'Daily cap before rehab' }),
  },
})

export const rehabStates = defineCollection({
  label: 'Channel rehab states', titles: { de: 'Erholungsstand der Kanäle', pl: 'Stan odbudowy kanałów', nb: 'Gjenopprettingsstatus for kanaler' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['marketKey', 'channel']],
  fields: {
    marketKey: f.string({ required: true, maxLength: 300, label: 'Market scope key' }),
    market: f.string({ maxLength: 300, label: 'Market ref' }),
    channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
    inRehab: f.boolean({ required: true, label: 'In rehab' }),
    rehabSince: f.datetime({ label: 'In rehab since' }),
    rehabReason: f.string({ maxLength: 500, label: 'Rehab reason' }),
    deliverabilitySince: f.datetime({ label: 'Deliverability evidence floor' }),
    sends7d: f.number({ integer: true, min: 0, label: 'Sends (7d)' }),
    bounces7d: f.number({ integer: true, min: 0, label: 'Bounces (7d)' }),
    unsubscribes7d: f.number({ integer: true, min: 0, label: 'Unsubscribes (7d)' }),
    sendsSinceRehab: f.number({ integer: true, min: 0, label: 'Clean sends since rehab' }),
    recoveredAt: f.datetime({ label: 'Recovered at' }),
    lastEvaluatedAt: f.datetime({ label: 'Last evaluated at' }),
  },
})

export const marketBlocklist = defineCollection({
  label: 'Market blocklist', titles: { de: 'Sperrliste je Markt', pl: 'Lista blokad rynku', nb: 'Sperreliste for marked' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['marketKey', 'entryKind', 'value']],
  fields: {
    marketKey: f.string({ required: true, maxLength: 300, label: 'Market scope key' }),
    market: f.string({ maxLength: 300, label: 'Market ref' }),
    entryKind: f.enum(BLOCKLIST_KINDS, { required: true, label: 'Entry kind' }),
    value: f.string({ required: true, maxLength: 253, label: 'Blocked domain or place type' }),
    note: f.string({ maxLength: 500, label: 'Note' }),
  },
})

export const suppressions = defineCollection({
  label: 'Suppressions', titles: { de: 'Sperren', pl: 'Wyłączenia', nb: 'Blokkeringer' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  unique: [['targetKey']],
  fields: {
    targetKind: f.enum(['email', 'domain'], { required: true, label: 'Target kind' }),
    targetKey: f.string({ required: true, maxLength: 254, search: true, label: 'Normalized email or domain' }),
    reason: f.enum(SUPPRESSION_REASONS, { required: true, label: 'Reason' }),
    note: f.string({ maxLength: 500, label: 'Note' }),
    expiresAt: f.datetime({ label: 'Expires at' }),
  },
})

export const accounts = defineCollection({
  label: 'Accounts', titles: { de: 'Konten', pl: 'Konta', nb: 'Kontoer' },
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
    dossierReadyAt: f.datetime({ label: 'Dossier ready at' }),
    cooldownUntil: f.datetime({ label: 'Re-sourcing cooldown until' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref' }),
    status: f.enum(ACCOUNT_STATUSES, { required: true, label: 'Status' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const targetAccounts = defineCollection({
  label: 'Target accounts', titles: { de: 'Zielunternehmen', pl: 'Firmy docelowe', nb: 'Målkontoer' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'field:readers', 'app'], write: ['role:rep', 'admin', 'app'] },
  unique: [['organization', 'marketKey']],
  lifecycle: {
    field: 'outboundStatus',
    initial: 'prospect',
    transitions: {
      markTargetSignaled: { from: ['prospect'], to: 'signaled', by: ['role:rep', 'admin', 'app'] },
      qualifyTargetAccount: { from: ['prospect', 'signaled'], to: 'qualified', by: ['role:rep', 'admin', 'app'] },
      promoteTargetCustomer: { from: ['prospect', 'signaled', 'qualified'], to: 'customer', by: ['role:rep', 'admin', 'app'] },
      disqualifyTargetAccount: { from: ['prospect', 'signaled', 'qualified'], to: 'disqualified', by: ['role:rep', 'admin', 'app'] },
    },
  },
  fields: {
    organization: f.string({ required: true, maxLength: 300, label: 'OpenCRM organization ref' }),
    market: f.string({ maxLength: 300, label: 'Market ref' }),
    marketKey: f.string({ required: true, maxLength: 300, label: 'Market scope key' }),
    owner: f.person({ label: 'Account owner' }),
    tier: f.enum(ACCOUNT_TIERS, { label: 'Tier' }),
    intentScore: f.number({ min: -100, max: 1_000, label: 'Derived intent score' }),
    summary: f.text({ maxLength: 2_000, search: true, label: 'Outbound summary' }),
    dossierReady: f.boolean({ required: true, label: 'Dossier ready' }),
    dossierReadyAt: f.datetime({ label: 'Dossier ready at' }),
    outboundStatus: f.enum(TARGET_ACCOUNT_STATUSES, { required: true, label: 'Outbound status' }),
    legacyAccount: f.ref('accounts', { onDelete: 'nullify', label: 'Legacy account' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const signals = defineCollection({
  label: 'Signals', titles: { de: 'Signale', pl: 'Sygnały', nb: 'Signaler' },
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  amounts: ['weight'],
  access: { read: ['members', 'app'], write: ['role:rep', 'admin', 'app'] },
  fields: {
    account: f.ref('accounts', { label: 'Account' }),
    targetAccount: f.ref('targetAccounts', { label: 'Target account' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref' }),
    kind: f.string({ required: true, maxLength: 80, label: 'Signal kind' }),
    source: f.string({ required: true, maxLength: 80, label: 'Source' }),
    weight: f.number({ required: true, min: -100, max: 100, label: 'Signal weight' }),
    summary: f.text({ required: true, maxLength: 1_000, label: 'Summary' }),
    sourceUrl: f.string({ maxLength: 500, label: 'Source URL' }),
  },
})

export const facts = defineCollection({
  label: 'Enriched facts', titles: { de: 'Angereicherte Fakten', pl: 'Wzbogacone fakty', nb: 'Berikede fakta' },
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  amounts: ['confidence'],
  access: { read: ['members', 'app'], write: ['role:rep', 'admin', 'app'] },
  fields: {
    account: f.ref('accounts', { required: true, label: 'Account' }),
    lead: f.ref('leads', { label: 'Contact' }),
    person: f.string({ maxLength: 300, label: 'OpenCRM person ref' }),
    factKey: f.string({ required: true, maxLength: 80, label: 'Fact attribute' }),
    factValue: f.text({ required: true, maxLength: 1_000, search: true, label: 'Fact value' }),
    source: f.string({ required: true, maxLength: 120, label: 'Source' }),
    confidence: f.number({ required: true, integer: true, min: 0, max: 100, label: 'Confidence %' }),
    evidenceUrl: f.string({ maxLength: 500, label: 'Evidence URL' }),
  },
})

export const dossierFacts = defineCollection({
  label: 'Dossier facts', titles: { de: 'Dossier-Fakten', pl: 'Fakty dossier', nb: 'Dossierfakta' },
  classification: 'personal',
  writes: 'actions',
  access: {
    owner: 'owner',
    read: ['owner', 'role:analyst', 'admin', 'app'],
    write: ['role:rep', 'role:analyst', 'admin', 'app'],
    sensitive: ['owner', 'role:analyst', 'admin', 'app'],
  },
  unique: [['subjectKey', 'dedupeKey']],
  fields: {
    account: f.ref('accounts', { onDelete: 'nullify', label: 'Account' }),
    targetAccount: f.ref('targetAccounts', { onDelete: 'nullify', label: 'Target account' }),
    lead: f.ref('leads', { onDelete: 'nullify', label: 'Lead' }),
    outboundLead: f.ref('outboundLeads', { onDelete: 'nullify', label: 'Outbound lead' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref' }),
    subjectKey: f.string({ required: true, maxLength: 100, label: 'Subject key for erasure' }),
    accountSubjectKey: f.string({ maxLength: 100, label: 'Account subject key for cascade erasure' }),
    dedupeKey: f.string({ maxLength: 64, label: 'Content digest for deduplication' }),
    owner: f.person({ label: 'Lead or account owner' }),
    kind: f.enum(DOSSIER_FACT_KINDS, { required: true, label: 'Fact kind' }),
    text: f.text({ required: true, maxLength: 500, sensitive: 'personal', label: 'Fact text' }),
    sourceUrl: f.string({ required: true, format: 'url', maxLength: 500, sensitive: 'personal', label: 'Source URL' }),
    confidence: f.number({ required: true, min: 0, max: 1, label: 'Confidence' }),
    collectedBy: f.string({ required: true, maxLength: 80, sensitive: 'personal', label: 'Collected by' }),
    collectedAt: f.datetime({ required: true, label: 'Collected at' }),
    expiresAt: f.datetime({ label: 'Expires at' }),
  },
})

export const leads = defineCollection({
  label: 'Leads', titles: { de: 'Leads', pl: 'Leady', nb: 'Leads' },
  classification: 'personal',
  custom: true,
  writes: 'actions',
  opens: '/leads/:id',
  access: { read: ['role:rep', 'admin', 'field:readers', 'app'], write: ['role:rep', 'admin', 'app'] },
  unique: [['contactEmail'], ['activeDomainClaim']],
  lifecycle: {
    field: 'status',
    initial: 'new',
    transitions: {
      engageLead: { from: ['new'], to: 'engaged', by: ['role:rep', 'admin', 'app'] },
      qualifyLead: { from: ['new', 'engaged'], to: 'qualified', by: ['role:rep', 'admin', 'app'] },
      suppressLead: {
        from: ['new', 'engaged', 'qualified'],
        to: 'suppressed',
        by: ['role:rep', 'admin', 'app'],
        sets: ['activeDomainClaim', 'suppressionState', 'stageType'],
      },
      closeLead: {
        from: ['new', 'engaged', 'qualified'],
        to: 'closed',
        by: ['role:rep', 'admin', 'app'],
        sets: ['activeDomainClaim', 'stageType', 'cooldownUntil'],
      },
    },
  },
  fields: {
    contactEmail: f.string({ required: true, maxLength: 254, search: true, label: 'Work email' }),
    name: f.string({ required: true, maxLength: 160, search: true, label: 'Full name' }),
    account: f.ref('accounts', { label: 'Account' }),
    domain: f.string({ maxLength: 253, label: 'Normalized domain' }),
    activeDomainClaim: f.string({ maxLength: 300, label: 'Active domain claim' }),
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
    message: f.string({ maxLength: 300, label: 'Messaging angle ref' }),
    dossierRequestedAt: f.datetime({ label: 'Dossier requested at' }),
    cooldownUntil: f.datetime({ label: 'Re-sourcing cooldown until' }),
    source: f.string({ maxLength: 80, label: 'First source' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref' }),
    lastBlockReason: f.string({ maxLength: 500, label: 'Last contact block reason' }),
    status: f.enum(LEAD_STATUSES, { required: true, label: 'Status' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const outboundLeads = defineCollection({
  label: 'Outbound leads', titles: { de: 'Outbound-Leads', pl: 'Leady outbound', nb: 'Utgående leads' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:rep', 'admin', 'field:readers', 'app'], write: ['role:rep', 'admin', 'app'] },
  unique: [['contactEmail']],
  lifecycle: {
    field: 'status',
    initial: 'new',
    transitions: {
      engageOutboundLead: { from: ['new'], to: 'engaged', by: ['role:rep', 'admin', 'app'] },
      qualifyOutboundLead: { from: ['new', 'engaged'], to: 'qualified', by: ['role:rep', 'admin', 'app'] },
      suppressOutboundLead: {
        from: ['new', 'engaged', 'qualified'],
        to: 'suppressed',
        by: ['role:rep', 'admin', 'app'],
        sets: ['suppressionState', 'stageType'],
      },
      closeOutboundLead: {
        from: ['new', 'engaged', 'qualified'],
        to: 'closed',
        by: ['role:rep', 'admin', 'app'],
        sets: ['stageType', 'cooldownUntil'],
      },
    },
  },
  fields: {
    person: f.string({ required: true, maxLength: 300, label: 'OpenCRM person ref' }),
    organization: f.string({ maxLength: 300, label: 'OpenCRM organization ref' }),
    targetAccount: f.ref('targetAccounts', { onDelete: 'nullify', label: 'Target account' }),
    contactEmail: f.string({ required: true, maxLength: 254, search: true, label: 'Outbound email' }),
    domain: f.string({ maxLength: 253, label: 'Normalized domain' }),
    market: f.string({ maxLength: 300, label: 'Market ref' }),
    owner: f.person({ label: 'Owner' }),
    role: f.enum(BUYING_ROLES, { label: 'Buying role' }),
    stageType: f.enum(STAGE_TYPES, { required: true, label: 'Stage type' }),
    score: f.number({ min: -100, max: 1_000, label: 'Derived score' }),
    scoreReasons: f.text({ maxLength: 1_000, label: 'Score explanation' }),
    responseDue: f.datetime({ label: 'SLA due' }),
    legalBasis: f.enum(LEAD_BASES, { required: true, label: 'Outbound legal basis' }),
    suppressionState: f.enum(SUPPRESSION_STATES, { required: true, label: 'Suppression state' }),
    lastBlockReason: f.string({ maxLength: 500, label: 'Last contact block reason' }),
    clickId: f.string({ maxLength: 200, label: 'Ad click ID' }),
    clickNetwork: f.string({ maxLength: 40, label: 'Ad network' }),
    message: f.string({ maxLength: 300, label: 'Messaging angle ref' }),
    dossierRequestedAt: f.datetime({ label: 'Dossier requested at' }),
    cooldownUntil: f.datetime({ label: 'Re-sourcing cooldown until' }),
    source: f.string({ maxLength: 80, label: 'First source' }),
    status: f.enum(OUTBOUND_LEAD_STATUSES, { required: true, label: 'Stage' }),
    legacyLead: f.ref('leads', { onDelete: 'nullify', label: 'Legacy lead' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const touches = defineCollection({
  label: 'Touches', titles: { de: 'Kontaktpunkte', pl: 'Punkty kontaktu', nb: 'Berøringspunkter' },
  kind: 'journal',
  classification: 'personal',
  writes: 'actions',
  amounts: ['points'],
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  fields: {
    lead: f.ref('leads', { label: 'Lead' }),
    outboundLead: f.ref('outboundLeads', { label: 'Outbound lead' }),
    person: f.string({ maxLength: 300, label: 'OpenCRM person ref' }),
    channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
    direction: f.enum(['outbound', 'inbound'], { required: true, label: 'Direction' }),
    kind: f.enum(TOUCH_KINDS, { required: true, label: 'Touch kind' }),
    points: f.number({ required: true, integer: true, min: -100, max: 100, label: 'Score points' }),
    subject: f.string({ maxLength: 300, label: 'Subject' }),
    summary: f.text({ required: true, maxLength: 2_000, label: 'Summary' }),
    externalId: f.string({ maxLength: 200, label: 'External message id' }),
    message: f.string({ maxLength: 300, label: 'Message ref' }),
    actor: f.person({ label: 'Actor' }),
    marketKey: f.string({ maxLength: 300, label: 'Market scope key' }),
    domain: f.string({ maxLength: 253, label: 'Normalized domain' }),
    occurredAt: f.datetime({ label: 'Occurred at' }),
  },
})

export const stageHistory = defineCollection({
  label: 'Stage transitions', titles: { de: 'Phasenwechsel', pl: 'Zmiany etapów', nb: 'Stadieoverganger' },
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  amounts: ['dwellMinutes'],
  access: { read: ['members', 'app'], write: ['role:rep', 'admin', 'app'] },
  fields: {
    entityKind: f.enum(['lead', 'deal'], { required: true, label: 'Entity kind' }),
    entityRef: f.string({ required: true, maxLength: 120, label: 'Entity ID' }),
    person: f.string({ maxLength: 300, label: 'OpenCRM person ref' }),
    fromStage: f.string({ required: true, maxLength: 60, label: 'From stage' }),
    toStage: f.string({ required: true, maxLength: 60, label: 'To stage' }),
    dwellMinutes: f.number({ required: true, integer: true, min: 0, label: 'Dwell minutes' }),
    note: f.string({ maxLength: 400, label: 'Transition note' }),
  },
})

export const proposals = defineCollection({
  label: 'Approval queue', titles: { de: 'Freigabe-Warteschlange', pl: 'Kolejka zatwierdzeń', nb: 'Godkjenningskø' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  // Status transitions are intentionally enforced exclusively inside guarded server actions
  // (decideProposal, markProposalExecuted, proposeTouch, vetoWindowExpired) so direct collection
  // transitions or writes cannot bypass consent, suppression, policy or daily-cap checks.
  fields: {
    lead: f.ref('leads', { label: 'Lead' }),
    outboundLead: f.ref('outboundLeads', { onDelete: 'nullify', label: 'Outbound lead' }),
    person: f.string({ maxLength: 300, label: 'OpenCRM person ref' }),
    marketKey: f.string({ maxLength: 300, label: 'Market scope key' }),
    channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
    kind: f.string({ required: true, maxLength: 80, label: 'Kind' }),
    subject: f.string({ maxLength: 300, label: 'Proposed subject' }),
    body: f.text({ required: true, maxLength: 20_000, label: 'Proposed body' }),
    rationale: f.text({ maxLength: 1_000, label: 'Why now' }),
    senderAddress: f.string({ maxLength: 254, label: 'Sender mailbox address' }),
    message: f.string({ maxLength: 300, label: 'Message ref' }),
    assignee: f.person({ label: 'Assigned rep' }),
    vetoMinutes: f.number({
      integer: true,
      min: MIN_VETO_MINUTES,
      max: MAX_VETO_MINUTES,
      label: 'Veto window (minutes)',
    }),
    vetoDeadline: f.datetime({ label: 'Auto-approve after' }),
    blockReason: f.string({ maxLength: 500, label: 'Policy or suppression note' }),
    edited: f.boolean({ label: 'Edited before approval' }),
    decidedAt: f.datetime({ label: 'Decided at' }),
    executedAt: f.datetime({ label: 'Executed at' }),
    decisionBy: f.enum(DECISION_SOURCES, { label: 'Decision source' }),
    sourceProposal: f.ref('proposals', { onDelete: 'nullify', label: 'Origin blocked email proposal' }),
    status: f.enum(PROPOSAL_STATUSES, { required: true, label: 'Status' }),
  },
})

export const deals = defineCollection({
  label: 'Deals', titles: { de: 'Deals', pl: 'Transakcje', nb: 'Avtaler' },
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
    nextStep: f.string({ maxLength: 300, label: 'Next step' }),
    nextStepDue: f.date({ label: 'Next step due' }),
    lostReason: f.string({ maxLength: 300, label: 'Lost reason' }),
    dealRoomNotes: f.text({ maxLength: 4_000, label: 'Shared Deal Room brief' }),
    signatureStatus: f.enum(SIGNATURE_STATUSES, { label: 'Signature status' }),
    dealRef: f.string({ maxLength: 300, label: 'OpenCRM deal ref' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref' }),
    status: f.enum(DEAL_STATUSES, { required: true, label: 'Stage' }),
    readers: f.apps({ label: 'Background readers' }),
  },
})

export const dealActivities = defineCollection({
  label: 'Deal activities', titles: { de: 'Aktivitäten zu Deals', pl: 'Działania przy transakcjach', nb: 'Aktiviteter på avtaler' },
  kind: 'journal',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  fields: {
    deal: f.ref('deals', { required: true, label: 'Deal' }),
    account: f.ref('accounts', { required: true, label: 'Account' }),
    actor: f.person({ label: 'Logged by' }),
    note: f.text({ required: true, maxLength: 8_000, search: true, label: 'Activity note' }),
    nextStep: f.string({ maxLength: 300, label: 'Next step' }),
    nextStepDue: f.date({ label: 'Next step due' }),
    sourceKind: f.string({ maxLength: 40, label: 'Source kind' }),
    sourceRef: f.string({ maxLength: 300, label: 'Source ref' }),
  },
})

export const dealRooms = defineCollection({
  label: 'Deal Rooms', titles: { de: 'Deal Rooms', pl: 'Deal Roomy', nb: 'Deal Rooms' },
  classification: 'internal',
  links: true,
  writes: 'actions',
  opens: '/rooms/:id',
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  fields: {
    deal: f.ref('deals', { onDelete: 'nullify', label: 'Deal' }),
    dealRef: f.string({ maxLength: 300, label: 'OpenCRM deal ref' }),
    headline: f.string({ required: true, maxLength: 200, label: 'Headline' }),
    brief: f.text({ required: true, maxLength: 8_000, label: 'Buyer-facing mutual action plan' }),
    commercialSummary: f.text({ maxLength: 4_000, label: 'Commercial options' }),
    securitySummary: f.text({ maxLength: 4_000, label: 'Security & architecture overview' }),
  },
})

export const roomBuyers = defineCollection({
  label: 'Deal Room stakeholders', titles: { de: 'Beteiligte im Deal Room', pl: 'Interesariusze Deal Room', nb: 'Interessenter i Deal Room' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:rep', 'admin', 'app'], write: ['role:rep', 'admin', 'app'] },
  unique: [['room', 'buyerEmail']],
  fields: {
    room: f.ref('dealRooms', { required: true, label: 'Deal Room' }),
    buyerName: f.string({ required: true, maxLength: 160, search: true, label: 'Stakeholder name' }),
    buyerEmail: f.string({ required: true, maxLength: 254, search: true, label: 'Stakeholder email' }),
    buyerRole: f.enum(ROOM_BUYER_ROLES, { required: true, label: 'Stakeholder role' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref' }),
    lastResponse: f.text({ maxLength: 2_000, label: 'Latest stakeholder note' }),
    status: f.enum(ROOM_BUYER_STATUSES, { required: true, label: 'Portal state' }),
  },
})

export const calls = defineCollection({
  label: 'Deal calls & briefings', titles: { de: 'Deal-Gespräche & Briefings', pl: 'Rozmowy i briefingi transakcji', nb: 'Avtalesamtaler og briefinger' },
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
    deal: f.ref('deals', { onDelete: 'nullify', label: 'Deal' }),
    account: f.ref('accounts', { onDelete: 'nullify', label: 'Account' }),
    dealRef: f.string({ maxLength: 300, label: 'OpenCRM deal ref' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref' }),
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

export const crm_moves = defineCollection({
  label: 'OpenCRM data move map', titles: { de: 'Zuordnung der Datenübertragung zu OpenCRM', pl: 'Mapa przeniesienia danych do OpenCRM', nb: 'Kart over dataflytting til OpenCRM' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['admin', 'app'], write: ['admin', 'app'] },
  unique: [['kind', 'oldId']],
  fields: {
    kind: f.enum(CRM_MOVE_KINDS, { required: true, label: 'Record kind' }),
    oldId: f.string({ required: true, maxLength: 120, label: 'Legacy Pipeline ID' }),
    newRef: f.string({ maxLength: 300, label: 'OpenCRM ref' }),
    secondaryRef: f.string({ maxLength: 300, label: 'Secondary Pipeline ref' }),
    status: f.enum(CRM_MOVE_STATUSES, { required: true, label: 'Status' }),
    error: f.string({ maxLength: 500, label: 'Error or conflict reason' }),
    movedAt: f.datetime({ label: 'Moved at' }),
  },
})

export const crmBridgeState = defineCollection({
  label: 'OpenCRM bridge state', titles: { de: 'Stand der OpenCRM-Anbindung', pl: 'Stan połączenia z OpenCRM', nb: 'Status for OpenCRM-koblingen' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    moveStarted: f.boolean({ required: true, label: 'Move started' }),
    startedAt: f.datetime({ label: 'Started at' }),
    lastRunAt: f.datetime({ label: 'Last run at' }),
    personSyncCursor: f.string({ maxLength: 300, label: 'Person erasure sync cursor' }),
  },
})

export default defineApp({
  name: 'Pipeline',
  subtitle: 'Accounts, leads, approval queue, calls & Deal Rooms',
  description:
    'Event-sourced revenue hub of OpenGTM: account graph, append-only signal, touch, fact and stage journals, workspace suppressions, per-market trust policies with rehab, domain caps, personal dossiers, central approval queue, AI call intelligence and customer-portal Deal Rooms.',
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
      label: 'Account Executive', titles: { de: 'Account Executive', pl: 'Account Executive', nb: 'Account Executive' },
      description: 'Works accounts, leads, the approval queue, video calls and active deals.', descriptions: { de: 'Bearbeitet Accounts, Leads, die Freigabe-Warteschlange, Videogespräche und laufende Deals.', pl: 'Obsługuje konta, leady, kolejkę zatwierdzeń, rozmowy wideo i aktywne transakcje.', nb: 'Jobber med kontoer, leads, godkjenningskøen, videosamtaler og aktive avtaler.' },
      default: 'admin',
    },
    analyst: {
      label: 'Revenue Analyst', titles: { de: 'Umsatzanalyse', pl: 'Analityk przychodów', nb: 'Inntektsanalyse' },
      description: 'Reads sourced lead and account dossier facts and reviews conversion quality.', descriptions: { de: 'Liest beschaffte Lead- und Account-Dossierfakten und prüft die Qualität der Conversions.', pl: 'Czyta pozyskane fakty z dossier leadów i kont oraz ocenia jakość konwersji.', nb: 'Leser innhentede dossierfakta om leads og kontoer og vurderer konverteringskvaliteten.' },
      default: 'admin',
    },
  },
  surfaces: {
    'nav:organization@1': { title: SURFACE_TITLES.nav.en, titles: SURFACE_TITLES.nav },
    'record:deal@2': { title: SURFACE_TITLES.deal.en, titles: SURFACE_TITLES.deal },
  },
  collections: {
    integrations,
    policies,
    rehabStates,
    marketBlocklist,
    suppressions,
    accounts,
    targetAccounts,
    signals,
    facts,
    dossierFacts,
    leads,
    outboundLeads,
    touches,
    stageHistory,
    proposals,
    deals,
    dealActivities,
    dealRooms,
    roomBuyers,
    calls,
    crm_moves,
    crmBridgeState,
  },
  widgets: {
    queue: {
      title: 'My Revenue Queue',
      description: 'Pending outbound and follow-up proposals, hot accounts and open deal pipeline.',
    },
  },
  contracts: {
    defines: {
      'account@1': accountContract,
      'lead@1': leadContract,
      'deal@1': dealContract,
      ...OUTBOUND_CONTRACTS,
      'knowledge@1': knowledgeContract,
      // Only redeclare the formats Pipeline asks for. OpenCRM owns the member-only pipeline format.
      'organization@1': organizationContract,
      'person@1': personContract,
      'affiliation@1': affiliationContract,
      'deal@2': crmDealContract,
      'activity@1': activityContract,
    },
    asks: [
      'market@1',
      'message@1',
      'knowledge@1',
      'organization@1',
      'person@1',
      'affiliation@1',
      'deal@2',
      'activity@1',
    ],
    callsAsApp: ['message@1', 'organization@1', 'person@1', 'affiliation@1', 'deal@2', 'activity@1'],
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
          dossierReadyAt: 'dossierReadyAt',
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
          addFacts: 'addAccountFacts',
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
          message: 'message',
          dossierRequestedAt: 'dossierRequestedAt',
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
          dossier: 'getLeadDossier',
          checkDomain: 'checkDomain',
          policyStats: 'getPolicyStats',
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
          log: 'logDeal',
        },
        callers: 'integrations.callers',
      },
      'target-account@1': {
        collection: 'targetAccounts',
        fields: {
          organization: 'organization',
          market: 'market',
          owner: 'owner',
          tier: 'tier',
          intentScore: 'intentScore',
          summary: 'summary',
          dossierReady: 'dossierReady',
          dossierReadyAt: 'dossierReadyAt',
          outboundStatus: 'outboundStatus',
          legacyAccount: 'legacyAccount',
        },
        states: {
          prospect: ['prospect'],
          signaled: ['signaled'],
          qualified: ['qualified'],
          customer: ['customer'],
          disqualified: ['disqualified'],
        },
        actions: {
          upsert: 'upsertTargetAccount',
          signal: 'signalTargetAccount',
          addFacts: 'addTargetAccountFacts',
        },
        callers: 'integrations.callers',
      },
      'lead@2': {
        collection: 'outboundLeads',
        fields: {
          person: 'person',
          organization: 'organization',
          targetAccount: 'targetAccount',
          email: 'contactEmail',
          market: 'market',
          owner: 'owner',
          role: 'role',
          stage: 'status',
          stageType: 'stageType',
          score: 'score',
          scoreReasons: 'scoreReasons',
          responseDue: 'responseDue',
          legalBasis: 'legalBasis',
          suppression: 'suppressionState',
          clickId: 'clickId',
          clickNetwork: 'clickNetwork',
          message: 'message',
          dossierRequestedAt: 'dossierRequestedAt',
          legacyLead: 'legacyLead',
        },
        states: {
          new: ['new'],
          engaged: ['engaged'],
          qualified: ['qualified'],
          suppressed: ['suppressed'],
          closed: ['closed'],
        },
        actions: {
          ingest: 'ingestLeadV2',
          touch: 'logTouchV2',
          propose: 'proposeTouchV2',
          suppress: 'suppressAddress',
          checkSuppression: 'checkSuppression',
          proposalStatus: 'getProposalStatus',
          dossier: 'getLeadDossierV2',
          checkDomain: 'checkDomain',
          policyStats: 'getPolicyStats',
        },
        callers: 'integrations.callers',
      },
    },
  },
})
