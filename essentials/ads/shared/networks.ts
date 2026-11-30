import type { AD_NETWORKS } from './contracts'

export type AdNetwork = (typeof AD_NETWORKS)[number]

export const SYNC_STATES = ['not_connected', 'pending', 'transferred', 'failed'] as const
export type SyncState = (typeof SYNC_STATES)[number]

export const CONNECTOR_SCOPES = ['personal', 'workspace'] as const
export type ConnectorScope = (typeof CONNECTOR_SCOPES)[number]

export const SPEND_SOURCES = ['manual', 'connector'] as const
export type SpendSource = (typeof SPEND_SOURCES)[number]

// Pinned on purpose: Meta keeps a Graph version about two years, LinkedIn a
// monthly version at least one year. Move both forward together with the tests.
export const META_API_VERSION = 'v23.0'
export const LINKEDIN_API_VERSION = '202607'

export const AD_CONNECTORS = ['meta', 'linkedin'] as const
export type ConnectorNetwork = (typeof AD_CONNECTORS)[number]

export type AdConnectorSpec = {
  network: ConnectorNetwork
  connector: ConnectorNetwork
  name: string
  origin: string
  originPurpose: string
  adAccountLabel: string
  conversionTargetLabel: string
}

export const AD_CONNECTOR_SPECS: Record<ConnectorNetwork, AdConnectorSpec> = {
  meta: {
    network: 'meta',
    connector: 'meta',
    name: 'Meta',
    origin: 'https://graph.facebook.com',
    originPurpose:
      'Sends audiences of privacy-hashed contacts and won deals to the Meta ad accounts people choose, and reads daily campaign spend, clicks and conversions.',
    adAccountLabel: 'Meta ad account',
    conversionTargetLabel: 'Meta pixel or dataset for won deals',
  },
  linkedin: {
    network: 'linkedin',
    connector: 'linkedin',
    name: 'LinkedIn',
    origin: 'https://api.linkedin.com',
    originPurpose:
      'Sends audiences of privacy-hashed contacts and won deals to the LinkedIn ad accounts people choose, and reads daily campaign spend, clicks and conversions.',
    adAccountLabel: 'LinkedIn ad account',
    conversionTargetLabel: 'LinkedIn conversion for won deals',
  },
}

export const NETWORK_LABELS: Record<AdNetwork, string> = {
  google: 'Google Ads',
  linkedin: 'LinkedIn Ads',
  meta: 'Meta Ads',
  tiktok: 'TikTok Ads',
}

export const UNSUPPORTED_NETWORK_REASONS: Record<'google' | 'tiktok', string> = {
  google:
    'OpenBase.one cannot connect Google Ads accounts yet. Campaigns, audiences, clicks and won deals for Google Ads stay in this app and are not sent to Google.',
  tiktok:
    'The TikTok connection in OpenBase.one publishes videos only and cannot reach TikTok ad accounts. Campaigns, audiences, clicks and won deals for TikTok Ads stay in this app and are not sent to TikTok.',
}

export function isConnectorNetwork(network: AdNetwork): network is ConnectorNetwork {
  return network === 'meta' || network === 'linkedin'
}

export function unsupportedReason(network: AdNetwork): string | null {
  if (network === 'google') return UNSUPPORTED_NETWORK_REASONS.google
  if (network === 'tiktok') return UNSUPPORTED_NETWORK_REASONS.tiktok
  return null
}

export const SYNC_STATE_LABELS: Record<SyncState, string> = {
  not_connected: 'Not sent',
  pending: 'Waiting',
  transferred: 'Sent',
  failed: 'Failed',
}

export function normalizeAdAccountId(network: ConnectorNetwork, raw: string): string | null {
  const trimmed = raw.trim()
  if (network === 'meta') {
    const digits = trimmed.replace(/^act_/i, '')
    return /^\d{5,20}$/.test(digits) ? digits : null
  }
  const digits = trimmed.replace(/^urn:li:sponsoredAccount:/i, '')
  return /^\d{3,20}$/.test(digits) ? digits : null
}

export function normalizeConversionTargetId(network: ConnectorNetwork, raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (network === 'meta') return /^\d{5,25}$/.test(trimmed) ? trimmed : null
  if (/^urn:lla:llaPartnerConversion:\d{1,25}$/.test(trimmed)) return trimmed
  if (/^\d{1,25}$/.test(trimmed)) return `urn:lla:llaPartnerConversion:${trimmed}`
  return null
}
