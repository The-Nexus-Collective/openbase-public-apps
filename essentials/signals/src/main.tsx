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
  useShellContext,
} from '@openbase/app-sdk/ui'
import app, { ACCOUNT_TIERS, STREAM_SOURCES, type SOURCING_SOURCES } from '../openbase.app'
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
import { fmt, titles, useStrings } from './i18n'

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


type SourcingSource = (typeof SOURCING_SOURCES)[number]

type MarketBudgetSetupRow = {
  marketRef: string
  marketName: string
  dailyCapCents: number
  monthlyCapCents: number
  dayKey: string
  daySpentCents: number
  monthKey: string
  monthSpentCents: number
  bufferDays: number
  capacity: { mailboxes: number; firstTouchSlotsPerDay: number; reportedAt: string } | null
}

type ProviderConnectionView = {
  id: string
  name: string
  origin: string | null
  baseUrl: string | null
  authStyle: 'bearer' | 'header' | 'query'
  authName: string | null
  optional: boolean
  originRequested: boolean
  connectionGranted: boolean
  originApproved: boolean
  approval: string
  ready: boolean
  nextStep: string | null
}

type SourcingSetup = {
  ready: boolean
  nextStep: string | null
  googlePlaces: ProviderConnectionView
  millionVerifier: ProviderConnectionView
  apollo: ProviderConnectionView
  enrichment: ProviderConnectionView & { configured: boolean }
  providers: ProviderConnectionView[]
  dailyLookupBudget: number
  usedToday: number
  readErrors: string[]
  marketBudgets: MarketBudgetSetupRow[]
  markets: { value: string; label: string; contactBasis: string; language: string; hasProfile: boolean }[]
  messages: {
    value: string
    label: string
    marketRef: string
    state: string | null
    placesTerms: string[]
    researchHints: string[]
    audienceNote: string | null
  }[]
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

function formatEur(cents: number, locale?: string): string {
  try {
    return new Intl.NumberFormat(locale || undefined, { style: 'currency', currency: 'EUR' }).format(cents / 100)
  } catch {
    return `€${(cents / 100).toFixed(2)}`
  }
}

function waitingHosts(setup: SourcingSetup | null): string[] {
  if (!setup) return []
  const hosts: string[] = []
  if (setup.googlePlaces.connectionGranted && !setup.googlePlaces.originApproved) hosts.push('places.googleapis.com')
  if (setup.millionVerifier.connectionGranted && !setup.millionVerifier.originApproved) hosts.push('api.millionverifier.com')
  if (setup.apollo.connectionGranted && !setup.apollo.originApproved) hosts.push('api.apollo.io')
  return hosts
}

type PlanForm = {
  planId: string | null
  hasAssignedAngle: boolean
  market: string
  message: string
  source: SourcingSource
  placesQueries: string
  placesLocalities: string
  researchHints: string
  researchMaxRounds: string
  researchRunCapEur: string
  titles: string
  seniorities: Seniority[]
  industries: string[]
  locations: string
  companySizes: CompanySize[]
  dailyTarget: string
  uncertainEmails: 'skip' | 'add'
}

type BudgetForm = {
  marketRef: string
  marketName: string
  dailyCapEur: string
  monthlyCapEur: string
  bufferDays: string
}

const emptyForm = (): PlanForm => ({
  planId: null,
  hasAssignedAngle: false,
  market: '',
  message: '',
  source: 'places',
  placesQueries: '',
  placesLocalities: '',
  researchHints: '',
  researchMaxRounds: '8',
  researchRunCapEur: '0.60',
  titles: '',
  seniorities: [],
  industries: [],
  locations: '',
  companySizes: [],
  dailyTarget: '25',
  uncertainEmails: 'skip',
})

function formCriteria(form: PlanForm): SearchCriteria {
  return normalizeCriteria({
    titles: splitList(form.titles),
    seniorities: form.seniorities,
    industries: form.industries,
    locations: splitList(form.locations),
    companySizes: form.companySizes,
  })
}

function toggle<T>(list: T[], value: T, on: boolean): T[] {
  return on ? [...new Set([...list, value])] : list.filter((v) => v !== value)
}

function SourcingPage() {
  const sText = useStrings()
  const { locale } = useShellContext()
  const navigate = useNavigate()
  const setup = useReadAction<SourcingSetup>(app, 'leadSourcingSetup', {}, { collections: ['providerConfig', 'sourcingRuns', 'marketBudgets'] })
  const plans = useCollection(app, 'sourcingPlans', { orderBy: { field: 'marketName', direction: 'asc' }, limit: 100 })
  const runs = useCollection(app, 'sourcingRuns', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 })
  const today = new Date().toISOString().slice(0, 10)
  const tally = useBalance(app, 'sourcingTally', {
    sum: ['found', 'gatesPassed', 'emailsFound', 'verified', 'dossiersReady', 'dropped', 'added'],
    groupBy: ['run'],
    where: { run: { in: runs.items.map((r) => r.id) } },
  })
  const addedToday = useBalance(app, 'sourcingTally', { sum: ['added'], where: { day: today } })
  const totals = new Map(tally.rows.map((row) => [String(row.group.run), row.sums]))
  const countOf = (runId: string, key: 'found' | 'gatesPassed' | 'emailsFound' | 'verified' | 'dossiersReady' | 'dropped' | 'added') =>
    totals.get(runId)?.[key] ?? 0
  const people = usePeople(app, { ids: plans.items.map((p) => p.runsAs).filter((id): id is string => Boolean(id)) })
  const save = useAction(app, 'saveLeadSourcing')
  const saveBudget = useAction(app, 'saveMarketBudget')
  const suggest = useAction<{ criteria: SearchCriteria }>(app, 'suggestLeadSearch')
  const runNow = useAction(app, 'runLeadSourcing')
  const setActive = useAction(app, 'setLeadSourcingActive')
  const [form, setForm] = useState<PlanForm | null>(null)
  const [budgetForm, setBudgetForm] = useState<BudgetForm | null>(null)
  const [industryPick, setIndustryPick] = useState('')

  const s = setup.data
  const connected = Boolean(s?.millionVerifier.connectionGranted && (s?.googlePlaces.connectionGranted || s?.apollo.connectionGranted))
  const waiting = waitingHosts(s)
  const chosenMarket = s?.markets.find((m) => m.value === form?.market)
  const marketAngles = (s?.messages ?? []).filter((m) => !form?.market || m.marketRef === form.market)
  const chosenAngle = marketAngles.find((a) => a.value === form?.message)
  const criteria = form ? formCriteria(form) : null
  const nameOf = (id: string | null | undefined) => (id && people.byId.has(id) ? people.name(id) : sText.formerMember)

  const statusLabel = (status: string): string => {
    const map: Record<string, string> = {
      running: sText.statusRunning,
      done: sText.statusDone,
      pool_full: sText.statusPoolFull,
      budget_reached: sText.statusBudgetReached,
      exhausted: sText.statusExhausted,
      needs_setup: sText.statusNeedsSetup,
      failed: sText.statusFailed,
      stopped: sText.statusStopped,
    }
    return map[status] ?? status
  }

  const sourceLabel = (src: string | null | undefined): string => {
    if (src === 'places') return sText.sourcePlaces
    if (src === 'llm_research') return sText.sourceLlm
    return sText.sourceApollo
  }

  const capacityLabel = (cap: MarketBudgetSetupRow['capacity']): string => {
    if (!cap) return sText.capacityNotReported
    if (cap.mailboxes === 0) return sText.capacityZeroMailboxes
    if (cap.firstTouchSlotsPerDay === 0) return fmt(sText.capacityZeroSlots, { mailboxes: cap.mailboxes })
    return fmt(sText.capacityActive, { mailboxes: cap.mailboxes, slots: cap.firstTouchSlotsPerDay })
  }

  const edit = (plan: (typeof plans.items)[number]) =>
    setForm({
      planId: plan.id,
      hasAssignedAngle: Boolean(plan.messageRef),
      market: plan.marketRef,
      message: plan.messageRef ?? '',
      source: plan.source ?? 'apollo',
      placesQueries: (plan.placesQueries ?? []).join(', '),
      placesLocalities: (plan.placesLocalities ?? []).join(', '),
      researchHints: (plan.researchHints ?? []).join(', '),
      researchMaxRounds: String(plan.researchMaxRounds ?? 8),
      researchRunCapEur: String(((plan.researchRunCapCents ?? 60) / 100).toFixed(2).replace(/\.00$/, '')),
      titles: (plan.titles ?? []).join(', '),
      seniorities: plan.seniorities ?? [],
      industries: plan.industries ?? [],
      locations: (plan.locations ?? []).join(', '),
      companySizes: plan.companySizes ?? [],
      dailyTarget: String(plan.dailyTarget),
      uncertainEmails: plan.uncertainEmails,
    })

  const canSubmit = Boolean(
    form &&
      form.market &&
      form.message &&
      (form.source !== 'apollo' || (criteria && (criteria.titles.length > 0 || criteria.seniorities.length > 0))),
  )

  return (
    <Page
      title={sText.sourcing}
      subtitle={sText.sourcingSub}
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
          {sText.setupPlan}
        </Button>
      }
    >
      <Stack gap="lg">
        {s && s.readErrors && s.readErrors.length > 0 ? (
          <Banner tone="warning" title={sText.playbooksReadErrorTitle}>
            {s.readErrors.join(' ')}
          </Banner>
        ) : null}
        {s && !connected ? (
          <Stack>
            <Banner tone="warning" title={sText.notConnectedTitle}>
              {s.nextStep || sText.notConnectedBody}
            </Banner>
            <Button variant="secondary" icon="settings" onPress={() => navigate('/providers')}>
              {sText.openProviders}
            </Button>
          </Stack>
        ) : null}
        {s && connected && waiting.length > 0 ? (
          <Banner tone="warning" title={sText.waitingApprovalTitle}>
            {fmt(sText.waitingApprovalBody, { hosts: waiting.join(', ') })}
          </Banner>
        ) : null}
        {s ? (
          <Grid columns={3}>
            <Stat
              label={sText.paidLookupsToday}
              value={`${s.usedToday} / ${s.dailyLookupBudget}`}
              hint={sText.paidLookupsHint}
              tone={s.dailyLookupBudget > 0 && s.usedToday >= s.dailyLookupBudget ? 'warning' : 'neutral'}
            />
            <Stat
              label={sText.activePlans}
              value={String(plans.items.filter((p) => p.status === 'active').length)}
              hint={fmt(sText.plansConfigured, { count: plans.items.length })}
            />
            <Stat
              label={sText.addedToday}
              value={String(addedToday.rows[0]?.sums.added ?? 0)}
              hint={sText.addedTodayHint}
              tone="success"
            />
          </Grid>
        ) : null}

        {s && s.marketBudgets && s.marketBudgets.length > 0 ? (
          <Section title={sText.marketBudgetsTitle}>
            <Stack>
              <Text tone="muted" size="sm">{sText.marketBudgetsDesc}</Text>
              {s.marketBudgets.map((mb) => (
                <Card key={mb.marketRef}>
                  <Stack direction="horizontal" justify="between" align="center" wrap>
                    <Stack>
                      <Text weight="semibold">{mb.marketName}</Text>
                      <Stack direction="horizontal" wrap>
                        <Badge tone={mb.daySpentCents >= mb.dailyCapCents && mb.dailyCapCents > 0 ? 'warning' : 'neutral'}>
                          {`${sText.colDailySpend}: ${formatEur(mb.daySpentCents, locale)} / ${formatEur(mb.dailyCapCents, locale)}`}
                        </Badge>
                        <Badge tone={mb.monthSpentCents >= mb.monthlyCapCents && mb.monthlyCapCents > 0 ? 'warning' : 'neutral'}>
                          {`${sText.colMonthlySpend}: ${formatEur(mb.monthSpentCents, locale)} / ${formatEur(mb.monthlyCapCents, locale)}`}
                        </Badge>
                        <Badge tone="neutral">
                          {`${sText.colBufferDays}: ${fmt(sText.bufferDaysValue, { days: mb.bufferDays })}`}
                        </Badge>
                        <Badge tone={mb.capacity ? 'info' : 'neutral'}>
                          {`${sText.colCapacity}: ${capacityLabel(mb.capacity)}`}
                        </Badge>
                      </Stack>
                    </Stack>
                    <Button
                      variant="secondary"
                      onPress={() =>
                        setBudgetForm({
                          marketRef: mb.marketRef,
                          marketName: mb.marketName,
                          dailyCapEur: (mb.dailyCapCents / 100).toFixed(2).replace(/\.00$/, ''),
                          monthlyCapEur: (mb.monthlyCapCents / 100).toFixed(2).replace(/\.00$/, ''),
                          bufferDays: String(mb.bufferDays),
                        })
                      }
                    >
                      {sText.editCapsBtn}
                    </Button>
                  </Stack>
                </Card>
              ))}
            </Stack>
          </Section>
        ) : null}

        {plans.items.length === 0 ? (
          <EmptyState icon="users" title={sText.emptyPlansTitle} description={sText.emptyPlansDesc} />
        ) : (
          plans.items.map((plan) => {
            const last = runs.items.find((r) => r.plan === plan.id)
            const needsAngle = !plan.messageRef
            const isWeekly = plan.source === 'llm_research'
            const llmRounds = plan.researchMaxRounds ?? 8
            const llmCap = formatEur(plan.researchRunCapCents ?? 60, locale)
            return (
              <Card key={plan.id}>
                <Stack>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Stack direction="horizontal" align="center" wrap>
                      <Text weight="semibold">{plan.marketName}</Text>
                      {plan.messageName ? <Badge tone="info">{plan.messageName}</Badge> : null}
                      <Badge tone="neutral">{sourceLabel(plan.source)}</Badge>
                      <Badge tone={plan.status === 'active' ? 'success' : 'neutral'}>
                        {plan.status === 'active' ? (isWeekly ? sText.weeklySchedule : sText.everyMorning) : sText.paused}
                      </Badge>
                      {needsAngle ? <Badge tone="warning">{sText.missingAngleBadge}</Badge> : null}
                    </Stack>
                    <Stack direction="horizontal">
                      <Button
                        variant="primary"
                        icon="search"
                        disabled={needsAngle}
                        loading={runNow.loading}
                        onPress={() =>
                          void runNow.run({ plan: plan.id }).then(() => {
                            void runs.refresh()
                            void notify(sText.searchingNotify)
                          })
                        }
                      >
                        {sText.findLeadsNow}
                      </Button>
                      <Button variant="secondary" onPress={() => edit(plan)}>
                        {sText.edit}
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={needsAngle && plan.status !== 'active'}
                        loading={setActive.loading}
                        onPress={() =>
                          void setActive
                            .run({ plan: plan.id, active: plan.status !== 'active' })
                            .then(() => void plans.refresh())
                        }
                      >
                        {plan.status === 'active' ? sText.pause : sText.resume}
                      </Button>
                    </Stack>
                  </Stack>
                  {needsAngle ? <Text tone="muted" size="sm">{sText.missingAngleHint}</Text> : null}
                  <Text>
                    {plan.source === 'places'
                      ? (plan.placesQueries ?? []).length > 0
                        ? fmt(sText.planSummaryPlacesTerms, { terms: (plan.placesQueries ?? []).join(', ') })
                        : sText.planSummaryPlacesAuto
                      : plan.source === 'llm_research'
                        ? (plan.researchHints ?? []).length > 0
                          ? fmt(sText.planSummaryLlmHints, {
                              rounds: llmRounds,
                              cap: llmCap,
                              hints: (plan.researchHints ?? []).join(', '),
                            })
                          : fmt(sText.planSummaryLlmAuto, { rounds: llmRounds, cap: llmCap })
                        : describeSearch(normalizeCriteria(plan))}
                  </Text>
                  <Text tone="muted" size="sm">
                    {[
                      fmt(sText.planSummaryTarget, { target: plan.dailyTarget }),
                      plan.uncertainEmails === 'add' ? sText.planSummaryUncertainAdd : sText.planSummaryUncertainSkip,
                      plan.status === 'active'
                        ? isWeekly
                          ? sText.planSummaryRunsWeekly
                          : plan.runsAs
                            ? fmt(sText.planSummaryRunsAs, { name: nameOf(plan.runsAs) })
                            : ''
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  </Text>
                  {last ? (
                    <Stack>
                      <Stack direction="horizontal" align="center" wrap>
                        <Badge tone={RUN_STATUS_TONES[last.status]}>{statusLabel(last.status)}</Badge>
                        <Text size="sm">
                          {fmt(sText.lastRunFunnel, {
                            day: last.day,
                            found: countOf(last.id, 'found'),
                            gates: countOf(last.id, 'gatesPassed'),
                            emails: countOf(last.id, 'emailsFound'),
                            verified: countOf(last.id, 'verified'),
                            dossiers: countOf(last.id, 'dossiersReady'),
                            added: countOf(last.id, 'added'),
                            dropped: countOf(last.id, 'dropped'),
                          })}
                        </Text>
                      </Stack>
                      {last.message ? <Text tone="muted" size="sm">{last.message}</Text> : null}
                    </Stack>
                  ) : (
                    <Text tone="muted" size="sm">{sText.notRunYet}</Text>
                  )}
                </Stack>
              </Card>
            )
          })
        )}

        {runs.items.length > 0 ? (
          <Section title={sText.recentRuns}>
            <Table
              columns={[
                { key: 'day', label: sText.colDay, width: 'sm' },
                { key: 'market', label: sText.colMarket, width: 'md' },
                { key: 'angle', label: sText.colAngle, width: 'md' },
                { key: 'source', label: sText.colSource, width: 'sm' },
                { key: 'status', label: sText.colResult, type: 'badge', tones: RUN_STATUS_TONES },
                { key: 'found', label: sText.colFound, align: 'end', width: 'sm' },
                { key: 'gatesPassed', label: sText.colGates, align: 'end', width: 'sm' },
                { key: 'emailsFound', label: sText.colEmails, align: 'end', width: 'sm' },
                { key: 'verified', label: sText.colVerified, align: 'end', width: 'sm' },
                { key: 'dossiersReady', label: sText.colDossiers, align: 'end', width: 'sm' },
                { key: 'added', label: sText.colAdded, align: 'end', width: 'sm' },
                { key: 'message', label: sText.colMessage },
              ]}
              rows={runs.items.map((r) => {
                const plan = plans.items.find((p) => p.id === r.plan)
                return {
                  id: r.id,
                  day: r.day,
                  market: plan?.marketName ?? '',
                  angle: plan?.messageName ?? '—',
                  source: sourceLabel(plan?.source),
                  status: r.status,
                  found: countOf(r.id, 'found'),
                  gatesPassed: countOf(r.id, 'gatesPassed'),
                  emailsFound: countOf(r.id, 'emailsFound'),
                  verified: countOf(r.id, 'verified'),
                  dossiersReady: countOf(r.id, 'dossiersReady'),
                  added: countOf(r.id, 'added'),
                  message: r.message ?? '',
                }
              })}
            />
          </Section>
        ) : null}
      </Stack>

      <Dialog open={budgetForm !== null} title={sText.budgetDialogTitle} onClose={() => setBudgetForm(null)}>
        {budgetForm ? (
          <Form
            onSubmit={() => {
              const dailyCapCents = Math.max(0, Math.round((Number(budgetForm.dailyCapEur) || 0) * 100))
              const monthlyCapCents = Math.max(0, Math.round((Number(budgetForm.monthlyCapEur) || 0) * 100))
              const bufferDays = Math.max(1, Math.min(30, Math.round(Number(budgetForm.bufferDays) || 3)))
              void saveBudget
                .run({
                  market: budgetForm.marketRef,
                  dailyCapCents,
                  monthlyCapCents,
                  bufferDays,
                })
                .then(() => {
                  setBudgetForm(null)
                  setup.refresh()
                  void notify(sText.savedCapsNotify)
                })
            }}
          >
            <Stack>
              <Text weight="semibold">{budgetForm.marketName}</Text>
              <TextField
                label={sText.dailyCapEurLabel}
                type="number"
                min="0"
                value={budgetForm.dailyCapEur}
                onChange={(dailyCapEur) => setBudgetForm({ ...budgetForm, dailyCapEur })}
              />
              <TextField
                label={sText.monthlyCapEurLabel}
                type="number"
                min="0"
                value={budgetForm.monthlyCapEur}
                onChange={(monthlyCapEur) => setBudgetForm({ ...budgetForm, monthlyCapEur })}
              />
              <TextField
                label={sText.bufferDaysLabel}
                description={sText.bufferDaysDesc}
                type="number"
                min="1"
                max="30"
                value={budgetForm.bufferDays}
                onChange={(bufferDays) => setBudgetForm({ ...budgetForm, bufferDays })}
              />
              <Button type="submit" variant="primary" loading={saveBudget.loading}>
                {sText.saveCapsBtn}
              </Button>
            </Stack>
          </Form>
        ) : null}
      </Dialog>

      <Dialog open={form !== null} title={sText.dialogTitle} onClose={() => setForm(null)}>
        {form ? (
          <Form
            onSubmit={() => {
              const c = formCriteria(form)
              const runCapCents = Math.max(1, Math.min(10_000, Math.round((Number(form.researchRunCapEur) || 5) * 100)))
              const maxRounds = Math.max(1, Math.min(8, Math.round(Number(form.researchMaxRounds) || 8)))
              void save
                .run({
                  ...(form.planId ? { plan: form.planId } : {}),
                  market: form.market,
                  message: form.message,
                  source: form.source,
                  ...(form.source === 'apollo' ? c : {}),
                  ...(form.source === 'places'
                    ? {
                        placesQueries: splitList(form.placesQueries),
                        placesLocalities: splitList(form.placesLocalities),
                      }
                    : {}),
                  ...(form.source === 'llm_research'
                    ? {
                        researchHints: splitList(form.researchHints),
                        placesLocalities: splitList(form.placesLocalities),
                        researchMaxRounds: maxRounds,
                        researchRunCapCents: runCapCents,
                      }
                    : {}),
                  dailyTarget: Number(form.dailyTarget) || 25,
                  uncertainEmails: form.uncertainEmails,
                  active: true,
                })
                .then(() => {
                  const isWeekly = form.source === 'llm_research'
                  setForm(null)
                  void plans.refresh()
                  void notify(isWeekly ? sText.savedPlanWeeklyNotify : sText.savedPlanNotify)
                })
            }}
          >
            <Stack>
              {form.planId ? <Text tone="muted" size="sm">{sText.immutablePlanHint}</Text> : null}
              {s && s.markets.length === 0 ? (
                <Banner tone="warning" title={sText.noMarketsTitle}>{sText.noMarketsBody}</Banner>
              ) : (
                <Select
                  label={sText.marketLabel}
                  value={form.market}
                  placeholder={sText.marketPlaceholder}
                  disabled={form.planId !== null}
                  searchable={(s?.markets.length ?? 0) > 12}
                  onChange={(market) => setForm({ ...form, market, message: '' })}
                  options={(s?.markets ?? []).map((m) => ({ value: m.value, label: m.label }))}
                />
              )}
              {form.market && marketAngles.length === 0 ? (
                <Banner tone="warning" title={sText.noAnglesTitle}>{sText.noAnglesBody}</Banner>
              ) : (
                <Select
                  label={sText.angleLabel}
                  value={form.message}
                  placeholder={sText.anglePlaceholder}
                  disabled={form.planId !== null && form.hasAssignedAngle}
                  searchable={marketAngles.length > 12}
                  onChange={(message) => {
                    const angle = marketAngles.find((a) => a.value === message)
                    setForm({
                      ...form,
                      message,
                      placesQueries: form.placesQueries || (angle?.placesTerms ?? []).join(', '),
                      researchHints: form.researchHints || (angle?.researchHints ?? []).join(', '),
                    })
                  }}
                  options={marketAngles.map((a) => ({ value: a.value, label: a.label }))}
                />
              )}
              {chosenMarket?.contactBasis === 'consent_required' ? (
                <Banner tone="info" title={sText.consentInfoTitle}>{sText.consentInfoBody}</Banner>
              ) : null}
              <SegmentedControl
                label={sText.sourceLabel}
                value={form.source}
                onChange={(v) => {
                  if (form.planId !== null) return
                  const next: SourcingSource = v === 'apollo' ? 'apollo' : v === 'llm_research' ? 'llm_research' : 'places'
                  setForm({ ...form, source: next })
                }}
                options={[
                  { value: 'places', label: sText.sourcePlaces },
                  { value: 'llm_research', label: sText.sourceLlm },
                  { value: 'apollo', label: sText.sourceApollo },
                ]}
              />
              {form.source === 'places' ? (
                <Stack>
                  {chosenAngle && chosenAngle.placesTerms.length > 0 ? (
                    <Button
                      variant="secondary"
                      icon="sparkles"
                      onPress={() => setForm({ ...form, placesQueries: chosenAngle.placesTerms.join(', ') })}
                    >
                      {sText.applyPlaybooksHintsBtn}
                    </Button>
                  ) : null}
                  <TextField
                    label={sText.placesTermsLabel}
                    description={sText.placesTermsDesc}
                    value={form.placesQueries}
                    onChange={(placesQueries) => setForm({ ...form, placesQueries })}
                    placeholder={sText.placesTermsPlaceholder}
                  />
                  <TextField
                    label={sText.placesLocalitiesLabel}
                    description={sText.placesLocalitiesDesc}
                    value={form.placesLocalities}
                    onChange={(placesLocalities) => setForm({ ...form, placesLocalities })}
                    placeholder={sText.placesLocalitiesPlaceholder}
                  />
                </Stack>
              ) : form.source === 'llm_research' ? (
                <Stack>
                  {chosenAngle && chosenAngle.researchHints.length > 0 ? (
                    <Button
                      variant="secondary"
                      icon="sparkles"
                      onPress={() => setForm({ ...form, researchHints: chosenAngle.researchHints.join(', ') })}
                    >
                      {sText.applyPlaybooksHintsBtn}
                    </Button>
                  ) : null}
                  <TextField
                    label={sText.researchHintsLabel}
                    description={sText.researchHintsDesc}
                    value={form.researchHints}
                    onChange={(researchHints) => setForm({ ...form, researchHints })}
                    placeholder={sText.researchHintsPlaceholder}
                  />
                  <TextField
                    label={sText.placesLocalitiesLabel}
                    description={sText.placesLocalitiesDesc}
                    value={form.placesLocalities}
                    onChange={(placesLocalities) => setForm({ ...form, placesLocalities })}
                    placeholder={sText.placesLocalitiesPlaceholder}
                  />
                  <Grid columns={2}>
                    <TextField
                      label={sText.researchMaxRoundsLabel}
                      description={sText.researchMaxRoundsDesc}
                      type="number"
                      min="1"
                      max="8"
                      value={form.researchMaxRounds}
                      onChange={(researchMaxRounds) => setForm({ ...form, researchMaxRounds })}
                    />
                    <TextField
                      label={sText.researchRunCapLabel}
                      description={sText.researchRunCapDesc}
                      type="number"
                      min="0.01"
                      max="100"
                      value={form.researchRunCapEur}
                      onChange={(researchRunCapEur) => setForm({ ...form, researchRunCapEur })}
                    />
                  </Grid>
                </Stack>
              ) : (
                <Stack>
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
                      {sText.suggestBtn}
                    </Button>
                  ) : null}
                  <TextField
                    label={sText.jobTitlesLabel}
                    description={sText.jobTitlesDesc}
                    value={form.titles}
                    onChange={(titles) => setForm({ ...form, titles })}
                    placeholder="Head of Operations, COO, Plant Manager"
                  />
                  <Section title={sText.seniorityLabel}>
                    <Grid columns={3}>
                      {SENIORITIES.map((value) => (
                        <Checkbox
                          key={value}
                          label={SENIORITY_LABELS[value]}
                          checked={form.seniorities.includes(value)}
                          onChange={(on) => setForm({ ...form, seniorities: toggle(form.seniorities, value, on) })}
                        />
                      ))}
                    </Grid>
                  </Section>
                  <Select
                    label={sText.industriesLabel}
                    value={industryPick}
                    placeholder={sText.industriesPlaceholder}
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
                        <Button
                          key={i}
                          size="sm"
                          variant="secondary"
                          icon="close"
                          onPress={() => setForm({ ...form, industries: toggle(form.industries, i, false) })}
                        >
                          {i}
                        </Button>
                      ))}
                    </Stack>
                  ) : null}
                  <TextField
                    label={sText.locationsLabel}
                    description={sText.locationsDesc}
                    value={form.locations}
                    onChange={(locations) => setForm({ ...form, locations })}
                    placeholder="Germany, Austria"
                  />
                  <Section title={sText.companySizeLabel}>
                    <Grid columns={4}>
                      {COMPANY_SIZES.map((value) => (
                        <Checkbox
                          key={value}
                          label={COMPANY_SIZE_LABELS[value]}
                          checked={form.companySizes.includes(value)}
                          onChange={(on) => setForm({ ...form, companySizes: toggle(form.companySizes, value, on) })}
                        />
                      ))}
                    </Grid>
                  </Section>
                  {criteria ? <Banner tone="info" title={sText.previewTitle}>{describeSearch(criteria)}</Banner> : null}
                </Stack>
              )}
              <TextField
                label={sText.dailyTargetLabel}
                type="number"
                min="1"
                max="500"
                description={sText.dailyTargetDesc}
                value={form.dailyTarget}
                onChange={(dailyTarget) => setForm({ ...form, dailyTarget })}
              />
              <SegmentedControl
                label={sText.uncertainLabel}
                value={form.uncertainEmails}
                onChange={(v) => setForm({ ...form, uncertainEmails: v === 'add' ? 'add' : 'skip' })}
                options={[
                  { value: 'skip', label: sText.uncertainSkip },
                  { value: 'add', label: sText.uncertainAdd },
                ]}
              />
              <Button type="submit" variant="primary" loading={save.loading} disabled={!canSubmit}>
                {form.source === 'llm_research' ? sText.savePlanWeeklyBtn : sText.savePlanBtn}
              </Button>
            </Stack>
          </Form>
        ) : null}
      </Dialog>
    </Page>
  )
}

