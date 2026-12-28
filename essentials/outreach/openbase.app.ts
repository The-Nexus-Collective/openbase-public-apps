import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { accountContract, leadContract, marketContract, messageContract } from './shared/contracts'
import { CRM_OBJECTION_CHANNELS, activityContract, crmDealContract, organizationContract, personContract } from './shared/crm-contracts'
import { knowledgeContract } from './shared/knowledge'
import { leadV2Contract, targetAccountContract } from './shared/outbound-contracts'
import { SURFACE_TITLES } from './shared/surfaces'

export const MAILBOX_PROVIDERS = ['GOOGLE', 'MICROSOFT', 'AZURE'] as const
export const DOMAIN_STATUSES = ['provisioning', 'warming', 'ready', 'quarantined'] as const
export const MAILBOX_STATUSES = ['warming', 'active', 'paused', 'quarantined'] as const
export const OAUTH_STATUSES = ['unconfigured', 'initiated', 'connected'] as const
export const MAILBOX_ORDER_STATUSES = ['quoted', 'placing', 'placed', 'ready', 'failed', 'unknown', 'expired'] as const
export const RENEWAL_CYCLES = ['monthly', 'quarterly', 'yearly'] as const
export const SEQUENCE_STATUSES = ['active', 'paused', 'archived'] as const
export const ENROLLMENT_STATUSES = ['enrolled', 'drafted', 'replied', 'completed', 'stopped'] as const
export const PROPOSAL_APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'blocked'] as const
export const SEND_WINDOW_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export const SEND_LOG_KINDS = [
  'sent',
  'replied',
  'positive_reply',
  'neutral_reply',
  'negative_reply',
  'auto_reply',
  'ooo',
  'bounced',
  'unsubscribed',
  'notification',
] as const
export const INBOUND_CATEGORIES = ['human_reply', 'auto_reply', 'bounce', 'unsubscribe', 'notification'] as const
export const INBOUND_SENTIMENTS = ['positive', 'neutral', 'negative'] as const
export const INBOUND_JOURNAL_STATUSES = ['pending', 'recorded'] as const
export const INBOUND_RECEIPT_STATUSES = ['matched', 'unmatched'] as const
export const REPLY_NEXT_STEPS = ['offer_link', 'booking', 'call_times', 'answer_only'] as const
export const WARM_MESSAGE_STATUSES = ['queued', 'sent', 'blocked'] as const
export const ESCALATION_STATUSES = ['open', 'answered', 'dismissed'] as const

export type UsedDossierFact = {
  kind: string
  text: string
  sourceUrl: string
}

export const MODEL = 'anthropic/claude-sonnet-5.6'

export const providerConfig = defineCollection({
  label: 'InboxKit & transport configuration', titles: { de: 'InboxKit- & Versandeinstellungen', pl: 'Konfiguracja InboxKit i transportu', nb: 'InboxKit- og transportoppsett' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['role:operator', 'admin', 'app'], write: ['admin', 'app'] },
  unique: [['scope']],
  removed: ['inboxkitApiKey'],
  fields: {
    scope: f.enum(['workspace'], { required: true, label: 'Scope' }),
    inboxkitBaseUrl: f.string({ required: true, maxLength: 300, label: 'InboxKit API base URL' }),
    inboxkitWorkspaceId: f.string({ maxLength: 160, label: 'InboxKit workspace ID' }),
    eventsHookUrl: f.string({ maxLength: 500, label: 'InboxKit webhook URL' }),
    unsubscribeHookUrl: f.string({ maxLength: 500, label: 'RFC-8058 unsubscribe webhook URL' }),
    leadSyncCursor: f.string({ maxLength: 300, label: 'lead@1 changes cursor' }),
    leadV2SyncCursor: f.string({ maxLength: 300, label: 'lead@2 changes cursor' }),
    personSyncCursor: f.string({ maxLength: 300, label: 'person@1 changes cursor' }),
    lastRefReconcileAt: f.datetime({ label: 'Last stored ref reconcile run' }),
    autopilotEnabled: f.boolean({ label: 'Sends automatically' }),
    lastAutopilotTickAt: f.datetime({ label: 'Last sending run' }),
    lastAutopilotNote: f.string({ maxLength: 500, label: 'What the last sending run did' }),
    lastReplyPollAt: f.datetime({ label: 'Last reply check' }),
    lastCapacityReportAt: f.datetime({ label: 'Last capacity report' }),
    unmatchedRepliesCount: f.number({ integer: true, min: 0, label: 'Unmatched inbound replies waiting for review' }),
  },
})

