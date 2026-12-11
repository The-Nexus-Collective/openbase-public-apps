import { f, type Where } from '@openbase/app-sdk'
import { createWorker, defineAction, defineTrigger, OpenBaseError, widget } from '@openbase/app-sdk/server'
import app, { MAILBOX_PROVIDERS, SEND_WINDOW_DAYS } from '../openbase.app'
import { isAppPasswordCandidate, isAppPasswordMailbox } from './app-password'
import {
  CONTINUE_MS,
  draftEnrollmentStep,
  loadCapacity,
  previewSequenceDraft,
  REPLY_TICK_MS,
  REPLY_TIMER,
  runReplyPass,
  runSendPass,
  SEND_TICK_MS,
  SEND_TIMER,
  sendOneNow,
  stopRecipient,
} from './autopilot'
import { reportCapacityForMarkets, scheduleCapacityReport } from './capacity'
import {
  erasePersonCopies,
  probeRequiredHolders,
  reconcileErasedPeople,
  reconcileStoredRefs,
  recordPersonEmailObjection,
  retryPendingObjections,
  resolveLegacyLead,
  throwHoldersMissingForCurrentWorkspace,
} from './crm-migration'
import { filterReviewedAngles } from './drafter'
import {
  addTotals,
  assertSequenceAngleActive,
  assignmentPool,
  type BulkTotals,
  CONSENTED_BASES,
  emptyTotals,
  enrollBatch,
  enrollMarketStretch,
  hydrateLeadInfos,
  insertEnrollment,
  loadLeadInfo,
  marketLeadChoices,
  marketRules,
  MAX_SELECTED_LEADS,
  selectedLeads,
  skipReason,
} from './enroll'
import { NOTE, noticeFields, notices } from './notices'
import {
  continueUnfinishedOrdersAfterDailySync,
  expireMailboxOrder,
  getMailboxOrderStatus,
  placeSendingOrder,
  quoteSendingMailboxes,
  runOrderFollowup,
  runPoolAppPasswordFollowup,
  searchSendingDomains,
} from './orders'
import { buildOverview } from './overview'
import {
  addMailboxes,
  armReplies,
  ensureConfig,
  INBOXKIT_PROVIDER,
  initiateInboxKitClientIdRequest,
  isInboxKitInUse,
  MAX_PASTED_MAILBOXES,
  originOf,
  providerOf,
  readInboxKitStatus,
  readSmtpGmailApproval,
  REQUIRED_ORIGINS,
  syncPool,
  syncPoolIfConnected,
  workspaceConfig,
} from './pool'
import {
  buildCanonicalReceiptIdentity,
  buildInboundReceiptKey,
  classifyInboundRules,
  drainUnfinishedInboundReceipts,
  findConfiguredMailbox,
  looksLikeRfcMessageId,
  matchInboundTarget,
  normalizeMessageId,
  processInboundMessage,
  recordUnmatchedInboundReceipt,
  resolveMessageIds,
  UNMATCHED_RECEIPT_REASON,
  type NormalizedInboundMessage,
} from './replies'
import { normalizeTimeZone, pickMailbox } from './scheduler'
import {
  callContract,
  errorText,
  listRecords,
  normalizeDomain,
  normalizeEmail,
  readChanges,
  readRecord,
  requireAdmin,
  requireOperatorOrAdmin,
  safeKey,
  str,
  type Ctx,
} from './shared'

const configureInboxKit = defineAction(
  app,
  {
    effect: 'write',
    title: 'Configure InboxKit',
    description:
      'Saves the InboxKit base URL (and optional workspace ID when choosing among several — not needed for a single workspace, as sync finds it automatically; never pass a placeholder), requests access to InboxKit, Gmail SMTP (smtp://smtp.gmail.com), Gmail API and Microsoft Graph (so the assistant’s secure key card and Settings → Connections accept the InboxKit base URL and an admin can approve them under Admin → Outgoing requests), and creates health and unsubscribe webhooks (admin only). API keys are never action inputs — connect the InboxKit API key via the assistant’s secure key card or Settings → Connections → REST API (base URL https://api.inboxkit.com/v1, auth style bearer, test path /api/workspaces/list) and grant it to Outreach.',
    input: {
      inboxkitWorkspaceId: f.string({
        maxLength: 160,
        label: 'InboxKit workspace ID',
        description:
          'Not needed — found automatically after the InboxKit key is connected. Only pass this to choose among several InboxKit workspaces; never pass a placeholder.',
      }),
      inboxkitBaseUrl: f.string({ maxLength: 300, label: 'InboxKit API base URL' }),
    },
  },
  async (input, ctx) => {
    requireAdmin(ctx, 'configure InboxKit settings and external origins')
    const baseUrl = (input.inboxkitBaseUrl?.trim() || INBOXKIT_PROVIDER.baseUrl).replace(/\/+$/, '')
    if (!baseUrl.startsWith('https://')) throw new OpenBaseError(400, 'invalid_url', 'The InboxKit address must start with https://.')
    const baseOrigin = originOf(baseUrl)
    if (!baseOrigin) throw new OpenBaseError(400, 'invalid_url', 'The InboxKit address is not a valid HTTPS URL.')
    const originsToRequest = REQUIRED_ORIGINS.some((o) => o.origin === baseOrigin)
      ? REQUIRED_ORIGINS
      : [...REQUIRED_ORIGINS, { origin: baseOrigin, purpose: INBOXKIT_PROVIDER.purpose }]
    const origins = await Promise.all(originsToRequest.map((o) => ctx.http.origins.request(o)))
    const existing = await workspaceConfig(ctx)
    const eventsHookUrl = existing?.eventsHookUrl ?? (await ctx.hooks.create({ action: 'handleWebhook', target: 'inboxkit-events', name: 'InboxKit InfraGuard & Domain Events' })).url
    const unsubscribeHookUrl = existing?.unsubscribeHookUrl ?? (await ctx.hooks.create({ action: 'handleWebhook', target: 'unsubscribe', name: 'Unsubscribe callbacks' })).url
    const workspaceIdInput = input.inboxkitWorkspaceId?.trim() || null
    const values = {
      inboxkitBaseUrl: baseUrl,
      eventsHookUrl,
      unsubscribeHookUrl,
      ...(workspaceIdInput ? { inboxkitWorkspaceId: workspaceIdInput } : {}),
    }
    const saved = existing
      ? await ctx.db.collection('providerConfig').update(existing.id, values)
      : await ctx.db.collection('providerConfig').insert({
          scope: 'workspace',
          inboxkitWorkspaceId: workspaceIdInput,
          ...values,
          leadSyncCursor: null,
          leadV2SyncCursor: null,
          personSyncCursor: null,
          autopilotEnabled: false,
        })
    return { configured: true, inboxkitBaseUrl: saved.inboxkitBaseUrl, eventsHookUrl, unsubscribeHookUrl, origins: origins.map((o) => ({ origin: o.origin, status: o.status })) }
  },
)

const syncInboxKitPool = defineAction(
  app,
  {
    effect: 'write',
    title: 'Sync mailboxes from InboxKit',
    description:
      'Resolves the InboxKit workspace and pulls sending domains, Google or Microsoft mailboxes and warm-up scores from InboxKit into Outreach (admin only). Use addMailboxes instead to paste mailboxes manually without InboxKit.',
    input: {},
  },
  async (_input, ctx) => {
    requireAdmin(ctx, 'sync mailboxes from InboxKit')
    const res = await syncPool(ctx)
    if ((await readSmtpGmailApproval(ctx)).approved) {
      await continueUnfinishedOrdersAfterDailySync(ctx)
    }
    return res
  },
)

const addMailboxesAction = defineAction(
  app,
  {
    effect: 'write',
    title: 'Add mailboxes',
    description:
      'Adds or updates sender mailboxes in bulk from a pasted list (one per line: address, sender name, refresh token, daily cap) with shared provider and OAuth settings (admin only); mailboxes with a refresh token connect right away. Use syncInboxKitPool instead to pull mailboxes from InboxKit.',
    input: {
      list: f.text({ required: true, maxLength: 100_000, label: 'Mailboxes, one per line' }),
      provider: f.enum(MAILBOX_PROVIDERS, { required: true, label: 'Provider' }),
      dailySendCap: f.number({ integer: true, min: 1, max: 200, label: 'Daily cap once warmed up' }),
      oauthClientId: f.string({ maxLength: 300, label: 'OAuth client ID' }),
      oauthClientSecret: f.string({ maxLength: 500, label: 'OAuth client secret' }),
      oauthTenantId: f.string({ maxLength: 160, label: 'Microsoft Entra tenant ID' }),
      signature: f.text({ maxLength: 2_000, label: 'Signature' }),
      startSending: f.boolean({ label: 'Start sending right away, at the warmup ramp' }),
    },
  },
  async (input, ctx) => {
    requireAdmin(ctx, `add mailboxes (up to ${MAX_PASTED_MAILBOXES} at once)`)
    return addMailboxes(ctx, input)
  },
)

const assignMailbox = defineAction(
  app,
  {
    effect: 'write',
    title: 'Update sender mailbox',
    description:
      'Assigns a sender mailbox to a team member and updates its daily sending cap, sender display name or plain-text signature (admin only). Get mailbox IDs from poolOverview.',
    input: {
      mailbox: f.string({
        required: true,
        maxLength: 100,
        label: 'Mailbox ID',
        description: 'Sender mailbox ID (from poolOverview or addMailboxes).',
      }),
      owner: f.person({ label: 'Account manager' }),
      senderName: f.string({ maxLength: 160, label: 'Sender display name' }),
      dailySendCap: f.number({ integer: true, min: 1, max: 200, label: 'Daily send cap' }),
      signature: f.text({ maxLength: 2_000, label: 'Signature' }),
    },
  },
  async (input, ctx) => {
    requireAdmin(ctx, 'change a mailbox')
    const mbx = await ctx.db.collection('mailboxes').get(input.mailbox)
    if (!mbx) throw new OpenBaseError(404, 'not_found', 'Mailbox not found.')
    const updated = await ctx.db.collection('mailboxes').update(mbx.id, {
      ...(input.owner !== undefined ? { owner: input.owner } : {}),
      ...(input.senderName != null ? { senderName: input.senderName.trim() } : {}),
      ...(input.dailySendCap != null ? { dailySendCap: input.dailySendCap } : {}),
      ...(input.signature !== undefined ? { signature: input.signature } : {}),
    })
    await scheduleCapacityReport(ctx)
    return { mailbox: updated }
  },
)

const initiateMailboxOAuth = defineAction(
  app,
  {
    effect: 'write',
    title: 'Connect mailbox sign-in (OAuth)',
    description:
      'Starts Google or Microsoft OAuth sign-in for a sender mailbox and saves OAuth refresh credentials so Outreach can send emails and check replies directly (admin only). Get mailbox IDs from poolOverview.',
    input: {
      mailbox: f.string({
        required: true,
        maxLength: 100,
        label: 'Mailbox ID',
        description: 'Sender mailbox ID (from poolOverview or addMailboxes).',
      }),
      oauthClientId: f.string({ required: true, maxLength: 300, label: 'OAuth client ID' }),
      oauthClientSecret: f.string({ maxLength: 500, label: 'OAuth client secret' }),
      oauthRefreshToken: f.string({ maxLength: 2_000, label: 'OAuth refresh token' }),
      oauthTenantId: f.string({ maxLength: 160, label: 'Microsoft Entra tenant ID' }),
    },
  },
  async (input, ctx) => {
    requireAdmin(ctx, 'initiate mailbox OAuth or store OAuth tokens')
    const mbx = await ctx.db.collection('mailboxes').get(input.mailbox)
    if (!mbx) throw new OpenBaseError(404, 'not_found', 'Mailbox not found.')
    const cfg = await workspaceConfig(ctx)
    const workspaceId = cfg?.inboxkitWorkspaceId?.trim() || null
    const domain = normalizeDomain(mbx.address.split('@')[1] ?? '')
    let initiatedViaInboxKit = false
    if (mbx.inboxkitMailboxId?.trim() && workspaceId && domain) {
      initiatedViaInboxKit = await initiateInboxKitClientIdRequest(
        ctx,
        {
          workspaceId,
          domain,
          provider: mbx.provider,
          clientId: input.oauthClientId.trim(),
        },
        cfg,
      )
    }
    const oauthStatus = input.oauthRefreshToken?.trim() ? 'connected' : 'initiated'
    const updated = await ctx.db.collection('mailboxes').update(mbx.id, {
      oauthStatus,
      lastError: null,
      oauthClientId: input.oauthClientId.trim(),
      ...(input.oauthClientSecret != null ? { oauthClientSecret: input.oauthClientSecret.trim() } : {}),
      ...(input.oauthRefreshToken != null ? { oauthRefreshToken: input.oauthRefreshToken.trim(), appPassword: false } : {}),
      ...(input.oauthTenantId != null ? { oauthTenantId: input.oauthTenantId.trim() } : {}),
    })
    if (oauthStatus === 'connected') await armReplies(ctx)
    await scheduleCapacityReport(ctx)
    return { mailboxId: updated.id, oauthStatus: updated.oauthStatus, initiatedViaInboxKit }
  },
)

const searchSendingDomainsAction = defineAction(
  app,
  {
    effect: 'read',
    title: 'Search sending domains',
    description:
      'Searches InboxKit for available sending domains by keyword or exact domain name with Google Workspace checks, returning only available, non-banned, non-premium, Google-ready domains with 1-year USD prices (admin only). Always recommend a separate sending domain and never the company’s main domain.',
    input: {
      keyword: f.string({
        maxLength: 120,
        label: 'Keyword',
        description: 'Brand or domain keyword to search (required if domain is omitted), e.g. "northwind".',
      }),
      domain: f.string({
        maxLength: 253,
        label: 'Exact domain',
        description: 'Exact domain name to check (required if keyword is omitted), e.g. "northwindreach.com".',
      }),
      tlds: f.json<string[]>({
        label: 'Top-level domains',
        description: 'Optional list of TLDs to search, e.g. ["com", "co"]. Defaults to ["com"].',
      }),
      limit: f.number({
        integer: true,
        min: 1,
        max: 50,
        label: 'Max results',
        description: 'Maximum number of domains to check (1–50, default 20).',
      }),
    },
  },
  async (input, ctx) => {
    requireAdmin(ctx, 'search sending domains')
    return searchSendingDomains(ctx, input)
  },
)

