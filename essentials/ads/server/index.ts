import { f } from '@openbase/app-sdk'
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

type RawFormatsBridge = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: string; result?: unknown }>
  list: (
    format: string,
    query?: { limit?: number },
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

async function sha256Hex(raw: string): Promise<string> {
  const data = new TextEncoder().encode(raw.trim().toLowerCase())
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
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

async function requireBuyerOrAdmin(userRole: string, access: AccessClient): Promise<void> {
  if (userRole === 'admin' || userRole === 'server') return
  const me = await access.me()
  if (me.isAdmin || me.roles.includes('buyer')) return
  throw new OpenBaseError(403, 'forbidden', 'Only Media Buyers or workspace admins can run this action.')
}

function requireAdminOnly(userRole: string): void {
  if (userRole !== 'admin') {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins can configure ad network API credentials and webhooks.')
  }
}

function detectClickAttribution(payload: Record<string, unknown>): {
  network: (typeof AD_NETWORKS)[number]
  clickId: string
} | null {
  if (typeof payload.gclid === 'string' && payload.gclid.trim()) {
    return { network: 'google', clickId: payload.gclid.trim() }
  }
  if (typeof payload.li_fat_id === 'string' && payload.li_fat_id.trim()) {
    return { network: 'linkedin', clickId: payload.li_fat_id.trim() }
  }
  if (typeof payload.fbclid === 'string' && payload.fbclid.trim()) {
    return { network: 'meta', clickId: payload.fbclid.trim() }
  }
  if (typeof payload.ttclid === 'string' && payload.ttclid.trim()) {
    return { network: 'tiktok', clickId: payload.ttclid.trim() }
  }
  if (
    typeof payload.clickId === 'string' &&
    payload.clickId.trim() &&
    typeof payload.network === 'string' &&
    (AD_NETWORKS as readonly string[]).includes(payload.network)
  ) {
    return { network: payload.network as (typeof AD_NETWORKS)[number], clickId: payload.clickId.trim() }
  }
  return null
}

const configureAdNetwork = defineAction(
  app,
  {
    effect: 'write',
    description: 'Configures Google, LinkedIn, Meta or TikTok ad network credentials, requests HTTPS origins and provisions click-ID capture webhooks (admin only).',
    input: {
      network: f.enum(AD_NETWORKS, { required: true, label: 'Ad network' }),
      apiEndpointUrl: f.string({ required: true, maxLength: 500, label: 'Network API base URL' }),
      customerAccountId: f.string({ required: true, maxLength: 160, label: 'Ad account / customer ID' }),
      apiToken: f.string({ maxLength: 1_000, label: 'OAuth / developer API token' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)
    const origin = new URL(input.apiEndpointUrl).origin
    await ctx.http.origins.request({
      origin,
      purpose: `Sync SHA-256 ABM audiences, campaigns and offline conversions with ${input.network}.`,
    })

    const [existing] = await ctx.db.collection('networkConfig').list({ where: { network: input.network }, limit: 1 })
    let clickHookId = existing?.clickHookId ?? null
    let clickHookUrl = existing?.clickHookUrl ?? null
    const existingHook = (await ctx.hooks.list({ target: `clicks:${input.network}` }))[0]
    if (!existingHook || !clickHookUrl) {
      if (existingHook) await ctx.hooks.revoke(existingHook.id)
      const created = await ctx.hooks.create({
        action: 'handleClickWebhook',
        target: `clicks:${input.network}`,
        name: `${input.network} Click-ID Capture`,
      })
      clickHookId = created.hook.id
      clickHookUrl = created.url
    }

    const patch = {
      network: input.network,
      apiEndpointUrl: input.apiEndpointUrl.trim(),
      customerAccountId: input.customerAccountId.trim(),
      apiToken: input.apiToken ?? existing?.apiToken ?? null,
      clickHookId,
      clickHookUrl,
    }
    if (existing) {
      await ctx.db.collection('networkConfig').update(existing.id, patch)
    } else {
      await ctx.db.collection('networkConfig').insert(patch)
    }

    return { configured: true, network: input.network, clickHookUrl: clickHookUrl! }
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
      'Builds or refreshes a SHA-256 privacy-hashed ABM audience from Pipeline accounts and leads, excluding globally suppressed contacts and syncing to the ad network.',
    input: {
      audienceId: f.string({ maxLength: 120, label: 'Existing ABM audience ID to refresh' }),
      name: f.string({ maxLength: 180, label: 'Audience name (required when creating)' }),
      network: f.enum(AD_NETWORKS, { required: true, label: 'Target ad network' }),
      market: f.string({ maxLength: 200, label: 'Optional Playbooks market filter' }),
      tierFilter: f.enum(ACCOUNT_TIERS, { label: 'Optional account tier filter' }),
    },
  },
  async (input, ctx) => {
    await requireBuyerOrAdmin(ctx.user.role, ctx.access)
    const [accounts, leads, netCfgList] = await Promise.all([
      listContract(ctx.formats, 'account@1', 100),
      listContract(ctx.formats, 'lead@1', 100),
      ctx.db.collection('networkConfig').list({ where: { network: input.network }, limit: 1 }),
    ])

    const matchingAccountRefs = new Set<string>()
    const hashedDomains: string[] = []
    for (const acc of accounts) {
      if (input.market && acc.market !== input.market) continue
      if (input.tierFilter && acc.tier !== input.tierFilter) continue
      if (typeof acc.ref === 'string') matchingAccountRefs.add(acc.ref)
      if (typeof acc.domain === 'string' && acc.domain.trim()) {
        hashedDomains.push(await sha256Hex(acc.domain))
      }
    }

    const hashedEmails: string[] = []
    let excludedSuppressedCount = 0
    for (const lead of leads) {
      if (input.market && lead.market && lead.market !== input.market) continue
      if (input.tierFilter && lead.account && !matchingAccountRefs.has(String(lead.account))) continue
      const email = typeof lead.email === 'string' ? normalizeEmail(lead.email) : ''
      if (!email.includes('@')) continue

      if (lead.suppressionState === 'suppressed' || lead.state === 'suppressed') {
        excludedSuppressedCount++
        continue
      }
      const supCheck = await callContract<{ suppressed: boolean }>(ctx.formats, 'lead@1', 'checkSuppression', { email })
      if (supCheck?.suppressed) {
        excludedSuppressedCount++
        continue
      }
      hashedEmails.push(await sha256Hex(email))
    }

    const uniqueHashes = [...new Set([...hashedEmails, ...hashedDomains])]
    let externalAudienceId = `local_${input.network}_${Date.now()}`

    const netCfg = netCfgList[0]
    if (netCfg?.apiEndpointUrl) {
      const res = await ctx.http
        .fetch({
          url: `${netCfg.apiEndpointUrl.replace(/\/$/, '')}/audiences/sync`,
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(netCfg.apiToken ? { authorization: `Bearer ${netCfg.apiToken}` } : {}),
          },
          body: JSON.stringify({
            customerAccountId: netCfg.customerAccountId,
            name: input.name ?? 'OpenGTM ABM Segment',
            sha256Hashes: uniqueHashes,
          }),
        })
        .catch(() => null)
      if (res && res.status >= 200 && res.status < 300) {
        const parsed = safeJsonParse<{ audienceId?: string }>(res.body, {})
        if (parsed.audienceId) externalAudienceId = parsed.audienceId
      }
    }

    if (input.audienceId) {
      const updated = await ctx.db.collection('abmAudiences').update(input.audienceId, {
        hashedMemberCount: uniqueHashes.length,
        excludedSuppressedCount,
        externalAudienceId,
        lastSyncedAt: new Date().toISOString(),
      })
      return {
        audience: updated,
        sha256SampleCount: uniqueHashes.length,
        sampleSha256Hashes: uniqueHashes.slice(0, 5),
        excludedSuppressedCount,
      }
    }

    if (!input.name?.trim()) {
      throw new OpenBaseError(400, 'missing_name', 'Audience name is required when creating a new ABM audience.')
    }

    const created = await ctx.db.collection('abmAudiences').insert({
      name: input.name.trim(),
      network: input.network,
      market: input.market ?? null,
      tierFilter: input.tierFilter ?? null,
      hashedMemberCount: uniqueHashes.length,
      excludedSuppressedCount,
      externalAudienceId,
      lastSyncedAt: new Date().toISOString(),
      status: 'active',
    })

    return {
      audience: created,
      sha256SampleCount: uniqueHashes.length,
      sampleSha256Hashes: uniqueHashes.slice(0, 5),
      excludedSuppressedCount,
    }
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

async function performOfflineConversionUpload(
  params: {
    network: (typeof AD_NETWORKS)[number]
    clickId: string
    dealRef?: string | null
    accountRef?: string | null
    leadRef?: string | null
    conversionStage: 'meeting' | 'won'
    valueMinor: number
    currency: string
  },
  ctx: Pick<ActionContext<(typeof app)['collections']>, 'db' | 'http'>,
) {
  const [netCfg] = await ctx.db.collection('networkConfig').list({ where: { network: params.network }, limit: 1 })
  let externalReceiptId = `queued_${params.network}_${Date.now()}`

  if (netCfg?.apiEndpointUrl) {
    const res = await ctx.http
      .fetch({
        url: `${netCfg.apiEndpointUrl.replace(/\/$/, '')}/conversions/offline`,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(netCfg.apiToken ? { authorization: `Bearer ${netCfg.apiToken}` } : {}),
        },
        body: JSON.stringify({
          customerAccountId: netCfg.customerAccountId,
          clickId: params.clickId,
          conversionName: params.conversionStage === 'won' ? 'Closed_Won_Deal' : 'Qualified_Meeting',
          valueMinor: params.valueMinor,
          currency: params.currency,
          conversionTime: new Date().toISOString(),
        }),
      })
      .catch(() => null)
    if (res && res.status >= 200 && res.status < 300) {
      const parsed = safeJsonParse<{ receiptId?: string }>(res.body, {})
      if (parsed.receiptId) externalReceiptId = parsed.receiptId
    }
  }

  return ctx.db.collection('offlineConversions').insert({
    network: params.network,
    clickId: params.clickId,
    dealRef: params.dealRef ?? null,
    accountRef: params.accountRef ?? null,
    leadRef: params.leadRef ?? null,
    conversionStage: params.conversionStage,
    valueMinor: params.valueMinor,
    currency: params.currency,
    externalReceiptId,
  })
}

const uploadOfflineConversion = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Uploads an attributed meeting or closed-won deal value with its gclid / li_fat_id / fbclid / ttclid back to the ad network so bidding optimizes on real revenue.',
    input: {
      network: f.enum(AD_NETWORKS, { required: true, label: 'Ad network' }),
      clickId: f.string({ required: true, maxLength: 200, label: 'Captured click ID' }),
      conversionStage: f.enum(['meeting', 'won'], { required: true, label: 'Conversion stage' }),
      valueMinor: f.number({ required: true, min: 0, integer: true, label: 'Attributed value (minor units)' }),
      currency: f.string({ maxLength: 10, label: 'Currency (default USD)' }),
      dealRef: f.string({ maxLength: 300, label: 'Pipeline deal ref (deal@1)' }),
      accountRef: f.string({ maxLength: 300, label: 'Pipeline account ref (account@1)' }),
      leadRef: f.string({ maxLength: 300, label: 'Pipeline lead ref (lead@1)' }),
    },
  },
  async (input, ctx) => {
    await requireBuyerOrAdmin(ctx.user.role, ctx.access)
    const conversion = await performOfflineConversionUpload(
      {
        network: input.network,
        clickId: input.clickId.trim(),
        dealRef: input.dealRef ?? null,
        accountRef: input.accountRef ?? null,
        leadRef: input.leadRef ?? null,
        conversionStage: input.conversionStage,
        valueMinor: input.valueMinor,
        currency: (input.currency ?? 'USD').toUpperCase().slice(0, 10),
      },
      ctx,
    )
    return { conversion }
  },
)

const handleClickWebhook = defineAction(
  app,
  {
    effect: 'write',
    hook: true,
    description:
      'Captures paid ad landing-page submissions carrying gclid, li_fat_id, fbclid or ttclid, ingests the lead into Pipeline with click attribution and logs the click.',
    input: {
      target: f.string({ required: true, maxLength: 120, label: 'Webhook target' }),
      payload: f.json({
        label: 'Landing page click payload',
        description: 'JSON payload containing email, name, companyName, domain and gclid / li_fat_id / fbclid / ttclid.',
      }),
    },
  },
  async (input, ctx) => {
    const raw = (input.payload && typeof input.payload === 'object' ? input.payload : {}) as Record<string, unknown>
    const email = raw.email ? normalizeEmail(String(raw.email)) : ''
    const name = String(raw.name ?? email).trim()
    if (!email.includes('@')) {
      throw new OpenBaseError(400, 'invalid_email', 'Click capture webhook requires a valid email.')
    }

    const attr = detectClickAttribution(raw)
    if (!attr) {
      throw new OpenBaseError(400, 'missing_click_id', 'Provide gclid, li_fat_id, fbclid, ttclid or network + clickId.')
    }

    const domain = raw.domain ? normalizeDomain(String(raw.domain)) : normalizeDomain(email.split('@')[1] ?? '')

    const ingested = await callContract<{ id: string; account?: string | null; suppressed: boolean }>(
      ctx.formats,
      'lead@1',
      'ingest',
      {
        email,
        name: name.slice(0, 160),
        ...(raw.companyName ? { companyName: String(raw.companyName).slice(0, 200) } : {}),
        ...(domain.includes('.') ? { domain } : {}),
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
          summary: `Converted on ${attr.network} paid landing page (clickId: ${attr.clickId}).`,
        },
        { idempotencyKey: safeKey(`click-sig:${attr.network}:${attr.clickId}`) },
      )
    }

    const logged = await ctx.db.collection('offlineConversions').insert({
      network: attr.network,
      clickId: attr.clickId,
      accountRef,
      leadRef: ingested?.id ?? null,
      conversionStage: 'click_captured',
      valueMinor: 0,
      currency: 'USD',
      externalReceiptId: null,
    })

    return {
      ok: true,
      network: attr.network,
      clickId: attr.clickId,
      leadRef: ingested?.id ?? null,
      conversionId: logged.id,
    }
  },
)

const accountAdsView = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns attributed paid clicks and uploaded offline revenue conversions for an account@1 record extension surface.',
    input: {
      ref: f.string({ required: true, maxLength: 300, label: 'Account contract ref' }),
    },
  },
  async (input, ctx) => {
    const conversions = await ctx.db.collection('offlineConversions').list({
      where: { accountRef: input.ref },
      orderBy: { field: 'createdAt', direction: 'desc' },
      limit: 30,
    })
    return { conversions }
  },
)

