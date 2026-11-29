import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import {
  AuditLog,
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
  TableCell,
  Text,
  TextField,
  useNavigate,
  usePath,
} from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { CONTACT_BASES, MESSAGE_CHANNELS } from '../shared/contracts'
import { titles, useStrings } from './i18n'

type AngleStat = {
  id: string
  market: string
  name: string
  status: string
  sent: number
  replied: number
  positiveReplies: number
  meetings: number
  won: number
  replyRatePct: number
  recommendation: 'scale' | 'stop' | 'trust_upgrade' | 'keep_testing'
}

type CockpitData = {
  markets: { id: string; code: string; name: string; status: string; contactBasis: string; currency?: string | null; domain?: string | null }[]
  angles: AngleStat[]
  recommendations: { angleId: string; angleName: string; action: string; summary: string }[]
  approvedBudgetTotal: number
  plannedBudgetTotal: number
  installedApps: { id: string; name: string; asks?: string[] }[]
  grants: { callers: string[]; readers: string[] }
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
    void grantApps.run({ callers: merge(data.grants.callers), readers: merge(data.grants.readers) }).then(() => {
      void notify(t.saved)
      onChanged()
    })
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

const STATUS_TONES = {
  active: 'success',
  scaling: 'success',
  approved: 'success',
  testing: 'info',
  planned: 'info',
  paused: 'warning',
  stopped: 'danger',
  draft: 'neutral',
  closed: 'neutral',
} as const

function statusTone(status: string): 'neutral' | 'info' | 'success' | 'warning' | 'danger' {
  return STATUS_TONES[status as keyof typeof STATUS_TONES] ?? 'neutral'
}

function CockpitWidget({ marketCode }: { marketCode?: string | null }) {
  const summary = useReadAction<CockpitData>(app, 'cockpitSummary', marketCode ? { marketCode } : {}, {
    collections: ['markets', 'messages', 'outcomes', 'budgets', 'integrations'],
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
            meta={a.status}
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
    collections: ['markets', 'messages', 'outcomes', 'budgets'],
  })
  const data = summary.data
  const activeMarkets = (data?.markets ?? []).filter((m) => m.status === 'active').length
  const liveAngles = (data?.angles ?? []).filter((a) => a.status === 'testing' || a.status === 'scaling').length
  const meetings = (data?.angles ?? []).reduce((acc, a) => acc + a.meetings, 0)
  const topAngles = (data?.angles ?? []).slice(0, 8)

  return (
    <Page title={t.cockpit} subtitle={t.cockpitSub} icon="chart" width="wide" onRefresh={summary.refresh}>
      <Stack>
        {data ? <StartCard data={data} onChanged={summary.refresh} /> : null}
        <Grid columns={4}>
          <Stat label={t.markets} value={String(activeMarkets)} />
          <Stat label={t.messages} value={String(liveAngles)} />
          <Stat label="Meetings" value={String(meetings)} />
          <Stat
            label="Approved budget"
            value={`$${(data?.approvedBudgetTotal ?? 0).toLocaleString()}`}
            hint={data?.plannedBudgetTotal ? `$${data.plannedBudgetTotal.toLocaleString()} planned` : undefined}
          />
        </Grid>

        {(data?.recommendations.length ?? 0) > 0 ? (
          <Section title="Capital & Trust Council Recommendations">
            <List>
              {(data?.recommendations ?? []).map((rec) => (
                <ListItem
                  key={rec.angleId}
                  icon="star"
                  title={rec.angleName}
                  subtitle={rec.summary}
                  meta={rec.action}
                  onPress={() => navigate(`/messages/${rec.angleId}`)}
                />
              ))}
            </List>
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
                  subtitle={`Basis: ${m.contactBasis}${m.domain ? ` · ${m.domain}` : ''}`}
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
                  subtitle={`${a.sent} sent · ${a.replied} replies (${a.replyRatePct}%) · ${a.meetings} meetings · ${a.won} won`}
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
  const list = useCollection(app, 'markets', { orderBy: { field: 'code', direction: 'asc' }, limit: 100 })
  const upsert = useAction(app, 'upsertMarket')
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [basisFilter, setBasisFilter] = useState('')

  const [code, setCode] = useState('US')
  const [name, setName] = useState('')
  const [product, setProduct] = useState('')
  const [language, setLanguage] = useState('en')
  const [currency, setCurrency] = useState('USD')
  const [domain, setDomain] = useState('')
  const [parent, setParent] = useState('')
  const [contactBasis, setContactBasis] = useState<(typeof CONTACT_BASES)[number]>('opt_out')
  const [postalAddress, setPostalAddress] = useState('')
  const [icpSummary, setIcpSummary] = useState('')
  const [slaMinutes, setSlaMinutes] = useState('15')

  const parentById = new Map(list.items.map((m) => [m.id, m.code]))
  const filtered = list.items.filter((m) => {
    if (basisFilter && m.contactBasis !== basisFilter) return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return m.code.toLowerCase().includes(q) || m.name.toLowerCase().includes(q) || (m.icpSummary ?? '').toLowerCase().includes(q)
  })

  const submit = async () => {
    await upsert.run({
      code,
      name,
      product: product || undefined,
      language,
      currency,
      domain: domain || undefined,
      parent: parent || undefined,
      contactBasis,
      postalAddress: postalAddress || undefined,
      icpSummary: icpSummary || undefined,
      slaMinutes: Number(slaMinutes) || 15,
    })
    setOpen(false)
    void notify(t.saved)
  }

  return (
    <Page
      title={t.markets}
      subtitle={t.marketsSub}
      icon="globe"
      width="wide"
      onRefresh={list.refresh}
      actions={
        <Button variant="primary" icon="add" onPress={() => setOpen(true)}>
          {t.newMarket}
        </Button>
      }
    >
      <Stack>
        <FilterBar
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search market code, region or ICP…"
          onClear={basisFilter ? () => setBasisFilter('') : undefined}
        >
          <Filter
            id="basis"
            label="Contact basis"
            value={basisFilter}
            onChange={(v) => setBasisFilter(typeof v === 'string' ? v : '')}
            options={CONTACT_BASES.map((b) => ({ value: b, label: b }))}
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
              { key: 'parentCode', label: 'Parent', width: 'sm' },
              { key: 'locale', label: 'Locale & SLA', width: 'md' },
              {
                key: 'contactBasis',
                label: 'Contact basis',
                type: 'badge',
                tones: { opt_out: 'info', legitimate_interest: 'warning', consent_required: 'success' },
              },
              { key: 'status', label: 'Status', type: 'badge', tones: STATUS_TONES },
            ]}
            rows={filtered.map((m) => ({
              id: m.id,
              code: m.code,
              name: m.domain ? `${m.name} (${m.domain})` : m.name,
              parentCode: m.parent ? (parentById.get(m.parent) ?? '—') : '—',
              locale: `${m.language.toUpperCase()} · ${m.currency ?? 'USD'} · ${m.slaMinutes ?? 15}m`,
              contactBasis: m.contactBasis,
              status: m.status,
            }))}
          />
        )}
      </Stack>

      <Dialog open={open} title={t.newMarket} onClose={() => setOpen(false)}>
        <Form onSubmit={() => void submit()}>
          <Stack>
            <TextField label="Code (US, US-FINTECH, ES, DE)" value={code} onChange={setCode} required />
            <TextField label="Market name" value={name} onChange={setName} required />
            <Select
              label="Parent market (optional)"
              value={parent}
              onChange={setParent}
              placeholder="Top-level market"
              options={list.items.map((m) => ({ value: m.id, label: `${m.code} · ${m.name}` }))}
            />
            <TextField label="Product or line" value={product} onChange={setProduct} />
            <TextField label="Domain (optional, e.g. openbase.de)" value={domain} onChange={setDomain} />
            <TextField label="Language (en, es, de)" value={language} onChange={setLanguage} required />
            <TextField label="Currency (USD, EUR)" value={currency} onChange={setCurrency} />
            <TextField label="Inbound SLA (minutes)" value={slaMinutes} onChange={setSlaMinutes} />
            <Select
              label="Legal contact basis"
              value={contactBasis}
              onChange={(v) => setContactBasis(v as (typeof CONTACT_BASES)[number])}
              options={CONTACT_BASES.map((b) => ({ value: b, label: b }))}
            />
            <TextField
              label="Physical postal address (required for opt_out)"
              value={postalAddress}
              onChange={setPostalAddress}
              multiline
            />
            <TextField label="ICP summary" value={icpSummary} onChange={setIcpSummary} multiline />
            <Button type="submit" variant="primary">
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function MarketDetailPage() {
  const path = usePath()
  const navigate = useNavigate()
  const id = path.split('/').pop() ?? ''
  const list = useCollection(app, 'markets', { where: { id }, limit: 1 })
  const market = list.items[0]
  if (!market) {
    return (
      <Page title="Market" icon="globe">
        <EmptyState icon="globe" title="Market not found" />
      </Page>
    )
  }
  return (
    <Page
      title={`${market.code} · ${market.name}`}
      subtitle={market.contactBasis}
      icon="globe"
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" icon="arrow-left" onPress={() => navigate('/markets')}>
            Markets
          </Button>
          <StateActions app={app} collection="markets" record={market} />
        </Stack>
      }
    >
      <Stack>
        {market.contactBasis === 'consent_required' ? (
          <Banner title="Strict consent market">
            Cold unrequested outreach is automatically blocked in Pipeline and Outreach unless explicit consent or inbound intent is recorded.
          </Banner>
        ) : null}
        <Properties>
          <Property label="Status">
            <Badge tone={statusTone(market.status)}>{market.status}</Badge>
          </Property>
          <Property label="Language">{market.language.toUpperCase()}</Property>
          <Property label="Currency">{market.currency ?? 'USD'}</Property>
          <Property label="Inbound SLA">{`${market.slaMinutes ?? 15} min`}</Property>
          {market.domain ? <Property label="Domain">{market.domain}</Property> : null}
          {market.postalAddress ? <Property label="Postal address">{market.postalAddress}</Property> : null}
        </Properties>
        {market.icpSummary ? (
          <Section title="Ideal Customer Profile">
            <Text>{market.icpSummary}</Text>
          </Section>
        ) : null}
        <CustomFields app={app} collection="markets" record={market} />
        <AuditLog app={app} collection="markets" id={market.id} />
      </Stack>
    </Page>
  )
}

function MessagesPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const markets = useCollection(app, 'markets', { limit: 100 })
  const list = useCollection(app, 'messages', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const summary = useReadAction<CockpitData>(app, 'cockpitSummary', {}, { collections: ['messages', 'outcomes'] })
  const create = useAction(app, 'createMessage')

  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [market, setMarket] = useState('')
  const [name, setName] = useState('')
  const [hypothesis, setHypothesis] = useState('')
  const [icp, setIcp] = useState('')
  const [claims, setClaims] = useState('')
  const [objections, setObjections] = useState('')
  const [avoidPhrases, setAvoidPhrases] = useState('')

  const marketById = new Map(markets.items.map((m) => [m.id, m.code]))
  const statById = new Map((summary.data?.angles ?? []).map((a) => [a.id, a]))

  const filtered = list.items.filter((m) => {
    if (statusFilter && m.status !== statusFilter) return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return m.name.toLowerCase().includes(q) || m.hypothesis.toLowerCase().includes(q)
  })

  const submit = async () => {
    const targetMarket = market || markets.items[0]?.id || ''
    await create.run({
      market: targetMarket,
      name,
      hypothesis,
      icp: icp || undefined,
      claims: claims || undefined,
      objections: objections || undefined,
      avoidPhrases: avoidPhrases || undefined,
      activateNow: true,
    })
    setOpen(false)
    void notify(t.saved)
  }

  return (
    <Page
      title={t.messages}
      subtitle={t.messagesSub}
      icon="star"
      width="wide"
      onRefresh={list.refresh}
      actions={
        <Button variant="primary" icon="add" onPress={() => setOpen(true)}>
          {t.newMessage}
        </Button>
      }
    >
      <Stack>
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
              { key: 'meetings', label: 'Meetings', type: 'number', align: 'end', width: 'sm' },
              { key: 'status', label: 'Status', type: 'badge', tones: STATUS_TONES, width: 'sm' },
            ]}
            rows={filtered.map((m) => ({
              id: m.id,
              marketCode: marketById.get(m.market) ?? '—',
              name: m.name,
              sent: statById.get(m.id)?.sent ?? 0,
              replyRate: `${statById.get(m.id)?.replyRatePct ?? 0}%`,
              meetings: statById.get(m.id)?.meetings ?? 0,
              status: m.status,
            }))}
          />
        )}
      </Stack>

      <Dialog open={open} title={t.newMessage} onClose={() => setOpen(false)}>
        <Form onSubmit={() => void submit()}>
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
            <Button type="submit" variant="primary">
              {t.save}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function MessageDetailPage() {
  const path = usePath()
  const navigate = useNavigate()
  const id = path.split('/').pop() ?? ''
  const list = useCollection(app, 'messages', { where: { id }, limit: 1 })
  const outcomes = useCollection(app, 'outcomes', { where: { message: id }, limit: 200 })
  const msg = list.items[0]
  if (!msg) {
    return (
      <Page title="Angle" icon="star">
        <EmptyState icon="star" title="Angle not found" />
      </Page>
    )
  }

  const sent = outcomes.items.filter((o) => o.kind === 'sent').length
  const replies = outcomes.items.filter((o) => o.kind === 'replied' || o.kind === 'positive_reply').length
  const meetings = outcomes.items.filter((o) => o.kind === 'meeting_booked').length
  const won = outcomes.items.filter((o) => o.kind === 'won').length

  return (
    <Page
      title={msg.name}
      subtitle={msg.status}
      icon="star"
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" icon="arrow-left" onPress={() => navigate('/messages')}>
            Messaging
          </Button>
          <StateActions app={app} collection="messages" record={msg} />
        </Stack>
      }
    >
      <Stack>
        <Grid columns={4}>
          <Stat label="Sent" value={String(sent)} />
          <Stat label="Replies" value={String(replies)} />
          <Stat label="Meetings" value={String(meetings)} />
          <Stat label="Won" value={String(won)} />
        </Grid>
        <Section title="Core Hypothesis">
          <Text>{msg.hypothesis}</Text>
        </Section>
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
        <CustomFields app={app} collection="messages" record={msg} />
        <AuditLog app={app} collection="messages" id={msg.id} />
      </Stack>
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
            Allow installed OpenGTM apps that ask for market@1 or message@1 to read active playbooks in the background and append channel outcomes.
          </Text>
          <Button
            variant="primary"
            icon="check"
            onPress={() =>
              void grantApps.run({ callers: candidateIds, readers: candidateIds }).then(() => notify(t.saved))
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
            <Button type="submit" variant="primary">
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
            <Button type="submit" variant="primary">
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
    '/messages': { title: 'Messaging', titles: titles('messages'), icon: 'star', component: MessagesPage, visitors: false },
    '/messages/:id': { title: 'Angle', titles: titles('messages'), icon: 'star', nav: false, component: MessageDetailPage, visitors: false },
    '/council': { title: 'Council', titles: titles('reviews'), icon: 'calendar', component: CouncilPage, visitors: false },
  },
  widgets: {
    cockpit: CockpitWidget,
  },
})
