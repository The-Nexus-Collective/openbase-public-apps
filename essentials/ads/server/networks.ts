import type { ConnectorsClient, HttpResponse } from '@openbase/app-sdk/server'
import { AD_CONNECTOR_SPECS, LINKEDIN_API_VERSION, META_API_VERSION, type ConnectorNetwork } from '../shared/networks'

export const META_BASE = `https://graph.facebook.com/${META_API_VERSION}`
export const LINKEDIN_BASE = 'https://api.linkedin.com/rest'
const LINKEDIN_HEADERS: Record<string, string> = {
  'linkedin-version': LINKEDIN_API_VERSION,
  'x-restli-protocol-version': '2.0.0',
}

const META_BATCH_SIZE = 10_000
const LINKEDIN_BATCH_SIZE = 5_000
const REQUEST_TIMEOUT_MS = 25_000
const MAX_PAGES = 10

export type DiscoveredAdAccount = { id: string; name: string; currency: string | null }
export type ConversionTarget = { id: string; name: string }

export type CampaignPerformanceRow = {
  campaignId: string
  campaignName: string | null
  impressions: number
  clicks: number
  spendMinor: number
  currency: string | null
  conversionsCount: number
}

export type TransferResult<T> = ({ ok: true } & T) | { ok: false; error: string }

type Answer = { ok: true; res: HttpResponse; data: unknown } | { ok: false; error: string }

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function count(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

function parseJson(body: string): unknown {
  if (!body.trim()) return null
  try {
    return JSON.parse(body) as unknown
  } catch {
    return null
  }
}

function headerValue(headers: Record<string, string>, name: string): string | null {
  const target = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && v.trim()) return v.trim()
  }
  return null
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** Meta and LinkedIn both match on the trimmed, lower-cased address, hashed with SHA-256 as lower-case hex. */
export async function hashEmail(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw.trim().toLowerCase()))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export const META_MISSING_PERMISSION =
  'This Meta connection does not include permission to manage ads. OpenBase.one does not ask Meta for that permission yet, so Ads cannot send anything to Meta.'
export const LINKEDIN_MISSING_PERMISSION =
  'This LinkedIn connection does not include permission to manage ads. OpenBase.one does not ask LinkedIn for that permission yet, so Ads cannot send anything to LinkedIn.'

function metaError(res: HttpResponse): string {
  const err = asRecord(asRecord(parseJson(res.body)).error)
  const code = Number(err.code)
  if (code === 190 || res.status === 401) return 'The Meta connection has expired. Connect Meta again under Connections in the OpenBase.one sidebar.'
  // 10 and 200-299 are Meta's permission errors.
  if (code === 10 || (code >= 200 && code <= 299) || res.status === 403) return META_MISSING_PERMISSION
  if (code === 4 || code === 17 || code === 32 || code === 613 || (code >= 80_000 && code <= 80_014) || res.status === 429) {
    return 'Meta asked Ads to slow down. Try again in a few minutes.'
  }
  const message = text(err.error_user_msg) ?? text(err.message)
  return (message ? `Meta refused: ${message}` : `Meta refused the request (status ${res.status}).`).slice(0, 400)
}

function linkedinError(res: HttpResponse): string {
  if (res.status === 401) return 'The LinkedIn connection has expired. Connect LinkedIn again under Connections in the OpenBase.one sidebar.'
  if (res.status === 403) return LINKEDIN_MISSING_PERMISSION
  if (res.status === 429) return 'LinkedIn asked Ads to slow down. Try again in a few minutes.'
  const message = text(asRecord(parseJson(res.body)).message)
  return (message ? `LinkedIn refused: ${message}` : `LinkedIn refused the request (status ${res.status}).`).slice(0, 400)
}