const quoteSendingMailboxesAction = defineAction(
  app,
  {
    effect: 'write',
    title: 'Quote sending mailboxes',
    description:
      'Checks live InboxKit pricing for one sending domain (1 year), 1 to 5 Google Workspace mailboxes (charged for one full renewal cycle) and warm-up (always enabled, first month up front), computes total due now and monthly running cost without buying anything, and displays the confirmation card in the chat with a 30-minute Buy button (admin only). Always use a separate sending domain, never the company’s main domain.',
    input: {
      domain: f.string({
        required: true,
        maxLength: 253,
        label: 'Domain name',
        description: 'Exact available sending domain returned by searchSendingDomains, e.g. "northwindreach.com".',
      }),
      redirectUrl: f.string({
        required: true,
        maxLength: 500,
        label: 'Redirect URL',
        description: 'HTTPS website URL visitors to the sending domain are redirected to, e.g. "https://company.com".',
      }),
      mailboxes: f.json<Array<{ username: string; firstName: string; lastName: string }>>({
        required: true,
        label: 'Google mailboxes (1–5)',
        description:
          'Array of 1 to 5 Google Workspace mailboxes to create on this domain: [{ "username": "maya", "firstName": "Maya", "lastName": "Chen" }].',
      }),
      contactDetails: f.json<Record<string, string>>({
        required: true,
        label: 'Registrant contact details',
        description:
          'Registrant object: { "firstName", "lastName", "email", "phone", "addressLine1", "city", "state", "country", "postalCode" } plus optional "organization" and "addressLine2".',
      }),
    },
  },
  async (input, ctx) => {
    requireAdmin(ctx, 'quote sending domains and mailboxes')
    return quoteSendingMailboxes(ctx, input)
  },
)

const placeSendingOrderAction = defineAction(
  app,
  {
    effect: 'write',
    title: 'Buy quoted sending mailboxes',
    description:
      'Places a quoted domain and Google Workspace mailbox order with InboxKit and charges the InboxKit wallet (admin only; never callable by connected external agents). Requires the order ID and confirmation code held only by the human’s order card in the chat; re-checks live prices before ordering and never retries the purchase.',
    input: {
      order: f.string({
        required: true,
        maxLength: 100,
        label: 'Order ID',
        description: 'Mailbox order ID returned by quoteSendingMailboxes.',
      }),
      code: f.string({
        required: true,
        maxLength: 120,
        label: 'Confirmation code',
        description: 'One-time confirmation code from the human’s order card.',
      }),
    },
  },
  async (input, ctx) => {
    requireAdmin(ctx, 'place a sending mailbox order')
    return placeSendingOrder(ctx, input)
  },
)

const mailboxOrderStatusAction = defineAction(
  app,
  {
    effect: 'read',
    title: 'Show sending mailbox order status',
    description:
      'Shows the live state, line items, mailbox provisioning progress, automatic sign-in status and next step for a sending mailbox order (admin only). Never returns confirmation codes, hashes or registrant contact details.',
    input: {
      order: f.string({
        required: true,
        maxLength: 100,
        label: 'Order ID',
        description: 'Mailbox order ID returned by quoteSendingMailboxes.',
      }),
    },
  },
  async (input, ctx) => {
    requireAdmin(ctx, 'view mailbox order status')
    return getMailboxOrderStatus(ctx, input.order)
  },
)

const setAutopilot = defineAction(
  app,
  {
    effect: 'write',
    title: 'Switch automatic sending',
    description:
      'Turns automatic email sending (autopilot) on or off for the workspace (admin only). While on, Outreach drafts due follow-up steps, waits for Pipeline approval and sends emails inside each market’s sending hours, spread across mailboxes.',
    input: { enabled: f.boolean({ required: true, label: 'Send automatically' }) },
  },
  async (input, ctx) => {
    requireAdmin(ctx, 'switch automatic sending')
    const cfg = await ensureConfig(ctx)
    await ctx.db.collection('providerConfig').update(cfg.id, { autopilotEnabled: input.enabled })
    if (input.enabled) {
      await ctx.timers.set({ ...SEND_TIMER, at: new Date() })
      await armReplies(ctx)
    } else {
      await ctx.timers.cancel(SEND_TIMER)
    }
    return { enabled: input.enabled }
  },
)

