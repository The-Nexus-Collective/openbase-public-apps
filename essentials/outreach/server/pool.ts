import { OpenBaseError, type ConnectorAccount } from '@openbase/app-sdk/server'
import { MAILBOX_PROVIDERS } from '../openbase.app'
import { REPLY_TIMER } from './autopilot'
import { scheduleCapacityReport } from './capacity'
import { DEFAULT_TARGET_CAP, parseMailboxList } from './scheduler'
import { normalizeDomain, normalizeEmail, safeJsonParse, type Ctx } from './shared'

export const SMTP_GMAIL_HOST = 'smtp.gmail.com'
export const SMTP_GMAIL_PORT = 587 as const
export const SMTP_GMAIL_ORIGIN = `smtp://${SMTP_GMAIL_HOST}`
export const SMTP_GMAIL_PURPOSE = 'Send approved outreach mail from the Google mailboxes bought at InboxKit.'

export const INBOXKIT_PROVIDER = {
  id: 'inboxkit',
  name: 'InboxKit',
  origin: 'https://api.inboxkit.com',
  baseUrl: 'https://api.inboxkit.com/v1',
  testPath: '/api/workspaces/list',
  authStyle: 'bearer' as const,
  authName: null,
  purpose: 'Sync InboxKit outbound domains, mailbox pools, warmup and InfraGuard status, and initiate mailbox OAuth.',
} as const

export const REQUIRED_ORIGINS: { origin: string; purpose: string }[] = [
  { origin: INBOXKIT_PROVIDER.origin, purpose: INBOXKIT_PROVIDER.purpose },
  { origin: SMTP_GMAIL_ORIGIN, purpose: SMTP_GMAIL_PURPOSE },
  { origin: 'https://oauth2.googleapis.com', purpose: 'Exchange Google OAuth refresh tokens for short-lived Gmail send and read access tokens.' },
  { origin: 'https://gmail.googleapis.com', purpose: 'Send 1:1 emails and poll thread replies and bounces directly through Gmail REST API.' },
  { origin: 'https://login.microsoftonline.com', purpose: 'Exchange Microsoft Entra OAuth refresh tokens for short-lived Graph access tokens.' },
  { origin: 'https://graph.microsoft.com', purpose: 'Send 1:1 emails and poll thread replies and bounces directly through Microsoft Graph.' },
]

export type SmtpApprovalStatus = {
  origin: string
  approval: OriginApproval
  approved: boolean
  nextStep: string | null
}

/** Compares `smtp://` origin strings directly (`new URL('smtp://host').origin` is `"null"`). */
export async function readSmtpGmailApproval(ctx: Ctx): Promise<SmtpApprovalStatus> {
  const origins = await ctx.http.origins.list().catch(() => [])
  const matched = origins.find((o) => o.origin === SMTP_GMAIL_ORIGIN)
  const approval: OriginApproval =
    matched?.status === 'approved' || matched?.status === 'pending' || matched?.status === 'rejected'
      ? matched.status
      : 'not_requested'
  const approved = approval === 'approved'
  const nextStep = approved
    ? null
    : `Approve sending: an admin must approve ${SMTP_GMAIL_ORIGIN} for Outreach on the approval card the assistant shows in the chat, or under Admin → Outgoing requests.`
  return { origin: SMTP_GMAIL_ORIGIN, approval, approved, nextStep }
}

export type OriginApproval = 'approved' | 'pending' | 'rejected' | 'not_requested'