async function send(
  connectors: ConnectorsClient,
  network: ConnectorNetwork,
  account: string,
  req: { method?: 'GET' | 'POST' | 'DELETE'; url: string; json?: unknown; headers?: Record<string, string> },
): Promise<Answer> {
  const headers: Record<string, string> = { ...(network === 'linkedin' ? LINKEDIN_HEADERS : {}), ...(req.headers ?? {}) }
  if (req.json !== undefined) headers['content-type'] = 'application/json'
  try {
    const res = await connectors.request({
      connector: AD_CONNECTOR_SPECS[network].connector,
      account,
      method: req.method ?? 'GET',
      url: req.url,
      headers,
      ...(req.json !== undefined ? { body: JSON.stringify(req.json) } : {}),
      timeoutMs: REQUEST_TIMEOUT_MS,
    })
    if (res.status >= 200 && res.status < 300) return { ok: true, res, data: parseJson(res.body) }
    return { ok: false, error: network === 'meta' ? metaError(res) : linkedinError(res) }
  } catch (err) {
    const name = AD_CONNECTOR_SPECS[network].name
    const detail = err instanceof Error && err.message.trim() ? `: ${err.message.trim()}` : ''
    return { ok: false, error: `Ads could not reach ${name}${detail}`.slice(0, 400) }
  }
}

/** Meta says which permissions the person granted; without ads permissions every ads call would fail. */
async function metaAdsPermission(connectors: ConnectorsClient, account: string): Promise<TransferResult<{ manage: boolean; read: boolean }>> {
  const res = await send(connectors, 'meta', account, { url: `${META_BASE}/me/permissions` })
  if (!res.ok) return res
  const granted = new Set(
    asArray(asRecord(res.data).data)
      .map(asRecord)
      .filter((p) => p.status === 'granted')
      .map((p) => String(p.permission)),
  )
  return { ok: true, manage: granted.has('ads_management'), read: granted.has('ads_management') || granted.has('ads_read') }
}

export async function discoverAdAccounts(
  connectors: ConnectorsClient,
  network: ConnectorNetwork,
  account: string,
): Promise<TransferResult<{ adAccounts: DiscoveredAdAccount[] }>> {
  if (network === 'meta') {
    const permission = await metaAdsPermission(connectors, account)
    if (!permission.ok) return permission
    if (!permission.read) return { ok: false, error: META_MISSING_PERMISSION }
    const res = await send(connectors, 'meta', account, {
      url: `${META_BASE}/me/adaccounts?fields=account_id,name,currency&limit=100`,
    })
    if (!res.ok) return res
    const adAccounts = asArray(asRecord(res.data).data).flatMap((raw) => {
      const row = asRecord(raw)
      const id = text(row.account_id) ?? text(row.id)?.replace(/^act_/i, '')
      return id ? [{ id, name: text(row.name) ?? id, currency: text(row.currency) }] : []
    })
    return { ok: true, adAccounts }
  }
  const res = await send(connectors, 'linkedin', account, {
    url: `${LINKEDIN_BASE}/adAccounts?q=search&search=(status:(values:List(ACTIVE)))&pageSize=100`,
  })
  if (!res.ok) return res
  const adAccounts = asArray(asRecord(res.data).elements).flatMap((raw) => {
    const row = asRecord(raw)
    const id = text(row.id)
    return id ? [{ id, name: text(row.name) ?? id, currency: text(row.currency) }] : []
  })
  return { ok: true, adAccounts }
}

