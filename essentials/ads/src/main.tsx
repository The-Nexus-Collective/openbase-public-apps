import { useState } from 'react'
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

type OverviewData = {
  activeCampaignsCount: number
  totalSpendMinor: number
  totalClicks: number
  attributedRevenueMinor: number
  wonConversionsCount: number
  roas: number
  totalHashedReach: number
}

type FormChoices = {
  markets: { value: string; label: string; currency: string | null }[]
  messages: { value: string; label: string; market: string | null }[]
  hasAccounts: boolean
}

const BUNDLE_HINT = 'Playbooks and Pipeline come with the OpenGTM bundle in the App Store; install it there if they are missing from your workspace.'

function toMinor(major: string): number {
  return Math.round((Number(major.replace(',', '.')) || 0) * 100)
}

function fmtMoney(minor: number, currency = 'USD'): string {
  return `${currency} ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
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
  const choices = useReadAction<FormChoices>(app, 'formChoices', {}, { collections: [] })
  const markets = choices.data?.markets ?? []

  const [openCreate, setOpenCreate] = useState(false)
  const [name, setName] = useState('')
  const [network, setNetwork] = useState<(typeof AD_NETWORKS)[number]>('linkedin')
  const [market, setMarket] = useState('')
  const [message, setMessage] = useState('')
  const [dailyBudget, setDailyBudget] = useState('250')

  const [metricsCampId, setMetricsCampId] = useState<string | null>(null)
  const [impressions, setImpressions] = useState('1000')
  const [clicks, setClicks] = useState('40')
  const [spend, setSpend] = useState('180')

  const d = snap.data

  return (
    <Page
      title="Paid Campaigns & ROAS"
      subtitle="Multi-network search & social campaigns optimizing on closed-won Pipeline revenue"
      icon="chart"
      onRefresh={() => {
        snap.refresh()
        void campaigns.refresh()
      }}
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" icon="users" onPress={() => navigate('/audiences')}>
            ABM Audiences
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
          <Stat label="Closed-won revenue" value={fmtMoney(d?.attributedRevenueMinor ?? 0)} tone="success" hint={`${d?.wonConversionsCount ?? 0} won deals`} />
          <Stat label="Verified ROAS" value={`${d?.roas ?? 0}x`} tone={(d?.roas ?? 0) >= 2 ? 'success' : 'info'} hint={`${d?.totalHashedReach ?? 0} ABM hashes`} />
        </Grid>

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
              <EmptyState icon="chart" title="No paid campaigns yet" description="Create a Google, LinkedIn, Meta or TikTok campaign for one of your Playbooks markets with New Campaign." />
            )
          ) : (
            <Stack>
              <Table
                columns={[
                  { key: 'name', label: 'Campaign', width: 'lg' },
                  { key: 'network', label: 'Network', width: 'sm' },
                  { key: 'budget', label: 'Daily Budget', align: 'end', width: 'md' },
                  { key: 'status', label: 'Status', type: 'badge', tones: { active: 'success', draft: 'warning', paused: 'neutral', ended: 'neutral' } },
                ]}
                rows={campaigns.items.map((c) => ({
                  id: c.id,
                  name: c.name,
                  network: c.network,
                  budget: fmtMoney(c.dailyBudgetMinor, c.currency),
                  status: c.status,
                }))}
              />
              {campaigns.items.map((c) => (
                <Card key={c.id}>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Text weight="semibold">{`${c.name} · ${c.network.toUpperCase()}`}</Text>
                    <Stack direction="horizontal">
                      <Button
                        variant="secondary"
                        icon="star"
                        loading={genCreatives.loading}
                        onPress={() => {
                          void genCreatives.run({ campaignId: c.id }).then(() => {
                            void notify('Generated Brain-grounded ad creatives')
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
              .run({ name, network, market, ...(message ? { message } : {}), dailyBudgetMinor: toMinor(dailyBudget) || 25000 })
              .then(() => {
                setOpenCreate(false)
                setName('')
                void campaigns.refresh()
                snap.refresh()
                void notify('Campaign created')
              })
          }}
        >
          <Stack>
            <TextField label="Campaign name" value={name} onChange={setName} required />
            <Select
              label="Network"
              value={network}
              onChange={(v) => setNetwork(v as (typeof AD_NETWORKS)[number])}
              options={AD_NETWORKS.map((n) => ({ value: n, label: n.toUpperCase() }))}
            />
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
                  options={(choices.data?.messages ?? []).filter((m) => m.market === market).map((m) => ({ value: m.value, label: m.label }))}
                />
              </>
            )}
            <TextField label={`Daily budget (${markets.find((m) => m.value === market)?.currency ?? 'USD'})`} value={dailyBudget} onChange={setDailyBudget} required />
            <Button type="submit" variant="primary" disabled={!market} loading={createCamp.loading}>Create campaign</Button>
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
          }}
        >
          <Stack>
            <TextField label="Impressions" value={impressions} onChange={setImpressions} required />
            <TextField label="Clicks" value={clicks} onChange={setClicks} required />
            <TextField label="Spend" value={spend} onChange={setSpend} required />
            <Button type="submit" variant="primary" loading={logMetrics.loading}>Append to spend journal</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function AudiencesPage() {
  const audiences = useCollection(app, 'abmAudiences', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 40 })
  const creatives = useCollection(app, 'creatives', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 40 })
  const syncAction = useAction(app, 'syncAbmAudience')
  const choices = useReadAction<FormChoices>(app, 'formChoices', {}, { collections: [] })

  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [network, setNetwork] = useState<(typeof AD_NETWORKS)[number]>('linkedin')
  const [tierFilter, setTierFilter] = useState<(typeof ACCOUNT_TIERS)[number]>('tier_1')

  return (
    <Page
      title="ABM Audiences & Creatives"
      subtitle="SHA-256 hashed matched audiences synced from Pipeline (suppressed contacts auto-excluded)"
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
          Sync ABM Segment
        </Button>
      }
    >
      <Stack gap="lg">
        <Section title="SHA-256 Matched ABM Audiences">
          {audiences.items.length === 0 ? (
            choices.data && !choices.data.hasAccounts ? (
              <EmptyState
                icon="users"
                title="Audiences come from your Pipeline accounts"
                description={`Add target accounts in Pipeline (or let Signals find them); then sync a segment here and only privacy-hashed domains and emails go to the ad network. ${BUNDLE_HINT}`}
              />
            ) : (
              <EmptyState icon="users" title="No ABM audiences synced yet" description="Sync ABM Segment hashes the matching Pipeline accounts for one network; suppressed contacts are left out automatically." />
            )
          ) : (
            audiences.items.map((a) => (
              <Card key={a.id}>
                <Stack direction="horizontal" justify="between" align="center">
                  <Stack>
                    <Text weight="semibold">{`${a.name} · ${a.network.toUpperCase()}`}</Text>
                    <Text tone="muted" size="sm">
                      {`${a.hashedMemberCount ?? 0} SHA-256 hashes · ${a.excludedSuppressedCount ?? 0} suppressed excluded`}
                    </Text>
                  </Stack>
                  <Stack direction="horizontal">
                    <Button
                      variant="secondary"
                      loading={syncAction.loading}
                      onPress={() => {
                        void syncAction.run({ audienceId: a.id, network: a.network }).then(() => {
                          void audiences.refresh()
                          void notify('ABM audience re-hashed and synced')
                        })
                      }}
                    >
                      Refresh sync
                    </Button>
                    <StateActions app={app} collection="abmAudiences" record={a} />
                  </Stack>
                </Stack>
              </Card>
            ))
          )}
        </Section>

        <Section title="Creative Lab Variants">
          {creatives.items.length === 0 ? (
            <EmptyState icon="star" title="No creative variants generated yet" description="Use Generate creatives on a campaign: variants are written from its Playbooks angle and proof in your Company Brain." />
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

      <Dialog open={open} title="Sync SHA-256 ABM audience from Pipeline" onClose={() => setOpen(false)}>
        <Form
          onSubmit={() => {
            void syncAction.run({ name, network, tierFilter }).then(() => {
              setOpen(false)
              setName('')
              void audiences.refresh()
              void notify('SHA-256 ABM audience synced')
            })
          }}
        >
          <Stack>
            <TextField label="Audience name" value={name} onChange={setName} placeholder="US Tier-1 Open Pipeline" required />
            <Select
              label="Target network"
              value={network}
              onChange={(v) => setNetwork(v as (typeof AD_NETWORKS)[number])}
              options={AD_NETWORKS.map((n) => ({ value: n, label: n.toUpperCase() }))}
            />
            <Select
              label="Account tier filter"
              value={tierFilter}
              onChange={(v) => setTierFilter(v as (typeof ACCOUNT_TIERS)[number])}
              options={ACCOUNT_TIERS.map((t) => ({ value: t, label: t.replace('tier_', 'Tier ') }))}
            />
            <Button type="submit" variant="primary" loading={syncAction.loading}>Hash & sync</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function ConversionsPage() {
  const conversions = useCollection(app, 'offlineConversions', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })
  const uploadConv = useAction(app, 'uploadOfflineConversion')
  const [open, setOpen] = useState(false)
  const [network, setNetwork] = useState<(typeof AD_NETWORKS)[number]>('google')
  const [clickId, setClickId] = useState('')
  const [value, setValue] = useState('5000')

  return (
    <Page
      title="Offline Conversions"
      subtitle="Click-ID captures (gclid / li_fat_id / fbclid / ttclid) and closed-won revenue uploads"
      icon="send"
      onRefresh={() => void conversions.refresh()}
      actions={
        <Button variant="primary" icon="add" onPress={() => setOpen(true)}>
          Upload Conversion
        </Button>
      }
    >
      <Stack>
        {conversions.items.length === 0 ? (
          <EmptyState
            icon="send"
            title="No click IDs or offline conversions logged yet"
            description="Connect a network under Networks: clicks then arrive through its webhook, and when the Pipeline deal of a clicked account is won the revenue is uploaded to the network on its own."
          />
        ) : (
          <Table
            columns={[
              { key: 'network', label: 'Network', width: 'sm' },
              { key: 'clickId', label: 'Click ID', width: 'lg' },
              { key: 'stage', label: 'Stage', type: 'badge', tones: { won: 'success', meeting: 'info', click_captured: 'neutral' } },
              { key: 'value', label: 'Value', align: 'end', width: 'md' },
            ]}
            rows={conversions.items.map((c) => ({
              id: c.id,
              network: c.network.toUpperCase(),
              clickId: c.clickId,
              stage: c.conversionStage,
              value: fmtMoney(c.valueMinor, c.currency),
            }))}
          />
        )}
      </Stack>

      <Dialog open={open} title="Upload offline conversion" onClose={() => setOpen(false)}>
        <Form
          onSubmit={() => {
            void uploadConv
              .run({
                network,
                clickId,
                conversionStage: 'won',
                valueMinor: toMinor(value),
              })
              .then(() => {
                setOpen(false)
                setClickId('')
                void conversions.refresh()
                void notify('Offline conversion uploaded')
              })
          }}
        >
          <Stack>
            <Select
              label="Ad network"
              value={network}
              onChange={(v) => setNetwork(v as (typeof AD_NETWORKS)[number])}
              options={AD_NETWORKS.map((n) => ({ value: n, label: n.toUpperCase() }))}
            />
            <TextField label="Click ID (gclid / li_fat_id / fbclid / ttclid)" value={clickId} onChange={setClickId} required />
            <TextField label="Attributed value" value={value} onChange={setValue} required />
            <Button type="submit" variant="primary" loading={uploadConv.loading}>Upload to network</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function NetworksPage() {
  const me = useMe(app)
  const nets = useCollection(app, 'networkConfig', { limit: 10 })
  const configure = useAction(app, 'configureAdNetwork')
  const [network, setNetwork] = useState<(typeof AD_NETWORKS)[number]>('google')
  const [apiEndpointUrl, setApiEndpointUrl] = useState('')
  const [customerAccountId, setCustomerAccountId] = useState('')
  const [apiToken, setApiToken] = useState('')

  return (
    <Page title="Ad Networks" subtitle="API endpoints, customer IDs and click-capture webhooks" icon="settings">
      <Stack gap="lg">
        {nets.items.map((n) => (
          <Card key={n.id}>
            <Properties>
              <Property label="Network"><Badge tone="info">{n.network.toUpperCase()}</Badge></Property>
              <Property label="Account ID">{n.customerAccountId}</Property>
              <Property label="API Base">{n.apiEndpointUrl}</Property>
              <Property label="Click Webhook">{n.clickHookUrl ?? '—'}</Property>
            </Properties>
          </Card>
        ))}

        {me.user?.role === 'admin' ? (
          <Card>
            <Form
              onSubmit={() => {
                void configure
                  .run({
                    network,
                    apiEndpointUrl,
                    customerAccountId,
                    ...(apiToken ? { apiToken } : {}),
                  })
                  .then(() => {
                    setApiToken('')
                    void nets.refresh()
                    void notify(`${network} configured`)
                  })
              }}
            >
              <Stack>
                <Select
                  label="Ad network"
                  value={network}
                  onChange={(v) => setNetwork(v as (typeof AD_NETWORKS)[number])}
                  options={AD_NETWORKS.map((n) => ({ value: n, label: n.toUpperCase() }))}
                />
                <TextField label="Network API base URL" value={apiEndpointUrl} onChange={setApiEndpointUrl} placeholder="https://googleads.example/v17" required />
                <TextField label="Customer / Ad Account ID" value={customerAccountId} onChange={setCustomerAccountId} required />
                <TextField label="Developer / OAuth token" value={apiToken} onChange={setApiToken} />
                <Button type="submit" variant="primary" loading={configure.loading}>Save network & provision webhook</Button>
              </Stack>
            </Form>
          </Card>
        ) : (
          <Text tone="muted">Only workspace admins can configure ad network API tokens.</Text>
        )}
      </Stack>
    </Page>
  )
}

function AccountAdsSurface({ object }: { object: SurfaceObject }) {
  const view = useReadAction<{
    conversions: Array<{ id: string; network: string; clickId: string; conversionStage: string; valueMinor: number; currency: string }>
  }>(app, 'accountAdsView', { ref: object.ref }, { collections: ['offlineConversions'] })

  const items = view.data?.conversions ?? []
  return (
    <Section title="Paid Click Attribution & Offline Conversions">
      {items.length === 0 ? (
        <EmptyState icon="chart" title="No attributed paid clicks or offline conversions for this account" />
      ) : (
        <List>
          {items.map((c) => (
            <ListItem
              key={c.id}
              icon="chart"
              title={`${c.network.toUpperCase()} · ${c.conversionStage}`}
              subtitle={`Click ID: ${c.clickId}`}
              meta={fmtMoney(c.valueMinor, c.currency)}
            />
          ))}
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
    '/audiences': { title: 'ABM & Creatives', icon: 'users', component: AudiencesPage },
    '/conversions': { title: 'Conversions', icon: 'send', component: ConversionsPage },
    '/networks': { title: 'Networks', icon: 'settings', component: NetworksPage },
  },
  surfaces: {
    'record:account@1': AccountAdsSurface,
  },
  widgets: {
    roasPulse: RoasPulseWidget,
  },
})