const createSequence = defineAction(
  app,
  {
    effect: 'write',
    title: 'Add outreach sequence',
    description:
      'Adds a multi-step cold email and follow-up sequence in Outreach for an existing Playbooks market and reviewed messaging angle (does not create a market), with sending hours and weekdays in the market time zone. Get market and message refs from formChoices. When setting up a first sequence, preview 2–3 sample emails for real leads with previewDraft first so the person can review tone, style and length before saving.',
    input: {
      name: f.string({ required: true, maxLength: 160, label: 'Sequence name' }),
      market: f.string({
        required: true,
        maxLength: 300,
        label: 'Market',
        description: 'Playbooks market ref (from formChoices).',
      }),
      message: f.string({
        maxLength: 300,
        label: 'Messaging angle',
        description: 'Reviewed Playbooks messaging angle ref in testing or scaling state (from formChoices).',
      }),
      stepCount: f.number({ integer: true, min: 1, max: 6, label: 'Steps' }),
      stepGapDays: f.number({ integer: true, min: 1, max: 30, label: 'Business days between steps' }),
      stepBriefs: f.text({ required: true, maxLength: 6_000, label: 'Step instructions' }),
      proposalKind: f.string({ maxLength: 80, label: 'Pipeline policy kind' }),
      sendWindowStartHour: f.number({ integer: true, min: 0, max: 23, label: 'Sends from (hour)' }),
      sendWindowEndHour: f.number({ integer: true, min: 1, max: 24, label: 'Sends until (hour)' }),
      sendWindowDays: f.enums(SEND_WINDOW_DAYS, { label: 'Sending days' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const market = await readRecord(ctx, input.market)
    if (!market) throw new OpenBaseError(400, 'invalid_market', 'Market reference could not be read from Playbooks (market@1).')
    if (input.message) {
      await assertSequenceAngleActive(ctx, { market: input.market, message: input.message })
    }
    const postalAddress = str(market.postalAddress).trim()
    if (market.contactBasis === 'opt_out' && postalAddress.length < 8) {
      throw new OpenBaseError(400, 'compliance_error', 'Opt-out outbound markets must carry a physical postal address in Playbooks before sequences run.')
    }
    const start = input.sendWindowStartHour ?? 8
    const end = input.sendWindowEndHour ?? 18
    if (end <= start) throw new OpenBaseError(400, 'invalid_hours', 'The sending hours must end after they start.')
    const created = await ctx.db.collection('sequences').insert({
      name: input.name.trim(),
      market: input.market,
      message: input.message ?? null,
      stepCount: input.stepCount ?? 3,
      stepGapDays: input.stepGapDays ?? 3,
      stepBriefs: input.stepBriefs.trim(),
      proposalKind: input.proposalKind?.trim() || 'cold_step_1',
      timeZone: normalizeTimeZone(str(market.timeZone)),
      marketName: str(market.name).slice(0, 160) || null,
      marketLanguage: str(market.language).slice(0, 20) || null,
      postalAddress: postalAddress.slice(0, 500) || null,
      sendWindowStartHour: start,
      sendWindowEndHour: end,
      sendWindowDays: input.sendWindowDays?.length ? input.sendWindowDays : ['mon', 'tue', 'wed', 'thu', 'fri'],
      pauseReason: null,
      status: 'active',
    })
    return { sequence: created }
  },
)

const setSendingHours = defineAction(
  app,
  {
    effect: 'write',
    title: 'Change sending hours',
    description:
      'Updates the daily sending hours and weekdays for one outreach sequence in its market’s time zone, and refreshes the market’s time zone, language and postal address from Playbooks.',
    input: {
      sequence: f.string({
        required: true,
        maxLength: 100,
        label: 'Sequence ID',
        description: 'Sequence ID (from createSequence or reading sequences).',
      }),
      sendWindowStartHour: f.number({ required: true, integer: true, min: 0, max: 23, label: 'Sends from (hour)' }),
      sendWindowEndHour: f.number({ required: true, integer: true, min: 1, max: 24, label: 'Sends until (hour)' }),
      sendWindowDays: f.enums(SEND_WINDOW_DAYS, { required: true, label: 'Sending days' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const seq = await ctx.db.collection('sequences').get(input.sequence)
    if (!seq) throw new OpenBaseError(404, 'not_found', 'Sequence not found.')
    if (input.sendWindowEndHour <= input.sendWindowStartHour) throw new OpenBaseError(400, 'invalid_hours', 'The sending hours must end after they start.')
    if (input.sendWindowDays.length === 0) throw new OpenBaseError(400, 'invalid_days', 'Pick at least one sending day.')
    const market = await readRecord(ctx, seq.market)
    const updated = await ctx.db.collection('sequences').update(seq.id, {
      sendWindowStartHour: input.sendWindowStartHour,
      sendWindowEndHour: input.sendWindowEndHour,
      sendWindowDays: input.sendWindowDays,
      ...(market
        ? {
            timeZone: normalizeTimeZone(str(market.timeZone)),
            marketName: str(market.name).slice(0, 160) || seq.marketName || null,
            marketLanguage: str(market.language).slice(0, 20) || seq.marketLanguage || null,
            postalAddress: str(market.postalAddress).trim().slice(0, 500) || seq.postalAddress || null,
          }
        : {}),
    })
    return { sequence: updated }
  },
)

const enrollLead = defineAction(
  app,
  {
    effect: 'write',
    title: 'Enroll one lead',
    description:
      'Enrolls a single Pipeline lead into an active email sequence after checking its market, reviewed angle, consent rules and suppression list. Use enrollLeads instead to enroll multiple leads or a whole market at once.',
    input: {
      sequence: f.string({
        required: true,
        maxLength: 100,
        label: 'Sequence ID',
        description: 'Active sequence ID (from createSequence or reading sequences).',
      }),
      leadRef: f.string({
        required: true,
        maxLength: 300,
        label: 'Lead ref',
        description: 'Pipeline lead ref (from formChoices or enrollChoices).',
      }),
      mailbox: f.string({
        maxLength: 100,
        label: 'Mailbox ID (optional)',
        description: 'Optional sender mailbox ID (from poolOverview). Omit to pick automatically.',
      }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const seq = await ctx.db.collection('sequences').get(input.sequence)
    if (!seq) throw new OpenBaseError(404, 'not_found', 'Sequence not found.')
    if (seq.status !== 'active') throw new OpenBaseError(409, 'inactive_sequence', 'Cannot enroll leads into a paused or archived sequence.')
    await assertSequenceAngleActive(ctx, seq)
    let targetLeadRef = input.leadRef
    if (targetLeadRef.startsWith('person@1:')) {
      const byPerson = await listRecords(ctx, 'lead@2', { where: { person: targetLeadRef }, limit: 1 })
      const matchedRef = byPerson.items[0]?.ref
      if (typeof matchedRef === 'string') targetLeadRef = matchedRef
    }
    const lead = await loadLeadInfo(ctx, targetLeadRef)
    if (!lead) {
      const probe = await probeRequiredHolders(ctx)
      if (!probe.pipelineInstalled || !probe.openCrmInstalled) {
        await throwHoldersMissingForCurrentWorkspace(ctx, 'both')
      }
      throw new OpenBaseError(404, 'not_found', 'Lead could not be read from Pipeline (lead@2).')
    }
    const reason = await skipReason(ctx, lead, seq, await marketRules(ctx, seq), false)
    if (reason === 'no_email') throw new OpenBaseError(400, 'invalid_lead', 'Lead has no valid email address.')
    if (reason === 'other_market') throw new OpenBaseError(409, 'market_mismatch', 'Lead belongs to a different market than this sequence.')
    if (reason === 'no_market') throw new OpenBaseError(409, 'missing_market', 'Lead has no market assigned in Pipeline; assign a market before enrolling in cold outreach.')
    if (reason === 'suppressed') throw new OpenBaseError(409, 'suppressed', 'Lead is suppressed (global suppression list).')
    if (reason === 'consent_required') throw new OpenBaseError(409, 'consent_required', 'Target market requires explicit consent; cold opt-out enrollment is refused.')

    const [dup] = await ctx.db.collection('enrollments').list({ where: { sequence: seq.id, leadV2Ref: lead.ref }, limit: 1 })
    if (dup) return { enrollment: dup, created: false }

    let mailbox = input.mailbox ? await ctx.db.collection('mailboxes').get(input.mailbox) : null
    if (input.mailbox && !mailbox) throw new OpenBaseError(404, 'not_found', 'Mailbox not found.')
    if (!mailbox) {
      const pool = await assignmentPool(ctx)
      const slot = pickMailbox(pool.slots, lead.owner)
      if (!slot) throw new OpenBaseError(409, 'no_active_mailbox', 'No mailbox is active and connected yet.')
      mailbox = pool.boxes.get(slot.id) ?? null
    }
    if (!mailbox || mailbox.status !== 'active') {
      throw new OpenBaseError(409, 'mailbox_not_active', `Mailbox ${mailbox?.address ?? ''} is ${mailbox?.status ?? 'missing'} and cannot take enrollments.`)
    }
    const orgRec = await readRecord(ctx, lead.organizationRef)
    const created = await insertEnrollment(ctx, seq, lead, mailbox.id, str(orgRec?.website) || null)
    return { enrollment: created, created: true }
  },
)

function leadRefsOf(raw: unknown): string[] {
  if (raw == null) return []
  if (!Array.isArray(raw)) throw new OpenBaseError(400, 'invalid_leads', 'Leads must be a list of lead references.')
  const refs = [...new Set(raw.filter((r): r is string => typeof r === 'string' && r.length > 0 && r.length <= 300))]
  if (refs.length !== raw.length && refs.length === 0) throw new OpenBaseError(400, 'invalid_leads', 'Leads must be a list of lead references.')
  if (refs.length > MAX_SELECTED_LEADS) throw new OpenBaseError(400, 'too_many', `Pick at most ${MAX_SELECTED_LEADS} leads at once, or enroll the whole market.`)
  return refs
}

function bulkMessage(totals: BulkTotals): string {
  const skipped = Object.values(totals.skipped).reduce((a, b) => a + b, 0)
  return `${totals.enrolled} enrolled, ${skipped} skipped (${totals.skipped.already_contacted} already contacted, ${totals.skipped.suppressed} suppressed, ${totals.skipped.consent_required} without consent).`
}

const enrollLeads = defineAction(
  app,
  {
    effect: 'write',
    title: 'Enroll multiple leads',
    description:
      'Enrolls several Pipeline leads or every eligible lead in a sequence’s market at once, skipping suppressed, already contacted or unconsented leads and spreading them across connected mailboxes. Use enrollLead instead for one lead with a chosen mailbox.',
    input: {
      sequence: f.string({
        required: true,
        maxLength: 100,
        label: 'Sequence ID',
        description: 'Active sequence ID (from createSequence or reading sequences).',
      }),
      leads: f.json({
        label: 'Lead refs',
        description: `Optional list of up to ${MAX_SELECTED_LEADS} lead refs (from enrollChoices or formChoices); leave empty with wholeMarket=true to enroll the whole market.`,
      }),
      wholeMarket: f.boolean({ label: 'Every lead of the market' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const seq = await ctx.db.collection('sequences').get(input.sequence)
    if (!seq) throw new OpenBaseError(404, 'not_found', 'Sequence not found.')
    if (seq.status !== 'active') throw new OpenBaseError(409, 'inactive_sequence', 'Cannot enroll leads into a paused or archived sequence.')
    await assertSequenceAngleActive(ctx, seq)
    const refs = leadRefsOf(input.leads)
    if (refs.length > 0) {
      const leads = await selectedLeads(ctx, refs)
      if (leads.length === 0) {
        const probe = await probeRequiredHolders(ctx)
        if (!probe.pipelineInstalled || !probe.openCrmInstalled) {
          await throwHoldersMissingForCurrentWorkspace(ctx, 'both')
        }
      }
      const totals = await enrollBatch(ctx, seq, leads)
      return { ...totals, continuing: false, message: bulkMessage(totals) }
    }
    if (!input.wholeMarket) throw new OpenBaseError(400, 'nothing_chosen', 'Pick leads, or choose to enroll every lead of the market.')
    const stretch = await enrollMarketStretch(ctx, seq, null)
    if (stretch.more) {
      await ctx.timers.set({ trigger: 'continueBulkEnroll', key: `bulk:${seq.id}`, at: new Date(), data: { sequence: seq.id, cursor: stretch.cursor, totals: stretch.totals } })
    }
    return { ...stretch.totals, continuing: stretch.more, message: bulkMessage(stretch.totals) }
  },
)

const enrollChoices = defineAction(
  app,
  {
    effect: 'read',
    title: 'List leads ready to enroll',
    description: 'Lists Pipeline leads in a sequence’s market that are not enrolled yet, by name and email (with lead refs for enrollLeads and enrollLead).',
    input: {
      sequence: f.string({
        required: true,
        maxLength: 100,
        label: 'Sequence ID',
        description: 'Sequence ID (from createSequence or reading sequences).',
      }),
    },
  },
  async (input, ctx) => {
    const seq = await ctx.db.collection('sequences').get(input.sequence)
    if (!seq) throw new OpenBaseError(404, 'not_found', 'Sequence not found.')
    const [leads, dependencies] = await Promise.all([marketLeadChoices(ctx, seq), probeRequiredHolders(ctx)])
    return { leads, dependencies }
  },
)

const previewDraft = defineAction(
  app,
  {
    // Writes nothing, but drafting runs a paid AI call and reads other apps through os.formats.call, which a read-only session refuses.
    effect: 'write',
    title: 'Preview sample outreach email',
    description:
      'Generates a sample outreach email for one real Pipeline lead using the exact same drafter, Playbooks market briefing, messaging angle, Company Brain knowledge and lead dossier that live sequences use — without creating a sequence, enrolling the lead, submitting a proposal or sending anything. Use this on 2–3 real leads from formChoices during first-time sequence setup so the person can review tone, style and length before calling createSequence.',
    input: {
      leadRef: f.string({
        required: true,
        maxLength: 300,
        label: 'Lead ref',
        description: 'Pipeline lead ref to write a sample email for (from formChoices or enrollChoices).',
      }),
      market: f.string({
        maxLength: 300,
        label: 'Market',
        description: 'Playbooks market ref (from formChoices). Required when sequence is omitted.',
      }),
      message: f.string({
        maxLength: 300,
        label: 'Messaging angle',
        description: 'Optional Playbooks messaging angle ref (from formChoices).',
      }),
      sequence: f.string({
        maxLength: 100,
        label: 'Sequence ID',
        description: 'Optional existing sequence ID; supplies market, messaging angle, step count and step instructions unless overridden.',
      }),
      step: f.number({
        integer: true,
        min: 1,
        max: 6,
        label: 'Step number',
        description: 'Which sequence step to preview (default 1).',
      }),
      stepCount: f.number({
        integer: true,
        min: 1,
        max: 6,
        label: 'Total steps',
        description: 'Planned number of steps in the sequence (default 3).',
      }),
      stepBriefs: f.text({
        maxLength: 6_000,
        label: 'Step instructions',
        description: 'Draft step instructions and tone/length guidance to test (required when sequence is omitted).',
      }),
      senderName: f.string({
        maxLength: 160,
        label: 'Sender name',
        description: 'Optional sender display name; defaults to an active mailbox or the signed-in person.',
      }),
    },
  },
  async (input, ctx) => {
    return previewSequenceDraft(ctx, input)
  },
)

const draftStep = defineAction(
  app,
  {
    effect: 'write',
    title: 'Draft next email step',
    description:
      'Writes the next cold email or follow-up draft for one enrolled lead using the Playbooks market briefing, reviewed messaging angle and Pipeline lead dossier, then submits it to Pipeline for approval (or skips the lead if it is not a fit).',
    input: {
      enrollment: f.string({
        required: true,
        maxLength: 100,
        label: 'Enrollment ID',
        description: 'Enrollment ID (from enrollLead, poolOverview or recordEnrollmentsView).',
      }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const enr = await ctx.db.collection('enrollments').get(input.enrollment)
    if (!enr) throw new OpenBaseError(404, 'not_found', 'Enrollment not found.')
    if (enr.status !== 'enrolled') throw new OpenBaseError(409, 'invalid_state', `Enrollment is currently ${enr.status}; only enrolled steps can be drafted.`)
    const res = await draftEnrollmentStep(ctx, enr)
    if (res.outcome === 'no_fit') {
      return { enrollment: res.enrollment, proposalStatus: 'blocked', proposalId: null, noFit: true, reason: res.reason }
    }
    if (res.outcome === 'angle_stopped') {
      return { enrollment: res.enrollment, proposalStatus: 'blocked', proposalId: null, angleStopped: true, reason: res.reason }
    }
    if (res.outcome === 'deferred') {
      return { enrollment: res.enrollment, proposalStatus: 'pending', proposalId: null, deferred: true, reason: res.reason }
    }
    if (res.outcome === 'blocked') {
      return { enrollment: res.enrollment, proposalStatus: 'blocked', proposalId: res.proposalId, reason: res.reason }
    }
    return { enrollment: res.enrollment, proposalStatus: res.proposalStatus, proposalId: res.proposalId, usedFacts: res.usedFacts }
  },
)

const sendApprovedEmail = defineAction(
  app,
  {
    effect: 'write',
    title: 'Send approved sequence email now',
    description:
      'Sends one already-drafted and Pipeline-approved cold sequence email right now instead of waiting for autopilot, after re-checking approval, consent rules, suppression and mailbox daily cap. Use sendApprovedWarmEmail instead for 1:1 warm emails.',
    input: {
      enrollment: f.string({
        required: true,
        maxLength: 100,
        label: 'Enrollment ID',
        description: 'Drafted enrollment ID (from poolOverview or recordEnrollmentsView).',
      }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const enr = await ctx.db.collection('enrollments').get(input.enrollment)
    if (!enr) throw new OpenBaseError(404, 'not_found', 'Enrollment not found.')
    if (enr.status !== 'drafted') throw new OpenBaseError(409, 'invalid_state', `Enrollment must be drafted before sending (currently ${enr.status}).`)
    if (enr.lastProposalStatus === 'rejected' || enr.lastProposalStatus === 'blocked') {
      throw new OpenBaseError(409, 'not_approved', 'Pipeline did not approve this email.')
    }
    // Mailbox credentials are readable by the app only, so the app sends it, right away.
    await ctx.timers.set({ trigger: 'sendNowTick', key: `send:${enr.id}:${Date.now()}`, at: new Date(), data: { enrollment: enr.id } })
    return { queued: true, enrollment: enr }
  },
)

const pollReplies = defineAction(
  app,
  {
    effect: 'write',
    title: 'Check mailboxes for replies now',
    description:
      'Checks connected sender mailboxes right now for new replies, out-of-office messages, unsubscribes and bounces instead of waiting for the 12-minute check.',
    input: {
      mailbox: f.string({
        maxLength: 100,
        label: 'Mailbox ID (optional)',
        description: 'Optional single sender mailbox ID (from poolOverview); omit to check all connected mailboxes.',
      }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    if (input.mailbox) {
      await ctx.timers.set({ trigger: 'pollOneMailbox', key: `poll:${input.mailbox}:${Date.now()}`, at: new Date(), data: { mailbox: input.mailbox } })
    } else {
      await armReplies(ctx)
    }
    return { queued: true }
  },
)

const handleWebhook = defineAction(
  app,
  {
    effect: 'write',
    hook: true,
    description: 'Handles incoming InboxKit deliverability alerts (quarantining affected domains or mailboxes) and unsubscribe callbacks.',
    input: {
      target: f.string({ required: true, maxLength: 200, label: 'Webhook target' }),
      payload: f.json({
        label: 'Webhook payload',
        description: 'JSON body posted to the webhook, such as { "event": "infraguard.alert", "domain": "example.com", "email": "sender@example.com", "reason": "Bounce spike" } or { "email": "recipient@example.com" }.',
      }),
    },
  },
  async (input, ctx) => {
    const payload = (input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload) ? input.payload : {}) as Record<string, unknown>

    if (input.target === 'unsubscribe' || input.target.startsWith('unsubscribe:')) {
      const email = normalizeEmail(input.target.startsWith('unsubscribe:') ? input.target.slice('unsubscribe:'.length) : str(payload.email))
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new OpenBaseError(400, 'invalid_unsubscribe', 'Missing recipient email on unsubscribe callback.')
      await callContract(ctx, 'lead@2', 'suppress', { email, reason: 'unsubscribe', note: 'Unsubscribe callback' }, { idempotencyKey: safeKey(`unsub-v2:${email}`) })
      await recordPersonEmailObjection(ctx, {
        email,
        source: 'Outreach unsubscribe callback',
        idempotencyKey: safeKey(`unsub-object-v2:${email}`),
      })
      const stopped = await stopRecipient(ctx, email, 'Unsubscribed')
      return { ok: true, kind: 'unsubscribe', email, stopped }
    }

    if (input.target === 'inboxkit-events') {
      const address = payload.email ? normalizeEmail(str(payload.email)).slice(0, 254) : ''
      const hostname = payload.domain ? normalizeDomain(str(payload.domain)).slice(0, 253) : ''
      const reason = (str(payload.reason) || str(payload.event) || str(payload.type) || 'InfraGuard deliverability alert').slice(0, 450)
      let quarantinedMailboxes = 0
      let quarantinedDomains = 0
      if (hostname) {
        const [dom] = await ctx.db.collection('domains').list({ where: { hostname }, limit: 1 })
        if (dom && dom.status !== 'quarantined') {
          await ctx.db.collection('domains').update(dom.id, { quarantineReason: reason, healthScore: 30 })
          await ctx.db.collection('domains').transition(dom.id, 'quarantineDomain')
          quarantinedDomains++
        }
      }
      if (address) {
        const [mbx] = await ctx.db.collection('mailboxes').list({ where: { address }, limit: 1 })
        if (mbx && mbx.status !== 'quarantined') {
          await ctx.db.collection('mailboxes').update(mbx.id, { quarantineReason: reason })
          await ctx.db.collection('mailboxes').transition(mbx.id, 'quarantineMailbox')
          quarantinedMailboxes++
          if (mbx.owner) {
            await ctx.notify({
              to: [mbx.owner],
              key: safeKey(`quarantine:${mbx.id}:${new Date().toISOString().slice(0, 13)}`),
              ...noticeFields(notices.quarantined(mbx.address, reason)),
              path: '/pool',
              record: { collection: 'mailboxes', id: mbx.id },
              group: 'outreach-health',
            })
          }
        }
      }
      if (quarantinedDomains > 0 || quarantinedMailboxes > 0) await scheduleCapacityReport(ctx)
      return { ok: true, kind: 'inboxkit-events', quarantinedDomains, quarantinedMailboxes }
    }

    throw new OpenBaseError(404, 'unknown_target', 'Unknown webhook target.')
  },
)

const recordEnrollmentsView = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Shows a person’s, lead’s or organization’s outreach sequences, enrollments (with enrollment IDs for draftStep and sendApprovedEmail), dossier facts used in drafts, sent emails and matched replies.',
    input: {
      ref: f.string({
        required: true,
        maxLength: 300,
        label: 'Person, organization or lead ref',
        description: 'OpenCRM person@1 or organization@1 ref, or Pipeline lead@2 ref.',
      }),
    },
  },
  async (input, ctx) => {
    const isOrganization = input.ref.startsWith('organization@1:')
    const isLegacyAccount = input.ref.startsWith('account@1:')
    const isOrgView = isOrganization || isLegacyAccount
    const isPerson = input.ref.startsWith('person@1:')
    const isLeadV2 = input.ref.startsWith('lead@2:')
    const isAdmin = ctx.user.role === 'admin'

    let primaryLeadRef: string | null = isLeadV2 ? input.ref : null
    let personLeadRefs: string[] = []
    if (isPerson) {
      const leadsForPerson = await listRecords(ctx, 'lead@2', { where: { person: input.ref }, limit: 20 })
      personLeadRefs = leadsForPerson.items
        .map((l) => (typeof l.ref === 'string' ? l.ref : ''))
        .filter(Boolean)
      primaryLeadRef = personLeadRefs[0] ?? null
    }

    const personFilter: Where = isPerson
      ? personLeadRefs.length > 0
        ? { or: [{ personRef: input.ref }, { leadV2Ref: { in: personLeadRefs } }] }
        : { personRef: input.ref }
      : isLeadV2
        ? { leadV2Ref: input.ref }
        : { leadRef: input.ref }

    const enrollmentFilter: Where = isOrganization
      ? { organizationRef: input.ref }
      : isLegacyAccount
        ? { accountRef: input.ref }
        : personFilter

    const [allEnrollments, allSequences, logs, receipts, facts, leadDealRows] = await Promise.all([
      ctx.db.collection('enrollments').list({ where: enrollmentFilter, limit: 50 }),
      ctx.db.collection('sequences').list({ where: { status: 'active' }, limit: 50 }),
      isOrgView
        ? Promise.resolve([])
        : ctx.db.collection('sendLog').list({ where: personFilter, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 }),
      isOrgView || !isAdmin
        ? Promise.resolve([])
        : ctx.db.collection('inboundReceipts').list({ where: personFilter, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 }),
      isOrgView
        ? Promise.resolve([])
        : ctx.db.collection('draftFacts').list({ where: personFilter, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 }),
      isOrgView ? Promise.resolve([]) : ctx.db.collection('leadDeals').list({ where: personFilter, limit: 1 }),
    ])
    const leadDealRef = leadDealRows[0]?.dealV2Ref ?? leadDealRows[0]?.dealRef ?? null
    const seqMap = new Map(allSequences.map((s) => [s.id, s.name]))
    const factsByEnrollment = new Map<string, Array<{ kind: string; text: string; sourceUrl: string }>>()
    const factsBySendLog = new Map<string, Array<{ kind: string; text: string; sourceUrl: string }>>()
    for (const f of facts) {
      const item = { kind: f.factKind, text: f.factText, sourceUrl: f.sourceUrl ?? '' }
      if (f.enrollment) {
        const enrList = factsByEnrollment.get(f.enrollment) ?? []
        enrList.push(item)
        factsByEnrollment.set(f.enrollment, enrList)
      }
      if (f.sendLog) {
        const logList = factsBySendLog.get(f.sendLog) ?? []
        logList.push(item)
        factsBySendLog.set(f.sendLog, logList)
      }
    }
    return {
      primaryLeadRef,
      enrollments: allEnrollments.map((e) => ({
        id: e.id,
        sequenceId: e.sequence,
        sequenceName: seqMap.get(e.sequence) ?? 'Sequence',
        recipientAddress: e.recipientAddress,
        currentStep: e.currentStep,
        status: e.status,
        lastSubject: e.lastSubject,
        nextStepAt: e.nextStepAt ?? null,
        lastProposalStatus: e.lastProposalStatus ?? null,
        stopReason: e.stopReason ?? null,
        lastError: e.lastError ?? null,
        lastDossierFactsUsed: factsByEnrollment.get(e.id) ?? [],
        lastReplyCategory: e.lastReplyCategory ?? null,
        lastReplySentiment: e.lastReplySentiment ?? null,
        lastReplyReason: e.lastReplyReason ?? null,
      })),
      activeSequences: allSequences.map((s) => ({ id: s.id, name: s.name, stepCount: s.stepCount })),
      logs: logs.map((l) => ({
        id: l.id,
        direction: l.direction,
        kind: l.kind,
        subject: l.subject,
        excerpt: l.excerpt,
        classification: l.classification ?? null,
        sentiment: l.sentiment ?? null,
        classificationReason: l.classificationReason ?? null,
        nextStep: l.nextStep ?? null,
        dossierFactsUsed: factsBySendLog.get(l.id) ?? [],
        createdAt: l.createdAt,
      })),
      replies:
        receipts.length > 0
          ? receipts.map((r) => ({
              id: r.id,
              source: r.source,
              subject: r.subject ?? null,
              category: r.category ?? null,
              sentiment: r.sentiment ?? null,
              reason: r.classificationReason ?? null,
              summary: r.classificationSummary ?? r.excerpt ?? null,
              nextStep: r.proposalNextStep ?? null,
              proposalId: r.proposalId ?? null,
              dealId: r.dealV2Ref ?? r.dealId ?? null,
              needsHumanReview: Boolean(r.needsHumanReview),
              reviewReason: r.reviewReason ?? null,
              createdAt: r.createdAt,
            }))
          : logs
              .filter((l) => l.direction === 'inbound')
              .map((l) => ({
                id: l.id,
                source: null,
                subject: l.subject ?? null,
                category: l.classification ?? null,
                sentiment: l.sentiment ?? null,
                reason: l.classificationReason ?? null,
                summary: l.excerpt ?? null,
                nextStep: l.nextStep ?? null,
                proposalId: null,
                dealId: leadDealRef,
                needsHumanReview: false,
                reviewReason: null,
                createdAt: l.createdAt,
              })),
    }
  },
)

const formChoices = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Lists Playbooks markets, reviewed messaging angles (testing or scaling) and non-suppressed Pipeline leads (lead@2) by name, returning refs for createSequence, enrollLead, queueWarmEmail and recordEnrollmentsView.',
    input: {},
  },
  async (_input, ctx) => {
    const [markets, messages, leadsRes, dependencies] = await Promise.all([
      listRecords(ctx, 'market@1', { limit: 100 }),
      listRecords(ctx, 'message@1', { limit: 100 }),
      listRecords(ctx, 'lead@2', { limit: 100 }),
      probeRequiredHolders(ctx),
    ])
    const activeLeadRecs = leadsRes.items.filter((l) => typeof l.ref === 'string' && l.suppression !== 'suppressed')
    const hydratedLeads = await hydrateLeadInfos(ctx, activeLeadRecs)
    return {
      markets: markets.items.filter((m) => typeof m.ref === 'string').map((m) => ({ value: String(m.ref), label: str(m.name) || str(m.code) || 'Market' })),
      messages: filterReviewedAngles(messages.items),
      leads: hydratedLeads.map((l) => ({
        value: l.ref,
        label: [l.name, l.email].filter((v) => Boolean(v)).join(' · ') || 'Lead',
      })),
      dependencies,
    }
  },
)

const poolOverview = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Shows Outreach sending health and activity: emails sent today vs daily capacity, due and waiting drafts (with enrollment IDs), every mailbox’s status and ID, recent matched replies, bounces and unmatched inbound replies waiting for review. Use setupStatus instead to check what setup steps are still missing.',
    input: {},
  },
  async (_input, ctx) => {
    return { ...(await buildOverview(ctx, new Date())), _widget: widget('poolHealth', {}) }
  },
)

const setupStatus = defineAction(
  app,
  {
    effect: 'read',
    title: 'Show Outreach setup progress',
    description:
      'Shows what is set up in Outreach and the next step to finish setup: InboxKit REST API connection state (origin requested, workspace connection granted to Outreach, Admin → Outgoing requests approval, base URL, auth style and test path), Gmail sending approval (smtp://smtp.gmail.com), searching and quoting a separate sending domain in chat when InboxKit is connected with no mailboxes yet, connected mailboxes, pending mailbox sign-in, sequences per market, sending hours, autopilot switch and reported sending capacity. Returns ordered done and missing checklists plus nextStep. Use poolOverview instead for live sending volume and unmatched replies.',
    input: {},
  },
  async (_input, ctx) => {
    const now = new Date()
    const [cfg, capacity, sequences, marketsRes, smtp, openOrders, dependencies] = await Promise.all([
      workspaceConfig(ctx),
      loadCapacity(ctx, now),
      ctx.db.collection('sequences').list({ limit: 200 }),
      listRecords(ctx, 'market@1', { limit: 100 }),
      readSmtpGmailApproval(ctx),
      ctx.db
        .collection('mailboxOrders')
        .list({ where: { status: { in: ['placing', 'placed', 'unknown'] } }, limit: 10 })
        .catch(() => []),
      probeRequiredHolders(ctx),
    ])
    const { status: inboxkit } = await readInboxKitStatus(ctx, cfg)

    const slots = [...capacity.values()]
    const mailboxes = slots.map((s) => s.mbx)
    const markets = marketsRes.items.filter((m) => typeof m.ref === 'string' && m.state !== 'paused')
    const connectedMailboxes = mailboxes.filter((m) => m.oauthStatus === 'connected')
    const activeConnectedMailboxes = connectedMailboxes.filter((m) => m.status === 'active')
    const pendingOAuthMailboxes = mailboxes.filter((m) => m.oauthStatus !== 'connected')
    const pendingAppPasswordMailboxes = pendingOAuthMailboxes.filter(isAppPasswordCandidate)
    const needsSmtpApproval =
      openOrders.length > 0 || mailboxes.some((m) => isAppPasswordMailbox(m) || isAppPasswordCandidate(m))
    const sendableSlots = slots.filter((s) => s.eff.cap > 0)
    const capacityToday = sendableSlots.reduce((sum, s) => sum + s.eff.cap, 0)
    const remainingDailyCapacity = sendableSlots.reduce((sum, s) => sum + s.remaining, 0)
    const warmingConnected = slots.filter((s) => s.mbx.oauthStatus === 'connected' && s.eff.cap <= 0 && s.eff.reason === 'warming')
    const blockedConnected = slots.filter((s) => s.mbx.oauthStatus === 'connected' && s.eff.cap <= 0 && s.eff.reason !== 'warming')
    const activeSequences = sequences.filter((s) => s.status === 'active')
    const seqMarkets = new Set(activeSequences.map((s) => s.market))

    const done: string[] = []
    const missing: string[] = []
    let nextStep: string | null = null
    const setNext = (step: string) => {
      if (nextStep === null) nextStep = step
    }

    if (isInboxKitInUse(cfg, inboxkit)) {
      if (inboxkit.ready) {
        done.push('InboxKit REST API connection is granted to Outreach and approved under Admin → Outgoing requests.')
      } else if (inboxkit.nextStep) {
        missing.push(inboxkit.nextStep)
        setNext(inboxkit.nextStep)
      }
    }

    if (needsSmtpApproval) {
      if (smtp.approved) {
        done.push('Sending through InboxKit Google mailboxes is approved under Admin → Outgoing requests.')
      } else if (smtp.nextStep) {
        missing.push(smtp.nextStep)
        setNext(smtp.nextStep)
      }
    }

    // 1. Mailboxes connected and ready to send (uses the same effective capacity calculation as autopilot)
    const signInStep =
      pendingAppPasswordMailboxes.length > 0 && !smtp.approved && smtp.nextStep
        ? smtp.nextStep
        : pendingAppPasswordMailboxes.length > 0
          ? 'Outreach signs in automatically to InboxKit Google mailboxes once ready; wait for follow-up or run syncInboxKitPool, or complete OAuth for other mailboxes with initiateMailboxOAuth on Outreach → Mailbox Pool.'
          : 'Complete mailbox OAuth sign-in with initiateMailboxOAuth (get mailbox IDs from poolOverview) or on Outreach → Mailbox Pool.'

    if (mailboxes.length === 0) {
      if (inboxkit.ready) {
        missing.push(
          'No sending mailboxes exist yet. Search for a separate sending domain (never the company’s main domain) with searchSendingDomains and quote mailboxes with quoteSendingMailboxes, or run syncInboxKitPool / addMailboxes.',
        )
        setNext(
          'Search for a separate sending domain (never the company’s main domain) with searchSendingDomains and quote mailboxes with quoteSendingMailboxes in the chat, or run syncInboxKitPool if you already have mailboxes in InboxKit (or addMailboxes to paste them directly).',
        )
      } else {
        missing.push(
          `No sending mailboxes are connected yet (add mailboxes with addMailboxes, or ${inboxkit.nextStep ?? 'connect InboxKit via Settings → Connections → REST API and run syncInboxKitPool'}).`,
        )
        setNext(
          `Add sender mailboxes with addMailboxes, or ${inboxkit.nextStep ?? 'connect InboxKit via the assistant’s key card or Settings → Connections → REST API'}.`,
        )
      }
    } else if (connectedMailboxes.length === 0) {
      missing.push(`${mailboxes.length} mailbox${mailboxes.length === 1 ? '' : 'es'} added, but none are connected yet.`)
      setNext(signInStep)
    } else if (sendableSlots.length === 0) {
      if (warmingConnected.length > 0) {
        const scores = warmingConnected
          .map((s) => s.mbx.warmupScore)
          .filter((n): n is number => typeof n === 'number')
        const scoreDetail =
          scores.length > 0
            ? ` (highest warmup score: ${Math.max(...scores)}/100; activates automatically on daily InboxKit sync once InboxKit warmup reaches day 14 with score ≥ 80 — mailboxes without an InboxKit warmup subscription stay warming until activated manually)`
            : ' (activates automatically on daily InboxKit sync once InboxKit warmup reaches day 14 with score ≥ 80 — mailboxes without an InboxKit warmup subscription, such as pre-warmed or pasted ones, stay warming until an admin activates them)'
        missing.push(
          `${warmingConnected.length} connected mailbox${warmingConnected.length === 1 ? ' is' : 'es are'} still warming up with 0 sendable slots today${scoreDetail}. Ready to send once warmup completes or an admin activates ${warmingConnected.length === 1 ? 'it' : 'them'} on Outreach → Mailbox Pool.`,
        )
        setNext(
          'Wait for InboxKit warmup to reach day 14 with score ≥ 80 on daily sync, or have an admin activate a pre-warmed or ready mailbox on Outreach → Mailbox Pool.',
        )
      }
      if (blockedConnected.length > 0) {
        const describeBlock = (reason: string): string => {
          switch (reason) {
            case 'paused':
              return 'paused (ready once an admin resumes it on Outreach → Mailbox Pool)'
            case 'quarantined':
              return 'quarantined (ready once an admin recovers it and warmup completes)'
            case 'domain_quarantined':
              return 'on a quarantined domain (ready once the domain is recovered and healthy)'
            case 'bounce_spike':
              return 'paused automatically after a 7-day bounce spike (ready once the 7-day bounce rate drops below 3%)'
            case 'low_warmup_score':
              return 'paused automatically because warmup score dropped below 50 (ready once warmup score recovers to ≥ 50)'
            default:
              return `${reason} (0 sendable slots today)`
          }
        }
        const reasons = [...new Set(blockedConnected.map((s) => describeBlock(s.eff.reason)))].join('; ')
        missing.push(
          `${blockedConnected.length} connected mailbox${blockedConnected.length === 1 ? ' has' : 'es have'} 0 sendable slots today: ${reasons}.`,
        )
        setNext('Resolve the paused or quarantined mailbox state on Outreach → Mailbox Pool so at least one sender has daily sending capacity.')
      }
    } else {
      done.push(
        `${sendableSlots.length} sending mailbox${sendableSlots.length === 1 ? '' : 'es'} ready to send (${capacityToday} daily slot${capacityToday === 1 ? '' : 's'}, ${remainingDailyCapacity} remaining today).`,
      )
    }

    // 2. Mailbox sign-in pending
    if (mailboxes.length > 0 && pendingOAuthMailboxes.length > 0) {
      const onlyAppPasswordPending = pendingAppPasswordMailboxes.length === pendingOAuthMailboxes.length
      missing.push(
        onlyAppPasswordPending
          ? `${pendingOAuthMailboxes.length} mailbox${pendingOAuthMailboxes.length === 1 ? '' : 'es'} still waiting for automatic sign-in.`
          : `${pendingOAuthMailboxes.length} mailbox${pendingOAuthMailboxes.length === 1 ? '' : 'es'} still waiting for mailbox sign-in (OAuth).`,
      )
      setNext(signInStep)
    } else if (mailboxes.length > 0) {
      done.push(`All ${mailboxes.length} mailbox${mailboxes.length === 1 ? '' : 'es'} are signed in.`)
    }

    // 3. A sequence per market
    if (markets.length > 0) {
      const covered = markets.filter((m) => seqMarkets.has(String(m.ref)))
      const uncovered = markets.filter((m) => !seqMarkets.has(String(m.ref)))
      if (uncovered.length === 0) {
        done.push(
          `Active outreach sequence exists for every market (${covered.map((m) => str(m.name) || str(m.code) || String(m.ref)).join(', ')}).`,
        )
      } else {
        if (covered.length > 0) {
          done.push(`Active sequence exists for ${covered.map((m) => str(m.name) || str(m.code) || String(m.ref)).join(', ')}.`)
        }
        missing.push(
          `No active outreach sequence yet for ${uncovered.map((m) => str(m.name) || str(m.code) || String(m.ref)).join(', ')}.`,
        )
        setNext('Run formChoices to get market, reviewed angle and lead refs, preview 2–3 sample emails with previewDraft so the person can review tone and style, then run createSequence once they confirm.')
      }
    } else if (activeSequences.length > 0) {
      done.push(`${activeSequences.length} active outreach sequence${activeSequences.length === 1 ? '' : 's'} configured.`)
    } else {
      missing.push('No active outreach sequence exists yet.')
      setNext('Run formChoices to get market, reviewed angle and lead refs, preview 2–3 sample emails with previewDraft so the person can review tone and style, then run createSequence once they confirm.')
    }

    // 4. Sending hours
    if (activeSequences.length > 0) {
      const invalidHours = activeSequences.filter(
        (s) =>
          !(
            typeof s.sendWindowStartHour === 'number' &&
            typeof s.sendWindowEndHour === 'number' &&
            s.sendWindowEndHour > s.sendWindowStartHour &&
            Array.isArray(s.sendWindowDays) &&
            s.sendWindowDays.length > 0
          ),
      )
      if (invalidHours.length > 0) {
        missing.push(`Sending hours are incomplete on ${invalidHours.map((s) => s.name).join(', ')}.`)
        setNext('Run setSendingHours to set sending hours and weekdays for each sequence.')
      } else {
        done.push(
          `Sending hours and weekdays are configured for all ${activeSequences.length} active sequence${activeSequences.length === 1 ? '' : 's'}.`,
        )
      }
    } else {
      missing.push('Sending hours are not configured yet because no active sequence exists.')
      setNext('Create a sequence with createSequence and adjust its sending hours with setSendingHours if needed.')
    }

    // 5. Autopilot switch
    const autopilotEnabled = cfg?.autopilotEnabled === true
    if (autopilotEnabled) {
      done.push('Automatic sending (autopilot) is switched on.')
    } else {
      missing.push('Automatic sending (autopilot) is switched off.')
      setNext('Switch automatic sending on with setAutopilot ({ enabled: true }) or in Outreach → Settings once mailboxes and sequences are ready.')
    }

    // 6. Capacity reported
    let capacityReported = Boolean(cfg?.lastCapacityReportAt)
    if (!capacityReported && markets.length > 0) {
      const briefings = await Promise.all(
        markets.slice(0, 10).map((m) =>
          callContract<{ capacity?: unknown }>(ctx, 'market@1', 'getBriefing', { market: String(m.ref) }).catch(() => null),
        ),
      )
      capacityReported = briefings.some((b) => Boolean(b && b.capacity))
    }
    if (capacityReported && capacityToday > 0) {
      done.push('Daily sending capacity has been reported to Playbooks.')
    } else if (capacityReported) {
      missing.push('Daily sending capacity was last reported as 0 sendable slots; run reportCapacityNow once a mailbox is ready to send.')
      setNext('Run reportCapacityNow once at least one mailbox has sendable daily capacity.')
    } else {
      missing.push('Daily sending capacity has not been reported to Playbooks yet.')
      setNext('Run reportCapacityNow to report active mailboxes and daily first-touch slots to Playbooks immediately.')
    }

    return {
      ready: missing.length === 0,
      done,
      missing,
      nextStep,
      inboxkit,
      smtp,
      mailboxes: {
        total: mailboxes.length,
        connected: connectedMailboxes.length,
        activeConnected: activeConnectedMailboxes.length,
        sendable: sendableSlots.length,
        warming: warmingConnected.length,
        pendingOAuth: pendingOAuthMailboxes.length,
        capacityToday,
        remainingDailyCapacity,
      },
      sequencesCount: activeSequences.length,
      markets: markets.map((m) => ({
        ref: String(m.ref),
        name: str(m.name) || str(m.code) || String(m.ref),
        hasSequence: seqMarkets.has(String(m.ref)),
      })),
      autopilotEnabled,
      capacityReported,
      lastCapacityReportAt: cfg?.lastCapacityReportAt ?? null,
      dependencies,
    }
  },
)

const queueWarmEmail = defineAction(
  app,
  {
    effect: 'write',
    title: 'Draft warm 1:1 email',
    description:
      'Submits a 1:1 warm email for a lead with inbound, customer or explicit consent basis to Pipeline’s approval queue and queues it for delivery through the workspace mailbox once approved. Use enrollLead instead for cold outreach sequences.',
    input: {
      leadRef: f.string({
        required: true,
        maxLength: 300,
        label: 'Lead ref',
        description: 'Pipeline lead ref with inbound, customer or consent basis (from formChoices).',
      }),
      subject: f.string({ required: true, maxLength: 300, label: 'Subject' }),
      body: f.text({ required: true, maxLength: 20_000, label: 'Plain-text body' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const lead = await loadLeadInfo(ctx, input.leadRef)
    if (!lead) {
      const probe = await probeRequiredHolders(ctx)
      if (!probe.pipelineInstalled || !probe.openCrmInstalled) {
        await throwHoldersMissingForCurrentWorkspace(ctx, 'both')
      }
      throw new OpenBaseError(404, 'not_found', 'Lead could not be read from Pipeline (lead@2).')
    }
    const recipientAddress = lead.email
    const recipientName = lead.name
    if (!recipientAddress.includes('@')) throw new OpenBaseError(400, 'invalid_lead', 'Lead has no valid email address.')
    if (!CONSENTED_BASES.has(lead.basis)) {
      throw new OpenBaseError(
        409,
        'cold_basis_forbidden',
        'Warm workspace email requires an inbound, customer, or explicit consent basis; cold bases (opt_out, legitimate_interest) must go through sequences and approval.',
      )
    }
    const supCheck = await callContract<{ suppressed: boolean }>(ctx, 'lead@2', 'checkSuppression', { email: recipientAddress })
    if (!supCheck) await throwHoldersMissingForCurrentWorkspace(ctx, 'pipeline')
    if (supCheck!.suppressed || lead.suppressed) throw new OpenBaseError(409, 'suppressed', 'Lead is globally suppressed.')

    const subject = input.subject.trim()
    const body = input.body.trim()
    const proposed = await callContract<{ proposalId: string | null; status: string; reason?: string | null }>(
      ctx,
      'lead@2',
      'propose',
      {
        lead: lead.ref,
        channel: 'email',
        kind: 'warm_email',
        subject,
        body,
        rationale: '1:1 warm workspace email to consented, inbound or customer lead.',
      },
      { idempotencyKey: safeKey(`warm-prop-v2:${ctx.idempotencyKey ?? `${lead.ref}:${Date.now()}`}`) },
    )
    if (!proposed) await throwHoldersMissingForCurrentWorkspace(ctx, 'pipeline')
    if (proposed!.status === 'blocked' || proposed!.status === 'rejected') {
      throw new OpenBaseError(409, 'proposal_blocked', proposed!.reason ?? 'Pipeline blocked this warm email proposal.')
    }
    const proposalStatus = proposed!.status === 'approved' ? 'approved' : 'pending'
    const queued = await ctx.db.collection('warmMessages').insert({
      leadV2Ref: lead.ref,
      personRef: lead.personRef,
      organizationRef: lead.organizationRef,
      recipientAddress,
      recipientName,
      subject,
      body,
      proposalId: proposed!.proposalId ?? null,
      proposalStatus,
      nextCheckAt: new Date().toISOString(),
      status: 'queued',
    })
    return { id: queued.id, status: queued.status, proposalId: proposed!.proposalId ?? null, proposalStatus }
  },
)

const sendApprovedWarmEmail = defineAction(
  app,
  {
    effect: 'write',
    title: 'Send approved warm email now',
    description:
      'Sends a queued and Pipeline-approved 1:1 warm email right now after re-checking approval, warm contact basis and suppression. Use sendApprovedEmail instead for cold sequence emails.',
    input: {
      warmMessage: f.string({
        required: true,
        maxLength: 100,
        label: 'Warm message ID',
        description: 'Warm message ID returned by queueWarmEmail (or from reading warmMessages).',
      }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const warm = await ctx.db.collection('warmMessages').get(input.warmMessage)
    if (!warm) throw new OpenBaseError(404, 'not_found', 'Warm message not found.')
    if (warm.status !== 'queued') throw new OpenBaseError(409, 'invalid_state', `Warm message is already ${warm.status}.`)
    await ctx.timers.set({ trigger: 'deliverWarmNow', key: `warm-now:${warm.id}:${Date.now()}`, at: new Date(), data: { warmMessage: warm.id } })
    return { queued: true, id: warm.id }
  },
)

const reportCapacityNow = defineAction(
  app,
  {
    effect: 'write',
    title: 'Report sending capacity to Playbooks',
    description:
      'Counts active connected mailboxes and daily first-touch email slots per market and reports them to Playbooks right now so Signals sizes daily lead sourcing accurately.',
    input: {},
  },
  async (_input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const reports = await reportCapacityForMarkets(ctx, new Date())
    return { reports }
  },
)

const WARM_POLL_TIMER = { trigger: 'warmPollTick', key: 'warm-poll' } as const
const WARM_POLL_MS = 5 * 60_000
const MAX_TIMER_DATA_BYTES = 3_700

function compactInboundTimerData(msg: NormalizedInboundMessage): Record<string, unknown> {
  const base: Record<string, unknown> = {
    source: msg.source,
    mailboxKey: normalizeEmail(msg.mailboxKey).slice(0, 254),
    mailboxRecordId: msg.mailboxRecordId,
    mailboxOwner: msg.mailboxOwner,
    senderName: msg.senderName?.slice(0, 120) ?? null,
    senderSignature: msg.senderSignature?.slice(0, 400) ?? null,
    threadId: msg.threadId?.slice(0, 200) ?? null,
    rfcMessageId: msg.rfcMessageId?.slice(0, 200) ?? null,
    providerMessageId: msg.providerMessageId?.slice(0, 200) ?? null,
    messageId: msg.messageId?.slice(0, 200) ?? null,
    inReplyTo: msg.inReplyTo?.slice(0, 200) ?? null,
    references: (msg.references ?? []).slice(-6).map((r) => r.slice(0, 160)),
    dateHeader: msg.dateHeader?.slice(0, 80) ?? null,
    hasDsnAttachment: Boolean(msg.hasDsnAttachment),
    bodyIsPreview: Boolean(msg.bodyIsPreview),
    fromEmail: normalizeEmail(msg.fromEmail).slice(0, 254),
    subject: msg.subject.slice(0, 300),
    receivedAt: msg.receivedAt?.slice(0, 64) ?? null,
  }
  if (msg.headers) {
    const kept: Record<string, string> = {}
    for (const k of ['auto-submitted', 'precedence', 'x-autoreply', 'x-auto-response-suppress', 'content-type', 'in-reply-to', 'references', 'message-id', 'date']) {
      const found = Object.entries(msg.headers).find(([hk]) => hk.toLowerCase() === k)?.[1]
      if (found) kept[k] = found.slice(0, 220)
    }
    if (Object.keys(kept).length > 0) base.headers = kept
  }
  const encoder = new TextEncoder()
  const overhead = encoder.encode(JSON.stringify({ ...base, bodyText: '' })).length
  const budget = Math.max(200, MAX_TIMER_DATA_BYTES - overhead)
  let body = msg.bodyText
  while (encoder.encode(JSON.stringify({ ...base, bodyText: body })).length > MAX_TIMER_DATA_BYTES && body.length > 0) {
    body = body.slice(0, Math.max(0, Math.min(body.length - 100, budget)))
  }
  return { ...base, bodyText: body }
}

/** Hands off inbound message processing to an `as: 'app'` timer keyed by canonical receipt identity so all Pipeline effects run under one principal. */
async function enqueueInboundAsApp(ctx: Ctx, msg: NormalizedInboundMessage): Promise<string> {
  const receiptKey = buildInboundReceiptKey(msg)
  await ctx.timers.set({
    trigger: 'processInboundTimer',
    key: safeKey(`in:${receiptKey}`),
    at: new Date(),
    data: compactInboundTimerData(msg),
  })
  return receiptKey
}

const processInboundReply = defineAction(
  app,
  {
    effect: 'write',
    title: 'Record inbound email reply',
    description:
      'Records an incoming email reply and matches it to the outbound email and lead in Outreach. When matched, queues reply classification, Pipeline logging, unsubscribe or bounce handling, reply drafting and deal opening; when no outbound email matches, keeps it as an unmatched reply (visible in poolOverview) without creating a lead and answers unmatched.',
    input: {
      mailbox: f.string({
        required: true,
        maxLength: 254,
        label: 'Receiving mailbox address',
        description: 'Sender mailbox email address that received the reply (from poolOverview or workspace mailbox).',
      }),
      threadId: f.string({ maxLength: 200, label: 'Thread ID' }),
      messageId: f.string({ maxLength: 200, label: 'Message ID' }),
      rfcMessageId: f.string({ maxLength: 200, label: 'RFC 5322 Message-ID' }),
      providerMessageId: f.string({ maxLength: 200, label: 'Provider message ID' }),
      inReplyTo: f.string({ maxLength: 200, label: 'In-Reply-To Message-ID' }),
      references: f.json<string[]>({
        label: 'References Message-IDs',
        description: 'Array of RFC 5322 Message-ID strings from the References header, for example ["<ob.123@send.example>"].',
      }),
      receivedAt: f.string({ maxLength: 80, label: 'Received timestamp or Date header' }),
      fromEmail: f.string({ required: true, maxLength: 254, label: 'Sender email' }),
      subject: f.string({ required: true, maxLength: 300, label: 'Subject' }),
      bodyText: f.text({ required: true, maxLength: 20_000, label: 'Message text' }),
      headers: f.json<Record<string, string>>({
        label: 'Optional email headers',
        description:
          'Flat object mapping lowercase RFC email header names to string values, for example {"auto-submitted":"auto-replied","precedence":"bulk"}.',
      }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const now = new Date()
    const isAdmin = ctx.user.role === 'admin'
    const headers =
      input.headers && typeof input.headers === 'object' && !Array.isArray(input.headers)
        ? Object.fromEntries(Object.entries(input.headers).filter((e): e is [string, string] => typeof e[1] === 'string'))
        : undefined
    const references = Array.isArray(input.references) ? input.references.filter((r): r is string => typeof r === 'string') : undefined
    const msg: NormalizedInboundMessage = {
      source: 'manual',
      mailboxKey: input.mailbox,
      mailboxRecordId: null,
      mailboxOwner: ctx.user.id,
      senderName: null,
      senderSignature: null,
      threadId: input.threadId ?? null,
      rfcMessageId: input.rfcMessageId ?? null,
      providerMessageId: input.providerMessageId ?? null,
      messageId: input.messageId ?? null,
      inReplyTo: input.inReplyTo ?? null,
      references,
      dateHeader: input.receivedAt ?? null,
      fromEmail: input.fromEmail,
      subject: input.subject,
      bodyText: input.bodyText,
      headers,
      receivedAt: input.receivedAt ?? now.toISOString(),
    }
    const rules = classifyInboundRules(msg)
    const { rfcMessageId, providerMessageId } = resolveMessageIds(msg)
    const identity = buildCanonicalReceiptIdentity({
      mailboxKey: msg.mailboxKey,
      rfcMessageId,
      fromEmail: msg.fromEmail,
      dateHeader: msg.dateHeader,
      receivedAt: msg.receivedAt,
      subject: msg.subject,
      bodyText: msg.bodyText,
    })
    const receiptKey = identity.receiptKey
    if (rules.isSelfSend) {
      return { handled: false, queued: false, unmatched: false, ignored: true, receiptKey }
    }
    const [existing] = isAdmin ? await ctx.db.collection('inboundReceipts').list({ where: { receiptKey }, limit: 1 }) : []
    if (existing && existing.status !== 'unmatched' && (existing.leadV2Ref || existing.leadRef) && existing.completedAt) {
      return {
        handled: true,
        duplicate: true,
        queued: false,
        unmatched: false,
        receiptId: existing.id,
        receiptKey,
        category: existing.category ?? null,
        sentiment: existing.sentiment ?? null,
        nextStep: existing.proposalNextStep ?? null,
        dealId: existing.dealV2Ref ?? existing.dealId ?? null,
        proposalId: existing.proposalId ?? null,
      }
    }
    if (!isAdmin) {
      const [existingLog] = await ctx.db.collection('sendLog').list({ where: { dedupeKey: safeKey(`in:${receiptKey}`) }, limit: 1 })
      if (existingLog) {
        return {
          handled: true,
          duplicate: true,
          queued: false,
          unmatched: false,
          receiptId: null,
          receiptKey,
          category: existingLog.classification ?? null,
          sentiment: existingLog.sentiment ?? null,
          nextStep: existingLog.nextStep ?? null,
          dealId: null,
          proposalId: null,
        }
      }
    }
    const target = await matchInboundTarget(ctx, msg, rules)
    if (!target) {
      if (isAdmin) {
        if (existing && (existing.status === 'unmatched' || (!existing.leadV2Ref && !existing.leadRef))) {
          return {
            handled: false,
            duplicate: true,
            queued: false,
            unmatched: true,
            status: 'unmatched' as const,
            receiptId: existing.id,
            receiptKey,
            reason: existing.reviewReason ?? UNMATCHED_RECEIPT_REASON,
          }
        }
        const { receipt } = await recordUnmatchedInboundReceipt(ctx, identity, providerMessageId, msg, now)
        return {
          handled: false,
          queued: false,
          unmatched: true,
          status: 'unmatched' as const,
          receiptId: receipt?.id ?? null,
          receiptKey,
          reason: UNMATCHED_RECEIPT_REASON,
        }
      }
      const configuredMailbox = await findConfiguredMailbox(ctx, msg.mailboxKey)
      if (!configuredMailbox) {
        return {
          handled: false,
          queued: false,
          unmatched: true,
          status: 'unmatched' as const,
          receiptId: null,
          receiptKey,
          reason: UNMATCHED_RECEIPT_REASON,
        }
      }
      // Hand off to the `as: 'app'` worker (without storing body text when RFC Message-ID identifies the receipt)
      // because `inboundReceipts` is restricted to admins and the app principal.
      await enqueueInboundAsApp(ctx, {
        ...msg,
        mailboxKey: normalizeEmail(configuredMailbox.address),
        mailboxRecordId: configuredMailbox.id,
        bodyText: rfcMessageId ? '' : msg.bodyText.replace(/\r\n?/g, '\n').trim().slice(0, 256),
      })
      return {
        handled: false,
        queued: true,
        unmatched: true,
        status: 'unmatched' as const,
        receiptId: null,
        receiptKey,
        reason: UNMATCHED_RECEIPT_REASON,
      }
    }
    await enqueueInboundAsApp(ctx, msg)
    return { queued: true, unmatched: false, receiptKey }
  },
)

const resolveEscalation = defineAction(
  app,
  {
    effect: 'write',
    title: 'Answer escalated prospect question',
    description:
      'Saves a verified answer to an open prospect question, adds it to Company Brain and submits a draft email reply to Pipeline for approval.',
    input: {
      escalationId: f.string({
        required: true,
        label: 'Escalation ID',
        description: 'Open escalation ID (from reading escalations).',
      }),
      title: f.string({ required: true, maxLength: 200, label: 'Brain note title' }),
      answer: f.text({ required: true, maxLength: 4_000, label: 'Authoritative answer' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const esc = await ctx.db.collection('escalations').get(input.escalationId)
    if (!esc) throw new OpenBaseError(404, 'not_found', 'Escalation not found.')
    if (esc.status !== 'open') throw new OpenBaseError(409, 'already_resolved', 'Escalation is already resolved.')
    let escLeadV2Ref = esc.leadV2Ref ?? null
    if (!escLeadV2Ref && esc.leadRef) {
      const resolved = await resolveLegacyLead(ctx, esc.leadRef)
      if (resolved) {
        escLeadV2Ref = resolved.leadV2Ref
        await ctx.db
          .collection('escalations')
          .update(esc.id, {
            leadV2Ref: resolved.leadV2Ref,
            personRef: resolved.personRef,
            organizationRef: resolved.organizationRef,
          })
          .catch(() => null)
      }
    }
    const sourceRef = escLeadV2Ref ?? esc.leadRef ?? esc.id
    const contributed = await callContract<{ id?: string }>(
      ctx,
      'knowledge@1',
      'contribute',
      { source: { kind: 'manual_summary', ref: sourceRef }, title: input.title.trim(), content: `Question: ${esc.question}\n\nAnswer:\n${input.answer.trim()}`, explicit: true },
      { idempotencyKey: safeKey(`esc-kb:${esc.id}`) },
    )
    const proposed = escLeadV2Ref
      ? await callContract<{ proposalId?: string; status?: string }>(
          ctx,
          'lead@2',
          'propose',
          {
            lead: escLeadV2Ref,
            channel: 'email',
            kind: 'escalation_reply',
            subject: `Re: ${input.title.trim()}`.slice(0, 280),
            body: input.answer.trim(),
            rationale: `Authoritative answer to escalated question: ${esc.question.slice(0, 200)}`,
          },
          { idempotencyKey: safeKey(`esc-prop-v2:${esc.id}`) },
        )
      : null
    if (escLeadV2Ref && !proposed) {
      await throwHoldersMissingForCurrentWorkspace(ctx, 'pipeline')
    }
    await ctx.db.collection('escalations').update(esc.id, { answer: input.answer.trim(), knowledgeRef: contributed?.id ?? null })
    const updated = await ctx.db.collection('escalations').transition(esc.id, 'markEscalationAnswered')
    return { escalation: updated, knowledgeRef: contributed?.id ?? null, proposalId: proposed?.proposalId ?? null }
  },
)

// ---------------------------------------------------------------- triggers

async function noteRun(ctx: Ctx, field: 'lastAutopilotTickAt' | 'lastReplyPollAt', now: Date, note?: string): Promise<void> {
  const cfg = await workspaceConfig(ctx)
  if (!cfg) return
  const last = cfg[field] ? Date.parse(cfg[field]) : 0
  // Quiet runs are written at most every half hour, so the record's history stays readable.
  if (!note && now.getTime() - last < 30 * 60_000) return
  await ctx.db.collection('providerConfig').update(cfg.id, { [field]: now.toISOString(), ...(note ? { lastAutopilotNote: note.slice(0, 500) } : {}) })
}

const autopilotTick = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Runs automatic sending every few minutes while it is switched on: drafts due steps, checks approvals, delivers approved warm emails and sends inside business hours.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const cfg = await workspaceConfig(ctx)
    if (!cfg?.autopilotEnabled) return
    const now = new Date()
    // Set first, so the chain goes on even when this run fails.
    await ctx.timers.set({ ...SEND_TIMER, at: new Date(now.getTime() + SEND_TICK_MS) })
    const [summary] = await Promise.all([runSendPass(ctx, now), processQueuedWarmMessages(ctx).catch(() => null)])
    if (summary.more) await ctx.timers.set({ ...SEND_TIMER, at: new Date(now.getTime() + CONTINUE_MS) })
    const busy = summary.sent + summary.drafted + summary.stopped + summary.failed > 0
    // Counts, not sentences: the screens word them in the reader's language.
    await noteRun(ctx, 'lastAutopilotTickAt', now, busy ? JSON.stringify(summary) : undefined)
  },
)

const replyPollTick = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Checks connected inboxes for replies, unsubscribes and bounces every 12 minutes and stops the sequences of those who answered.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const now = new Date()
    const connected = await ctx.db.collection('mailboxes').count({ oauthStatus: 'connected' })
    if (connected === 0) return
    await ctx.timers.set({ ...REPLY_TIMER, at: new Date(now.getTime() + REPLY_TICK_MS) })
    const summary = await runReplyPass(ctx, now)
    if (summary.more) await ctx.timers.set({ ...REPLY_TIMER, at: new Date(now.getTime() + 2 * CONTINUE_MS) })
    await noteRun(ctx, 'lastReplyPollAt', now)
  },
)

const pollOneMailbox = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Checks one mailbox for replies right away when an operator asks.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { mailbox?: unknown }
    if (typeof data.mailbox === 'string') await runReplyPass(ctx, new Date(), data.mailbox)
  },
)

const sendNowTick = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Sends one approved step right away when an operator asks.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { enrollment?: unknown }
    if (typeof data.enrollment !== 'string') return
    const outcome = await sendOneNow(ctx, data.enrollment, new Date())
    if (outcome === 'waiting') {
      const enr = await ctx.db.collection('enrollments').get(data.enrollment)
      if (enr && !enr.lastError) await ctx.db.collection('enrollments').update(enr.id, { lastError: NOTE.waitingApproval })
    }
  },
)

const continueBulkEnroll = defineTrigger(
  app,
  { on: { timer: true }, as: 'actor', description: 'Continues enrolling a whole market in the background, for the person who started it, and tells them when it is done.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { sequence?: unknown; cursor?: unknown; totals?: BulkTotals }
    if (typeof data.sequence !== 'string') return
    const seq = await ctx.db.collection('sequences').get(data.sequence)
    if (!seq || seq.status !== 'active') return
    const stretch = await enrollMarketStretch(ctx, seq, typeof data.cursor === 'string' ? data.cursor : null)
    const totals = addTotals(data.totals ?? emptyTotals(), stretch.totals)
    if (stretch.more) {
      await ctx.timers.set({ trigger: 'continueBulkEnroll', key: `bulk:${seq.id}`, at: new Date(), data: { sequence: seq.id, cursor: stretch.cursor, totals } })
      return
    }
    await ctx
      .notify({
        to: [ctx.user.id],
        key: safeKey(`bulk-done:${seq.id}:${event.at}`),
        ...noticeFields(notices.enrolled(seq.name, totals.enrolled, Object.values(totals.skipped).reduce((a, b) => a + b, 0))),
        path: `/sequences/${seq.id}`,
        record: { collection: 'sequences', id: seq.id },
      })
      .catch(() => null)
  },
)

const autopilotWatchdog = defineTrigger(
  app,
  { on: { schedule: 'hourly', minute: 7 }, as: 'app', description: 'Keeps automatic sending, reply checks and queued warm email polling running: restarts their timers if a run was lost.' },
  async (_event, ctx) => {
    const cfg = await workspaceConfig(ctx)
    const soon = new Date(Date.now() + 60_000)
    if (cfg?.autopilotEnabled) await ctx.timers.set({ ...SEND_TIMER, at: soon })
    if ((await ctx.db.collection('mailboxes').count({ oauthStatus: 'connected' })) > 0) await ctx.timers.set({ ...REPLY_TIMER, at: soon })
    if ((await ctx.db.collection('warmMessages').count({ status: 'queued' })) > 0) await ctx.timers.set({ ...WARM_POLL_TIMER, at: soon })
  },
)

const drainInboundReceipts = defineTrigger(
  app,
  { on: { schedule: 'hourly', minute: 17 }, as: 'app', description: 'Drains unfinished inbound message receipts so crashes or transient failures resume cleanly.' },
  async (_event, ctx) => {
    await drainUnfinishedInboundReceipts(ctx, new Date())
  },
)

const processInboundTimer = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Runs unified durable inbound reply processing under the single app principal so contract idempotency keys match across all inbox paths.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data as Partial<NormalizedInboundMessage> | null
    if (!data || typeof data.mailboxKey !== 'string' || typeof data.fromEmail !== 'string') return
    await processInboundMessage(
      ctx,
      {
        source: data.source === 'poll' ? 'poll' : data.source === 'manual' ? 'manual' : 'workspace_mail',
        mailboxKey: data.mailboxKey,
        mailboxRecordId: typeof data.mailboxRecordId === 'string' ? data.mailboxRecordId : null,
        mailboxOwner: typeof data.mailboxOwner === 'string' ? data.mailboxOwner : null,
        senderName: typeof data.senderName === 'string' ? data.senderName : null,
        senderSignature: typeof data.senderSignature === 'string' ? data.senderSignature : null,
        threadId: typeof data.threadId === 'string' ? data.threadId : null,
        rfcMessageId: typeof data.rfcMessageId === 'string' ? data.rfcMessageId : null,
        providerMessageId: typeof data.providerMessageId === 'string' ? data.providerMessageId : null,
        messageId: typeof data.messageId === 'string' ? data.messageId : null,
        inReplyTo: typeof data.inReplyTo === 'string' ? data.inReplyTo : null,
        references: Array.isArray(data.references) ? data.references.filter((r): r is string => typeof r === 'string') : undefined,
        dateHeader: typeof data.dateHeader === 'string' ? data.dateHeader : null,
        hasDsnAttachment: Boolean(data.hasDsnAttachment),
        bodyIsPreview: Boolean(data.bodyIsPreview),
        fromEmail: data.fromEmail,
        subject: typeof data.subject === 'string' ? data.subject : '',
        bodyText: typeof data.bodyText === 'string' ? data.bodyText : '',
        headers:
          data.headers && typeof data.headers === 'object' && !Array.isArray(data.headers)
            ? Object.fromEntries(Object.entries(data.headers).filter((e): e is [string, string] => typeof e[1] === 'string'))
            : undefined,
        receivedAt: typeof data.receivedAt === 'string' ? data.receivedAt : new Date().toISOString(),
      },
      new Date(),
    )
  },
)

const dailyPoolSync = defineTrigger(
  app,
  { on: { schedule: 'daily', at: '05:30' }, as: 'app', description: 'Refreshes domains, mailboxes and warm-up scores from InboxKit once a day when InboxKit is in use, connected and approved, skipping cleanly without error while disconnected, and continues any unfinished mailbox order follow-up.' },
  async (_event, ctx) => {
    const res = await syncPoolIfConnected(ctx)
    if (res.status === 'synced') await continueUnfinishedOrdersAfterDailySync(ctx)
  },
)

const expireMailboxOrderTick = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Expires an unconfirmed sending mailbox quote after 30 minutes and clears saved registrant contact details.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { order?: unknown }
    if (typeof data.order === 'string') await expireMailboxOrder(ctx, data.order)
  },
)

const orderFollowupTick = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Polls InboxKit after a sending mailbox order is placed (or during pool re-check), checks automatic sign-in for Google mailboxes via ctx.externalMail and marks mailboxes connected.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { order?: unknown; mode?: unknown; startedAt?: unknown }
    if (typeof data.order === 'string') {
      await runOrderFollowup(ctx, data.order, new Date())
      return
    }
    if (data.mode === 'pool') {
      await runPoolAppPasswordFollowup(ctx, typeof data.startedAt === 'string' ? data.startedAt : null, new Date())
    }
  },
)

const dailyCapacityReport = defineTrigger(
  app,
  { on: { schedule: 'daily', at: '06:00' }, as: 'app', description: 'Reports daily active sending mailboxes and first-touch slots per market to Playbooks (market@1.reportCapacity).' },
  async (_event, ctx) => {
    await reportCapacityForMarkets(ctx, new Date())
  },
)

const reportCapacityTick = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Reports updated sending capacity per market to Playbooks after mailbox pool changes.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    await reportCapacityForMarkets(ctx, new Date())
  },
)

const startWarmupRamp = defineTrigger(
  app,
  { on: { collection: 'mailboxes', event: 'transition', transition: 'activateMailbox' }, as: 'app', description: 'Starts the warmup ramp of a mailbox on the day it starts sending.' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const mbx = await ctx.db.collection('mailboxes').get(event.recordId)
    if (mbx?.status === 'active') await ctx.db.collection('mailboxes').update(mbx.id, { warmupStartedAt: event.at })
  },
)

const onMailboxTransitionReportCapacity = defineTrigger(
  app,
  { on: { collection: 'mailboxes', event: 'transition' }, as: 'app', description: 'Schedules a per-market capacity report to Playbooks whenever a mailbox changes status.' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await scheduleCapacityReport(ctx)
  },
)

async function armWarmPoll(ctx: Ctx, delayMs = WARM_POLL_MS): Promise<void> {
  await ctx.timers.set({ ...WARM_POLL_TIMER, at: new Date(Date.now() + delayMs) }).catch(() => null)
}

const WARM_POLL_PAGE_SIZE = 50
const WARM_POLL_MAX_PER_TICK = 250

export async function deliverWarmMessage(ctx: Ctx, warmId: string): Promise<'sent' | 'pending' | 'blocked' | 'done'> {
  let warm = await ctx.db.collection('warmMessages').get(warmId)
  if (!warm || warm.status !== 'queued') return 'done'
  const nextCheckAt = () => new Date(Date.now() + WARM_POLL_MS).toISOString()

  let warmLeadV2Ref = warm.leadV2Ref ?? null
  if (!warmLeadV2Ref && warm.leadRef) {
    const resolved = await resolveLegacyLead(ctx, warm.leadRef)
    if (resolved) {
      warmLeadV2Ref = resolved.leadV2Ref
      warm = await ctx.db.collection('warmMessages').update(warm.id, {
        leadV2Ref: resolved.leadV2Ref,
        personRef: resolved.personRef,
        organizationRef: resolved.organizationRef,
      })
    }
  }
  if (!warmLeadV2Ref) {
    await ctx.db.collection('warmMessages').update(warm.id, { blockReason: NOTE.crmOrPipelineMissing, nextCheckAt: nextCheckAt() })
    await armWarmPoll(ctx)
    return 'pending'
  }

  // Pre-upgrade queued warm rows (created before proposals existed) go through Pipeline approval
  // with their existing draft instead of being immediately blocked.
  if (!warm.proposalId) {
    const leadPre = await readRecord(ctx, warmLeadV2Ref)
    if (!leadPre || !CONSENTED_BASES.has(str(leadPre.legalBasis)) || leadPre.suppression === 'suppressed') {
      await ctx.db.collection('warmMessages').update(warm.id, {
        blockReason: 'Blocked before send: lead no longer has a warm contact basis or is suppressed.',
        proposalStatus: 'blocked',
        nextCheckAt: null,
      })
      await ctx.db.collection('warmMessages').transition(warm.id, 'blockWarmMessage')
      return 'blocked'
    }
    const proposed = await callContract<{ proposalId?: string | null; status: string; reason?: string | null }>(
      ctx,
      'lead@2',
      'propose',
      {
        lead: warmLeadV2Ref,
        channel: 'email',
        kind: 'warm_email',
        subject: warm.subject,
        body: warm.body,
        rationale: '1:1 warm workspace email to consented, inbound or customer lead.',
      },
      { idempotencyKey: safeKey(`warm-prop-legacy-v2:${warm.id}`) },
    )
    if (!proposed) {
      await ctx.db.collection('warmMessages').update(warm.id, { blockReason: NOTE.crmOrPipelineMissing, nextCheckAt: nextCheckAt() })
      await armWarmPoll(ctx)
      return 'pending'
    }
    if (proposed.status === 'blocked' || proposed.status === 'rejected') {
      await ctx.db.collection('warmMessages').update(warm.id, {
        proposalId: proposed.proposalId ?? null,
        proposalStatus: proposed.status === 'rejected' ? 'rejected' : 'blocked',
        blockReason: (proposed.reason ?? `Proposal is ${proposed.status} in Pipeline.`).slice(0, 400),
        nextCheckAt: null,
      })
      await ctx.db.collection('warmMessages').transition(warm.id, 'blockWarmMessage')
      return 'blocked'
    }
    const nextPropStatus = proposed.status === 'approved' ? 'approved' : 'pending'
    warm = await ctx.db.collection('warmMessages').update(warm.id, {
      proposalId: proposed.proposalId ?? null,
      proposalStatus: nextPropStatus,
      blockReason: nextPropStatus === 'pending' ? NOTE.waitingApproval : null,
      ...(nextPropStatus !== 'approved' ? { nextCheckAt: nextCheckAt() } : {}),
    })
    if (nextPropStatus !== 'approved' || !warm.proposalId) {
      await armWarmPoll(ctx)
      return 'pending'
    }
  }

  // Pre-send check 1: Pipeline proposal must be explicitly `approved` right before sending.
  const prop = await callContract<{ status: string; subject?: string | null; body?: string | null; reason?: string | null }>(
    ctx,
    'lead@2',
    'proposalStatus',
    { proposalId: warm.proposalId },
  )
  if (!prop) {
    await ctx.db.collection('warmMessages').update(warm.id, { blockReason: NOTE.pipelineOutdated, nextCheckAt: nextCheckAt() })
    await armWarmPoll(ctx)
    return 'pending'
  }
  if (prop.status === 'pending') {
    await ctx.db.collection('warmMessages').update(warm.id, { blockReason: NOTE.waitingApproval, proposalStatus: 'pending', nextCheckAt: nextCheckAt() })
    await armWarmPoll(ctx)
    return 'pending'
  }
  if (prop.status !== 'approved') {
    await ctx.db.collection('warmMessages').update(warm.id, {
      blockReason: (prop.reason ?? `Proposal is ${prop.status} in Pipeline.`).slice(0, 400),
      proposalStatus: prop.status === 'rejected' ? 'rejected' : 'blocked',
      nextCheckAt: null,
    })
    await ctx.db.collection('warmMessages').transition(warm.id, 'blockWarmMessage')
    return 'blocked'
  }

  // Pre-send check 2: Lead must still carry a warm basis (inbound, customer, or consent) and not be suppressed.
  const leadRec = await readRecord(ctx, warmLeadV2Ref)
  if (!leadRec || !CONSENTED_BASES.has(str(leadRec.legalBasis)) || leadRec.suppression === 'suppressed') {
    await ctx.db.collection('warmMessages').update(warm.id, {
      blockReason: 'Blocked before send: lead no longer has a warm contact basis or is suppressed.',
      proposalStatus: 'blocked',
      nextCheckAt: null,
    })
    await ctx.db.collection('warmMessages').transition(warm.id, 'blockWarmMessage')
    return 'blocked'
  }

  // Pre-send check 3: Global suppression check immediately before sending.
  const supCheck = await callContract<{ suppressed: boolean; reason?: string | null }>(ctx, 'lead@2', 'checkSuppression', {
    email: warm.recipientAddress,
  })
  if (!supCheck) {
    await ctx.db.collection('warmMessages').update(warm.id, { blockReason: NOTE.crmOrPipelineMissing, nextCheckAt: nextCheckAt() })
    await armWarmPoll(ctx)
    return 'pending'
  }
  if (supCheck.suppressed) {
    await ctx.db.collection('warmMessages').update(warm.id, {
      blockReason: `Suppressed before send: ${supCheck.reason ?? 'suppressed'}`.slice(0, 400),
      proposalStatus: 'blocked',
      nextCheckAt: null,
    })
    await ctx.db.collection('warmMessages').transition(warm.id, 'blockWarmMessage')
    return 'blocked'
  }

  const accounts = await ctx.mailboxes.accounts().catch(() => [])
  const senderAccount = accounts.find((a) => a.canSend)
  if (!senderAccount) {
    await ctx.db.collection('warmMessages').update(warm.id, {
      blockReason: 'Awaiting shared workspace mailbox attachment.',
      proposalStatus: 'approved',
      nextCheckAt: nextCheckAt(),
    })
    await armWarmPoll(ctx)
    return 'pending'
  }
  const subject = prop.subject?.trim() || warm.subject
  const body = prop.body?.trim() || warm.body
  // `MailboxApi.send` returns `header` (the RFC 5322 Message-ID recipients answer via In-Reply-To/References).
  const sent = (await ctx.mailboxes.send({
    account: senderAccount.id,
    to: [warm.recipientAddress],
    subject,
    text: body,
    idempotencyKey: safeKey(`warm:${warm.id}`),
  })) as { messageId: string; header?: string | null; threadId?: string | null; recipients: string[]; suppressed: string[] }
  const rfcMessageId =
    typeof sent.header === 'string' && sent.header.trim()
      ? normalizeMessageId(sent.header)
      : looksLikeRfcMessageId(sent.messageId)
        ? normalizeMessageId(sent.messageId)
        : null
  const senderAddress = senderAccount.primary ? normalizeEmail(senderAccount.primary) : null
  await ctx.db.collection('warmMessages').update(warm.id, {
    externalMessageId: sent.messageId,
    ...(rfcMessageId ? { rfcMessageId: rfcMessageId.slice(0, 200) } : {}),
    ...(typeof sent.threadId === 'string' && sent.threadId.trim() ? { threadId: sent.threadId.trim().slice(0, 200) } : {}),
    senderAddress,
    proposalStatus: 'approved',
    nextCheckAt: null,
    blockReason: null,
  })
  await ctx.db.collection('warmMessages').transition(warm.id, 'markWarmSent')
  await callContract(
    ctx,
    'lead@2',
    'touch',
    {
      lead: warmLeadV2Ref,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      subject,
      summary: `Warm workspace email delivered (${senderAccount.primary}).`,
      externalId: rfcMessageId || sent.messageId,
    },
    { idempotencyKey: safeKey(`warm-touch-v2:${warm.id}`) },
  )
  return 'sent'
}

export async function processQueuedWarmMessages(
  ctx: Ctx,
  opts?: { pageSize?: number; maxChecks?: number },
): Promise<{ checked: number; sent: number; pending: number; blocked: number }> {
  const pageSize = Math.max(1, Math.min(opts?.pageSize ?? WARM_POLL_PAGE_SIZE, 200))
  const maxChecks = Math.max(1, opts?.maxChecks ?? WARM_POLL_MAX_PER_TICK)
  const nowIso = new Date().toISOString()

  // Backfill pre-upgrade queued rows that have no nextCheckAt so they enter the front of the schedule.
  const missingNextCheck = await ctx.db.collection('warmMessages').list({
    where: { status: 'queued', nextCheckAt: null },
    orderBy: { field: 'createdAt', direction: 'asc' },
    limit: pageSize,
  })
  for (const row of missingNextCheck) {
    if (!row.nextCheckAt) {
      await ctx.db.collection('warmMessages').update(row.id, { nextCheckAt: nowIso }).catch(() => null)
    }
  }

  let checked = 0
  let sent = 0
  let pending = 0
  let blocked = 0
  const seen = new Set<string>()

  while (checked < maxChecks) {
    const page = await ctx.db.collection('warmMessages').list({
      where: { status: 'queued' },
      orderBy: [
        { field: 'nextCheckAt', direction: 'asc' },
        { field: 'createdAt', direction: 'asc' },
      ],
      limit: pageSize,
    })
    const fresh = page.filter((w) => !seen.has(w.id))
    if (fresh.length === 0) break

    for (const w of fresh) {
      if (checked >= maxChecks) break
      seen.add(w.id)
      checked += 1
      try {
        const outcome = await deliverWarmMessage(ctx, w.id)
        if (outcome === 'sent') sent += 1
        else if (outcome === 'pending') pending += 1
        else if (outcome === 'blocked') blocked += 1
      } catch {
        pending += 1
        await ctx.db
          .collection('warmMessages')
          .update(w.id, { nextCheckAt: new Date(Date.now() + WARM_POLL_MS).toISOString() })
          .catch(() => null)
      }
    }
    if (page.length < pageSize) break
  }

  return { checked, sent, pending, blocked }
}

const deliverWarmEmail = defineTrigger(
  app,
  {
    on: { collection: 'warmMessages', event: 'created' },
    as: 'app',
    description:
      'Delivers queued warm workspace emails through the shared OpenBase mailbox only after re-checking Pipeline proposal approval, warm lead basis and global suppression.',
  },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await deliverWarmMessage(ctx, event.recordId)
  },
)

const deliverWarmNow = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Re-checks approval, warm basis and suppression for a queued warm workspace email and delivers it when approved.',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { warmMessage?: unknown }
    if (typeof data.warmMessage === 'string') await deliverWarmMessage(ctx, data.warmMessage)
  },
)

const warmPollTick = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Checks queued warm workspace emails against Pipeline proposalStatus and resumes delivery once approved.',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const res = await processQueuedWarmMessages(ctx)
    if (res.checked >= WARM_POLL_MAX_PER_TICK) await armWarmPoll(ctx, CONTINUE_MS)
    else if (res.pending > 0) await armWarmPoll(ctx)
  },
)

