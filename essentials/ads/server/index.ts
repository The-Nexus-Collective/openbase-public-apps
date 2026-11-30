import { APP_ACTOR_ID, f } from '@openbase/app-sdk'
import {
  type ActionContext,
  createWorker,
  defineAction,
  defineTrigger,
  OpenBaseError,
  widget,
  type AccessClient,
} from '@openbase/app-sdk/server'
import app, { ACCOUNT_TIERS, AD_NETWORKS, MODEL } from '../openbase.app'
import {
  AD_CONNECTOR_SPECS,
  isConnectorNetwork,
  NETWORK_LABELS,
  normalizeAdAccountId,
  normalizeConversionTargetId,
  unsupportedReason,
  type AdNetwork,
  type ConnectorNetwork,
  type SyncState,
} from '../shared/networks'
import {
  discoverAdAccounts,
  fetchCampaignPerformanceFromNetwork,
  hashEmail,
  listConversionTargets as listNetworkConversionTargets,
  syncAudienceToNetwork,
  uploadOfflineConversionToNetwork,
  type ConversionTarget,
  type DiscoveredAdAccount,
} from './networks'

type AdsCtx = ActionContext<(typeof app)['collections']>
type TransferCtx = Pick<AdsCtx, 'db' | 'http' | 'connectors' | 'formats' | 'user'>

type RawFormatsBridge = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: string; result?: unknown }>
  list: (
    format: string,
    query?: { limit?: number; cursor?: string },
  ) => Promise<{ items: Array<Record<string, unknown>>; next: string | null }>
}

async function callContract<T = Record<string, unknown>>(
  formats: unknown,
  contract: string,
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<T | null> {
  const bridge = formats as RawFormatsBridge
  const res = await bridge.call(contract, action, input, options)
  if (res.status === 'none') return null
  return (res.result ?? null) as T | null
}

async function listContract(formats: unknown, contract: string, limit = 100): Promise<Array<Record<string, unknown>>> {
  const bridge = formats as RawFormatsBridge
  const res = await bridge.list(contract, { limit })
  return res.items ?? []
}

/** Every record of the contract, page by page, up to `max`. */
async function listAllContract(formats: unknown, contract: string, max = 5_000): Promise<Array<Record<string, unknown>>> {
  const bridge = formats as RawFormatsBridge
  const out: Array<Record<string, unknown>> = []
  let cursor: string | null = null
  do {
    const res = await bridge.list(contract, { limit: 100, ...(cursor ? { cursor } : {}) })
    out.push(...(res.items ?? []))
    cursor = res.next
  } while (cursor && out.length < max)
  return out
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

function normalizeDomain(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]!
    .split(':')[0]!
}

function safeKey(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 140)
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
  try {
    return JSON.parse(cleaned) as T
  } catch {
    return fallback
  }
}

function yesterdayIsoDate(): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

async function requireBuyerOrAdmin(userRole: string, access: AccessClient): Promise<void> {
  if (userRole === 'admin' || userRole === 'server') return
  const me = await access.me()
  if (me.isAdmin || me.roles.includes('buyer')) return
  throw new OpenBaseError(403, 'forbidden', 'Only Media Buyers or workspace admins can do this.')
}

function requireAdminOnly(userRole: string): void {
  if (userRole !== 'admin') {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins can choose ad accounts and set up click tracking.')
  }
}

type OriginStatus = 'approved' | 'pending' | 'rejected' | 'missing'

async function originStatusFor(http: AdsCtx['http'], origin: string): Promise<OriginStatus> {
  const found = (await http.origins.list()).find((o) => o.origin === origin)
  return found ? found.status : 'missing'
}

async function ensureOriginRequested(http: AdsCtx['http'], network: ConnectorNetwork): Promise<Exclude<OriginStatus, 'missing'>> {
  const spec = AD_CONNECTOR_SPECS[network]
  const current = await originStatusFor(http, spec.origin)
  if (current !== 'missing') return current
  return (await http.origins.request({ origin: spec.origin, purpose: spec.originPurpose })).status
}

function waitingForApproval(network: ConnectorNetwork, status: OriginStatus): string {
  const name = AD_CONNECTOR_SPECS[network].name
  return status === 'rejected'
    ? `A workspace admin declined that Ads talks to ${name}. Nothing is sent to ${name} until an admin allows it.`
    : `Waiting for a workspace admin to allow Ads to talk to ${name}. Nothing is sent to ${name} until then.`
}

async function resolveNetworkConfig(db: AdsCtx['db'], network: AdNetwork, market?: string | null) {
  const configs = await db.collection('networkConfig').list({ where: { network }, limit: 100 })
  if (market) {
    const exact = configs.find((c) => c.market === market)
    if (exact) return exact
  }
  return configs.find((c) => !c.market) ?? null
}

function noAccountReason(network: AdNetwork): string {
  return `No ${NETWORK_LABELS[network]} ad account is chosen for this market yet. An admin chooses one under Ad accounts.`
}

function accountGoneReason(network: ConnectorNetwork, actor: string): string {
  const name = AD_CONNECTOR_SPECS[network].name
  return actor === APP_ACTOR_ID
    ? `Ads can work on ${name} on its own only with a workspace connection of ${name} that an admin granted to Ads. The chosen account is a personal one or no longer granted.`
    : `The chosen ${name} account is not connected for you any more. Connect it again under Connections in the OpenBase.one sidebar.`
}

type Ready =
  | { ready: true; network: ConnectorNetwork; account: string; adAccountId: string; conversionTargetId: string | null; currency: string | null }
  | { ready: false; state: SyncState; reason: string }

