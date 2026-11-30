import { useState } from 'react'
import { useAction, useBalance, useCollection, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Card,
  Chart,
  Checkbox,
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
  SegmentedControl,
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
import {
  COMPANY_SIZE_LABELS,
  COMPANY_SIZES,
  describeSearch,
  INDUSTRIES,
  normalizeCriteria,
  SENIORITIES,
  SENIORITY_LABELS,
  type CompanySize,
  type SearchCriteria,
  type Seniority,
} from '../shared/people-search'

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
          <Button variant="secondary" icon="users" onPress={() => navigate('/sourcing')}>
            Lead sourcing
          </Button>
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
              { value: 'lead_sourced', label: 'Sourced leads' },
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


type SourcingSetup = {
  apollo: { keySaved: boolean; approval: string }
  bouncer: { keySaved: boolean; approval: string }
  dailyLookupBudget: number
  usedToday: number
  markets: { value: string; label: string; consentRequired: boolean; hasProfile: boolean }[]
}

const RUN_STATUS_LABELS: Record<string, string> = {
  running: 'Running',
  done: 'Done',
  pool_full: 'Enough fresh leads',
  budget_reached: 'Budget used up',
  exhausted: 'No new matches',
  needs_setup: 'Needs setup',
  failed: 'Failed',
  stopped: 'Stopped',
}

const RUN_STATUS_TONES = {
  running: 'info',
  done: 'success',
  pool_full: 'success',
  budget_reached: 'warning',
  exhausted: 'warning',
  needs_setup: 'warning',
  failed: 'danger',
  stopped: 'neutral',
} as const

const splitList = (value: string) => value.split(/[,;\n]/).map((v) => v.trim()).filter(Boolean)

function waitingHosts(setup: SourcingSetup | null): string[] {
  if (!setup) return []
  const hosts: string[] = []
  if (setup.apollo.approval !== 'approved') hosts.push('api.apollo.io')
  if (setup.bouncer.approval !== 'approved') hosts.push('api.usebouncer.com')
  return hosts
}

type PlanForm = {
  market: string
  titles: string
  seniorities: Seniority[]
  industries: string[]
  locations: string
  companySizes: CompanySize[]
  dailyTarget: string
  uncertainEmails: 'skip' | 'add'
}

const emptyForm = (): PlanForm => ({ market: '', titles: '', seniorities: [], industries: [], locations: '', companySizes: [], dailyTarget: '25', uncertainEmails: 'skip' })

function formCriteria(form: PlanForm): SearchCriteria {
  return normalizeCriteria({ titles: splitList(form.titles), seniorities: form.seniorities, industries: form.industries, locations: splitList(form.locations), companySizes: form.companySizes })
}

function toggle<T>(list: T[], value: T, on: boolean): T[] {
  return on ? [...new Set([...list, value])] : list.filter((v) => v !== value)
}

function SourcingPage() {
  const navigate = useNavigate()
  const setup = useReadAction<SourcingSetup>(app, 'leadSourcingSetup', {}, { collections: ['providerConfig', 'sourcingRuns'] })
  const plans = useCollection(app, 'sourcingPlans', { orderBy: { field: 'marketName', direction: 'asc' }, limit: 100 })
  const runs = useCollection(app, 'sourcingRuns', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 })
  const today = new Date().toISOString().slice(0, 10)
  const tally = useBalance(app, 'sourcingTally', { sum: ['found', 'verified', 'dropped', 'added'], groupBy: ['run'], where: { run: { in: runs.items.map((r) => r.id) } } })
  const addedToday = useBalance(app, 'sourcingTally', { sum: ['added'], where: { day: today } })
  const totals = new Map(tally.rows.map((row) => [String(row.group.run), row.sums]))
  const countOf = (runId: string, key: 'found' | 'verified' | 'dropped' | 'added') => totals.get(runId)?.[key] ?? 0
  const people = usePeople(app, { ids: plans.items.map((p) => p.runsAs).filter((id): id is string => Boolean(id)) })
  const save = useAction(app, 'saveLeadSourcing')
  const suggest = useAction<{ criteria: SearchCriteria }>(app, 'suggestLeadSearch')
  const runNow = useAction(app, 'runLeadSourcing')
  const setActive = useAction(app, 'setLeadSourcingActive')
  const [form, setForm] = useState<PlanForm | null>(null)
  const [industryPick, setIndustryPick] = useState('')

  const s = setup.data
  const connected = Boolean(s?.apollo.keySaved && s?.bouncer.keySaved)
  const waiting = waitingHosts(s)
  const planned = new Set(plans.items.map((p) => p.marketRef))
  const chosenMarket = s?.markets.find((m) => m.value === form?.market)
  const criteria = form ? formCriteria(form) : null
  const nameOf = (id: string | null | undefined) => (id && people.byId.has(id) ? people.name(id) : 'a former member')

  const edit = (plan: (typeof plans.items)[number]) =>
    setForm({
      market: plan.marketRef,
      titles: (plan.titles ?? []).join(', '),
      seniorities: plan.seniorities ?? [],
      industries: plan.industries ?? [],
      locations: (plan.locations ?? []).join(', '),
      companySizes: plan.companySizes ?? [],
      dailyTarget: String(plan.dailyTarget),
      uncertainEmails: plan.uncertainEmails,
    })

  return (
    <Page
      title="Lead sourcing"
      subtitle="Finds people who fit a market, checks their business email and adds them to Pipeline every morning"
      icon="users"
      onRefresh={() => {
        setup.refresh()
        void plans.refresh()
        void runs.refresh()
        void tally.refresh()
        void addedToday.refresh()
      }}
      actions={
        <Button variant="primary" icon="add" onPress={() => setForm(emptyForm())}>
          Set up a market
        </Button>
      }
    >
      <Stack gap="lg">
        {s && !connected ? (
          <Stack>
            <Banner tone="warning" title="Not connected yet">
              Lead sourcing uses Apollo to find people and Bouncer to check their email. A workspace admin pastes both API keys under Providers.
            </Banner>
            <Button variant="secondary" icon="settings" onPress={() => navigate('/providers')}>Open Providers</Button>
          </Stack>
        ) : null}
        {s && connected && waiting.length > 0 ? (
          <Banner tone="warning" title="Waiting for approval">
            {`A workspace admin allows ${waiting.join(' and ')} under Admin, Outgoing requests. Until then nothing is searched.`}
          </Banner>
        ) : null}
        {s ? (
          <Grid columns={3}>
            <Stat label="Paid lookups today" value={`${s.usedToday} of ${s.dailyLookupBudget}`} hint="Each revealed email and each email check counts" tone={s.dailyLookupBudget > 0 && s.usedToday >= s.dailyLookupBudget ? 'warning' : 'neutral'} />
            <Stat label="Markets sourcing" value={String(plans.items.filter((p) => p.status === 'active').length)} hint={`${plans.items.length} set up`} />
            <Stat label="Added today" value={String(addedToday.rows[0]?.sums.added ?? 0)} hint="New leads in Pipeline" tone="success" />
          </Grid>
        ) : null}

        {plans.items.length === 0 ? (
          <EmptyState icon="users" title="No market set up yet" description="Choose a market, say whom to look for, and Signals keeps a number of fresh, checked leads ready in Pipeline." />
        ) : (
          plans.items.map((plan) => {
            const last = runs.items.find((r) => r.plan === plan.id)
            return (
              <Card key={plan.id}>
                <Stack>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Stack direction="horizontal" align="center">
                      <Text weight="semibold">{plan.marketName}</Text>
                      <Badge tone={plan.status === 'active' ? 'success' : 'neutral'}>{plan.status === 'active' ? 'Every morning' : 'Paused'}</Badge>
                    </Stack>
                    <Stack direction="horizontal">
                      <Button
                        variant="primary"
                        icon="search"
                        loading={runNow.loading}
                        onPress={() => void runNow.run({ plan: plan.id }).then(() => { void runs.refresh(); void notify('Searching. Results appear here as they come in.') })}
                      >
                        Find leads now
                      </Button>
                      <Button variant="secondary" onPress={() => edit(plan)}>Edit</Button>
                      <Button
                        variant="ghost"
                        loading={setActive.loading}
                        onPress={() => void setActive.run({ plan: plan.id, active: plan.status !== 'active' }).then(() => void plans.refresh())}
                      >
                        {plan.status === 'active' ? 'Pause' : 'Resume'}
                      </Button>
                    </Stack>
                  </Stack>
                  <Text>{describeSearch(normalizeCriteria(plan))}</Text>
                  <Text tone="muted" size="sm">
                    {`Keeps ${plan.dailyTarget} fresh leads ready in Pipeline. ${plan.uncertainEmails === 'add' ? 'Addresses the check cannot confirm are added too, marked as such.' : 'Addresses the check cannot confirm are left out.'}${plan.status === 'active' && plan.runsAs ? ` Runs every morning as ${nameOf(plan.runsAs)}.` : ''}`}
                  </Text>
                  {last ? (
                    <Stack>
                      <Stack direction="horizontal" align="center">
                        <Badge tone={RUN_STATUS_TONES[last.status]}>{RUN_STATUS_LABELS[last.status] ?? last.status}</Badge>
                        <Text size="sm">{`Last run ${last.day}: ${countOf(last.id, 'found')} found, ${countOf(last.id, 'verified')} emails confirmed, ${countOf(last.id, 'dropped')} left out, ${countOf(last.id, 'added')} added to Pipeline`}</Text>
                      </Stack>
                      {last.message ? <Text tone="muted" size="sm">{last.message}</Text> : null}
                    </Stack>
                  ) : (
                    <Text tone="muted" size="sm">Not run yet.</Text>
                  )}
                </Stack>
              </Card>
            )
          })
        )}

        {runs.items.length > 0 ? (
          <Section title="Recent runs">
            <Table
              columns={[
                { key: 'day', label: 'Day', width: 'sm' },
                { key: 'market', label: 'Market', width: 'md' },
                { key: 'status', label: 'Result', type: 'badge', tones: RUN_STATUS_TONES },
                { key: 'found', label: 'Found', align: 'end', width: 'sm' },
                { key: 'verified', label: 'Confirmed', align: 'end', width: 'sm' },
                { key: 'dropped', label: 'Left out', align: 'end', width: 'sm' },
                { key: 'added', label: 'Added', align: 'end', width: 'sm' },
                { key: 'message', label: 'What happened' },
              ]}
              rows={runs.items.map((r) => ({
                id: r.id,
                day: r.day,
                market: plans.items.find((p) => p.id === r.plan)?.marketName ?? '',
                status: r.status,
                found: countOf(r.id, 'found'),
                verified: countOf(r.id, 'verified'),
                dropped: countOf(r.id, 'dropped'),
                added: countOf(r.id, 'added'),
                message: r.message ?? '',
              }))}
            />
          </Section>
        ) : null}
      </Stack>

      <Dialog open={form !== null} title="Lead sourcing for a market" onClose={() => setForm(null)}>
        {form ? (
          <Form
            onSubmit={() => {
              const c = formCriteria(form)
              void save
                .run({ market: form.market, ...c, dailyTarget: Number(form.dailyTarget) || 25, uncertainEmails: form.uncertainEmails, active: true })
                .then(() => {
                  setForm(null)
                  void plans.refresh()
                  void notify('Saved. Signals looks for new leads every morning.')
                })
            }}
          >
            <Stack>
              {s && s.markets.length === 0 ? (
                <Banner tone="warning" title="No markets yet">Markets come from Playbooks, part of the OpenGTM bundle in the App Store.</Banner>
              ) : (
                <Select
                  label="Market"
                  value={form.market}
                  placeholder="Choose a market"
                  searchable={(s?.markets.length ?? 0) > 12}
                  onChange={(market) => setForm({ ...form, market })}
                  options={(s?.markets ?? []).filter((m) => m.value === form.market || !planned.has(m.value)).map((m) => ({ value: m.value, label: m.label }))}
                />
              )}
              {chosenMarket?.consentRequired ? (
                <Banner tone="warning" title="This market needs consent first">
                  People found through a search have not agreed to be contacted, so Signals finds no leads for this market.
                </Banner>
              ) : null}
              {chosenMarket?.hasProfile ? (
                <Button
                  variant="secondary"
                  icon="sparkles"
                  loading={suggest.loading}
                  onPress={() =>
                    void suggest.run({ market: form.market }).then((res) => {
                      if (!res) return
                      setForm({
                        ...form,
                        titles: res.criteria.titles.join(', '),
                        seniorities: res.criteria.seniorities,
                        industries: res.criteria.industries,
                        locations: res.criteria.locations.join(', '),
                        companySizes: res.criteria.companySizes,
                      })
                    })
                  }
                >
                  Suggest from the market’s customer profile
                </Button>
              ) : null}
              <TextField label="Job titles" description="Separate them with commas" value={form.titles} onChange={(titles) => setForm({ ...form, titles })} placeholder="Head of Operations, COO, Plant Manager" />
              <Section title="Seniority">
                <Grid columns={3}>
                  {SENIORITIES.map((value) => (
                    <Checkbox key={value} label={SENIORITY_LABELS[value]} checked={form.seniorities.includes(value)} onChange={(on) => setForm({ ...form, seniorities: toggle(form.seniorities, value, on) })} />
                  ))}
                </Grid>
              </Section>
              <Select
                label="Industries"
                value={industryPick}
                placeholder="Add an industry"
                searchable
                onChange={(value) => {
                  setIndustryPick('')
                  if (value) setForm({ ...form, industries: toggle(form.industries, value, true) })
                }}
                options={INDUSTRIES.filter((i) => !form.industries.includes(i)).map((i) => ({ value: i, label: i }))}
              />
              {form.industries.length > 0 ? (
                <Stack direction="horizontal" wrap>
                  {form.industries.map((i) => (
                    <Button key={i} size="sm" variant="secondary" icon="close" onPress={() => setForm({ ...form, industries: toggle(form.industries, i, false) })}>
                      {i}
                    </Button>
                  ))}
                </Stack>
              ) : null}
              <TextField label="Countries or regions" description="Where the people work; separate them with commas" value={form.locations} onChange={(locations) => setForm({ ...form, locations })} placeholder="Germany, Austria" />
              <Section title="Company size (employees)">
                <Grid columns={4}>
                  {COMPANY_SIZES.map((value) => (
                    <Checkbox key={value} label={COMPANY_SIZE_LABELS[value]} checked={form.companySizes.includes(value)} onChange={(on) => setForm({ ...form, companySizes: toggle(form.companySizes, value, on) })} />
                  ))}
                </Grid>
              </Section>
              <TextField label="Fresh leads to keep ready" type="number" min="1" max="500" description="Each morning Signals tops Pipeline up to this many leads nobody contacted yet" value={form.dailyTarget} onChange={(dailyTarget) => setForm({ ...form, dailyTarget })} />
              <SegmentedControl
                label="Addresses the check cannot confirm (the company accepts every address, or it may bounce)"
                value={form.uncertainEmails}
                onChange={(v) => setForm({ ...form, uncertainEmails: v === 'add' ? 'add' : 'skip' })}
                options={[
                  { value: 'skip', label: 'Leave them out' },
                  { value: 'add', label: 'Add them, marked' },
                ]}
              />
              {criteria ? (
                <Banner tone="info" title="Signals will look for">{describeSearch(criteria)}</Banner>
              ) : null}
              <Button type="submit" variant="primary" loading={save.loading} disabled={!form.market || chosenMarket?.consentRequired || (criteria ? criteria.titles.length === 0 && criteria.seniorities.length === 0 : true)}>
                Save and run every morning
              </Button>
            </Stack>
          </Form>
        ) : null}
      </Dialog>
    </Page>
  )
}

