import { f } from '@openbase/app-sdk'
import { createWorker, defineAction, defineTrigger, OpenBaseError, widget } from '@openbase/app-sdk/server'
import app, { MAILBOX_PROVIDERS, SEND_WINDOW_DAYS } from '../openbase.app'
import {
  CONTINUE_MS,
  draftEnrollmentStep,
  REPLY_TICK_MS,
  REPLY_TIMER,
  runReplyPass,
  runSendPass,
  SEND_TICK_MS,
  SEND_TIMER,
  sendOneNow,
  stopRecipient,
} from './autopilot'
import {
  addTotals,
  assignmentPool,
  type BulkTotals,
  emptyTotals,
  enrollBatch,
  enrollMarketStretch,
  insertEnrollment,
  leadInfo,
  marketLeadChoices,
  marketRules,
  MAX_SELECTED_LEADS,
  selectedLeads,
  skipReason,
} from './enroll'
import { NOTE, noticeFields, notices } from './notices'
import { buildOverview } from './overview'
import { addMailboxes, armReplies, ensureConfig, MAX_PASTED_MAILBOXES, providerOf, REQUIRED_ORIGINS, syncPool, workspaceConfig } from './pool'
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
    description: 'Configures InboxKit API credentials, requests HTTPS origins for InboxKit, Gmail and Microsoft Graph, and provisions webhook endpoints.',
    input: {
      inboxkitWorkspaceId: f.string({ required: true, maxLength: 160, label: 'InboxKit workspace ID' }),
      inboxkitApiKey: f.string({ required: true, maxLength: 500, label: 'InboxKit API key' }),
      inboxkitBaseUrl: f.string({ maxLength: 300, label: 'InboxKit API base URL' }),
    },
  },
  async (input, ctx) => {
    requireAdmin(ctx, 'configure InboxKit credentials and external origins')
    const baseUrl = (input.inboxkitBaseUrl?.trim() || 'https://api.inboxkit.com/v1').replace(/\/+$/, '')
    if (!baseUrl.startsWith('https://')) throw new OpenBaseError(400, 'invalid_url', 'The InboxKit address must start with https://.')
    const origins = await Promise.all(REQUIRED_ORIGINS.map((o) => ctx.http.origins.request(o)))
    const existing = await workspaceConfig(ctx)
    const eventsHookUrl = existing?.eventsHookUrl ?? (await ctx.hooks.create({ action: 'handleWebhook', target: 'inboxkit-events', name: 'InboxKit InfraGuard & Domain Events' })).url
    const unsubscribeHookUrl = existing?.unsubscribeHookUrl ?? (await ctx.hooks.create({ action: 'handleWebhook', target: 'unsubscribe', name: 'Unsubscribe callbacks' })).url
    const values = { inboxkitBaseUrl: baseUrl, inboxkitWorkspaceId: input.inboxkitWorkspaceId.trim(), inboxkitApiKey: input.inboxkitApiKey.trim(), eventsHookUrl, unsubscribeHookUrl }
    const saved = existing
      ? await ctx.db.collection('providerConfig').update(existing.id, values)
      : await ctx.db.collection('providerConfig').insert({ scope: 'workspace', ...values, leadSyncCursor: null, autopilotEnabled: false })
    return { configured: true, inboxkitBaseUrl: saved.inboxkitBaseUrl, eventsHookUrl, unsubscribeHookUrl, origins: origins.map((o) => ({ origin: o.origin, status: o.status })) }
  },
)

const syncInboxKitPool = defineAction(
  app,
  {
    effect: 'write',
    description: 'Synchronizes outbound domains, DNS verification, warmup scores and Google/Microsoft/Azure mailboxes from InboxKit REST API.',
    input: {},
  },
  async (_input, ctx) => {
    requireAdmin(ctx, 'sync mailboxes from InboxKit')
    return syncPool(ctx)
  },
)

