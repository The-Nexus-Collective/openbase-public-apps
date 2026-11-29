import { f } from '@openbase/app-sdk'
import { createWorker, defineAction, defineTrigger, OpenBaseError, widget, type AccessClient } from '@openbase/app-sdk/server'
import app, { MAILBOX_PROVIDERS, MODEL } from '../openbase.app'

const REQUIRED_ORIGINS: { origin: string; purpose: string }[] = [
  { origin: 'https://api.inboxkit.com', purpose: 'Sync InboxKit outbound domains, mailbox pools, warmup and InfraGuard status, and initiate mailbox OAuth.' },
  { origin: 'https://oauth2.googleapis.com', purpose: 'Exchange Google OAuth refresh tokens for short-lived Gmail send and read access tokens.' },
  { origin: 'https://gmail.googleapis.com', purpose: 'Send 1:1 emails and poll thread replies and bounces directly through Gmail REST API.' },
  { origin: 'https://login.microsoftonline.com', purpose: 'Exchange Microsoft Entra OAuth refresh tokens for short-lived Graph access tokens.' },
  { origin: 'https://graph.microsoft.com', purpose: 'Send 1:1 emails and poll thread replies and bounces directly through Microsoft Graph.' },
]

const DRAFT_SYSTEM = [
  'You write concise, plain-text 1:1 business emails grounded strictly in verified facts provided in the prompt.',
  'Sources provided: target market rules, messaging hypothesis and proof-backed claims, company knowledge excerpts, and prospect context.',
  'Never invent metrics, customer names, features, or personal observations not present in the provided context.',
  'Match the language of the target market. Keep the body conversational, clear, and under 120 words without markdown formatting or hype.',
  'Return strict JSON with keys: "subject" (short lowercase-style subject line), "body" (plain-text body without signature or unsubscribe footer), and "rationale" (one sentence explaining why this angle fits the recipient).',
].join('\n')

const CLASSIFY_REPLY_SYSTEM = [
  'Classify an inbound email response to an outbound message using principles of intent.',
  'Return strict JSON: { "classification": "positive_reply" | "replied" | "ooo" | "bounced" | "unsubscribed", "summary": string, "unansweredQuestion": string | null }.',
  'Use "unsubscribed" whenever the sender asks not to be contacted again; "bounced" for delivery failure notices; "ooo" for automatic absence replies; "positive_reply" when expressing interest, asking product questions, or proposing a conversation; otherwise "replied".',
  'Populate "unansweredQuestion" when the sender asks a specific factual, technical, security, or commercial question that requires an authoritative company answer; otherwise null.',
].join('\n')

async function requireOperatorOrAdmin(role: string, access: AccessClient): Promise<void> {
  if (role === 'admin') return
  const me = await access.me()
  if (me.roles.includes('operator')) return
  throw new OpenBaseError(403, 'forbidden', 'Only an outreach operator or workspace admin may perform this action.')
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

function safeKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_:./-]/g, '_').slice(0, 180)
}

function normalizeDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]!
    .split(':')[0]!
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

type RawFormatsBridge = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: string; result?: unknown }>
  changes: (
    format: string,
    options?: { cursor?: string; limit?: number },
  ) => Promise<{ items: Record<string, unknown>[]; cursor: string; more: boolean }>
}

async function callContract<T>(
  formats: unknown,
  format: string,
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<T | null> {
  const bridge = formats as RawFormatsBridge
  const res = await bridge.call(format, action, input, options)
  if (res.status === 'none') return null
  return (res.result ?? null) as T | null
}

async function readContractChanges(
  formats: unknown,
  format: string,
  options?: { cursor?: string; limit?: number },
): Promise<{ items: Record<string, unknown>[]; cursor: string; more: boolean } | null> {
  const bridge = formats as RawFormatsBridge
  return bridge.changes(format, options).catch(() => null)
}

function safeJsonParse<T>(raw: string): T | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  try {
    return JSON.parse(cleaned) as T
  } catch {
    return null
  }
}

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
    if (ctx.user.role !== 'admin') {
      throw new OpenBaseError(403, 'forbidden', 'Only a workspace admin may configure InboxKit credentials and external origins.')
    }
    const baseUrl = (input.inboxkitBaseUrl?.trim() || 'https://api.inboxkit.com/v1').replace(/\/+$/, '')

    const origins = await Promise.all(REQUIRED_ORIGINS.map((o) => ctx.http.origins.request(o)))

    const [existing] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
    let eventsHookUrl = existing?.eventsHookUrl ?? null
    let unsubscribeHookUrl = existing?.unsubscribeHookUrl ?? null

    if (!eventsHookUrl) {
      const created = await ctx.hooks.create({
        action: 'handleWebhook',
        target: 'inboxkit-events',
        name: 'InboxKit InfraGuard & Domain Events',
      })
      eventsHookUrl = created.url
    }
    if (!unsubscribeHookUrl) {
      const created = await ctx.hooks.create({
        action: 'handleWebhook',
        target: 'unsubscribe',
        name: 'RFC-8058 One-Click Unsubscribe',
      })
      unsubscribeHookUrl = created.url
    }

    const saved = existing
      ? await ctx.db.collection('providerConfig').update(existing.id, {
          inboxkitBaseUrl: baseUrl,
          inboxkitWorkspaceId: input.inboxkitWorkspaceId.trim(),
          inboxkitApiKey: input.inboxkitApiKey.trim(),
          eventsHookUrl,
          unsubscribeHookUrl,
        })
      : await ctx.db.collection('providerConfig').insert({
          scope: 'workspace',
          inboxkitBaseUrl: baseUrl,
          inboxkitWorkspaceId: input.inboxkitWorkspaceId.trim(),
          inboxkitApiKey: input.inboxkitApiKey.trim(),
          eventsHookUrl,
          unsubscribeHookUrl,
          leadSyncCursor: null,
        })

    return {
      configured: true,
      inboxkitBaseUrl: saved.inboxkitBaseUrl,
      eventsHookUrl,
      unsubscribeHookUrl,
      origins: origins.map((o) => ({ origin: o.origin, status: o.status })),
    }
  },
)

type InboxKitDomainRow = {
  id?: string
  domain?: string
  hostname?: string
  provider?: string
  forwardingUrl?: string
  spf?: boolean
  dkim?: boolean
  dmarc?: boolean
  healthScore?: number
  status?: string
}

type InboxKitMailboxRow = {
  id?: string
  email?: string
  address?: string
  name?: string
  firstName?: string
  lastName?: string
  domain?: string
  provider?: string
  warmupScore?: number
  dailyLimit?: number
  status?: string
}

