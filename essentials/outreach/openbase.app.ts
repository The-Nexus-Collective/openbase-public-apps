import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { accountContract, dealContract, leadContract, marketContract, messageContract } from './shared/contracts'
import { knowledgeContract } from './shared/knowledge'

export const MAILBOX_PROVIDERS = ['GOOGLE', 'MICROSOFT', 'AZURE'] as const
export const DOMAIN_STATUSES = ['provisioning', 'warming', 'ready', 'quarantined'] as const
export const MAILBOX_STATUSES = ['warming', 'active', 'paused', 'quarantined'] as const
export const OAUTH_STATUSES = ['unconfigured', 'initiated', 'connected'] as const
export const SEQUENCE_STATUSES = ['active', 'paused', 'archived'] as const
export const ENROLLMENT_STATUSES = ['enrolled', 'drafted', 'replied', 'completed', 'stopped'] as const
export const PROPOSAL_APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'blocked'] as const
export const SEND_WINDOW_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export const SEND_LOG_KINDS = ['sent', 'replied', 'positive_reply', 'ooo', 'bounced', 'unsubscribed'] as const
export const WARM_MESSAGE_STATUSES = ['queued', 'sent', 'blocked'] as const
export const ESCALATION_STATUSES = ['open', 'answered', 'dismissed'] as const

export const MODEL = 'anthropic/claude-sonnet-5.5'

export const providerConfig = defineCollection({
  label: 'InboxKit & transport configuration',
  classification: 'sensitive',
  writes: 'actions',
  access: { read: ['role:operator', 'admin', 'app'], write: ['admin', 'app'], sensitive: ['admin', 'app'] },
  unique: [['scope']],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    inboxkitBaseUrl: f.string({ required: true, maxLength: 300, label: 'InboxKit API base URL' }),
    inboxkitWorkspaceId: f.string({ maxLength: 160, label: 'InboxKit workspace ID' }),
    inboxkitApiKey: f.string({ maxLength: 500, sensitive: 'personal', label: 'InboxKit API key' }),
    eventsHookUrl: f.string({ maxLength: 500, label: 'InboxKit webhook URL' }),
    unsubscribeHookUrl: f.string({ maxLength: 500, label: 'RFC-8058 unsubscribe webhook URL' }),
    leadSyncCursor: f.string({ maxLength: 300, label: 'lead@1 changes cursor' }),
    autopilotEnabled: f.boolean({ label: 'Sends automatically' }),
    lastAutopilotTickAt: f.datetime({ label: 'Last sending run' }),
    lastAutopilotNote: f.string({ maxLength: 500, label: 'What the last sending run did' }),
    lastReplyPollAt: f.datetime({ label: 'Last reply check' }),
  },
})

export const domains = defineCollection({
  label: 'Outbound domains',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['role:operator', 'admin', 'app'] },
  unique: [['hostname']],
  lifecycle: {
    field: 'status',
    initial: 'provisioning',
    transitions: {
      startDomainWarmup: { from: ['provisioning'], to: 'warming', by: ['role:operator', 'admin', 'app'] },
      activateDomain: { from: ['provisioning', 'warming'], to: 'ready', by: ['role:operator', 'admin', 'app'] },
      quarantineDomain: { from: ['provisioning', 'warming', 'ready'], to: 'quarantined', by: ['role:operator', 'admin', 'app'] },
      recoverDomain: { from: ['quarantined'], to: 'warming', by: ['role:operator', 'admin', 'app'] },
    },
  },
  fields: {
    hostname: f.string({ required: true, maxLength: 253, search: true, label: 'Domain hostname' }),
    inboxkitDomainId: f.string({ maxLength: 120, label: 'InboxKit domain ID' }),
    provider: f.enum(MAILBOX_PROVIDERS, { required: true, label: 'Provider' }),
    forwardingUrl: f.string({ maxLength: 500, label: 'Root domain redirect URL' }),
    spfPassed: f.boolean({ label: 'SPF verified' }),
    dkimPassed: f.boolean({ label: 'DKIM verified' }),
    dmarcPassed: f.boolean({ label: 'DMARC verified' }),
    healthScore: f.number({ min: 0, max: 100, label: 'InfraGuard health score' }),
    quarantineReason: f.string({ maxLength: 500, label: 'Quarantine reason' }),
    status: f.enum(DOMAIN_STATUSES, { required: true, label: 'Status' }),
  },
})

