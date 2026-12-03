import { OpenBaseError, type ConnectorAccount } from '@openbase/app-sdk/server'
import { MAILBOX_PROVIDERS } from '../openbase.app'
import { REPLY_TIMER } from './autopilot'
import { scheduleCapacityReport } from './capacity'
import { DEFAULT_TARGET_CAP, parseMailboxList } from './scheduler'
import { normalizeDomain, normalizeEmail, safeJsonParse, type Ctx } from './shared'

export const INBOXKIT_PROVIDER = {
  id: 'inboxkit',
  name: 'InboxKit',
  origin: 'https://api.inboxkit.com',
  baseUrl: 'https://api.inboxkit.com/v1',
  authStyle: 'bearer' as const,
  authName: null,
  purpose: 'Sync InboxKit outbound domains, mailbox pools, warmup and InfraGuard status, and initiate mailbox OAuth.',
} as const

export const REQUIRED_ORIGINS: { origin: string; purpose: string }[] = [
  { origin: INBOXKIT_PROVIDER.origin, purpose: INBOXKIT_PROVIDER.purpose },
  { origin: 'https://oauth2.googleapis.com', purpose: 'Exchange Google OAuth refresh tokens for short-lived Gmail send and read access tokens.' },
  { origin: 'https://gmail.googleapis.com', purpose: 'Send 1:1 emails and poll thread replies and bounces directly through Gmail REST API.' },
  { origin: 'https://login.microsoftonline.com', purpose: 'Exchange Microsoft Entra OAuth refresh tokens for short-lived Graph access tokens.' },
  { origin: 'https://graph.microsoft.com', purpose: 'Send 1:1 emails and poll thread replies and bounces directly through Microsoft Graph.' },
]

export type OriginApproval = 'approved' | 'pending' | 'rejected' | 'not_requested'

export type InboxKitConnectionStatus = {
  id: 'inboxkit'
  name: string
  origin: string
  baseUrl: string
  authStyle: 'bearer'
  authName: null
  workspaceIdConfigured: boolean
  originRequested: boolean
  connectionGranted: boolean
  originApproved: boolean
  approval: OriginApproval
  ready: boolean
  nextStep: string | null
}

export function originOf(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    return new URL(raw).origin
  } catch {
    return null
  }
}

export async function listHttpApiAccounts(ctx: Ctx): Promise<ConnectorAccount[]> {
  return ctx.connectors.accounts('http_api').catch(() => [])
}

function pathCoveredByBase(basePath: string, routePath: string): boolean {
  if (!basePath) return true
  const normalizedRoute = routePath.startsWith('/') ? routePath : `/${routePath}`
  return normalizedRoute === basePath || normalizedRoute.startsWith(`${basePath}/`)
}

/** All route pathnames Outreach calls against InboxKit for the configured base URL. */
export function inboxkitRequiredPaths(baseUrl: string): string[] {
  let basePath = ''
  try {
    basePath = new URL(baseUrl).pathname.replace(/\/+$/, '')
  } catch {
    basePath = '/v1'
  }
  return [
    `${basePath}/api/domains`,
    `${basePath}/api/mailboxes/list`,
    `${basePath}/api/mailboxes/client-id-request/initiate`,
    `${basePath}/api/mailboxes/consent-request/initiate`,
  ]
}

/**
 * Selects the granted `http_api` account matching `origin` whose base path covers
 * EVERY route in `requiredPaths`. When multiple accounts qualify, prefers the most
 * specific base path (most path segments, then longest path), then the newest.
 */
export function selectHttpApiAccount(
  accounts: readonly ConnectorAccount[],
  origin: string,
  requiredPaths: readonly string[],
): ConnectorAccount | null {
  const candidates: Array<{
    account: ConnectorAccount
    segments: number
    length: number
    createdMs: number
    index: number
  }> = []

  accounts.forEach((account, index) => {
    if (!account.origins.includes(origin)) return
    let basePath = ''
    if (typeof account.baseUrl === 'string' && account.baseUrl.trim()) {
      let parsed: URL
      try {
        parsed = new URL(account.baseUrl)
      } catch {
        return
      }
      if (parsed.origin !== origin) return
      basePath = parsed.pathname.replace(/\/+$/, '')
    }
    if (!requiredPaths.every((route) => pathCoveredByBase(basePath, route))) return
    const segments = basePath ? basePath.split('/').filter(Boolean).length : 0
    const parsedCreated = typeof account.createdAt === 'string' ? Date.parse(account.createdAt) : Number.NaN
    candidates.push({
      account,
      segments,
      length: basePath.length,
      createdMs: Number.isFinite(parsedCreated) ? parsedCreated : Number.NEGATIVE_INFINITY,
      index,
    })
  })

  if (candidates.length === 0) return null
  candidates.sort((a, b) => {
    if (b.segments !== a.segments) return b.segments - a.segments
    if (b.length !== a.length) return b.length - a.length
    if (b.createdMs !== a.createdMs) return b.createdMs - a.createdMs
    return b.index - a.index
  })
  return candidates[0]!.account
}