const syncInboxKitPool = defineAction(
  app,
  {
    effect: 'write',
    description: 'Synchronizes outbound domains, DNS verification, warmup scores and Google/Microsoft/Azure mailboxes from InboxKit REST API.',
    input: {},
  },
  async (_input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const [cfg] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
    if (!cfg?.inboxkitApiKey || !cfg.inboxkitWorkspaceId) {
      throw new OpenBaseError(400, 'not_configured', 'Configure InboxKit API key and workspace ID first.')
    }
    const headers = {
      Authorization: `Bearer ${cfg.inboxkitApiKey}`,
      'X-Workspace-Id': cfg.inboxkitWorkspaceId,
      Accept: 'application/json',
    }

    const [domRes, mbxRes] = await Promise.all([
      ctx.http.fetch({ method: 'GET', url: `${cfg.inboxkitBaseUrl}/api/domains`, headers }),
      ctx.http.fetch({ method: 'GET', url: `${cfg.inboxkitBaseUrl}/api/mailboxes/list`, headers }),
    ])
    if (domRes.status >= 400) {
      throw new OpenBaseError(502, 'upstream_error', `InboxKit domains sync failed with status ${domRes.status}.`)
    }
    if (mbxRes.status >= 400) {
      throw new OpenBaseError(502, 'upstream_error', `InboxKit mailboxes sync failed with status ${mbxRes.status}.`)
    }

    const domJson = safeJsonParse<{ data?: InboxKitDomainRow[]; domains?: InboxKitDomainRow[] } | InboxKitDomainRow[]>(domRes.body)
    const rawDomains = Array.isArray(domJson) ? domJson : (domJson?.data ?? domJson?.domains ?? [])
    const domainByHost = new Map<string, string>()

    for (const row of rawDomains) {
      const hostname = normalizeDomain(row.domain ?? row.hostname ?? '')
      if (!hostname) continue
      const providerUpper = (row.provider ?? 'GOOGLE').toUpperCase()
      const provider: (typeof MAILBOX_PROVIDERS)[number] =
        providerUpper === 'MICROSOFT' ? 'MICROSOFT' : providerUpper === 'AZURE' ? 'AZURE' : 'GOOGLE'
      const spfPassed = Boolean(row.spf ?? true)
      const dkimPassed = Boolean(row.dkim ?? true)
      const dmarcPassed = Boolean(row.dmarc ?? true)
      const healthScore = typeof row.healthScore === 'number' ? row.healthScore : 95

      const [existing] = await ctx.db.collection('domains').list({ where: { hostname }, limit: 1 })
      const dom = existing
        ? await ctx.db.collection('domains').update(existing.id, {
            inboxkitDomainId: row.id ?? existing.inboxkitDomainId ?? null,
            provider,
            forwardingUrl: row.forwardingUrl ?? existing.forwardingUrl ?? null,
            spfPassed,
            dkimPassed,
            dmarcPassed,
            healthScore,
          })
        : await ctx.db.collection('domains').insert({
            hostname,
            inboxkitDomainId: row.id ?? null,
            provider,
            forwardingUrl: row.forwardingUrl ?? null,
            spfPassed,
            dkimPassed,
            dmarcPassed,
            healthScore,
            quarantineReason: null,
            status: 'provisioning',
          })

      if (healthScore < 50 && dom.status !== 'quarantined') {
        await ctx.db.collection('domains').update(dom.id, { quarantineReason: `InfraGuard health score dropped to ${healthScore}` })
        await ctx.db.collection('domains').transition(dom.id, 'quarantineDomain')
      } else if (spfPassed && dkimPassed && dmarcPassed && healthScore >= 80 && (dom.status === 'provisioning' || dom.status === 'warming')) {
        await ctx.db.collection('domains').transition(dom.id, 'activateDomain')
      } else if (dom.status === 'provisioning') {
        await ctx.db.collection('domains').transition(dom.id, 'startDomainWarmup')
      }
      domainByHost.set(hostname, dom.id)
    }

    const mbxJson = safeJsonParse<{ data?: InboxKitMailboxRow[]; mailboxes?: InboxKitMailboxRow[] } | InboxKitMailboxRow[]>(mbxRes.body)
    const rawMailboxes = Array.isArray(mbxJson) ? mbxJson : (mbxJson?.data ?? mbxJson?.mailboxes ?? [])
    let syncedMailboxes = 0

    for (const row of rawMailboxes) {
      const address = normalizeEmail(row.email ?? row.address ?? '')
      if (!address.includes('@')) continue
      const host = normalizeDomain(row.domain ?? address.split('@')[1] ?? '')
      let domainId = domainByHost.get(host)
      if (!domainId) {
        const [existingDom] = await ctx.db.collection('domains').list({ where: { hostname: host }, limit: 1 })
        if (existingDom) {
          domainId = existingDom.id
        } else {
          const createdDom = await ctx.db.collection('domains').insert({
            hostname: host,
            provider: 'GOOGLE',
            spfPassed: true,
            dkimPassed: true,
            dmarcPassed: true,
            healthScore: 95,
            status: 'provisioning',
          })
          await ctx.db.collection('domains').transition(createdDom.id, 'activateDomain')
          domainId = createdDom.id
        }
        domainByHost.set(host, domainId)
      }

      const providerUpper = (row.provider ?? 'GOOGLE').toUpperCase()
      const provider: (typeof MAILBOX_PROVIDERS)[number] =
        providerUpper === 'MICROSOFT' ? 'MICROSOFT' : providerUpper === 'AZURE' ? 'AZURE' : 'GOOGLE'
      const warmupScore = typeof row.warmupScore === 'number' ? row.warmupScore : 90
      const senderName = (row.name ?? [row.firstName, row.lastName].filter(Boolean).join(' ')).trim() || address.split('@')[0]!
      const dailySendCap = typeof row.dailyLimit === 'number' ? Math.min(200, Math.max(1, row.dailyLimit)) : warmupScore >= 80 ? 35 : 15

      const [existingMbx] = await ctx.db.collection('mailboxes').list({ where: { address }, limit: 1 })
      const mbx = existingMbx
        ? await ctx.db.collection('mailboxes').update(existingMbx.id, {
            inboxkitMailboxId: row.id ?? existingMbx.inboxkitMailboxId ?? null,
            provider,
            warmupScore,
            senderName: existingMbx.senderName || senderName,
          })
        : await ctx.db.collection('mailboxes').insert({
            address,
            senderName,
            domain: domainId,
            owner: null,
            provider,
            inboxkitMailboxId: row.id ?? null,
            dailySendCap,
            warmupScore,
            signature: null,
            oauthStatus: 'unconfigured',
            oauthClientId: null,
            oauthClientSecret: null,
            oauthRefreshToken: null,
            oauthTenantId: null,
            lastHistoryCursor: null,
            quarantineReason: null,
            status: 'warming',
          })

      if (warmupScore >= 80 && mbx.status === 'warming' && row.status !== 'warming') {
        await ctx.db.collection('mailboxes').transition(mbx.id, 'activateMailbox')
      }
      syncedMailboxes++
    }

    return { syncedDomains: domainByHost.size, syncedMailboxes }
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
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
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
    if (ctx.user.role !== 'admin') {
      throw new OpenBaseError(403, 'forbidden', 'Only a workspace admin may initiate mailbox OAuth or store OAuth tokens.')
    }
    const mbx = await ctx.db.collection('mailboxes').get(input.mailbox)
    if (!mbx) throw new OpenBaseError(404, 'not_found', 'Mailbox not found.')
    const [cfg] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })

    let initiatedViaInboxKit = false
    if (cfg?.inboxkitApiKey && cfg.inboxkitWorkspaceId) {
      const endpoint =
        mbx.provider === 'GOOGLE'
          ? `${cfg.inboxkitBaseUrl}/api/mailboxes/client-id-request/initiate`
          : `${cfg.inboxkitBaseUrl}/api/mailboxes/consent-request/initiate`
      const res = await ctx.http.fetch({
        method: 'POST',
        url: endpoint,
        headers: {
          Authorization: `Bearer ${cfg.inboxkitApiKey}`,
          'X-Workspace-Id': cfg.inboxkitWorkspaceId,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mailboxId: mbx.inboxkitMailboxId ?? mbx.address,
          email: mbx.address,
          clientId: input.oauthClientId.trim(),
        }),
      })
      if (res.status >= 400) {
        throw new OpenBaseError(502, 'upstream_error', `InboxKit OAuth initiation failed with status ${res.status}.`)
      }
      initiatedViaInboxKit = true
    }

    const oauthStatus = input.oauthRefreshToken?.trim() ? 'connected' : 'initiated'
    const updated = await ctx.db.collection('mailboxes').update(mbx.id, {
      oauthStatus,
      oauthClientId: input.oauthClientId.trim(),
      ...(input.oauthClientSecret != null ? { oauthClientSecret: input.oauthClientSecret.trim() } : {}),
      ...(input.oauthRefreshToken != null ? { oauthRefreshToken: input.oauthRefreshToken.trim() } : {}),
      ...(input.oauthTenantId != null ? { oauthTenantId: input.oauthTenantId.trim() } : {}),
    })

    return { mailboxId: updated.id, oauthStatus: updated.oauthStatus, initiatedViaInboxKit }
  },
)