/** Where won deals go: a Meta pixel (dataset) or a LinkedIn conversion set up for the Conversions API. */
export async function listConversionTargets(
  connectors: ConnectorsClient,
  network: ConnectorNetwork,
  account: string,
  adAccountId: string,
): Promise<TransferResult<{ targets: ConversionTarget[] }>> {
  if (network === 'meta') {
    const res = await send(connectors, 'meta', account, {
      url: `${META_BASE}/act_${encodeURIComponent(adAccountId)}/adspixels?fields=id,name&limit=100`,
    })
    if (!res.ok) return res
    const targets = asArray(asRecord(res.data).data).flatMap((raw) => {
      const row = asRecord(raw)
      const id = text(row.id)
      return id ? [{ id, name: text(row.name) ?? id }] : []
    })
    return { ok: true, targets }
  }
  const urn = encodeURIComponent(`urn:li:sponsoredAccount:${adAccountId}`)
  const res = await send(connectors, 'linkedin', account, { url: `${LINKEDIN_BASE}/conversions?q=account&account=${urn}&count=100` })
  if (!res.ok) return res
  const targets = asArray(asRecord(res.data).elements).flatMap((raw) => {
    const row = asRecord(raw)
    const id = text(row.id)
    const method = text(row.conversionMethod)
    if (!id || (method && method !== 'CONVERSIONS_API')) return []
    return [{ id: `urn:lla:llaPartnerConversion:${id}`, name: text(row.name) ?? id }]
  })
  return { ok: true, targets }
}

/**
 * Creates the network audience once, adds the current members and takes out
 * contacts that are suppressed now, so an opt-out after an earlier transfer
 * leaves the network audience too.
 */
export async function syncAudienceToNetwork(
  connectors: ConnectorsClient,
  params: {
    network: ConnectorNetwork
    account: string
    adAccountId: string
    audienceName: string
    existingExternalId: string | null
    addHashes: string[]
    removeHashes: string[]
  },
): Promise<TransferResult<{ externalAudienceId: string }>> {
  const { network, account } = params
  if (network === 'meta') {
    let audienceId = params.existingExternalId ?? ''
    if (!audienceId) {
      const created = await send(connectors, 'meta', account, {
        method: 'POST',
        url: `${META_BASE}/act_${encodeURIComponent(params.adAccountId)}/customaudiences`,
        json: {
          name: params.audienceName,
          subtype: 'CUSTOM',
          description: 'Target accounts from Pipeline, kept by OpenBase.one Ads',
          customer_file_source: 'USER_PROVIDED_ONLY',
        },
      })
      if (!created.ok) return created
      const id = text(asRecord(created.data).id)
      if (!id) return { ok: false, error: 'Meta created the audience but did not say which one.' }
      audienceId = id
    }
    for (const [method, hashes] of [['POST', params.addHashes], ['DELETE', params.removeHashes]] as const) {
      for (const batch of chunk(hashes, META_BATCH_SIZE)) {
        const res = await send(connectors, 'meta', account, {
          method,
          url: `${META_BASE}/${encodeURIComponent(audienceId)}/users`,
          json: { payload: { schema: 'EMAIL_SHA256', data: batch } },
        })
        if (!res.ok) return res
      }
    }
    return { ok: true, externalAudienceId: audienceId }
  }

  let segmentId = params.existingExternalId ?? ''
  if (!segmentId) {
    const created = await send(connectors, 'linkedin', account, {
      method: 'POST',
      url: `${LINKEDIN_BASE}/dmpSegments`,
      json: {
        name: params.audienceName,
        account: `urn:li:sponsoredAccount:${params.adAccountId}`,
        type: 'USER',
        sourcePlatform: 'LIST_UPLOAD',
        destinations: [{ destination: 'LINKEDIN' }],
      },
    })
    if (!created.ok) return created
    const id = headerValue(created.res.headers, 'x-restli-id') ?? headerValue(created.res.headers, 'x-linkedin-id') ?? text(asRecord(created.data).id)
    if (!id) return { ok: false, error: 'LinkedIn created the audience but did not say which one.' }
    segmentId = id
  }
  const entries = [
    ...params.addHashes.map((hash) => ({ action: 'ADD', userIds: [{ idType: 'SHA256_EMAIL', idValue: hash }] })),
    ...params.removeHashes.map((hash) => ({ action: 'REMOVE', userIds: [{ idType: 'SHA256_EMAIL', idValue: hash }] })),
  ]
  for (const batch of chunk(entries, LINKEDIN_BATCH_SIZE)) {
    const res = await send(connectors, 'linkedin', account, {
      method: 'POST',
      url: `${LINKEDIN_BASE}/dmpSegments/${encodeURIComponent(segmentId)}/users`,
      headers: { 'x-restli-method': 'BATCH_CREATE' },
      json: { elements: batch },
    })
    if (!res.ok) return res
  }
  return { ok: true, externalAudienceId: segmentId }
}

