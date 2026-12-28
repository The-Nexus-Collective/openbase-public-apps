import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import {
  ACCOUNT_TIERS,
  AD_NETWORKS,
  accountContract,
  leadContract,
  marketContract,
  messageContract,
} from './shared/contracts'
import { crmDealContract, organizationContract, personContract } from './shared/crm-contracts'
import { leadV2Contract, targetAccountContract } from './shared/outbound-contracts'
import { knowledgeContract } from './shared/knowledge'
import { AD_CONNECTORS, CONNECTOR_SCOPES, SPEND_SOURCES, SYNC_STATES } from './shared/networks'
import { SURFACE_TITLES } from './shared/surfaces'

export { ACCOUNT_TIERS, AD_NETWORKS, SYNC_STATES }
export const MODEL = 'anthropic/claude-sonnet-5.6'

export const CAMPAIGN_STATUSES = ['draft', 'active', 'paused', 'ended'] as const
export const AUDIENCE_STATUSES = ['active', 'paused', 'archived'] as const
export const CREATIVE_STATUSES = ['draft', 'approved', 'live', 'retired'] as const

export const networkConfig = defineCollection({
  label: 'Ad network accounts & tracking', titles: { de: 'Konten der Werbenetzwerke & Tracking', pl: 'Konta sieci reklamowych i śledzenie', nb: 'Annonsenettverkskontoer og sporing' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    // Buyers write only the daily report status, through syncCampaignPerformance; choosing accounts is admin-only in the action.
    write: ['role:buyer', 'admin', 'app'],
  },
  removed: ['apiEndpointUrl', 'customerAccountId', 'apiToken'],
  fields: {
    network: f.enum(AD_NETWORKS, { required: true, label: 'Ad network' }),
    market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1); empty for all markets' }),
    connectorAccountId: f.string({ maxLength: 160, label: 'Connected account' }),
    connectorAccountLabel: f.string({ maxLength: 200, label: 'Connected account name' }),
    connectorScope: f.enum(CONNECTOR_SCOPES, { label: 'Personal or workspace connection' }),
    adAccountId: f.string({ maxLength: 160, label: 'Ad account ID on the network' }),
    adAccountName: f.string({ maxLength: 200, label: 'Ad account name' }),
    adAccountCurrency: f.string({ maxLength: 10, label: 'Ad account currency' }),
    conversionTargetId: f.string({ maxLength: 200, label: 'Meta pixel or LinkedIn conversion for won deals' }),
    conversionTargetName: f.string({ maxLength: 200, label: 'Name of the pixel or conversion' }),
    clickHookId: f.string({ maxLength: 120, label: 'Click capture webhook ID' }),
    clickHookUrl: f.string({ maxLength: 500, label: 'Click capture webhook URL' }),
    lastPerformanceSyncAt: f.datetime({ label: 'Last performance sync at' }),
    lastPerformanceSyncState: f.enum(SYNC_STATES, { label: 'Last performance sync state' }),
    lastPerformanceSyncError: f.string({ maxLength: 500, label: 'Last performance sync note' }),
  },
})

export const campaigns = defineCollection({
  label: 'Paid ad campaigns', titles: { de: 'Bezahlte Werbekampagnen', pl: 'Płatne kampanie reklamowe', nb: 'Betalte annonsekampanjer' },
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
  label: 'Privacy-hashed ABM audiences', titles: { de: 'Datenschutzgerecht gehashte ABM-Zielgruppen', pl: 'Zahaszowane odbiorcy ABM', nb: 'Personvernhashede ABM-målgrupper' },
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
    hashedMemberCount: f.number({ min: 0, integer: true, label: 'SHA-256 hashed contacts' }),
    excludedSuppressedCount: f.number({ min: 0, integer: true, label: 'Suppressed leads excluded' }),
    externalAudienceId: f.string({ maxLength: 160, label: 'Network audience ID' }),
    syncState: f.enum(SYNC_STATES, { label: 'Sent to the network' }),
    syncError: f.string({ maxLength: 500, label: 'Why it was not sent' }),
    lastSyncedAt: f.datetime({ label: 'Last sent at' }),
    status: f.enum(AUDIENCE_STATUSES, { required: true, label: 'Status' }),
  },
})

export const creatives = defineCollection({
  label: 'Ad creative variants', titles: { de: 'Varianten der Anzeigenmotive', pl: 'Warianty kreacji reklamowych', nb: 'Varianter av annonsemateriell' },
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
  label: 'Ad spend & performance journal', titles: { de: 'Journal zu Werbeausgaben & Leistung', pl: 'Dziennik wydatków i wyników reklam', nb: 'Logg over annonsekostnader og resultater' },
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
    reportDate: f.string({ maxLength: 20, label: 'Report date (YYYY-MM-DD)' }),
    source: f.enum(SPEND_SOURCES, { label: 'Entry source' }),
  },
})