/** Whether something can be sent to the network for this market right now, and if not, why. */
async function readyToSend(ctx: TransferCtx, network: AdNetwork, market: string | null): Promise<Ready> {
  if (!isConnectorNetwork(network)) return { ready: false, state: 'not_connected', reason: unsupportedReason(network) ?? '' }
  const cfg = await resolveNetworkConfig(ctx.db, network, market)
  if (!cfg?.connectorAccountId || !cfg.adAccountId) return { ready: false, state: 'not_connected', reason: noAccountReason(network) }
  const spec = AD_CONNECTOR_SPECS[network]
  const origin = await originStatusFor(ctx.http, spec.origin)
  if (origin !== 'approved') return { ready: false, state: 'pending', reason: waitingForApproval(network, origin) }
  const open = await ctx.connectors.accounts(spec.connector).catch(() => [])
  if (!open.some((a) => a.id === cfg.connectorAccountId)) {
    return { ready: false, state: 'not_connected', reason: accountGoneReason(network, ctx.user.id) }
  }
  return {
    ready: true,
    network,
    account: cfg.connectorAccountId,
    adAccountId: cfg.adAccountId,
    conversionTargetId: cfg.conversionTargetId ?? null,
    currency: cfg.adAccountCurrency ?? null,
  }
}

function detectClickAttribution(payload: Record<string, unknown>): { network: AdNetwork; clickId: string } | null {
  const pick = (key: string) => (typeof payload[key] === 'string' ? (payload[key] as string).trim() : '')
  if (pick('gclid')) return { network: 'google', clickId: pick('gclid') }
  if (pick('li_fat_id')) return { network: 'linkedin', clickId: pick('li_fat_id') }
  if (pick('fbclid')) return { network: 'meta', clickId: pick('fbclid') }
  if (pick('ttclid')) return { network: 'tiktok', clickId: pick('ttclid') }
  const network = pick('network')
  if (pick('clickId') && (AD_NETWORKS as readonly string[]).includes(network)) {
    return { network: network as AdNetwork, clickId: pick('clickId') }
  }
  return null
}

type NetworkAccountOption = {
  id: string
  label: string
  scope: 'personal' | 'workspace'
  adAccounts: DiscoveredAdAccount[]
  error: string | null
}

const listNetworkAccounts = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Lists the Meta or LinkedIn accounts connected in OpenBase.one with their ad accounts, and asks a workspace admin to allow Ads to talk to the network. Says why Google Ads and TikTok Ads stay in the app.',
    input: {
      network: f.enum(AD_NETWORKS, { required: true, label: 'Ad network' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)
    const network = input.network as AdNetwork
    if (!isConnectorNetwork(network)) {
      return { network, supported: false, reason: unsupportedReason(network), originStatus: null, originNote: null, accounts: [] as NetworkAccountOption[] }
    }
    const spec = AD_CONNECTOR_SPECS[network]
    const originStatus = await ensureOriginRequested(ctx.http, network)
    const connected = await ctx.connectors.accounts(spec.connector).catch(() => [])
    const accounts: NetworkAccountOption[] = []
    for (const acc of connected) {
      const discovered = originStatus === 'approved' ? await discoverAdAccounts(ctx.connectors, network, acc.id) : null
      accounts.push({
        id: acc.id,
        label: acc.label,
        scope: acc.scope,
        adAccounts: discovered?.ok ? discovered.adAccounts : [],
        error: discovered && !discovered.ok ? discovered.error : null,
      })
    }
    return {
      network,
      supported: true,
      reason: null,
      originStatus,
      originNote: originStatus === 'approved' ? null : waitingForApproval(network, originStatus),
      accounts,
    }
  },
)