function ProviderConnectionCard({ provider }: { provider: ProviderConnectionView }) {
  const sText = useStrings()
  const approvalLabel =
    provider.approval === 'approved'
      ? sText.approvalAllowed
      : provider.approval === 'rejected'
        ? sText.approvalRejected
        : provider.approval === 'pending'
          ? sText.approvalPending
          : sText.approvalNotAsked
  const authSummary =
    provider.authStyle === 'header'
      ? `${provider.authStyle} (${provider.authName ?? ''})`
      : provider.authStyle === 'query'
        ? `${provider.authStyle} (${provider.authName ?? ''})`
        : provider.authStyle

  return (
    <Card>
      <Stack>
        <Stack direction="horizontal" justify="between" align="center" wrap>
          <Text weight="semibold">{provider.optional ? `${provider.name} (${sText.optionalLabel})` : provider.name}</Text>
          <Badge tone={provider.ready ? 'success' : provider.connectionGranted ? 'info' : 'warning'}>
            {provider.ready ? sText.providerReady : provider.connectionGranted ? sText.providerWaitingApproval : sText.providerNotConnected}
          </Badge>
        </Stack>
        <Properties>
          <Property label={sText.propOriginRequested} value={provider.originRequested ? sText.yesLabel : sText.approvalNotAsked} />
          <Property label={sText.propConnectionGranted} value={provider.connectionGranted ? sText.connectionGrantedLabel : sText.noConnectionLabel} />
          <Property label={sText.propAdminApproval} value={approvalLabel} />
          {provider.baseUrl ? <Property label={sText.propBaseUrl} value={provider.baseUrl} /> : null}
          <Property label={sText.propAuthStyle} value={authSummary} />
        </Properties>
        {provider.nextStep ? <Text tone="muted" size="sm">{provider.nextStep}</Text> : null}
      </Stack>
    </Card>
  )
}

