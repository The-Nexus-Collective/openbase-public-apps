import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Card,
  Chart,
  CustomFields,
  Dialog,
  EmptyState,
  Filter,
  FilterBar,
  Form,
  Grid,
  Link,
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
import app, { ACCOUNT_TIERS, STREAM_SOURCES } from '../openbase.app'

const BUNDLE_HINT = 'Pipeline comes with the OpenGTM bundle in the App Store; install it there if it is missing from your workspace.'

const humanize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' ')

type OverviewData = {
  configured: boolean
  activeStreams: number
  queuedCandidates: number
  promotedCandidates: number
  totalSignals: number
  plgCount: number
  replayCount: number
  communityCount: number
  jobChangeCount: number
}

type SurfaceData = {
  dossier: {
    id: string
    companyName: string
    domain: string
    industry?: string | null
    employeeCount?: number | null
    fundingStage?: string | null
    techStack?: string | null
    icpFitScore?: number | null
    dossierSummary?: string | null
  } | null
  events: Array<{
    id: string
    category: string
    weight: number
    summary: string
    sourceUrl?: string | null
    replayUrl?: string | null
    createdAt: string
  }>
}

function RadarPage() {
  const navigate = useNavigate()
  const snap = useReadAction<OverviewData>(app, 'signalsOverview', {}, {
    collections: ['listeningStreams', 'tamCandidates', 'signalEvents', 'providerConfig'],
  })
  const proposeReply = useAction(app, 'proposeSocialReply')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [replyEventId, setReplyEventId] = useState<string | null>(null)
  const [replyLeadRef, setReplyLeadRef] = useState('')
  const choices = useReadAction<{ leads: { value: string; label: string }[] }>(app, 'formChoices', {}, { collections: [] })
  const leads = choices.data?.leads ?? []
  const [replyBody, setReplyBody] = useState('')

  const events = useCollection(app, 'signalEvents', {
    where: categoryFilter ? { category: categoryFilter as 'plg_milestone' } : undefined,
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 40,
  })

  const d = snap.data

  return (
    <Page
      title="Signal Radar"
      subtitle="Live buying intent across communities, champion moves, PLG milestones and session-replay friction"
      icon="eye"
      onRefresh={() => {
        snap.refresh()
        void events.refresh()
      }}
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" icon="building" onPress={() => navigate('/tam')}>
            TAM Waterfall
          </Button>
          <Button variant="primary" icon="search" onPress={() => navigate('/streams')}>
            Listening Streams
          </Button>
        </Stack>
      }
    >
      <Stack gap="lg">
        <Grid columns={4}>
          <Stat label="Active streams" value={String(d?.activeStreams ?? 0)} hint={`${d?.communityCount ?? 0} web/job hits`} />
          <Stat label="Promoted TAM" value={String(d?.promotedCandidates ?? 0)} hint={`${d?.queuedCandidates ?? 0} queued in waterfall`} />
          <Stat label="PLG milestones" value={String(d?.plgCount ?? 0)} tone="success" hint={`${d?.jobChangeCount ?? 0} champion moves`} />
          <Stat label="Replay friction" value={String(d?.replayCount ?? 0)} tone={(d?.replayCount ?? 0) > 0 ? 'warning' : 'neutral'} />
        </Grid>

        {d && d.totalSignals > 0 ? (
          <Card>
            <Section title="Signals by Intent Vector">
              <Chart
                type="bar"
                height={180}
                x={['Community & Jobs', 'Champion Moves', 'PLG Milestones', 'Replay Friction']}
                series={[
                  {
                    name: 'Captured Signals',
                    values: [d.communityCount, d.jobChangeCount, d.plgCount, d.replayCount],
                    color: '#0d9488',
                  },
                ]}
              />
            </Section>
          </Card>
        ) : null}

        <FilterBar>
          <Filter
            id="category"
            label="Category"
            value={categoryFilter}
            onChange={(v) => setCategoryFilter(typeof v === 'string' ? v : '')}
            options={[
              { value: '', label: 'All signals' },
              { value: 'community_intent', label: 'Community intent' },
              { value: 'hiring_signal', label: 'Hiring signals' },
              { value: 'job_change', label: 'Champion moves' },
              { value: 'plg_milestone', label: 'PLG milestones' },
              { value: 'session_friction', label: 'Session friction' },
            ]}
          />
        </FilterBar>

        <Section title="Live Intent & Friction Journal">
          {events.items.length === 0 ? (
            <EmptyState icon="eye" title="No signals captured yet" description="Create a listening stream, queue TAM accounts or connect PLG webhooks." />
          ) : (
            <Stack>
              {events.items.map((ev) => (
                <Card key={ev.id}>
                  <Stack>
                    <Stack direction="horizontal" justify="between" align="center">
                      <Stack direction="horizontal" align="center">
                        <Badge tone={ev.weight >= 30 ? 'success' : 'info'}>{`${ev.category} · +${ev.weight}`}</Badge>
                        <Text weight="semibold">{ev.companyName || ev.domain}</Text>
                      </Stack>
                      <Stack direction="horizontal">
                        {ev.replayUrl ? <Link href={ev.replayUrl}>Open Replay Jump</Link> : null}
                        {ev.sourceUrl ? <Link href={ev.sourceUrl}>Source</Link> : null}
                      </Stack>
                    </Stack>
                    <Text>{ev.summary}</Text>
                    {ev.draftReply ? (
                      <Stack direction="horizontal" justify="between" align="center">
                        <Text tone="muted" size="sm">{`Draft response: ${ev.draftReply}`}</Text>
                        <Button
                          variant="secondary"
                          icon="send"
                          onPress={() => {
                            choices.refresh()
                            setReplyEventId(ev.id)
                            setReplyLeadRef(ev.leadRef ?? '')
                            setReplyBody(ev.draftReply ?? '')
                          }}
                        >
                          Propose social reply
                        </Button>
                      </Stack>
                    ) : null}
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </Section>
      </Stack>

      <Dialog open={Boolean(replyEventId)} title="Submit community/social reply to Pipeline queue" onClose={() => setReplyEventId(null)}>
        <Form
          onSubmit={() => {
            if (!replyEventId) return
            void proposeReply
              .run({ signalEventId: replyEventId, leadRef: replyLeadRef, channel: 'social', customBody: replyBody })
              .then(() => {
                setReplyEventId(null)
                void notify('Submitted to Pipeline approval queue')
              })
          }}
        >
          <Stack>
            {choices.data && leads.length === 0 ? (
              <Banner tone="warning" title="No leads yet">
                {`Replies are proposed for a Pipeline lead, so they land in its approval queue and history. Promote an enriched account to Pipeline first. ${BUNDLE_HINT}`}
              </Banner>
            ) : (
              <Select label="Lead" value={replyLeadRef} placeholder="Choose a Pipeline lead" searchable={leads.length > 12} onChange={setReplyLeadRef} options={leads} />
            )}
            <TextField label="Helpful response" multiline value={replyBody} onChange={setReplyBody} required />
            <Button type="submit" variant="primary" loading={proposeReply.loading}>Queue in Pipeline</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function TamWaterfallPage() {
  const candidates = useCollection(app, 'tamCandidates', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 60 })
  const queueAction = useAction(app, 'queueTamAccounts')
  const enrichAction = useAction(app, 'enrichCandidate')
  const [open, setOpen] = useState(false)
  const [companyName, setCompanyName] = useState('')
  const [domain, setDomain] = useState('')
  const [tier, setTier] = useState<(typeof ACCOUNT_TIERS)[number]>('tier_1')
  const [championName, setChampionName] = useState('')
  const [championEmail, setChampionEmail] = useState('')
  const [championRoleTitle, setChampionRoleTitle] = useState('')
  const [championPreviousCompany, setChampionPreviousCompany] = useState('')

  return (
    <Page
      title="TAM Waterfall"
      subtitle="Dynamic target accounts & champion moves enriched via firmographic APIs, live web crawl and Brain"
      icon="building"
      onRefresh={() => void candidates.refresh()}
      actions={
        <Button variant="primary" icon="add" onPress={() => setOpen(true)}>
          Queue Account / Champion
        </Button>
      }
    >
      <Stack gap="lg">
        {candidates.items.length === 0 ? (
          <EmptyState icon="building" title="No TAM candidates queued" description="Add target domains or former champions who changed companies." />
        ) : (
          <Stack>
            <Table
              columns={[
                { key: 'companyName', label: 'Company', width: 'md' },
                { key: 'domain', label: 'Domain', width: 'md' },
                { key: 'tier', label: 'Tier', width: 'sm' },
                { key: 'icpFitScore', label: 'ICP Fit', align: 'end', width: 'sm' },
                { key: 'status', label: 'Stage', type: 'badge', tones: { promoted: 'success', enriched: 'info', queued: 'warning', discarded: 'neutral' } },
              ]}
              rows={candidates.items.map((c) => ({
                id: c.id,
                companyName: c.companyName,
                domain: c.domain,
                tier: c.tier,
                icpFitScore: c.icpFitScore ?? 0,
                status: c.status,
              }))}
            />
            {candidates.items.map((c) => (
              <Card key={c.id}>
                <Stack>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Text weight="semibold">{`${c.companyName} (${c.domain})`}</Text>
                    <Stack direction="horizontal">
                      {c.status !== 'promoted' && c.status !== 'discarded' ? (
                        <Button
                          variant="secondary"
                          loading={enrichAction.loading}
                          onPress={() => {
                            void enrichAction.run({ candidateId: c.id }).then(() => {
                              void candidates.refresh()
                              void notify(`Enriched ${c.companyName}`)
                            })
                          }}
                        >
                          Run waterfall now
                        </Button>
                      ) : null}
                      <StateActions app={app} collection="tamCandidates" record={c} />
                    </Stack>
                  </Stack>
                  {c.dossierSummary ? <Text tone="muted" size="sm">{c.dossierSummary}</Text> : null}
                  <CustomFields app={app} collection="tamCandidates" record={c} />
                </Stack>
              </Card>
            ))}
          </Stack>
        )}
      </Stack>

      <Dialog open={open} title="Queue TAM account or champion move" onClose={() => setOpen(false)}>
        <Form
          onSubmit={() => {
            void queueAction
              .run({
                companyName,
                domain,
                tier,
                ...(championName ? { championName } : {}),
                ...(championEmail ? { championEmail } : {}),
                ...(championRoleTitle ? { championRoleTitle } : {}),
                ...(championPreviousCompany ? { championPreviousCompany } : {}),
              })
              .then(() => {
                setOpen(false)
                setCompanyName('')
                setDomain('')
                void candidates.refresh()
                void notify('Queued for waterfall enrichment')
              })
          }}
        >
          <Stack>
            <TextField label="Company name" value={companyName} onChange={setCompanyName} required />
            <TextField label="Domain" value={domain} onChange={setDomain} placeholder="acme.com" required />
            <Select
              label="Target tier"
              value={tier}
              onChange={(v) => setTier(v as (typeof ACCOUNT_TIERS)[number])}
              options={ACCOUNT_TIERS.map((t) => ({ value: t, label: humanize(t) }))}
            />
            <TextField label="Former champion name (optional)" value={championName} onChange={setChampionName} />
            <TextField label="Former champion new email (optional)" value={championEmail} onChange={setChampionEmail} />
            <TextField label="New role title (optional)" value={championRoleTitle} onChange={setChampionRoleTitle} />
            <TextField label="Previous customer company (optional)" value={championPreviousCompany} onChange={setChampionPreviousCompany} />
            <Button type="submit" variant="primary" loading={queueAction.loading}>Queue candidate</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function StreamsPage() {
  const streams = useCollection(app, 'listeningStreams', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })
  const createStream = useAction(app, 'createListeningStream')
  const scanStream = useAction(app, 'scanListeningStream')
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [sourceKind, setSourceKind] = useState<(typeof STREAM_SOURCES)[number]>('community')
  const [query, setQuery] = useState('')

  return (
    <Page
      title="Listening Streams"
      subtitle="Continuous web, community, social, job-board and review monitoring"
      icon="search"
      onRefresh={() => void streams.refresh()}
      actions={
        <Button variant="primary" icon="add" onPress={() => setOpen(true)}>
          New Stream
        </Button>
      }
    >
      <Stack>
        {streams.items.length === 0 ? (
          <EmptyState icon="search" title="No listening streams configured" description="A stream watches communities, social posts, job boards, news or reviews for a search phrase and turns matching posts into account signals for Pipeline." />
        ) : (
          streams.items.map((s) => (
            <Card key={s.id}>
              <Stack>
                <Stack direction="horizontal" justify="between" align="center">
                  <Stack direction="horizontal" align="center">
                    <Badge tone={s.status === 'active' ? 'success' : 'neutral'}>{s.sourceKind}</Badge>
                    <Text weight="semibold">{s.name}</Text>
                  </Stack>
                  <Stack direction="horizontal">
                    {s.status === 'active' ? (
                      <Button
                        variant="secondary"
                        loading={scanStream.loading}
                        onPress={() => {
                          void scanStream.run({ streamId: s.id }).then((res) => {
                            const r = res as { captured?: number }
                            void streams.refresh()
                            void notify(`Captured ${r?.captured ?? 0} high-intent signals`)
                          })
                        }}
                      >
                        Scan now
                      </Button>
                    ) : null}
                    <StateActions app={app} collection="listeningStreams" record={s} />
                  </Stack>
                </Stack>
                <Text tone="muted" size="sm">{`Query: ${s.query}`}</Text>
                <CustomFields app={app} collection="listeningStreams" record={s} />
              </Stack>
            </Card>
          ))
        )}
      </Stack>

      <Dialog open={open} title="Create listening stream" onClose={() => setOpen(false)}>
        <Form
          onSubmit={() => {
            void createStream.run({ name, sourceKind, query, minIntentWeight: 20 }).then(() => {
              setOpen(false)
              setName('')
              setQuery('')
              void streams.refresh()
              void notify('Listening stream active')
            })
          }}
        >
          <Stack>
            <TextField label="Stream name" value={name} onChange={setName} required />
            <Select
              label="Source kind"
              value={sourceKind}
              onChange={(v) => setSourceKind(v as (typeof STREAM_SOURCES)[number])}
              options={STREAM_SOURCES.map((s) => ({ value: s, label: humanize(s) }))}
            />
            <TextField label="Web/community search query" value={query} onChange={setQuery} required />
            <Button type="submit" variant="primary" loading={createStream.loading}>Create stream</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function ProvidersPage() {
  const me = useMe(app)
  const cfgList = useCollection(app, 'providerConfig', { limit: 1 })
  const configure = useAction(app, 'configureSignals')
  const existing = cfgList.items[0]

  const [enrichmentEndpointUrl, setEnrichmentEndpointUrl] = useState('')
  const [enrichmentApiKey, setEnrichmentApiKey] = useState('')
  const [replayBaseUrl, setReplayBaseUrl] = useState('')
  const [consentDomains, setConsentDomains] = useState('')
  const [replayScriptUrl, setReplayScriptUrl] = useState('')

  return (
    <Page title="Providers & Consent" subtitle="Firmographic API origins, PLG/replay webhooks and OS statistics consent snippets" icon="settings">
      <Stack gap="lg">
        {existing ? (
          <Card>
            <Properties>
              <Property label="Enrichment endpoint">{existing.enrichmentEndpointUrl ?? 'Not set'}</Property>
              <Property label="PLG webhook URL">{existing.plgHookUrl ?? 'Provisioned on save'}</Property>
              <Property label="Replay webhook URL">{existing.replayHookUrl ?? 'Provisioned on save'}</Property>
              <Property label="Consent snippet key">{existing.snippetKey ?? 'None'}</Property>
            </Properties>
          </Card>
        ) : null}

        {me.user?.role === 'admin' ? (
          <Card>
            <Form
              onSubmit={() => {
                void configure
                  .run({
                    ...(enrichmentEndpointUrl ? { enrichmentEndpointUrl } : {}),
                    ...(enrichmentApiKey ? { enrichmentApiKey } : {}),
                    ...(replayBaseUrl ? { replayBaseUrl } : {}),
                    ...(consentDomains ? { consentDomains } : {}),
                    ...(replayScriptUrl ? { replayScriptUrl } : {}),
                  })
                  .then(() => {
                    void cfgList.refresh()
                    void notify('Signals providers & webhooks configured')
                  })
              }}
            >
              <Stack>
                <TextField label="Firmographic enrichment API URL" value={enrichmentEndpointUrl} onChange={setEnrichmentEndpointUrl} placeholder="https://api.enrichment.example/v1/companies" />
                <TextField label="Firmographic API key" value={enrichmentApiKey} onChange={setEnrichmentApiKey} />
                <TextField label="Session replay app base URL" value={replayBaseUrl} onChange={setReplayBaseUrl} placeholder="https://eu.posthog.example" />
                <TextField label="Public domains for statistics consent snippet" value={consentDomains} onChange={setConsentDomains} placeholder="openbase.one, docs.openbase.one" />
                <TextField label="Replay script URL" value={replayScriptUrl} onChange={setReplayScriptUrl} placeholder="https://eu.posthog.example/static/array.js" />
                <Button type="submit" variant="primary" loading={configure.loading}>Save & provision webhooks</Button>
              </Stack>
            </Form>
          </Card>
        ) : (
          <Text tone="muted">Only workspace admins can modify external enrichment credentials and hosting consent snippets.</Text>
        )}
      </Stack>
    </Page>
  )
}

function RecordSignalsSurface({ object }: { object: SurfaceObject }) {
  const view = useReadAction<SurfaceData>(app, 'accountSignalsView', { ref: object.ref }, { collections: ['tamCandidates', 'signalEvents'] })
  const d = view.data

  return (
    <Stack>
      {d?.dossier ? (
        <Section title="Waterfall TAM Dossier">
          <Card>
            <Stack>
              <Properties>
                <Property label="Industry">{d.dossier.industry ?? '—'}</Property>
                <Property label="Employees">{String(d.dossier.employeeCount ?? '—')}</Property>
                <Property label="Funding">{d.dossier.fundingStage ?? '—'}</Property>
                <Property label="ICP Fit">{`${d.dossier.icpFitScore ?? 0}/100`}</Property>
                <Property label="Tech Stack">{d.dossier.techStack ?? '—'}</Property>
              </Properties>
              {d.dossier.dossierSummary ? <Text size="sm">{d.dossier.dossierSummary}</Text> : null}
            </Stack>
          </Card>
        </Section>
      ) : null}

      <Section title="Signals & Session Replay Jump Points">
        {!d?.events?.length ? (
          <EmptyState icon="eye" title="No signals recorded for this record yet" description="Signals appear here once a listening stream, a product webhook or enrichment matches this account." />
        ) : (
          <List>
            {d.events.map((ev) => (
              <ListItem
                key={ev.id}
                icon="eye"
                title={`${ev.category} (+${ev.weight})`}
                subtitle={ev.summary}
                actions={ev.replayUrl ? <Link href={ev.replayUrl}>Replay</Link> : undefined}
              />
            ))}
          </List>
        )}
      </Section>
    </Stack>
  )
}

function HotSignalsWidget() {
  const snap = useReadAction<OverviewData>(app, 'signalsOverview', {}, { collections: ['signalEvents', 'tamCandidates'] })
  const d = snap.data
  return (
    <Card>
      <Grid columns={2}>
        <Stat label="Total signals" value={String(d?.totalSignals ?? 0)} />
        <Stat label="PLG + Replay" value={String((d?.plgCount ?? 0) + (d?.replayCount ?? 0))} />
      </Grid>
    </Card>
  )
}

mountApp({
  pages: {
    '/': { title: 'Radar', icon: 'eye', component: RadarPage },
    '/tam': { title: 'TAM Waterfall', icon: 'building', component: TamWaterfallPage },
    '/streams': { title: 'Streams', icon: 'search', component: StreamsPage },
    '/providers': { title: 'Providers', icon: 'settings', component: ProvidersPage },
  },
  surfaces: {
    'record:account@1': RecordSignalsSurface,
    'record:lead@1': RecordSignalsSurface,
  },
  widgets: {
    hotSignals: HotSignalsWidget,
  },
})