const listConversionTargets = defineAction(
  app,
  {
    effect: 'write',
    description: 'Lists the Meta pixels or LinkedIn conversions of an ad account that won deals can be sent to.',
    input: {
      network: f.enum(['meta', 'linkedin'], { required: true, label: 'Ad network' }),
      connectorAccountId: f.string({ required: true, maxLength: 160, label: 'Connected account' }),
      adAccountId: f.string({ required: true, maxLength: 160, label: 'Ad account ID' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)
    const network = input.network
    const adAccountId = normalizeAdAccountId(network, input.adAccountId)
    if (!adAccountId) throw new OpenBaseError(400, 'invalid_ad_account', `That is not a ${AD_CONNECTOR_SPECS[network].adAccountLabel}.`)
    if ((await originStatusFor(ctx.http, AD_CONNECTOR_SPECS[network].origin)) !== 'approved') {
      return { targets: [] as ConversionTarget[], error: waitingForApproval(network, 'pending') }
    }
    const res = await listNetworkConversionTargets(ctx.connectors, network, input.connectorAccountId, adAccountId)
    return res.ok ? { targets: res.targets, error: null } : { targets: [] as ConversionTarget[], error: res.error }
  },
)

const configureAdNetwork = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Chooses the connected Meta or LinkedIn ad account for a Playbooks market (or all markets) and sets up click tracking (admin only). Google Ads and TikTok Ads get click tracking only; their data stays in the app.',
    input: {
      network: f.enum(AD_NETWORKS, { required: true, label: 'Ad network' }),
      market: f.string({ maxLength: 200, label: 'Playbooks market ref (empty for all markets)' }),
      connectorAccountId: f.string({ maxLength: 160, label: 'Connected account (Meta / LinkedIn)' }),
      adAccountId: f.string({ maxLength: 160, label: 'Ad account ID (Meta / LinkedIn)' }),
      adAccountName: f.string({ maxLength: 200, label: 'Ad account name' }),
      adAccountCurrency: f.string({ maxLength: 10, label: 'Ad account currency' }),
      conversionTargetId: f.string({ maxLength: 200, label: 'Meta pixel or LinkedIn conversion for won deals' }),
      conversionTargetName: f.string({ maxLength: 200, label: 'Name of the pixel or conversion' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)
    const network = input.network as AdNetwork
    const market = input.market?.trim() || null
    if (market && !(await ctx.formats.get(market))) {
      throw new OpenBaseError(404, 'market_not_found', 'That Playbooks market was not found.')
    }

    const existingForNetwork = await ctx.db.collection('networkConfig').list({ where: { network }, limit: 100 })
    // One choice per network and market; the admin-only action keeps it so (an empty market means all markets).
    const existing = existingForNetwork.find((c) => (c.market ?? null) === market)

    let connection: {
      connectorAccountId: string
      connectorAccountLabel: string
      connectorScope: 'personal' | 'workspace'
      adAccountId: string
      adAccountName: string
      adAccountCurrency: string | null
      conversionTargetId: string | null
      conversionTargetName: string | null
    } | null = null
    let notice: string | null = null

    if (isConnectorNetwork(network)) {
      const spec = AD_CONNECTOR_SPECS[network]
      const picked = (await ctx.connectors.accounts(spec.connector).catch(() => [])).find((a) => a.id === input.connectorAccountId?.trim())
      if (!picked) {
        throw new OpenBaseError(409, 'not_connected', `Choose a ${spec.name} account connected under Connections in the OpenBase.one sidebar.`)
      }
      const adAccountId = normalizeAdAccountId(network, input.adAccountId ?? '')
      if (!adAccountId) throw new OpenBaseError(400, 'invalid_ad_account', `Choose a ${spec.adAccountLabel}.`)
      let conversionTargetId: string | null = existing?.conversionTargetId ?? null
      let conversionTargetName: string | null = existing?.conversionTargetName ?? null
      if (input.conversionTargetId?.trim()) {
        conversionTargetId = normalizeConversionTargetId(network, input.conversionTargetId)
        if (!conversionTargetId) throw new OpenBaseError(400, 'invalid_conversion_target', `Choose a ${spec.conversionTargetLabel}.`)
        conversionTargetName = input.conversionTargetName?.trim() || null
      }
      connection = {
        connectorAccountId: picked.id,
        connectorAccountLabel: picked.label,
        connectorScope: picked.scope,
        adAccountId,
        adAccountName: input.adAccountName?.trim() || adAccountId,
        adAccountCurrency: input.adAccountCurrency?.trim().toUpperCase() || null,
        conversionTargetId,
        conversionTargetName,
      }
      const origin = await ensureOriginRequested(ctx.http, network)
      if (origin !== 'approved') notice = waitingForApproval(network, origin)
    } else {
      notice = unsupportedReason(network)
    }

    const target = `clicks:${network}`
    let clickHookId = existingForNetwork.find((c) => c.clickHookId)?.clickHookId ?? null
    let clickHookUrl = existingForNetwork.find((c) => c.clickHookUrl)?.clickHookUrl ?? null
    const existingHook = (await ctx.hooks.list({ target }))[0]
    if (!existingHook || !clickHookUrl) {
      if (existingHook) await ctx.hooks.revoke(existingHook.id)
      const created = await ctx.hooks.create({ action: 'handleClickWebhook', target, name: `${NETWORK_LABELS[network]} click tracking` })
      clickHookId = created.hook.id
      clickHookUrl = created.url
    }

    const patch = { network, market, ...(connection ?? {}), clickHookId, clickHookUrl }
    const saved = existing
      ? await ctx.db.collection('networkConfig').update(existing.id, patch)
      : await ctx.db.collection('networkConfig').insert(patch)
    return { configured: true, supported: isConnectorNetwork(network), network, market, clickHookUrl: clickHookUrl!, config: saved, notice }
  },
)

const createCampaign = defineAction(
  app,
  {
    effect: 'write',
    description: 'Creates a paid search or paid social campaign scoped to a Playbooks market and messaging hypothesis.',
    input: {
      name: f.string({ required: true, maxLength: 180, label: 'Campaign name' }),
      network: f.enum(AD_NETWORKS, { required: true, label: 'Ad network' }),
      market: f.string({ required: true, maxLength: 200, label: 'Playbooks market ref (market@1)' }),
      message: f.string({ maxLength: 200, label: 'Playbooks message ref (message@1)' }),
      dailyBudgetMinor: f.number({ required: true, min: 100, integer: true, label: 'Daily budget (minor units)' }),
      currency: f.string({ maxLength: 10, label: 'Currency (default USD)' }),
      externalCampaignId: f.string({ maxLength: 160, label: 'Network campaign ID (optional)' }),
    },
  },
  async (input, ctx) => {
    await requireBuyerOrAdmin(ctx.user.role, ctx.access)
    const marketRec = (await ctx.formats.get(input.market)) as Record<string, unknown> | null
    if (!marketRec) throw new OpenBaseError(404, 'market_not_found', 'Playbooks market@1 reference not found.')

    const currency = (input.currency ?? String(marketRec.currency ?? 'USD')).toUpperCase().slice(0, 10)
    const campaign = await ctx.db.collection('campaigns').insert({
      name: input.name.trim(),
      network: input.network,
      market: input.market,
      message: input.message ?? null,
      dailyBudgetMinor: input.dailyBudgetMinor,
      currency,
      externalCampaignId: input.externalCampaignId?.trim() || null,
      status: 'draft',
    })
    return { campaign }
  },
)

const generateAdCreatives = defineAction(
  app,
  {
    effect: 'write',
    description: 'Generates structured ad creative variants grounded strictly in Playbooks messaging hypotheses and Company Brain proof.',
    input: {
      campaignId: f.string({ required: true, maxLength: 120, label: 'Campaign ID' }),
      landingUrl: f.string({ maxLength: 500, label: 'Destination URL' }),
      variantCount: f.number({ min: 1, max: 5, integer: true, label: 'Variants to generate (default 2)' }),
    },
  },
  async (input, ctx) => {
    await requireBuyerOrAdmin(ctx.user.role, ctx.access)
    const campaign = await ctx.db.collection('campaigns').get(input.campaignId)
    if (!campaign) throw new OpenBaseError(404, 'not_found', 'Campaign not found.')

    const msgRec = campaign.message
      ? ((await ctx.formats.get(campaign.message)) as Record<string, unknown> | null)
      : null
    const brainRes = await callContract<{ hits?: Array<{ title: string; excerpt?: string }> }>(
      ctx.formats,
      'knowledge@1',
      'search',
      { query: String(msgRec?.name ?? campaign.name), limit: 3 },
    )
    const brainProof = (brainRes?.hits ?? [])
      .map((h) => `${h.title}: ${h.excerpt ?? ''}`)
      .join('\n')
      .slice(0, 1_500)

    const count = input.variantCount ?? 2
    const aiRes = await ctx.ai.text({
      model: MODEL,
      system: [
        'You write B2B paid search and paid social ad variants grounded strictly in the provided messaging hypothesis and verified Company Brain proof.',
        'Never invent unverified statistics, awards, or competitor claims.',
        'Return JSON: { variants: [{ headline: string, primaryText: string, callToAction: string }] }.',
      ].join(' '),
      prompt: JSON.stringify({
        network: campaign.network,
        campaignName: campaign.name,
        variantCount: count,
        hypothesis: msgRec?.hypothesis ?? '',
        claims: msgRec?.claims ?? '',
        brainProof,
      }),
      output: 'json',
      temperature: 0.3,
      maxTokens: 700,
    })

    const parsed = safeJsonParse<{
      variants?: Array<{ headline?: string; primaryText?: string; callToAction?: string }>
    }>(aiRes.text, {})

    const list = (parsed.variants ?? []).slice(0, count)
    if (list.length === 0) {
      list.push({
        headline: campaign.name.slice(0, 120),
        primaryText: String(msgRec?.hypothesis ?? campaign.name).slice(0, 500),
        callToAction: 'Learn More',
      })
    }

    const createdIds: string[] = []
    for (const v of list) {
      const row = await ctx.db.collection('creatives').insert({
        campaign: campaign.id,
        message: campaign.message ?? null,
        headline: (v.headline || campaign.name).slice(0, 160),
        primaryText: (v.primaryText || campaign.name).slice(0, 1_900),
        callToAction: (v.callToAction || 'Learn More').slice(0, 60),
        landingUrl: input.landingUrl ?? null,
        status: 'draft',
      })
      createdIds.push(row.id)
    }

    return { createdCount: createdIds.length, creativeIds: createdIds }
  },
)

const syncAbmAudience = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Builds or refreshes a target audience from Pipeline accounts and leads, leaves out suppressed contacts, and sends it privacy-hashed (SHA-256) to the chosen Meta or LinkedIn ad account; contacts suppressed since the last send are taken out there too.',
    input: {
      audienceId: f.string({ maxLength: 120, label: 'Existing audience to refresh' }),
      name: f.string({ maxLength: 180, label: 'Audience name (required when creating)' }),
      network: f.enum(AD_NETWORKS, { required: true, label: 'Target ad network' }),
      market: f.string({ maxLength: 200, label: 'Optional Playbooks market filter' }),
      tierFilter: f.enum(ACCOUNT_TIERS, { label: 'Optional account tier filter' }),
    },
  },
  async (input, ctx) => {
    await requireBuyerOrAdmin(ctx.user.role, ctx.access)
    const existing = input.audienceId ? await ctx.db.collection('abmAudiences').get(input.audienceId) : null
    if (input.audienceId && !existing) throw new OpenBaseError(404, 'not_found', 'Audience not found.')
    if (!existing && !input.name?.trim()) {
      throw new OpenBaseError(400, 'missing_name', 'Give the new audience a name.')
    }

    const network = (existing?.network ?? input.network) as AdNetwork
    const market = existing ? existing.market ?? null : input.market ?? null
    const tierFilter = existing ? existing.tierFilter ?? null : input.tierFilter ?? null
    const audienceName = existing?.name ?? input.name!.trim()

    const [accounts, leads] = await Promise.all([listAllContract(ctx.formats, 'account@1'), listAllContract(ctx.formats, 'lead@1')])
    const tierAccounts = new Set(
      accounts.filter((a) => (!market || a.market === market) && a.tier === tierFilter && typeof a.ref === 'string').map((a) => String(a.ref)),
    )

    const members = new Set<string>()
    const removals = new Set<string>()
    for (const lead of leads) {
      if (market && lead.market && lead.market !== market) continue
      if (tierFilter && !(typeof lead.account === 'string' && tierAccounts.has(lead.account))) continue
      const email = typeof lead.email === 'string' ? normalizeEmail(lead.email) : ''
      if (!email.includes('@')) continue
      const suppressed =
        lead.suppressionState === 'suppressed' ||
        lead.state === 'suppressed' ||
        (await callContract<{ suppressed: boolean }>(ctx.formats, 'lead@1', 'checkSuppression', { email }))?.suppressed === true
      ;(suppressed ? removals : members).add(await hashEmail(email))
    }
    for (const hash of members) removals.delete(hash)

    let syncState: SyncState
    let syncError: string | null = null
    let externalAudienceId = existing?.syncState ? existing.externalAudienceId ?? null : null
    let lastSyncedAt = existing?.syncState ? existing.lastSyncedAt ?? null : null

    const ready = await readyToSend(ctx, network, market)
    if (!ready.ready) {
      syncState = ready.state
      syncError = ready.reason
    } else {
      const transfer = await syncAudienceToNetwork(ctx.connectors, {
        network: ready.network,
        account: ready.account,
        adAccountId: ready.adAccountId,
        audienceName,
        existingExternalId: externalAudienceId,
        addHashes: [...members],
        // Removal only matters where the audience exists already.
        removeHashes: externalAudienceId ? [...removals] : [],
      })
      if (transfer.ok) {
        syncState = 'transferred'
        externalAudienceId = transfer.externalAudienceId
        lastSyncedAt = new Date().toISOString()
      } else {
        syncState = 'failed'
        syncError = transfer.error
      }
    }

    const fields = {
      hashedMemberCount: members.size,
      excludedSuppressedCount: removals.size,
      externalAudienceId,
      syncState,
      syncError,
      lastSyncedAt,
    }
    const audience = existing
      ? await ctx.db.collection('abmAudiences').update(existing.id, fields)
      : await ctx.db.collection('abmAudiences').insert({ name: audienceName, network, market, tierFilter, status: 'active', ...fields })

    return { audience, syncState, syncError, hashedMemberCount: members.size, excludedSuppressedCount: removals.size }
  },
)