function LeadSourcingConnection() {
  const sText = useStrings()
  const setup = useReadAction<SourcingSetup>(app, 'leadSourcingSetup', {}, { collections: ['providerConfig'] })
  const configure = useAction(app, 'configureLeadSourcing')
  const [budget, setBudget] = useState('')
  const s = setup.data

  return (
    <Card>
      <Section title={sText.sourcing}>
        <Stack>
          <Text tone="muted" size="sm">{sText.providersSectionDesc}</Text>
          {s ? (
            <Stack>
              <Properties>
                <Property label={sText.propDailyBudget} value={`${s.dailyLookupBudget} (${fmt(sText.usedTodayLabel, { used: s.usedToday })})`} />
              </Properties>
              <ProviderConnectionCard provider={s.googlePlaces} />
              <ProviderConnectionCard provider={s.millionVerifier} />
              <ProviderConnectionCard provider={s.apollo} />
            </Stack>
          ) : null}
          <Form
            onSubmit={() => {
              void configure
                .run({
                  ...(budget ? { dailyLookupBudget: Number(budget) } : {}),
                })
                .then(() => {
                  setBudget('')
                  setup.refresh()
                  void notify(sText.savedProvidersNotify)
                })
            }}
          >
            <Stack>
              <TextField
                label={sText.budgetLabel}
                type="number"
                min="0"
                value={budget}
                onChange={setBudget}
                placeholder={s ? String(s.dailyLookupBudget) : '200'}
                description={sText.budgetDesc}
              />
              <Button type="submit" variant="primary" loading={configure.loading}>
                {sText.saveProvidersBtn}
              </Button>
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
  const setup = useReadAction<SourcingSetup>(app, 'leadSourcingSetup', {}, { collections: ['providerConfig'] })
  const configure = useAction(app, 'configureSignals')
  const existing = cfgList.items[0]

  const [enrichmentEndpointUrl, setEnrichmentEndpointUrl] = useState('')
  const [replayBaseUrl, setReplayBaseUrl] = useState('')
  const [consentDomains, setConsentDomains] = useState('')
  const [replayScriptUrl, setReplayScriptUrl] = useState('')

  return (
    <Page title="Providers & Consent" subtitle="REST API connections, PLG/replay webhooks and OS statistics consent snippets" icon="settings">
      <Stack gap="lg">
        {existing ? (
          <Card>
            <Properties>
              <Property label="Enrichment endpoint" value={existing.enrichmentEndpointUrl ?? 'Not set'} />
              <Property label="PLG webhook URL" value={existing.plgHookUrl ?? 'Provisioned on save'} />
              <Property label="Replay webhook URL" value={existing.replayHookUrl ?? 'Provisioned on save'} />
              <Property label="Consent snippet key" value={existing.snippetKey ?? 'None'} />
            </Properties>
          </Card>
        ) : null}

        {setup.data?.enrichment.configured ? <ProviderConnectionCard provider={setup.data.enrichment} /> : null}

        {me.user?.role === 'admin' ? <LeadSourcingConnection /> : null}

        {me.user?.role === 'admin' ? (
          <Card>
            <Form
              onSubmit={() => {
                void configure
                  .run({
                    ...(enrichmentEndpointUrl ? { enrichmentEndpointUrl } : {}),
                    ...(replayBaseUrl ? { replayBaseUrl } : {}),
                    ...(consentDomains ? { consentDomains } : {}),
                    ...(replayScriptUrl ? { replayScriptUrl } : {}),
                  })
                  .then(() => {
                    void cfgList.refresh()
                    setup.refresh()
                    void notify('Signals providers & webhooks configured')
                  })
              }}
            >
              <Stack>
                <TextField label="Firmographic enrichment API URL" value={enrichmentEndpointUrl} onChange={setEnrichmentEndpointUrl} placeholder="https://api.enrichment.example/v1/companies" description="Connect the API key via the assistant’s secure key card or Settings → Connections → REST API (auth style bearer) and grant it to Signals." />
                <TextField label="Session replay app base URL" value={replayBaseUrl} onChange={setReplayBaseUrl} placeholder="https://eu.posthog.example" />
                <TextField label="Public domains for statistics consent snippet" value={consentDomains} onChange={setConsentDomains} placeholder="openbase.one, docs.openbase.one" />
                <TextField label="Replay script URL" value={replayScriptUrl} onChange={setReplayScriptUrl} placeholder="https://eu.posthog.example/static/array.js" />
                <Button type="submit" variant="primary" loading={configure.loading}>Save & provision webhooks</Button>
              </Stack>
            </Form>
          </Card>
        ) : (
          <Text tone="muted">Only workspace admins can modify external enrichment settings and hosting consent snippets.</Text>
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
                <Property label="Industry" value={d.dossier.industry ?? '—'} />
                <Property label="Employees" value={String(d.dossier.employeeCount ?? '—')} />
                <Property label="Funding" value={d.dossier.fundingStage ?? '—'} />
                <Property label="ICP Fit" value={`${d.dossier.icpFitScore ?? 0}/100`} />
                <Property label="Tech Stack" value={d.dossier.techStack ?? '—'} />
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
    '/': { title: 'Radar', titles: titles('radar'), icon: 'eye', component: RadarPage },
    '/sourcing': { title: 'Lead sourcing', titles: titles('sourcing'), icon: 'users', component: SourcingPage },
    '/tam': { title: 'TAM Waterfall', titles: titles('tam'), icon: 'building', component: TamWaterfallPage },
    '/streams': { title: 'Streams', titles: titles('streams'), icon: 'search', component: StreamsPage },
    '/providers': { title: 'Providers', titles: titles('providers'), icon: 'settings', component: ProvidersPage },
  },
  surfaces: {
    'record:account@1': RecordSignalsSurface,
    'record:lead@1': RecordSignalsSurface,
  },
  widgets: {
    hotSignals: HotSignalsWidget,
  },
})