const createSequence = defineAction(
  app,
  {
    effect: 'write',
    description: 'Creates a multi-step 1:1 outreach sequence bound to a Playbooks market and messaging angle.',
    input: {
      name: f.string({ required: true, maxLength: 160, label: 'Sequence name' }),
      market: f.string({ required: true, maxLength: 300, label: 'Market ref (market@1)' }),
      message: f.string({ maxLength: 300, label: 'Messaging angle ref (message@1)' }),
      stepCount: f.number({ integer: true, min: 1, max: 6, label: 'Steps' }),
      stepGapDays: f.number({ integer: true, min: 1, max: 30, label: 'Business days between steps' }),
      stepBriefs: f.text({ required: true, maxLength: 6_000, label: 'Step instructions' }),
      proposalKind: f.string({ maxLength: 80, label: 'Pipeline policy kind' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const marketRec = (await ctx.formats.get(input.market)) as Record<string, unknown> | null
    if (!marketRec) {
      throw new OpenBaseError(400, 'invalid_market', 'Market reference could not be read from Playbooks (market@1).')
    }
    if (marketRec.contactBasis === 'opt_out' && (!marketRec.postalAddress || String(marketRec.postalAddress).trim().length < 8)) {
      throw new OpenBaseError(400, 'compliance_error', 'Opt-out outbound markets must carry a physical postal address in Playbooks before sequences run.')
    }
    const created = await ctx.db.collection('sequences').insert({
      name: input.name.trim(),
      market: input.market,
      message: input.message ?? null,
      stepCount: input.stepCount ?? 3,
      stepGapDays: input.stepGapDays ?? 3,
      stepBriefs: input.stepBriefs.trim(),
      proposalKind: input.proposalKind?.trim() || 'cold_step_1',
      status: 'active',
    })
    return { sequence: created }
  },
)

const enrollLead = defineAction(
  app,
  {
    effect: 'write',
    description: 'Checks suppression and market contact regime, selects a healthy mailbox from the AM pool, and enrolls a lead into a sequence.',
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

    const leadRec = (await ctx.formats.get(input.leadRef)) as Record<string, unknown> | null
    if (!leadRec) throw new OpenBaseError(404, 'not_found', 'Lead could not be read from Pipeline (lead@1).')

    const recipientAddress = normalizeEmail(String(leadRec.email ?? ''))
    const recipientName = String(leadRec.name ?? recipientAddress.split('@')[0]!)
    if (!recipientAddress.includes('@')) throw new OpenBaseError(400, 'invalid_lead', 'Lead has no valid email address.')

    const supCheck = await callContract<{ suppressed: boolean; reason?: string | null }>(
      ctx.formats,
      'lead@1',
      'checkSuppression',
      { email: recipientAddress },
    )
    if (supCheck?.suppressed || leadRec.suppressionState === 'suppressed') {
      throw new OpenBaseError(409, 'suppressed', `Lead is suppressed (${supCheck?.reason ?? 'global suppression list'}).`)
    }

    const marketRec = (await ctx.formats.get(seq.market)) as Record<string, unknown> | null
    if (marketRec?.contactBasis === 'consent_required' && leadRec.basis === 'opt_out') {
      throw new OpenBaseError(409, 'consent_required', 'Target market requires explicit consent; cold opt-out enrollment is refused.')
    }

    const [dup] = await ctx.db.collection('enrollments').list({ where: { sequence: seq.id, leadRef: input.leadRef }, limit: 1 })
    if (dup) return { enrollment: dup, created: false }

    let chosenMailbox = input.mailbox ? await ctx.db.collection('mailboxes').get(input.mailbox) : null
    if (!chosenMailbox) {
      const activePool = await ctx.db.collection('mailboxes').list({ where: { status: 'active' }, limit: 100 })
      const leadOwner = typeof leadRec.owner === 'string' ? leadRec.owner : null
      const ownerBoxes = leadOwner ? activePool.filter((m) => m.owner === leadOwner) : []
      const candidates = ownerBoxes.length > 0 ? ownerBoxes : activePool
      if (candidates.length === 0) {
        throw new OpenBaseError(409, 'no_active_mailbox', 'No active, warmed mailbox is available in the InboxKit pool.')
      }
      const todayPrefix = new Date().toISOString().slice(0, 10)
      const recentSends = await ctx.db.collection('sendLog').list({ where: { direction: 'outbound' }, limit: 1_000 })
      const loadByBox = new Map<string, number>()
      for (const s of recentSends) {
        if (s.createdAt.startsWith(todayPrefix)) {
          loadByBox.set(s.mailbox, (loadByBox.get(s.mailbox) ?? 0) + 1)
        }
      }
      chosenMailbox =
        candidates
          .filter((m) => (loadByBox.get(m.id) ?? 0) < m.dailySendCap)
          .sort((a, b) => (loadByBox.get(a.id) ?? 0) - (loadByBox.get(b.id) ?? 0))[0] ?? null
      if (!chosenMailbox) {
        throw new OpenBaseError(429, 'daily_cap_reached', 'Every active mailbox in the pool has reached its daily send cap.')
      }
    }
    if (chosenMailbox.status !== 'active') {
      throw new OpenBaseError(409, 'mailbox_not_active', `Mailbox ${chosenMailbox.address} is ${chosenMailbox.status} and cannot take enrollments.`)
    }

    const accountRef = typeof leadRec.account === 'string' ? leadRec.account : null
    let companyWebsite: string | null = null
    if (accountRef) {
      const accRec = (await ctx.formats.get(accountRef)) as Record<string, unknown> | null
      if (typeof accRec?.website === 'string') companyWebsite = accRec.website
    }

    const created = await ctx.db.collection('enrollments').insert({
      sequence: seq.id,
      leadRef: input.leadRef,
      accountRef,
      recipientAddress,
      recipientName,
      companyWebsite,
      mailbox: chosenMailbox.id,
      currentStep: 1,
      lastProposalId: null,
      lastSubject: null,
      lastBody: null,
      threadExternalId: null,
      stopReason: null,
      status: 'enrolled',
    })
    return { enrollment: created, created: true }
  },
)

const draftStep = defineAction(
  app,
  {
    effect: 'write',
    description: 'Researches the prospect account, grounds claims in Playbooks and Brain, drafts a 1:1 email with CAN-SPAM footer and proposes it to Pipeline.',
    input: {
      enrollment: f.string({ required: true, maxLength: 100, label: 'Enrollment ID' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const enr = await ctx.db.collection('enrollments').get(input.enrollment)
    if (!enr) throw new OpenBaseError(404, 'not_found', 'Enrollment not found.')
    if (enr.status !== 'enrolled') {
      throw new OpenBaseError(409, 'invalid_state', `Enrollment is currently ${enr.status}; only enrolled steps can be drafted.`)
    }

    const [seq, mbx, cfgList] = await Promise.all([
      ctx.db.collection('sequences').get(enr.sequence),
      ctx.db.collection('mailboxes').get(enr.mailbox),
      ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 }),
    ])
    if (!seq || !mbx) throw new OpenBaseError(404, 'not_found', 'Sequence or mailbox missing.')

    const [leadRec, marketRec, messageRec, accountRec] = await Promise.all([
      ctx.formats.get(enr.leadRef) as Promise<Record<string, unknown> | null>,
      ctx.formats.get(seq.market) as Promise<Record<string, unknown> | null>,
      seq.message ? (ctx.formats.get(seq.message) as Promise<Record<string, unknown> | null>) : Promise.resolve(null),
      enr.accountRef ? (ctx.formats.get(enr.accountRef) as Promise<Record<string, unknown> | null>) : Promise.resolve(null),
    ])

    let webExcerpt = ''
    const siteUrl = enr.companyWebsite || (typeof accountRec?.website === 'string' ? accountRec.website : '')
    if (siteUrl.startsWith('http')) {
      const page = await ctx.web.read({ url: siteUrl }).catch(() => null)
      if (page?.markdown) webExcerpt = page.markdown.slice(0, 1_200)
    }

    let knowledgeExcerpts = ''
    const searchQuery = String(messageRec?.name ?? marketRec?.product ?? seq.name).slice(0, 200)
    if (searchQuery) {
      const kb = await callContract<{ hits?: { title: string; excerpt?: string }[] }>(
        ctx.formats,
        'knowledge@1',
        'search',
        { query: searchQuery, limit: 3 },
      ).catch(() => null)
      if (kb?.hits?.length) {
        knowledgeExcerpts = kb.hits.map((h) => `- ${h.title}: ${h.excerpt ?? ''}`).join('\n')
      }
    }

    const prompt = [
      `Step: ${enr.currentStep} of ${seq.stepCount}`,
      `Step brief: ${seq.stepBriefs}`,
      `Target market: ${String(marketRec?.name ?? '')} (language: ${String(marketRec?.language ?? 'en')})`,
      messageRec
        ? `Messaging hypothesis: ${String(messageRec.hypothesis ?? '')}\nProof-backed claims: ${String(messageRec.claims ?? '')}\nAvoid phrases: ${String(messageRec.avoidPhrases ?? '')}`
        : '',
      knowledgeExcerpts ? `Verified product & company knowledge:\n${knowledgeExcerpts}` : '',
      `Recipient: ${enr.recipientName}${leadRec?.jobTitle ? ` (${String(leadRec.jobTitle)})` : ''}`,
      accountRec ? `Account: ${String(accountRec.name ?? '')} (${String(accountRec.domain ?? '')}) — ${String(accountRec.summary ?? '')}` : '',
      webExcerpt ? `Company website excerpt:\n${webExcerpt}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')

    const aiRes = await ctx.ai.text({
      model: MODEL,
      system: DRAFT_SYSTEM,
      prompt,
      output: 'json',
      temperature: 0.2,
      maxTokens: 900,
    })

    const parsed = safeJsonParse<{ subject?: string; body?: string; rationale?: string }>(aiRes.text)
    const subject = (parsed?.subject?.trim() || `${seq.name} — step ${enr.currentStep}`).slice(0, 280)
    const coreBody = (parsed?.body?.trim() || aiRes.text.trim()).slice(0, 15_000)
    const rationale = (parsed?.rationale?.trim() || `Step ${enr.currentStep} of ${seq.name}`).slice(0, 900)

    const perLeadHook = await ctx.hooks.create({
      action: 'handleWebhook',
      target: `unsubscribe:${enr.recipientAddress}`,
      name: `Unsubscribe ${enr.recipientAddress}`.slice(0, 80),
    })
    const unsubUrl = perLeadHook.url || cfgList[0]?.unsubscribeHookUrl || ''
    const postal = String(marketRec?.postalAddress ?? '').trim()

    const footerParts = [
      mbx.signature?.trim() || mbx.senderName,
      postal ? `Postal address: ${postal}` : '',
      unsubUrl ? `Unsubscribe: ${unsubUrl}` : '',
    ].filter(Boolean)
    const fullBody = `${coreBody}\n\n--\n${footerParts.join('\n')}`

    const proposed = await callContract<{ proposalId: string; status: string; reason?: string | null }>(
      ctx.formats,
      'lead@1',
      'propose',
      {
        lead: enr.leadRef,
        channel: 'email',
        kind: seq.proposalKind,
        subject,
        body: fullBody,
        rationale,
        senderAddress: mbx.address,
        ...(seq.message ? { message: seq.message } : {}),
      },
      { idempotencyKey: `draft:${enr.id}:step:${enr.currentStep}` },
    )
    if (!proposed) throw new OpenBaseError(502, 'pipeline_unavailable', 'Pipeline holder did not return a proposal.')

    if (proposed.status === 'blocked') {
      await ctx.db.collection('enrollments').update(enr.id, { stopReason: proposed.reason ?? 'Blocked by Pipeline policy' })
      const stopped = await ctx.db.collection('enrollments').transition(enr.id, 'stopEnrollment')
      return { enrollment: stopped, proposalStatus: 'blocked', proposalId: proposed.proposalId }
    }

    await ctx.db.collection('enrollments').update(enr.id, {
      lastProposalId: proposed.proposalId,
      lastSubject: subject,
      lastBody: fullBody,
    })
    const drafted = await ctx.db.collection('enrollments').transition(enr.id, 'markDrafted')
    return { enrollment: drafted, proposalStatus: proposed.status, proposalId: proposed.proposalId, unsubscribeUrl: unsubUrl }
  },
)

async function fetchProviderAccessToken(
  ctx: Parameters<typeof configureInboxKit>[1],
  mbx: {
    provider: 'GOOGLE' | 'MICROSOFT' | 'AZURE'
    oauthClientId?: string | null
    oauthClientSecret?: string | null
    oauthRefreshToken?: string | null
    oauthTenantId?: string | null
  },
): Promise<string> {
  if (!mbx.oauthClientId || !mbx.oauthRefreshToken) {
    throw new OpenBaseError(400, 'oauth_not_connected', 'Mailbox OAuth refresh credentials are not connected yet.')
  }
  if (mbx.provider === 'GOOGLE') {
    const body = new URLSearchParams({
      client_id: mbx.oauthClientId,
      client_secret: mbx.oauthClientSecret ?? '',
      refresh_token: mbx.oauthRefreshToken,
      grant_type: 'refresh_token',
    }).toString()
    const res = await ctx.http.fetch({
      method: 'POST',
      url: 'https://oauth2.googleapis.com/token',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })
    const data = safeJsonParse<{ access_token?: string }>(res.body)
    if (res.status >= 400 || !data?.access_token) {
      throw new OpenBaseError(502, 'oauth_refresh_failed', `Google OAuth token exchange failed (${res.status}).`)
    }
    return data.access_token
  }

  const tenant = mbx.oauthTenantId?.trim() || 'common'
  const body = new URLSearchParams({
    client_id: mbx.oauthClientId,
    ...(mbx.oauthClientSecret ? { client_secret: mbx.oauthClientSecret } : {}),
    refresh_token: mbx.oauthRefreshToken,
    grant_type: 'refresh_token',
    scope: 'https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/Mail.ReadWrite offline_access',
  }).toString()
  const res = await ctx.http.fetch({
    method: 'POST',
    url: `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  const data = safeJsonParse<{ access_token?: string }>(res.body)
  if (res.status >= 400 || !data?.access_token) {
    throw new OpenBaseError(502, 'oauth_refresh_failed', `Microsoft Entra OAuth token exchange failed (${res.status}).`)
  }
  return data.access_token
}

const sendApprovedEmail = defineAction(
  app,
  {
    effect: 'write',
    description: 'Sends an approved 1:1 draft directly via Gmail REST API or Microsoft Graph with RFC-8058 One-Click Unsubscribe headers, enforcing daily mailbox caps and final suppression checks.',
    input: {
      enrollment: f.string({ required: true, maxLength: 100, label: 'Enrollment ID' }),
      subject: f.string({ maxLength: 300, label: 'Approved subject override' }),
      body: f.text({ maxLength: 20_000, label: 'Approved body override' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const enr = await ctx.db.collection('enrollments').get(input.enrollment)
    if (!enr) throw new OpenBaseError(404, 'not_found', 'Enrollment not found.')
    if (enr.status !== 'drafted') {
      throw new OpenBaseError(409, 'invalid_state', `Enrollment must be in drafted state before sending (currently ${enr.status}).`)
    }

    const [seq, mbx] = await Promise.all([
      ctx.db.collection('sequences').get(enr.sequence),
      ctx.db.collection('mailboxes').get(enr.mailbox),
    ])
    if (!seq || !mbx) throw new OpenBaseError(404, 'not_found', 'Sequence or mailbox not found.')
    if (mbx.status !== 'active') {
      throw new OpenBaseError(409, 'mailbox_quarantined', `Mailbox ${mbx.address} is ${mbx.status}; sending halted.`)
    }

    const supCheck = await callContract<{ suppressed: boolean; reason?: string | null }>(
      ctx.formats,
      'lead@1',
      'checkSuppression',
      { email: enr.recipientAddress },
    )
    if (supCheck?.suppressed) {
      await ctx.db.collection('enrollments').update(enr.id, { stopReason: `Suppressed before send: ${supCheck.reason ?? 'suppressed'}` })
      const stopped = await ctx.db.collection('enrollments').transition(enr.id, 'stopEnrollment')
      return { sent: false, enrollment: stopped }
    }

    const todayPrefix = new Date().toISOString().slice(0, 10)
    const boxSends = await ctx.db.collection('sendLog').list({ where: { mailbox: mbx.id, direction: 'outbound' }, limit: 500 })
    const sentToday = boxSends.filter((s) => s.createdAt.startsWith(todayPrefix)).length
    if (sentToday >= mbx.dailySendCap) {
      throw new OpenBaseError(429, 'daily_cap_reached', `Mailbox ${mbx.address} has reached its daily cap of ${mbx.dailySendCap}.`)
    }

    const subject = input.subject?.trim() || enr.lastSubject || seq.name
    const body = input.body?.trim() || enr.lastBody || ''
    if (!body) throw new OpenBaseError(400, 'empty_body', 'Draft body is empty.')

    const unsubHooks = await ctx.hooks.list({ target: `unsubscribe:${enr.recipientAddress}` })
    const unsubUrl =
      unsubHooks[0]?.id
        ? (await ctx.hooks.create({ action: 'handleWebhook', target: `unsubscribe:${enr.recipientAddress}`, name: `Unsubscribe ${enr.recipientAddress}`.slice(0, 80) })).url
        : (await ctx.hooks.create({ action: 'handleWebhook', target: `unsubscribe:${enr.recipientAddress}`, name: `Unsubscribe ${enr.recipientAddress}`.slice(0, 80) })).url

    const accessToken = await fetchProviderAccessToken(ctx, mbx)
    let externalMessageId = `msg_${Date.now()}`
    let threadId = enr.threadExternalId ?? ''

    if (mbx.provider === 'GOOGLE') {
      const rfc2822 = [
        `From: "${mbx.senderName.replace(/"/g, '')}" <${mbx.address}>`,
        `To: "${enr.recipientName.replace(/"/g, '')}" <${enr.recipientAddress}>`,
        `Subject: ${subject}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset="UTF-8"',
        `List-Unsubscribe: <${unsubUrl}>`,
        'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
        '',
        body,
      ].join('\r\n')

      const sendRes = await ctx.http.fetch({
        method: 'POST',
        url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          raw: toBase64Url(rfc2822),
          ...(enr.threadExternalId ? { threadId: enr.threadExternalId } : {}),
        }),
      })
      if (sendRes.status >= 400) {
        throw new OpenBaseError(502, 'send_failed', `Gmail API send failed (${sendRes.status}).`)
      }
      const gmailData = safeJsonParse<{ id?: string; threadId?: string }>(sendRes.body)
      externalMessageId = gmailData?.id ?? externalMessageId
      threadId = gmailData?.threadId ?? threadId
    } else {
      const graphRes = await ctx.http.fetch({
        method: 'POST',
        url: 'https://graph.microsoft.com/v1.0/me/sendMail',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            subject,
            body: { contentType: 'Text', content: body },
            toRecipients: [{ emailAddress: { name: enr.recipientName, address: enr.recipientAddress } }],
            internetMessageHeaders: [
              { name: 'List-Unsubscribe', value: `<${unsubUrl}>` },
              { name: 'List-Unsubscribe-Post', value: 'List-Unsubscribe=One-Click' },
            ],
          },
          saveToSentItems: true,
        }),
      })
      if (graphRes.status >= 400) {
        throw new OpenBaseError(502, 'send_failed', `Microsoft Graph sendMail failed (${graphRes.status}).`)
      }
    }

    await ctx.db.collection('sendLog').insert({
      mailbox: mbx.id,
      enrollment: enr.id,
      leadRef: enr.leadRef,
      recipientAddress: enr.recipientAddress,
      direction: 'outbound',
      kind: 'sent',
      units: 1,
      subject,
      externalMessageId,
      threadId: threadId || null,
      excerpt: body.slice(0, 500),
    })

    const sentLogsForEnrollment = await ctx.db.collection('sendLog').list({
      where: { enrollment: enr.id, direction: 'outbound' },
      limit: 20,
    })
    const completedSteps = sentLogsForEnrollment.length

    await callContract(
      ctx.formats,
      'lead@1',
      'touch',
      {
        lead: enr.leadRef,
        channel: 'email',
        direction: 'outbound',
        kind: 'sent',
        subject,
        summary: `Sent step ${completedSteps} from ${mbx.address}`,
        externalId: externalMessageId,
        ...(seq.message ? { message: seq.message } : {}),
      },
      { idempotencyKey: `sent:${enr.id}:${completedSteps}` },
    )

    if (seq.message) {
      await callContract(
        ctx.formats,
        'message@1',
        'recordOutcome',
        {
          message: seq.message,
          channel: 'email',
          kind: 'sent',
          note: `Step ${completedSteps} via ${mbx.address}`,
        },
        { idempotencyKey: `outcome-sent:${enr.id}:${completedSteps}` },
      ).catch(() => null)
    }

    if (completedSteps >= seq.stepCount) {
      await ctx.db.collection('enrollments').update(enr.id, { threadExternalId: threadId || null })
      const completed = await ctx.db.collection('enrollments').transition(enr.id, 'completeEnrollment')
      return { sent: true, externalMessageId, threadId, enrollment: completed }
    }

    const nextStep = Math.min(seq.stepCount, sentLogsForEnrollment.concat([sentLogsForEnrollment[0]!]).length)
    await ctx.db.collection('enrollments').update(enr.id, {
      currentStep: nextStep,
      threadExternalId: threadId || null,
    })
    const advanced = await ctx.db.collection('enrollments').transition(enr.id, 'advanceStep')
    return { sent: true, externalMessageId, threadId, enrollment: advanced }
  },
)

type NormalizedInbound = {
  id: string
  threadId?: string
  fromEmail: string
  subject: string
  snippet: string
}

const pollReplies = defineAction(
  app,
  {
    effect: 'write',
    description: 'Polls connected Gmail and Microsoft Graph mailboxes over HTTPS for replies and bounces, halting sequences and updating Pipeline and Playbooks.',
    input: {
      mailbox: f.string({ maxLength: 100, label: 'Optional single mailbox ID' }),
    },
  },
  async (input, ctx) => {
    await requireOperatorOrAdmin(ctx.user.role, ctx.access)
    const boxes = input.mailbox
      ? [await ctx.db.collection('mailboxes').get(input.mailbox)].filter((x): x is NonNullable<typeof x> => Boolean(x))
      : (await ctx.db.collection('mailboxes').list({ where: { oauthStatus: 'connected' }, limit: 50 })).filter((b) => b.status === 'active')

    const openEnrollments = await ctx.db.collection('enrollments').list({ limit: 500 })
    const existingLogs = await ctx.db.collection('sendLog').list({ where: { direction: 'inbound' }, limit: 1_000 })
    const seenIds = new Set(existingLogs.map((l) => l.externalMessageId).filter(Boolean))

    let processed = 0
    for (const mbx of boxes) {
      if (mbx.oauthStatus !== 'connected') continue
      const accessToken = await fetchProviderAccessToken(ctx, mbx)
      const inboundItems: NormalizedInbound[] = []

      if (mbx.provider === 'GOOGLE') {
        const listRes = await ctx.http.fetch({
          method: 'GET',
          url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages?q=in:inbox&maxResults=20',
          headers: { Authorization: `Bearer ${accessToken}` },
        })
        const listJson = safeJsonParse<{ messages?: { id: string; threadId?: string }[] }>(listRes.body)
        for (const m of listJson?.messages ?? []) {
          if (seenIds.has(m.id)) continue
          const msgRes = await ctx.http.fetch({
            method: 'GET',
            url: `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
            headers: { Authorization: `Bearer ${accessToken}` },
          })
          const detail = safeJsonParse<{
            id?: string
            threadId?: string
            snippet?: string
            payload?: { headers?: { name: string; value: string }[] }
          }>(msgRes.body)
          const headers = detail?.payload?.headers ?? []
          const rawFrom = headers.find((h) => h.name.toLowerCase() === 'from')?.value ?? ''
          const emailMatch = /<([^>]+)>/.exec(rawFrom)
          const fromEmail = normalizeEmail(emailMatch ? emailMatch[1]! : rawFrom)
          const subject = headers.find((h) => h.name.toLowerCase() === 'subject')?.value ?? ''
          inboundItems.push({
            id: detail?.id ?? m.id,
            threadId: detail?.threadId ?? m.threadId,
            fromEmail,
            subject,
            snippet: detail?.snippet ?? '',
          })
        }
      } else {
        const listRes = await ctx.http.fetch({
          method: 'GET',
          url: 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=20&$select=id,conversationId,subject,bodyPreview,from',
          headers: { Authorization: `Bearer ${accessToken}` },
        })
        const listJson = safeJsonParse<{
          value?: {
            id: string
            conversationId?: string
            subject?: string
            bodyPreview?: string
            from?: { emailAddress?: { address?: string } }
          }[]
        }>(listRes.body)
        for (const m of listJson?.value ?? []) {
          if (seenIds.has(m.id)) continue
          inboundItems.push({
            id: m.id,
            threadId: m.conversationId,
            fromEmail: normalizeEmail(m.from?.emailAddress?.address ?? ''),
            subject: m.subject ?? '',
            snippet: m.bodyPreview ?? '',
          })
        }
      }

      for (const msg of inboundItems) {
        const matched = openEnrollments.find(
          (e) =>
            (e.status === 'enrolled' || e.status === 'drafted' || e.status === 'completed') &&
            ((msg.threadId && e.threadExternalId === msg.threadId) ||
              e.recipientAddress === msg.fromEmail ||
              msg.snippet.toLowerCase().includes(e.recipientAddress)),
        )
        if (!matched) continue

        type InboundKind = 'positive_reply' | 'replied' | 'ooo' | 'bounced' | 'unsubscribed'
        let kind: InboundKind = 'replied' as InboundKind
        let summary = msg.snippet.slice(0, 400) || msg.subject
        let unansweredQuestion: string | null = null

        if (msg.fromEmail.includes('mailer-daemon') || msg.fromEmail.includes('postmaster') || /\b5\.\d\.\d\b|550\b/.test(msg.snippet)) {
          kind = 'bounced'
        } else {
          const aiClass = await ctx.ai.text({
            model: MODEL,
            system: CLASSIFY_REPLY_SYSTEM,
            prompt: `Subject: ${msg.subject}\n\nMessage:\n${msg.snippet}`,
            output: 'json',
            temperature: 0,
            maxTokens: 250,
          })
          const parsed = safeJsonParse<{ classification?: InboundKind; summary?: string; unansweredQuestion?: string | null }>(aiClass.text)
          if (parsed?.classification) kind = parsed.classification
          if (parsed?.summary) summary = parsed.summary
          if (typeof parsed?.unansweredQuestion === 'string' && parsed.unansweredQuestion.trim()) {
            unansweredQuestion = parsed.unansweredQuestion.trim()
          }
        }

        if (unansweredQuestion) {
          const kbHits = await callContract<{ hits?: Array<{ title: string; excerpt?: string }> }>(
            ctx.formats,
            'knowledge@1',
            'search',
            { query: unansweredQuestion.slice(0, 200), limit: 2 },
          )
          if (!kbHits?.hits?.length) {
            await ctx.db.collection('escalations').insert({
              leadRef: matched.leadRef,
              recipientAddress: matched.recipientAddress,
              recipientName: matched.recipientName,
              question: unansweredQuestion.slice(0, 1_000),
              inboundExcerpt: msg.snippet.slice(0, 2_000),
              status: 'open',
            })
          }
        }

        await ctx.db.collection('sendLog').insert({
          mailbox: mbx.id,
          enrollment: matched.id,
          leadRef: matched.leadRef,
          recipientAddress: matched.recipientAddress,
          direction: 'inbound',
          kind,
          units: kind === 'bounced' || kind === 'unsubscribed' ? -1 : 1,
          subject: msg.subject || null,
          externalMessageId: msg.id,
          threadId: msg.threadId || null,
          excerpt: summary.slice(0, 1_000),
        })

        const seq = await ctx.db.collection('sequences').get(matched.sequence)
        await callContract(
          ctx.formats,
          'lead@1',
          'touch',
          {
            lead: matched.leadRef,
            channel: 'email',
            direction: 'inbound',
            kind,
            subject: msg.subject,
            summary,
            externalId: msg.id,
            ...(seq?.message ? { message: seq.message } : {}),
          },
          { idempotencyKey: safeKey(`inbound:${msg.id}`) },
        )

        if (kind === 'bounced' || kind === 'unsubscribed') {
          await callContract(
            ctx.formats,
            'lead@1',
            'suppress',
            {
              email: matched.recipientAddress,
              reason: kind === 'bounced' ? 'hard_bounce' : 'unsubscribe',
              note: summary.slice(0, 300),
            },
            { idempotencyKey: safeKey(`suppress:${msg.id}`) },
          )
          if (matched.status === 'enrolled' || matched.status === 'drafted') {
            await ctx.db.collection('enrollments').update(matched.id, { stopReason: `Inbound ${kind}` })
            await ctx.db.collection('enrollments').transition(matched.id, 'stopEnrollment')
          }
        } else if (kind !== 'ooo' && (matched.status === 'enrolled' || matched.status === 'drafted')) {
          await ctx.db.collection('enrollments').transition(matched.id, 'markReplied')
          if (mbx.owner) {
            await ctx.notify({
              to: [mbx.owner],
              key: `reply:${msg.id}`,
              title: `Reply from ${matched.recipientName}`,
              body: summary.slice(0, 200),
              path: `/sequences/${matched.sequence}`,
              record: { collection: 'enrollments', id: matched.id },
              group: 'outreach-replies',
            })
          }
        }

        if (seq?.message && kind !== 'ooo') {
          await callContract(
            ctx.formats,
            'message@1',
            'recordOutcome',
            {
              message: seq.message,
              channel: 'email',
              kind,
              note: summary.slice(0, 250),
            },
            { idempotencyKey: safeKey(`outcome-in:${msg.id}`) },
          ).catch(() => null)
        }
        processed++
      }
    }

    return { processed }
  },
)

const handleWebhook = defineAction(
  app,
  {
    effect: 'write',
    hook: true,
    description: 'Handles InboxKit InfraGuard health webhooks and RFC-8058 One-Click Unsubscribe callbacks.',
    input: {
      target: f.string({ required: true, maxLength: 200, label: 'Webhook target' }),
      payload: f.json({
        label: 'Webhook payload',
        description: 'JSON body posted to the webhook, such as { "event": "infraguard.alert", "domain": "example.com", "email": "sender@example.com", "reason": "Bounce spike" } or { "email": "recipient@example.com" }.',
      }),
    },
  },
  async (input, ctx) => {
    const rawPayload = (input.payload && typeof input.payload === 'object' ? input.payload : {}) as Record<string, unknown>

    if (input.target === 'unsubscribe' || input.target.startsWith('unsubscribe:')) {
      const fromTarget = input.target.startsWith('unsubscribe:') ? input.target.slice('unsubscribe:'.length) : ''
      const email = normalizeEmail(fromTarget || String(rawPayload.email ?? ''))
      if (!email.includes('@')) throw new OpenBaseError(400, 'invalid_unsubscribe', 'Missing recipient email on unsubscribe callback.')

      await callContract(
        ctx.formats,
        'lead@1',
        'suppress',
        {
          email,
          reason: 'unsubscribe',
          note: 'RFC-8058 One-Click Unsubscribe',
        },
        { idempotencyKey: safeKey(`unsub:${email}`) },
      )

      const matching = await ctx.db.collection('enrollments').list({ where: { recipientAddress: email }, limit: 100 })
      let stopped = 0
      for (const e of matching) {
        if (e.status === 'enrolled' || e.status === 'drafted') {
          await ctx.db.collection('enrollments').update(e.id, { stopReason: 'One-click unsubscribe' })
          await ctx.db.collection('enrollments').transition(e.id, 'stopEnrollment')
          stopped++
        }
      }
      return { ok: true, kind: 'unsubscribe', email, stopped }
    }

    if (input.target === 'inboxkit-events') {
      const eventType = String(rawPayload.event ?? rawPayload.type ?? '')
      const address = rawPayload.email ? normalizeEmail(String(rawPayload.email)) : ''
      const hostname = rawPayload.domain ? normalizeDomain(String(rawPayload.domain)) : ''
      const reason = String(rawPayload.reason ?? eventType ?? 'InfraGuard deliverability alert').slice(0, 450)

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
              key: `quarantine:${mbx.id}:${Date.now()}`,
              title: `Mailbox quarantined: ${mbx.address}`,
              body: reason,
              path: '/pool',
              record: { collection: 'mailboxes', id: mbx.id },
              group: 'outreach-health',
            })
          }
        }
      }

      return { ok: true, kind: 'inboxkit-events', quarantinedDomains, quarantinedMailboxes }
    }

    throw new OpenBaseError(404, 'unknown_target', `Unknown webhook target: ${input.target}`)
  },
)

const recordEnrollmentsView = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns sequences, active enrollments and send/reply history for a lead@1 or account@1 record extension surface.',
    input: {
      ref: f.string({ required: true, maxLength: 300, label: 'Contract record ref' }),
    },
  },
  async (input, ctx) => {
    const isAccount = input.ref.startsWith('account@1:')
    const [allEnrollments, allSequences, logs] = await Promise.all([
      ctx.db.collection('enrollments').list({
        where: isAccount ? { accountRef: input.ref } : { leadRef: input.ref },
        limit: 50,
      }),
      ctx.db.collection('sequences').list({ where: { status: 'active' }, limit: 50 }),
      isAccount
        ? Promise.resolve([])
        : ctx.db.collection('sendLog').list({ where: { leadRef: input.ref }, limit: 50 }),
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
      })),
      activeSequences: allSequences.map((s) => ({ id: s.id, name: s.name, stepCount: s.stepCount })),
      logs: logs.map((l) => ({
        id: l.id,
        direction: l.direction,
        kind: l.kind,
        subject: l.subject,
        excerpt: l.excerpt,
        createdAt: l.createdAt,
      })),
    }
  },
)