export async function handleWorkspaceMailEvent(
  ctx: Ctx,
  event: { account?: { id?: string; kind?: string }; mailbox: string; uid: number; messageId?: string | null; at?: string },
): Promise<{ queued: boolean; receiptKey?: string }> {
  const accounts = await ctx.mailboxes.accounts().catch(() => [])
  const acct = event.account?.id ? accounts.find((a) => a.id === event.account?.id) : accounts[0]
  if (!acct) return { queued: false }
  const accountCandidates = [
    ...new Set([acct.primary, ...(Array.isArray(acct.addresses) ? acct.addresses : [])].map((a) => normalizeEmail(a ?? '')).filter((a) => a.includes('@'))),
  ]
  if (accountCandidates.length === 0) return { queued: false }
  let configuredMailbox = null
  for (const addr of accountCandidates) {
    configuredMailbox = await findConfiguredMailbox(ctx, addr).catch(() => null)
    if (configuredMailbox) break
  }
  if (!configuredMailbox) return { queued: false }

  const mail = await ctx.mailboxes.read(event.mailbox, event.uid).catch(() => null)
  if (!mail) return { queued: false }
  const fromAddr = normalizeEmail(mail.from[0]?.address ?? '')
  if (!fromAddr.includes('@')) return { queued: false }
  const mailboxKey = normalizeEmail(configuredMailbox.address)
  const hasDsnAttachment = Array.isArray(mail.attachments)
    ? mail.attachments.some((a) => typeof a?.mediaType === 'string' && a.mediaType.toLowerCase() === 'message/delivery-status')
    : false
  const receiptKey = await enqueueInboundAsApp(ctx, {
    source: 'workspace_mail',
    mailboxKey,
    mailboxRecordId: configuredMailbox.id,
    mailboxOwner: ctx.user.id,
    senderName: acct.name ?? configuredMailbox.senderName ?? null,
    senderSignature: configuredMailbox.signature ?? null,
    threadId: mail.threadId ?? null,
    rfcMessageId: mail.messageId?.trim() || event.messageId?.trim() || null,
    providerMessageId: `${event.mailbox}:${event.uid}`,
    inReplyTo: mail.inReplyTo?.trim() || null,
    references: Array.isArray(mail.references) ? mail.references : undefined,
    dateHeader: mail.date ?? null,
    hasDsnAttachment,
    fromEmail: fromAddr,
    subject: mail.subject || '',
    bodyText: mail.text || mail.subject || '',
    receivedAt: mail.date || mail.receivedAt || event.at || new Date().toISOString(),
  })
  return { queued: true, receiptKey }
}