export const mailboxes = defineCollection({
  label: 'Sender mailboxes',
  classification: 'sensitive',
  writes: 'actions',
  access: { read: ['role:operator', 'admin', 'app'], write: ['admin', 'app'], sensitive: ['admin', 'app'] },
  unique: [['address']],
  lifecycle: {
    field: 'status',
    initial: 'warming',
    transitions: {
      activateMailbox: { from: ['warming'], to: 'active', by: ['admin', 'app'] },
      pauseMailbox: { from: ['warming', 'active'], to: 'paused', by: ['role:operator', 'admin', 'app'] },
      resumeMailbox: { from: ['paused'], to: 'active', by: ['admin', 'app'] },
      quarantineMailbox: { from: ['warming', 'active', 'paused'], to: 'quarantined', by: ['admin', 'app'] },
      recoverMailbox: { from: ['quarantined'], to: 'warming', by: ['admin', 'app'] },
    },
  },
  fields: {
    address: f.string({ required: true, maxLength: 254, search: true, label: 'Sender address' }),
    senderName: f.string({ required: true, maxLength: 160, label: 'Sender display name' }),
    domain: f.ref('domains', { required: true, label: 'Outbound domain' }),
    owner: f.person({ label: 'Account manager' }),
    provider: f.enum(MAILBOX_PROVIDERS, { required: true, label: 'Provider' }),
    inboxkitMailboxId: f.string({ maxLength: 120, label: 'InboxKit mailbox ID' }),
    dailySendCap: f.number({ required: true, integer: true, min: 1, max: 200, label: 'Daily send cap' }),
    warmupScore: f.number({ min: 0, max: 100, label: 'Warmup score' }),
    warmupStartedAt: f.datetime({ label: 'Started sending (ramp day 0)' }),
    lastSentAt: f.datetime({ label: 'Last email sent' }),
    lastPolledAt: f.datetime({ label: 'Last reply check' }),
    lastError: f.string({ maxLength: 300, label: 'Last sending problem' }),
    signature: f.text({ maxLength: 2_000, label: 'Plain-text signature' }),
    oauthStatus: f.enum(OAUTH_STATUSES, { required: true, label: 'Direct HTTPS OAuth status' }),
    oauthClientId: f.string({ maxLength: 300, label: 'OAuth client ID' }),
    oauthClientSecret: f.string({ maxLength: 500, sensitive: 'personal', label: 'OAuth client secret' }),
    oauthRefreshToken: f.string({ maxLength: 2_000, sensitive: 'personal', label: 'OAuth refresh token' }),
    oauthTenantId: f.string({ maxLength: 160, label: 'Microsoft Entra tenant ID' }),
    lastHistoryCursor: f.string({ maxLength: 300, label: 'Provider poll cursor' }),
    quarantineReason: f.string({ maxLength: 500, label: 'Quarantine reason' }),
    status: f.enum(MAILBOX_STATUSES, { required: true, label: 'Status' }),
  },
})

export const sequences = defineCollection({
  label: 'Sequences',
  classification: 'internal',
  custom: true,
  writes: 'actions',
  opens: '/sequences/:id',
  access: { read: ['members', 'app'], write: ['role:operator', 'admin', 'app'] },
  lifecycle: {
    field: 'status',
    initial: 'active',
    transitions: {
      pauseSequence: { from: ['active'], to: 'paused', by: ['role:operator', 'admin'] },
      resumeSequence: { from: ['paused'], to: 'active', by: ['role:operator', 'admin'] },
      archiveSequence: { from: ['active', 'paused'], to: 'archived', by: ['role:operator', 'admin'] },
    },
  },
  fields: {
    name: f.string({ required: true, maxLength: 160, search: true, label: 'Sequence name' }),
    market: f.string({ required: true, maxLength: 300, label: 'Market ref (market@1)' }),
    message: f.string({ maxLength: 300, label: 'Messaging angle ref (message@1)' }),
    stepCount: f.number({ required: true, integer: true, min: 1, max: 6, label: 'Steps' }),
    stepGapDays: f.number({ required: true, integer: true, min: 1, max: 30, label: 'Business days between steps' }),
    stepBriefs: f.text({ required: true, maxLength: 6_000, label: 'Step instructions & cadence brief' }),
    proposalKind: f.string({ required: true, maxLength: 80, label: 'Pipeline trust-policy kind' }),
    timeZone: f.string({ maxLength: 64, label: 'Time zone of the market' }),
    marketName: f.string({ maxLength: 160, label: 'Market name' }),
    marketLanguage: f.string({ maxLength: 20, label: 'Language of the market' }),
    postalAddress: f.text({ maxLength: 500, label: 'Postal address in the footer' }),
    sendWindowStartHour: f.number({ integer: true, min: 0, max: 23, label: 'Sends from (hour)' }),
    sendWindowEndHour: f.number({ integer: true, min: 1, max: 24, label: 'Sends until (hour)' }),
    sendWindowDays: f.enums(SEND_WINDOW_DAYS, { label: 'Sending days' }),
    status: f.enum(SEQUENCE_STATUSES, { required: true, label: 'Status' }),
  },
})

