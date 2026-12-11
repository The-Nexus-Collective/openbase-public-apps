import { useEffect, useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Card,
  Chart,
  Dialog,
  EmptyState,
  Form,
  Grid,
  List,
  ListItem,
  mountApp,
  notify,
  Page,
  Properties,
  Property,
  Section,
  Select,
  Stack,
  Stat,
  StateActions,
  Table,
  type SurfaceObject,
  Text,
  TextField,
  useNavigate,
} from '@openbase/app-sdk/ui'
import app, { ACCOUNT_TIERS, AD_NETWORKS } from '../openbase.app'
import {
  AD_CONNECTOR_SPECS,
  isConnectorNetwork,
  NETWORK_LABELS,
  SYNC_STATE_LABELS,
  unsupportedReason,
  type AdNetwork,
  type SyncState,
} from '../shared/networks'

type OverviewData = {
  activeCampaignsCount: number
  totalSpendMinor: number
  totalClicks: number
  attributedRevenueMinor: number
  wonConversionsCount: number
  roas: number
  totalHashedReach: number
  transferredAudiencesCount: number
  failedAudiencesCount: number
  transferredConversionsCount: number
  failedConversionsCount: number
  pendingConversionsCount: number
  localOnlyConversionsCount: number
}

type FormChoices = {
  markets: { value: string; label: string; currency: string | null }[]
  messages: { value: string; label: string; market: string | null }[]
  hasAccounts: boolean
}

type DiscoveredAdAccount = {
  id: string
  name: string
  currency: string | null
}

type NetworkAccountOption = {
  id: string
  label: string
  scope: 'personal' | 'workspace'
  adAccounts: DiscoveredAdAccount[]
  error: string | null
}

type ListNetworkAccountsResult = {
  network: AdNetwork
  supported: boolean
  reason: string | null
  originStatus: 'approved' | 'pending' | 'rejected' | null
  originNote: string | null
  accounts: NetworkAccountOption[]
}

type ConversionTargetsResult = { targets: { id: string; name: string }[]; error: string | null }

type ConversionRow = {
  id: string
  network: string
  clickId: string
  conversionStage: string
  valueMinor: number
  currency: string
  syncState?: string | null
  syncError?: string | null
  externalReceiptId?: string | null
  eventId?: string | null
  createdAt: string
}

const BUNDLE_HINT =
  'Playbooks and Pipeline come with the OpenGTM bundle in the App Store; install it there if they are missing from your workspace.'

const SYNC_TONES: Record<SyncState, 'neutral' | 'warning' | 'success' | 'danger'> = {
  not_connected: 'neutral',
  pending: 'warning',
  transferred: 'success',
  failed: 'danger',
}

function toMinor(major: string): number {
  return Math.round((Number(major.replace(',', '.')) || 0) * 100)
}