async function listChoices(formats: unknown, format: string, limit = 100): Promise<Record<string, unknown>[]> {
  const bridge = formats as { list: (format: string, query?: { limit?: number }) => Promise<{ items: Record<string, unknown>[] }> }
  return (await bridge.list(format, { limit }).catch(() => ({ items: [] }))).items ?? []
}

const formChoices = defineAction(
  app,
  {
    effect: 'read',
    description: 'Lists the Playbooks markets and messaging angles and the Pipeline leads the forms offer, by name, so nobody types references.',
    input: {},
  },
  async (_input, ctx) => {
    const [markets, messages, leads] = await Promise.all([
      listChoices(ctx.formats, 'market@1'),
      listChoices(ctx.formats, 'message@1'),
      listChoices(ctx.formats, 'lead@1'),
    ])
    return {
      markets: markets.filter((m) => typeof m.ref === 'string').map((m) => ({ value: String(m.ref), label: String(m.name ?? m.code ?? 'Market') })),
      messages: messages
        .filter((m) => typeof m.ref === 'string')
        .map((m) => ({ value: String(m.ref), label: String(m.name ?? 'Angle'), market: typeof m.market === 'string' ? m.market : null })),
      leads: leads
        .filter((l) => typeof l.ref === 'string' && l.suppressionState !== 'suppressed')
        .map((l) => ({ value: String(l.ref), label: [l.name, l.email].filter((v) => typeof v === 'string' && v).join(' · ') || 'Lead' })),
    }
  },
)