export const enrollments = defineCollection({
  label: 'Enrollments',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:operator', 'admin', 'app'], write: ['role:operator', 'admin', 'app'] },
  unique: [['sequence', 'leadRef']],
  lifecycle: {
    field: 'status',
    initial: 'enrolled',
    transitions: {
      markDrafted: {
        from: ['enrolled'],
        to: 'drafted',
        by: ['role:operator', 'admin', 'app'],
        sets: ['lastProposalId', 'lastProposalStatus', 'lastSubject', 'lastBody', 'lastError'],
      },
      advanceStep: {
        from: ['drafted'],
        to: 'enrolled',
        by: ['role:operator', 'admin', 'app'],
        sets: ['currentStep', 'nextStepAt', 'threadExternalId', 'lastProposalStatus', 'lastError', 'failedAttempts', 'sendingStep'],
      },
      markReplied: { from: ['enrolled', 'drafted'], to: 'replied', by: ['role:operator', 'admin', 'app'], sets: ['stopReason'] },
      completeEnrollment: {
        from: ['enrolled', 'drafted'],
        to: 'completed',
        by: ['role:operator', 'admin', 'app'],
        sets: ['threadExternalId', 'nextStepAt', 'lastError', 'failedAttempts', 'sendingStep'],
      },
      stopEnrollment: {
        from: ['enrolled', 'drafted'],
        to: 'stopped',
        by: ['role:operator', 'admin', 'app'],
        sets: ['stopReason', 'lastProposalId', 'lastProposalStatus'],
      },
    },
  },
  fields: {
    sequence: f.ref('sequences', { required: true, label: 'Sequence' }),
    leadRef: f.string({ required: true, maxLength: 300, label: 'Lead ref (lead@1)' }),
    accountRef: f.string({ maxLength: 300, label: 'Account ref (account@1)' }),
    recipientAddress: f.string({ required: true, maxLength: 254, search: true, label: 'Recipient email' }),
    recipientName: f.string({ required: true, maxLength: 160, search: true, label: 'Recipient name' }),
    companyWebsite: f.string({ maxLength: 500, label: 'Company website' }),
    mailbox: f.ref('mailboxes', { required: true, label: 'Assigned mailbox' }),
    currentStep: f.number({ required: true, integer: true, min: 1, max: 10, label: 'Current step' }),
    nextStepAt: f.datetime({ label: 'Next email due' }),
    lastProposalId: f.string({ maxLength: 120, label: 'Pipeline proposal ID' }),
    lastProposalStatus: f.enum(PROPOSAL_APPROVAL_STATUSES, { label: 'Approval in Pipeline' }),
    lastSubject: f.string({ maxLength: 300, label: 'Latest draft subject' }),
    lastBody: f.text({ maxLength: 20_000, label: 'Latest draft body' }),
    threadExternalId: f.string({ maxLength: 200, label: 'Provider thread ID' }),
    lastError: f.string({ maxLength: 300, label: 'Last sending problem' }),
    failedAttempts: f.number({ integer: true, min: 0, max: 100, label: 'Failed sending attempts' }),
    sendingStep: f.number({ integer: true, min: 1, max: 10, label: 'Step handed to the mailbox, outcome not yet recorded' }),
    stopReason: f.string({ maxLength: 300, label: 'Stop reason' }),
    status: f.enum(ENROLLMENT_STATUSES, { required: true, label: 'Status' }),
  },
})

export const sendLog = defineCollection({
  label: 'Send & reply journal',
  kind: 'journal',
  classification: 'personal',
  amounts: ['units'],
  writes: 'actions',
  access: { read: ['role:operator', 'admin', 'app'], write: ['role:operator', 'admin', 'app'] },
  fields: {
    mailbox: f.ref('mailboxes', { required: true, label: 'Mailbox' }),
    enrollment: f.ref('enrollments', { label: 'Enrollment' }),
    leadRef: f.string({ required: true, maxLength: 300, label: 'Lead ref' }),
    recipientAddress: f.string({ required: true, maxLength: 254, label: 'Recipient address' }),
    direction: f.enum(['outbound', 'inbound'], { required: true, label: 'Direction' }),
    kind: f.enum(SEND_LOG_KINDS, { required: true, label: 'Event kind' }),
    units: f.number({ required: true, integer: true, min: -1, max: 1, label: 'Units' }),
    subject: f.string({ maxLength: 300, label: 'Subject' }),
    externalMessageId: f.string({ maxLength: 200, label: 'Provider message ID' }),
    threadId: f.string({ maxLength: 200, label: 'Provider thread ID' }),
    excerpt: f.text({ maxLength: 2_000, label: 'Message excerpt' }),
  },
})