function fmtMoney(minor: number, currency = 'USD'): string {
  return `${currency} ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
}

function networkOptionLabel(n: AdNetwork): string {
  return isConnectorNetwork(n) ? NETWORK_LABELS[n] : `${NETWORK_LABELS[n]} (local only)`
}

function syncBadgeLabel(state: SyncState | null | undefined, network: AdNetwork): string {
  if (!state) return 'Not sent'
  if (state === 'not_connected' && !isConnectorNetwork(network)) return 'Stays in Ads'
  return SYNC_STATE_LABELS[state]
}

function syncTone(state: SyncState | null | undefined): 'neutral' | 'warning' | 'success' | 'danger' {
  return state ? SYNC_TONES[state] : 'neutral'
}

/** One row per conversion: retries share an event ID and only the latest try shows. */
function latestTries<T extends ConversionRow>(rows: T[]): T[] {
  const latest = new Map<string, T>()
  for (const r of rows) {
    const key = r.eventId ?? r.id
    const seen = latest.get(key)
    if (!seen || seen.createdAt < r.createdAt) latest.set(key, r)
  }
  return [...latest.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
}

function stageLabel(stage: string): string {
  if (stage === 'won') return 'Won deal'
  if (stage === 'meeting') return 'Meeting'
  return 'Ad click'
}

function marketLabelOf(markets: FormChoices['markets'], ref: string | null | undefined): string {
  if (!ref || ref === 'all') return 'All markets'
  return markets.find((m) => m.value === ref)?.label ?? ref
}

function CampaignsPage() {
  const navigate = useNavigate()
  const snap = useReadAction<OverviewData>(app, 'adsOverview', {}, {
    collections: ['campaigns', 'abmAudiences', 'spendJournal', 'offlineConversions'],
  })
  const campaigns = useCollection(app, 'campaigns', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })
  const createCamp = useAction(app, 'createCampaign')
  const genCreatives = useAction(app, 'generateAdCreatives')
  const logMetrics = useAction(app, 'recordCampaignMetrics')
  const syncPerf = useAction<{
    reportDate: string
    results: Array<{ network: AdNetwork; syncState: SyncState; recordedCount: number; error: string | null }>
  }>(app, 'syncCampaignPerformance')
  const choices = useReadAction<FormChoices>(app, 'formChoices', {}, { collections: [] })
  const markets = choices.data?.markets ?? []

  const [openCreate, setOpenCreate] = useState(false)
  const [name, setName] = useState('')
  const [network, setNetwork] = useState<AdNetwork>('meta')
  const [market, setMarket] = useState('')
  const [message, setMessage] = useState('')
  const [dailyBudget, setDailyBudget] = useState('250')
  const [externalCampaignId, setExternalCampaignId] = useState('')

  const [metricsCampId, setMetricsCampId] = useState<string | null>(null)
  const [impressions, setImpressions] = useState('1000')
  const [clicks, setClicks] = useState('40')
  const [spend, setSpend] = useState('180')

  const d = snap.data

  return (
    <Page
      title="Paid Campaigns & ROAS"
      subtitle="Plan campaigns by market, read daily spend from Meta and LinkedIn, and see the revenue won from ads"
      icon="chart"
      onRefresh={() => {
        snap.refresh()
        void campaigns.refresh()
      }}
      actions={
        <Stack direction="horizontal">
          <Button
            variant="secondary"
            icon="refresh"
            loading={syncPerf.loading}
            onPress={() => {
              void syncPerf
                .run({})
                .then((res) => {
                  const added = res.results.reduce((sum, r) => sum + r.recordedCount, 0)
                  const failed = res.results.filter((r) => r.syncState === 'failed').length
                  snap.refresh()
                  void notify(
                    failed > 0
                      ? `Read ${added} campaign reports; ${failed} ad accounts could not be read (see Ad accounts)`
                      : res.results.length === 0
                        ? 'No Meta or LinkedIn ad account is chosen yet (see Ad accounts)'
                        : `Read ${added} campaign reports for ${res.reportDate}`,
                  )
                })
                .catch((err: unknown) => {
                  void notify(err instanceof Error ? err.message : 'Performance sync failed')
                })
            }}
          >
            Read yesterday’s spend
          </Button>
          <Button variant="secondary" icon="users" onPress={() => navigate('/audiences')}>
            Audiences
          </Button>
          <Button
            variant="primary"
            icon="add"
            onPress={() => {
              choices.refresh()
              setOpenCreate(true)
            }}
          >
            New Campaign
          </Button>
        </Stack>
      }
    >
      <Stack gap="lg">
        <Grid columns={4}>
          <Stat label="Active campaigns" value={String(d?.activeCampaignsCount ?? 0)} hint={`${d?.totalClicks ?? 0} clicks`} />
          <Stat label="Total spend" value={fmtMoney(d?.totalSpendMinor ?? 0)} />
          <Stat
            label="Closed-won revenue"
            value={fmtMoney(d?.attributedRevenueMinor ?? 0)}
            tone="success"
            hint={`${d?.wonConversionsCount ?? 0} won · ${d?.transferredConversionsCount ?? 0} sent to networks`}
          />
          <Stat
            label="Verified ROAS"
            value={`${d?.roas ?? 0}x`}
            tone={(d?.roas ?? 0) >= 2 ? 'success' : 'info'}
            hint={`${d?.transferredAudiencesCount ?? 0} audiences sent to networks`}
          />
        </Grid>

        {d && (d.failedAudiencesCount > 0 || d.failedConversionsCount > 0) ? (
          <Banner tone="danger" title="Some things did not reach the ad networks">
            {`${d.failedAudiencesCount} audiences and ${d.failedConversionsCount} won deals could not be sent. Audiences and Won deals say why and let you try again.`}
          </Banner>
        ) : null}

        {d && (d.totalSpendMinor > 0 || d.attributedRevenueMinor > 0) ? (
          <Card>
            <Section title="Spend vs Closed-Won Offline Revenue">
              <Chart
                type="bar"
                height={180}
                x={['Ad Spend', 'Closed-Won Attributed Revenue']}
                series={[
                  {
                    name: 'USD',
                    values: [Math.round(d.totalSpendMinor / 100), Math.round(d.attributedRevenueMinor / 100)],
                    color: '#ea580c',
                  },
                ]}
              />
            </Section>
          </Card>
        ) : null}

        <Section title="Campaigns by Market & Network">
          {campaigns.items.length === 0 ? (
            choices.data && markets.length === 0 ? (
              <EmptyState
                icon="chart"
                title="Start with a market in Playbooks"
                description={`Every campaign is scoped to a market and messaging angle from Playbooks, so its spend and wins roll up per market. Create a market there first. ${BUNDLE_HINT}`}
              />
            ) : (
              <EmptyState
                icon="chart"
                title="No paid campaigns yet"
                description="Create a Meta, LinkedIn, Google or TikTok campaign for one of your Playbooks markets with New Campaign."
              />
            )
          ) : (
            <Stack>
              <Table
                columns={[
                  { key: 'name', label: 'Campaign', width: 'lg' },
                  { key: 'network', label: 'Network', width: 'md' },
                  { key: 'market', label: 'Market', width: 'md' },
                  { key: 'budget', label: 'Daily Budget', align: 'end', width: 'md' },
                  {
                    key: 'status',
                    label: 'Status',
                    type: 'badge',
                    tones: { active: 'success', draft: 'warning', paused: 'neutral', ended: 'neutral' },
                  },
                ]}
                rows={campaigns.items.map((c) => ({
                  id: c.id,
                  name: c.name,
                  network: NETWORK_LABELS[c.network as AdNetwork],
                  market: marketLabelOf(markets, c.market),
                  budget: fmtMoney(c.dailyBudgetMinor, c.currency),
                  status: c.status,
                }))}
              />
              {campaigns.items.map((c) => (
                <Card key={c.id}>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Stack>
                      <Text weight="semibold">{`${c.name} · ${NETWORK_LABELS[c.network as AdNetwork]}`}</Text>
                      <Text tone="muted" size="sm">
                        {isConnectorNetwork(c.network as AdNetwork)
                          ? c.externalCampaignId
                            ? 'Matched with the network campaign: daily spend is read by itself'
                            : 'Daily spend is read by itself once a network campaign has the same name'
                          : 'Spend for this network is entered by hand'}
                      </Text>
                    </Stack>
                    <Stack direction="horizontal">
                      <Button
                        variant="secondary"
                        icon="star"
                        loading={genCreatives.loading}
                        onPress={() => {
                          void genCreatives
                            .run({ campaignId: c.id })
                            .then(() => {
                              void notify('Generated Brain-grounded ad creatives')
                            })
                            .catch((err: unknown) => {
                              void notify(err instanceof Error ? err.message : 'Could not generate creatives')
                            })
                        }}
                      >
                        Generate creatives
                      </Button>
                      <Button variant="ghost" onPress={() => setMetricsCampId(c.id)}>
                        Log spend
                      </Button>
                      <StateActions app={app} collection="campaigns" record={c} />
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </Section>
      </Stack>

      <Dialog open={openCreate} title="Create paid campaign" onClose={() => setOpenCreate(false)}>
        <Form
          onSubmit={() => {
            void createCamp
              .run({
                name,
                network,
                market,
                ...(message ? { message } : {}),
                ...(externalCampaignId.trim() ? { externalCampaignId: externalCampaignId.trim() } : {}),
                dailyBudgetMinor: toMinor(dailyBudget) || 25000,
              })
              .then(() => {
                setOpenCreate(false)
                setName('')
                setExternalCampaignId('')
                void campaigns.refresh()
                snap.refresh()
                void notify('Campaign created')
              })
              .catch((err: unknown) => {
                void notify(err instanceof Error ? err.message : 'Could not create campaign')
              })
          }}
        >
          <Stack>
            <TextField label="Campaign name" value={name} onChange={setName} required />
            <Select
              label="Ad network"
              value={network}
              onChange={(v) => setNetwork(v as AdNetwork)}
              options={AD_NETWORKS.map((n) => ({ value: n, label: networkOptionLabel(n) }))}
            />
            {!isConnectorNetwork(network) ? (
              <Banner tone="info" title="Stays in Ads">
                {unsupportedReason(network)}
              </Banner>
            ) : null}
            {markets.length === 0 ? (
              <Banner tone="warning" title="No market yet">
                {`Create a market in Playbooks first; campaigns are planned per market. ${BUNDLE_HINT}`}
              </Banner>
            ) : (
              <>
                <Select
                  label="Market"
                  value={market}
                  placeholder="Choose a Playbooks market"
                  searchable={markets.length > 12}
                  onChange={(v) => {
                    setMarket(v)
                    setMessage('')
                  }}
                  options={markets.map((m) => ({ value: m.value, label: m.label }))}
                />
                <Select
                  label="Messaging angle (optional)"
                  value={message}
                  placeholder="No specific angle"
                  disabled={!market}
                  onChange={setMessage}
                  options={(choices.data?.messages ?? [])
                    .filter((m) => m.market === market)
                    .map((m) => ({ value: m.value, label: m.label }))}
                />
              </>
            )}
            <TextField
              label={`Daily budget (${markets.find((m) => m.value === market)?.currency ?? 'USD'})`}
              value={dailyBudget}
              onChange={setDailyBudget}
              required
            />
            {isConnectorNetwork(network) ? (
              <TextField
                label="Campaign ID on the network (optional)"
                value={externalCampaignId}
                onChange={setExternalCampaignId}
                description="Only needed when the campaign is named differently on the network; otherwise it is matched by name"
              />
            ) : null}
            <Button type="submit" variant="primary" disabled={!market} loading={createCamp.loading}>
              Create campaign
            </Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={Boolean(metricsCampId)} title="Record spend & click metrics" onClose={() => setMetricsCampId(null)}>
        <Form
          onSubmit={() => {
            if (!metricsCampId) return
            void logMetrics
              .run({
                campaignId: metricsCampId,
                impressions: Number(impressions) || 0,
                clicks: Number(clicks) || 0,
                spendMinor: toMinor(spend),
              })
              .then(() => {
                setMetricsCampId(null)
                snap.refresh()
                void notify('Spend journal updated')
              })
              .catch((err: unknown) => {
                void notify(err instanceof Error ? err.message : 'Could not log spend')
              })
          }}
        >
          <Stack>
            <TextField label="Impressions" value={impressions} onChange={setImpressions} required />
            <TextField label="Clicks" value={clicks} onChange={setClicks} required />
            <TextField label="Spend" value={spend} onChange={setSpend} required />
            <Button type="submit" variant="primary" loading={logMetrics.loading}>
              Save spend entry
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function AudiencesPage() {
  const audiences = useCollection(app, 'abmAudiences', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 40 })
  const creatives = useCollection(app, 'creatives', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 40 })
  const syncAction = useAction<{ syncState: SyncState; syncError: string | null }>(app, 'syncAbmAudience')
  const choices = useReadAction<FormChoices>(app, 'formChoices', {}, { collections: [] })
  const markets = choices.data?.markets ?? []

  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [network, setNetwork] = useState<AdNetwork>('meta')
  const [market, setMarket] = useState('')
  const [tierFilter, setTierFilter] = useState<(typeof ACCOUNT_TIERS)[number]>('tier_1')

  return (
    <Page
      title="Audiences & Creatives"
      subtitle="Target audiences from Pipeline; contacts who opted out are left out, and emails leave Ads only privacy-hashed"
      icon="users"
      onRefresh={() => {
        void audiences.refresh()
        void creatives.refresh()
      }}
      actions={
        <Button
          variant="primary"
          icon="add"
          onPress={() => {
            choices.refresh()
            setOpen(true)
          }}
        >
          New Audience
        </Button>
      }
    >
      <Stack gap="lg">
        <Section title="Target Audiences">
          {audiences.items.length === 0 ? (
            choices.data && !choices.data.hasAccounts ? (
              <EmptyState
                icon="users"
                title="Audiences come from your Pipeline accounts"
                description={`Add target accounts and contacts in Pipeline, then create an audience here. Contacts who opted out are left out, and emails are privacy-hashed before they are sent to Meta or LinkedIn. ${BUNDLE_HINT}`}
              />
            ) : (
              <EmptyState
                icon="users"
                title="No target audiences yet"
                description="Create an audience for a market and network. Each audience shows whether it reached the network, and why not."
              />
            )
          ) : (
            audiences.items.map((a) => {
              const net = a.network as AdNetwork
              const state = (a.syncState ?? null) as SyncState | null
              return (
                <Card key={a.id}>
                  <Stack gap="sm">
                    <Stack direction="horizontal" justify="between" align="center">
                      <Stack>
                        <Stack direction="horizontal" align="center" gap="sm">
                          <Text weight="semibold">{`${a.name} · ${NETWORK_LABELS[net]}`}</Text>
                          <Badge tone={syncTone(state)}>{syncBadgeLabel(state, net)}</Badge>
                        </Stack>
                        <Text tone="muted" size="sm">
                          {`${marketLabelOf(markets, a.market)} · ${a.hashedMemberCount ?? 0} contacts · ${a.excludedSuppressedCount ?? 0} opted out, left out`}
                          {state === 'transferred' && a.externalAudienceId ? ` · audience ${a.externalAudienceId} on the network` : ''}
                        </Text>
                      </Stack>
                      <Stack direction="horizontal">
                        <Button
                          variant="secondary"
                          loading={syncAction.loading}
                          onPress={() => {
                            void syncAction
                              .run({ audienceId: a.id, network: net })
                              .then((res) => {
                                void audiences.refresh()
                                void notify(
                                  res.syncState === 'transferred' ? 'Audience sent to the ad network' : res.syncError ?? 'Audience updated in Ads',
                                )
                              })
                              .catch((err: unknown) => {
                                void notify(err instanceof Error ? err.message : 'Audience refresh failed')
                              })
                          }}
                        >
                          {isConnectorNetwork(net) ? 'Update and send' : 'Update'}
                        </Button>
                        <StateActions app={app} collection="abmAudiences" record={a} />
                      </Stack>
                    </Stack>
                    {a.syncError ? (
                      <Banner tone={state === 'failed' ? 'danger' : state === 'pending' ? 'warning' : 'info'}>
                        {a.syncError}
                      </Banner>
                    ) : null}
                  </Stack>
                </Card>
              )
            })
          )}
        </Section>

        <Section title="Creative Variants">
          {creatives.items.length === 0 ? (
            <EmptyState
              icon="star"
              title="No creative variants generated yet"
              description="Use Generate creatives on a campaign: variants are written from its Playbooks angle and verified proof in your Company Brain."
            />
          ) : (
            creatives.items.map((cr) => (
              <Card key={cr.id}>
                <Stack>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Text weight="semibold">{cr.headline}</Text>
                    <StateActions app={app} collection="creatives" record={cr} />
                  </Stack>
                  <Text size="sm">{cr.primaryText}</Text>
                  <Badge tone="info">{cr.callToAction}</Badge>
                </Stack>
              </Card>
            ))
          )}
        </Section>
      </Stack>

      <Dialog open={open} title="Create target audience from Pipeline" onClose={() => setOpen(false)}>
        <Form
          onSubmit={() => {
            void syncAction
              .run({
                name,
                network,
                ...(market ? { market } : {}),
                tierFilter,
              })
              .then((res) => {
                setOpen(false)
                setName('')
                setMarket('')
                void audiences.refresh()
                void notify(
                  res.syncState === 'transferred' ? 'Audience sent to the ad network' : res.syncError ?? 'Audience saved in Ads',
                )
              })
              .catch((err: unknown) => {
                void notify(err instanceof Error ? err.message : 'Audience sync failed')
              })
          }}
        >
          <Stack>
            <TextField label="Audience name" value={name} onChange={setName} placeholder="US Tier-1 Target Accounts" required />
            <Select
              label="Target network"
              value={network}
              onChange={(v) => setNetwork(v as AdNetwork)}
              options={AD_NETWORKS.map((n) => ({ value: n, label: networkOptionLabel(n) }))}
            />
            {!isConnectorNetwork(network) ? (
              <Banner tone="info" title="Stays in Ads">
                {unsupportedReason(network)}
              </Banner>
            ) : null}
            {markets.length > 0 ? (
              <Select
                label="Market (optional)"
                value={market}
                placeholder="All markets"
                onChange={setMarket}
                options={[{ value: '', label: 'All markets' }, ...markets.map((m) => ({ value: m.value, label: m.label }))]}
              />
            ) : null}
            <Select
              label="Account tier"
              value={tierFilter}
              onChange={(v) => setTierFilter(v as (typeof ACCOUNT_TIERS)[number])}
              options={ACCOUNT_TIERS.map((t) => ({ value: t, label: t.replace('tier_', 'Tier ') }))}
            />
            <Button type="submit" variant="primary" loading={syncAction.loading}>
              {isConnectorNetwork(network) ? 'Build and send audience' : 'Build audience'}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function ConversionsPage() {
  const conversions = useCollection(app, 'offlineConversions', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const uploadConv = useAction<{ conversion: { syncState: SyncState | null; syncError: string | null } }>(app, 'uploadOfflineConversion')
  const retry = useAction<{ conversion: { syncState: SyncState | null; syncError: string | null } }>(app, 'retryConversion')
  const choices = useReadAction<FormChoices>(app, 'formChoices', {}, { collections: [] })
  const markets = choices.data?.markets ?? []

  const [open, setOpen] = useState(false)
  const [network, setNetwork] = useState<AdNetwork>('meta')
  const [market, setMarket] = useState('')
  const [clickId, setClickId] = useState('')
  const [value, setValue] = useState('5000')

  const rows = latestTries(conversions.items as ConversionRow[])
  const attention = rows.filter((c) => c.conversionStage !== 'click_captured' && c.syncState !== 'transferred' && c.syncError)

  const sentNotice = (state: SyncState | null, error: string | null) =>
    state === 'transferred' ? 'Sent to the ad network' : error ?? 'Saved in Ads, not sent'

  return (
    <Page
      title="Won deals from ads"
      subtitle="Ad clicks from your landing pages, and the meetings and won deals that came from them"
      icon="send"
      onRefresh={() => void conversions.refresh()}
      actions={
        <Button
          variant="primary"
          icon="add"
          onPress={() => {
            choices.refresh()
            setOpen(true)
          }}
        >
          Record won deal
        </Button>
      }
    >
      <Stack gap="lg">
        {rows.length === 0 ? (
          <EmptyState
            icon="send"
            title="No ad clicks or won deals yet"
            description="An admin sets up click tracking under Ad accounts. Sign-ups from ads then appear here, and when such a deal is won in Pipeline its value goes to the ad network the click came from."
          />
        ) : (
          <>
            <Table
              columns={[
                { key: 'network', label: 'Network', width: 'md' },
                { key: 'stage', label: 'What happened', type: 'badge', tones: { 'Won deal': 'success', Meeting: 'info', 'Ad click': 'neutral' } },
                { key: 'value', label: 'Value', align: 'end', width: 'md' },
                {
                  key: 'transfer',
                  label: 'Sent to network',
                  type: 'badge',
                  tones: { Sent: 'success', Waiting: 'warning', Failed: 'danger', 'Not sent': 'neutral', 'Stays in Ads': 'neutral', '—': 'neutral' },
                },
                { key: 'when', label: 'When', width: 'md' },
              ]}
              rows={rows.map((c) => {
                const net = c.network as AdNetwork
                const click = c.conversionStage === 'click_captured'
                return {
                  id: c.id,
                  network: NETWORK_LABELS[net],
                  stage: stageLabel(c.conversionStage),
                  value: click ? '—' : fmtMoney(c.valueMinor, c.currency),
                  transfer: click ? '—' : syncBadgeLabel(c.syncState as SyncState | null, net),
                  when: new Date(c.createdAt).toLocaleDateString(),
                }
              })}
            />

            {attention.length > 0 ? (
              <Section title="Not sent yet">
                <Stack>
                  {attention.slice(0, 20).map((c) => {
                    const net = c.network as AdNetwork
                    const state = c.syncState as SyncState | null
                    return (
                      <Card key={c.id}>
                        <Stack gap="xs">
                          <Stack direction="horizontal" justify="between" align="center">
                            <Text weight="semibold">{`${NETWORK_LABELS[net]} · ${stageLabel(c.conversionStage)} · ${fmtMoney(c.valueMinor, c.currency)}`}</Text>
                            <Stack direction="horizontal" align="center">
                              <Badge tone={syncTone(state)}>{syncBadgeLabel(state, net)}</Badge>
                              {isConnectorNetwork(net) ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  loading={retry.loading}
                                  onPress={() => {
                                    void retry
                                      .run({ id: c.id })
                                      .then((res) => {
                                        void conversions.refresh()
                                        void notify(sentNotice(res.conversion.syncState, res.conversion.syncError))
                                      })
                                      .catch((err: unknown) => {
                                        void notify(err instanceof Error ? err.message : 'Could not try again')
                                      })
                                  }}
                                >
                                  Try again
                                </Button>
                              ) : null}
                            </Stack>
                          </Stack>
                          <Text size="sm" tone="muted">
                            {c.syncError}
                          </Text>
                        </Stack>
                      </Card>
                    )
                  })}
                </Stack>
              </Section>
            ) : null}
          </>
        )}
      </Stack>

      <Dialog open={open} title="Record a won deal from an ad click" onClose={() => setOpen(false)}>
        <Form
          onSubmit={() => {
            void uploadConv
              .run({ network, ...(market ? { market } : {}), clickId, conversionStage: 'won', valueMinor: toMinor(value) })
              .then((res) => {
                setOpen(false)
                setClickId('')
                setMarket('')
                void conversions.refresh()
                void notify(sentNotice(res.conversion.syncState, res.conversion.syncError))
              })
              .catch((err: unknown) => {
                void notify(err instanceof Error ? err.message : 'Could not record the won deal')
              })
          }}
        >
          <Stack>
            <Text tone="muted" size="sm">
              Won deals of accounts that came from an ad are recorded by themselves when the deal is won in Pipeline. Use this for a deal won outside Pipeline.
            </Text>
            <Select
              label="Ad network"
              value={network}
              onChange={(v) => setNetwork(v as AdNetwork)}
              options={AD_NETWORKS.map((n) => ({ value: n, label: networkOptionLabel(n) }))}
            />
            {!isConnectorNetwork(network) ? (
              <Banner tone="info" title="Stays in Ads">
                {unsupportedReason(network)}
              </Banner>
            ) : null}
            {markets.length > 0 ? (
              <Select
                label="Market (optional)"
                value={market}
                placeholder="All markets"
                onChange={setMarket}
                options={[{ value: '', label: 'All markets' }, ...markets.map((m) => ({ value: m.value, label: m.label }))]}
              />
            ) : null}
            <TextField
              label="Click code from the ad link"
              value={clickId}
              onChange={setClickId}
              description="The value after fbclid=, li_fat_id=, gclid= or ttclid= in the address the person arrived on"
              required
            />
            <TextField label="Deal value" value={value} onChange={setValue} required />
            <Button type="submit" variant="primary" loading={uploadConv.loading}>
              {isConnectorNetwork(network) ? 'Record and send' : 'Record'}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function NetworksPage() {
  const me = useMe(app)
  const nets = useCollection(app, 'networkConfig', { limit: 100 })
  const choices = useReadAction<FormChoices>(app, 'formChoices', {}, { collections: [] })
  const listAccounts = useAction<ListNetworkAccountsResult>(app, 'listNetworkAccounts')
  const listTargets = useAction<ConversionTargetsResult>(app, 'listConversionTargets')
  const configure = useAction<{ configured: boolean; notice: string | null }>(app, 'configureAdNetwork')
  const markets = choices.data?.markets ?? []

  const [network, setNetwork] = useState<AdNetwork>('meta')
  const [market, setMarket] = useState('')
  const [accountOptions, setAccountOptions] = useState<ListNetworkAccountsResult | null>(null)
  const [connectorAccountId, setConnectorAccountId] = useState('')
  const [adAccountId, setAdAccountId] = useState('')
  const [targets, setTargets] = useState<ConversionTargetsResult | null>(null)
  const [conversionTargetId, setConversionTargetId] = useState('')

  const isAdmin = me.user?.role === 'admin'
  const connectorSpec = isConnectorNetwork(network) ? AD_CONNECTOR_SPECS[network] : null
  const selectedAccount = accountOptions?.accounts.find((a) => a.id === connectorAccountId) ?? null
  const selectedAdAccount = selectedAccount?.adAccounts.find((a) => a.id === adAccountId) ?? null

  const pickAdAccount = (account: string, adAccount: string) => {
    setAdAccountId(adAccount)
    setTargets(null)
    setConversionTargetId('')
    if (!adAccount || !isConnectorNetwork(network)) return
    void listTargets
      .run({ network, connectorAccountId: account, adAccountId: adAccount })
      .then((res) => {
        setTargets(res)
        if (res.targets.length === 1 && res.targets[0]) setConversionTargetId(res.targets[0].id)
      })
      .catch(() => setTargets(null))
  }

  const pickAccount = (res: ListNetworkAccountsResult, id: string) => {
    setConnectorAccountId(id)
    const picked = res.accounts.find((a) => a.id === id)
    pickAdAccount(id, picked?.adAccounts.length === 1 && picked.adAccounts[0] ? picked.adAccounts[0].id : '')
  }

  const loadAccounts = (selected: AdNetwork) => {
    setAccountOptions(null)
    setConnectorAccountId('')
    setAdAccountId('')
    setTargets(null)
    setConversionTargetId('')
    if (!isAdmin) return
    void listAccounts
      .run({ network: selected })
      .then((res) => {
        setAccountOptions(res)
        if (res.accounts.length === 1 && res.accounts[0]) pickAccount(res, res.accounts[0].id)
      })
      .catch(() => setAccountOptions(null))
  }

  useEffect(() => {
    if (isAdmin) loadAccounts(network)
  }, [network, isAdmin])

  const target = targets?.targets.find((t) => t.id === conversionTargetId) ?? null

  return (
    <Page
      title="Ad accounts"
      subtitle="Which Meta or LinkedIn ad account belongs to which market, and what reached the networks"
      icon="settings"
      onRefresh={() => {
        void nets.refresh()
        if (isAdmin) loadAccounts(network)
      }}
    >
      <Stack gap="lg">
        <Banner tone="info" title="Where ad accounts come from">
          People connect their Meta or LinkedIn account under Connections in the OpenBase.one sidebar. For the daily spend report, an admin connects a workspace account there and grants it to Ads. Google Ads and TikTok Ads cannot be connected yet: their data stays in Ads.
        </Banner>

        <Section title="Markets and their ad accounts">
          {nets.items.length === 0 ? (
            <EmptyState
              icon="settings"
              title="No ad account chosen yet"
              description="An admin chooses a connected Meta or LinkedIn ad account for each market below, or sets up click tracking for Google Ads and TikTok Ads."
            />
          ) : (
            nets.items.map((n) => {
              const net = n.network as AdNetwork
              const supported = isConnectorNetwork(net)
              const perfState = (n.lastPerformanceSyncState ?? null) as SyncState | null
              return (
                <Card key={n.id}>
                  <Stack gap="sm">
                    <Stack direction="horizontal" justify="between" align="center">
                      <Stack direction="horizontal" align="center" gap="sm">
                        <Text weight="semibold">{`${NETWORK_LABELS[net]} · ${marketLabelOf(markets, n.market)}`}</Text>
                        {!supported ? <Badge tone="neutral">Stays in Ads</Badge> : null}
                        {supported && perfState ? (
                          <Badge tone={syncTone(perfState)}>
                            {perfState === 'transferred' ? 'Daily report: read' : `Daily report: ${syncBadgeLabel(perfState, net).toLowerCase()}`}
                          </Badge>
                        ) : null}
                      </Stack>
                      {n.clickHookUrl ? (
                        <Button variant="ghost" size="sm" copy={n.clickHookUrl}>
                          Copy click tracking address
                        </Button>
                      ) : null}
                    </Stack>
                    <Properties>
                      {supported ? (
                        <>
                          <Property
                            label="Connected account"
                            value={
                              n.connectorAccountLabel
                                ? `${n.connectorAccountLabel} (${n.connectorScope === 'workspace' ? 'workspace' : 'personal'})`
                                : 'None chosen'
                            }
                          />
                          <Property label="Ad account" value={n.adAccountId ? n.adAccountName ?? n.adAccountId : 'None chosen'} />
                          <Property
                            label="Won deals go to"
                            value={n.conversionTargetId ? n.conversionTargetName ?? n.conversionTargetId : 'Nothing chosen, won deals stay in Ads'}
                          />
                          {n.lastPerformanceSyncAt ? <Property label="Last daily report" type="datetime" value={n.lastPerformanceSyncAt} /> : null}
                        </>
                      ) : (
                        <Property label="Sent to the network" value={`Nothing: ${unsupportedReason(net)}`} />
                      )}
                    </Properties>
                    {n.lastPerformanceSyncError ? (
                      <Banner tone={perfState === 'failed' ? 'danger' : perfState === 'pending' ? 'warning' : 'info'}>
                        {n.lastPerformanceSyncError}
                      </Banner>
                    ) : null}
                  </Stack>
                </Card>
              )
            })
          )}
        </Section>

        {isAdmin ? (
          <Section title="Choose an ad account for a market">
            <Card>
              <Form
                onSubmit={() => {
                  void configure
                    .run({
                      network,
                      ...(market ? { market } : {}),
                      ...(connectorSpec
                        ? {
                            connectorAccountId,
                            adAccountId,
                            ...(selectedAdAccount ? { adAccountName: selectedAdAccount.name } : {}),
                            ...(selectedAdAccount?.currency ? { adAccountCurrency: selectedAdAccount.currency } : {}),
                            ...(target ? { conversionTargetId: target.id, conversionTargetName: target.name } : {}),
                          }
                        : {}),
                    })
                    .then((res) => {
                      void nets.refresh()
                      void notify(res.notice ?? `${NETWORK_LABELS[network]} saved`)
                    })
                    .catch((err: unknown) => {
                      void notify(err instanceof Error ? err.message : 'Could not save')
                    })
                }}
              >
                <Stack gap="md">
                  <Select
                    label="Ad network"
                    value={network}
                    onChange={(v) => setNetwork(v as AdNetwork)}
                    options={AD_NETWORKS.map((n) => ({ value: n, label: networkOptionLabel(n) }))}
                  />
                  <Select
                    label="Market"
                    value={market}
                    placeholder="All markets"
                    onChange={setMarket}
                    options={[{ value: '', label: 'All markets' }, ...markets.map((m) => ({ value: m.value, label: m.label }))]}
                  />

                  {connectorSpec ? (
                    <>
                      {listAccounts.loading ? <Text tone="muted">Looking for connected accounts…</Text> : null}
                      {accountOptions?.originNote ? (
                        <Banner tone={accountOptions.originStatus === 'rejected' ? 'danger' : 'warning'} title="Waiting for an admin">
                          {accountOptions.originNote}
                        </Banner>
                      ) : null}
                      {accountOptions && accountOptions.accounts.length === 0 ? (
                        <Banner tone="info" title={`No ${connectorSpec.name} account connected`}>
                          {`Connect ${connectorSpec.name} under Connections in the OpenBase.one sidebar, or grant a workspace connection to Ads there, then look again.`}
                        </Banner>
                      ) : null}
                      {accountOptions && accountOptions.accounts.length > 0 ? (
                        <Select
                          label={`Connected ${connectorSpec.name} account`}
                          value={connectorAccountId}
                          placeholder="Choose an account"
                          onChange={(v) => pickAccount(accountOptions, v)}
                          options={accountOptions.accounts.map((a) => ({
                            value: a.id,
                            label: `${a.label} (${a.scope === 'workspace' ? 'workspace' : 'personal'})`,
                          }))}
                        />
                      ) : null}
                      {selectedAccount?.error ? (
                        <Banner tone="warning" title="Ad accounts could not be read">
                          {selectedAccount.error}
                        </Banner>
                      ) : null}
                      {selectedAccount && selectedAccount.adAccounts.length > 0 ? (
                        <Select
                          label={connectorSpec.adAccountLabel}
                          value={adAccountId}
                          placeholder="Choose an ad account"
                          onChange={(v) => pickAdAccount(connectorAccountId, v)}
                          options={selectedAccount.adAccounts.map((a) => ({
                            value: a.id,
                            label: a.currency ? `${a.name} (${a.currency})` : a.name,
                          }))}
                        />
                      ) : null}
                      {adAccountId && listTargets.loading ? <Text tone="muted">Looking for pixels and conversions…</Text> : null}
                      {targets?.error ? <Banner tone="warning">{targets.error}</Banner> : null}
                      {targets && targets.targets.length > 0 ? (
                        <Select
                          label={`${connectorSpec.conversionTargetLabel} (optional)`}
                          value={conversionTargetId}
                          placeholder="Keep won deals in Ads"
                          onChange={setConversionTargetId}
                          options={targets.targets.map((t) => ({ value: t.id, label: t.name }))}
                        />
                      ) : null}
                      {targets && !targets.error && targets.targets.length === 0 ? (
                        <Text tone="muted" size="sm">
                          {network === 'meta'
                            ? 'This ad account has no pixel yet. Create one in Meta Events Manager to receive won deals.'
                            : 'This ad account has no conversion for the Conversions API yet. Create one in LinkedIn Campaign Manager to receive won deals.'}
                        </Text>
                      ) : null}
                      <Stack direction="horizontal">
                        <Button type="submit" variant="primary" disabled={!connectorAccountId || !adAccountId} loading={configure.loading}>
                          Save
                        </Button>
                        <Button variant="secondary" loading={listAccounts.loading} onPress={() => loadAccounts(network)}>
                          Look again
                        </Button>
                      </Stack>
                    </>
                  ) : (
                    <>
                      <Banner tone="info" title={`${NETWORK_LABELS[network]} stays in Ads`}>
                        {unsupportedReason(network)}
                      </Banner>
                      <Button type="submit" variant="primary" loading={configure.loading}>
                        Set up click tracking
                      </Button>
                    </>
                  )}
                </Stack>
              </Form>
            </Card>
          </Section>
        ) : (
          <Text tone="muted">Only workspace admins choose ad accounts and set up click tracking.</Text>
        )}
      </Stack>
    </Page>
  )
}

function AccountAdsSurface({ object }: { object: SurfaceObject }) {
  const view = useReadAction<{ conversions: ConversionRow[] }>(app, 'accountAdsView', { ref: object.ref }, { collections: ['offlineConversions'] })
  const items = view.data?.conversions ?? []
  return (
    <Section title="Ad clicks and won deals">
      {items.length === 0 ? (
        <EmptyState icon="chart" title="Nobody from this account came from an ad yet" />
      ) : (
        <List>
          {items.map((c) => {
            const net = c.network as AdNetwork
            const state = (c.syncState ?? null) as SyncState | null
            const click = c.conversionStage === 'click_captured'
            return (
              <ListItem
                key={c.id}
                icon="chart"
                title={`${NETWORK_LABELS[net]} · ${stageLabel(c.conversionStage)}`}
                subtitle={click ? new Date(c.createdAt).toLocaleDateString() : c.syncError ?? syncBadgeLabel(state, net)}
                meta={click ? undefined : fmtMoney(c.valueMinor, c.currency)}
                actions={click ? undefined : <Badge tone={syncTone(state)}>{syncBadgeLabel(state, net)}</Badge>}
              />
            )
          })}
        </List>
      )}
    </Section>
  )
}

function RoasPulseWidget() {
  const snap = useReadAction<OverviewData>(app, 'adsOverview', {}, { collections: ['spendJournal', 'offlineConversions'] })
  const d = snap.data
  return (
    <Card>
      <Grid columns={2}>
        <Stat label="Offline ROAS" value={`${d?.roas ?? 0}x`} />
        <Stat label="Won Revenue" value={fmtMoney(d?.attributedRevenueMinor ?? 0)} />
      </Grid>
    </Card>
  )
}

mountApp({
  pages: {
    '/': { title: 'Campaigns', icon: 'chart', component: CampaignsPage },
    '/audiences': { title: 'Audiences & ad copy', icon: 'users', component: AudiencesPage },
    '/conversions': { title: 'Won deals', icon: 'send', component: ConversionsPage },
    '/networks': { title: 'Ad accounts', icon: 'settings', component: NetworksPage },
  },
  surfaces: {
    'record:organization@1': AccountAdsSurface,
  },
  widgets: {
    roasPulse: RoasPulseWidget,
  },
})