/** True when `ctx.connectors.request` failed because the connection/grant was revoked or blocked at request time. */
export function isConnectorRevokedError(err: unknown): boolean {
  if (err instanceof OpenBaseError) {
    return (
      err.code === 'not_connected' ||
      err.code === 'conflict' ||
      err.code === 'forbidden' ||
      err.code === 'not_approved' ||
      err.status === 409 ||
      err.status === 403
    )
  }
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; status?: unknown }
    return (
      e.code === 'not_connected' ||
      e.code === 'conflict' ||
      e.code === 'forbidden' ||
      e.code === 'not_approved' ||
      e.status === 409 ||
      e.status === 403
    )
  }
  return false
}

export function inboxkitConnectStep(
  baseUrl: string,
  origin: string,
  state: {
    originRequested: boolean
    connectionGranted: boolean
    originApproved: boolean
    workspaceIdConfigured: boolean
    basePathMismatch?: boolean
  },
): string | null {
  let host = origin
  try {
    host = new URL(origin).host
  } catch {}
  if (!state.originRequested) {
    return `Connect InboxKit: first run configureInboxKit (or save your InboxKit workspace ID in Outreach → Settings) to request ${host}, then in the chat ask the assistant to connect it (it opens a secure key card), or Settings → Connections → REST API with base URL ${baseUrl}, auth style bearer; then give it to Outreach (its creator or an admin); then an admin approves ${host} under Admin → Outgoing requests.`
  }
  if (!state.connectionGranted) {
    const mismatchNote = state.basePathMismatch
      ? `The granted connection on ${host} does not cover all InboxKit routes — `
      : ''
    return `Connect InboxKit: ${mismatchNote}in the chat ask the assistant to connect it (it opens a secure key card), or Settings → Connections → REST API with base URL ${baseUrl}, auth style bearer; then give it to Outreach (its creator or an admin)${state.originApproved ? '' : `; then an admin approves ${host} under Admin → Outgoing requests`}.`
  }
  if (!state.originApproved) {
    return `Approve InboxKit: an admin must approve ${host} for Outreach under Admin → Outgoing requests.`
  }
  if (!state.workspaceIdConfigured) {
    return 'Save your InboxKit workspace ID with configureInboxKit or in Outreach → Settings.'
  }
  return null
}

export async function readInboxKitStatus(
  ctx: Ctx,
  cfg?: Awaited<ReturnType<typeof workspaceConfig>>,
): Promise<{ status: InboxKitConnectionStatus; accountId: string | null }> {
  const config = cfg === undefined ? await workspaceConfig(ctx) : cfg
  const baseUrl = (config?.inboxkitBaseUrl?.trim() || INBOXKIT_PROVIDER.baseUrl).replace(/\/+$/, '')
  const origin = originOf(baseUrl) ?? INBOXKIT_PROVIDER.origin
  const [origins, accounts] = await Promise.all([ctx.http.origins.list(), listHttpApiAccounts(ctx)])
  const matchedOrigin = origins.find((o) => o.origin === origin)
  const approval: OriginApproval =
    matchedOrigin?.status === 'approved' || matchedOrigin?.status === 'pending' || matchedOrigin?.status === 'rejected'
      ? matchedOrigin.status
      : 'not_requested'
  const originRequested = approval !== 'not_requested'
  const account = selectHttpApiAccount(accounts, origin, inboxkitRequiredPaths(baseUrl))
  const basePathMismatch = !account && accounts.some((a) => a.origins.includes(origin))
  const connectionGranted = Boolean(account)
  const originApproved = approval === 'approved'
  const workspaceIdConfigured = Boolean(config?.inboxkitWorkspaceId?.trim())
  const ready = originRequested && connectionGranted && originApproved && workspaceIdConfigured
  const nextStep = inboxkitConnectStep(baseUrl, origin, {
    originRequested,
    connectionGranted,
    originApproved,
    workspaceIdConfigured,
    basePathMismatch,
  })
  return {
    accountId: account?.id ?? null,
    status: {
      id: 'inboxkit',
      name: INBOXKIT_PROVIDER.name,
      origin,
      baseUrl,
      authStyle: 'bearer',
      authName: null,
      workspaceIdConfigured,
      originRequested,
      connectionGranted,
      originApproved,
      approval,
      ready,
      nextStep,
    },
  }
}

