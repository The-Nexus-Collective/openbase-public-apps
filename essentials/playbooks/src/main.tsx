import { useEffect, useState } from 'react'
import { useAction, useClient, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import {
  AuditLog,
  Badge,
  Banner,
  Button,
  Card,
  Chart,
  CustomFields,
  Dialog,
  Disclosure,
  EmptyState,
  Filter,
  FilterBar,
  Form,
  Grid,
  List,
  ListItem,
  mountApp,
  notify,
  Page,
  Properties,
  Property,
  RichText,
  Section,
  Select,
  Stack,
  Stat,
  StateActions,
  Table,
  TableCell,
  Text,
  TextField,
  useNavigate,
  usePath,
} from '@openbase/app-sdk/ui'
import app, {
  LESSON_KINDS,
  type CompetitorProfileData,
  type MarketPersona,
  type ProductProfileData,
  type StructuredIcp,
} from '../openbase.app'
import { CONTACT_BASES, MESSAGE_CHANNELS } from '../shared/contracts'
import { buildMarketFormLocalePayload } from '../shared/market-locale'
import { isUspMatrixFresh, selectUspCompetitors } from '../shared/usp'
import { titles, useStrings } from './i18n'

type AngleStat = {
  id: string
  market: string
  name: string
  status: string
  origin: string
  sent: number
  replied: number
  positiveReplies: number
  meetings: number
  won: number
  bounced: number
  unsubscribed: number
  interested: number
  replyRatePct: number
  interestedRatePct: number
  sampleReady: boolean
  minSampleSends: number
  recommendation: 'scale' | 'keep_testing' | 'stop'
  recommendationReason: string
}

type PendingVerdict = {
  id: string
  market: string
  marketCode: string
  message: string
  angleName: string
  verdict: 'scale' | 'keep_testing' | 'stop'
  reason: string
  sent: number
  replied: number
  positiveReplies: number
  meetings: number
  minSampleSends: number
  status: string
}

type CockpitData = {
  markets: {
    id: string
    code: string
    name: string
    status: string
    contactBasis: string
    currency?: string | null
    domain?: string | null
    product?: string | null
    productProfile?: string | null
  }[]
  products: {
    id: string
    name: string
    website: string
    profileStatus: string
    profileUpdatedAt?: string | null
  }[]
  angles: AngleStat[]
  recommendations: { angleId: string; angleName: string; action: string; summary: string }[]
  pendingVerdicts: PendingVerdict[]
  proposedAnglesCount: number
  activeFactsCount: number
  activeLessonsCount: number
  approvedBudgetTotal: number
  plannedBudgetTotal: number
  installedApps: { id: string; name: string; asks?: string[] }[]
  grants: { callers: string[]; readers: string[] }
}

type CollectionName = keyof (typeof app)['collections'] & string

/**
 * One record by id, live while it is among the 200 most recently changed of its collection (the ones
 * people work on), otherwise read once. Lists cannot filter on `id`.
 */
function useRecord<K extends CollectionName>(name: K, id: string | null | undefined) {
  const client = useClient(app)
  const live = useCollection(app, name, { orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 200 })
  const fromList = id ? live.items.find((r) => r.id === id) : undefined
  const [fetched, setFetched] = useState<{ id: string; item: (typeof live.items)[number] | null } | null>(null)
  const needsFetch = Boolean(id) && !fromList && !live.loading
  useEffect(() => {
    if (!needsFetch || !id) return
    let current = true
    client
      .collection(name)
      .get(id)
      .then((item) => {
        if (current) setFetched({ id, item: (item ?? null) as (typeof live.items)[number] | null })
      })
      .catch(() => {
        if (current) setFetched({ id, item: null })
      })
    return () => {
      current = false
    }
  }, [client, name, id, needsFetch])
  const item = fromList ?? (fetched && fetched.id === id ? (fetched.item ?? undefined) : undefined)
  const loading = Boolean(id) && !item && (live.loading || (needsFetch && fetched?.id !== id))
  return { item, loading }
}

type Strings = ReturnType<typeof useStrings>

function contactBasisLabel(t: Strings, basis: string): string {
  if (basis === 'opt_out') return t.contactBasisOptOut
  if (basis === 'legitimate_interest') return t.contactBasisLegitimateInterest
  if (basis === 'consent_required') return t.contactBasisConsentRequired
  return basis
}

function contactBasisOptions(t: Strings) {
  return CONTACT_BASES.map((b) => ({ value: b, label: contactBasisLabel(t, b) }))
}

const LESSON_KIND_LABELS: Record<(typeof LESSON_KINDS)[number], string> = {
  messaging: 'Messaging',
  targeting: 'Targeting',
  next_step: 'Next step',
  tone: 'Tone',
  objection: 'Objection handling',
  other: 'Other',
}

const VERDICT_LABELS: Record<'scale' | 'keep_testing' | 'stop', string> = {
  scale: 'Scale up',
  keep_testing: 'Keep testing',
  stop: 'Stop angle',
}

const PROFILE_STATUS_LABELS: Record<string, string> = {
  empty: 'Not researched yet',
  researching: 'Reading the website…',
  ready: 'Profile ready',
  failed: 'Needs retry',
}

const KNOWLEDGE_STATUS_LABELS: Record<string, string> = {
  proposed: 'Needs review',
  active: 'Active for drafters',
  retired: 'Retired',
}

const STATUS_TONES = {
  active: 'success',
  confirmed: 'success',
  scaling: 'success',
  approved: 'success',
  ready: 'success',
  scale: 'success',
  accepted: 'success',
  testing: 'info',
  planned: 'info',
  keep_testing: 'info',
  researching: 'info',
  running: 'info',
  suggested: 'warning',
  proposed: 'warning',
  pending: 'warning',
  paused: 'warning',
  empty: 'neutral',
  superseded: 'neutral',
  stopped: 'danger',
  stop: 'danger',
  failed: 'danger',
  draft: 'neutral',
  closed: 'neutral',
  retired: 'neutral',
  dismissed: 'neutral',
} as const

function statusTone(status: string): 'neutral' | 'info' | 'success' | 'warning' | 'danger' {
  return STATUS_TONES[status as keyof typeof STATUS_TONES] ?? 'neutral'
}

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong. Please try again.'
}

const usesPlaybooks = (a: { asks?: string[] }) => a.asks?.some((k) => k === 'market@1' || k === 'message@1') ?? false