const inboundWorkspaceMail = defineTrigger(
  app,
  {
    on: { mail: 'received' },
    as: 'actor',
    description:
      'Reads inbound workspace mail with the actor\'s mailbox rights and hands it off to the app-run inbound worker under a canonical receipt key.',
  },
  async (event, ctx) => {
    if (event.kind !== 'mail') return
    await handleWorkspaceMailEvent(ctx, event)
  },
)

const reconcileSuppressedLeads = defineTrigger(
  app,
  { on: { schedule: 'hourly' }, as: 'app', description: 'Polls lead@2 changes in Pipeline and immediately stops any active Outreach enrollments for suppressed or deleted leads.' },
  async (_event, ctx) => {
    const cfg = await workspaceConfig(ctx)
    const feed = await readChanges(ctx, 'lead@2', cfg?.leadV2SyncCursor ? { cursor: cfg.leadV2SyncCursor, limit: 200 } : { limit: 200 })
    if (!feed) return
    for (const row of feed.items) {
      const isSuppressed = Boolean(row.removed) || row.suppression === 'suppressed'
      if (!isSuppressed || typeof row.ref !== 'string') continue
      const legacyLead = typeof row.legacyLead === 'string' && row.legacyLead ? row.legacyLead : null
      const open = await ctx.db.collection('enrollments').list({
        where: {
          ...(legacyLead ? { or: [{ leadV2Ref: row.ref }, { leadRef: legacyLead }] } : { leadV2Ref: row.ref }),
          status: { in: ['enrolled', 'drafted'] },
        },
        limit: 50,
      })
      for (const e of open) await ctx.db.collection('enrollments').transition(e.id, 'stopEnrollment', { data: { stopReason: 'Suppressed in Pipeline' } })
    }
    if (feed.cursor) {
      if (cfg) {
        await ctx.db.collection('providerConfig').update(cfg.id, { leadV2SyncCursor: feed.cursor })
      } else {
        await ctx.db
          .collection('providerConfig')
          .insert({
            scope: 'workspace',
            inboxkitBaseUrl: 'https://api.inboxkit.com/v1',
            autopilotEnabled: false,
            leadV2SyncCursor: feed.cursor,
          })
          .catch(() => null)
      }
    }
  },
)