const poolOverview = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns InboxKit domain and mailbox pool health, remaining daily send capacity and journal-derived reply metrics.',
    input: {},
  },
  async (_input, ctx) => {
    const [domainList, mailboxList, sequenceList, enrollmentList, logList, escalationList, warmList] = await Promise.all([
      ctx.db.collection('domains').list({ limit: 100 }),
      ctx.db.collection('mailboxes').list({ limit: 200 }),
      ctx.db.collection('sequences').list({ limit: 100 }),
      ctx.db.collection('enrollments').list({ limit: 500 }),
      ctx.db.collection('sendLog').list({ limit: 1_000 }),
      ctx.db.collection('escalations').list({ where: { status: 'open' }, limit: 100 }),
      ctx.db.collection('warmMessages').list({ where: { status: 'sent' }, limit: 500 }),
    ])
    const todayPrefix = new Date().toISOString().slice(0, 10)
    const sentToday = logList.filter((l) => l.direction === 'outbound' && l.createdAt.startsWith(todayPrefix)).length
    const activeMailboxes = mailboxList.filter((m) => m.status === 'active')
    const totalDailyCap = activeMailboxes.reduce((sum, m) => sum + m.dailySendCap, 0)
    const totalSent = logList.filter((l) => l.kind === 'sent').length
    const totalReplied = logList.filter((l) => l.kind === 'replied' || l.kind === 'positive_reply').length
    const totalBounces = logList.filter((l) => l.kind === 'bounced').length

    return {
      domainsCount: domainList.length,
      readyDomainsCount: domainList.filter((d) => d.status === 'ready').length,
      activeMailboxesCount: activeMailboxes.length,
      warmingMailboxesCount: mailboxList.filter((m) => m.status === 'warming').length,
      quarantinedMailboxesCount: mailboxList.filter((m) => m.status === 'quarantined').length,
      sentToday,
      remainingDailyCapacity: Math.max(0, totalDailyCap - sentToday),
      activeSequencesCount: sequenceList.filter((s) => s.status === 'active').length,
      activeEnrollmentsCount: enrollmentList.filter((e) => e.status === 'enrolled' || e.status === 'drafted').length,
      totalSent,
      totalReplied,
      totalBounces,
      openEscalationsCount: escalationList.length,
      warmSentCount: warmList.length,
      _widget: widget('poolHealth', {}),
    }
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
    const leadRec = (await ctx.formats.get(input.leadRef)) as Record<string, unknown> | null
    if (!leadRec) throw new OpenBaseError(404, 'not_found', 'Lead could not be read from Pipeline (lead@1).')

    const recipientAddress = normalizeEmail(String(leadRec.email ?? ''))
    const recipientName = String(leadRec.name ?? recipientAddress).trim()
    if (!recipientAddress.includes('@')) throw new OpenBaseError(400, 'invalid_lead', 'Lead has no valid email address.')

    if (leadRec.basis === 'opt_out') {
      throw new OpenBaseError(
        409,
        'cold_basis_forbidden',
        'Cold opt-out outreach must use isolated InboxKit mailboxes, never warm workspace mail.',
      )
    }

    const supCheck = await callContract<{ suppressed: boolean; reason?: string | null }>(
      ctx.formats,
      'lead@1',
      'checkSuppression',
      { email: recipientAddress },
    )
    if (supCheck?.suppressed || leadRec.suppressionState === 'suppressed') {
      throw new OpenBaseError(409, 'suppressed', 'Lead is globally suppressed.')
    }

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
      ctx.formats,
      'knowledge@1',
      'contribute',
      {
        source: { kind: 'manual_summary', ref: esc.leadRef },
        title: input.title.trim(),
        content: `Question: ${esc.question}\n\nAnswer:\n${input.answer.trim()}`,
        explicit: true,
      },
      { idempotencyKey: safeKey(`esc-kb:${esc.id}`) },
    )

    const proposed = await callContract<{ proposalId?: string; status?: string }>(
      ctx.formats,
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

    await ctx.db.collection('escalations').update(esc.id, {
      answer: input.answer.trim(),
      knowledgeRef: contributed?.id ?? null,
    })
    const updated = await ctx.db.collection('escalations').transition(esc.id, 'markEscalationAnswered')
    return {
      escalation: updated,
      knowledgeRef: contributed?.id ?? null,
      proposalId: proposed?.proposalId ?? null,
    }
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

    const supCheck = await callContract<{ suppressed: boolean }>(ctx.formats, 'lead@1', 'checkSuppression', {
      email: warm.recipientAddress,
    })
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

    const sent = await ctx.mailboxes.send({
      account: senderAccount.id,
      to: [warm.recipientAddress],
      subject: warm.subject,
      text: warm.body,
      idempotencyKey: safeKey(`warm:${warm.id}`),
    })

    await ctx.db.collection('warmMessages').update(warm.id, { externalMessageId: sent.messageId })
    await ctx.db.collection('warmMessages').transition(warm.id, 'markWarmSent')

    await callContract(
      ctx.formats,
      'lead@1',
      'touch',
      {
        lead: warm.leadRef,
        channel: 'email',
        direction: 'outbound',
        kind: 'sent',
        subject: warm.subject,
        summary: `Warm workspace email delivered (${senderAccount.primary}).`,
        externalId: sent.messageId,
      },
      { idempotencyKey: safeKey(`warm-touch:${warm.id}`) },
    )
  },
)