const addMailboxesAction = defineAction(
  app,
  {
    effect: 'write',
    title: 'Add mailboxes',
    description:
      'Adds or updates many sender mailboxes at once from a pasted list (one per line: address, sender name, refresh token, daily cap), with shared provider and OAuth app settings; mailboxes with a refresh token are connected at once.',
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
    description: 'Assigns a sender mailbox to an Account Manager with daily send cap, display name and plain-text signature.',
    input: {
      mailbox: f.string({ required: true, maxLength: 100, label: 'Mailbox ID' }),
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
    return { mailbox: updated }
  },
)

const initiateMailboxOAuth = defineAction(
  app,
  {
    effect: 'write',
    description: 'Initiates InboxKit Google Client-ID allowlisting or Microsoft consent and stores OAuth refresh credentials for direct HTTPS transport.',
    input: {
      mailbox: f.string({ required: true, maxLength: 100, label: 'Mailbox ID' }),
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
    let initiatedViaInboxKit = false
    if (cfg?.inboxkitApiKey && cfg.inboxkitWorkspaceId) {
      const endpoint = mbx.provider === 'GOOGLE' ? `${cfg.inboxkitBaseUrl}/api/mailboxes/client-id-request/initiate` : `${cfg.inboxkitBaseUrl}/api/mailboxes/consent-request/initiate`
      const res = await ctx.http.fetch({
        method: 'POST',
        url: endpoint,
        headers: { Authorization: `Bearer ${cfg.inboxkitApiKey}`, 'X-Workspace-Id': cfg.inboxkitWorkspaceId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailboxId: mbx.inboxkitMailboxId ?? mbx.address, email: mbx.address, clientId: input.oauthClientId.trim() }),
      })
      if (res.status >= 400) throw new OpenBaseError(502, 'upstream_error', `InboxKit OAuth initiation failed with status ${res.status}.`)
      initiatedViaInboxKit = true
    }
    const oauthStatus = input.oauthRefreshToken?.trim() ? 'connected' : 'initiated'
    const updated = await ctx.db.collection('mailboxes').update(mbx.id, {
      oauthStatus,
      lastError: null,
      oauthClientId: input.oauthClientId.trim(),
      ...(input.oauthClientSecret != null ? { oauthClientSecret: input.oauthClientSecret.trim() } : {}),
      ...(input.oauthRefreshToken != null ? { oauthRefreshToken: input.oauthRefreshToken.trim() } : {}),
      ...(input.oauthTenantId != null ? { oauthTenantId: input.oauthTenantId.trim() } : {}),
    })
    if (oauthStatus === 'connected') await armReplies(ctx)
    return { mailboxId: updated.id, oauthStatus: updated.oauthStatus, initiatedViaInboxKit }
  },
)

const setAutopilot = defineAction(
  app,
  {
    effect: 'write',
    title: 'Switch automatic sending',
    description:
      'Switches automatic sending on or off for the workspace. While on, Outreach drafts due sequence steps, waits for their approval in Pipeline and sends them inside each market\'s business hours, spread over the day and across mailboxes.',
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
    description: 'Creates a multi-step 1:1 outreach sequence bound to a Playbooks market and messaging angle, with the hours and days it sends in the market\'s time zone.',
    input: {
      name: f.string({ required: true, maxLength: 160, label: 'Sequence name' }),
      market: f.string({ required: true, maxLength: 300, label: 'Market ref (market@1)' }),
      message: f.string({ maxLength: 300, label: 'Messaging angle ref (message@1)' }),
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
    description: 'Changes the hours and weekdays a sequence sends in, in its market\'s time zone; it also reads the market\'s time zone, language and postal address again.',
    input: {
      sequence: f.string({ required: true, maxLength: 100, label: 'Sequence' }),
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
    description: 'Checks suppression and market contact regime, selects the mailbox with the most room (the lead owner\'s first), and enrolls one lead into a sequence; its first email is due at once.',
    input: {
      sequence: f.string({ required: true, maxLength: 100, label: 'Sequence ID' }),
      leadRef: f.string({ required: true, maxLength: 300, label: 'Lead ref (lead@1)' }),
      mailbox: f.string({ maxLength: 100, label: 'Explicit mailbox ID' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const seq = await ctx.db.collection('sequences').get(input.sequence)
    if (!seq) throw new OpenBaseError(404, 'not_found', 'Sequence not found.')
    if (seq.status !== 'active') throw new OpenBaseError(409, 'inactive_sequence', 'Cannot enroll leads into a paused or archived sequence.')
    const lead = leadInfo(await readRecord(ctx, input.leadRef))
    if (!lead) throw new OpenBaseError(404, 'not_found', 'Lead could not be read from Pipeline (lead@1).')
    const reason = await skipReason(ctx, lead, seq, await marketRules(ctx, seq), false)
    if (reason === 'no_email') throw new OpenBaseError(400, 'invalid_lead', 'Lead has no valid email address.')
    if (reason === 'suppressed') throw new OpenBaseError(409, 'suppressed', 'Lead is suppressed (global suppression list).')
    if (reason === 'consent_required') throw new OpenBaseError(409, 'consent_required', 'Target market requires explicit consent; cold opt-out enrollment is refused.')

    const [dup] = await ctx.db.collection('enrollments').list({ where: { sequence: seq.id, leadRef: lead.ref }, limit: 1 })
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
    const account = await readRecord(ctx, lead.account)
    const created = await insertEnrollment(ctx, seq, lead, mailbox.id, str(account?.website) || null)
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
    title: 'Enroll leads',
    description:
      'Enrolls many Pipeline leads into a sequence at once: the chosen leads, or every lead of the sequence\'s market. Skips suppressed leads, leads without consent where the market needs it, and anyone already enrolled or contacted; spreads the rest round-robin over the mailboxes with the most free capacity. A large market continues in the background.',
    input: {
      sequence: f.string({ required: true, maxLength: 100, label: 'Sequence' }),
      leads: f.json({ label: 'Lead refs (lead@1)', description: `Up to ${MAX_SELECTED_LEADS} lead references; leave out to enroll the whole market.` }),
      wholeMarket: f.boolean({ label: 'Every lead of the market' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const seq = await ctx.db.collection('sequences').get(input.sequence)
    if (!seq) throw new OpenBaseError(404, 'not_found', 'Sequence not found.')
    if (seq.status !== 'active') throw new OpenBaseError(409, 'inactive_sequence', 'Cannot enroll leads into a paused or archived sequence.')
    const refs = leadRefsOf(input.leads)
    if (refs.length > 0) {
      const totals = await enrollBatch(ctx, seq, await selectedLeads(ctx, refs))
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
    description: 'Lists the leads of a sequence\'s market that are not enrolled yet, by name, for picking several at once.',
    input: { sequence: f.string({ required: true, maxLength: 100, label: 'Sequence' }) },
  },
  async (input, ctx) => {
    const seq = await ctx.db.collection('sequences').get(input.sequence)
    if (!seq) throw new OpenBaseError(404, 'not_found', 'Sequence not found.')
    return { leads: await marketLeadChoices(ctx, seq) }
  },
)

const draftStep = defineAction(
  app,
  {
    effect: 'write',
    description: 'Writes the current step of one enrollment now (grounded in Playbooks, Brain and the company website, with postal address and opt-out line) and proposes it in Pipeline\'s approval queue.',
    input: { enrollment: f.string({ required: true, maxLength: 100, label: 'Enrollment ID' }) },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const enr = await ctx.db.collection('enrollments').get(input.enrollment)
    if (!enr) throw new OpenBaseError(404, 'not_found', 'Enrollment not found.')
    if (enr.status !== 'enrolled') throw new OpenBaseError(409, 'invalid_state', `Enrollment is currently ${enr.status}; only enrolled steps can be drafted.`)
    const res = await draftEnrollmentStep(ctx, enr)
    return res.outcome === 'blocked'
      ? { enrollment: res.enrollment, proposalStatus: 'blocked', proposalId: res.proposalId }
      : { enrollment: res.enrollment, proposalStatus: res.proposalStatus, proposalId: res.proposalId }
  },
)

const sendApprovedEmail = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Sends a drafted step now instead of at its next free slot, once Pipeline approved it (by a person or a trust policy). Still checks the mailbox\'s daily cap and the suppression list; a step that is not approved stays waiting.',
    input: { enrollment: f.string({ required: true, maxLength: 100, label: 'Enrollment ID' }) },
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
    description: 'Checks the inboxes of connected mailboxes for replies and bounces now instead of at the next regular check (every 12 minutes).',
    input: { mailbox: f.string({ maxLength: 100, label: 'Optional single mailbox ID' }) },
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
    description: 'Handles InboxKit InfraGuard health webhooks and unsubscribe callbacks that name the address.',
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
      await callContract(ctx, 'lead@1', 'suppress', { email, reason: 'unsubscribe', note: 'Unsubscribe callback' }, { idempotencyKey: safeKey(`unsub:${email}`) })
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
      return { ok: true, kind: 'inboxkit-events', quarantinedDomains, quarantinedMailboxes }
    }

    throw new OpenBaseError(404, 'unknown_target', 'Unknown webhook target.')
  },
)

const recordEnrollmentsView = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns sequences, active enrollments and send/reply history for a lead@1 or account@1 record extension surface.',
    input: { ref: f.string({ required: true, maxLength: 300, label: 'Contract record ref' }) },
  },
  async (input, ctx) => {
    const isAccount = input.ref.startsWith('account@1:')
    const [allEnrollments, allSequences, logs] = await Promise.all([
      ctx.db.collection('enrollments').list({ where: isAccount ? { accountRef: input.ref } : { leadRef: input.ref }, limit: 50 }),
      ctx.db.collection('sequences').list({ where: { status: 'active' }, limit: 50 }),
      isAccount ? Promise.resolve([]) : ctx.db.collection('sendLog').list({ where: { leadRef: input.ref }, limit: 50 }),
    ])
    const seqMap = new Map(allSequences.map((s) => [s.id, s.name]))
    return {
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
      })),
      activeSequences: allSequences.map((s) => ({ id: s.id, name: s.name, stepCount: s.stepCount })),
      logs: logs.map((l) => ({ id: l.id, direction: l.direction, kind: l.kind, subject: l.subject, excerpt: l.excerpt, createdAt: l.createdAt })),
    }
  },
)

const formChoices = defineAction(
  app,
  {
    effect: 'read',
    description: 'Lists the Playbooks markets and messaging angles and the Pipeline leads the forms offer, by name, so nobody types references.',
    input: {},
  },
  async (_input, ctx) => {
    const [markets, messages, leads] = await Promise.all([
      listRecords(ctx, 'market@1', { limit: 100 }),
      listRecords(ctx, 'message@1', { limit: 100 }),
      listRecords(ctx, 'lead@1', { limit: 100 }),
    ])
    return {
      markets: markets.items.filter((m) => typeof m.ref === 'string').map((m) => ({ value: String(m.ref), label: str(m.name) || str(m.code) || 'Market' })),
      messages: messages.items
        .filter((m) => typeof m.ref === 'string')
        .map((m) => ({ value: String(m.ref), label: str(m.name) || 'Angle', market: typeof m.market === 'string' ? m.market : null })),
      leads: leads.items
        .filter((l) => typeof l.ref === 'string' && l.suppressionState !== 'suppressed')
        .map((l) => ({ value: String(l.ref), label: [l.name, l.email].filter((v) => typeof v === 'string' && v).join(' · ') || 'Lead' })),
    }
  },
)

const poolOverview = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Overview of automatic sending: emails sent in the last 24 hours against today\'s capacity, the queue of due and waiting steps, each mailbox\'s health and warmup ramp, and recent replies and bounces.',
    input: {},
  },
  async (_input, ctx) => {
    return { ...(await buildOverview(ctx, new Date())), _widget: widget('poolHealth', {}) }
  },
)