const onPersonErased = defineTrigger(
  app,
  {
    on: { contract: 'person@1', event: 'erased' },
    as: 'app',
    description:
      'Forgets sendLog journal entries via ctx.db.forget and purges Outreach copies (enrollments, draftFacts, inboundReceipts, warmMessages, escalations, leadDeals) when a person@1 record enters erased.',
  },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    await erasePersonCopies(ctx, event.ref)
  },
)

const dailyCrmMaintenance = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '04:30' },
    as: 'app',
    description:
      'Resumable daily reconciliation that maps stored legacy lead@1/account@1 refs onto lead@2/person@1/organization@1/target-account@1, retries pending person@1 objections, and catches missed person@1 erasures via changes.',
  },
  async (_event, ctx) => {
    await reconcileStoredRefs(ctx)
    for (let round = 0; round < 5; round++) {
      if (!(await retryPendingObjections(ctx)).remaining) break
    }
    await reconcileErasedPeople(ctx)
  },
)

export const actions = {
  configureInboxKit,
  syncInboxKitPool,
  addMailboxes: addMailboxesAction,
  assignMailbox,
  initiateMailboxOAuth,
  searchSendingDomains: searchSendingDomainsAction,
  quoteSendingMailboxes: quoteSendingMailboxesAction,
  placeSendingOrder: placeSendingOrderAction,
  mailboxOrderStatus: mailboxOrderStatusAction,
  setAutopilot,
  createSequence,
  setSendingHours,
  enrollLead,
  enrollLeads,
  enrollChoices,
  previewDraft,
  draftStep,
  sendApprovedEmail,
  pollReplies,
  reportCapacityNow,
  processInboundReply,
  handleWebhook,
  recordEnrollmentsView,
  poolOverview,
  setupStatus,
  formChoices,
  queueWarmEmail,
  sendApprovedWarmEmail,
  resolveEscalation,
}

export const triggers = {
  autopilotTick,
  replyPollTick,
  pollOneMailbox,
  sendNowTick,
  continueBulkEnroll,
  autopilotWatchdog,
  drainInboundReceipts,
  processInboundTimer,
  dailyPoolSync,
  expireMailboxOrderTick,
  orderFollowupTick,
  dailyCapacityReport,
  reportCapacityTick,
  startWarmupRamp,
  onMailboxTransitionReportCapacity,
  reconcileSuppressedLeads,
  onPersonErased,
  dailyCrmMaintenance,
  deliverWarmEmail,
  deliverWarmNow,
  warmPollTick,
  inboundWorkspaceMail,
}

export { errorText, providerOf }

export default createWorker(app, { actions, triggers })