const recordCampaignMetrics = defineAction(
  app,
  {
    effect: 'write',
    description: 'Appends daily impressions, clicks, spend and conversions to spendJournal and updates Playbooks message outcomes.',
    input: {
      campaignId: f.string({ required: true, maxLength: 120, label: 'Campaign ID' }),
      impressions: f.number({ required: true, min: 0, integer: true, label: 'Impressions' }),
      clicks: f.number({ required: true, min: 0, integer: true, label: 'Clicks' }),
      spendMinor: f.number({ required: true, min: 0, integer: true, label: 'Spend (minor units)' }),
      conversionsCount: f.number({ min: 0, integer: true, label: 'Conversions count' }),
      reportDate: f.string({ maxLength: 20, label: 'Report date (YYYY-MM-DD)' }),
    },
  },
  async (input, ctx) => {
    await requireBuyerOrAdmin(ctx.user.role, ctx.access)
    const campaign = await ctx.db.collection('campaigns').get(input.campaignId)
    if (!campaign) throw new OpenBaseError(404, 'not_found', 'Campaign not found.')

    const entry = await ctx.db.collection('spendJournal').insert({
      campaign: campaign.id,
      impressions: input.impressions,
      clicks: input.clicks,
      spendMinor: input.spendMinor,
      currency: campaign.currency,
      conversionsCount: input.conversionsCount ?? 0,
      reportDate: input.reportDate?.trim() || null,
      source: 'manual',
    })

    if (campaign.message && (input.conversionsCount ?? 0) > 0) {
      await callContract(ctx.formats, 'message@1', 'recordOutcome', {
        message: campaign.message,
        channel: 'ads',
        kind: 'positive_reply',
      })
    }

    return { entry }
  },
)