const queueWarmEmail = defineAction(
  app,
  {
    effect: 'write',
    description: 'Queues a 1:1 warm workspace mailbox email for an opt-in, inbound or customer lead (never cold opt_out).',
    input: {
      leadRef: f.string({ required: true, maxLength: 300, label: 'Lead ref (lead@1)' }),
      subject: f.string({ required: true, maxLength: 300, label: 'Subject' }),
      body: f.text({ required: true, maxLength: 20_000, label: 'Plain-text body' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const leadRec = await readRecord(ctx, input.leadRef)
    if (!leadRec) throw new OpenBaseError(404, 'not_found', 'Lead could not be read from Pipeline (lead@1).')
    const recipientAddress = normalizeEmail(str(leadRec.email))
    const recipientName = (str(leadRec.name) || recipientAddress).trim()
    if (!recipientAddress.includes('@')) throw new OpenBaseError(400, 'invalid_lead', 'Lead has no valid email address.')
    if (leadRec.basis === 'opt_out') {
      throw new OpenBaseError(409, 'cold_basis_forbidden', 'Cold opt-out outreach must use isolated InboxKit mailboxes, never warm workspace mail.')
    }
    const supCheck = await callContract<{ suppressed: boolean }>(ctx, 'lead@1', 'checkSuppression', { email: recipientAddress })
    if (supCheck?.suppressed || leadRec.suppressionState === 'suppressed') throw new OpenBaseError(409, 'suppressed', 'Lead is globally suppressed.')
    const queued = await ctx.db.collection('warmMessages').insert({
      leadRef: input.leadRef,
      recipientAddress,
      recipientName,
      subject: input.subject.trim(),
      body: input.body.trim(),
      status: 'queued',
    })
    return { id: queued.id, status: queued.status }
  },
)

const resolveEscalation = defineAction(
  app,
  {
    effect: 'write',
    description: 'Answers an escalated prospect product question, contributes the verified answer to Company Brain (knowledge@1) and proposes a reply in Pipeline.',
    input: {
      escalationId: f.string({ required: true, label: 'Escalation ID' }),
      title: f.string({ required: true, maxLength: 200, label: 'Brain note title' }),
      answer: f.text({ required: true, maxLength: 4_000, label: 'Authoritative answer' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const esc = await ctx.db.collection('escalations').get(input.escalationId)
    if (!esc) throw new OpenBaseError(404, 'not_found', 'Escalation not found.')
    if (esc.status !== 'open') throw new OpenBaseError(409, 'already_resolved', 'Escalation is already resolved.')
    const contributed = await callContract<{ id?: string }>(
      ctx,
      'knowledge@1',
      'contribute',
      { source: { kind: 'manual_summary', ref: esc.leadRef }, title: input.title.trim(), content: `Question: ${esc.question}\n\nAnswer:\n${input.answer.trim()}`, explicit: true },
      { idempotencyKey: safeKey(`esc-kb:${esc.id}`) },
    )
    const proposed = await callContract<{ proposalId?: string; status?: string }>(
      ctx,
      'lead@1',
      'propose',
      {
        lead: esc.leadRef,
        channel: 'email',
        kind: 'escalation_reply',
        subject: `Re: ${input.title.trim()}`.slice(0, 280),
        body: input.answer.trim(),
        rationale: `Authoritative answer to escalated question: ${esc.question.slice(0, 200)}`,
      },
      { idempotencyKey: safeKey(`esc-prop:${esc.id}`) },
    )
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
  { on: { timer: true }, as: 'app', description: 'Runs automatic sending every few minutes while it is switched on: drafts due steps, checks approvals and sends inside business hours.' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const cfg = await workspaceConfig(ctx)
    if (!cfg?.autopilotEnabled) return
    const now = new Date()
    // Set first, so the chain goes on even when this run fails.
    await ctx.timers.set({ ...SEND_TIMER, at: new Date(now.getTime() + SEND_TICK_MS) })
    const summary = await runSendPass(ctx, now)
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
  { on: { schedule: 'hourly', minute: 7 }, as: 'app', description: 'Keeps automatic sending and reply checks running: restarts their timers if a run was lost.' },
  async (_event, ctx) => {
    const cfg = await workspaceConfig(ctx)
    const soon = new Date(Date.now() + 60_000)
    if (cfg?.autopilotEnabled) await ctx.timers.set({ ...SEND_TIMER, at: soon })
    if ((await ctx.db.collection('mailboxes').count({ oauthStatus: 'connected' })) > 0) await ctx.timers.set({ ...REPLY_TIMER, at: soon })
  },
)

const dailyPoolSync = defineTrigger(
  app,
  { on: { schedule: 'daily', at: '05:30' }, as: 'app', description: 'Refreshes warmup scores, DNS checks and mailboxes from InboxKit once a day, so the warmup ramp follows them.' },
  async (_event, ctx) => {
    const cfg = await workspaceConfig(ctx)
    if (cfg?.inboxkitApiKey && cfg.inboxkitWorkspaceId) await syncPool(ctx)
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

const deliverWarmEmail = defineTrigger(
  app,
  {
    on: { collection: 'warmMessages', event: 'created' },
    as: 'app',
    description: 'Delivers queued warm opt-in follow-up emails through the shared OpenBase workspace mailbox and logs the touch in Pipeline.',
  },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const warm = await ctx.db.collection('warmMessages').get(event.recordId)
    if (!warm || warm.status !== 'queued') return
    const supCheck = await callContract<{ suppressed: boolean }>(ctx, 'lead@1', 'checkSuppression', { email: warm.recipientAddress })
    if (supCheck?.suppressed) {
      await ctx.db.collection('warmMessages').update(warm.id, { blockReason: 'Suppressed before send.' })
      await ctx.db.collection('warmMessages').transition(warm.id, 'blockWarmMessage')
      return
    }
    const accounts = await ctx.mailboxes.accounts().catch(() => [])
    const senderAccount = accounts.find((a) => a.canSend)
    if (!senderAccount) {
      await ctx.db.collection('warmMessages').update(warm.id, { blockReason: 'Awaiting shared workspace mailbox attachment.' })
      return
    }
    const sent = await ctx.mailboxes.send({ account: senderAccount.id, to: [warm.recipientAddress], subject: warm.subject, text: warm.body, idempotencyKey: safeKey(`warm:${warm.id}`) })
    await ctx.db.collection('warmMessages').update(warm.id, { externalMessageId: sent.messageId })
    await ctx.db.collection('warmMessages').transition(warm.id, 'markWarmSent')
    await callContract(
      ctx,
      'lead@1',
      'touch',
      { lead: warm.leadRef, channel: 'email', direction: 'outbound', kind: 'sent', subject: warm.subject, summary: `Warm workspace email delivered (${senderAccount.primary}).`, externalId: sent.messageId },
      { idempotencyKey: safeKey(`warm-touch:${warm.id}`) },
    )
  },
)

const inboundWorkspaceMail = defineTrigger(
  app,
  { on: { mail: 'received' }, as: 'actor', description: 'Matches inbound replies arriving in workspace mailboxes against known warm leads and logs them into Pipeline.' },
  async (event, ctx) => {
    if (event.kind !== 'mail') return
    const mail = await ctx.mailboxes.read(event.mailbox, event.uid).catch(() => null)
    if (!mail) return
    const fromAddr = normalizeEmail(mail.from[0]?.address ?? '')
    if (!fromAddr.includes('@')) return
    const [warmMatch] = await ctx.db.collection('warmMessages').list({ where: { recipientAddress: fromAddr }, limit: 1 })
    if (!warmMatch) return
    await callContract(
      ctx,
      'lead@1',
      'touch',
      {
        lead: warmMatch.leadRef,
        channel: 'email',
        direction: 'inbound',
        kind: 'replied',
        subject: mail.subject || 'Re: Warm follow-up',
        summary: (mail.text || mail.subject || 'Inbound workspace reply').slice(0, 400),
        externalId: mail.messageId ?? `${event.mailbox}:${event.uid}`,
      },
      { idempotencyKey: safeKey(`warm-in:${event.mailbox}:${event.uid}`) },
    )
  },
)

const reconcileSuppressedLeads = defineTrigger(
  app,
  { on: { schedule: 'hourly' }, as: 'app', description: 'Polls lead@1 changes in Pipeline and immediately stops any active Outreach enrollments for suppressed or deleted leads.' },
  async (_event, ctx) => {
    const cfg = await workspaceConfig(ctx)
    const feed = await readChanges(ctx, 'lead@1', cfg?.leadSyncCursor ? { cursor: cfg.leadSyncCursor, limit: 200 } : { limit: 200 })
    if (!feed) return
    for (const row of feed.items) {
      const isSuppressed = Boolean(row.removed) || row.suppressionState === 'suppressed'
      if (!isSuppressed || typeof row.ref !== 'string') continue
      const open = await ctx.db.collection('enrollments').list({ where: { leadRef: row.ref, status: { in: ['enrolled', 'drafted'] } }, limit: 50 })
      for (const e of open) await ctx.db.collection('enrollments').transition(e.id, 'stopEnrollment', { data: { stopReason: 'Suppressed in Pipeline' } })
    }
    if (cfg && feed.cursor) await ctx.db.collection('providerConfig').update(cfg.id, { leadSyncCursor: feed.cursor })
  },
)

export const actions = {
  configureInboxKit,
  syncInboxKitPool,
  addMailboxes: addMailboxesAction,
  assignMailbox,
  initiateMailboxOAuth,
  setAutopilot,
  createSequence,
  setSendingHours,
  enrollLead,
  enrollLeads,
  enrollChoices,
  draftStep,
  sendApprovedEmail,
  pollReplies,
  handleWebhook,
  recordEnrollmentsView,
  poolOverview,
  formChoices,
  queueWarmEmail,
  resolveEscalation,
}

export const triggers = {
  autopilotTick,
  replyPollTick,
  pollOneMailbox,
  sendNowTick,
  continueBulkEnroll,
  autopilotWatchdog,
  dailyPoolSync,
  startWarmupRamp,
  reconcileSuppressedLeads,
  deliverWarmEmail,
  inboundWorkspaceMail,
}

export { errorText, providerOf }

export default createWorker(app, { actions, triggers })