function StartCard({ data, onChanged }: { data: CockpitData; onChanged: () => void }) {
  const t = useStrings()
  const navigate = useNavigate()
  const me = useMe(app)
  const grantApps = useAction(app, 'grantApps')
  const gtmApps = data.installedApps.filter(usesPlaybooks)
  const pending = gtmApps.filter((a) => !data.grants.readers.includes(a.id) || !data.grants.callers.includes(a.id))
  const steps = [data.markets.length > 0, data.angles.length > 0, gtmApps.length > 0 && pending.length === 0]
  if (steps.every(Boolean)) return null
  const firstOpen = steps.indexOf(false)
  const meta = (i: number) => (steps[i] ? t.stepDone : i === firstOpen ? t.stepNext : t.stepLater)
  const icon = (i: number, open: string) => (steps[i] ? 'check' : open)
  const names = (apps: { name: string }[]) => apps.map((a) => a.name).join(', ')
  const appsHint =
    gtmApps.length === 0 ? t.startAppsNone : pending.length > 0 ? `${names(pending)} ${t.startAppsPending}` : `${t.startAppsDone} ${names(gtmApps)}`
  const allow = () => {
    const ids = pending.map((a) => a.id)
    const merge = (current: string[]) => [...new Set([...current, ...ids])]
    void grantApps
      .run({ callers: merge(data.grants.callers), readers: merge(data.grants.readers) })
      .then(() => {
        void notify(t.saved)
        onChanged()
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }
  return (
    <Card>
      <Stack>
        <Text weight="semibold">{t.startTitle}</Text>
        <List>
          <ListItem icon={icon(0, 'globe')} title={`1 · ${t.startMarket}`} subtitle={t.startMarketHint} meta={meta(0)} onPress={() => navigate('/markets')} />
          <ListItem icon={icon(1, 'star')} title={`2 · ${t.startAngle}`} subtitle={t.startAngleHint} meta={meta(1)} onPress={() => navigate('/messages')} />
          <ListItem icon={icon(2, 'layers')} title={`3 · ${t.startApps}`} subtitle={appsHint} meta={meta(2)} />
        </List>
        {pending.length > 0 && me.user?.role === 'admin' ? (
          <Stack direction="horizontal">
            <Button variant="primary" icon="check" loading={grantApps.loading} onPress={allow}>
              {t.startAllow}
            </Button>
          </Stack>
        ) : null}
      </Stack>
    </Card>
  )
}

function ProductProfileView({
  structured,
  markdown,
  sourceUrls,
  gaps,
}: {
  structured?: ProductProfileData | null
  markdown?: string | null
  sourceUrls?: string[] | null
  gaps?: string | null
}) {
  const t = useStrings()
  if (!structured && !markdown) {
    return (
      <EmptyState
        icon="globe"
        title="No product profile yet"
        description="Research the product website to build a grounded brief from live pages."
      />
    )
  }

  if (!structured && markdown) {
    return <RichText value={markdown} />
  }

  const data = structured!
  return (
    <Stack>
      {data.gaps.length > 0 || gaps ? (
        <Banner tone="warning" title="Unverified gaps on the website">
          {data.gaps.length > 0 ? data.gaps.join(' · ') : gaps}
        </Banner>
      ) : null}

      <Section title="What it does">
        <Text>{data.whatItIs}</Text>
      </Section>

      {data.capabilities && data.capabilities.length > 0 ? (
        <Section title={t.profileCapabilities}>
          <Stack>
            {data.capabilities.map((item, idx) => (
              <Text key={idx}>{`• ${item}`}</Text>
            ))}
          </Stack>
        </Section>
      ) : null}

      <Grid columns={2}>
        <Card>
          <Stack>
            <Text weight="semibold">Who buys it</Text>
            {data.whoItIsFor.length === 0 ? (
              <Text tone="muted">Not explicitly stated on the extracted pages.</Text>
            ) : (
              data.whoItIsFor.map((item, idx) => <Text key={idx}>{`• ${item}`}</Text>)
            )}
          </Stack>
        </Card>
        <Card>
          <Stack>
            <Text weight="semibold">Pains addressed</Text>
            {data.pains.length === 0 ? (
              <Text tone="muted">Not explicitly stated on the extracted pages.</Text>
            ) : (
              data.pains.map((item, idx) => <Text key={idx}>{`• ${item}`}</Text>)
            )}
          </Stack>
        </Card>
      </Grid>

      <Grid columns={2}>
        <Card>
          <Stack>
            <Text weight="semibold">Proof points</Text>
            {data.proofPoints.length === 0 ? (
              <Text tone="muted">No customer proof points verified on the extracted pages.</Text>
            ) : (
              data.proofPoints.map((item, idx) => <Text key={idx}>{`• ${item}`}</Text>)
            )}
          </Stack>
        </Card>
        <Card>
          <Stack>
            <Text weight="semibold">Differentiators</Text>
            {data.differentiators.length === 0 ? (
              <Text tone="muted">No differentiators verified on the extracted pages.</Text>
            ) : (
              data.differentiators.map((item, idx) => <Text key={idx}>{`• ${item}`}</Text>)
            )}
          </Stack>
        </Card>
      </Grid>

      {(data.competitiveLandscape && data.competitiveLandscape.length > 0) ||
      (data.buyingTriggers && data.buyingTriggers.length > 0) ? (
        <Grid columns={2}>
          <Card>
            <Stack>
              <Text weight="semibold">{t.profileCompetitiveLandscape}</Text>
              {!data.competitiveLandscape || data.competitiveLandscape.length === 0 ? (
                <Text tone="muted">None stated on the extracted pages.</Text>
              ) : (
                data.competitiveLandscape.map((item, idx) => <Text key={idx}>{`• ${item}`}</Text>)
              )}
            </Stack>
          </Card>
          <Card>
            <Stack>
              <Text weight="semibold">{t.profileBuyingTriggers}</Text>
              {!data.buyingTriggers || data.buyingTriggers.length === 0 ? (
                <Text tone="muted">None stated on the extracted pages.</Text>
              ) : (
                data.buyingTriggers.map((item, idx) => <Text key={idx}>{`• ${item}`}</Text>)
              )}
            </Stack>
          </Card>
        </Grid>
      ) : null}

      <Section title="Pricing & packaging">
        <Text>{data.pricing}</Text>
      </Section>

      {data.objections.length > 0 ? (
        <Section title="Common objections & grounded responses">
          <List>
            {data.objections.map((item, idx) => (
              <ListItem key={idx} icon="message" title={item.objection} subtitle={item.response} />
            ))}
          </List>
        </Section>
      ) : null}

      {sourceUrls && sourceUrls.length > 0 ? (
        <Disclosure title="Extracted source pages" count={sourceUrls.length} variant="card">
          <Stack>
            {sourceUrls.map((url) => (
              <Text key={url} tone="muted">
                {url}
              </Text>
            ))}
          </Stack>
        </Disclosure>
      ) : null}
    </Stack>
  )
}

function CockpitWidget({ marketCode }: { marketCode?: string | null }) {
  const summary = useReadAction<CockpitData>(app, 'cockpitSummary', marketCode ? { marketCode } : {}, {
    collections: ['markets', 'messages', 'outcomes', 'budgets', 'integrations', 'angleVerdicts'],
  })
  const data = summary.data
  if (!data) return null
  const activeMarkets = data.markets.filter((m) => m.status === 'active').length
  const scalingAngles = data.angles.filter((a) => a.status === 'scaling' || a.status === 'testing').length
  const totalMeetings = data.angles.reduce((acc, a) => acc + a.meetings, 0)
  return (
    <Stack>
      <Grid columns={3}>
        <Stat label="Active markets" value={String(activeMarkets)} />
        <Stat label="Live angles" value={String(scalingAngles)} />
        <Stat label="Meetings attributed" value={String(totalMeetings)} />
      </Grid>
      <List>
        {data.angles.slice(0, 5).map((a) => (
          <ListItem
            key={a.id}
            icon="star"
            title={a.name}
            subtitle={`${a.sent} sent · ${a.replied} replies (${a.replyRatePct}%) · ${a.meetings} meetings`}
            meta={VERDICT_LABELS[a.recommendation]}
          />
        ))}
      </List>
    </Stack>
  )
}

function CockpitPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const summary = useReadAction<CockpitData>(app, 'cockpitSummary', {}, {
    collections: ['markets', 'messages', 'outcomes', 'budgets', 'products', 'angleVerdicts', 'marketFacts', 'marketLessons'],
  })
  const evaluate = useAction(app, 'evaluateAngles')
  const decideVerdict = useAction(app, 'decideAngleVerdict')

  const data = summary.data
  const activeMarkets = (data?.markets ?? []).filter((m) => m.status === 'active').length
  const liveAngles = (data?.angles ?? []).filter((a) => a.status === 'testing' || a.status === 'scaling').length
  const meetings = (data?.angles ?? []).reduce((acc, a) => acc + a.meetings, 0)
  const researchedProducts = (data?.products ?? []).filter((p) => p.profileStatus === 'ready').length
  const topAngles = (data?.angles ?? []).slice(0, 8)

  const runEvaluation = () => {
    void evaluate
      .run({})
      .then((res) => {
        const out = res as { createdProposalsCount?: number; evaluatedCount?: number }
        void notify(`Evaluated ${out.evaluatedCount ?? 0} active angle(s); ${out.createdProposalsCount ?? 0} new proposal(s).`)
        summary.refresh()
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const handleVerdict = (verdictId: string, decision: 'accept' | 'dismiss') => {
    void decideVerdict
      .run({ verdict: verdictId, decision })
      .then(() => {
        void notify(decision === 'accept' ? 'Proposal applied' : 'Proposal dismissed')
        summary.refresh()
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  return (
    <Page
      title={t.cockpit}
      subtitle={t.cockpitSub}
      icon="chart"
      width="wide"
      onRefresh={summary.refresh}
      actions={
        <Button variant="secondary" icon="chart" loading={evaluate.loading} onPress={runEvaluation}>
          {t.evaluateAngles}
        </Button>
      }
    >
      <Stack>
        {data ? <StartCard data={data} onChanged={summary.refresh} /> : null}
        <Grid columns={4}>
          <Stat label={t.markets} value={String(activeMarkets)} hint={`${researchedProducts} product brief(s) ready`} />
          <Stat
            label="Live angles"
            value={String(liveAngles)}
            hint={data?.proposedAnglesCount ? `${data.proposedAnglesCount} draft proposal(s)` : undefined}
          />
          <Stat label="Meetings" value={String(meetings)} hint={`${data?.activeFactsCount ?? 0} facts · ${data?.activeLessonsCount ?? 0} lessons`} />
          <Stat
            label="Approved budget"
            value={`$${(data?.approvedBudgetTotal ?? 0).toLocaleString()}`}
            hint={data?.plannedBudgetTotal ? `$${data.plannedBudgetTotal.toLocaleString()} planned` : undefined}
          />
        </Grid>

        {(data?.pendingVerdicts.length ?? 0) > 0 ? (
          <Section title="Pending angle verdict proposals" description="Nothing changes until a strategist accepts or dismisses each proposal.">
            <Stack>
              {(data?.pendingVerdicts ?? []).map((proposal) => (
                <Card key={proposal.id}>
                  <Stack>
                    <Stack direction="horizontal">
                      <Badge tone={statusTone(proposal.verdict)}>{VERDICT_LABELS[proposal.verdict]}</Badge>
                      <Text weight="semibold">{`${proposal.marketCode} · ${proposal.angleName}`}</Text>
                    </Stack>
                    <Text>{proposal.reason}</Text>
                    <Text tone="muted">{`${proposal.sent} sent · ${proposal.replied} replies · ${proposal.positiveReplies} positive · ${proposal.meetings} meetings`}</Text>
                    <Stack direction="horizontal">
                      <Button
                        variant="primary"
                        icon="check"
                        loading={decideVerdict.loading}
                        onPress={() => handleVerdict(proposal.id, 'accept')}
                      >
                        {proposal.verdict === 'scale' ? 'Accept & scale' : 'Accept & stop'}
                      </Button>
                      <Button variant="secondary" loading={decideVerdict.loading} onPress={() => handleVerdict(proposal.id, 'dismiss')}>
                        {t.dismiss}
                      </Button>
                      <Button variant="secondary" onPress={() => navigate(`/messages/${proposal.message}`)}>
                        View angle
                      </Button>
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Stack>
          </Section>
        ) : null}

        {topAngles.length > 0 ? (
          <Card>
            <Stack>
              <Text weight="semibold">Funnel outcomes by messaging angle</Text>
              <Chart
                type="bar"
                height={220}
                x={topAngles.map((a) => (a.name.length > 18 ? `${a.name.slice(0, 18)}…` : a.name))}
                series={[
                  { name: 'Sent', values: topAngles.map((a) => a.sent), color: '#64748b' },
                  { name: 'Positive replies', values: topAngles.map((a) => a.positiveReplies), color: '#0284c7' },
                  { name: 'Meetings', values: topAngles.map((a) => a.meetings), color: '#16a34a' },
                  { name: 'Won', values: topAngles.map((a) => a.won), color: '#4f46e5' },
                ]}
              />
            </Stack>
          </Card>
        ) : null}

        <Section title={t.markets}>
          {(data?.markets.length ?? 0) === 0 ? (
            <EmptyState icon="globe" title={t.noMarkets} description={t.startMarketHint} />
          ) : (
            <List>
              {(data?.markets ?? []).map((m) => (
                <ListItem
                  key={m.id}
                  icon="globe"
                  title={`${m.code} · ${m.name}`}
                  subtitle={`${contactBasisLabel(t, m.contactBasis)}${m.product ? ` · ${m.product}` : ''}${m.productProfile ? ' · Brief ready' : ''}`}
                  meta={m.status}
                  onPress={() => navigate(`/markets/${m.id}`)}
                />
              ))}
            </List>
          )}
        </Section>

        <Section title={t.messages}>
          {(data?.angles.length ?? 0) === 0 ? (
            <EmptyState icon="star" title={t.noMessages} description={t.startAngleHint} />
          ) : (
            <List>
              {(data?.angles ?? []).map((a) => (
                <ListItem
                  key={a.id}
                  icon="star"
                  title={a.name}
                  subtitle={`${a.sent} sent · ${a.replied} replies (${a.replyRatePct}%) · ${a.positiveReplies} positive · ${a.meetings} meetings · ${VERDICT_LABELS[a.recommendation]}`}
                  meta={a.status}
                  onPress={() => navigate(`/messages/${a.id}`)}
                />
              ))}
            </List>
          )}
        </Section>
      </Stack>
    </Page>
  )
}

function MarketsPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const [view, setView] = useState<'markets' | 'products'>('markets')
  const list = useCollection(app, 'markets', { orderBy: { field: 'code', direction: 'asc' }, limit: 100 })
  const productList = useCollection(app, 'products', { orderBy: { field: 'name', direction: 'asc' }, limit: 100 })
  const upsert = useAction(app, 'upsertMarket')
  const upsertProd = useAction(app, 'upsertProduct')

  const [openMarket, setOpenMarket] = useState(false)
  const [openProduct, setOpenProduct] = useState(false)
  const [search, setSearch] = useState('')
  const [basisFilter, setBasisFilter] = useState('')

  const [code, setCode] = useState('US')
  const [name, setName] = useState('')
  const [productRef, setProductRef] = useState('')
  const [product, setProduct] = useState('')
  const [productUrl, setProductUrl] = useState('')
  const [language, setLanguage] = useState('en')
  const [timeZone, setTimeZone] = useState('')
  const [timeZoneTouched, setTimeZoneTouched] = useState(false)
  const [currency, setCurrency] = useState('')
  const [currencyTouched, setCurrencyTouched] = useState(false)
  const [domain, setDomain] = useState('')
  const [parent, setParent] = useState('')
  const [contactBasis, setContactBasis] = useState<(typeof CONTACT_BASES)[number]>('opt_out')
  const [postalAddress, setPostalAddress] = useState('')
  const [icpSummary, setIcpSummary] = useState('')
  const [slaMinutes, setSlaMinutes] = useState('15')
  const [minSampleSends, setMinSampleSends] = useState('100')

  const [prodName, setProdName] = useState('')
  const [prodWebsite, setProdWebsite] = useState('')
  const [prodSummary, setProdSummary] = useState('')

  const parentById = new Map(list.items.map((m) => [m.id, m.code]))
  const selectedParent = list.items.find((m) => m.id === parent) ?? null
  const localePayload = buildMarketFormLocalePayload({
    code,
    language,
    domain,
    parentTimeZone: selectedParent?.timeZone ?? null,
    timeZone,
    timeZoneTouched,
    currency,
    currencyTouched,
  })
  const filtered = list.items.filter((m) => {
    if (basisFilter && m.contactBasis !== basisFilter) return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      m.code.toLowerCase().includes(q) ||
      m.name.toLowerCase().includes(q) ||
      (m.product ?? '').toLowerCase().includes(q) ||
      (m.icpSummary ?? '').toLowerCase().includes(q)
    )
  })

  const submitMarket = () => {
    void upsert
      .run({
        code,
        name,
        productRef: productRef || undefined,
        product: product || undefined,
        productUrl: productUrl || undefined,
        language,
        timeZone: localePayload.timeZone,
        currency: localePayload.currency,
        domain: domain || undefined,
        parent: parent || undefined,
        contactBasis,
        postalAddress: postalAddress || undefined,
        icpSummary: icpSummary || undefined,
        slaMinutes: Number(slaMinutes) || 15,
        minSampleSends: Number(minSampleSends) || 100,
      })
      .then(() => {
        setOpenMarket(false)
        setTimeZone('')
        setTimeZoneTouched(false)
        setCurrency('')
        setCurrencyTouched(false)
        void notify(t.saved)
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const submitProduct = () => {
    void upsertProd
      .run({
        name: prodName,
        website: prodWebsite,
        summary: prodSummary || undefined,
      })
      .then(() => {
        setOpenProduct(false)
        setProdName('')
        setProdWebsite('')
        setProdSummary('')
        void notify('Product saved. Its website is being read in the background.')
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  return (
    <Page
      title={view === 'markets' ? t.markets : t.products}
      subtitle={view === 'markets' ? t.marketsSub : t.productsSub}
      icon="globe"
      width="wide"
      views={[
        { value: 'markets', label: t.markets, icon: 'globe', count: list.items.length },
        { value: 'products', label: t.products, icon: 'layers', count: productList.items.length },
      ]}
      view={view}
      onViewChange={(v) => setView(v as typeof view)}
      onRefresh={() => {
        void list.refresh()
        void productList.refresh()
      }}
      actions={
        view === 'markets' ? (
          <Button variant="primary" icon="add" onPress={() => setOpenMarket(true)}>
            {t.newMarket}
          </Button>
        ) : (
          <Button variant="primary" icon="add" onPress={() => setOpenProduct(true)}>
            {t.newProduct}
          </Button>
        )
      }
    >
      {view === 'markets' ? (
        <Stack>
          <FilterBar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search market, product or ICP…"
            onClear={basisFilter ? () => setBasisFilter('') : undefined}
          >
            <Filter
              id="basis"
              label={t.contactBasisFieldLabel}
              value={basisFilter}
              onChange={(v) => setBasisFilter(typeof v === 'string' ? v : '')}
              options={contactBasisOptions(t)}
            />
          </FilterBar>

          {!list.loading && filtered.length === 0 ? (
            <EmptyState icon="globe" title={t.noMarkets} description={t.startMarketHint} />
          ) : (
            <Table
              onRowPress={(id) => navigate(`/markets/${id}`)}
              columns={[
                { key: 'code', label: 'Code', width: 'sm' },
                { key: 'name', label: 'Market', width: 'lg' },
                { key: 'productLabel', label: 'Product', width: 'md' },
                { key: 'parentCode', label: 'Parent', width: 'sm' },
                {
                  key: 'contactBasisLabel',
                  label: 'Legal basis',
                  width: 'md',
                },
                { key: 'status', label: 'Status', type: 'badge', tones: STATUS_TONES },
              ]}
              rows={filtered.map((m) => ({
                id: m.id,
                code: m.code,
                name: m.domain ? `${m.name} (${m.domain})` : m.name,
                productLabel: m.product ? `${m.product}${m.productProfile ? ' · Brief ready' : ''}` : '—',
                parentCode: m.parent ? (parentById.get(m.parent) ?? '—') : '—',
                contactBasisLabel: contactBasisLabel(t, m.contactBasis),
                status: m.status,
              }))}
            />
          )}
        </Stack>
      ) : null}

      {view === 'products' ? (
        !productList.loading && productList.items.length === 0 ? (
          <EmptyState
            icon="layers"
            title={t.noProducts}
            description="Add a product with its website so Playbooks can build a grounded profile for every market and drafter."
          />
        ) : (
          <Table
            onRowPress={(id) => navigate(`/products/${id}`)}
            columns={[
              { key: 'name', label: 'Product', width: 'lg' },
              { key: 'website', label: 'Website', type: 'url', width: 'lg' },
              { key: 'pagesCount', label: 'Pages read', type: 'number', align: 'end', width: 'sm' },
              { key: 'profileStatus', label: 'Profile', type: 'badge', tones: STATUS_TONES, width: 'md' },
            ]}
            rows={productList.items.map((p) => ({
              id: p.id,
              name: p.name,
              website: p.website,
              pagesCount: Array.isArray(p.sourceUrls) ? p.sourceUrls.length : 0,
              profileStatus: p.profileStatus,
            }))}
          />
        )
      ) : null}

      <Dialog open={openMarket} title={t.newMarket} onClose={() => setOpenMarket(false)}>
        <Form onSubmit={submitMarket}>
          <Stack>
            <TextField label="Code (e.g. US, US-FINTECH, DE)" value={code} onChange={setCode} required />
            <TextField label="Market name" value={name} onChange={setName} required />
            {productList.items.length > 0 ? (
              <Select
                label="Product (optional)"
                value={productRef}
                onChange={setProductRef}
                placeholder="Choose an existing product or enter one below"
                options={productList.items.map((p) => ({ value: p.id, label: `${p.name} (${p.website})` }))}
              />
            ) : null}
            {!productRef ? (
              <Stack>
                <TextField label="Product name" value={product} onChange={setProduct} />
                <TextField label="Product website (e.g. https://acme.com)" value={productUrl} onChange={setProductUrl} />
              </Stack>
            ) : null}
            <Select
              label="Parent market (optional)"
              value={parent}
              onChange={setParent}
              placeholder="Top-level market"
              options={list.items.map((m) => ({ value: m.id, label: `${m.code} · ${m.name}` }))}
            />
            <TextField label="Regional domain (optional)" value={domain} onChange={setDomain} />
            <TextField label="Language (e.g. en, de, es)" value={language} onChange={setLanguage} required />
            <TextField
              label={localePayload.hints.timeZoneRequired ? t.marketTimeZoneRequiredLabel : t.marketTimeZoneOptionalLabel}
              value={localePayload.effectiveTimeZone}
              onChange={(v) => {
                setTimeZoneTouched(true)
                setTimeZone(v)
              }}
              placeholder={
                localePayload.hints.exampleTimeZones
                  ? localePayload.hints.exampleTimeZones
                  : 'Europe/Berlin, America/New_York'
              }
              required={localePayload.hints.timeZoneRequired}
            />
            <TextField
              label={t.marketCurrencyOptionalLabel}
              value={currency}
              onChange={(v) => {
                setCurrencyTouched(true)
                setCurrency(v)
              }}
              placeholder={
                localePayload.hints.suggestedCurrency
                  ? `${localePayload.hints.suggestedCurrency} (${t.marketDerivedFromCountry})`
                  : 'USD, EUR'
              }
            />
            <TextField label="Inbound response SLA (minutes)" value={slaMinutes} onChange={setSlaMinutes} />
            <TextField label="Sends before an angle is judged" value={minSampleSends} onChange={setMinSampleSends} />
            <Select
              label={t.contactBasisFieldLabel}
              value={contactBasis}
              onChange={(v) => setContactBasis(v as (typeof CONTACT_BASES)[number])}
              options={contactBasisOptions(t)}
            />
            {contactBasis === 'legitimate_interest' ? (
              <Banner tone="warning" title={t.noticeLegitimateInterestTitle}>
                {t.noticeLegitimateInterestBody}
              </Banner>
            ) : null}
            <TextField
              label={t.contactBasisPostalAddressLabel}
              value={postalAddress}
              onChange={setPostalAddress}
              multiline
            />
            <TextField label="Ideal customer profile" value={icpSummary} onChange={setIcpSummary} multiline />
            <Button type="submit" variant="primary" loading={upsert.loading}>
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openProduct} title={t.newProduct} onClose={() => setOpenProduct(false)}>
        <Form onSubmit={submitProduct}>
          <Stack>
            <TextField label="Product name" value={prodName} onChange={setProdName} required />
            <TextField label="Product website" value={prodWebsite} onChange={setProdWebsite} placeholder="https://example.com" required />
            <TextField label="Optional team notes" value={prodSummary} onChange={setProdSummary} multiline />
            <Button type="submit" variant="primary" loading={upsertProd.loading}>
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function ProductDetailPage() {
  const t = useStrings()
  const path = usePath()
  const navigate = useNavigate()
  const id = path.split('/').pop() ?? ''
  const record = useRecord('products', id)
  const linkedMarkets = useCollection(app, 'markets', { where: { productRef: id }, limit: 50 })
  const research = useAction(app, 'researchProduct')
  const [openFeedback, setOpenFeedback] = useState(false)
  const [feedback, setFeedback] = useState('')

  const product = record.item
  if (!product) {
    return (
      <Page title="Product" icon="layers">
        {record.loading ? null : <EmptyState icon="layers" title="Product not found" />}
      </Page>
    )
  }

  const triggerRefresh = (extraFeedback?: string) => {
    void research
      .run({ product: product.id, fresh: true, feedback: extraFeedback || undefined })
      .then(() => {
        setOpenFeedback(false)
        setFeedback('')
        void notify('Product research started in the background.')
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  return (
    <Page
      title={product.name}
      subtitle={product.website}
      icon="layers"
      width="wide"
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" icon="arrow-left" onPress={() => navigate('/markets')}>
            {t.products}
          </Button>
          <Button variant="secondary" onPress={() => setOpenFeedback(true)}>
            Refresh with feedback
          </Button>
          <Button variant="primary" icon="refresh" loading={research.loading} onPress={() => triggerRefresh()}>
            {t.refreshProfile}
          </Button>
        </Stack>
      }
    >
      <Stack>
        {product.profileStatus === 'researching' ? (
          <Banner tone="info" title="Reading the website">
            The profile appears here by itself when the pages are read, usually within a minute.
          </Banner>
        ) : null}
        {product.profileError && product.profileStatus !== 'researching' ? (
          <Banner tone={product.profileStatus === 'ready' ? 'warning' : 'danger'} title={product.profileStatus === 'ready' ? 'The last refresh did not work; the profile below is the previous one' : 'The website could not be researched'}>
            {product.profileError}
          </Banner>
        ) : null}

        <Properties>
          <Property
            label="Profile status"
            type="badge"
            value={PROFILE_STATUS_LABELS[product.profileStatus] ?? product.profileStatus}
            tones={{ [PROFILE_STATUS_LABELS[product.profileStatus] ?? product.profileStatus]: statusTone(product.profileStatus) }}
          />
          <Property label="Website" type="url" value={product.website} />
          {product.profileUpdatedAt ? (
            <Property label="Last researched" type="datetime" value={product.profileUpdatedAt} />
          ) : null}
          <Property label="Linked markets" value={String(linkedMarkets.items.length)} />
        </Properties>

        <ProductProfileView
          structured={product.profileStructured}
          markdown={product.profile}
          sourceUrls={product.sourceUrls}
          gaps={product.profileGaps}
        />

        {linkedMarkets.items.length > 0 ? (
          <Section title="Markets using this product">
            <List>
              {linkedMarkets.items.map((m) => (
                <ListItem key={m.id} icon="globe" title={`${m.code} · ${m.name}`} subtitle={m.language.toUpperCase()} meta={m.status} onPress={() => navigate(`/markets/${m.id}`)} />
              ))}
            </List>
          </Section>
        ) : null}

        <AuditLog app={app} collection="products" id={product.id} />
      </Stack>

      <Dialog open={openFeedback} title="Refresh product profile with feedback" onClose={() => setOpenFeedback(false)}>
        <Form onSubmit={() => triggerRefresh(feedback)}>
          <Stack>
            <TextField
              label="What should the refreshed profile focus on or verify?"
              value={feedback}
              onChange={setFeedback}
              placeholder="e.g. Check the updated pricing tiers and security certifications."
              multiline
              required
            />
            <Button type="submit" variant="primary" loading={research.loading}>
              {t.refreshProfile}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

type PromotionSuggestionsData = {
  market: string
  available: boolean
  windowDays: number | null
  suggestions: {
    channel: string
    kind: string
    totalDecisions: number
    approvedUnchanged: number
    approvedEdited: number
    rejected: number
    unchangedRatePct: number
    reason: string
  }[]
}

function StructuredIcpBlock({ icp, personas }: { icp: StructuredIcp; personas: MarketPersona[] }) {
  const t = useStrings()
  return (
    <Stack>
      <Properties>
        {icp.industries.length > 0 ? <Property label={t.icpIndustries} value={icp.industries.join(', ')} /> : null}
        {icp.sizes.length > 0 ? <Property label={t.icpSizes} value={icp.sizes.join(', ')} /> : null}
        {icp.regions.length > 0 ? <Property label={t.icpRegions} value={icp.regions.join(', ')} /> : null}
        {icp.triggers.length > 0 ? <Property label={t.icpTriggers} value={icp.triggers.join(' · ')} /> : null}
        {icp.exclusions.length > 0 ? <Property label={t.icpExclusions} value={icp.exclusions.join(', ')} /> : null}
      </Properties>
      {personas.length > 0 ? (
        <Stack>
          <Text weight="semibold">{t.icpPersonas}</Text>
          <Grid columns={2}>
            {personas.map((persona, idx) => (
              <Card key={idx}>
                <Stack>
                  <Text weight="semibold">{persona.role}</Text>
                  <Text tone="muted">{`${t.personaLanguage}: ${persona.language}`}</Text>
                  {persona.pains.length > 0 ? (
                    <Text>{`${t.personaPains}: ${persona.pains.join(' · ')}`}</Text>
                  ) : null}
                  {persona.objections.length > 0 ? (
                    <Text tone="muted">{`${t.personaObjections}: ${persona.objections.join(' · ')}`}</Text>
                  ) : null}
                </Stack>
              </Card>
            ))}
          </Grid>
        </Stack>
      ) : null}
    </Stack>
  )
}

function CompetitorProfileBlock({ profile, sources }: { profile: CompetitorProfileData; sources?: string[] | null }) {
  const t = useStrings()
  return (
    <Stack>
      {profile.positioning ? <Text>{`${t.compPositioning}: ${profile.positioning.text}`}</Text> : null}
      {profile.audience ? <Text tone="muted">{`${t.compAudience}: ${profile.audience.text}`}</Text> : null}
      {profile.pricing ? <Text tone="muted">{`${t.compPricing}: ${profile.pricing.text}`}</Text> : null}
      {profile.strengths.length > 0 ? (
        <Text>{`${t.compStrengths}: ${profile.strengths.map((s) => s.text).join(' · ')}`}</Text>
      ) : null}
      {profile.weaknesses.length > 0 ? (
        <Text>{`${t.compWeaknesses}: ${profile.weaknesses.map((w) => w.text).join(' · ')}`}</Text>
      ) : null}
      {sources && sources.length > 0 ? (
        <Disclosure title={t.compSources} count={sources.length}>
          <Stack>
            {sources.map((url) => (
              <Text key={url} tone="muted">
                {url}
              </Text>
            ))}
          </Stack>
        </Disclosure>
      ) : null}
    </Stack>
  )
}

function MarketDetailPage() {
  const t = useStrings()
  const path = usePath()
  const navigate = useNavigate()
  const me = useMe(app)
  const id = path.split('/').pop() ?? ''
  const record = useRecord('markets', id)
  const facts = useCollection(app, 'marketFacts', { where: { market: id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 })
  const lessons = useCollection(app, 'marketLessons', { where: { market: id }, orderBy: { field: 'number', direction: 'asc' }, limit: 100 })
  const marketAngles = useCollection(app, 'messages', { where: { market: id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 })
  const competitorsList = useCollection(app, 'competitors', { where: { market: id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 200 })
  const icpVersionsList = useCollection(app, 'icpVersions', { where: { market: id }, orderBy: { field: 'revision', direction: 'desc' }, limit: 20 })
  const icpPersonasList = useCollection(app, 'icpPersonas', { where: { market: id }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 100 })
  const runningJobs = useCollection(app, 'researchJobs', { where: { market: id, status: 'running' }, limit: 10 })
  const capacityList = useCollection(app, 'marketCapacities', { where: { market: id }, limit: 1 })
  const promotionData = useReadAction<PromotionSuggestionsData>(
    app,
    'getPromotionSuggestions',
    id ? { market: id } : null,
    { collections: ['markets'] },
  )

  const research = useAction(app, 'researchProduct')
  const propose = useAction(app, 'proposeAngles')
  const addFact = useAction(app, 'addMarketFact')
  const setFactStatus = useAction(app, 'setMarketFactStatus')
  const addLesson = useAction(app, 'addMarketLesson')
  const setLessonStatus = useAction(app, 'setMarketLessonStatus')
  const suggestLessons = useAction(app, 'proposeLessonsFromOutcomes')
  const linkProduct = useAction(app, 'linkMarketProduct')
  const suggestComps = useAction(app, 'suggestCompetitors')
  const addComp = useAction(app, 'addCompetitor')
  const confirmComp = useAction(app, 'confirmCompetitor')
  const dismissComp = useAction(app, 'dismissCompetitor')
  const researchComp = useAction(app, 'researchCompetitor')
  const buildUsp = useAction(app, 'buildUspMatrix')
  const deriveIcpAction = useAction(app, 'deriveIcp')
  const confirmIcpAction = useAction(app, 'confirmIcp')
  const setBasisAction = useAction(app, 'setMarketContactBasis')
  const allProducts = useCollection(app, 'products', { orderBy: { field: 'name', direction: 'asc' }, limit: 100 })

  const [openLink, setOpenLink] = useState(false)
  const [linkChoice, setLinkChoice] = useState('')
  const [linkName, setLinkName] = useState('')
  const [linkWebsite, setLinkWebsite] = useState('')

  const [openAddComp, setOpenAddComp] = useState(false)
  const [compName, setCompName] = useState('')
  const [compDomain, setCompDomain] = useState('')

  const [openBasis, setOpenBasis] = useState(false)
  const [nextBasis, setNextBasis] = useState<(typeof CONTACT_BASES)[number]>('consent_required')
  const [nextPostal, setNextPostal] = useState('')

  const [openFact, setOpenFact] = useState(false)
  const [factQuestion, setFactQuestion] = useState('')
  const [factAnswer, setFactAnswer] = useState('')

  const [openLesson, setOpenLesson] = useState(false)
  const [lessonText, setLessonText] = useState('')
  const [lessonAppliesTo, setLessonAppliesTo] = useState('')
  const [lessonKind, setLessonKind] = useState<(typeof LESSON_KINDS)[number]>('messaging')

  const [openPropose, setOpenPropose] = useState(false)
  const [proposeCount, setProposeCount] = useState('3')
  const [proposeFocus, setProposeFocus] = useState('')

  const market = record.item
  const linkedProduct = useRecord('products', market?.productRef).item

  if (!market) {
    return (
      <Page title="Market" icon="globe">
        {record.loading ? null : <EmptyState icon="globe" title="Market not found" />}
      </Page>
    )
  }

  const isAdmin = me.user?.role === 'admin'
  const capacity = capacityList.items[0] ?? null
  const confirmedCompetitors = selectUspCompetitors(competitorsList.items.filter((c) => c.status === 'confirmed'))
  const uspStale = Boolean(
    market.uspMatrix && !isUspMatrixFresh(market.uspMatrix, market.uspInputSignature, linkedProduct, confirmedCompetitors),
  )
  const compSearchRunning = runningJobs.items.some((j) => j.kind === 'suggest_competitors')
  const currentConfirmedRevision = market.icpConfirmedRevision ?? 0
  const pendingIcpSuggestion =
    icpVersionsList.items.find((v) => v.status === 'suggested' && v.baseConfirmedRevision >= currentConfirmedRevision) ?? null
  const confirmedIcpHistory = icpVersionsList.items.filter((v) => v.status === 'confirmed' || v.status === 'superseded')
  const personasOfVersion = (versionId: string | null | undefined): MarketPersona[] =>
    versionId
      ? icpPersonasList.items
          .filter((p) => p.icpVersion === versionId)
          .map((p) => ({
            role: p.role,
            pains: p.pains ?? [],
            objections: p.objections ?? [],
            language: p.language,
          }))
      : []
  const promotionSuggestions = promotionData.data?.suggestions ?? []

  const competitorStatusLabel = (status: string) =>
    status === 'confirmed'
      ? t.competitorStatusConfirmed
      : status === 'dismissed'
        ? t.competitorStatusDismissed
        : t.competitorStatusSuggested

  const researchStatusLabel = (status: string) =>
    status === 'ready'
      ? t.researchStatusReady
      : status === 'researching'
        ? t.researchStatusResearching
        : status === 'failed'
          ? t.researchStatusFailed
          : t.researchStatusEmpty

  const refreshMarketProduct = () => {
    void research
      .run({ market: market.id, fresh: true })
      .then(() => {
        void notify('Product research started in the background.')
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const runSuggestCompetitors = () => {
    void suggestComps
      .run({ market: market.id })
      .then(() => notify(t.competitorSearchStarted))
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const submitAddCompetitor = () => {
    void addComp
      .run({ market: market.id, name: compName, domain: compDomain })
      .then(() => {
        setOpenAddComp(false)
        setCompName('')
        setCompDomain('')
        void notify(t.saved)
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const runBuildUsp = () => {
    void buildUsp
      .run({ market: market.id })
      .then(() => notify(t.uspMatrixBuilt))
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const runDeriveIcp = () => {
    void deriveIcpAction
      .run({ market: market.id })
      .then(() => notify(t.icpDerivedNotice))
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const runConfirmIcp = (suggestionId: string) => {
    void confirmIcpAction
      .run({ market: market.id, suggestion: suggestionId })
      .then(() => notify(t.icpConfirmedNotice))
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const submitContactBasis = () => {
    void setBasisAction
      .run({ market: market.id, contactBasis: nextBasis, postalAddress: nextPostal || undefined })
      .then(() => {
        setOpenBasis(false)
        void notify(t.saved)
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const submitPropose = () => {
    void propose
      .run({
        market: market.id,
        count: Math.min(5, Math.max(1, Number(proposeCount) || 3)),
        focus: proposeFocus || undefined,
      })
      .then((res) => {
        const out = res as { proposed?: unknown[] }
        setOpenPropose(false)
        setProposeFocus('')
        void notify(`Proposed ${out.proposed?.length ?? 0} draft angle(s). Review them under Messaging.`)
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const submitFact = () => {
    void addFact
      .run({ market: market.id, question: factQuestion, answer: factAnswer, source: 'person', confirmNow: true })
      .then(() => {
        setOpenFact(false)
        setFactQuestion('')
        setFactAnswer('')
        void notify(t.saved)
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const submitLesson = () => {
    void addLesson
      .run({
        market: market.id,
        text: lessonText,
        appliesTo: lessonAppliesTo || undefined,
        kind: lessonKind,
        source: 'person',
        confirmNow: true,
      })
      .then(() => {
        setOpenLesson(false)
        setLessonText('')
        setLessonAppliesTo('')
        void notify(t.saved)
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const runOutcomeLessons = () => {
    void suggestLessons
      .run({ market: market.id })
      .then((res) => {
        const out = res as { proposed?: unknown[] }
        const count = out.proposed?.length ?? 0
        void notify(count > 0 ? `Suggested ${count} candidate lesson(s) for review.` : 'No new lessons found from current outcomes.')
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const canResearch = Boolean(linkedProduct)

  const submitLink = () => {
    void linkProduct
      .run({ market: market.id, product: linkChoice || undefined, name: linkChoice ? undefined : linkName || undefined, website: linkChoice ? undefined : linkWebsite || undefined })
      .then(() => {
        setOpenLink(false)
        setLinkChoice('')
        setLinkName('')
        setLinkWebsite('')
        void notify(t.saved)
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  return (
    <Page
      title={`${market.code} · ${market.name}`}
      subtitle={contactBasisLabel(t, market.contactBasis)}
      icon="globe"
      width="wide"
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" icon="arrow-left" onPress={() => navigate('/markets')}>
            {t.markets}
          </Button>
          {isAdmin ? (
            <Button
              variant="secondary"
              onPress={() => {
                setNextBasis(market.contactBasis)
                setNextPostal(market.postalAddress ?? '')
                setOpenBasis(true)
              }}
            >
              {t.changeContactBasis}
            </Button>
          ) : null}
          {canResearch ? (
            <Button variant="secondary" icon="refresh" loading={research.loading} onPress={refreshMarketProduct}>
              {market.productProfile ? t.refreshProfile : t.researchWebsite}
            </Button>
          ) : null}
          <Button variant="primary" icon="star" onPress={() => setOpenPropose(true)}>
            {t.proposeAngles}
          </Button>
          <StateActions app={app} collection="markets" record={market} />
        </Stack>
      }
    >
      <Stack>
        {promotionSuggestions.length > 0 ? (
          <Banner tone="info" title={t.promotionHintTitle}>
            {`${promotionSuggestions.map((s) => s.reason).join(' ')} ${t.promotionHintFooter}`}
          </Banner>
        ) : null}
        {market.contactBasis === 'consent_required' ? (
          <Banner title="Strict consent market">
            Cold unrequested outreach is automatically blocked in Pipeline and Outreach unless explicit consent or inbound intent is recorded.
          </Banner>
        ) : null}
        {market.contactBasis === 'legitimate_interest' ? (
          <Banner tone="warning" title={t.noticeLegitimateInterestTitle}>
            {t.noticeLegitimateInterestBody}
          </Banner>
        ) : null}
        <Properties>
          <Property label="Status" type="badge" value={market.status} tones={{ [market.status]: statusTone(market.status) }} />
          {market.product ? <Property label="Product" value={market.product} /> : null}
          {market.productUrl ? (
            <Property label="Product website" type="url" value={market.productUrl} />
          ) : null}
          <Property label="Language" value={market.language.toUpperCase()} />
          <Property label="Currency" value={market.currency ?? 'USD'} />
          <Property label="Inbound SLA" value={`${market.slaMinutes ?? 15} min`} />
          <Property label="Sends before an angle is judged" value={`${market.minSampleSends ?? 100}`} />
          {capacity ? (
            <Property label={t.sendingCapacity} value={`${capacity.mailboxes} mailboxes · ${capacity.firstTouchSlotsPerDay}/day`} />
          ) : null}
          {market.domain ? <Property label="Domain" value={market.domain} /> : null}
          {market.postalAddress ? <Property label="Postal address" value={market.postalAddress} /> : null}
        </Properties>

        <Section
          title={t.icpSectionTitle}
          description={t.icpSectionDesc}
          actions={
            <Button variant="secondary" icon="star" loading={deriveIcpAction.loading} onPress={runDeriveIcp}>
              {t.deriveIcp}
            </Button>
          }
        >
          <Stack>
            {pendingIcpSuggestion ? (
              <Card>
                <Stack>
                  <Stack direction="horizontal">
                    <Badge tone="warning">{t.icpPendingReviewTitle}</Badge>
                    <Text tone="muted">{`v${pendingIcpSuggestion.revision}`}</Text>
                  </Stack>
                  <Text tone="muted">{t.icpPendingReviewHint}</Text>
                  {pendingIcpSuggestion.rationale ? <Text>{pendingIcpSuggestion.rationale}</Text> : null}
                  {pendingIcpSuggestion.icp ? (
                    <StructuredIcpBlock
                      icp={pendingIcpSuggestion.icp}
                      personas={personasOfVersion(pendingIcpSuggestion.id)}
                    />
                  ) : null}
                  <Stack direction="horizontal">
                    <Button
                      variant="primary"
                      icon="check"
                      loading={confirmIcpAction.loading}
                      onPress={() => runConfirmIcp(pendingIcpSuggestion.id)}
                    >
                      {t.confirmIcp}
                    </Button>
                  </Stack>
                </Stack>
              </Card>
            ) : null}

            {market.icpConfirmedAt && market.icpStructured ? (
              <Card>
                <Stack>
                  <Stack direction="horizontal">
                    <Badge tone="success">{t.icpConfirmedBadge}</Badge>
                    <Text tone="muted">{`v${market.icpConfirmedRevision ?? 1}`}</Text>
                  </Stack>
                  {market.icpSummary ? <Text>{market.icpSummary}</Text> : null}
                  <StructuredIcpBlock icp={market.icpStructured} personas={personasOfVersion(market.confirmedIcpVersion)} />
                </Stack>
              </Card>
            ) : market.icpSummary ? (
              <Text>{market.icpSummary}</Text>
            ) : !pendingIcpSuggestion ? (
              <EmptyState icon="globe" title={t.icpNoConfirmed} description={t.icpNoConfirmedHint} />
            ) : null}

            {confirmedIcpHistory.length > 0 ? (
              <Disclosure title={t.icpHistory} count={confirmedIcpHistory.length}>
                <List>
                  {confirmedIcpHistory.map((ver) => (
                    <ListItem
                      key={ver.id}
                      icon="layers"
                      title={`v${ver.revision} · ${ver.status}`}
                      subtitle={ver.summary ?? ''}
                      meta={ver.confirmedAt ? ver.confirmedAt.slice(0, 10) : ver.status}
                    />
                  ))}
                </List>
              </Disclosure>
            ) : null}
          </Stack>
        </Section>

        <Section
          title={t.competitorsTitle}
          description={t.competitorsDesc}
          actions={
            <Stack direction="horizontal">
              <Button variant="secondary" icon="search" loading={suggestComps.loading} onPress={runSuggestCompetitors}>
                {t.suggestCompetitors}
              </Button>
              <Button variant="secondary" icon="add" onPress={() => setOpenAddComp(true)}>
                {t.addCompetitor}
              </Button>
              {confirmedCompetitors.length > 0 ? (
                <Button variant="primary" icon="layers" loading={buildUsp.loading} onPress={runBuildUsp}>
                  {t.buildUspMatrix}
                </Button>
              ) : null}
            </Stack>
          }
        >
          <Stack>
            {compSearchRunning ? (
              <Banner tone="info" title={t.competitorSearchRunning}>
                {t.competitorsDesc}
              </Banner>
            ) : null}

            {competitorsList.items.length === 0 ? (
              <EmptyState icon="globe" title={t.noCompetitors} description={t.noCompetitorsHint} />
            ) : (
              <Stack>
                {competitorsList.items.map((comp) => (
                  <Card key={comp.id}>
                    <Stack>
                      <Stack direction="horizontal">
                        <Badge tone={statusTone(comp.status)}>{competitorStatusLabel(comp.status)}</Badge>
                        <Badge tone={statusTone(comp.researchStatus)}>{researchStatusLabel(comp.researchStatus)}</Badge>
                        <Text weight="semibold">{`${comp.name} (${comp.domain})`}</Text>
                      </Stack>
                      {comp.suggestionNote ? <Text tone="muted">{comp.suggestionNote}</Text> : null}
                      {comp.researchError && comp.researchStatus !== 'researching' ? (
                        <Text tone="muted">{comp.researchError}</Text>
                      ) : null}
                      {comp.profile ? <CompetitorProfileBlock profile={comp.profile} sources={comp.sources} /> : null}
                      <Stack direction="horizontal">
                        {comp.status !== 'confirmed' ? (
                          <Button
                            variant="primary"
                            icon="check"
                            loading={confirmComp.loading}
                            onPress={() =>
                              void confirmComp
                                .run({ competitor: comp.id })
                                .then(() => notify(t.saved))
                                .catch((err) => void notify(errorMessageOf(err)))
                            }
                          >
                            {t.confirmCompetitor}
                          </Button>
                        ) : null}
                        {comp.status === 'confirmed' ? (
                          <Button
                            variant="secondary"
                            icon="refresh"
                            loading={researchComp.loading}
                            onPress={() =>
                              void researchComp
                                .run({ competitor: comp.id, fresh: true })
                                .then(() => notify(t.competitorResearchStarted))
                                .catch((err) => void notify(errorMessageOf(err)))
                            }
                          >
                            {t.researchCompetitor}
                          </Button>
                        ) : null}
                        {comp.status !== 'dismissed' ? (
                          <Button
                            variant="secondary"
                            loading={dismissComp.loading}
                            onPress={() =>
                              void dismissComp
                                .run({ competitor: comp.id })
                                .then(() => notify(t.saved))
                                .catch((err) => void notify(errorMessageOf(err)))
                            }
                          >
                            {t.dismissCompetitor}
                          </Button>
                        ) : null}
                      </Stack>
                    </Stack>
                  </Card>
                ))}
              </Stack>
            )}

            {market.uspMatrix ? (
              <Card>
                <Stack>
                  <Stack direction="horizontal">
                    <Text weight="semibold">{t.uspMatrixTitle}</Text>
                    {uspStale ? <Badge tone="warning">{t.uspMatrixStaleBadge}</Badge> : null}
                  </Stack>
                  {uspStale ? (
                    <Banner tone="warning" title={t.uspMatrixStaleTitle}>
                      {t.uspMatrixStaleHint}
                    </Banner>
                  ) : null}
                  <RichText value={market.uspMatrix} />
                </Stack>
              </Card>
            ) : null}
          </Stack>
        </Section>

        <Section
          title="Product Intelligence"
          description="Grounded strictly in extracted pages from the product website. Shared automatically with drafters."
          actions={
            <Stack direction="horizontal">
              {linkedProduct ? (
                <Button variant="secondary" onPress={() => navigate(`/products/${linkedProduct.id}`)}>
                  Open product page
                </Button>
              ) : null}
              <Button
                variant="secondary"
                icon="layers"
                onPress={() => {
                  setLinkName(market.product ?? '')
                  setOpenLink(true)
                }}
              >
                {linkedProduct ? 'Change product' : 'Choose product'}
              </Button>
              {canResearch ? (
                <Button variant="secondary" icon="refresh" loading={research.loading} onPress={refreshMarketProduct}>
                  {market.productProfile ? t.refreshProfile : t.researchWebsite}
                </Button>
              ) : null}
            </Stack>
          }
        >
          {linkedProduct?.profileStatus === 'researching' ? (
            <Banner tone="info" title="Reading the product website">
              The profile appears here by itself when the pages are read, usually within a minute.
            </Banner>
          ) : null}
          {!linkedProduct ? (
            <Banner tone="warning" title="No product chosen for this market">
              Choose the product this market sells. Its website is read once and every writer of this market works from what it says.
            </Banner>
          ) : null}
          <ProductProfileView
            structured={linkedProduct?.profileStructured}
            markdown={market.productProfile}
            sourceUrls={linkedProduct?.sourceUrls}
            gaps={linkedProduct?.profileGaps}
          />
        </Section>

        <Section
          title="Confirmed Market Facts"
          description="Active facts are always passed to drafters for this market."
          actions={
            <Button variant="secondary" icon="add" onPress={() => setOpenFact(true)}>
              {t.addFact}
            </Button>
          }
        >
          {facts.items.length === 0 ? (
            <EmptyState icon="info" title={t.noFacts} description="Record verified answers to common buyer questions so drafters never guess." />
          ) : (
            <Stack>
              {facts.items.map((fact) => (
                <Card key={fact.id}>
                  <Stack>
                    <Stack direction="horizontal">
                      <Badge tone={statusTone(fact.status)}>{KNOWLEDGE_STATUS_LABELS[fact.status] ?? fact.status}</Badge>
                      <Text weight="semibold">{fact.question}</Text>
                    </Stack>
                    <Text>{fact.answer}</Text>
                    <Stack direction="horizontal">
                      {fact.status !== 'active' ? (
                        <Button
                          variant="primary"
                          loading={setFactStatus.loading}
                          onPress={() =>
                            void setFactStatus
                              .run({ fact: fact.id, status: 'active' })
                              .then(() => notify('Fact confirmed active'))
                              .catch((err) => void notify(errorMessageOf(err)))
                          }
                        >
                          {t.confirm}
                        </Button>
                      ) : null}
                      {fact.status !== 'retired' ? (
                        <Button
                          variant="secondary"
                          loading={setFactStatus.loading}
                          onPress={() =>
                            void setFactStatus
                              .run({ fact: fact.id, status: 'retired' })
                              .then(() => notify('Fact retired'))
                              .catch((err) => void notify(errorMessageOf(err)))
                          }
                        >
                          {t.retire}
                        </Button>
                      ) : null}
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </Section>

        <Section
          title="Market Lessons"
          description="Active lessons guide every drafter for this market. Higher numbers take precedence if two lessons ever overlap."
          actions={
            <Stack direction="horizontal">
              <Button variant="secondary" loading={suggestLessons.loading} onPress={runOutcomeLessons}>
                {t.learnFromOutcomes}
              </Button>
              <Button variant="secondary" icon="add" onPress={() => setOpenLesson(true)}>
                {t.addLesson}
              </Button>
            </Stack>
          }
        >
          {lessons.items.length === 0 ? (
            <EmptyState icon="star" title={t.noLessons} description="Capture what works and what to avoid in this market, from outcomes or team experience." />
          ) : (
            <Stack>
              {lessons.items.map((lesson) => (
                <Card key={lesson.id}>
                  <Stack>
                    <Stack direction="horizontal">
                      <Badge tone={statusTone(lesson.status)}>{KNOWLEDGE_STATUS_LABELS[lesson.status] ?? lesson.status}</Badge>
                      <Badge tone="neutral">{LESSON_KIND_LABELS[lesson.kind as keyof typeof LESSON_KIND_LABELS] ?? lesson.kind}</Badge>
                      <Text weight="semibold">{`#${lesson.number}`}</Text>
                    </Stack>
                    <Text>{lesson.text}</Text>
                    {lesson.appliesTo ? <Text tone="muted">{`Applies to: ${lesson.appliesTo}`}</Text> : null}
                    <Stack direction="horizontal">
                      {lesson.status !== 'active' ? (
                        <Button
                          variant="primary"
                          loading={setLessonStatus.loading}
                          onPress={() =>
                            void setLessonStatus
                              .run({ lesson: lesson.id, status: 'active' })
                              .then(() => notify('Lesson confirmed active'))
                              .catch((err) => void notify(errorMessageOf(err)))
                          }
                        >
                          {t.confirm}
                        </Button>
                      ) : null}
                      {lesson.status !== 'retired' ? (
                        <Button
                          variant="secondary"
                          loading={setLessonStatus.loading}
                          onPress={() =>
                            void setLessonStatus
                              .run({ lesson: lesson.id, status: 'retired' })
                              .then(() => notify('Lesson retired'))
                              .catch((err) => void notify(errorMessageOf(err)))
                          }
                        >
                          {t.retire}
                        </Button>
                      ) : null}
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </Section>

        <Section title="Messaging angles in this market">
          {marketAngles.items.length === 0 ? (
            <EmptyState icon="star" title={t.noMessages} description="Propose angles from the product profile and ICP, or write one manually." />
          ) : (
            <List>
              {marketAngles.items.map((a) => (
                <ListItem
                  key={a.id}
                  icon="star"
                  title={a.name}
                  subtitle={a.hypothesis}
                  meta={a.status}
                  onPress={() => navigate(`/messages/${a.id}`)}
                />
              ))}
            </List>
          )}
        </Section>

        <CustomFields app={app} collection="markets" record={market} />
        <AuditLog app={app} collection="markets" id={market.id} />
      </Stack>

      <Dialog open={openAddComp} title={t.addCompetitor} onClose={() => setOpenAddComp(false)}>
        <Form onSubmit={submitAddCompetitor}>
          <Stack>
            <TextField label={t.competitorName} value={compName} onChange={setCompName} required />
            <TextField label={t.competitorDomain} value={compDomain} onChange={setCompDomain} required />
            <Button type="submit" variant="primary" loading={addComp.loading}>
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openBasis} title={t.changeContactBasis} onClose={() => setOpenBasis(false)}>
        <Form onSubmit={submitContactBasis}>
          <Stack>
            <Select
              label={t.contactBasisFieldLabel}
              value={nextBasis}
              onChange={(v) => setNextBasis(v as (typeof CONTACT_BASES)[number])}
              options={contactBasisOptions(t)}
            />
            {nextBasis === 'legitimate_interest' ? (
              <Banner tone="warning" title={t.noticeLegitimateInterestTitle}>
                {t.noticeLegitimateInterestBody}
              </Banner>
            ) : null}
            {market.contactBasis === 'consent_required' && nextBasis !== 'consent_required' ? (
              <Banner tone="warning" title={t.noticeLeavingConsentTitle}>
                {t.noticeLeavingConsentBody}
              </Banner>
            ) : null}
            {nextBasis === 'opt_out' ? (
              <TextField
                label={t.contactBasisPostalAddressLabel}
                value={nextPostal}
                onChange={setNextPostal}
                multiline
                required
              />
            ) : null}
            <Button type="submit" variant="primary" loading={setBasisAction.loading}>
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openLink} title={linkedProduct ? 'Change product' : 'Choose product'} onClose={() => setOpenLink(false)}>
        <Form onSubmit={submitLink}>
          <Stack>
            {allProducts.items.length > 0 ? (
              <Select
                label="Product"
                value={linkChoice}
                onChange={setLinkChoice}
                placeholder="A new product"
                options={allProducts.items.map((p) => ({ value: p.id, label: `${p.name} (${p.website})` }))}
              />
            ) : null}
            {!linkChoice ? (
              <Stack>
                <TextField label="Product name" value={linkName} onChange={setLinkName} required />
                <TextField label="Product website" value={linkWebsite} onChange={setLinkWebsite} placeholder="https://example.com" required />
              </Stack>
            ) : null}
            <Button type="submit" variant="primary" loading={linkProduct.loading}>
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openPropose} title={t.proposeAngles} onClose={() => setOpenPropose(false)}>
        <Form onSubmit={submitPropose}>
          <Stack>
            <Select
              label="How many angles to propose"
              value={proposeCount}
              onChange={setProposeCount}
              options={['1', '2', '3', '4', '5'].map((n) => ({ value: n, label: `${n} angle${n === '1' ? '' : 's'}` }))}
            />
            <TextField
              label="Optional focus or direction"
              value={proposeFocus}
              onChange={setProposeFocus}
              placeholder="e.g. Focus on finance leaders dealing with quarterly compliance audits"
              multiline
            />
            <Button type="submit" variant="primary" loading={propose.loading}>
              {t.proposeAngles}
            </Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openFact} title={t.addFact} onClose={() => setOpenFact(false)}>
        <Form onSubmit={submitFact}>
          <Stack>
            <TextField
              label="Question or topic"
              value={factQuestion}
              onChange={setFactQuestion}
              placeholder="e.g. Can customers upgrade mid-cycle without overage fees?"
              required
            />
            <TextField
              label="Confirmed factual answer"
              value={factAnswer}
              onChange={setFactAnswer}
              placeholder="e.g. Yes, upgrades take effect immediately and are prorated."
              multiline
              required
            />
            <Button type="submit" variant="primary" loading={addFact.loading}>
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openLesson} title={t.addLesson} onClose={() => setOpenLesson(false)}>
        <Form onSubmit={submitLesson}>
          <Stack>
            <Select
              label="Category"
              value={lessonKind}
              onChange={(v) => setLessonKind(v as (typeof LESSON_KINDS)[number])}
              options={LESSON_KINDS.map((k) => ({ value: k, label: LESSON_KIND_LABELS[k] }))}
            />
            <TextField
              label="Lesson (one clear rule for future outreach)"
              value={lessonText}
              onChange={setLessonText}
              placeholder="e.g. Lead with onboarding speed rather than feature checklists for small teams."
              multiline
              required
            />
            <TextField
              label="Applies to (optional)"
              value={lessonAppliesTo}
              onChange={setLessonAppliesTo}
              placeholder="e.g. Solo operators or companies under 20 seats"
            />
            <Button type="submit" variant="primary" loading={addLesson.loading}>
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function MessagesPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const markets = useCollection(app, 'markets', { limit: 100 })
  const list = useCollection(app, 'messages', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const summary = useReadAction<CockpitData>(app, 'cockpitSummary', {}, { collections: ['messages', 'outcomes', 'angleVerdicts'] })
  const create = useAction(app, 'createMessage')
  const propose = useAction(app, 'proposeAngles')
  const reviewProposal = useAction(app, 'reviewAngleProposal')
  const evaluate = useAction(app, 'evaluateAngles')
  const decideVerdict = useAction(app, 'decideAngleVerdict')

  const [openCreate, setOpenCreate] = useState(false)
  const [openPropose, setOpenPropose] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [market, setMarket] = useState('')
  const [name, setName] = useState('')
  const [hypothesis, setHypothesis] = useState('')
  const [icp, setIcp] = useState('')
  const [claims, setClaims] = useState('')
  const [objections, setObjections] = useState('')
  const [avoidPhrases, setAvoidPhrases] = useState('')

  const [proposeMarket, setProposeMarket] = useState('')
  const [proposeCount, setProposeCount] = useState('3')
  const [proposeFocus, setProposeFocus] = useState('')

  const marketById = new Map(markets.items.map((m) => [m.id, m.code]))
  const statById = new Map((summary.data?.angles ?? []).map((a) => [a.id, a]))
  const proposedDrafts = list.items.filter((m) => m.status === 'draft' && m.origin === 'proposed')
  const pendingVerdicts = summary.data?.pendingVerdicts ?? []

  const filtered = list.items.filter((m) => {
    if (statusFilter && m.status !== statusFilter) return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return m.name.toLowerCase().includes(q) || m.hypothesis.toLowerCase().includes(q)
  })

  const submitCreate = () => {
    const targetMarket = market || markets.items[0]?.id || ''
    void create
      .run({
        market: targetMarket,
        name,
        hypothesis,
        icp: icp || undefined,
        claims: claims || undefined,
        objections: objections || undefined,
        avoidPhrases: avoidPhrases || undefined,
        activateNow: true,
      })
      .then(() => {
        setOpenCreate(false)
        setName('')
        setHypothesis('')
        void notify(t.saved)
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const submitPropose = () => {
    const targetMarket = proposeMarket || markets.items[0]?.id || ''
    void propose
      .run({
        market: targetMarket,
        count: Math.min(5, Math.max(1, Number(proposeCount) || 3)),
        focus: proposeFocus || undefined,
      })
      .then((res) => {
        const out = res as { proposed?: unknown[] }
        setOpenPropose(false)
        setProposeFocus('')
        void notify(`Proposed ${out.proposed?.length ?? 0} draft angle(s) for review.`)
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const runEval = () => {
    void evaluate
      .run({})
      .then((res) => {
        const out = res as { evaluatedCount?: number; createdProposalsCount?: number }
        void notify(`Evaluated ${out.evaluatedCount ?? 0} active angle(s); ${out.createdProposalsCount ?? 0} new proposal(s).`)
        summary.refresh()
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const decideDraft = (messageId: string, decision: 'accept' | 'reject') => {
    void reviewProposal
      .run({ message: messageId, decision })
      .then(() => {
        void notify(decision === 'accept' ? 'Angle accepted and moved to testing' : 'Proposed angle rejected')
        summary.refresh()
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const handleVerdict = (verdictId: string, decision: 'accept' | 'dismiss') => {
    void decideVerdict
      .run({ verdict: verdictId, decision })
      .then(() => {
        void notify(decision === 'accept' ? 'Proposal applied' : 'Proposal dismissed')
        summary.refresh()
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  return (
    <Page
      title={t.messages}
      subtitle={t.messagesSub}
      icon="star"
      width="wide"
      onRefresh={() => {
        void list.refresh()
        summary.refresh()
      }}
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" icon="chart" loading={evaluate.loading} onPress={runEval}>
            {t.evaluateAngles}
          </Button>
          <Button variant="secondary" icon="star" onPress={() => setOpenPropose(true)}>
            {t.proposeAngles}
          </Button>
          <Button variant="primary" icon="add" onPress={() => setOpenCreate(true)}>
            {t.newMessage}
          </Button>
        </Stack>
      }
    >
      <Stack>
        {proposedDrafts.length > 0 ? (
          <Section title="Proposed angles awaiting review" description="Generated from your product profile, ICP and Brain. Accept to start testing, or reject.">
            <Stack>
              {proposedDrafts.map((draft) => (
                <Card key={draft.id}>
                  <Stack>
                    <Stack direction="horizontal">
                      <Badge tone="warning">Proposed draft</Badge>
                      <Badge tone="neutral">{marketById.get(draft.market) ?? '—'}</Badge>
                      <Text weight="semibold">{draft.name}</Text>
                    </Stack>
                    <Text>{draft.hypothesis}</Text>
                    {draft.proposalRationale ? <Text tone="muted">{draft.proposalRationale}</Text> : null}
                    <Stack direction="horizontal">
                      <Button variant="primary" icon="check" loading={reviewProposal.loading} onPress={() => decideDraft(draft.id, 'accept')}>
                        {t.acceptTest}
                      </Button>
                      <Button variant="secondary" loading={reviewProposal.loading} onPress={() => decideDraft(draft.id, 'reject')}>
                        {t.reject}
                      </Button>
                      <Button variant="secondary" onPress={() => navigate(`/messages/${draft.id}`)}>
                        Inspect details
                      </Button>
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Stack>
          </Section>
        ) : null}

        {pendingVerdicts.length > 0 ? (
          <Section title="Evaluation proposals" description="Based on outcomes journal numbers above the market's minimum sample.">
            <Stack>
              {pendingVerdicts.map((v) => (
                <Card key={v.id}>
                  <Stack>
                    <Stack direction="horizontal">
                      <Badge tone={statusTone(v.verdict)}>{VERDICT_LABELS[v.verdict]}</Badge>
                      <Text weight="semibold">{`${v.marketCode} · ${v.angleName}`}</Text>
                    </Stack>
                    <Text>{v.reason}</Text>
                    <Stack direction="horizontal">
                      <Button variant="primary" icon="check" loading={decideVerdict.loading} onPress={() => handleVerdict(v.id, 'accept')}>
                        {v.verdict === 'scale' ? 'Accept & scale' : 'Accept & stop'}
                      </Button>
                      <Button variant="secondary" loading={decideVerdict.loading} onPress={() => handleVerdict(v.id, 'dismiss')}>
                        {t.dismiss}
                      </Button>
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Stack>
          </Section>
        ) : null}

        <FilterBar
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search angle or hypothesis…"
          onClear={statusFilter ? () => setStatusFilter('') : undefined}
        >
          <Filter
            id="status"
            label="Status"
            value={statusFilter}
            onChange={(v) => setStatusFilter(typeof v === 'string' ? v : '')}
            options={['draft', 'testing', 'scaling', 'stopped'].map((s) => ({ value: s, label: s }))}
          />
        </FilterBar>

        {!list.loading && filtered.length === 0 ? (
          <EmptyState icon="star" title={t.noMessages} description={t.startAngleHint} />
        ) : (
          <Table
            onRowPress={(id) => navigate(`/messages/${id}`)}
            columns={[
              { key: 'marketCode', label: 'Market', width: 'sm', type: 'badge' },
              { key: 'name', label: 'Messaging angle', width: 'lg' },
              { key: 'sent', label: 'Sent', type: 'number', align: 'end', width: 'sm' },
              { key: 'replyRate', label: 'Reply %', align: 'end', width: 'sm' },
              { key: 'positiveReplies', label: 'Positive', type: 'number', align: 'end', width: 'sm' },
              { key: 'meetings', label: 'Meetings', type: 'number', align: 'end', width: 'sm' },
              { key: 'verdictLabel', label: 'Evaluation', type: 'badge', tones: STATUS_TONES, width: 'md' },
              { key: 'status', label: 'Status', type: 'badge', tones: STATUS_TONES, width: 'sm' },
            ]}
            rows={filtered.map((m) => {
              const st = statById.get(m.id)
              return {
                id: m.id,
                marketCode: marketById.get(m.market) ?? '—',
                name: m.name,
                sent: st?.sent ?? 0,
                replyRate: `${st?.replyRatePct ?? 0}%`,
                positiveReplies: st?.positiveReplies ?? 0,
                meetings: st?.meetings ?? 0,
                verdictLabel: st ? st.recommendation : 'keep_testing',
                status: m.status,
              }
            })}
          />
        )}
      </Stack>

      <Dialog open={openPropose} title={t.proposeAngles} onClose={() => setOpenPropose(false)}>
        <Form onSubmit={submitPropose}>
          <Stack>
            <Select
              label="Market"
              value={proposeMarket || markets.items[0]?.id || ''}
              onChange={setProposeMarket}
              options={markets.items.map((m) => ({ value: m.id, label: `${m.code} · ${m.name}` }))}
            />
            <Select
              label="Number of angles"
              value={proposeCount}
              onChange={setProposeCount}
              options={['1', '2', '3', '4', '5'].map((n) => ({ value: n, label: `${n} angle${n === '1' ? '' : 's'}` }))}
            />
            <TextField
              label="Optional focus or direction"
              value={proposeFocus}
              onChange={setProposeFocus}
              placeholder="e.g. Focus on operations teams replacing manual spreadsheets"
              multiline
            />
            <Button type="submit" variant="primary" loading={propose.loading}>
              {t.proposeAngles}
            </Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openCreate} title={t.newMessage} onClose={() => setOpenCreate(false)}>
        <Form onSubmit={submitCreate}>
          <Stack>
            <Select
              label="Market"
              value={market || markets.items[0]?.id || ''}
              onChange={setMarket}
              options={markets.items.map((m) => ({ value: m.id, label: `${m.code} · ${m.name}` }))}
            />
            <TextField label="Angle name" value={name} onChange={setName} required />
            <TextField label="Core hypothesis" value={hypothesis} onChange={setHypothesis} multiline required />
            <TextField label="Target persona & segment" value={icp} onChange={setIcp} multiline />
            <TextField label="Proof-backed claims" value={claims} onChange={setClaims} multiline />
            <TextField label="Objection rebuttals" value={objections} onChange={setObjections} multiline />
            <TextField label="Phrases to avoid" value={avoidPhrases} onChange={setAvoidPhrases} />
            <Button type="submit" variant="primary" loading={create.loading}>
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function MessageDetailPage() {
  const t = useStrings()
  const path = usePath()
  const navigate = useNavigate()
  const id = path.split('/').pop() ?? ''
  const record = useRecord('messages', id)
  const summary = useReadAction<CockpitData>(app, 'cockpitSummary', {}, { collections: ['messages', 'outcomes', 'angleVerdicts'] })
  const reviewProposal = useAction(app, 'reviewAngleProposal')
  const update = useAction(app, 'updateMessage')
  const [openEdit, setOpenEdit] = useState(false)
  const [openReject, setOpenReject] = useState(false)
  const [rejectNote, setRejectNote] = useState('')
  const [draft, setDraft] = useState({
    name: '',
    hypothesis: '',
    icp: '',
    claims: '',
    objections: '',
    avoidPhrases: '',
    placesTerms: '',
    researchHints: '',
    audienceNote: '',
  })

  const msg = record.item
  if (!msg) {
    return (
      <Page title="Angle" icon="star">
        {record.loading ? null : <EmptyState icon="star" title="Angle not found" />}
      </Page>
    )
  }

  const stat = summary.data?.angles.find((a) => a.id === msg.id)

  const handleDraftDecision = (decision: 'accept' | 'reject', reason?: string) => {
    void reviewProposal
      .run({ message: msg.id, decision, reason: reason || undefined })
      .then(() => {
        setOpenReject(false)
        setRejectNote('')
        void notify(decision === 'accept' ? 'Angle accepted and moved to testing' : 'Proposed angle rejected')
        summary.refresh()
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  const startEdit = () => {
    setDraft({
      name: msg.name,
      hypothesis: msg.hypothesis,
      icp: msg.icp ?? '',
      claims: msg.claims ?? '',
      objections: msg.objections ?? '',
      avoidPhrases: msg.avoidPhrases ?? '',
      placesTerms: (msg.placesTerms ?? []).join(', '),
      researchHints: (msg.researchHints ?? []).join('\n'),
      audienceNote: msg.audienceNote ?? '',
    })
    setOpenEdit(true)
  }

  const submitEdit = () => {
    const placesTerms = draft.placesTerms
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3)
    const researchHints = draft.researchHints
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 5)
    void update
      .run({
        message: msg.id,
        name: draft.name,
        hypothesis: draft.hypothesis,
        icp: draft.icp,
        claims: draft.claims,
        objections: draft.objections,
        avoidPhrases: draft.avoidPhrases,
        placesTerms,
        researchHints,
        audienceNote: draft.audienceNote,
      })
      .then(() => {
        setOpenEdit(false)
        void notify(t.saved)
      })
      .catch((err) => void notify(errorMessageOf(err)))
  }

  return (
    <Page
      title={msg.name}
      subtitle={msg.origin === 'proposed' ? `${msg.status} · proposed` : msg.status}
      icon="star"
      width="wide"
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" icon="arrow-left" onPress={() => navigate('/messages')}>
            {t.messages}
          </Button>
          {msg.status !== 'stopped' ? (
            <Button variant="secondary" icon="edit" onPress={startEdit}>
              Edit
            </Button>
          ) : null}
          {msg.status === 'draft' ? (
            <Stack direction="horizontal">
              <Button variant="primary" icon="check" loading={reviewProposal.loading} onPress={() => handleDraftDecision('accept')}>
                {t.acceptTest}
              </Button>
              <Button variant="secondary" loading={reviewProposal.loading} onPress={() => setOpenReject(true)}>
                {t.reject}
              </Button>
            </Stack>
          ) : (
            <StateActions app={app} collection="messages" record={msg} />
          )}
        </Stack>
      }
    >
      <Stack>
        {stat && (msg.status === 'testing' || msg.status === 'scaling') ? (
          <Banner tone={statusTone(stat.recommendation)} title={`Evaluation: ${VERDICT_LABELS[stat.recommendation]}`}>
            {stat.recommendationReason}
          </Banner>
        ) : null}

        <Grid columns={4}>
          <Stat label="Sent" value={String(stat?.sent ?? 0)} hint={stat ? `Min sample: ${stat.minSampleSends}` : undefined} />
          <Stat label="Replies" value={String(stat?.replied ?? 0)} hint={stat ? `${stat.replyRatePct}% reply rate` : undefined} />
          <Stat label="Interested" value={String(stat?.interested ?? 0)} hint={stat ? `${stat.interestedRatePct}% of sends` : undefined} />
          <Stat label="Meetings" value={String(stat?.meetings ?? 0)} hint={stat?.won ? `${stat.won} won` : undefined} />
        </Grid>

        <Section title="Core Hypothesis">
          <Text>{msg.hypothesis}</Text>
        </Section>
        {msg.proposalRationale ? (
          <Section title="Why this angle was proposed">
            <Text>{msg.proposalRationale}</Text>
          </Section>
        ) : null}
        {msg.icp ? (
          <Section title="Target Segment & Persona">
            <Text>{msg.icp}</Text>
          </Section>
        ) : null}
        {msg.claims ? (
          <Section title="Proof-backed Claims">
            <Text>{msg.claims}</Text>
          </Section>
        ) : null}
        {msg.objections ? (
          <Section title="Objections & Rebuttals">
            <Text>{msg.objections}</Text>
          </Section>
        ) : null}
        {msg.avoidPhrases ? (
          <Section title="Avoid Phrases">
            <Text tone="muted">{msg.avoidPhrases}</Text>
          </Section>
        ) : null}
        {(msg.placesTerms && msg.placesTerms.length > 0) ||
        (msg.researchHints && msg.researchHints.length > 0) ||
        msg.audienceNote ? (
          <Section title={t.sourcingHintsTitle}>
            <Properties>
              {msg.placesTerms && msg.placesTerms.length > 0 ? (
                <Property label={t.sourcingPlacesTerms} value={msg.placesTerms.join(', ')} />
              ) : null}
              {msg.researchHints && msg.researchHints.length > 0 ? (
                <Property label={t.sourcingResearchHints} value={msg.researchHints.join(' · ')} />
              ) : null}
              {msg.audienceNote ? <Property label={t.sourcingAudienceNote} value={msg.audienceNote} /> : null}
            </Properties>
          </Section>
        ) : null}
        {(msg.evidence && msg.evidence.length > 0) || msg.differsFrom || msg.successCriterion ? (
          <Properties>
            {msg.evidence && msg.evidence.length > 0 ? (
              <Property label={t.angleEvidence} value={msg.evidence.join(' · ')} />
            ) : null}
            {msg.differsFrom ? <Property label={t.angleDiffersFrom} value={msg.differsFrom} /> : null}
            {msg.successCriterion ? <Property label={t.angleSuccessCriterion} value={msg.successCriterion} /> : null}
          </Properties>
        ) : null}
        {msg.rejectionReason ? (
          <Section title="Rejection Note">
            <Text tone="muted">{msg.rejectionReason}</Text>
          </Section>
        ) : null}
        <CustomFields app={app} collection="messages" record={msg} />
        <AuditLog app={app} collection="messages" id={msg.id} />
      </Stack>

      <Dialog open={openEdit} title="Edit angle" onClose={() => setOpenEdit(false)}>
        <Form onSubmit={submitEdit}>
          <Stack>
            <TextField label="Angle name" value={draft.name} onChange={(v) => setDraft({ ...draft, name: v })} required />
            <TextField label="Core hypothesis" value={draft.hypothesis} onChange={(v) => setDraft({ ...draft, hypothesis: v })} multiline required />
            <TextField label="Target segment & persona" value={draft.icp} onChange={(v) => setDraft({ ...draft, icp: v })} multiline />
            <TextField label="Proof-backed claims" value={draft.claims} onChange={(v) => setDraft({ ...draft, claims: v })} multiline />
            <TextField label="Objections & rebuttals" value={draft.objections} onChange={(v) => setDraft({ ...draft, objections: v })} multiline />
            <TextField label="Phrases to avoid" value={draft.avoidPhrases} onChange={(v) => setDraft({ ...draft, avoidPhrases: v })} multiline />
            <TextField label={t.sourcingPlacesTerms} value={draft.placesTerms} onChange={(v) => setDraft({ ...draft, placesTerms: v })} />
            <TextField label={t.sourcingResearchHints} value={draft.researchHints} onChange={(v) => setDraft({ ...draft, researchHints: v })} multiline />
            <TextField label={t.sourcingAudienceNote} value={draft.audienceNote} onChange={(v) => setDraft({ ...draft, audienceNote: v })} multiline />
            <Button type="submit" variant="primary" loading={update.loading}>
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openReject} title="Reject proposed angle" onClose={() => setOpenReject(false)}>
        <Form onSubmit={() => handleDraftDecision('reject', rejectNote)}>
          <Stack>
            <TextField
              label="Why not? (optional, helps the next proposals)"
              value={rejectNote}
              onChange={setRejectNote}
              placeholder="e.g. Our buyers do not feel this pain; we tried this last year."
              multiline
            />
            <Button type="submit" variant="primary" loading={reviewProposal.loading}>
              {t.reject}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function CouncilPage() {
  const t = useStrings()
  const [view, setView] = useState<'budgets' | 'reviews' | 'permissions'>('budgets')

  const markets = useCollection(app, 'markets', { limit: 100 })
  const messages = useCollection(app, 'messages', { limit: 100 })
  const budgets = useCollection(app, 'budgets', { orderBy: { field: 'period', direction: 'desc' }, limit: 100 })
  const reviews = useCollection(app, 'reviews', { orderBy: { field: 'week', direction: 'desc' }, limit: 52 })
  const summary = useReadAction<CockpitData>(app, 'cockpitSummary', {}, { collections: ['integrations'] })

  const setBudget = useAction(app, 'setBudget')
  const logReview = useAction(app, 'logReview')
  const grantApps = useAction(app, 'grantApps')

  const [openBudget, setOpenBudget] = useState(false)
  const [market, setMarket] = useState('')
  const [channel, setChannel] = useState<(typeof MESSAGE_CHANNELS)[number]>('email')
  const [period, setPeriod] = useState('2026-12')
  const [amount, setAmount] = useState('5000')
  const [notes, setNotes] = useState('')

  const [openReview, setOpenReview] = useState(false)
  const [week, setWeek] = useState('2026-W48')
  const [reviewSummary, setReviewSummary] = useState('')
  const [decisions, setDecisions] = useState('')
  const [topMessage, setTopMessage] = useState('')

  const marketById = new Map(markets.items.map((m) => [m.id, m.code]))
  const totalBudget = budgets.items.reduce((s, b) => s + b.plannedAmount, 0)
  const candidateIds = (summary.data?.installedApps ?? []).filter(usesPlaybooks).map((a) => a.id)

  return (
    <Page
      title={t.reviews}
      subtitle={t.reviewsSub}
      icon="calendar"
      width="wide"
      views={[
        { value: 'budgets', label: t.budgets, icon: 'chart', count: budgets.items.length },
        { value: 'reviews', label: t.reviews, icon: 'calendar', count: reviews.items.length },
        { value: 'permissions', label: t.settings, icon: 'settings' },
      ]}
      view={view}
      onViewChange={(v) => setView(v as typeof view)}
      actions={
        view === 'budgets' ? (
          <Button variant="primary" icon="add" onPress={() => setOpenBudget(true)}>
            {t.newBudget}
          </Button>
        ) : view === 'reviews' ? (
          <Button variant="primary" icon="add" onPress={() => setOpenReview(true)}>
            {t.newReview}
          </Button>
        ) : undefined
      }
    >
      {view === 'budgets' ? (
        !budgets.loading && budgets.items.length === 0 ? (
          <EmptyState icon="chart" title={t.noBudgets} />
        ) : (
          <Table
            columns={[
              { key: 'marketCode', label: 'Market', width: 'sm', type: 'badge' },
              { key: 'channel', label: 'Channel', width: 'sm' },
              { key: 'period', label: 'Period', width: 'sm' },
              {
                key: 'amountLabel',
                label: 'Allocation',
                align: 'end',
                width: 'md',
                calculation: { label: 'Sum', value: `$${totalBudget.toLocaleString()}` },
              },
              { key: 'notes', label: 'Notes', width: 'lg' },
              { key: 'status', label: 'Status', type: 'badge', tones: STATUS_TONES, width: 'md' },
            ]}
            rows={budgets.items.map((b) => ({
              id: b.id,
              marketCode: marketById.get(b.market) ?? '—',
              channel: b.channel,
              period: b.period,
              amountLabel: `${b.currency} ${b.plannedAmount.toLocaleString()}`,
              notes: b.notes ?? '—',
              status: b.status,
            }))}
          >
            {budgets.items.map((b) => (
              <TableCell key={b.id} row={b.id} column="status">
                <Stack direction="horizontal">
                  <Badge tone={statusTone(b.status)}>{b.status}</Badge>
                  <StateActions app={app} collection="budgets" record={b} />
                </Stack>
              </TableCell>
            ))}
          </Table>
        )
      ) : null}

      {view === 'reviews' ? (
        !reviews.loading && reviews.items.length === 0 ? (
          <EmptyState icon="calendar" title={t.noReviews} />
        ) : (
          <List>
            {reviews.items.map((r) => (
              <ListItem key={r.id} icon="calendar" title={r.week} subtitle={r.summary} meta={r.decisions.slice(0, 64)} />
            ))}
          </List>
        )
      ) : null}

      {view === 'permissions' ? (
        <Stack>
          <Text>
            Allow installed OpenGTM apps that ask for market@1 or message@1 to read active playbooks, product intelligence profiles, market facts and lessons in the background, fetch market briefings and append channel outcomes.
          </Text>
          <Button
            variant="primary"
            icon="check"
            loading={grantApps.loading}
            onPress={() =>
              void grantApps
                .run({ callers: candidateIds, readers: candidateIds })
                .then(() => notify(t.saved))
                .catch((err) => void notify(errorMessageOf(err)))
            }
          >
            {`Authorize ${candidateIds.length} asking app(s)`}
          </Button>
        </Stack>
      ) : null}

      <Dialog open={openBudget} title={t.newBudget} onClose={() => setOpenBudget(false)}>
        <Form
          onSubmit={() => {
            void setBudget
              .run({
                market: market || markets.items[0]?.id || '',
                channel,
                period,
                plannedAmount: Number(amount) || 0,
                notes: notes || undefined,
              })
              .then(() => {
                setOpenBudget(false)
                void notify(t.saved)
              })
              .catch((err) => void notify(errorMessageOf(err)))
          }}
        >
          <Stack>
            <Select
              label="Market"
              value={market || markets.items[0]?.id || ''}
              onChange={setMarket}
              options={markets.items.map((m) => ({ value: m.id, label: `${m.code} · ${m.name}` }))}
            />
            <Select
              label="Channel"
              value={channel}
              onChange={(v) => setChannel(v as (typeof MESSAGE_CHANNELS)[number])}
              options={MESSAGE_CHANNELS.map((c) => ({ value: c, label: c }))}
            />
            <TextField label="Period (e.g. 2026-12)" value={period} onChange={setPeriod} required />
            <TextField label="Planned amount" value={amount} onChange={setAmount} required />
            <TextField label="Notes" value={notes} onChange={setNotes} multiline />
            <Button type="submit" variant="primary" loading={setBudget.loading}>
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openReview} title={t.newReview} onClose={() => setOpenReview(false)}>
        <Form
          onSubmit={() => {
            void logReview
              .run({
                week,
                summary: reviewSummary,
                decisions,
                topMessage: topMessage || undefined,
              })
              .then(() => {
                setOpenReview(false)
                void notify(t.saved)
              })
              .catch((err) => void notify(errorMessageOf(err)))
          }}
        >
          <Stack>
            <TextField label="ISO week (e.g. 2026-W48)" value={week} onChange={setWeek} required />
            <Select
              label="Winning angle (optional)"
              value={topMessage}
              onChange={setTopMessage}
              options={messages.items.map((m) => ({ value: m.id, label: m.name }))}
            />
            <TextField label="Performance summary" value={reviewSummary} onChange={setReviewSummary} multiline required />
            <TextField label="Decisions" value={decisions} onChange={setDecisions} multiline required />
            <Button type="submit" variant="primary" loading={logReview.loading}>
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

mountApp({
  pages: {
    '/': { title: 'Cockpit', titles: titles('cockpit'), icon: 'chart', component: CockpitPage, visitors: false },
    '/markets': { title: 'Markets', titles: titles('markets'), icon: 'globe', component: MarketsPage, visitors: false },
    '/markets/:id': { title: 'Market', titles: titles('markets'), icon: 'globe', nav: false, component: MarketDetailPage, visitors: false },
    '/products/:id': { title: 'Product', titles: titles('products'), icon: 'layers', nav: false, component: ProductDetailPage, visitors: false },
    '/messages': { title: 'Messaging', titles: titles('messages'), icon: 'star', component: MessagesPage, visitors: false },
    '/messages/:id': { title: 'Angle', titles: titles('messages'), icon: 'star', nav: false, component: MessageDetailPage, visitors: false },
    '/council': { title: 'Council', titles: titles('reviews'), icon: 'calendar', component: CouncilPage, visitors: false },
  },
  navigation: () => ({ extensions: true }),
  widgets: {
    cockpit: CockpitWidget,
  },
})