export const warmMessages = defineCollection({
  label: 'Warm workspace emails',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:operator', 'admin', 'app'], write: ['role:operator', 'admin', 'app'] },
  lifecycle: {
    field: 'status',
    initial: 'queued',
    transitions: {
      markWarmSent: { from: ['queued'], to: 'sent', by: ['role:operator', 'admin', 'app'] },
      blockWarmMessage: { from: ['queued'], to: 'blocked', by: ['role:operator', 'admin', 'app'] },
    },
  },
  fields: {
    leadRef: f.string({ required: true, maxLength: 300, label: 'Lead ref (lead@1)' }),
    recipientAddress: f.string({ required: true, maxLength: 254, search: true, label: 'Recipient email' }),
    recipientName: f.string({ required: true, maxLength: 160, label: 'Recipient name' }),
    subject: f.string({ required: true, maxLength: 300, label: 'Subject' }),
    body: f.text({ required: true, maxLength: 20_000, label: 'Plain-text body' }),
    externalMessageId: f.string({ maxLength: 200, label: 'Sent message ID' }),
    blockReason: f.string({ maxLength: 400, label: 'Block reason' }),
    status: f.enum(WARM_MESSAGE_STATUSES, { required: true, label: 'Status' }),
  },
})

export const escalations = defineCollection({
  label: 'Knowledge-gap escalations',
  classification: 'personal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: ['role:operator', 'admin', 'app'] },
  lifecycle: {
    field: 'status',
    initial: 'open',
    transitions: {
      markEscalationAnswered: { from: ['open'], to: 'answered', by: ['role:operator', 'admin', 'app'] },
      dismissEscalation: { from: ['open'], to: 'dismissed', by: ['role:operator', 'admin', 'app'] },
    },
  },
  fields: {
    leadRef: f.string({ required: true, maxLength: 300, label: 'Lead ref (lead@1)' }),
    recipientAddress: f.string({ required: true, maxLength: 254, search: true, label: 'Prospect email' }),
    recipientName: f.string({ required: true, maxLength: 160, label: 'Prospect name' }),
    question: f.text({ required: true, maxLength: 1_000, search: true, label: 'Unanswered prospect question' }),
    inboundExcerpt: f.text({ maxLength: 2_000, label: 'Original reply excerpt' }),
    answer: f.text({ maxLength: 4_000, label: 'Approved answer contributed to Brain' }),
    knowledgeRef: f.string({ maxLength: 300, label: 'Brain page ref (knowledge@1)' }),
    status: f.enum(ESCALATION_STATUSES, { required: true, label: 'Status' }),
  },
})

export default defineApp({
  name: 'Outreach',
  subtitle: '1:1 email outreach, mailbox pools and guardrails',
  description:
    'Isolated outbound and warm email engine of OpenGTM: InboxKit domain and mailbox pool control plane, Path A direct Gmail REST and Microsoft Graph HTTPS transport (zero AWS SES exposure), automated business-hours sequence scheduling, warmup ramp and bounce guardrails, warm workspace mailbox follow-ups, RFC-8058 one-click unsubscribe and Brain knowledge-gap escalation.',
  icon: 'send',
  color: 'teal',
  category: 'sales',
  services: ['ai', 'web', 'http', 'mailboxes'],
  models: [MODEL],
  roles: {
    operator: {
      label: 'Outreach Operator',
      description: 'Manages sequences, enrolls leads, pauses mailboxes, answers escalations and sends warm emails.',
      default: 'manager',
    },
  },
  surfaces: {
    'record:lead@1': { title: 'Outreach' },
    'record:account@1': { title: 'Outreach' },
  },
  collections: {
    providerConfig,
    domains,
    mailboxes,
    sequences,
    enrollments,
    sendLog,
    warmMessages,
    escalations,
  },
  widgets: {
    poolHealth: {
      title: 'Mailbox Pool & Deliverability',
      description: 'Shows active vs warming vs quarantined mailboxes, ramped daily capacity remaining, due steps and reply metrics.',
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
    asks: ['market@1', 'message@1', 'account@1', 'lead@1', 'knowledge@1'],
  },
})