/** ISO 4217 minor-unit fraction digits via Intl.NumberFormat (non-UI network payload conversion). */
export function currencyFractionDigits(currency: string): number {
  const code = currency.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(code)) return 2
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

/** Converts minor units (as carried by deal@2) into the major decimal amount expected by Meta and LinkedIn APIs. */
export function minorUnitsToMajorAmount(valueMinor: number, currency: string): { major: number; formatted: string } {
  const digits = currencyFractionDigits(currency)
  const factor = 10 ** digits
  const major = valueMinor / factor
  return { major: Number(major.toFixed(digits)), formatted: major.toFixed(digits) }
}

/** `fb.1.<click time in ms>.<fbclid>`, as Meta builds the fbc cookie; a value already in that form is kept. */
export function metaFbc(clickId: string, clickedAtMs: number): string {
  const trimmed = clickId.trim()
  if (/^fb\.\d\.\d{13}\..+$/.test(trimmed)) return trimmed
  return `fb.1.${clickedAtMs}.${trimmed}`.slice(0, 512)
}

export async function uploadOfflineConversionToNetwork(
  connectors: ConnectorsClient,
  params: {
    network: ConnectorNetwork
    account: string
    conversionTargetId: string
    clickId: string
    clickedAtMs: number
    conversionStage: 'meeting' | 'won'
    valueMinor: number
    currency: string
    eventId: string
    hashedEmail: string | null
    happenedAtMs: number
  },
): Promise<TransferResult<{ externalReceiptId: string }>> {
  const currency = params.currency.toUpperCase()
  const { major, formatted: amount } = minorUnitsToMajorAmount(params.valueMinor, currency)

  if (params.network === 'meta') {
    const res = await send(connectors, 'meta', params.account, {
      method: 'POST',
      url: `${META_BASE}/${encodeURIComponent(params.conversionTargetId)}/events`,
      json: {
        data: [
          {
            event_name: params.conversionStage === 'won' ? 'Purchase' : 'Schedule',
            event_time: Math.floor(params.happenedAtMs / 1000),
            event_id: params.eventId,
            action_source: 'system_generated',
            user_data: {
              fbc: metaFbc(params.clickId, Math.min(params.clickedAtMs, params.happenedAtMs)),
              ...(params.hashedEmail ? { em: [params.hashedEmail] } : {}),
            },
            custom_data: { value: major, currency, event_source: 'crm' },
          },
        ],
      },
    })
    if (!res.ok) return res
    const body = asRecord(res.data)
    if (count(body.events_received) < 1) return { ok: false, error: 'Meta did not confirm that it received the won deal.' }
    return { ok: true, externalReceiptId: text(body.fbtrace_id) ?? params.eventId }
  }

  const res = await send(connectors, 'linkedin', params.account, {
    method: 'POST',
    url: `${LINKEDIN_BASE}/conversionEvents`,
    json: {
      conversion: params.conversionTargetId,
      conversionHappenedAt: params.happenedAtMs,
      conversionValue: { currencyCode: currency, amount },
      eventId: params.eventId,
      user: {
        userIds: [
          { idType: 'LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID', idValue: params.clickId },
          ...(params.hashedEmail ? [{ idType: 'SHA256_EMAIL', idValue: params.hashedEmail }] : []),
        ],
      },
    },
  })
  if (!res.ok) return res
  return { ok: true, externalReceiptId: headerValue(res.res.headers, 'x-restli-id') ?? params.eventId }
}

// Meta reports the same lead or purchase under several action types (pixel,
// offline, omni); only the summary types are counted so nothing counts twice.
const META_CONVERSION_ACTIONS = new Set(['lead', 'purchase'])