type PerformanceResult = {
  configId: string
  network: AdNetwork
  market: string | null
  syncState: SyncState
  recordedCount: number
  unmatchedCampaigns: string[]
  error: string | null
}

async function performPerformanceSync(params: { network?: AdNetwork | null; reportDate?: string | null }, ctx: TransferCtx) {
  const reportDate = params.reportDate?.trim() || yesterdayIsoDate()
  if (!ISO_DATE.test(reportDate)) throw new OpenBaseError(400, 'invalid_date', 'The report date must look like 2026-01-31.')
  const [configs, allCampaigns, existingEntries] = await Promise.all([
    ctx.db.collection('networkConfig').list({ limit: 100 }),
    ctx.db.collection('campaigns').list({ limit: 500 }),
    ctx.db.collection('spendJournal').list({ where: { reportDate, source: 'connector' }, limit: 500 }),
  ])
  const recorded = new Set(existingEntries.map((e) => e.campaign))
  const results: PerformanceResult[] = []

  for (const cfg of configs) {
    const network = cfg.network as AdNetwork
    if (!isConnectorNetwork(network) || (params.network && network !== params.network)) continue
    const result: PerformanceResult = {
      configId: cfg.id,
      network,
      market: cfg.market ?? null,
      syncState: 'not_connected',
      recordedCount: 0,
      unmatchedCampaigns: [],
      error: null,
    }
    results.push(result)
    const ready = await readyToSend(ctx, network, cfg.market ?? null)
    if (!ready.ready) {
      result.syncState = ready.state
      result.error = ready.reason
      await ctx.db.collection('networkConfig').update(cfg.id, { lastPerformanceSyncState: ready.state, lastPerformanceSyncError: ready.reason })
      continue
    }
    const fetched = await fetchCampaignPerformanceFromNetwork(ctx.connectors, {
      network,
      account: ready.account,
      adAccountId: ready.adAccountId,
      reportDate,
    })
    if (!fetched.ok) {
      result.syncState = 'failed'
      result.error = fetched.error
      await ctx.db.collection('networkConfig').update(cfg.id, { lastPerformanceSyncState: 'failed', lastPerformanceSyncError: fetched.error })
      continue
    }

    const scoped = allCampaigns.filter((c) => c.network === network && (!cfg.market || c.market === cfg.market))
    for (const row of fetched.rows) {
      const byName = row.campaignName?.trim().toLowerCase()
      const matched =
        scoped.find((c) => c.externalCampaignId === row.campaignId) ??
        (byName ? scoped.find((c) => !c.externalCampaignId && c.name.trim().toLowerCase() === byName) : undefined)
      if (!matched) {
        if (row.spendMinor > 0 || row.clicks > 0) result.unmatchedCampaigns.push(row.campaignName ?? row.campaignId)
        continue
      }
      if (recorded.has(matched.id)) continue
      if (!matched.externalCampaignId) await ctx.db.collection('campaigns').update(matched.id, { externalCampaignId: row.campaignId })
      await ctx.db.collection('spendJournal').insert({
        campaign: matched.id,
        impressions: row.impressions,
        clicks: row.clicks,
        spendMinor: row.spendMinor,
        currency: row.currency ?? ready.currency ?? matched.currency,
        conversionsCount: row.conversionsCount,
        reportDate,
        source: 'connector',
      })
      recorded.add(matched.id)
      result.recordedCount++
      if (matched.message && row.conversionsCount > 0) {
        await callContract(ctx.formats, 'message@1', 'recordOutcome', { message: matched.message, channel: 'ads', kind: 'positive_reply' })
      }
    }
    result.syncState = 'transferred'
    const note = result.unmatchedCampaigns.length
      ? `Not in Ads, so not counted: ${result.unmatchedCampaigns.slice(0, 5).join(', ')}${result.unmatchedCampaigns.length > 5 ? ' …' : ''}. Create a campaign with the same name to include it.`
      : null
    await ctx.db.collection('networkConfig').update(cfg.id, {
      lastPerformanceSyncAt: new Date().toISOString(),
      lastPerformanceSyncState: 'transferred',
      lastPerformanceSyncError: note?.slice(0, 500) ?? null,
    })
  }
  return { reportDate, results }
}