const inboundWorkspaceMail = defineTrigger(
  app,
  {
    on: { mail: 'received' },
    as: 'actor',
    description: 'Matches inbound replies arriving in workspace mailboxes against known warm leads and logs them into Pipeline.',
  },
  async (event, ctx) => {
    if (event.kind !== 'mail') return
    const mail = await ctx.mailboxes.read(event.mailbox, event.uid).catch(() => null)
    if (!mail) return
    const fromAddr = normalizeEmail(mail.from[0]?.address ?? '')
    if (!fromAddr.includes('@')) return

    const [warmMatch] = await ctx.db.collection('warmMessages').list({ where: { recipientAddress: fromAddr }, limit: 1 })
    if (!warmMatch) return

    await callContract(
      ctx.formats,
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
  {
    on: { schedule: 'hourly' },
    as: 'app',
    description: 'Polls lead@1 changes in Pipeline and immediately stops any active Outreach enrollments for suppressed or deleted leads.',
  },
  async (_event, ctx) => {
    const [cfg] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
    const feed = await readContractChanges(
      ctx.formats,
      'lead@1',
      cfg?.leadSyncCursor ? { cursor: cfg.leadSyncCursor, limit: 200 } : { limit: 200 },
    )
    if (!feed) return

    for (const item of feed.items) {
      const row = item as Record<string, unknown>
      const isSuppressed = Boolean(row.removed) || row.state === 'suppressed' || row.suppressionState === 'suppressed'
      if (!isSuppressed || typeof row.ref !== 'string') continue
      const open = await ctx.db.collection('enrollments').list({ where: { leadRef: row.ref }, limit: 50 })
      for (const e of open) {
        if (e.status === 'enrolled' || e.status === 'drafted') {
          await ctx.db.collection('enrollments').update(e.id, { stopReason: 'Suppressed in Pipeline (lead@1 feed)' })
          await ctx.db.collection('enrollments').transition(e.id, 'stopEnrollment')
        }
      }
    }

    if (cfg && feed.cursor) {
      await ctx.db.collection('providerConfig').update(cfg.id, { leadSyncCursor: feed.cursor })
    }
  },
)

export const actions = {
  configureInboxKit,
  syncInboxKitPool,
  assignMailbox,
  initiateMailboxOAuth,
  createSequence,
  enrollLead,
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
  reconcileSuppressedLeads,
  deliverWarmEmail,
  inboundWorkspaceMail,
}

export default createWorker(app, { actions, triggers })
