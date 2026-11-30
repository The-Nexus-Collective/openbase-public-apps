import { OpenBaseError } from '@openbase/app-sdk/server'
import { MAILBOX_PROVIDERS } from '../openbase.app'
import { REPLY_TIMER } from './autopilot'
import { DEFAULT_TARGET_CAP, parseMailboxList } from './scheduler'
import { normalizeDomain, normalizeEmail, safeJsonParse, type Ctx } from './shared'

export const REQUIRED_ORIGINS: { origin: string; purpose: string }[] = [
  { origin: 'https://api.inboxkit.com', purpose: 'Sync InboxKit outbound domains, mailbox pools, warmup and InfraGuard status, and initiate mailbox OAuth.' },
  { origin: 'https://oauth2.googleapis.com', purpose: 'Exchange Google OAuth refresh tokens for short-lived Gmail send and read access tokens.' },
  { origin: 'https://gmail.googleapis.com', purpose: 'Send 1:1 emails and poll thread replies and bounces directly through Gmail REST API.' },
  { origin: 'https://login.microsoftonline.com', purpose: 'Exchange Microsoft Entra OAuth refresh tokens for short-lived Graph access tokens.' },
  { origin: 'https://graph.microsoft.com', purpose: 'Send 1:1 emails and poll thread replies and bounces directly through Microsoft Graph.' },
]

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
  if (!cfg?.inboxkitApiKey || !cfg.inboxkitWorkspaceId) throw new OpenBaseError(400, 'not_configured', 'Configure InboxKit API key and workspace ID first.')
  const headers = { Authorization: `Bearer ${cfg.inboxkitApiKey}`, 'X-Workspace-Id': cfg.inboxkitWorkspaceId, Accept: 'application/json' }
  const [domRes, mbxRes] = await Promise.all([
    ctx.http.fetch({ method: 'GET', url: `${cfg.inboxkitBaseUrl}/api/domains`, headers }),
    ctx.http.fetch({ method: 'GET', url: `${cfg.inboxkitBaseUrl}/api/mailboxes/list`, headers }),
  ])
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
  return { syncedDomains: domainByHost.size, syncedMailboxes }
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
  return { added, updated, connected, errors }
}