const syncCampaignPerformance = defineAction(
  app,
  {
    effect: 'write',
    description: 'Reads a day of spend, impressions, clicks and conversions per campaign from the chosen Meta and LinkedIn ad accounts into the spend journal.',
    input: {
      network: f.enum(AD_NETWORKS, { label: 'Optional ad network filter' }),
      reportDate: f.string({ maxLength: 10, label: 'Day as YYYY-MM-DD (default yesterday)' }),
    },
  },
  async (input, ctx) => {
    await requireBuyerOrAdmin(ctx.user.role, ctx.access)
    return performPerformanceSync({ network: (input.network as AdNetwork | undefined) ?? null, reportDate: input.reportDate ?? null }, ctx)
  },
)

type ConversionInput = {
  network: AdNetwork
  market: string | null
  clickId: string
  clickedAt: string | null
  dealRef: string | null
  accountRef: string | null
  leadRef: string | null
  conversionStage: 'meeting' | 'won'
  valueMinor: number
  currency: string
}


/**
 * Tries to send one meeting or won deal. Every try is a journal entry; tries
 * of the same conversion share `eventId`, which the network deduplicates by,
 * and only the latest try counts.
 */
async function attemptConversion(params: ConversionInput, eventId: string, ctx: TransferCtx) {
  let syncState: SyncState
  let syncError: string | null = null
  let externalReceiptId: string | null = null
  const ready = await readyToSend(ctx, params.network, params.market)
  if (!ready.ready) {
    syncState = ready.state
    syncError = ready.reason
  } else if (!ready.conversionTargetId) {
    syncState = 'not_connected'
    syncError = `Choose a ${AD_CONNECTOR_SPECS[ready.network].conversionTargetLabel} under Ad accounts; until then won deals stay in Ads.`
  } else {
    const lead = params.leadRef ? ((await ctx.formats.get(params.leadRef).catch(() => null)) as Record<string, unknown> | null) : null
    const email = typeof lead?.email === 'string' && lead.email.includes('@') ? lead.email : null
    const now = Date.now()
    const res = await uploadOfflineConversionToNetwork(ctx.connectors, {
      network: ready.network,
      account: ready.account,
      conversionTargetId: ready.conversionTargetId,
      clickId: params.clickId,
      clickedAtMs: params.clickedAt ? Date.parse(params.clickedAt) || now : now,
      conversionStage: params.conversionStage,
      valueMinor: params.valueMinor,
      currency: params.currency,
      eventId,
      hashedEmail: email ? await hashEmail(email) : null,
      happenedAtMs: now,
    })
    if (res.ok) {
      syncState = 'transferred'
      externalReceiptId = res.externalReceiptId
    } else {
      syncState = 'failed'
      syncError = res.error
    }
  }
  return { syncState, syncError, externalReceiptId }
}

async function recordConversion(params: ConversionInput, eventId: string, ctx: TransferCtx) {
  const outcome = await attemptConversion(params, eventId, ctx)
  return ctx.db.collection('offlineConversions').insert({ ...params, eventId, ...outcome })
}

function newEventId(params: Pick<ConversionInput, 'network' | 'conversionStage' | 'dealRef' | 'clickId'>): string {
  return safeKey(`ogtm-${params.network}-${params.conversionStage}-${params.dealRef ?? params.clickId}-${crypto.randomUUID().slice(0, 8)}`)
}

function inputOf(entry: { network: string; market?: string | null; clickId: string; clickedAt?: string | null; dealRef?: string | null; accountRef?: string | null; leadRef?: string | null; conversionStage: string; valueMinor: number; currency: string }): ConversionInput {
  return {
    network: entry.network as AdNetwork,
    market: entry.market ?? null,
    clickId: entry.clickId,
    clickedAt: entry.clickedAt ?? null,
    dealRef: entry.dealRef ?? null,
    accountRef: entry.accountRef ?? null,
    leadRef: entry.leadRef ?? null,
    conversionStage: entry.conversionStage === 'meeting' ? 'meeting' : 'won',
    valueMinor: entry.valueMinor,
    currency: entry.currency,
  }
}

/** The latest try of every conversion; captured clicks and entries from before tries had an event ID stand alone. */
function latestTries<T extends { id: string; eventId?: string | null; createdAt: string }>(entries: T[]): T[] {
  const latest = new Map<string, T>()
  for (const e of entries) {
    const key = e.eventId ?? e.id
    const seen = latest.get(key)
    if (!seen || seen.createdAt < e.createdAt) latest.set(key, e)
  }
  return [...latest.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
}

const uploadOfflineConversion = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Records a meeting or won deal for a captured ad click and sends it to the chosen Meta pixel or LinkedIn conversion; records plainly when and why it was not sent.',
    input: {
      network: f.enum(AD_NETWORKS, { required: true, label: 'Ad network' }),
      market: f.string({ maxLength: 200, label: 'Playbooks market ref (optional)' }),
      clickId: f.string({ required: true, maxLength: 200, label: 'Captured click ID' }),
      conversionStage: f.enum(['meeting', 'won'], { required: true, label: 'Conversion stage' }),
      valueMinor: f.number({ required: true, min: 0, integer: true, label: 'Attributed value (minor units)' }),
      currency: f.string({ maxLength: 3, label: 'Currency (default USD)' }),
      dealRef: f.string({ maxLength: 300, label: 'Pipeline deal ref (deal@1)' }),
      accountRef: f.string({ maxLength: 300, label: 'Pipeline account ref (account@1)' }),
      leadRef: f.string({ maxLength: 300, label: 'Pipeline lead ref (lead@1)' }),
    },
  },
  async (input, ctx) => {
    await requireBuyerOrAdmin(ctx.user.role, ctx.access)
    const clickId = input.clickId.trim()
    const [click] = await ctx.db.collection('offlineConversions').list({
      where: { clickId, conversionStage: 'click_captured' },
      orderBy: { field: 'createdAt', direction: 'desc' },
      limit: 1,
    })
    const params: ConversionInput = {
      network: input.network as AdNetwork,
      market: input.market ?? click?.market ?? null,
      clickId,
      clickedAt: click?.createdAt ?? null,
      dealRef: input.dealRef ?? null,
      accountRef: input.accountRef ?? click?.accountRef ?? null,
      leadRef: input.leadRef ?? click?.leadRef ?? null,
      conversionStage: input.conversionStage,
      valueMinor: input.valueMinor,
      currency: (input.currency ?? 'USD').toUpperCase(),
    }
    return { conversion: await recordConversion(params, newEventId(params), ctx) }
  },
)