type Provider = (typeof MAILBOX_PROVIDERS)[number]

export function providerOf(raw: string | undefined): Provider {
  const upper = (raw ?? 'GOOGLE').toUpperCase()
  return upper === 'MICROSOFT' ? 'MICROSOFT' : upper === 'AZURE' ? 'AZURE' : 'GOOGLE'
}

export async function workspaceConfig(ctx: Ctx) {
  const [cfg] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
  return cfg ?? null
}

export async function ensureConfig(ctx: Ctx) {
  return (await workspaceConfig(ctx)) ?? ctx.db.collection('providerConfig').insert({ scope: 'workspace', inboxkitBaseUrl: 'https://api.inboxkit.com/v1', autopilotEnabled: false })
}

export async function armReplies(ctx: Ctx, at: Date = new Date()): Promise<void> {
  await ctx.timers.set({ ...REPLY_TIMER, at })
}

/** The domain record of a hostname, made ready when nobody knew it before (mailboxes added by hand). */
async function domainFor(ctx: Ctx, hostname: string, provider: Provider): Promise<string> {
  const [existing] = await ctx.db.collection('domains').list({ where: { hostname }, limit: 1 })
  if (existing) return existing.id
  const created = await ctx.db.collection('domains').insert({ hostname, provider, status: 'provisioning' })
  await ctx.db.collection('domains').transition(created.id, 'activateDomain')
  return created.id
}

type InboxKitDomainRow = { id?: string; domain?: string; hostname?: string; provider?: string; forwardingUrl?: string; spf?: boolean; dkim?: boolean; dmarc?: boolean; healthScore?: number }
type InboxKitMailboxRow = { id?: string; email?: string; address?: string; name?: string; firstName?: string; lastName?: string; domain?: string; provider?: string; warmupScore?: number; dailyLimit?: number; status?: string }