function LeadSourcingConnection() {
  const setup = useReadAction<SourcingSetup>(app, 'leadSourcingSetup', {}, { collections: ['providerConfig'] })
  const configure = useAction(app, 'configureLeadSourcing')
  const [apolloApiKey, setApolloApiKey] = useState('')
  const [bouncerApiKey, setBouncerApiKey] = useState('')
  const [budget, setBudget] = useState('')
  const s = setup.data
  const approval = (value: string | undefined) => (value === 'approved' ? 'Allowed' : value === 'rejected' ? 'Refused by an admin' : value === 'pending' ? 'Waiting for an admin (Admin, Outgoing requests)' : 'Not asked yet')

  return (
    <Card>
      <Section title="Lead sourcing">
        <Stack>
          <Text tone="muted" size="sm">
            Apollo finds people who fit a market and reveals their business email; Bouncer checks that the address exists. Each revealed email and each check is one paid lookup at the provider.
          </Text>
          {s ? (
            <Properties>
              <Property label="Apollo">{`${s.apollo.keySaved ? 'Key saved' : 'No key'} · ${approval(s.apollo.approval)}`}</Property>
              <Property label="Bouncer">{`${s.bouncer.keySaved ? 'Key saved' : 'No key'} · ${approval(s.bouncer.approval)}`}</Property>
              <Property label="Paid lookups per day">{`${s.dailyLookupBudget} (used today: ${s.usedToday})`}</Property>
            </Properties>
          ) : null}
          <Form
            onSubmit={() => {
              void configure
                .run({
                  ...(apolloApiKey ? { apolloApiKey } : {}),
                  ...(bouncerApiKey ? { bouncerApiKey } : {}),
                  ...(budget ? { dailyLookupBudget: Number(budget) } : {}),
                })
                .then(() => {
                  setApolloApiKey('')
                  setBouncerApiKey('')
                  setBudget('')
                  setup.refresh()
                  void notify('Saved. Allow both services under Admin, Outgoing requests.')
                })
            }}
          >
            <Stack>
              <TextField label="Apollo API key" type="password" value={apolloApiKey} onChange={setApolloApiKey} description="Apollo, Settings, Integrations, API. Leave empty to keep the saved key." />
              <TextField label="Bouncer API key" type="password" value={bouncerApiKey} onChange={setBouncerApiKey} description="Bouncer, API. Leave empty to keep the saved key." />
              <TextField label="Paid lookups per day (all markets)" type="number" min="0" value={budget} onChange={setBudget} placeholder={s ? String(s.dailyLookupBudget) : '200'} description="Sourcing stops for the day when this many are used." />
              <Button type="submit" variant="primary" loading={configure.loading}>Save lead sourcing</Button>
            </Stack>
          </Form>
        </Stack>
      </Section>
    </Card>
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

        {me.user?.role === 'admin' ? <LeadSourcingConnection /> : null}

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
    '/sourcing': { title: 'Lead sourcing', icon: 'users', component: SourcingPage },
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