const retryConversion = defineAction(
  app,
  {
    effect: 'write',
    description: 'Tries again to send a meeting or won deal that was not sent; the network counts it once even if an earlier try arrived.',
    input: {
      id: f.string({ required: true, maxLength: 120, label: 'Conversion entry' }),
    },
  },
  async (input, ctx) => {
    await requireBuyerOrAdmin(ctx.user.role, ctx.access)
    const entry = await ctx.db.collection('offlineConversions').get(input.id)
    if (!entry || entry.conversionStage === 'click_captured') throw new OpenBaseError(404, 'not_found', 'Conversion not found.')
    const eventId = entry.eventId ?? newEventId(inputOf(entry))
    const [latest] = await ctx.db.collection('offlineConversions').list({ where: { eventId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 1 })
    if ((latest ?? entry).syncState === 'transferred') throw new OpenBaseError(409, 'already_sent', 'This conversion was sent already.')
    return { conversion: await recordConversion(inputOf(entry), eventId, ctx) }
  },
)

/** Sends conversions that waited for an admin's approval, once the network can be reached; a try that would only wait again adds no entry. */
async function retryWaitingConversions(ctx: TransferCtx): Promise<number> {
  const waiting = await ctx.db.collection('offlineConversions').list({
    where: { syncState: 'pending' },
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 100,
  })
  let sent = 0
  for (const entry of waiting) {
    if (!entry.eventId || entry.conversionStage === 'click_captured') continue
    const [latest] = await ctx.db.collection('offlineConversions').list({ where: { eventId: entry.eventId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 1 })
    if (latest && latest.id !== entry.id) continue
    const outcome = await attemptConversion(inputOf(entry), entry.eventId, ctx)
    if (outcome.syncState === 'pending') continue
    await ctx.db.collection('offlineConversions').insert({ ...inputOf(entry), eventId: entry.eventId, ...outcome })
    if (outcome.syncState === 'transferred') sent++
  }
  return sent
}

const handleClickWebhook = defineAction(
  app,
  {
    effect: 'write',
    hook: true,
    description:
      'Takes landing-page sign-ups carrying gclid, li_fat_id, fbclid or ttclid, adds the lead to Pipeline with the click and keeps the click for a later won deal.',
    input: {
      target: f.string({ required: true, maxLength: 120, label: 'Webhook target' }),
      payload: f.json({
        label: 'Landing page click payload',
        description: 'JSON with email, name, companyName, domain, market and gclid / li_fat_id / fbclid / ttclid.',
      }),
    },
  },
  async (input, ctx) => {
    const raw = (input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload) ? input.payload : {}) as Record<string, unknown>
    const email = typeof raw.email === 'string' ? normalizeEmail(raw.email) : ''
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      throw new OpenBaseError(400, 'invalid_email', 'The click needs a valid email address.')
    }
    const attr = detectClickAttribution(raw)
    if (!attr) throw new OpenBaseError(400, 'missing_click_id', 'Send gclid, li_fat_id, fbclid, ttclid or network with clickId.')
    if (attr.clickId.length > 200) throw new OpenBaseError(400, 'invalid_click_id', 'The click ID is longer than 200 characters.')

    const name = (typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : email).slice(0, 160)
    const domain = normalizeDomain(typeof raw.domain === 'string' && raw.domain ? raw.domain : email.split('@')[1] ?? '')
    const market = typeof raw.market === 'string' && raw.market.trim() ? raw.market.trim().slice(0, 200) : null
    const companyName = typeof raw.companyName === 'string' && raw.companyName.trim() ? raw.companyName.trim().slice(0, 200) : null

    const ingested = await callContract<{ id: string; account?: string | null; suppressed: boolean }>(
      ctx.formats,
      'lead@1',
      'ingest',
      {
        email,
        name,
        ...(companyName ? { companyName } : {}),
        ...(domain.includes('.') ? { domain } : {}),
        ...(market ? { market } : {}),
        basis: 'consent',
        source: `ads:${attr.network}`,
        clickId: attr.clickId,
        clickNetwork: attr.network,
      },
      { idempotencyKey: safeKey(`click-lead:${attr.network}:${attr.clickId}`) },
    )

    const accountRef = ingested?.account ?? null
    if (accountRef) {
      await callContract(
        ctx.formats,
        'account@1',
        'signal',
        {
          account: accountRef,
          kind: 'paid_ad_conversion',
          source: `ads:${attr.network}`,
          weight: 30,
          summary: `Signed up from a ${NETWORK_LABELS[attr.network]} ad.`,
        },
        { idempotencyKey: safeKey(`click-sig:${attr.network}:${attr.clickId}`) },
      )
    }

    const logged = await ctx.db.collection('offlineConversions').insert({
      network: attr.network,
      market,
      clickId: attr.clickId,
      clickedAt: new Date().toISOString(),
      accountRef,
      leadRef: ingested?.id ?? null,
      conversionStage: 'click_captured',
      valueMinor: 0,
      currency: 'USD',
    })
    return { ok: true, network: attr.network, clickId: attr.clickId, leadRef: ingested?.id ?? null, conversionId: logged.id }
  },
)