export const domains = defineCollection({
  label: 'Outbound domains', titles: { de: 'Versanddomains', pl: 'Domeny wysyłkowe', nb: 'Utgående domener' },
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
  label: 'Sender mailboxes', titles: { de: 'Absenderpostfächer', pl: 'Skrzynki nadawców', nb: 'Avsenderpostbokser' },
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
    appPassword: f.boolean({ label: 'Signs in with the app password from InboxKit' }),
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
  label: 'Sequences', titles: { de: 'Sequenzen', pl: 'Sekwencje', nb: 'Sekvenser' },
  classification: 'internal',
  custom: true,
  writes: 'actions',
  opens: '/sequences/:id',
  access: { read: ['members', 'app'], write: ['role:operator', 'admin', 'app'] },
  lifecycle: {
    field: 'status',
    initial: 'active',
    transitions: {
      pauseSequence: { from: ['active'], to: 'paused', by: ['role:operator', 'admin', 'app'], sets: ['pauseReason'] },
      resumeSequence: { from: ['paused'], to: 'active', by: ['role:operator', 'admin'], sets: ['pauseReason'] },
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
    pauseReason: f.string({ maxLength: 300, label: 'Pause reason' }),
    status: f.enum(SEQUENCE_STATUSES, { required: true, label: 'Status' }),
  },
})

export const enrollments = defineCollection({
  label: 'Enrollments', titles: { de: 'Aufnahmen', pl: 'Zapisy', nb: 'Påmeldinger' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:operator', 'admin', 'app'], write: ['role:operator', 'admin', 'app'] },
  unique: [
    ['sequence', 'leadRef'],
    ['sequence', 'leadV2Ref'],
  ],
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
      markReplied: {
        from: ['enrolled', 'drafted'],
        to: 'replied',
        by: ['role:operator', 'admin', 'app'],
        sets: ['stopReason', 'lastReplyCategory', 'lastReplySentiment', 'lastReplyReason'],
      },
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
        sets: ['stopReason', 'lastProposalId', 'lastProposalStatus', 'lastReplyCategory', 'lastReplySentiment', 'lastReplyReason'],
      },
    },
  },
  fields: {
    sequence: f.ref('sequences', { required: true, label: 'Sequence' }),
    leadRef: f.string({ maxLength: 300, label: 'Legacy lead ref (lead@1)' }),
    accountRef: f.string({ maxLength: 300, label: 'Legacy account ref (account@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Lead ref (lead@2)' }),
    personRef: f.string({ maxLength: 300, label: 'Person ref (person@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'Organization ref (organization@1)' }),
    targetAccountRef: f.string({ maxLength: 300, label: 'Target account ref (target-account@1)' }),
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
    lastReplyCategory: f.enum(INBOUND_CATEGORIES, { label: 'Last reply classification' }),
    lastReplySentiment: f.enum(INBOUND_SENTIMENTS, { label: 'Last reply sentiment' }),
    lastReplyReason: f.string({ maxLength: 500, label: 'Last reply classification reason' }),
    threadExternalId: f.string({ maxLength: 200, label: 'Provider thread ID' }),
    lastError: f.string({ maxLength: 300, label: 'Last sending problem' }),
    failedAttempts: f.number({ integer: true, min: 0, max: 100, label: 'Failed sending attempts' }),
    sendingStep: f.number({ integer: true, min: 1, max: 10, label: 'Step handed to the mailbox, outcome not yet recorded' }),
    stopReason: f.string({ maxLength: 300, label: 'Stop reason' }),
    status: f.enum(ENROLLMENT_STATUSES, { required: true, label: 'Status' }),
  },
})

export const sendLog = defineCollection({
  label: 'Send & reply journal', titles: { de: 'Versand- & Antwortjournal', pl: 'Dziennik wysyłek i odpowiedzi', nb: 'Logg over utsendelser og svar' },
  kind: 'journal',
  classification: 'personal',
  amounts: ['units'],
  writes: 'actions',
  access: { read: ['role:operator', 'admin', 'app'], write: ['role:operator', 'admin', 'app'] },
  fields: {
    mailbox: f.ref('mailboxes', { required: true, label: 'Mailbox' }),
    enrollment: f.ref('enrollments', { label: 'Enrollment' }),
    leadRef: f.string({ maxLength: 300, label: 'Legacy lead ref (lead@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Lead ref (lead@2)' }),
    personRef: f.string({ maxLength: 300, label: 'Person ref (person@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'Organization ref (organization@1)' }),
    recipientAddress: f.string({ required: true, maxLength: 254, label: 'Recipient address' }),
    direction: f.enum(['outbound', 'inbound'], { required: true, label: 'Direction' }),
    kind: f.enum(SEND_LOG_KINDS, { required: true, label: 'Event kind' }),
    units: f.number({ required: true, integer: true, min: -1, max: 1, label: 'Units' }),
    subject: f.string({ maxLength: 300, label: 'Subject' }),
    externalMessageId: f.string({ maxLength: 200, label: 'Provider message ID' }),
    rfcMessageId: f.string({ maxLength: 200, label: 'Normalized RFC 5322 Message-ID' }),
    threadId: f.string({ maxLength: 200, label: 'Provider thread ID' }),
    unsubscribeToken: f.string({ maxLength: 64, label: 'Per-send opaque unsubscribe token' }),
    dedupeKey: f.string({ maxLength: 300, label: 'Deterministic journal entry key' }),
    excerpt: f.text({ maxLength: 2_000, label: 'Message excerpt' }),
    classification: f.enum(INBOUND_CATEGORIES, { label: 'Inbound classification' }),
    sentiment: f.enum(INBOUND_SENTIMENTS, { label: 'Inbound sentiment' }),
    classificationReason: f.string({ maxLength: 500, label: 'Classification reason' }),
    nextStep: f.enum(REPLY_NEXT_STEPS, { label: 'Reply draft next step' }),
  },
})

export const draftFacts = defineCollection({
  label: 'Draft dossier facts', titles: { de: 'Entwürfe von Dossier-Fakten', pl: 'Szkice faktów dossier', nb: 'Utkast til dossierfakta' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:operator', 'admin', 'app'], write: ['role:operator', 'admin', 'app'] },
  fields: {
    enrollment: f.ref('enrollments', { required: true, label: 'Enrollment' }),
    sendLog: f.ref('sendLog', { onDelete: 'nullify', label: 'Send log entry' }),
    leadRef: f.string({ maxLength: 300, label: 'Legacy lead ref (lead@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Lead ref (lead@2)' }),
    personRef: f.string({ maxLength: 300, label: 'Person ref (person@1)' }),
    step: f.number({ required: true, integer: true, min: 1, max: 20, label: 'Sequence step' }),
    factKind: f.string({ required: true, maxLength: 60, label: 'Fact kind' }),
    factText: f.text({ required: true, maxLength: 1_000, label: 'Fact text' }),
    sourceUrl: f.string({ maxLength: 500, label: 'Source URL' }),
  },
})

export const inboundReceipts = defineCollection({
  label: 'Inbound message receipts', titles: { de: 'Eingangsbestätigungen eingehender Nachrichten', pl: 'Potwierdzenia odebranych wiadomości', nb: 'Kvitteringer for innkommende meldinger' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['admin', 'app'], write: ['admin', 'app'], sensitive: ['admin', 'app'] },
  unique: [['receiptKey']],
  lifecycle: {
    field: 'journalStatus',
    initial: 'pending',
    transitions: {
      recordSendLog: {
        from: ['pending'],
        to: 'recorded',
        by: ['admin', 'app'],
        sets: ['sendLogDoneAt'],
      },
    },
  },
  fields: {
    receiptKey: f.string({ required: true, maxLength: 300, label: 'Provider-independent canonical receipt key' }),
    status: f.enum(INBOUND_RECEIPT_STATUSES, { label: 'Receipt status' }),
    journalStatus: f.enum(INBOUND_JOURNAL_STATUSES, { required: true, backfill: 'pending', label: 'Journal booking status' }),
    leaseOwner: f.string({ maxLength: 100, label: 'Processing lease owner' }),
    leaseUntil: f.datetime({ label: 'Processing lease expiry' }),
    source: f.enum(['poll', 'workspace_mail', 'manual'], { required: true, label: 'Inbound path' }),
    mailboxKey: f.string({ required: true, maxLength: 254, label: 'Mailbox key' }),
    mailboxRecordId: f.string({ maxLength: 100, label: 'Cold mailbox record ID' }),
    mailboxOwner: f.string({ maxLength: 100, label: 'Mailbox owner ID' }),
    senderName: f.string({ maxLength: 160, label: 'Outbound mailbox sender name' }),
    senderSignature: f.text({ maxLength: 2_000, label: 'Outbound mailbox signature' }),
    threadId: f.string({ maxLength: 200, label: 'Provider thread ID' }),
    messageId: f.string({ required: true, maxLength: 200, label: 'Canonical message identity' }),
    rfcMessageId: f.string({ maxLength: 200, label: 'Normalized RFC 5322 Message-ID' }),
    providerMessageId: f.string({ maxLength: 200, label: 'Provider message ID' }),
    inReplyTo: f.string({ maxLength: 200, label: 'Normalized In-Reply-To Message-ID' }),
    referencesJson: f.text({ maxLength: 2_000, label: 'Normalized References header list (JSON)' }),
    receivedAt: f.datetime({ label: 'Message received at' }),
    fromEmail: f.string({ required: true, maxLength: 254, label: 'Sender email' }),
    leadRef: f.string({ maxLength: 300, label: 'Legacy lead ref (lead@1)' }),
    accountRef: f.string({ maxLength: 300, label: 'Legacy account ref (account@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Lead ref (lead@2)' }),
    personRef: f.string({ maxLength: 300, label: 'Person ref (person@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'Organization ref (organization@1)' }),
    targetAccountRef: f.string({ maxLength: 300, label: 'Target account ref (target-account@1)' }),
    marketRef: f.string({ maxLength: 300, label: 'Market ref (market@1)' }),
    messageRef: f.string({ maxLength: 300, label: 'Messaging angle ref (message@1)' }),
    enrollmentId: f.string({ maxLength: 100, label: 'Matched enrollment ID' }),
    recipientAddress: f.string({ maxLength: 254, label: 'Matched lead email' }),
    recipientName: f.string({ maxLength: 160, label: 'Matched lead name' }),
    subject: f.string({ maxLength: 300, label: 'Subject' }),
    bodyText: f.text({ maxLength: 20_000, label: 'Inbound message text' }),
    bodyIsPreview: f.boolean({ label: 'Body came from flattened preview without quote boundaries' }),
    matchedByUnsubscribeToken: f.boolean({ label: 'Matched via per-send List-Unsubscribe token' }),
    headersJson: f.text({ maxLength: 4_000, label: 'Relevant email headers (JSON)' }),
    excerpt: f.text({ maxLength: 2_000, label: 'Message excerpt' }),
    classifiedAt: f.datetime({ label: 'Classified at' }),
    category: f.enum(INBOUND_CATEGORIES, { label: 'Classification' }),
    sentiment: f.enum(INBOUND_SENTIMENTS, { label: 'Sentiment' }),
    classificationConfidence: f.number({ min: 0, max: 1, label: 'Classification confidence' }),
    classificationReason: f.string({ maxLength: 500, label: 'Classification reason' }),
    classificationSummary: f.text({ maxLength: 1_000, label: 'Classification summary' }),
    bounceSeverity: f.enum(['hard', 'soft', 'blocked'], { label: 'Bounce severity' }),
    returnDate: f.string({ maxLength: 40, label: 'Parsed return date' }),
    unansweredQuestion: f.text({ maxLength: 1_000, label: 'Unanswered question' }),
    needsHumanReview: f.boolean({ label: 'Flagged for human review' }),
    reviewReason: f.string({ maxLength: 500, label: 'Human review reason' }),
    preparedTouchJson: f.text({ maxLength: 4_000, label: 'Prepared touch input (JSON)' }),
    preparedSuppressJson: f.text({ maxLength: 2_000, label: 'Prepared suppression input (JSON)' }),
    preparedProposalJson: f.text({ maxLength: 25_000, label: 'Prepared reply proposal input (JSON)' }),
    preparedDealJson: f.text({ maxLength: 2_000, label: 'Prepared deal input (JSON)' }),
    preparedOutcomeJson: f.text({ maxLength: 2_000, label: 'Prepared outcome input (JSON)' }),
    touchDoneAt: f.datetime({ label: 'Touch recorded at' }),
    touchId: f.string({ maxLength: 120, label: 'Pipeline touch ID' }),
    touchRecordedOutcome: f.boolean({ label: 'Pipeline touch already carried angle message' }),
    suppressionDoneAt: f.datetime({ label: 'Suppression recorded at' }),
    sequenceUpdatedAt: f.datetime({ label: 'Sequence updated at' }),
    proposalDoneAt: f.datetime({ label: 'Reply proposal created at' }),
    proposalId: f.string({ maxLength: 120, label: 'Reply proposal ID' }),
    proposalNextStep: f.enum(REPLY_NEXT_STEPS, { label: 'Reply next step' }),
    dealDoneAt: f.datetime({ label: 'Deal checked or opened at' }),
    dealId: f.string({ maxLength: 300, label: 'Legacy deal ref (deal@1)' }),
    dealV2Ref: f.string({ maxLength: 300, label: 'Deal ref (deal@2)' }),
    outcomeDoneAt: f.datetime({ label: 'Angle outcome recorded at' }),
    sendLogDoneAt: f.datetime({ label: 'Send log recorded at' }),
    lastError: f.string({ maxLength: 500, label: 'Last processing error' }),
    completedAt: f.datetime({ label: 'Completed at' }),
  },
})

export const leadDeals = defineCollection({
  label: 'Deals opened per lead', titles: { de: 'Eröffnete Deals je Lead', pl: 'Transakcje otwarte na lead', nb: 'Avtaler åpnet per lead' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['role:operator', 'admin', 'app'], write: ['role:operator', 'admin', 'app'] },
  unique: [['leadRef'], ['leadV2Ref']],
  fields: {
    leadRef: f.string({ maxLength: 300, label: 'Legacy lead ref (lead@1)' }),
    accountRef: f.string({ maxLength: 300, label: 'Legacy account ref (account@1)' }),
    dealRef: f.string({ maxLength: 300, label: 'Legacy deal ref (deal@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Lead ref (lead@2)' }),
    personRef: f.string({ maxLength: 300, label: 'Person ref (person@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'Organization ref (organization@1)' }),
    dealV2Ref: f.string({ maxLength: 300, label: 'Deal ref (deal@2)' }),
    openedFromReceiptKey: f.string({ maxLength: 300, label: 'Inbound receipt key' }),
  },
})

export const warmMessages = defineCollection({
  label: 'Warm workspace emails', titles: { de: 'Warme Workspace-E-Mails', pl: 'Ciepłe e-maile przestrzeni roboczej', nb: 'Varme e-poster fra arbeidsområdet' },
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
    leadRef: f.string({ maxLength: 300, label: 'Legacy lead ref (lead@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Lead ref (lead@2)' }),
    personRef: f.string({ maxLength: 300, label: 'Person ref (person@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'Organization ref (organization@1)' }),
    recipientAddress: f.string({ required: true, maxLength: 254, search: true, label: 'Recipient email' }),
    recipientName: f.string({ required: true, maxLength: 160, label: 'Recipient name' }),
    subject: f.string({ required: true, maxLength: 300, label: 'Subject' }),
    body: f.text({ required: true, maxLength: 20_000, label: 'Plain-text body' }),
    proposalId: f.string({ maxLength: 120, label: 'Pipeline proposal ID' }),
    proposalStatus: f.enum(PROPOSAL_APPROVAL_STATUSES, { label: 'Approval in Pipeline' }),
    senderAddress: f.string({ maxLength: 254, label: 'Workspace sender address' }),
    threadId: f.string({ maxLength: 200, label: 'Workspace thread ID' }),
    externalMessageId: f.string({ maxLength: 200, label: 'Sent message ID' }),
    rfcMessageId: f.string({ maxLength: 200, label: 'Normalized RFC 5322 Message-ID' }),
    nextCheckAt: f.datetime({ label: 'Next approval poll time' }),
    blockReason: f.string({ maxLength: 400, label: 'Block reason' }),
    status: f.enum(WARM_MESSAGE_STATUSES, { required: true, label: 'Status' }),
  },
})

export const escalations = defineCollection({
  label: 'Knowledge-gap escalations', titles: { de: 'Eskalationen bei Wissenslücken', pl: 'Eskalacje luk w wiedzy', nb: 'Eskaleringer ved kunnskapshull' },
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
    leadRef: f.string({ maxLength: 300, label: 'Legacy lead ref (lead@1)' }),
    leadV2Ref: f.string({ maxLength: 300, label: 'Lead ref (lead@2)' }),
    personRef: f.string({ maxLength: 300, label: 'Person ref (person@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'Organization ref (organization@1)' }),
    recipientAddress: f.string({ required: true, maxLength: 254, search: true, label: 'Prospect email' }),
    recipientName: f.string({ required: true, maxLength: 160, label: 'Prospect name' }),
    question: f.text({ required: true, maxLength: 1_000, search: true, label: 'Unanswered prospect question' }),
    inboundExcerpt: f.text({ maxLength: 2_000, label: 'Original reply excerpt' }),
    answer: f.text({ maxLength: 4_000, label: 'Approved answer contributed to Brain' }),
    knowledgeRef: f.string({ maxLength: 300, label: 'Brain page ref (knowledge@1)' }),
    status: f.enum(ESCALATION_STATUSES, { required: true, label: 'Status' }),
  },
})

export const mailboxOrders = defineCollection({
  label: 'Sending mailbox orders', titles: { de: 'Bestellungen von Versandpostfächern', pl: 'Zamówienia skrzynek wysyłkowych', nb: 'Bestillinger av sendepostbokser' },
  classification: 'sensitive',
  writes: 'actions',
  // Only admins and `as: 'app'` follow-up/expiry triggers reach orders; confirm codes are never stored
  // (only their SHA-256 hash) and registrant contact details are cleared as soon as an order leaves `quoted`.
  access: { read: ['admin', 'app'], write: ['admin', 'app'], sensitive: ['admin', 'app'] },
  lifecycle: {
    field: 'status',
    initial: 'quoted',
    transitions: {
      startMailboxOrder: {
        from: ['quoted'],
        to: 'placing',
        by: ['admin'],
        sets: ['contactDetailsJson', 'placedAt'],
      },
      confirmMailboxOrder: {
        from: ['placing', 'unknown'],
        to: 'placed',
        by: ['admin', 'app'],
        sets: ['inboxkitOrderId', 'lastError'],
      },
      markMailboxOrderReady: {
        from: ['placed'],
        to: 'ready',
        by: ['admin', 'app'],
        sets: ['lastError'],
      },
      failMailboxOrder: {
        from: ['quoted', 'placing', 'placed', 'unknown'],
        to: 'failed',
        by: ['admin', 'app'],
        sets: ['contactDetailsJson', 'lastError'],
      },
      markMailboxOrderUnknown: {
        from: ['placing'],
        to: 'unknown',
        by: ['admin', 'app'],
        sets: ['lastError'],
      },
      expireMailboxOrder: {
        from: ['quoted'],
        to: 'expired',
        by: ['admin', 'app'],
        sets: ['contactDetailsJson', 'lastError'],
      },
    },
  },
  fields: {
    domain: f.string({ required: true, maxLength: 253, label: 'Domain name' }),
    redirectUrl: f.string({ required: true, maxLength: 500, label: 'Redirect URL' }),
    registrationYears: f.number({ required: true, integer: true, min: 1, max: 10, label: 'Registration years' }),
    mailboxesJson: f.text({ required: true, maxLength: 4_000, label: 'Ordered mailboxes (JSON)' }),
    mailboxCount: f.number({ required: true, integer: true, min: 1, max: 5, label: 'Mailbox count' }),
    renewalCycle: f.enum(RENEWAL_CYCLES, { required: true, label: 'Mailbox renewal cycle' }),
    domainPriceUsd: f.number({ required: true, min: 0, label: 'Domain registration price (USD)' }),
    mailboxMonthlyUsd: f.number({ required: true, min: 0, label: 'Mailbox price per month (USD)' }),
    mailboxDueNowUsd: f.number({ required: true, min: 0, label: 'Mailboxes upfront total (USD)' }),
    warmupMonthlyUsd: f.number({ required: true, min: 0, label: 'Warmup price per month (USD)' }),
    warmupDueNowUsd: f.number({ required: true, min: 0, label: 'First month warmup total (USD)' }),
    totalDueNowUsd: f.number({ required: true, min: 0, label: 'Total due now (USD)' }),
    monthlyRecurringUsd: f.number({ required: true, min: 0, label: 'Monthly running cost (USD)' }),
    expiresAt: f.datetime({ required: true, label: 'Quote expires at' }),
    confirmCodeHash: f.string({ required: true, maxLength: 64, sensitive: 'personal', label: 'Confirm code SHA-256 hash' }),
    contactDetailsJson: f.text({ maxLength: 4_000, sensitive: 'personal', label: 'Registrant contact details (cleared after leaving quoted)' }),
    inboxkitOrderId: f.string({ maxLength: 160, label: 'InboxKit order ID' }),
    placedAt: f.datetime({ label: 'Order placed at' }),
    lastCheckedAt: f.datetime({ label: 'Last follow-up check' }),
    lastError: f.string({ maxLength: 500, label: 'Status note or error' }),
    status: f.enum(MAILBOX_ORDER_STATUSES, { required: true, label: 'Status' }),
  },
})

export const pendingObjections = defineCollection({
  label: 'Pending CRM objections', titles: { de: 'Ausstehende Widersprüche für OpenCRM', pl: 'Oczekujące sprzeciwy dla OpenCRM', nb: 'Ventende reservasjoner for OpenCRM' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:operator', 'admin', 'app'], write: ['role:operator', 'admin', 'app'] },
  unique: [['idempotencyKey']],
  fields: {
    idempotencyKey: f.string({ required: true, maxLength: 200, label: 'Idempotency key' }),
    personRef: f.string({ maxLength: 300, label: 'Person ref (person@1)' }),
    email: f.string({ maxLength: 254, label: 'Recipient email' }),
    channel: f.enum(CRM_OBJECTION_CHANNELS, { required: true, label: 'Channel' }),
    source: f.string({ required: true, maxLength: 1_000, label: 'Objection source' }),
    lastError: f.string({ maxLength: 120, label: 'Last error code' }),
    lastAttemptAt: f.datetime({ label: 'Last attempt at' }),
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
  services: ['ai', 'web', 'http', 'mailboxes', 'externalMail'],
  connectors: ['http_api'],
  models: [MODEL],
  roles: {
    operator: {
      label: 'Outreach Operator', titles: { de: 'Outreach-Betrieb', pl: 'Obsługa outreachu', nb: 'Outreach-drift' },
      description: 'Manages sequences, enrolls leads, pauses mailboxes, answers escalations and sends warm emails.', descriptions: { de: 'Verwaltet Sequenzen, nimmt Leads auf, pausiert Postfächer, beantwortet Eskalationen und sendet warme E-Mails.', pl: 'Zarządza sekwencjami, zapisuje leady, wstrzymuje skrzynki, odpowiada na eskalacje i wysyła ciepłe e-maile.', nb: 'Styrer sekvenser, melder på leads, setter postbokser på pause, svarer på eskaleringer og sender varme e-poster.' },
      default: 'admin',
    },
  },
  surfaces: {
    'nav:organization@1': { title: SURFACE_TITLES.nav.en, titles: SURFACE_TITLES.nav },
    'record:person@1': { title: SURFACE_TITLES.nav.en, titles: SURFACE_TITLES.nav },
    'record:organization@1': { title: SURFACE_TITLES.nav.en, titles: SURFACE_TITLES.nav },
  },
  collections: {
    providerConfig,
    domains,
    mailboxes,
    sequences,
    enrollments,
    sendLog,
    draftFacts,
    inboundReceipts,
    leadDeals,
    warmMessages,
    escalations,
    mailboxOrders,
    pendingObjections,
  },
  widgets: {
    poolHealth: {
      title: 'Mailbox Pool & Deliverability',
      description: 'Shows active vs warming vs quarantined mailboxes, ramped daily capacity remaining, due steps and reply metrics.',
    },
    mailboxOrder: {
      title: 'Sending Mailbox Order',
      description: 'Shows a quoted sending domain, mailboxes, upfront and monthly prices, lets an admin confirm and buy the order, and tracks provisioning and automatic sign-in progress.',
    },
  },
  contracts: {
    defines: {
      'market@1': marketContract,
      'message@1': messageContract,
      'account@1': accountContract,
      'lead@1': leadContract,
      'organization@1': organizationContract,
      'person@1': personContract,
      'deal@2': crmDealContract,
      'activity@1': activityContract,
      'target-account@1': targetAccountContract,
      'lead@2': leadV2Contract,
      'knowledge@1': knowledgeContract,
    },
    asks: [
      'market@1',
      'message@1',
      'organization@1',
      'person@1',
      'target-account@1',
      'lead@2',
      'deal@2',
      'knowledge@1',
    ],
    callsAsApp: ['market@1', 'message@1', 'person@1', 'lead@2', 'deal@2'],
  },
})