export const offlineConversions = defineCollection({
  label: 'Offline conversion uploads journal', titles: { de: 'Journal der Offline-Conversion-Uploads', pl: 'Dziennik przesyłania konwersji offline', nb: 'Logg over opplasting av offline-konverteringer' },
  kind: 'journal',
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:buyer', 'admin', 'app'],
  },
  fields: {
    network: f.enum(AD_NETWORKS, { required: true, label: 'Ad network' }),
    market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
    clickId: f.string({ required: true, maxLength: 200, search: true, label: 'Click ID (gclid / li_fat_id / fbclid / ttclid)' }),
    dealRef: f.string({ maxLength: 300, label: 'OpenCRM deal ref (deal@2)' }),
    accountRef: f.string({ maxLength: 300, label: 'Legacy Pipeline account ref (account@1)' }),
    organizationRef: f.string({ maxLength: 300, label: 'OpenCRM organization ref (organization@1)' }),
    personRef: f.string({ maxLength: 300, label: 'OpenCRM person ref (person@1)' }),
    targetAccountRef: f.string({ maxLength: 300, label: 'Pipeline target account ref (target-account@1)' }),
    leadRef: f.string({ maxLength: 300, label: 'Pipeline lead ref (lead@2)' }),
    conversionStage: f.enum(['click_captured', 'meeting', 'won'], { required: true, label: 'Conversion stage' }),
    valueMinor: f.number({ required: true, min: 0, integer: true, label: 'Attributed value (minor units)' }),
    currency: f.string({ required: true, maxLength: 10, label: 'Currency' }),
    externalReceiptId: f.string({ maxLength: 160, label: 'Network conversion receipt ID' }),
    eventId: f.string({ maxLength: 160, label: 'Event ID the network deduplicates retries by' }),
    clickedAt: f.datetime({ label: 'Ad clicked at' }),
    syncState: f.enum(SYNC_STATES, { label: 'Sent to the network (empty for a captured click)' }),
    syncError: f.string({ maxLength: 500, label: 'Why it was not sent' }),
  },
})

export const syncState = defineCollection({
  label: 'CRM deal sync cursor', titles: { de: 'Stand des Deal-Abgleichs mit dem CRM', pl: 'Stan synchronizacji szans z CRM', nb: 'Status for avtalesynkronisering med CRM' },
  classification: 'internal',
  writes: 'actions',
  access: {
    read: ['members', 'app'],
    write: ['role:buyer', 'admin', 'app'],
  },
  unique: [['scope']],
  fields: {
    scope: f.enum(['deal_v2'], { required: true, label: 'Sync scope' }),
    cursor: f.string({ maxLength: 2_000, label: 'Last processed deal@2 changes cursor' }),
    lastReconciledAt: f.datetime({ label: 'Last reconciled at' }),
    lastError: f.string({ maxLength: 500, label: 'Last sync note' }),
  },
})

export default defineApp({
  name: 'Ads',
  description:
    'Paid campaigns per market, privacy-hashed target audiences from Pipeline, Brain-grounded ad copy, captured ad clicks and won-deal revenue, sent to Meta and LinkedIn through connected accounts where the connection allows it.',
  services: ['ai', 'http'],
  connectors: [...AD_CONNECTORS],
  models: [MODEL],
  roles: {
    buyer: {
      label: 'Media Buyer', titles: { de: 'Media-Einkauf', pl: 'Zakup mediów', nb: 'Medieinnkjøp' },
      description: 'Manages paid campaigns, ABM audience syncs, ad creative variants and offline conversion uploads.', descriptions: { de: 'Verwaltet bezahlte Kampagnen, ABM-Zielgruppenabgleiche, Varianten der Anzeigenmotive und Uploads von Offline-Conversions.', pl: 'Zarządza płatnymi kampaniami, synchronizacją odbiorców ABM, wariantami kreacji i przesyłaniem konwersji offline.', nb: 'Styrer betalte kampanjer, synkronisering av ABM-målgrupper, annonsevarianter og opplasting av offline-konverteringer.' },
      default: 'admin',
    },
  },
  surfaces: {
    'nav:organization@1': { title: SURFACE_TITLES.nav.en, titles: SURFACE_TITLES.nav },
    'record:organization@1': { title: SURFACE_TITLES.account.en, titles: SURFACE_TITLES.account },
  },
  collections: {
    networkConfig,
    campaigns,
    abmAudiences,
    creatives,
    spendJournal,
    offlineConversions,
    syncState,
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
      'knowledge@1': knowledgeContract,
      'organization@1': organizationContract,
      'person@1': personContract,
      'deal@2': crmDealContract,
      'target-account@1': targetAccountContract,
      'lead@2': leadV2Contract,
    },
    asks: [
      'market@1',
      'message@1',
      'knowledge@1',
      'organization@1',
      'person@1',
      'deal@2',
      'target-account@1',
      'lead@2',
    ],
    callsAsApp: ['message@1', 'deal@2', 'target-account@1', 'lead@2'],
  },
})