const accountAdsView = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns the ad clicks of an account and whether its meetings and won deals reached the ad network.',
    input: {
      ref: f.string({ required: true, maxLength: 300, label: 'Account contract ref' }),
    },
  },
  async (input, ctx) => {
    const entries = await ctx.db.collection('offlineConversions').list({
      where: { accountRef: input.ref },
      orderBy: { field: 'createdAt', direction: 'desc' },
      limit: 100,
    })
    return { conversions: latestTries(entries).slice(0, 30) }
  },
)

const adsOverview = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns active campaigns, spend, audience reach, won revenue from ad clicks, ROAS and how many audiences and conversions reached the networks.',
    input: {},
  },
  async (_input, ctx) => {
    const [campaignList, audienceList, spendList, convList] = await Promise.all([
      ctx.db.collection('campaigns').list({ limit: 500 }),
      ctx.db.collection('abmAudiences').list({ limit: 500 }),
      ctx.db.collection('spendJournal').list({ limit: 500 }),
      ctx.db.collection('offlineConversions').list({ limit: 500 }),
    ])
    const tries = latestTries(convList).filter((c) => c.conversionStage !== 'click_captured')
    const won = tries.filter((c) => c.conversionStage === 'won')
    const totalSpendMinor = spendList.reduce((acc, s) => acc + s.spendMinor, 0)
    const attributedRevenueMinor = won.reduce((acc, c) => acc + c.valueMinor, 0)
    const countState = (state: SyncState) => tries.filter((c) => c.syncState === state).length
    return {
      activeCampaignsCount: campaignList.filter((c) => c.status === 'active').length,
      totalSpendMinor,
      totalClicks: spendList.reduce((acc, s) => acc + s.clicks, 0),
      attributedRevenueMinor,
      wonConversionsCount: won.length,
      roas: totalSpendMinor > 0 ? Number((attributedRevenueMinor / totalSpendMinor).toFixed(2)) : 0,
      totalHashedReach: audienceList.filter((a) => a.status === 'active').reduce((acc, a) => acc + (a.hashedMemberCount ?? 0), 0),
      transferredAudiencesCount: audienceList.filter((a) => a.syncState === 'transferred').length,
      failedAudiencesCount: audienceList.filter((a) => a.syncState === 'failed').length,
      transferredConversionsCount: countState('transferred'),
      failedConversionsCount: countState('failed'),
      pendingConversionsCount: countState('pending'),
      localOnlyConversionsCount: tries.filter((c) => c.syncState === 'not_connected' || !c.syncState).length,
      _widget: widget('roasPulse', {}),
    }
  },
)

const formChoices = defineAction(
  app,
  {
    effect: 'read',
    description: 'Lists the Playbooks markets and messaging angles a campaign can be scoped to, by name, and whether accounts exist in Pipeline yet.',
    input: {},
  },
  async (_input, ctx) => {
    const [markets, messages, accounts] = await Promise.all([
      listContract(ctx.formats, 'market@1', 100).catch(() => []),
      listContract(ctx.formats, 'message@1', 100).catch(() => []),
      listContract(ctx.formats, 'account@1', 1).catch(() => []),
    ])
    return {
      markets: markets
        .filter((m) => typeof m.ref === 'string')
        .map((m) => ({ value: String(m.ref), label: String(m.name ?? m.code ?? 'Market'), currency: typeof m.currency === 'string' ? m.currency : null })),
      messages: messages
        .filter((m) => typeof m.ref === 'string')
        .map((m) => ({ value: String(m.ref), label: String(m.name ?? 'Angle'), market: typeof m.market === 'string' ? m.market : null })),
      hasAccounts: accounts.length > 0,
    }
  },
)

const onDealWon = defineTrigger(
  app,
  {
    on: { contract: 'deal@1', event: 'won' },
    as: 'actor',
    description: 'When a deal whose account came from an ad click is won, sends its value to the ad network of that click.',
  },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const deal = (await ctx.formats.get(event.ref)) as Record<string, unknown> | null
    const accountRef = typeof deal?.account === 'string' ? deal.account : null
    if (!deal || !accountRef) return
    const already = await ctx.db.collection('offlineConversions').list({ where: { dealRef: event.ref, conversionStage: 'won' }, limit: 1 })
    if (already.length) return
    const [click] = await ctx.db.collection('offlineConversions').list({
      where: { accountRef, conversionStage: 'click_captured' },
      orderBy: { field: 'createdAt', direction: 'desc' },
      limit: 1,
    })
    if (!click) return
    const params: ConversionInput = {
      network: click.network as AdNetwork,
      market: typeof deal.market === 'string' && deal.market.trim() ? deal.market.trim() : click.market ?? null,
      clickId: click.clickId,
      clickedAt: click.clickedAt ?? click.createdAt,
      dealRef: event.ref,
      accountRef,
      leadRef: click.leadRef ?? null,
      conversionStage: 'won',
      valueMinor: Math.max(0, Math.round(Number(deal.amount ?? 0) * 100)),
      currency: String(deal.currency ?? 'USD').toUpperCase().slice(0, 3),
    }
    await recordConversion(params, safeKey(`ogtm-won-${event.ref}`), ctx)
  },
)

const syncDailyPerformance = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '06:30' },
    as: 'app',
    description:
      'Every morning reads yesterday’s campaign spend, clicks and conversions from the Meta and LinkedIn ad accounts granted to Ads, and sends won deals that waited for an admin’s approval.',
  },
  async (_event, ctx) => {
    await performPerformanceSync({}, ctx)
    await retryWaitingConversions(ctx)
  },
)

export const actions = {
  listNetworkAccounts,
  listConversionTargets,
  configureAdNetwork,
  createCampaign,
  generateAdCreatives,
  syncAbmAudience,
  recordCampaignMetrics,
  syncCampaignPerformance,
  uploadOfflineConversion,
  retryConversion,
  handleClickWebhook,
  accountAdsView,
  adsOverview,
  formChoices,
}

export const triggers = {
  onDealWon,
  syncDailyPerformance,
}

export default createWorker(app, { actions, triggers })
