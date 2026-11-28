import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import {
  ACCOUNT_TIERS,
  AD_NETWORKS,
  accountContract,
  dealContract,
  leadContract,
  marketContract,
  messageContract,
} from './shared/contracts'
import { knowledgeContract } from './shared/knowledge'

export { ACCOUNT_TIERS, AD_NETWORKS }
export const MODEL = 'anthropic/claude-sonnet-5.5'

export const CAMPAIGN_STATUSES = ['draft', 'active', 'paused', 'ended'] as const
export const AUDIENCE_STATUSES = ['active', 'paused', 'archived'] as const
export const CREATIVE_STATUSES = ['draft', 'approved', 'live', 'retired'] as const

export const networkConfig = defineCollection({
  label: 'Ad network credentials & webhooks',
  classification: 'sensitive',
  writes: 'actions',
  access: {
    read: ['role:buyer', 'admin', 'app'],
    write: ['admin', 'app'],
    sensitive: ['role:buyer', 'admin', 'app'],
  },
  unique: [['network']],
  fields: {
    network: f.enum(AD_NETWORKS, { required: true, label: 'Ad network' }),
    apiEndpointUrl: f.string({ required: true, maxLength: 500, label: 'Network API base URL' }),
    customerAccountId: f.string({ required: true, maxLength: 160, label: 'Ad account / customer ID' }),
    apiToken: f.string({ maxLength: 1_000, sensitive: 'personal', label: 'OAuth / developer API token' }),
    clickHookId: f.string({ maxLength: 120, label: 'Click capture webhook ID' }),
    clickHookUrl: f.string({ maxLength: 500, label: 'Click capture webhook URL' }),
  },
})

export const campaigns = defineCollection({
  label: 'Paid ad campaigns',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:buyer', 'admin', 'app'],
  },
  lifecycle: {
    field: 'status',
    initial: 'draft',
    transitions: {
      launchCampaign: { from: ['draft'], to: 'active', by: ['role:buyer', 'admin', 'app'] },
      pauseCampaign: { from: ['active'], to: 'paused', by: ['role:buyer', 'admin', 'app'] },
      resumeCampaign: { from: ['paused'], to: 'active', by: ['role:buyer', 'admin', 'app'] },
      endCampaign: { from: ['draft', 'active', 'paused'], to: 'ended', by: ['role:buyer', 'admin', 'app'] },
    },
  },
  fields: {
    name: f.string({ required: true, maxLength: 180, search: true, label: 'Campaign name' }),
    network: f.enum(AD_NETWORKS, { required: true, label: 'Network' }),
    market: f.string({ required: true, maxLength: 200, label: 'Playbooks market ref (market@1)' }),
    message: f.string({ maxLength: 200, label: 'Playbooks message ref (message@1)' }),
    dailyBudgetMinor: f.number({ required: true, min: 100, integer: true, label: 'Daily budget (minor units)' }),
    currency: f.string({ required: true, maxLength: 10, label: 'ISO currency' }),
    externalCampaignId: f.string({ maxLength: 160, label: 'External network campaign ID' }),
    status: f.enum(CAMPAIGN_STATUSES, { required: true, label: 'Status' }),
  },
})

export const abmAudiences = defineCollection({
  label: 'Privacy-hashed ABM audiences',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:buyer', 'admin', 'app'],
  },
  lifecycle: {
    field: 'status',
    initial: 'active',
    transitions: {
      pauseAudience: { from: ['active'], to: 'paused', by: ['role:buyer', 'admin', 'app'] },
      resumeAudience: { from: ['paused'], to: 'active', by: ['role:buyer', 'admin', 'app'] },
      archiveAudience: { from: ['active', 'paused'], to: 'archived', by: ['role:buyer', 'admin', 'app'] },
    },
  },
  fields: {
    name: f.string({ required: true, maxLength: 180, search: true, label: 'Audience name' }),
    network: f.enum(AD_NETWORKS, { required: true, label: 'Target network' }),
    market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
    tierFilter: f.enum(ACCOUNT_TIERS, { label: 'Account tier filter' }),
    hashedMemberCount: f.number({ min: 0, integer: true, label: 'SHA-256 hashed members synced' }),
    excludedSuppressedCount: f.number({ min: 0, integer: true, label: 'Suppressed leads excluded' }),
    externalAudienceId: f.string({ maxLength: 160, label: 'Network matched-audience ID' }),
    lastSyncedAt: f.datetime({ label: 'Last synced at' }),
    status: f.enum(AUDIENCE_STATUSES, { required: true, label: 'Status' }),
  },
})