export async function fetchCampaignPerformanceFromNetwork(
  connectors: ConnectorsClient,
  params: { network: ConnectorNetwork; account: string; adAccountId: string; reportDate: string },
): Promise<TransferResult<{ rows: CampaignPerformanceRow[] }>> {
  if (params.network === 'meta') {
    const rows: CampaignPerformanceRow[] = []
    let after: string | null = null
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = new URLSearchParams({
        level: 'campaign',
        fields: 'campaign_id,campaign_name,impressions,clicks,spend,actions,account_currency',
        time_range: JSON.stringify({ since: params.reportDate, until: params.reportDate }),
        limit: '100',
        ...(after ? { after } : {}),
      })
      const res = await send(connectors, 'meta', params.account, {
        url: `${META_BASE}/act_${encodeURIComponent(params.adAccountId)}/insights?${query.toString()}`,
      })
      if (!res.ok) return res
      const body = asRecord(res.data)
      for (const raw of asArray(body.data)) {
        const row = asRecord(raw)
        const campaignId = text(row.campaign_id)
        if (!campaignId) continue
        const conversionsCount = asArray(row.actions)
          .map(asRecord)
          .filter((a) => META_CONVERSION_ACTIONS.has(String(a.action_type)))
          .reduce((sum, a) => sum + count(a.value), 0)
        rows.push({
          campaignId,
          campaignName: text(row.campaign_name),
          impressions: count(row.impressions),
          clicks: count(row.clicks),
          spendMinor: Math.round((Number(row.spend) || 0) * 100),
          currency: text(row.account_currency),
          conversionsCount,
        })
      }
      const paging = asRecord(body.paging)
      after = paging.next ? text(asRecord(paging.cursors).after) : null
      if (!after) break
    }
    return { ok: true, rows }
  }

  const [year, month, day] = params.reportDate.split('-').map(Number)
  if (!year || !month || !day) return { ok: false, error: 'The report date must look like 2026-01-31.' }
  const accountUrn = encodeURIComponent(`urn:li:sponsoredAccount:${params.adAccountId}`)
  const dateRange = `(start:(year:${year},month:${month},day:${day}),end:(year:${year},month:${month},day:${day}))`
  const fields = 'pivotValues,impressions,clicks,costInLocalCurrency,externalWebsiteConversions'
  const res = await send(connectors, 'linkedin', params.account, {
    url: `${LINKEDIN_BASE}/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY&dateRange=${dateRange}&accounts=List(${accountUrn})&fields=${fields}`,
  })
  if (!res.ok) return res
  // Analytics name campaigns only by URN; their names come from the account's campaign list.
  const names = new Map<string, string>()
  const campaigns = await send(connectors, 'linkedin', params.account, {
    url: `${LINKEDIN_BASE}/adAccounts/${encodeURIComponent(params.adAccountId)}/adCampaigns?q=search&pageSize=100`,
  })
  if (campaigns.ok) {
    for (const raw of asArray(asRecord(campaigns.data).elements)) {
      const row = asRecord(raw)
      const id = text(row.id)
      const name = text(row.name)
      if (id && name) names.set(id, name)
    }
  }
  const rows: CampaignPerformanceRow[] = []
  for (const raw of asArray(asRecord(res.data).elements)) {
    const el = asRecord(raw)
    const campaignId = text(asArray(el.pivotValues)[0])?.replace(/^urn:li:sponsoredCampaign:/i, '')
    if (!campaignId) continue
    rows.push({
      campaignId,
      campaignName: names.get(campaignId) ?? null,
      impressions: count(el.impressions),
      clicks: count(el.clicks),
      spendMinor: Math.round((Number(el.costInLocalCurrency) || 0) * 100),
      currency: null,
      conversionsCount: count(el.externalWebsiteConversions),
    })
  }
  return { ok: true, rows }
}