/** Pulls domains, DNS checks, warmup scores and mailboxes from InboxKit; runs for an admin and daily for the app. */
export async function syncPool(ctx: Ctx): Promise<{ syncedDomains: number; syncedMailboxes: number }> {
  const cfg = await workspaceConfig(ctx)
  const { status, accountId } = await readInboxKitStatus(ctx, cfg)
  if (!cfg?.inboxkitWorkspaceId?.trim()) {
    throw new OpenBaseError(400, 'not_configured', status.nextStep ?? 'Configure InboxKit workspace ID first.')
  }
  if (!accountId) {
    throw new OpenBaseError(400, 'not_connected', status.nextStep ?? 'Connect InboxKit in Settings → Connections → REST API and grant it to Outreach.')
  }
  if (!status.originApproved) {
    throw new OpenBaseError(403, 'not_approved', status.nextStep ?? `Approve ${status.origin} under Admin → Outgoing requests.`)
  }
  const headers = { 'X-Workspace-Id': cfg.inboxkitWorkspaceId.trim(), Accept: 'application/json' }
  let domRes: { status: number; body: string }
  let mbxRes: { status: number; body: string }
  try {
    ;[domRes, mbxRes] = await Promise.all([
      ctx.connectors.request({ connector: 'http_api', account: accountId, method: 'GET', url: `${status.baseUrl}/api/domains`, headers }),
      ctx.connectors.request({ connector: 'http_api', account: accountId, method: 'GET', url: `${status.baseUrl}/api/mailboxes/list`, headers }),
    ])
  } catch (err) {
    if (isConnectorRevokedError(err)) {
      const reconnectStep = inboxkitConnectStep(status.baseUrl, status.origin, {
        originRequested: status.originRequested,
        connectionGranted: false,
        originApproved: status.originApproved,
        workspaceIdConfigured: true,
      })
      throw new OpenBaseError(
        409,
        'not_connected',
        reconnectStep ?? 'InboxKit connection was disconnected or revoked. Reconnect it in Settings → Connections → REST API.',
      )
    }
    throw err
  }
  if (domRes.status >= 400) throw new OpenBaseError(502, 'upstream_error', `InboxKit domains sync failed with status ${domRes.status}.`)
  if (mbxRes.status >= 400) throw new OpenBaseError(502, 'upstream_error', `InboxKit mailboxes sync failed with status ${mbxRes.status}.`)

  const domJson = safeJsonParse<{ data?: InboxKitDomainRow[]; domains?: InboxKitDomainRow[] } | InboxKitDomainRow[]>(domRes.body)
  const rawDomains = Array.isArray(domJson) ? domJson : (domJson?.data ?? domJson?.domains ?? [])
  const domainByHost = new Map<string, string>()
  for (const row of rawDomains) {
    const hostname = normalizeDomain(row.domain ?? row.hostname ?? '')
    if (!hostname) continue
    const fields = {
      provider: providerOf(row.provider),
      spfPassed: Boolean(row.spf ?? true),
      dkimPassed: Boolean(row.dkim ?? true),
      dmarcPassed: Boolean(row.dmarc ?? true),
      healthScore: typeof row.healthScore === 'number' ? row.healthScore : 95,
    }
    const [existing] = await ctx.db.collection('domains').list({ where: { hostname }, limit: 1 })
    const dom = existing
      ? await ctx.db.collection('domains').update(existing.id, { ...fields, inboxkitDomainId: row.id ?? existing.inboxkitDomainId ?? null, forwardingUrl: row.forwardingUrl ?? existing.forwardingUrl ?? null })
      : await ctx.db.collection('domains').insert({ ...fields, hostname, inboxkitDomainId: row.id ?? null, forwardingUrl: row.forwardingUrl ?? null, quarantineReason: null, status: 'provisioning' })
    if (fields.healthScore < 50 && dom.status !== 'quarantined') {
      await ctx.db.collection('domains').update(dom.id, { quarantineReason: `InfraGuard health score dropped to ${fields.healthScore}` })
      await ctx.db.collection('domains').transition(dom.id, 'quarantineDomain')
    } else if (fields.spfPassed && fields.dkimPassed && fields.dmarcPassed && fields.healthScore >= 80 && (dom.status === 'provisioning' || dom.status === 'warming')) {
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
    const provider = providerOf(row.provider)
    const domainId = domainByHost.get(host) ?? (await domainFor(ctx, host, provider))
    domainByHost.set(host, domainId)
    const warmupScore = typeof row.warmupScore === 'number' ? row.warmupScore : 90
    const senderName = (row.name ?? [row.firstName, row.lastName].filter(Boolean).join(' ')).trim() || address.split('@')[0]!
    const [existing] = await ctx.db.collection('mailboxes').list({ where: { address }, limit: 1 })
    const mbx = existing
      ? await ctx.db.collection('mailboxes').update(existing.id, { inboxkitMailboxId: row.id ?? existing.inboxkitMailboxId ?? null, provider, warmupScore, senderName: existing.senderName || senderName })
      : await ctx.db.collection('mailboxes').insert({
          address,
          senderName,
          domain: domainId,
          provider,
          inboxkitMailboxId: row.id ?? null,
          dailySendCap: typeof row.dailyLimit === 'number' ? Math.min(200, Math.max(1, row.dailyLimit)) : DEFAULT_TARGET_CAP,
          warmupScore,
          oauthStatus: 'unconfigured',
          status: 'warming',
        })
    if (warmupScore >= 80 && mbx.status === 'warming' && row.status !== 'warming') await ctx.db.collection('mailboxes').transition(mbx.id, 'activateMailbox')
    syncedMailboxes++
  }
  await scheduleCapacityReport(ctx)
  return { syncedDomains: domainByHost.size, syncedMailboxes }
}

/** Background daily sync: pauses cleanly with `needs_setup` when InboxKit is not configured, connected, approved, or revoked at request time; resumes once ready. */
export async function syncPoolIfConnected(
  ctx: Ctx,
): Promise<{ status: 'synced'; syncedDomains: number; syncedMailboxes: number } | { status: 'needs_setup'; reason: string; nextStep: string | null }> {
  const cfg = await workspaceConfig(ctx)
  if (!cfg?.inboxkitWorkspaceId?.trim()) {
    return { status: 'needs_setup', reason: 'not_configured', nextStep: null }
  }
  const { status, accountId } = await readInboxKitStatus(ctx, cfg)
  if (!accountId) {
    return { status: 'needs_setup', reason: 'not_connected', nextStep: status.nextStep }
  }
  if (!status.originApproved) {
    return { status: 'needs_setup', reason: 'not_approved', nextStep: status.nextStep }
  }
  try {
    const res = await syncPool(ctx)
    return { status: 'synced', ...res }
  } catch (err) {
    if (isConnectorRevokedError(err) || (err instanceof OpenBaseError && err.code === 'not_configured')) {
      const reconnectStep =
        err instanceof OpenBaseError && err.message
          ? err.message
          : inboxkitConnectStep(status.baseUrl, status.origin, {
              originRequested: status.originRequested,
              connectionGranted: false,
              originApproved: status.originApproved,
              workspaceIdConfigured: true,
            })
      return { status: 'needs_setup', reason: 'not_connected', nextStep: reconnectStep }
    }
    throw err
  }
}

export type AddMailboxesInput = {
  list: string
  provider: Provider
  dailySendCap?: number | null
  oauthClientId?: string | null
  oauthClientSecret?: string | null
  oauthTenantId?: string | null
  signature?: string | null
  startSending?: boolean | null
}

export const MAX_PASTED_MAILBOXES = 200

/**
 * Adds or updates many mailboxes from a pasted list in one go. Mailboxes
 * with a refresh token are connected at once; `startSending` lets them send
 * right away at the start of the warmup ramp.
 */
export async function addMailboxes(ctx: Ctx, input: AddMailboxesInput): Promise<{ added: number; updated: number; connected: number; errors: string[] }> {
  const { entries, errors } = parseMailboxList(input.list)
  if (entries.length === 0) throw new OpenBaseError(400, 'empty_list', errors[0] ?? 'Paste at least one mailbox address, one per line.')
  if (entries.length > MAX_PASTED_MAILBOXES) throw new OpenBaseError(400, 'too_many', `Add at most ${MAX_PASTED_MAILBOXES} mailboxes at once.`)
  await Promise.all(REQUIRED_ORIGINS.filter((o) => !o.origin.includes('inboxkit')).map((o) => ctx.http.origins.request(o)))
  const clientId = input.oauthClientId?.trim() || null
  let added = 0
  let updated = 0
  let connected = 0
  for (const entry of entries) {
    const credentials = {
      ...(clientId ? { oauthClientId: clientId } : {}),
      ...(input.oauthClientSecret?.trim() ? { oauthClientSecret: input.oauthClientSecret.trim() } : {}),
      ...(input.oauthTenantId?.trim() ? { oauthTenantId: input.oauthTenantId.trim() } : {}),
      ...(entry.refreshToken ? { oauthRefreshToken: entry.refreshToken } : {}),
    }
    const [existing] = await ctx.db.collection('mailboxes').list({ where: { address: entry.address }, limit: 1 })
    const hasToken = Boolean(entry.refreshToken || existing?.oauthRefreshToken)
    const hasClient = Boolean(clientId || existing?.oauthClientId)
    const oauthStatus = hasToken && hasClient ? 'connected' : existing?.oauthStatus ?? 'unconfigured'
    const cap = entry.dailySendCap ?? input.dailySendCap ?? existing?.dailySendCap ?? DEFAULT_TARGET_CAP
    const mbx = existing
      ? await ctx.db.collection('mailboxes').update(existing.id, { ...credentials, senderName: entry.senderName, dailySendCap: cap, oauthStatus, ...(input.signature?.trim() ? { signature: input.signature.trim() } : {}) })
      : await ctx.db.collection('mailboxes').insert({
          ...credentials,
          address: entry.address,
          senderName: entry.senderName,
          domain: await domainFor(ctx, entry.address.split('@')[1]!, input.provider),
          provider: input.provider,
          dailySendCap: cap,
          signature: input.signature?.trim() || null,
          oauthStatus,
          status: 'warming',
        })
    if (existing) updated += 1
    else added += 1
    if (oauthStatus === 'connected') connected += 1
    if (input.startSending && mbx.status === 'warming') await ctx.db.collection('mailboxes').transition(mbx.id, 'activateMailbox')
  }
  if (connected > 0) await armReplies(ctx)
  await scheduleCapacityReport(ctx)
  return { added, updated, connected, errors }
}