export const creatives = defineCollection({
  label: 'Ad creative variants',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:buyer', 'admin', 'app'],
  },
  lifecycle: {
    field: 'status',
    initial: 'draft',
    transitions: {
      approveCreative: { from: ['draft'], to: 'approved', by: ['role:buyer', 'admin', 'app'] },
      activateCreative: { from: ['approved'], to: 'live', by: ['role:buyer', 'admin', 'app'] },
      retireCreative: { from: ['draft', 'approved', 'live'], to: 'retired', by: ['role:buyer', 'admin', 'app'] },
    },
  },
  fields: {
    campaign: f.ref('campaigns', { required: true, onDelete: 'restrict', label: 'Campaign' }),
    message: f.string({ maxLength: 200, label: 'Playbooks message ref (message@1)' }),
    headline: f.string({ required: true, maxLength: 160, search: true, label: 'Ad headline' }),
    primaryText: f.text({ required: true, maxLength: 2_000, label: 'Primary ad copy' }),
    callToAction: f.string({ required: true, maxLength: 60, label: 'Call to action' }),
    landingUrl: f.string({ maxLength: 500, label: 'Destination URL' }),
    status: f.enum(CREATIVE_STATUSES, { required: true, label: 'Status' }),
  },
})

export const spendJournal = defineCollection({
  label: 'Ad spend & performance journal',
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:buyer', 'admin', 'app'],
  },
  fields: {
    campaign: f.ref('campaigns', { required: true, onDelete: 'restrict', label: 'Campaign' }),
    impressions: f.number({ required: true, min: 0, integer: true, label: 'Impressions' }),
    clicks: f.number({ required: true, min: 0, integer: true, label: 'Clicks' }),
    spendMinor: f.number({ required: true, min: 0, integer: true, label: 'Spend (minor units)' }),
    currency: f.string({ required: true, maxLength: 10, label: 'Currency' }),
    conversionsCount: f.number({ required: true, min: 0, integer: true, label: 'Conversions' }),
  },
})

export const offlineConversions = defineCollection({
  label: 'Offline conversion uploads journal',
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:buyer', 'admin', 'app'],
  },
  fields: {
    network: f.enum(AD_NETWORKS, { required: true, label: 'Ad network' }),
    clickId: f.string({ required: true, maxLength: 200, search: true, label: 'Click ID (gclid / li_fat_id / fbclid / ttclid)' }),
    dealRef: f.string({ maxLength: 300, label: 'Pipeline deal ref (deal@1)' }),
    accountRef: f.string({ maxLength: 300, label: 'Pipeline account ref (account@1)' }),
    leadRef: f.string({ maxLength: 300, label: 'Pipeline lead ref (lead@1)' }),
    conversionStage: f.enum(['click_captured', 'meeting', 'won'], { required: true, label: 'Conversion stage' }),
    valueMinor: f.number({ required: true, min: 0, integer: true, label: 'Attributed value (minor units)' }),
    currency: f.string({ required: true, maxLength: 10, label: 'Currency' }),
    externalReceiptId: f.string({ maxLength: 160, label: 'Network conversion receipt ID' }),
  },
})

export default defineApp({
  name: 'Ads',
  description:
    'Multi-network paid search & social campaigns per market, SHA-256 privacy-hashed ABM audience sync, Brain-grounded creative testing and closed-loop offline revenue conversions for OpenGTM.',
  services: ['ai', 'http'],
  models: [MODEL],
  roles: {
    buyer: {
      label: 'Media Buyer',
      description: 'Manages paid campaigns, ABM audience syncs, ad creative variants and offline conversion uploads.',
      default: 'manager',
    },
  },
  surfaces: {
    'record:account@1': { title: 'Paid ABM & Conversions' },
  },
  collections: {
    networkConfig,
    campaigns,
    abmAudiences,
    creatives,
    spendJournal,
    offlineConversions,
  },
  widgets: {
    roasPulse: {
      title: 'Paid Spend & Offline ROAS',
      description: 'Shows active ad campaigns, total spend, offline closed-won revenue attributed and ROAS.',
    },
  },
  contracts: {
    defines: {
      'market@1': marketContract,
      'message@1': messageContract,
      'account@1': accountContract,
      'lead@1': leadContract,
      'deal@1': dealContract,
      'knowledge@1': knowledgeContract,
    },
    asks: ['market@1', 'message@1', 'account@1', 'lead@1', 'deal@1', 'knowledge@1'],
  },
})