const adsOverview = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns active campaigns, total ad spend, SHA-256 ABM audience reach, offline closed-won revenue and ROAS.',
    input: {},
  },
  async (_input, ctx) => {
    const [campaignList, audienceList, spendList, convList] = await Promise.all([
      ctx.db.collection('campaigns').list({ limit: 100 }),
      ctx.db.collection('abmAudiences').list({ limit: 100 }),
      ctx.db.collection('spendJournal').list({ limit: 200 }),
      ctx.db.collection('offlineConversions').list({ limit: 200 }),
    ])

    const activeCampaignsCount = campaignList.filter((c) => c.status === 'active').length
    const totalSpendMinor = spendList.reduce((acc, s) => acc + s.spendMinor, 0)
    const totalClicks = spendList.reduce((acc, s) => acc + s.clicks, 0)
    const wonConversions = convList.filter((c) => c.conversionStage === 'won')
    const attributedRevenueMinor = wonConversions.reduce((acc, c) => acc + c.valueMinor, 0)
    const roas = totalSpendMinor > 0 ? Number((attributedRevenueMinor / totalSpendMinor).toFixed(2)) : 0
    const totalHashedReach = audienceList
      .filter((a) => a.status === 'active')
      .reduce((acc, a) => acc + (a.hashedMemberCount ?? 0), 0)

    return {
      activeCampaignsCount,
      totalSpendMinor,
      totalClicks,
      attributedRevenueMinor,
      wonConversionsCount: wonConversions.length,
      roas,
      totalHashedReach,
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
    description:
      'Automatically uploads closed-won deal revenue back to the originating ad network when a deal@1 with captured click attribution closes as won.',
  },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const deal = (await ctx.formats.get(event.ref)) as Record<string, unknown> | null
    if (!deal) return
    const accountRef = typeof deal.account === 'string' ? deal.account : null
    if (!accountRef) return

    const capturedClicks = await ctx.db.collection('offlineConversions').list({
      where: { accountRef, conversionStage: 'click_captured' },
      orderBy: { field: 'createdAt', direction: 'desc' },
      limit: 1,
    })
    const originClick = capturedClicks[0]
    if (!originClick) return

    const amountMajor = Number(deal.amount ?? 0)
    const valueMinor = Math.max(0, Math.round(amountMajor * 100))
    const currency = String(deal.currency ?? 'USD').toUpperCase().slice(0, 10)

    await performOfflineConversionUpload(
      {
        network: originClick.network,
        clickId: originClick.clickId,
        dealRef: event.ref,
        accountRef,
        leadRef: originClick.leadRef ?? null,
        conversionStage: 'won',
        valueMinor,
        currency,
      },
      ctx,
    )
  },
)

export const actions = {
  configureAdNetwork,
  createCampaign,
  generateAdCreatives,
  syncAbmAudience,
  recordCampaignMetrics,
  uploadOfflineConversion,
  handleClickWebhook,
  accountAdsView,
  adsOverview,
  formChoices,
}

export const triggers = {
  onDealWon,
}

export default createWorker(app, { actions, triggers })