export type InboxKitConnectionStatus = {
  id: 'inboxkit'
  name: string
  origin: string
  baseUrl: string
  testPath: string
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

export function inboxkitRequiredPaths(baseUrl: string): string[] {
  let basePath = ''
  try {
    basePath = new URL(baseUrl).pathname.replace(/\/+$/, '')
  } catch {
    basePath = '/v1'
  }
  return [
    `${basePath}/api/workspaces/list`,
    `${basePath}/api/domains/list`,
    `${basePath}/api/mailboxes/list`,
    `${basePath}/api/warmup/list`,
    `${basePath}/api/mailboxes/client-id-request/initiate`,
    `${basePath}/api/mailboxes/show-credentials`,
    `${basePath}/api/email/message/list`,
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
    basePathMismatch?: boolean
  },
): string | null {
  let host = origin
  try {
    host = new URL(origin).host
  } catch {}
  if (!state.originRequested) {
    return `Connect InboxKit: first run configureInboxKit (or save InboxKit in Outreach → Settings) to request ${host}, then in the chat ask the assistant to connect it (it opens a secure key card), or Settings → Connections → REST API with base URL ${baseUrl}, auth style bearer, test path ${INBOXKIT_PROVIDER.testPath}; then give it to Outreach (its creator or an admin); then an admin approves ${host} on the approval card the assistant shows in the chat, or under Admin → Outgoing requests.`
  }
  if (!state.connectionGranted) {
    const mismatchNote = state.basePathMismatch
      ? `The granted connection on ${host} does not cover all InboxKit routes — `
      : ''
    return `Connect InboxKit: ${mismatchNote}in the chat ask the assistant to connect it (it opens a secure key card), or Settings → Connections → REST API with base URL ${baseUrl}, auth style bearer, test path ${INBOXKIT_PROVIDER.testPath}; then give it to Outreach (its creator or an admin)${state.originApproved ? '' : `; then an admin approves ${host} on the approval card the assistant shows in the chat, or under Admin → Outgoing requests`}.`
  }
  if (!state.originApproved) {
    return `Approve InboxKit: an admin must approve ${host} for Outreach on the approval card the assistant shows in the chat, or under Admin → Outgoing requests.`
  }
  return null
}

export function isInboxKitInUse(
  cfg: { inboxkitWorkspaceId?: string | null; eventsHookUrl?: string | null } | null | undefined,
  status: Pick<InboxKitConnectionStatus, 'connectionGranted'>,
): boolean {
  return Boolean(cfg?.inboxkitWorkspaceId?.trim() || cfg?.eventsHookUrl?.trim() || status.connectionGranted)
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
  const ready = originRequested && connectionGranted && originApproved
  const nextStep = inboxkitConnectStep(baseUrl, origin, {
    originRequested,
    connectionGranted,
    originApproved,
    basePathMismatch,
  })
  return {
    accountId: account?.id ?? null,
    status: {
      id: 'inboxkit',
      name: INBOXKIT_PROVIDER.name,
      origin,
      baseUrl,
      testPath: INBOXKIT_PROVIDER.testPath,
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

const INBOXKIT_PAGE_LIMIT = 100
const INBOXKIT_MAX_PAGES = 20
const INBOXKIT_WARMUP_MIN_SCORE = 80
const INBOXKIT_WARMUP_MIN_DAY = 14
const MICROSOFT_OAUTH_SCOPES = ['Mail.Send', 'Mail.ReadWrite', 'offline_access'] as const

const SKIPPED_DOMAIN_STATUSES = new Set([
  'cart',
  'cancelled',
  'deleted',
  'refunded',
  'refunded_due_to_banned_keywords',
  'no_longer_available',
  'pending_payment',
  'payment_failed',
  'payment_processing',
  'not_connected',
])

const SKIP_UNKNOWN_MAILBOX_STATUSES = new Set(['cancelled', 'deleted', 'archived'])
const PAUSE_KNOWN_MAILBOX_STATUSES = new Set([
  'cancelled',
  'deleted',
  'archived',
  'suspended',
  'inactive',
  'renewal_failed',
])

type InboxKitWorkspaceRow = { uid?: string; name?: string }
type InboxKitDomainRow = { uid?: string; name?: string; status?: string; forwarding_url?: string; nameserver_match_status?: string }
type InboxKitMailboxRow = { uid?: string; domain_name?: string; first_name?: string; last_name?: string; username?: string; platform?: string; status?: string }
type InboxKitWarmupRow = {
  status?: string
  mailbox_email?: string
  health_status?: string
  started_at?: string | null
  cached_stats?: { health_score?: number | null; warmup_day?: number | null } | null
}
type InboxKitPagedResponse<K extends string, T> = {
  pages?: number
  total?: number
  current_page?: number
  limit?: number
} & Partial<Record<K, T[]>>

export type InboxKitRequestStatus = Pick<InboxKitConnectionStatus, 'baseUrl' | 'origin' | 'originRequested' | 'originApproved'>

export function extractInboxKitMessage(body: string): string {
  const parsed = safeJsonParse<unknown>(body)
  if (Array.isArray(parsed)) {
    const messages = parsed
      .map((item) => (item && typeof item === 'object' && typeof (item as { message?: unknown }).message === 'string' ? (item as { message: string }).message.trim() : ''))
      .filter(Boolean)
    if (messages.length > 0) return messages.join('; ')
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as { message?: unknown; error?: unknown }
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim()
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim()
  }
  return body.trim()
}

/**
 * Not a 502: Cloudflare replaces the body of a 502 or 504 with its own page, so
 * the person would never read what InboxKit said. Not 403 or 409 either: those
 * mean a revoked connection here (`isConnectorRevokedError`).
 */
export const INBOXKIT_REFUSED = 422

function inboxkitUnauthorizedError(status: InboxKitRequestStatus): OpenBaseError {
  return new OpenBaseError(
    INBOXKIT_REFUSED,
    'inboxkit_unauthorized',
    `InboxKit refused the API key (401). Connect InboxKit again via the assistant’s secure key card or Settings → Connections → REST API (base URL ${status.baseUrl}, auth style bearer, test path ${INBOXKIT_PROVIDER.testPath}) and grant it to Outreach.`,
  )
}

export async function inboxkitRequest(
  ctx: Ctx,
  accountId: string,
  status: InboxKitRequestStatus,
  method: 'GET' | 'POST',
  path: string,
  options?: { workspaceId?: string; body?: unknown; label?: string; allowErrorStatus?: boolean },
): Promise<{ status: number; body: string }> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options?.workspaceId) headers['X-Workspace-Id'] = options.workspaceId
  if (options?.body !== undefined) headers['Content-Type'] = 'application/json'
  let res: { status: number; body: string }
  try {
    res = await ctx.connectors.request({
      connector: 'http_api',
      account: accountId,
      method,
      url: `${status.baseUrl}${path}`,
      headers,
      ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    })
  } catch (err) {
    if (isConnectorRevokedError(err)) {
      const reconnectStep = inboxkitConnectStep(status.baseUrl, status.origin, {
        originRequested: status.originRequested,
        connectionGranted: false,
        originApproved: status.originApproved,
      })
      throw new OpenBaseError(
        409,
        'not_connected',
        reconnectStep ?? 'InboxKit connection was disconnected or revoked. Reconnect it in Settings → Connections → REST API.',
      )
    }
    throw err
  }
  if (res.status === 401) throw inboxkitUnauthorizedError(status)
  if (!options?.allowErrorStatus && res.status >= 400) {
    const rawMsg = extractInboxKitMessage(res.body)
    const detail = rawMsg ? `: ${rawMsg.slice(0, 200)}` : ''
    throw new OpenBaseError(INBOXKIT_REFUSED, 'upstream_error', `InboxKit ${options?.label ?? path} failed with status ${res.status}${detail}.`)
  }
  return res
}

async function fetchInboxKitPages<K extends string, T>(
  ctx: Ctx,
  accountId: string,
  status: InboxKitRequestStatus,
  workspaceId: string,
  path: string,
  arrayKey: K,
  label: string,
): Promise<T[]> {
  const all: T[] = []
  for (let page = 1; page <= INBOXKIT_MAX_PAGES; page += 1) {
    const res = await inboxkitRequest(ctx, accountId, status, 'POST', path, {
      workspaceId,
      body: { page, limit: INBOXKIT_PAGE_LIMIT },
      label,
    })
    const parsed = safeJsonParse<InboxKitPagedResponse<K, T>>(res.body)
    const rawItems = parsed?.[arrayKey]
    const items = Array.isArray(rawItems) ? rawItems : []
    all.push(...items)
    if (items.length === 0) break
    if (typeof parsed?.pages === 'number' && page >= parsed.pages) break
    const effectiveLimit =
      typeof parsed?.limit === 'number' && parsed.limit > 0 ? Math.min(INBOXKIT_PAGE_LIMIT, parsed.limit) : INBOXKIT_PAGE_LIMIT
    if (items.length < effectiveLimit) break
  }
  return all
}

export async function resolveInboxKitWorkspace(
  ctx: Ctx,
  cfg: Awaited<ReturnType<typeof workspaceConfig>>,
  accountId: string,
  status: InboxKitRequestStatus,
): Promise<string> {
  const res = await inboxkitRequest(ctx, accountId, status, 'GET', '/api/workspaces/list', { label: 'workspaces lookup' })
  const parsed = safeJsonParse<{ workspaces?: InboxKitWorkspaceRow[] }>(res.body)
  const workspaces = (Array.isArray(parsed?.workspaces) ? parsed.workspaces : [])
    .filter((w): w is { uid: string; name?: string } => typeof w?.uid === 'string' && w.uid.trim().length > 0)
    .map((w) => ({
      uid: w.uid.trim(),
      name: typeof w.name === 'string' && w.name.trim() ? w.name.trim() : w.uid.trim(),
    }))

  const storedId = cfg?.inboxkitWorkspaceId?.trim() || null
  if (storedId && workspaces.some((w) => w.uid === storedId)) return storedId

  if (workspaces.length === 1) {
    const resolvedId = workspaces[0]!.uid
    const targetCfg = cfg ?? (await ensureConfig(ctx))
    if (targetCfg.inboxkitWorkspaceId?.trim() !== resolvedId) {
      await ctx.db.collection('providerConfig').update(targetCfg.id, { inboxkitWorkspaceId: resolvedId })
    }
    return resolvedId
  }

  if (workspaces.length > 1) {
    const listing = workspaces.map((w) => `${w.name} (${w.uid})`).join(', ')
    throw new OpenBaseError(
      400,
      'choose_workspace',
      `InboxKit returned ${workspaces.length} workspaces: ${listing}. Run configureInboxKit with one of these inboxkitWorkspaceId values (or save it in Outreach → Settings).`,
    )
  }

  throw new OpenBaseError(
    400,
    'no_workspace',
    'No InboxKit workspaces were found for this API key. Create a workspace in InboxKit or check that you connected the right key.',
  )
}

export async function initiateInboxKitClientIdRequest(
  ctx: Ctx,
  input: {
    workspaceId: string
    domain: string
    provider: Provider
    clientId: string
  },
  cfg?: Awaited<ReturnType<typeof workspaceConfig>>,
): Promise<boolean> {
  const { status, accountId } = await readInboxKitStatus(ctx, cfg)
  if (!accountId || !status.originApproved) return false
  const body =
    input.provider === 'GOOGLE'
      ? { domain: input.domain, client_id: input.clientId }
      : {
          domain: input.domain,
          client_id: input.clientId,
          platform: input.provider,
          scopes: [...MICROSOFT_OAUTH_SCOPES],
        }
  let res: { status: number; body: string }
  try {
    res = await inboxkitRequest(ctx, accountId, status, 'POST', '/api/mailboxes/client-id-request/initiate', {
      workspaceId: input.workspaceId,
      body,
      label: 'OAuth initiation',
      allowErrorStatus: true,
    })
  } catch (err) {
    if (isConnectorRevokedError(err)) return false
    throw err
  }
  if (res.status >= 400) {
    const rawMsg = extractInboxKitMessage(res.body)
    // Several mailboxes share one domain, so an existing/in-progress domain request counts as initiated.
    const alreadyExists =
      (res.status === 400 || res.status === 409) &&
      /(already\s+(exists?|in\s+progress|pending|queued|processing|requested|initiated|authorized|authorised|added)|request\s+already|in\s+progress)/i.test(rawMsg)
    if (alreadyExists) return true
    const detail = rawMsg ? `: ${rawMsg.slice(0, 200)}` : ''
    throw new OpenBaseError(INBOXKIT_REFUSED, 'upstream_error', `InboxKit OAuth initiation failed with status ${res.status}${detail}.`)
  }
  return true
}

export async function syncPool(ctx: Ctx): Promise<{ syncedDomains: number; syncedMailboxes: number }> {
  const cfg = await workspaceConfig(ctx)
  const { status, accountId } = await readInboxKitStatus(ctx, cfg)
  if (!accountId) {
    throw new OpenBaseError(400, 'not_connected', status.nextStep ?? 'Connect InboxKit in Settings → Connections → REST API and grant it to Outreach.')
  }
  if (!status.originApproved) {
    throw new OpenBaseError(403, 'not_approved', status.nextStep ?? `Approve ${status.origin} on the approval card the assistant shows in the chat, or under Admin → Outgoing requests.`)
  }

  const workspaceId = await resolveInboxKitWorkspace(ctx, cfg, accountId, status)

  const [rawDomains, rawMailboxes, warmupSubscriptions] = await Promise.all([
    fetchInboxKitPages<'domains', InboxKitDomainRow>(ctx, accountId, status, workspaceId, '/api/domains/list', 'domains', 'domains sync'),
    fetchInboxKitPages<'mailboxes', InboxKitMailboxRow>(ctx, accountId, status, workspaceId, '/api/mailboxes/list', 'mailboxes', 'mailboxes sync'),
    fetchInboxKitPages<'subscriptions', InboxKitWarmupRow>(ctx, accountId, status, workspaceId, '/api/warmup/list', 'subscriptions', 'warmup sync').catch(
      (err) => {
        if (
          isConnectorRevokedError(err) ||
          (err instanceof OpenBaseError && (err.code === 'not_connected' || err.code === 'inboxkit_unauthorized'))
        ) {
          throw err
        }
        return [] as InboxKitWarmupRow[]
      },
    ),
  ])

  const warmupByEmail = new Map<string, InboxKitWarmupRow>()
  for (const sub of warmupSubscriptions) {
    const subStatus = (sub.status ?? '').toLowerCase()
    if (subStatus !== 'active' && subStatus !== 'paused') continue
    const email = normalizeEmail(sub.mailbox_email ?? '')
    if (!email.includes('@')) continue
    const prev = warmupByEmail.get(email)
    if (!prev || (prev.status?.toLowerCase() !== 'active' && subStatus === 'active')) {
      warmupByEmail.set(email, sub)
    }
  }

  const domainProviderByHost = new Map<string, Provider>()
  for (const row of rawMailboxes) {
    const ikStatus = (row.status ?? '').toLowerCase()
    if (SKIP_UNKNOWN_MAILBOX_STATUSES.has(ikStatus)) continue
    const host = normalizeDomain(row.domain_name ?? '')
    if (!host || domainProviderByHost.has(host)) continue
    if (row.platform) domainProviderByHost.set(host, providerOf(row.platform))
  }

  const domainByHost = new Map<string, string>()
  for (const row of rawDomains) {
    const rawStatus = (row.status ?? '').toLowerCase()
    if (SKIPPED_DOMAIN_STATUSES.has(rawStatus)) continue
    const hostname = normalizeDomain(row.name ?? '')
    if (!hostname) continue
    const [existing] = await ctx.db.collection('domains').list({ where: { hostname }, limit: 1 })
    if (existing?.status === 'quarantined') {
      domainByHost.set(hostname, existing.id)
      continue
    }
    const provider = domainProviderByHost.get(hostname) ?? existing?.provider ?? 'GOOGLE'
    const forwardingUrl = row.forwarding_url?.trim() || existing?.forwardingUrl || null
    const dom = existing
      ? await ctx.db.collection('domains').update(existing.id, {
          provider,
          inboxkitDomainId: row.uid ?? existing.inboxkitDomainId ?? null,
          forwardingUrl,
        })
      : await ctx.db.collection('domains').insert({
          hostname,
          provider,
          inboxkitDomainId: row.uid ?? null,
          forwardingUrl,
          quarantineReason: null,
          status: 'provisioning',
        })
    if (rawStatus === 'active' && (dom.status === 'provisioning' || dom.status === 'warming')) {
      await ctx.db.collection('domains').transition(dom.id, 'activateDomain')
    } else if (rawStatus !== 'active' && dom.status === 'provisioning') {
      await ctx.db.collection('domains').transition(dom.id, 'startDomainWarmup')
    }
    domainByHost.set(hostname, dom.id)
  }

  let syncedMailboxes = 0
  for (const row of rawMailboxes) {
    const username = (row.username ?? '').trim()
    const domainName = normalizeDomain(row.domain_name ?? '')
    if (!username || !domainName) continue
    const address = normalizeEmail(username.includes('@') ? username : `${username}@${domainName}`)
    if (!address.includes('@')) continue

    const ikStatus = (row.status ?? '').toLowerCase()
    const [existing] = await ctx.db.collection('mailboxes').list({ where: { address }, limit: 1 })
    if (!existing && SKIP_UNKNOWN_MAILBOX_STATUSES.has(ikStatus)) continue

    const provider = providerOf(row.platform)
    const domainId = domainByHost.get(domainName) ?? (await domainFor(ctx, domainName, provider))
    domainByHost.set(domainName, domainId)

    const warmupSub = warmupByEmail.get(address)
    const rawHealthScore = warmupSub?.cached_stats?.health_score
    const resolvedWarmupScore =
      typeof rawHealthScore === 'number' && Number.isFinite(rawHealthScore)
        ? Math.max(0, Math.min(100, rawHealthScore))
        : null
    const rawWarmupDay = warmupSub?.cached_stats?.warmup_day
    const warmupDay = typeof rawWarmupDay === 'number' && Number.isFinite(rawWarmupDay) ? rawWarmupDay : null

    const senderName =
      [row.first_name, row.last_name]
        .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
        .map((part) => part.trim())
        .join(' ') || address.split('@')[0]!

    const shouldPauseKnown = Boolean(existing && PAUSE_KNOWN_MAILBOX_STATUSES.has(ikStatus))
    const pauseReason = shouldPauseKnown ? `InboxKit mailbox ${ikStatus.replace(/_/g, ' ')}` : null

    const mbx = existing
      ? await ctx.db.collection('mailboxes').update(existing.id, {
          inboxkitMailboxId: row.uid ?? existing.inboxkitMailboxId ?? null,
          provider,
          senderName: existing.senderName || senderName,
          ...(resolvedWarmupScore !== null ? { warmupScore: resolvedWarmupScore } : {}),
          ...(pauseReason !== null
            ? { lastError: pauseReason }
            : ikStatus === 'active' && existing.lastError?.startsWith('InboxKit mailbox ')
              ? { lastError: null }
              : {}),
        })
      : await ctx.db.collection('mailboxes').insert({
          address,
          senderName,
          domain: domainId,
          provider,
          inboxkitMailboxId: row.uid ?? null,
          dailySendCap: DEFAULT_TARGET_CAP,
          warmupScore: resolvedWarmupScore,
          oauthStatus: 'unconfigured',
          status: 'warming',
        })

    if (shouldPauseKnown && (mbx.status === 'warming' || mbx.status === 'active')) {
      await ctx.db.collection('mailboxes').transition(mbx.id, 'pauseMailbox')
    } else if (
      ikStatus === 'active' &&
      resolvedWarmupScore !== null &&
      resolvedWarmupScore >= INBOXKIT_WARMUP_MIN_SCORE &&
      warmupDay !== null &&
      warmupDay >= INBOXKIT_WARMUP_MIN_DAY &&
      mbx.status === 'warming'
    ) {
      await ctx.db.collection('mailboxes').transition(mbx.id, 'activateMailbox')
    }
    syncedMailboxes++
  }
  await scheduleCapacityReport(ctx)
  return { syncedDomains: domainByHost.size, syncedMailboxes }
}

/** Background daily sync: pauses cleanly with `needs_setup` when InboxKit is not in use, disconnected, unapproved, or needs workspace/key attention. */
export async function syncPoolIfConnected(
  ctx: Ctx,
): Promise<{ status: 'synced'; syncedDomains: number; syncedMailboxes: number } | { status: 'needs_setup'; reason: string; nextStep: string | null }> {
  const cfg = await workspaceConfig(ctx)
  const { status, accountId } = await readInboxKitStatus(ctx, cfg)
  if (!isInboxKitInUse(cfg, status)) {
    return { status: 'needs_setup', reason: 'not_configured', nextStep: null }
  }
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
    if (isConnectorRevokedError(err)) {
      const reconnectStep =
        err instanceof OpenBaseError && err.message
          ? err.message
          : inboxkitConnectStep(status.baseUrl, status.origin, {
              originRequested: status.originRequested,
              connectionGranted: false,
              originApproved: status.originApproved,
            })
      return { status: 'needs_setup', reason: 'not_connected', nextStep: reconnectStep }
    }
    if (
      err instanceof OpenBaseError &&
      (err.code === 'choose_workspace' || err.code === 'no_workspace' || err.code === 'inboxkit_unauthorized' || err.code === 'not_configured')
    ) {
      return { status: 'needs_setup', reason: err.code, nextStep: err.message }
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
  await Promise.all(REQUIRED_ORIGINS.filter((o) => o.origin.startsWith('https://') && !o.origin.includes('inboxkit')).map((o) => ctx.http.origins.request(o)))
  const clientId = input.oauthClientId?.trim() || null
  let added = 0
  let updated = 0
  let connected = 0
  for (const entry of entries) {
    const credentials = {
      ...(clientId ? { oauthClientId: clientId } : {}),
      ...(input.oauthClientSecret?.trim() ? { oauthClientSecret: input.oauthClientSecret.trim() } : {}),
      ...(input.oauthTenantId?.trim() ? { oauthTenantId: input.oauthTenantId.trim() } : {}),
      ...(entry.refreshToken ? { oauthRefreshToken: entry.refreshToken, appPassword: false } : {}),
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
