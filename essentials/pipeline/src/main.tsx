import { useEffect, useState } from 'react'
import { useAction, useClient, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import {
  AuditLog,
  Badge,
  Banner,
  Checkbox,
  Board,
  Button,
  Card,
  Chart,
  CustomFields,
  Dialog,
  EmptyState,
  Extensions,
  FilePreview,
  Filter,
  FilterBar,
  Form,
  Grid,
  isExtensionTab,
  Link,
  List,
  ListItem,
  Meeting,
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
  Tabs,
  Text,
  TextField,
  type SurfaceObject,
  useNavigate,
  usePath,
  useShellContext,
} from '@openbase/app-sdk/ui'
import app, {
  BLOCKLIST_KINDS,
  DEAL_STATUSES,
  DEFAULT_VETO_MINUTES,
  ROOM_BUYER_ROLES,
  SUPPRESSION_REASONS,
  TRUST_LEVELS,
  WORKSPACE_POLICY_KEY,
} from '../openbase.app'
import { ACCOUNT_TIERS, BUYING_ROLES, LEAD_BASES, MESSAGE_CHANNELS, type DossierFact } from '../shared/contracts'
import { titles, useStrings } from './i18n'

type MarketChoice = {
  ref: string
  marketKey: string
  code: string
  name: string
  contactBasis: string
}

type AppAccessChoices = {
  apps: { id: string; name: string; usesPipeline: boolean }[]
  callers: string[]
  readers: string[]
  dossierReaders: string[]
  ungranted: { id: string; name: string }[]
  proposalKinds: { kind: string; channels: string[] }[]
  markets: MarketChoice[]
}

const humanize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' ')

const VETO_WINDOW_OPTIONS = [
  { value: '15', label: '15 min' },
  { value: '30', label: '30 min' },
  { value: '60', label: '60 min (1 h)' },
  { value: '120', label: '120 min (2 h)' },
  { value: '240', label: '240 min (4 h)' },
]

const OTHER_KIND = '__other'

function DossierFactsPanel({ facts, emptyTitle, emptyDesc }: { facts: readonly DossierFact[]; emptyTitle: string; emptyDesc: string }) {
  const t = useStrings()
  if (facts.length === 0) {
    return <EmptyState icon="search" title={emptyTitle} description={emptyDesc} />
  }
  return (
    <Stack>
      {facts.map((fact, idx) => (
        <Card key={`${fact.sourceUrl}-${idx}`}>
          <Stack>
            <Stack direction="horizontal" justify="between" align="center">
              <Stack direction="horizontal" align="center">
                <Badge tone="info">{humanize(fact.kind)}</Badge>
                <Badge tone={fact.confidence >= 0.8 ? 'success' : fact.confidence >= 0.5 ? 'warning' : 'neutral'}>
                  {`${t.dossierConfidence}: ${Math.round(fact.confidence * 100)}%`}
                </Badge>
              </Stack>
              <Text tone="muted" size="sm">
                {`${t.dossierCollectedBy}: ${fact.collectedBy} · ${fact.collectedAt.slice(0, 10)}`}
              </Text>
            </Stack>
            <Text>{fact.text}</Text>
            <Stack direction="horizontal" align="center">
              <Text tone="muted" size="sm">{`${t.dossierSource}:`}</Text>
              <Link href={fact.sourceUrl}>{fact.sourceUrl}</Link>
            </Stack>
          </Stack>
        </Card>
      ))}
    </Stack>
  )
}

function useAppAccess() {
  return useReadAction<AppAccessChoices>(app, 'appAccessChoices', {}, { collections: ['integrations', 'proposals', 'policies'] })
}

function GrantBanner() {
  const access = useAppAccess()
  const grant = useAction(app, 'grantApps')
  const missing = access.data?.ungranted ?? []
  if (missing.length === 0 || !access.data) return null
  const names = missing.map((a) => a.name).join(', ')
  return (
    <Banner tone="warning" title={`${names} cannot work with your accounts and leads yet`}>
      <Stack>
        <Text>
          {`These apps use Pipeline's accounts, leads and deals: they read them in the background and send their drafts to this queue for approval. Allow them once and they work together.`}
        </Text>
        <Button
          variant="primary"
          loading={grant.loading}
          onPress={() => {
            const ids = missing.map((a) => a.id)
            const merge = (current: string[]) => [...new Set([...current, ...ids])]
            void grant.run({ callers: merge(access.data!.callers), readers: merge(access.data!.readers) }).then(() => {
              access.refresh()
              void notify(`${names} can now work with Pipeline`)
            })
          }}
        >
          {`Allow ${missing.length === 1 ? names : 'all'}`}
        </Button>
      </Stack>
    </Banner>
  )
}

type CollectionName = keyof (typeof app)['collections'] & string

// Lists cannot filter on id, so one record comes from the live list when it is there and from get() otherwise.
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
  const refresh = () => {
    setFetched(null)
    return live.refresh()
  }
  return { item, loading, refresh }
}

type PipelineSummaryData = {
  totalAccounts: number
  hotAccounts: Array<{ id: string }>
  totalLeads: number
  qualifiedLeads: number
  overdueSlaLeads: number
  pendingProposals: Array<{ id: string }>
  suppressionsCount: number
  openDealsCount: number
  openPipelineValue: number
  wonRevenueValue: number
  avgStageDwellMinutes: number
  byStage: Array<{ stage: string; count: number; value: number }>
}

type PortalPayload = {
  buyer: { id: string; buyerName: string; buyerRole: string; status: string }
  room: { id: string; headline: string; brief: string; commercialSummary: string; securitySummary: string }
  deal: { id: string; title: string; amount: number; currency: string; signatureStatus: string } | null
}

function QueueWidget() {
  const summary = useReadAction<PipelineSummaryData>(app, 'myQueue', {}, {
    collections: ['proposals', 'accounts', 'leads', 'deals'],
  })
  const kpi = summary.data
  if (!kpi) return null
  return (
    <Grid columns={3}>
      <Stat label="Pending queue" value={String(kpi.pendingProposals.length)} />
      <Stat label="Hot accounts" value={String(kpi.hotAccounts.length)} />
      <Stat label="Open pipeline" value={`€${kpi.openPipelineValue.toLocaleString('en-US')}`} />
    </Grid>
  )
}

function BuyerPortalShell() {
  const openRoom = useAction(app, 'buyerOpenRoom')
  const respondRoom = useAction(app, 'buyerRespondRoom')
  const [data, setData] = useState<PortalPayload | null>(null)
  const [comment, setComment] = useState('')

  useEffect(() => {
    void openRoom.run({}).then((res) => setData(res as PortalPayload)).catch(() => null)
  }, [])

  if (!data) {
    return (
      <Page title="Digital Deal Room" icon="lock">
        <EmptyState title="Loading Deal Room..." description="Verifying your stakeholder access token." icon="lock" />
      </Page>
    )
  }

  const handleSubmit = async (approveScope: boolean) => {
    await respondRoom.run({ comment: comment || (approveScope ? 'Mutual action plan approved.' : 'Reviewed.'), approveScope })
    void notify(approveScope ? 'Scope approved & signature requested' : 'Feedback shared with Account Executive')
    setComment('')
    const refreshed = (await openRoom.run({})) as PortalPayload
    setData(refreshed)
  }

  return (
    <Page
      title={data.room.headline}
      subtitle={data.deal ? `${data.deal.title} · ${data.deal.currency} ${data.deal.amount.toLocaleString('en-US')}` : 'Shared workspace'}
      icon="share"
    >
      <Stack gap="lg">
        <Banner tone={data.buyer.status === 'approved_scope' ? 'success' : 'info'} title={`Welcome ${data.buyer.buyerName} (${data.buyer.buyerRole})`}>
          Review the mutual action plan, commercial options, and security overview below, or request contract signature directly.
        </Banner>
        <Card>
          <Section title="Mutual Action Plan">
            <Text>{data.room.brief}</Text>
          </Section>
        </Card>
        <Grid columns={2}>
          <Card>
            <Section title="Commercial Options">
              <Text>{data.room.commercialSummary || 'Standard commercial proposal attached by your Account Executive.'}</Text>
            </Section>
          </Card>
          <Card>
            <Section title="Security & Architecture">
              <Text>{data.room.securitySummary || 'Tenant-isolated data model, SOC2/GDPR compliance and zero outbound data leakage.'}</Text>
            </Section>
          </Card>
        </Grid>
        <Card>
          <Section title="Stakeholder Feedback & Sign-Off">
            <Stack>
              <TextField
                label="Questions, procurement notes or redlines"
                multiline
                value={comment}
                onChange={setComment}
                placeholder="Share notes with the deal team..."
              />
              <Stack direction="horizontal">
                <Button variant="secondary" loading={respondRoom.loading} onPress={() => void handleSubmit(false)}>
                  Post comment
                </Button>
                <Button variant="primary" icon="check" loading={respondRoom.loading} onPress={() => void handleSubmit(true)}>
                  Approve scope & request signature
                </Button>
              </Stack>
            </Stack>
          </Section>
        </Card>
      </Stack>
    </Page>
  )
}

function QueuePage() {
  const t = useStrings()
  const me = useMe(app)
  const navigate = useNavigate()
  const summary = useReadAction<PipelineSummaryData>(app, 'myQueue', {}, {
    collections: ['proposals', 'accounts', 'leads', 'deals', 'stageHistory'],
  })
  const proposals = useCollection(app, 'proposals', {
    where: { status: 'pending' },
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 100,
  })
  const leads = useCollection(app, 'leads', { limit: 200 })
  const reviewProposal = useAction(app, 'decideProposal')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editSubject, setEditSubject] = useState('')
  const [editBody, setEditBody] = useState('')

  if (me.user?.customer) {
    return <BuyerPortalShell />
  }

  const kpi = summary.data
  const leadMap = new Map(leads.items.map((l) => [l.id, l]))

  const handleDecision = async (proposalId: string, decision: 'approve' | 'reject', subject?: string, body?: string) => {
    await reviewProposal.run({ proposal: proposalId, decision, subject, body })
    void notify(decision === 'approve' ? 'Proposal approved for execution' : 'Proposal rejected')
    setEditingId(null)
    void proposals.refresh()
    void summary.refresh()
  }

  return (
    <Page title={t.queue} subtitle={t.queueSub} icon="inbox" onRefresh={summary.refresh}>
      <Stack gap="lg">
        {me.user?.role === 'admin' ? <GrantBanner /> : null}
        {me.user?.role === 'admin' ? <CrmBridgeBanner /> : null}
        <Grid columns={4}>
          <Stat
            label="Pending approvals"
            value={String(kpi?.pendingProposals.length ?? proposals.items.length)}
            tone={(kpi?.pendingProposals.length ?? 0) > 0 ? 'warning' : 'success'}
          />
          <Stat label="Hot accounts" value={String(kpi?.hotAccounts.length ?? 0)} tone="info" />
          <Stat
            label="Open pipeline"
            value={`€${(kpi?.openPipelineValue ?? 0).toLocaleString('en-US')}`}
            hint={`${kpi?.openDealsCount ?? 0} active deals`}
          />
          <Stat
            label="Won revenue"
            value={`€${(kpi?.wonRevenueValue ?? 0).toLocaleString('en-US')}`}
            tone="success"
            hint={`Avg stage dwell: ${kpi?.avgStageDwellMinutes ?? 0}m`}
          />
        </Grid>

        {(kpi?.overdueSlaLeads ?? 0) > 0 ? (
          <Banner tone="warning" title={`${kpi?.overdueSlaLeads} inbound or engaged leads are past their market SLA`}>
            Prioritize responses in the Queue or Accounts view to keep speed-to-lead under your Playbooks SLA target.
          </Banner>
        ) : null}

        {kpi && kpi.byStage.some((s) => s.count > 0) ? (
          <Card>
            <Section title="Pipeline Value by Deal Stage">
              <Chart
                type="bar"
                height={200}
                x={kpi.byStage.map((s) => s.stage.toUpperCase())}
                series={[{ name: 'Value (€)', values: kpi.byStage.map((s) => s.value), color: '#2563eb' }]}
              />
            </Section>
          </Card>
        ) : null}

        <Section title="Pending Channel Proposals">
          {proposals.items.length === 0 ? (
            <EmptyState
              icon="check"
              title="Inbox zero on outbound & follow-up proposals"
              description="New drafts from Outreach, Signals and Creators appear here for 1-click approval or 15-minute veto."
            />
          ) : (
            <Stack>
              {proposals.items.map((p) => {
                const lead = p.lead ? leadMap.get(p.lead) : undefined
                const isEditing = editingId === p.id
                const isManualTask = p.channel === 'call' || p.channel === 'linkedin'
                const channelLabel =
                  p.channel === 'call' ? t.callTask : p.channel === 'linkedin' ? t.linkedinTask : p.channel
                return (
                  <Card key={p.id}>
                    <Stack>
                      <Stack direction="horizontal" justify="between" align="center">
                        <Stack direction="horizontal" align="center">
                          <Badge tone={isManualTask ? 'success' : 'info'}>{channelLabel}</Badge>
                          <Badge tone="neutral">{p.kind === 'consent_fallback' ? t.manualOutreachTask : p.kind}</Badge>
                          {p.vetoDeadline ? (
                            <Badge tone="warning">{`${t.vetoWindowBadge} · ${p.vetoMinutes ?? DEFAULT_VETO_MINUTES}m`}</Badge>
                          ) : null}
                          <Text weight="semibold">{lead ? `${lead.name} (${lead.contactEmail})` : (p.lead ?? p.outboundLead ?? '')}</Text>
                        </Stack>
                        <Stack direction="horizontal" align="center">
                          {p.channel === 'linkedin' && lead?.linkedinUrl ? (
                            <Link href={lead.linkedinUrl}>{t.openLinkedin}</Link>
                          ) : null}
                          {lead ? (
                            <Button variant="ghost" size="sm" onPress={() => navigate(`/leads/${lead.id}`)}>
                              Inspect lead
                            </Button>
                          ) : null}
                        </Stack>
                      </Stack>
                      {p.rationale ? <Text tone="muted" size="sm">{`Why now: ${p.rationale}`}</Text> : null}
                      {isEditing ? (
                        <Stack>
                          <TextField label="Subject" value={editSubject} onChange={setEditSubject} />
                          <TextField label="Body" multiline value={editBody} onChange={setEditBody} />
                          <Stack direction="horizontal">
                            <Button
                              variant="primary"
                              icon="check"
                              loading={reviewProposal.loading}
                              onPress={() => void handleDecision(p.id, 'approve', editSubject, editBody)}
                            >
                              Save & approve
                            </Button>
                            <Button variant="ghost" onPress={() => setEditingId(null)}>
                              Cancel
                            </Button>
                          </Stack>
                        </Stack>
                      ) : (
                        <>
                          {p.subject ? <Text weight="medium">{`Subject: ${p.subject}`}</Text> : null}
                          <Text size="sm">{p.body}</Text>
                          <Stack direction="horizontal">
                            <Button
                              variant="primary"
                              icon="check"
                              loading={reviewProposal.loading}
                              onPress={() => void handleDecision(p.id, 'approve')}
                            >
                              Approve
                            </Button>
                            <Button
                              variant="secondary"
                              onPress={() => {
                                setEditingId(p.id)
                                setEditSubject(p.subject ?? '')
                                setEditBody(p.body)
                              }}
                            >
                              Edit & approve
                            </Button>
                            <Button
                              variant="danger"
                              icon="x"
                              loading={reviewProposal.loading}
                              onPress={() => void handleDecision(p.id, 'reject')}
                            >
                              Reject
                            </Button>
                          </Stack>
                        </>
                      )}
                    </Stack>
                  </Card>
                )
              })}
            </Stack>
          )}
        </Section>
      </Stack>
    </Page>
  )
}

function DealsPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const deals = useCollection(app, 'deals', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const accounts = useCollection(app, 'accounts', { limit: 200 })
  const calls = useCollection(app, 'calls', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 })
  const openDeal = useAction(app, 'openDeal')
  const advanceStage = useAction(app, 'advanceDealStage')
  const [view, setView] = useState<'board' | 'table' | 'calls'>('board')
  const [openCreate, setOpenCreate] = useState(false)
  const [accountId, setAccountId] = useState('')
  const [title, setTitle] = useState('')
  const [amount, setAmount] = useState('24000')
  const [currency, setCurrency] = useState('EUR')

  const acctMap = new Map(accounts.items.map((a) => [a.id, a]))

  const boardColumns = DEAL_STATUSES.map((stage) => {
    const stageDeals = deals.items.filter((d) => d.status === stage)
    const sum = stageDeals.reduce((s, d) => s + (d.amount ?? 0), 0)
    const stateKind: 'unstarted' | 'started' | 'completed' | 'cancelled' =
      stage === 'won' ? 'completed' : stage === 'lost' ? 'cancelled' : stage === 'discovery' ? 'unstarted' : 'started'
    return {
      id: stage,
      title: stage.charAt(0).toUpperCase() + stage.slice(1),
      state: stateKind,
      calculation: `€${sum.toLocaleString('en-US')}`,
      cards: stageDeals.map((d) => ({
        id: d.id,
        title: d.title,
        subtitle: acctMap.get(d.account)?.name ?? d.account,
        tags: [`${d.currency ?? 'EUR'} ${(d.amount ?? 0).toLocaleString('en-US')}`],
      })),
    }
  })

  const handleCreate = async () => {
    if (!accountId || !title.trim()) return
    const created = (await openDeal.run({
      account: accountId,
      title: title.trim(),
      amount: Number(amount) || 0,
      currency: currency.trim() || 'EUR',
    })) as { id: string }
    void notify('Deal opened')
    setOpenCreate(false)
    setTitle('')
    void deals.refresh()
    navigate(`/deals/${created.id}`)
  }

  return (
    <Page
      title={t.deals}
      subtitle={t.dealsSub}
      icon="kanban"
      views={[
        { value: 'board', label: 'Board', count: deals.items.length },
        { value: 'table', label: 'Table' },
        { value: 'calls', label: 'Calls', count: calls.items.length },
      ]}
      view={view}
      onViewChange={(v) => setView(v as 'board' | 'table' | 'calls')}
      actions={
        <Button variant="primary" icon="add" onPress={() => setOpenCreate(true)}>
          New deal
        </Button>
      }
    >
      {view !== 'calls' && !deals.loading && deals.items.length === 0 ? (
        <EmptyState
          icon="kanban"
          title="No deals yet"
          description="Open a deal for an account with New deal. Won deals report revenue back to Playbooks, Ads and Creators, so every channel sees what it actually earned."
        />
      ) : view === 'board' ? (
        <Board
          columns={boardColumns}
          onCardPress={(id) => navigate(`/deals/${id}`)}
          onMove={(move) => {
            void advanceStage
              .run({
                dealId: move.cardId,
                targetStage: move.to as (typeof DEAL_STATUSES)[number],
              })
              .then(() => deals.refresh())
          }}
        />
      ) : view === 'table' ? (
        <Table
          columns={[
            { key: 'title', label: 'Deal', width: 'lg' },
            { key: 'account', label: 'Account', width: 'md' },
            { key: 'status', label: 'Stage', type: 'badge', tones: { won: 'success', lost: 'danger', negotiation: 'warning', proposal: 'info', discovery: 'neutral' } },
            { key: 'signature', label: 'Signature', width: 'sm' },
            {
              key: 'amount',
              label: 'Amount (€)',
              type: 'number',
              align: 'end',
              calculation: { label: 'Sum', value: `€${deals.items.reduce((s, d) => s + (d.amount ?? 0), 0).toLocaleString('en-US')}` },
            },
          ]}
          rows={deals.items.map((d) => ({
            id: d.id,
            title: d.title,
            account: acctMap.get(d.account)?.name ?? d.account,
            status: d.status,
            signature: d.signatureStatus ?? 'not_started',
            amount: d.amount ?? 0,
          }))}
          onRowPress={(id) => navigate(`/deals/${id}`)}
        />
      ) : calls.items.length === 0 ? (
        <EmptyState
          icon="video"
          title="No deal calls scheduled yet"
          description="Open any deal to launch a live OpenBase video room with automatic recording, transcript and MEDDIC analysis."
        />
      ) : (
        <List>
          {calls.items.map((c) => (
            <ListItem
              key={c.id}
              icon="video"
              title={c.callTitle}
              subtitle={c.meddicSummary ? c.meddicSummary.slice(0, 110) : `Scheduled: ${c.scheduledAt ?? ''}`}
              meta={c.status}
              onPress={() => navigate(`/calls/${c.id}`)}
            />
          ))}
        </List>
      )}

      <Dialog open={openCreate} onClose={() => setOpenCreate(false)} title="Open qualified deal">
        <Form onSubmit={() => void handleCreate()}>
          <Stack>
            <Select
              label="Account"
              value={accountId}
              onChange={setAccountId}
              options={accounts.items.map((a) => ({ value: a.id, label: `${a.name} (${a.domain})` }))}
            />
            <TextField label="Deal title" value={title} onChange={setTitle} placeholder="Enterprise rollout — DACH" required />
            <Grid columns={2}>
              <TextField label="Value" value={amount} onChange={setAmount} />
              <TextField label="Currency" value={currency} onChange={setCurrency} />
            </Grid>
            <Button type="submit" variant="primary" loading={openDeal.loading}>
              Open deal
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function AccountsAndLeadsPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const accounts = useCollection(app, 'accounts', { orderBy: { field: 'intentScore', direction: 'desc' }, limit: 200 })
  const leads = useCollection(app, 'leads', { orderBy: { field: 'score', direction: 'desc' }, limit: 200 })
  const upsertAccount = useAction(app, 'upsertAccount')
  const ingestLead = useAction(app, 'ingestLead')
  const [view, setView] = useState<'accounts' | 'leads'>('accounts')
  const [tierFilter, setTierFilter] = useState('')
  const [openAcct, setOpenAcct] = useState(false)
  const [openLead, setOpenLead] = useState(false)

  const [acctName, setAcctName] = useState('')
  const [acctDomain, setAcctDomain] = useState('')
  const [acctIndustry, setAcctIndustry] = useState('')
  const [acctTier, setAcctTier] = useState<(typeof ACCOUNT_TIERS)[number]>('tier_1')

  const [leadEmail, setLeadEmail] = useState('')
  const [leadName, setLeadName] = useState('')
  const [leadCompany, setLeadCompany] = useState('')
  const [leadJobTitle, setLeadJobTitle] = useState('')
  const [leadRole, setLeadRole] = useState<(typeof BUYING_ROLES)[number]>('champion')
  const [leadBasis, setLeadBasis] = useState<(typeof LEAD_BASES)[number]>('legitimate_interest')

  const filteredAccounts = tierFilter ? accounts.items.filter((a) => a.tier === tierFilter) : accounts.items

  return (
    <Page
      title={t.accounts}
      subtitle={t.accountsSub}
      icon="building"
      views={[
        { value: 'accounts', label: 'Accounts', count: accounts.items.length },
        { value: 'leads', label: 'Leads', count: leads.items.length },
      ]}
      view={view}
      onViewChange={(v) => setView(v as 'accounts' | 'leads')}
      actions={
        view === 'accounts' ? (
          <Button variant="primary" icon="add" onPress={() => setOpenAcct(true)}>
            Add account
          </Button>
        ) : (
          <Button variant="primary" icon="add" onPress={() => setOpenLead(true)}>
            Ingest lead
          </Button>
        )
      }
    >
      {!accounts.loading && !leads.loading && accounts.items.length === 0 && leads.items.length === 0 ? (
        <EmptyState
          icon="building"
          title="No accounts or leads yet"
          description="Add target companies and contacts here, import a CSV, or let Signals find accounts and Outreach, Ads and Creators bring in leads. Each account can belong to a Playbooks market, so every app plans and reports per market."
        />
      ) : view === 'accounts' ? (
        <Stack>
          <FilterBar>
            <Filter
              id="tier"
              label="Tier"
              value={tierFilter}
              onChange={(v) => setTierFilter(typeof v === 'string' ? v : '')}
              options={[
                { value: '', label: 'All tiers' },
                ...ACCOUNT_TIERS.map((tr) => ({ value: tr, label: humanize(tr) })),
              ]}
            />
          </FilterBar>
          <Table
            columns={[
              { key: 'name', label: 'Company', width: 'lg' },
              { key: 'domain', label: 'Domain', width: 'md' },
              { key: 'tier', label: 'Tier', type: 'badge', tones: { tier_1: 'info', tier_2: 'neutral', tier_3: 'neutral' } },
              { key: 'status', label: 'Status', type: 'badge', tones: { customer: 'success', qualified: 'info', signaled: 'warning', prospect: 'neutral', disqualified: 'danger' } },
              { key: 'intentScore', label: 'Intent', type: 'number', align: 'end' },
            ]}
            rows={filteredAccounts.map((a) => ({
              id: a.id,
              name: a.name,
              domain: a.domain,
              tier: a.tier ?? 'tier_2',
              status: a.status,
              intentScore: a.intentScore ?? 0,
            }))}
            onRowPress={(id) => navigate(`/accounts/${id}`)}
          />
        </Stack>
      ) : (
        <Table
          columns={[
            { key: 'name', label: 'Contact', width: 'md' },
            { key: 'email', label: 'Email', width: 'lg' },
            { key: 'role', label: 'Role', width: 'sm' },
            { key: 'status', label: 'Status', type: 'badge', tones: { qualified: 'success', engaged: 'info', new: 'neutral', suppressed: 'danger', closed: 'neutral' } },
            { key: 'score', label: 'Score', type: 'number', align: 'end' },
          ]}
          rows={leads.items.map((l) => ({
            id: l.id,
            name: l.name,
            email: l.contactEmail,
            role: l.role ?? 'champion',
            status: l.status,
            score: l.score ?? 0,
          }))}
          onRowPress={(id) => navigate(`/leads/${id}`)}
        />
      )}

      <Dialog open={openAcct} onClose={() => setOpenAcct(false)} title="Upsert target account">
        <Form
          onSubmit={() => {
            void upsertAccount
              .run({ name: acctName, domain: acctDomain, industry: acctIndustry || undefined, tier: acctTier })
              .then((res) => {
                setOpenAcct(false)
                void accounts.refresh()
                navigate(`/accounts/${(res as { id: string }).id}`)
              })
          }}
        >
          <Stack>
            <TextField label="Company name" value={acctName} onChange={setAcctName} required />
            <TextField label="Domain" value={acctDomain} onChange={setAcctDomain} placeholder="acme.de" required />
            <TextField label="Industry" value={acctIndustry} onChange={setAcctIndustry} />
            <Select
              label="Account tier"
              value={acctTier}
              onChange={(v) => setAcctTier(v as (typeof ACCOUNT_TIERS)[number])}
              options={ACCOUNT_TIERS.map((tr) => ({ value: tr, label: tr }))}
            />
            <Button type="submit" variant="primary" loading={upsertAccount.loading}>
              Save account
            </Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openLead} onClose={() => setOpenLead(false)} title="Ingest lead">
        <Form
          onSubmit={() => {
            void ingestLead
              .run({
                email: leadEmail,
                name: leadName,
                companyName: leadCompany || undefined,
                jobTitle: leadJobTitle || undefined,
                role: leadRole,
                basis: leadBasis,
              })
              .then((res) => {
                setOpenLead(false)
                void leads.refresh()
                navigate(`/leads/${(res as { id: string }).id}`)
              })
          }}
        >
          <Stack>
            <TextField label="Work email" value={leadEmail} onChange={setLeadEmail} required />
            <TextField label="Full name" value={leadName} onChange={setLeadName} required />
            <TextField label="Company name" value={leadCompany} onChange={setLeadCompany} />
            <TextField label="Job title" value={leadJobTitle} onChange={setLeadJobTitle} />
            <Select
              label="Buying role"
              value={leadRole}
              onChange={(v) => setLeadRole(v as (typeof BUYING_ROLES)[number])}
              options={BUYING_ROLES.map((r) => ({ value: r, label: r }))}
            />
            <Select
              label="Legal contact basis"
              value={leadBasis}
              onChange={(v) => setLeadBasis(v as (typeof LEAD_BASES)[number])}
              options={LEAD_BASES.map((b) => ({ value: b, label: b }))}
            />
            <Button type="submit" variant="primary" loading={ingestLead.loading}>
              Save lead
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function GuardrailsPage() {
  const t = useStrings()
  const policies = useCollection(app, 'policies', { limit: 200 })
  const rehabStates = useCollection(app, 'rehabStates', { limit: 200 })
  const blocklist = useCollection(app, 'marketBlocklist', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const suppressions = useCollection(app, 'suppressions', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const integrations = useCollection(app, 'integrations', { limit: 5 })
  const savePolicy = useAction(app, 'setPolicy')
  const addBlocklist = useAction(app, 'addBlocklistEntry')
  const removeBlocklist = useAction(app, 'removeBlocklistEntry')
  const suppressAddress = useAction(app, 'suppressAddress')
  const saveIntegrations = useAction(app, 'grantApps')
  const [view, setView] = useState<'policies' | 'blocklist' | 'suppressions' | 'integrations'>('policies')

  const [policyMarket, setPolicyMarket] = useState('')
  const [channel, setChannel] = useState<(typeof MESSAGE_CHANNELS)[number]>('email')
  const access = useAppAccess()
  const knownKinds = access.data?.proposalKinds ?? []
  const markets = access.data?.markets ?? []
  const [kindChoice, setKindChoice] = useState('')
  const [customKind, setCustomKind] = useState('')
  const kind = kindChoice === OTHER_KIND || knownKinds.length === 0 ? customKind.trim() : kindChoice
  const [callers, setCallers] = useState<string[]>([])
  const [readers, setReaders] = useState<string[]>([])
  const [dossierReaders, setDossierReaders] = useState<string[]>([])
  const [trustLevel, setTrustLevel] = useState<(typeof TRUST_LEVELS)[number]>('manual')
  const [vetoMinutes, setVetoMinutes] = useState(String(DEFAULT_VETO_MINUTES))
  const [dailyCap, setDailyCap] = useState('50')

  const [blMarket, setBlMarket] = useState('')
  const [blKind, setBlKind] = useState<(typeof BLOCKLIST_KINDS)[number]>('domain')
  const [blValue, setBlValue] = useState('')
  const [blNote, setBlNote] = useState('')

  const [supTarget, setSupTarget] = useState('')
  const [supReason, setSupReason] = useState<(typeof SUPPRESSION_REASONS)[number]>('manual')

  useEffect(() => {
    if (access.data) {
      setCallers(access.data.callers)
      setReaders(access.data.readers)
      setDossierReaders(access.data.dossierReaders ?? [])
    }
  }, [access.data])

  const trustLabels: Record<string, string> = {
    manual: t.trustManual,
    veto_15m: t.trustVeto,
    auto: t.trustAuto,
  }

  const marketNameByKey = new Map(markets.map((m) => [m.marketKey, `${m.name} (${m.code})`]))
  const marketOptions = [
    { value: '', label: t.workspaceFallback },
    ...markets.map((m) => ({ value: m.ref, label: `${m.name} (${m.code})` })),
  ]
  const rehabByKey = new Map(rehabStates.items.map((r) => [`${r.marketKey}:${r.channel}`, r]))

  return (
    <Page
      title={t.policies}
      subtitle={t.policiesSub}
      icon="lock"
      views={[
        { value: 'policies', label: t.trustPoliciesTab, count: policies.items.length },
        { value: 'blocklist', label: t.blocklistTab, count: blocklist.items.length },
        { value: 'suppressions', label: t.suppressionsTab, count: suppressions.items.length },
        { value: 'integrations', label: t.integrationsTab },
      ]}
      view={view}
      onViewChange={(v) => setView(v as 'policies' | 'blocklist' | 'suppressions' | 'integrations')}
    >
      {view === 'policies' ? (
        <Stack gap="lg">
          <Card>
            <Section title={t.policySectionTitle}>
              <Form
                onSubmit={() => {
                  void savePolicy
                    .run({
                      ...(policyMarket ? { market: policyMarket } : {}),
                      channel,
                      kind,
                      trustLevel,
                      vetoMinutes: Number(vetoMinutes) || DEFAULT_VETO_MINUTES,
                      dailyCap: Number(dailyCap) || 50,
                    })
                    .then(() => {
                      void notify(t.saved)
                      void policies.refresh()
                      void rehabStates.refresh()
                    })
                }}
              >
                <Stack>
                  <Grid columns={3}>
                    <Select
                      label={t.marketLabel}
                      value={policyMarket}
                      onChange={setPolicyMarket}
                      options={marketOptions}
                    />
                    <Select
                      label={t.channelLabel}
                      value={channel}
                      onChange={(v) => setChannel(v as (typeof MESSAGE_CHANNELS)[number])}
                      options={MESSAGE_CHANNELS.map((c) => ({ value: c, label: humanize(c) }))}
                    />
                    {knownKinds.length > 0 ? (
                      <Select
                        label={t.kindLabel}
                        value={kindChoice}
                        placeholder="Choose what the rule covers"
                        onChange={setKindChoice}
                        options={[
                          ...knownKinds.map((k) => ({ value: k.kind, label: `${humanize(k.kind)} (${k.channels.map(humanize).join(', ')})` })),
                          { value: OTHER_KIND, label: 'Another kind…' },
                        ]}
                      />
                    ) : (
                      <TextField label={t.kindLabel} value={customKind} onChange={setCustomKind} placeholder="cold_step_1" />
                    )}
                  </Grid>
                  {knownKinds.length > 0 && kindChoice === OTHER_KIND ? (
                    <TextField label={t.kindLabel} value={customKind} onChange={setCustomKind} placeholder="cold_step_1" />
                  ) : null}
                  <Grid columns={3}>
                    <Select
                      label={t.trustLevelLabel}
                      value={trustLevel}
                      onChange={(v) => setTrustLevel(v as (typeof TRUST_LEVELS)[number])}
                      options={TRUST_LEVELS.map((tl) => ({ value: tl, label: trustLabels[tl] ?? humanize(tl) }))}
                    />
                    <Select
                      label={t.vetoWindowLabel}
                      value={vetoMinutes}
                      onChange={setVetoMinutes}
                      options={VETO_WINDOW_OPTIONS}
                    />
                    <TextField label={t.dailyCapLabel} value={dailyCap} onChange={setDailyCap} />
                  </Grid>
                  {knownKinds.length === 0 ? (
                    <Text tone="muted" size="sm">
                      The kinds Outreach, Signals and other apps send appear here as a choice once their first draft reaches the queue.
                    </Text>
                  ) : null}
                  <Button type="submit" variant="primary" disabled={!kind} loading={savePolicy.loading}>
                    {t.savePolicy}
                  </Button>
                </Stack>
              </Form>
            </Section>
          </Card>

          <Table
            columns={[
              { key: 'market', label: t.marketLabel, width: 'md' },
              { key: 'channel', label: t.channelLabel, width: 'sm' },
              { key: 'kind', label: t.kindLabel, width: 'md' },
              { key: 'trustLevel', label: t.trustLevelLabel, type: 'badge', tones: { auto: 'success', veto_15m: 'warning', manual: 'neutral' } },
              { key: 'vetoWindow', label: t.vetoWindowLabel, width: 'sm' },
              { key: 'dailyCap', label: t.dailyCapLabel, type: 'number', align: 'end' },
              { key: 'rehab', label: t.rehabStateLabel, type: 'badge', tones: { rehab: 'danger', healthy: 'success' } },
            ]}
            rows={policies.items.map((p) => {
              const scopeKey = p.marketKey ?? WORKSPACE_POLICY_KEY
              const channelRehab = rehabByKey.get(`${scopeKey}:${p.channel}`)
              const inRehab = Boolean(channelRehab?.inRehab || (!channelRehab && p.rehabSince))
              const configuredTrust = p.rehabSince && p.preRehabTrustLevel ? p.preRehabTrustLevel : p.trustLevel
              const configuredCap = p.rehabSince && p.preRehabDailyCap ? p.preRehabDailyCap : p.dailyCap
              const effectiveTrust = inRehab ? 'manual' : configuredTrust
              const effectiveCap = inRehab ? Math.min(configuredCap, 10) : configuredCap
              return {
                id: p.id,
                market:
                  scopeKey === WORKSPACE_POLICY_KEY
                    ? t.workspaceFallback
                    : (marketNameByKey.get(scopeKey) ?? p.market ?? scopeKey),
                channel: p.channel,
                kind: p.kind,
                trustLevel: effectiveTrust,
                vetoWindow: effectiveTrust === 'veto_15m' ? `${p.vetoMinutes ?? DEFAULT_VETO_MINUTES}m` : '—',
                dailyCap: effectiveCap,
                rehab: inRehab ? 'rehab' : 'healthy',
              }
            })}
          />

          <Card>
            <Section title={t.rehabSectionTitle}>
              {rehabStates.items.length === 0 ? (
                <EmptyState icon="check" title={t.rehabEmpty} description={t.rehabEmptyDesc} />
              ) : (
                <List>
                  {rehabStates.items.map((r) => (
                    <ListItem
                      key={r.id}
                      icon={r.inRehab ? 'lock' : 'check'}
                      title={`${marketNameByKey.get(r.marketKey) ?? r.market ?? r.marketKey} · ${humanize(r.channel)}`}
                      subtitle={
                        r.inRehab
                          ? `${r.rehabReason ?? t.rehabActive} · ${t.rehabProgress}: ${r.sendsSinceRehab ?? 0}/30`
                          : `7d: ${r.sends7d ?? 0} sends, ${r.bounces7d ?? 0} bounces, ${r.unsubscribes7d ?? 0} unsubs`
                      }
                      meta={r.inRehab ? t.rehabActive : t.rehabHealthy}
                    />
                  ))}
                </List>
              )}
            </Section>
          </Card>
        </Stack>
      ) : view === 'blocklist' ? (
        <Stack gap="lg">
          <Card>
            <Section title={t.blocklistSectionTitle}>
              <Form
                onSubmit={() => {
                  if (!blValue.trim()) return
                  void addBlocklist
                    .run({
                      ...(blMarket ? { market: blMarket } : {}),
                      entryKind: blKind,
                      value: blValue.trim(),
                      note: blNote.trim() || undefined,
                    })
                    .then(() => {
                      void notify(t.saved)
                      setBlValue('')
                      setBlNote('')
                      void blocklist.refresh()
                    })
                }}
              >
                <Stack>
                  <Grid columns={4}>
                    <Select label={t.marketLabel} value={blMarket} onChange={setBlMarket} options={marketOptions} />
                    <Select
                      label={t.blocklistKindLabel}
                      value={blKind}
                      onChange={(v) => setBlKind(v as (typeof BLOCKLIST_KINDS)[number])}
                      options={[
                        { value: 'domain', label: t.blocklistDomain },
                        { value: 'place_type', label: t.blocklistPlaceType },
                      ]}
                    />
                    <TextField
                      label={t.blocklistValueLabel}
                      value={blValue}
                      onChange={setBlValue}
                      placeholder={blKind === 'domain' ? 'competitor.com' : 'government_office'}
                      required
                    />
                    <TextField label={t.blocklistNoteLabel} value={blNote} onChange={setBlNote} />
                  </Grid>
                  <Button type="submit" variant="primary" loading={addBlocklist.loading}>
                    {t.addBlocklist}
                  </Button>
                </Stack>
              </Form>
            </Section>
          </Card>

          {blocklist.items.length === 0 ? (
            <EmptyState icon="lock" title={t.blocklistEmpty} description={t.blocklistEmptyDesc} />
          ) : (
            <Stack>
              {blocklist.items.map((item) => (
                <Card key={item.id}>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Stack>
                      <Stack direction="horizontal" align="center">
                        <Badge tone={item.entryKind === 'domain' ? 'warning' : 'info'}>
                          {item.entryKind === 'domain' ? t.blocklistDomain : t.blocklistPlaceType}
                        </Badge>
                        <Text weight="semibold">{item.value}</Text>
                        <Text tone="muted" size="sm">
                          {item.marketKey === WORKSPACE_POLICY_KEY
                            ? t.workspaceFallback
                            : (marketNameByKey.get(item.marketKey) ?? item.market ?? item.marketKey)}
                        </Text>
                      </Stack>
                      {item.note ? <Text tone="muted" size="sm">{item.note}</Text> : null}
                    </Stack>
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={removeBlocklist.loading}
                      onPress={() => {
                        void removeBlocklist.run({ id: item.id }).then(() => {
                          void notify(t.removed)
                          void blocklist.refresh()
                        })
                      }}
                    >
                      {t.removeBlocklist}
                    </Button>
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </Stack>
      ) : view === 'suppressions' ? (
        <Stack gap="lg">
          <Card>
            <Section title="Add Global Email or Domain Suppression">
              <Form
                onSubmit={() => {
                  const isEmail = supTarget.includes('@')
                  void suppressAddress
                    .run({
                      email: isEmail ? supTarget : undefined,
                      domain: !isEmail ? supTarget : undefined,
                      reason: supReason,
                    })
                    .then(() => {
                      void notify('Target globally suppressed')
                      setSupTarget('')
                      void suppressions.refresh()
                    })
                }}
              >
                <Grid columns={3}>
                  <TextField label="Email or domain" value={supTarget} onChange={setSupTarget} placeholder="optout@company.com or rival.com" required />
                  <Select
                    label="Reason"
                    value={supReason}
                    onChange={(v) => setSupReason(v as (typeof SUPPRESSION_REASONS)[number])}
                    options={SUPPRESSION_REASONS.map((r) => ({ value: r, label: humanize(r) }))}
                  />
                  <Button type="submit" variant="danger" icon="lock" loading={suppressAddress.loading}>
                    Suppress globally
                  </Button>
                </Grid>
              </Form>
            </Section>
          </Card>

          <Table
            columns={[
              { key: 'targetKind', label: 'Type', width: 'sm' },
              { key: 'targetKey', label: 'Blocked target', width: 'lg' },
              { key: 'reason', label: 'Reason', type: 'badge', tones: { unsubscribe: 'warning', complaint: 'danger', hard_bounce: 'danger', manual: 'neutral' } },
              { key: 'note', label: 'Note', width: 'md' },
            ]}
            rows={suppressions.items.map((s) => ({
              id: s.id,
              targetKind: s.targetKind,
              targetKey: s.targetKey,
              reason: s.reason,
              note: s.note ?? '',
            }))}
          />
        </Stack>
      ) : (
        <Card>
          <Section title="Apps that work with your accounts, leads and deals">
            <Form
              onSubmit={() => {
                void saveIntegrations.run({ callers, readers, dossierReaders }).then(() => {
                  void notify('App permissions updated')
                  void integrations.refresh()
                  access.refresh()
                })
              }}
            >
              <Stack>
                {(access.data?.apps ?? []).length === 0 ? (
                  <Text tone="muted">No other apps are installed yet. Apps from the OpenGTM bundle, such as Outreach, Signals and Ads, appear here once installed.</Text>
                ) : (
                  (access.data?.apps ?? []).map((a) => (
                    <Stack key={a.id} direction="horizontal" justify="between" align="center">
                      <Stack>
                        <Text weight="semibold">{a.name}</Text>
                        {a.usesPipeline ? <Text tone="muted" size="sm">Uses Pipeline accounts, leads or deals</Text> : null}
                      </Stack>
                      <Stack direction="horizontal">
                        <Checkbox
                          label={t.permReadBg}
                          checked={readers.includes(a.id)}
                          onChange={(on) => setReaders((cur) => (on ? [...new Set([...cur, a.id])] : cur.filter((x) => x !== a.id)))}
                        />
                        <Checkbox
                          label={t.permCallers}
                          checked={callers.includes(a.id)}
                          onChange={(on) => setCallers((cur) => (on ? [...new Set([...cur, a.id])] : cur.filter((x) => x !== a.id)))}
                        />
                        <Checkbox
                          label={t.permDossierReaders}
                          checked={dossierReaders.includes(a.id)}
                          onChange={(on) => setDossierReaders((cur) => (on ? [...new Set([...cur, a.id])] : cur.filter((x) => x !== a.id)))}
                        />
                      </Stack>
                    </Stack>
                  ))
                )}
                <Button type="submit" variant="primary" loading={saveIntegrations.loading}>
                  Save permissions
                </Button>
              </Stack>
            </Form>
          </Section>
        </Card>
      )}
    </Page>
  )
}

function AccountDetailPage() {
  const t = useStrings()
  const path = usePath()
  const navigate = useNavigate()
  const accountId = path.split('/')[2] ?? ''
  const { item: account, refresh: refreshAccount } = useRecord('accounts', accountId)
  const signals = useCollection(app, 'signals', { where: { account: accountId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })
  const facts = useCollection(app, 'facts', { where: { account: accountId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })
  const acctDossier = useCollection(app, 'dossierFacts', {
    where: { subjectKey: `account:${accountId}` },
    orderBy: { field: 'collectedAt', direction: 'desc' },
    limit: 100,
  })
  const leads = useCollection(app, 'leads', { where: { account: accountId }, limit: 50 })
  const draftBrief = useAction(app, 'draftAccountBrief')
  const [tab, setTab] = useState('overview')

  if (!account) {
    return (
      <Page title="Account" icon="building">
        <EmptyState icon="building" title="Account not found" description="Return to Accounts to choose a company." />
      </Page>
    )
  }

  const visibleAccountDossier: DossierFact[] = acctDossier.items
    .filter((f) => typeof f.text === 'string' && typeof f.sourceUrl === 'string' && typeof f.collectedBy === 'string')
    .map((f) => ({
      kind: f.kind,
      text: f.text!,
      sourceUrl: f.sourceUrl!,
      confidence: f.confidence,
      collectedBy: f.collectedBy!,
      collectedAt: f.collectedAt,
    }))

  return (
    <Page
      title={account.name}
      subtitle={`${account.domain} · Intent score ${account.intentScore ?? 0}`}
      icon="building"
      actions={
        <Button
          variant="secondary"
          icon="star"
          loading={draftBrief.loading}
          onPress={() => void draftBrief.run({ accountId: account.id }).then(() => refreshAccount())}
        >
          Synthesize AI dossier
        </Button>
      }
    >
      <Stack gap="lg">
        <StateActions app={app} collection="accounts" record={account} />
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'overview', label: 'Overview' },
            { value: 'dossier', label: t.dossier, count: visibleAccountDossier.length },
            { value: 'signals', label: 'Signals & Facts', count: signals.items.length + facts.items.length },
            { value: 'contacts', label: 'Contacts', count: leads.items.length },
            { value: 'audit', label: 'Audit' },
          ]}
          extensions={{ collection: 'accounts', id: account.id }}
        />

        {isExtensionTab(tab) ? (
          <Extensions collection="accounts" id={account.id} tab={tab} />
        ) : tab === 'overview' ? (
          <Stack>
            <Card>
              <Properties>
                <Property label="Domain" value={account.domain} />
                <Property label="Tier" type="badge" value={account.tier ?? 'tier_2'} />
                <Property label="Status" type="badge" value={account.status} />
                <Property label="Industry" value={account.industry ?? '—'} />
                <Property label="Intent score" value={String(account.intentScore ?? 0)} />
                {account.dossierReadyAt ? <Property label={t.dossierReadyAt} value={account.dossierReadyAt} /> : null}
              </Properties>
            </Card>
            {account.summary ? (
              <Card>
                <Section title="Executive Account Dossier">
                  <Text>{account.summary}</Text>
                </Section>
              </Card>
            ) : null}
            <CustomFields app={app} collection="accounts" record={account} />
          </Stack>
        ) : tab === 'dossier' ? (
          <Section title={t.dossierFactsTitle}>
            <DossierFactsPanel facts={visibleAccountDossier} emptyTitle={t.dossierEmpty} emptyDesc={t.dossierEmptyDesc} />
          </Section>
        ) : tab === 'signals' ? (
          <Grid columns={2}>
            <Card>
              <Section title="Buying Signals Journal">
                <List>
                  {signals.items.map((s) => (
                    <ListItem
                      key={s.id}
                      icon="star"
                      title={`${s.kind} (${s.weight >= 0 ? `+${s.weight}` : s.weight})`}
                      subtitle={s.summary}
                      meta={s.source}
                    />
                  ))}
                </List>
              </Section>
            </Card>
            <Card>
              <Section title="Verified Facts Journal">
                <List>
                  {facts.items.map((fc) => (
                    <ListItem
                      key={fc.id}
                      icon="check"
                      title={`${fc.factKey}: ${fc.factValue}`}
                      subtitle={`Source: ${fc.source}`}
                      meta={`${fc.confidence}%`}
                    />
                  ))}
                </List>
              </Section>
            </Card>
          </Grid>
        ) : tab === 'contacts' ? (
          <List>
            {leads.items.map((l) => (
              <ListItem
                key={l.id}
                icon="user"
                title={l.name}
                subtitle={`${l.contactEmail} · ${l.jobTitle ?? l.role ?? ''}`}
                meta={`Score ${l.score ?? 0}`}
                onPress={() => navigate(`/leads/${l.id}`)}
              />
            ))}
          </List>
        ) : (
          <AuditLog app={app} collection="accounts" id={account.id} />
        )}
      </Stack>
    </Page>
  )
}

function LeadDetailPage() {
  const t = useStrings()
  const path = usePath()
  const leadId = path.split('/')[2] ?? ''
  const { item: lead } = useRecord('leads', leadId)
  const touches = useCollection(app, 'touches', { where: { lead: leadId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 })
  const leadDossier = useReadAction<{ id: string; facts: DossierFact[] }>(
    app,
    'getLeadDossier',
    leadId ? { lead: leadId } : null,
    { collections: ['dossierFacts'] },
  )
  const [tab, setTab] = useState('timeline')

  if (!lead) {
    return (
      <Page title="Lead" icon="user">
        <EmptyState icon="user" title="Lead not found" description="Return to Accounts & Leads to select a contact." />
      </Page>
    )
  }

  const dossierList = leadDossier.data?.facts ?? []

  return (
    <Page title={lead.name} subtitle={`${lead.contactEmail} · Score ${lead.score ?? 0}`} icon="user">
      <Stack gap="lg">
        <StateActions app={app} collection="leads" record={lead} />
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'timeline', label: 'Timeline', count: touches.items.length },
            { value: 'dossier', label: t.dossier, count: dossierList.length },
            { value: 'details', label: 'Details' },
            { value: 'audit', label: 'Audit' },
          ]}
          extensions={{ collection: 'leads', id: lead.id }}
        />

        {isExtensionTab(tab) ? (
          <Extensions collection="leads" id={lead.id} tab={tab} />
        ) : tab === 'timeline' ? (
          <Stack>
            <Card>
              <Properties>
                <Property label="Score" value={`${lead.score ?? 0} (${lead.scoreReasons ?? 'initial'})`} />
                <Property label="Legal basis" value={lead.basis} />
                <Property label="Suppression" value={lead.suppressionState} />
                <Property label="SLA due" value={lead.responseDue ?? '—'} />
                {lead.dossierRequestedAt ? <Property label={t.dossierRequestedAt} value={lead.dossierRequestedAt} /> : null}
                {lead.clickId ? <Property label="Attributed Click" value={`${lead.clickNetwork ?? 'ads'} · ${lead.clickId}`} /> : null}
              </Properties>
            </Card>
            <Card>
              <Section title="Append-Only Touch Journal">
                <List>
                  {touches.items.map((tc) => (
                    <ListItem
                      key={tc.id}
                      icon="mail"
                      title={`${tc.direction.toUpperCase()} · ${tc.channel} · ${tc.kind}`}
                      subtitle={tc.summary}
                      meta={`${tc.points >= 0 ? '+' : ''}${tc.points}`}
                    />
                  ))}
                </List>
              </Section>
            </Card>
          </Stack>
        ) : tab === 'dossier' ? (
          <Section title={t.dossierFactsTitle}>
            <DossierFactsPanel facts={dossierList} emptyTitle={t.dossierEmpty} emptyDesc={t.dossierEmptyDesc} />
          </Section>
        ) : tab === 'details' ? (
          <CustomFields app={app} collection="leads" record={lead} />
        ) : (
          <AuditLog app={app} collection="leads" id={lead.id} />
        )}
      </Stack>
    </Page>
  )
}

function DealDetailPage() {
  const t = useStrings()
  const { locale } = useShellContext()
  const path = usePath()
  const navigate = useNavigate()
  const dealId = path.split('/')[2] ?? ''
  const { item: deal, refresh: refreshDeal } = useRecord('deals', dealId)
  const rooms = useCollection(app, 'dealRooms', { where: { deal: dealId }, limit: 1 })
  const calls = useCollection(app, 'calls', { where: { deal: dealId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 20 })
  const activities = useCollection(app, 'dealActivities', {
    where: { deal: dealId },
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 20,
  })
  const history = useCollection(app, 'stageHistory', {
    where: { entityKind: 'deal', entityRef: dealId },
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 20,
  })
  const createRoom = useAction(app, 'createDealRoomLink')
  const scheduleCall = useAction(app, 'scheduleDealCall')
  const advanceStage = useAction(app, 'advanceDealStage')

  const [headline, setHeadline] = useState('Mutual Evaluation & Rollout Plan')
  const [brief, setBrief] = useState('1. Technical architecture alignment\n2. Security & GDPR verification\n3. Commercial sign-off & onboarding')
  const [callTitle, setCallTitle] = useState('Discovery & Architecture Walkthrough')

  if (!deal) {
    return (
      <Page title="Deal" icon="kanban">
        <EmptyState icon="kanban" title="Deal not found" description="Return to Deals to choose an opportunity." />
      </Page>
    )
  }

  const room = rooms.items[0]

  return (
    <Page
      title={deal.title}
      subtitle={`${deal.currency ?? 'EUR'} ${(deal.amount ?? 0).toLocaleString('en-US')} · Stage: ${deal.status}`}
      icon="kanban"
      actions={
        deal.status !== 'won' && deal.status !== 'lost' ? (
          <Button
            variant="primary"
            icon="check"
            onPress={() => void advanceStage.run({ dealId: deal.id, targetStage: 'won' }).then(() => refreshDeal())}
          >
            Mark won
          </Button>
        ) : undefined
      }
    >
      <Stack gap="lg">
        <StateActions app={app} collection="deals" record={deal} />
        <Grid columns={2}>
          <Card>
            <Section title="Digital Deal Room & Buying Committee">
              <Stack>
                {room ? (
                  <>
                    <Text weight="semibold">{room.headline}</Text>
                    <Text size="sm">{room.brief}</Text>
                    <Button variant="secondary" icon="share" onPress={() => navigate(`/rooms/${room.id}`)}>
                      Open Deal Room & Stakeholder Portal
                    </Button>
                  </>
                ) : (
                  <>
                    <TextField label="Room headline" value={headline} onChange={setHeadline} />
                    <TextField label="Mutual action plan" multiline value={brief} onChange={setBrief} />
                    <Button
                      variant="primary"
                      icon="share"
                      loading={createRoom.loading}
                      onPress={() =>
                        void createRoom.run({ deal: deal.id, headline, brief }).then((res) => {
                          void notify('Digital Deal Room created')
                          void rooms.refresh()
                          navigate(`/rooms/${(res as { roomId: string }).roomId}`)
                        })
                      }
                    >
                      Launch Deal Room
                    </Button>
                  </>
                )}
              </Stack>
            </Section>
          </Card>

          <Card>
            <Section title="Video Calls & AI MEDDIC Intelligence">
              <Stack>
                <TextField label="Call title" value={callTitle} onChange={setCallTitle} />
                <Button
                  variant="primary"
                  icon="video"
                  loading={scheduleCall.loading}
                  onPress={() =>
                    void scheduleCall.run({ dealId: deal.id, callTitle }).then((res) => {
                      void notify('OpenBase meeting room ready')
                      void calls.refresh()
                      navigate(`/calls/${(res as { id: string }).id}`)
                    })
                  }
                >
                  Start / schedule call
                </Button>
                <List>
                  {calls.items.map((c) => (
                    <ListItem
                      key={c.id}
                      icon="video"
                      title={c.callTitle}
                      subtitle={c.meddicSummary ? c.meddicSummary.slice(0, 90) : (c.guestUrl ?? 'Open room')}
                      meta={c.status}
                      onPress={() => navigate(`/calls/${c.id}`)}
                    />
                  ))}
                </List>
              </Stack>
            </Section>
          </Card>
        </Grid>

        <Card>
          <Section title={t.dealActivitiesTitle}>
            <Stack gap="sm">
              <Properties>
                <Property label={t.nextStepLabel} value={deal.nextStep ?? t.noNextStep} />
                {deal.nextStepDue ? (
                  <Property
                    label={t.nextStepDueLabel}
                    value={new Intl.DateTimeFormat(locale || undefined, {
                      dateStyle: 'medium',
                      timeZone: 'UTC',
                    }).format(new Date(`${deal.nextStepDue}T00:00:00Z`))}
                  />
                ) : null}
              </Properties>
              {activities.items.length === 0 ? (
                <EmptyState icon="file-text" title={t.dealActivitiesEmpty} description={t.dealActivitiesEmptyDesc} />
              ) : (
                <List>
                  {activities.items.map((a) => (
                    <ListItem
                      key={a.id}
                      icon="file-text"
                      title={a.nextStep ?? a.note.slice(0, 90)}
                      subtitle={a.note}
                      meta={a.sourceKind ?? undefined}
                    />
                  ))}
                </List>
              )}
            </Stack>
          </Section>
        </Card>

        <Card>
          <Section title="Stage Velocity Journal">
            <List>
              {history.items.map((h) => (
                <ListItem
                  key={h.id}
                  icon="clock"
                  title={`${h.fromStage} -> ${h.toStage}`}
                  subtitle={h.note ?? 'Stage transition'}
                  meta={`${h.dwellMinutes}m dwell`}
                />
              ))}
            </List>
          </Section>
        </Card>

        <CustomFields app={app} collection="deals" record={deal} />
      </Stack>
    </Page>
  )
}

function DealRoomDetailPage() {
  const path = usePath()
  const roomId = path.split('/')[2] ?? ''
  const { item: room } = useRecord('dealRooms', roomId)
  const buyers = useCollection(app, 'roomBuyers', { where: { room: roomId }, limit: 50 })
  const inviteBuyer = useAction(app, 'inviteBuyerToRoom')
  const [buyerName, setBuyerName] = useState('')
  const [buyerEmail, setBuyerEmail] = useState('')
  const [buyerRole, setBuyerRole] = useState<(typeof ROOM_BUYER_ROLES)[number]>('champion')

  if (!room) {
    return (
      <Page title="Deal Room" icon="share">
        <EmptyState icon="share" title="Deal Room not found" description="Open a Deal to launch its Deal Room." />
      </Page>
    )
  }

  return (
    <Page title={room.headline} subtitle="Buyer-facing Mutual Action Plan & Customer-Token Stakeholder Portal" icon="share">
      <Stack gap="lg">
        <Card>
          <Section title="Shared Mutual Action Plan">
            <Text>{room.brief}</Text>
          </Section>
        </Card>

        <Card>
          <Section title="Invite External Stakeholder">
            <Form
              onSubmit={() => {
                void inviteBuyer.run({ roomId: room.id, buyerName, buyerEmail, buyerRole }).then(() => {
                  void notify('Stakeholder invited to Deal Room')
                  setBuyerName('')
                  setBuyerEmail('')
                  void buyers.refresh()
                })
              }}
            >
              <Grid columns={4}>
                <TextField label="Name" value={buyerName} onChange={setBuyerName} required />
                <TextField label="Work email" value={buyerEmail} onChange={setBuyerEmail} required />
                <Select
                  label="Buying role"
                  value={buyerRole}
                  onChange={(v) => setBuyerRole(v as (typeof ROOM_BUYER_ROLES)[number])}
                  options={ROOM_BUYER_ROLES.map((r) => ({ value: r, label: r }))}
                />
                <Button type="submit" variant="primary" icon="add" loading={inviteBuyer.loading}>
                  Add stakeholder
                </Button>
              </Grid>
            </Form>
          </Section>
        </Card>

        <Table
          columns={[
            { key: 'buyerName', label: 'Stakeholder', width: 'md' },
            { key: 'buyerEmail', label: 'Email', width: 'lg' },
            { key: 'buyerRole', label: 'Role', width: 'sm' },
            { key: 'status', label: 'Portal status', type: 'badge', tones: { approved_scope: 'success', viewed: 'info', invited: 'neutral' } },
            { key: 'lastResponse', label: 'Latest note', width: 'lg' },
          ]}
          rows={buyers.items.map((b) => ({
            id: b.id,
            buyerName: b.buyerName,
            buyerEmail: b.buyerEmail,
            buyerRole: b.buyerRole,
            status: b.status,
            lastResponse: b.lastResponse ?? '',
          }))}
        />
      </Stack>
    </Page>
  )
}

function CallDetailPage() {
  const path = usePath()
  const callId = path.split('/')[2] ?? ''
  const { item: call, refresh: refreshCall } = useRecord('calls', callId)
  const analyzeTranscript = useAction(app, 'analyzeCallTranscript')
  const [manualNotes, setManualNotes] = useState('')

  if (!call) {
    return (
      <Page title="Call" icon="video">
        <EmptyState icon="video" title="Call not found" description="Return to Deals & Calls to select a meeting." />
      </Page>
    )
  }

  return (
    <Page
      title={call.callTitle}
      subtitle={call.guestUrl ? `Guest link: ${call.guestUrl}` : 'Live OpenBase Video Room & Call Intelligence'}
      icon="video"
    >
      <Stack gap="lg">
        <Card>
          <Meeting collection="calls" record={call.id} title={call.callTitle} height={460} captions />
        </Card>

        {call.recording ? (
          <Card>
            <Section title="Call Recording">
              <FilePreview collection="calls" record={call.id} field="recording" file={call.recording} />
            </Section>
          </Card>
        ) : null}

        <Grid columns={2}>
          <Card>
            <Section title="AI MEDDIC & Objection Summary">
              <Stack>
                <Properties>
                  <Property label="Status" type="badge" value={call.status} tones={{ [call.status]: call.status === 'analyzed' ? 'success' : 'info' }} />
                  <Property label="Competitors" value={call.competitorsMentioned ?? 'None surfaced'} />
                </Properties>
                <Text weight="semibold">MEDDIC Summary</Text>
                <Text size="sm">{call.meddicSummary ?? 'Run AI analysis after the call or paste notes to extract MEDDIC qualification.'}</Text>
                {call.extractedObjections ? (
                  <>
                    <Text weight="semibold">Surfaced Objections (shared to Brain)</Text>
                    <Text size="sm">{call.extractedObjections}</Text>
                  </>
                ) : null}
                {call.nextSteps ? (
                  <>
                    <Text weight="semibold">Agreed Next Steps</Text>
                    <Text size="sm">{call.nextSteps}</Text>
                  </>
                ) : null}
              </Stack>
            </Section>
          </Card>

          <Card>
            <Section title="Analyze Transcript or Call Notes">
              <Stack>
                <TextField
                  label="Transcript or discovery notes"
                  multiline
                  value={manualNotes}
                  onChange={setManualNotes}
                  placeholder="Paste transcript excerpt if live transcription was disabled..."
                />
                <Button
                  variant="primary"
                  icon="star"
                  loading={analyzeTranscript.loading}
                  onPress={() =>
                    void analyzeTranscript
                      .run({
                        callId: call.id,
                        transcriptText: manualNotes || undefined,
                      })
                      .then(() => {
                        void notify('MEDDIC intelligence extracted')
                        void refreshCall()
                      })
                  }
                >
                  Run AI call intelligence
                </Button>
              </Stack>
            </Section>
          </Card>
        </Grid>
      </Stack>
    </Page>
  )
}

function RecordQuickSurface({ object }: { object: SurfaceObject }) {
  const rawId = object.id
  const signals = useCollection(app, 'signals', {
    where: { account: rawId },
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 5,
  })
  return (
    <Card>
      <Section title="Pipeline Intent Pulse">
        {signals.items.length === 0 ? (
          <Text tone="muted" size="sm">No intent signals logged yet.</Text>
        ) : (
          <List>
            {signals.items.map((s) => (
              <ListItem key={s.id} icon="star" title={s.kind} subtitle={s.summary} meta={`+${s.weight}`} />
            ))}
          </List>
        )}
      </Section>
    </Card>
  )
}

function DealRecordSurface({ object }: { object: SurfaceObject }) {
  const t = useStrings()
  const dealRef = object.ref ?? object.id
  const rooms = useCollection(app, 'dealRooms', {
    where: { dealRef },
    limit: 5,
  })
  const calls = useCollection(app, 'calls', {
    where: { dealRef },
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 10,
  })
  return (
    <Card>
      <Section title={t.dealRoomTabTitle}>
        {rooms.items.length === 0 && calls.items.length === 0 ? (
          <Text tone="muted" size="sm">{t.dealRoomTabEmpty}</Text>
        ) : (
          <Stack>
            {rooms.items.length > 0 ? (
              <List>
                {rooms.items.map((r) => (
                  <ListItem key={r.id} icon="share" title={r.headline} subtitle={r.brief.slice(0, 140)} />
                ))}
              </List>
            ) : null}
            {calls.items.length > 0 ? (
              <Section title={t.dealCallsHeading}>
                <List>
                  {calls.items.map((c) => (
                    <ListItem key={c.id} icon="video" title={c.callTitle} subtitle={c.meddicSummary ?? c.status} />
                  ))}
                </List>
              </Section>
            ) : null}
          </Stack>
        )}
      </Section>
    </Card>
  )
}

type MoveKindKey = 'account' | 'lead' | 'deal'
type MoveProgress = { total: number; moved: number; failed: number; conflict: number; remaining: number }
type BridgeStatus = {
  installed: boolean
  accessGranted: boolean
  moveStarted: boolean
  lastRunAt: string | null
  complete: boolean
  hint: 'install_opencrm' | 'grant_access' | 'ready_to_move' | 'in_progress' | 'needs_attention' | 'complete'
  messages: Record<'en' | 'de' | 'pl' | 'nb', string>
  progress: Record<MoveKindKey, MoveProgress>
}
type MoveCounts = { total: number; alreadyMoved: number; toMove: number; moved: number; failed: number; conflicts: number }
type MoveResult = {
  dryRun: boolean
  counts: Record<MoveKindKey, MoveCounts>
  conflicts: Array<{ kind: MoveKindKey; oldId: string; reason: string }>
  hasMore: boolean
}

const MOVE_KINDS: readonly MoveKindKey[] = ['account', 'lead', 'deal']
const MOVE_PATHS: Record<MoveKindKey, string> = { account: '/accounts/', lead: '/leads/', deal: '/deals/' }

function moveReasonLabel(t: ReturnType<typeof useStrings>, reason: string): string {
  if (reason.startsWith('conflict')) return t.crmReasonConflict
  if (reason.startsWith('forbidden')) return t.crmReasonForbidden
  if (reason.startsWith('unmappable_stage')) return t.crmReasonStage
  const exact: Record<string, string> = {
    ambiguous_person: t.crmReasonAmbiguousPerson,
    invalid_data: t.crmReasonInvalid,
    invalid_amount: t.crmReasonAmount,
    invalid_currency: t.crmReasonCurrency,
    missing_name: t.crmReasonName,
    missing_identity: t.crmReasonIdentity,
    missing_party: t.crmReasonParty,
  }
  return exact[reason] ?? t.crmReasonOther
}

function useBridgeLanguage(): 'en' | 'de' | 'pl' | 'nb' {
  const { locale } = useShellContext()
  const lang = locale?.slice(0, 2)
  return lang === 'de' || lang === 'pl' || lang === 'nb' ? lang : 'en'
}

function useBridgeStatus() {
  return useReadAction<BridgeStatus>(app, 'crmStatus', {}, { collections: ['crm_moves', 'crmBridgeState'] })
}

function CrmBridgeBanner() {
  const t = useStrings()
  const lang = useBridgeLanguage()
  const navigate = useNavigate()
  const status = useBridgeStatus()
  const data = status.data
  if (!data || data.hint === 'complete') return null
  const tone = data.hint === 'needs_attention' ? 'warning' : 'info'
  return (
    <Banner tone={tone} title={t.crmBannerTitle}>
      <Stack>
        <Text>{data.messages[lang] ?? data.messages.en}</Text>
        {data.installed && data.accessGranted ? (
          <Button variant="secondary" onPress={() => navigate('/crm-move')}>
            {t.crmMoveOpen}
          </Button>
        ) : null}
      </Stack>
    </Banner>
  )
}

function CrmMovePage() {
  const t = useStrings()
  const lang = useBridgeLanguage()
  const me = useMe(app)
  const status = useBridgeStatus()
  const move = useAction(app, 'moveToCrm')
  const navigate = useNavigate()
  const [result, setResult] = useState<MoveResult | null>(null)
  const isAdmin = me.user?.role === 'admin'
  const data = status.data
  const kindLabel: Record<MoveKindKey, string> = { account: t.crmKindAccount, lead: t.crmKindLead, deal: t.crmKindDeal }
  const ready = Boolean(data?.installed && data.accessGranted)

  const run = (dryRun: boolean) => {
    move
      .run({ dryRun })
      .then((res) => {
        setResult(res as MoveResult)
        status.refresh()
        if (!dryRun) void notify(t.crmMoveBatchDone)
      })
      .catch(() => {
        void notify(t.crmMoveFailed)
      })
  }

  return (
    <Page title={t.crmMoveTitle} subtitle={t.crmMoveSub} icon="share">
      <Stack>
        {data ? (
          <Banner tone={data.hint === 'needs_attention' ? 'warning' : data.hint === 'complete' ? 'success' : 'info'} title={t.crmBannerTitle}>
            <Text>{data.messages[lang] ?? data.messages.en}</Text>
          </Banner>
        ) : null}
        {data && ready ? (
          <Card>
            <Section title={t.crmMoveTitle}>
              <Table
                columns={[
                  { key: 'kind', label: t.crmMoveColKind, width: 'lg' },
                  { key: 'total', label: t.crmMoveColTotal, type: 'number', align: 'end' },
                  { key: 'moved', label: t.crmMoveColMoved, type: 'number', align: 'end' },
                  { key: 'issues', label: t.crmMoveColIssues, type: 'number', align: 'end' },
                  { key: 'remaining', label: t.crmMoveColRemaining, type: 'number', align: 'end' },
                ]}
                rows={MOVE_KINDS.map((k) => ({
                  id: k,
                  kind: kindLabel[k],
                  total: data.progress[k].total,
                  moved: data.progress[k].moved,
                  issues: data.progress[k].failed + data.progress[k].conflict,
                  remaining: data.progress[k].remaining,
                }))}
              />
              <Stack>
                {data.lastRunAt ? (
                  <Text tone="muted" size="sm">{`${t.crmMoveLastRun}: ${new Date(data.lastRunAt).toLocaleString(lang)}`}</Text>
                ) : null}
                <Text tone="muted" size="sm">{t.crmMoveDaily}</Text>
              </Stack>
              {isAdmin ? (
                <Stack direction="horizontal">
                  <Button variant="secondary" loading={move.loading} onPress={() => run(true)}>
                    {t.crmMoveRunDry}
                  </Button>
                  <Button variant="primary" loading={move.loading} disabled={data.complete} onPress={() => run(false)}>
                    {t.crmMoveRun}
                  </Button>
                </Stack>
              ) : (
                <Text tone="muted">{t.crmMoveAdminOnly}</Text>
              )}
            </Section>
          </Card>
        ) : null}
        {result ? (
          <Card>
            <Section title={result.dryRun ? t.crmMoveDryRunTitle : t.crmMoveBatchDone}>
              {result.dryRun ? <Text>{t.crmMoveDryRunNote}</Text> : null}
              <Table
                columns={[
                  { key: 'kind', label: t.crmMoveColKind, width: 'lg' },
                  { key: 'value', label: result.dryRun ? t.crmMoveToMove : t.crmMoveColMoved, type: 'number', align: 'end' },
                  { key: 'issues', label: t.crmMoveColIssues, type: 'number', align: 'end' },
                ]}
                rows={MOVE_KINDS.map((k) => ({
                  id: k,
                  kind: kindLabel[k],
                  value: result.dryRun ? result.counts[k].toMove : result.counts[k].moved,
                  issues: result.counts[k].failed + result.counts[k].conflicts,
                }))}
              />
              {result.conflicts.length > 0 ? (
                <Section title={t.crmMoveConflictsTitle}>
                  <List>
                    {result.conflicts.slice(0, 50).map((c) => (
                      <ListItem
                        key={`${c.kind}:${c.oldId}`}
                        icon="edit"
                        title={moveReasonLabel(t, c.reason)}
                        subtitle={kindLabel[c.kind]}
                        onPress={() => navigate(`${MOVE_PATHS[c.kind]}${c.oldId}`)}
                      />
                    ))}
                  </List>
                </Section>
              ) : null}
            </Section>
          </Card>
        ) : null}
      </Stack>
    </Page>
  )
}

mountApp({
  pages: {
    '/': {
      title: 'Queue',
      titles: titles('queue'),
      icon: 'inbox',
      component: QueuePage,
    },
    '/deals': {
      title: 'Deals',
      titles: titles('deals'),
      icon: 'kanban',
      visitors: false,
      component: DealsPage,
    },
    '/accounts': {
      title: 'Accounts',
      titles: titles('accounts'),
      icon: 'building',
      visitors: false,
      component: AccountsAndLeadsPage,
    },
    '/guardrails': {
      title: 'Guardrails',
      titles: titles('policies'),
      icon: 'lock',
      visitors: false,
      component: GuardrailsPage,
    },
    '/crm-move': {
      title: 'OpenCRM data move',
      titles: titles('crmMoveTitle'),
      nav: false,
      visitors: false,
      component: CrmMovePage,
    },
    '/accounts/:id': {
      title: 'Account',
      nav: false,
      visitors: false,
      component: AccountDetailPage,
    },
    '/leads/:id': {
      title: 'Lead',
      nav: false,
      visitors: false,
      component: LeadDetailPage,
    },
    '/deals/:id': {
      title: 'Deal',
      nav: false,
      visitors: false,
      component: DealDetailPage,
    },
    '/rooms/:id': {
      title: 'Deal Room',
      nav: false,
      component: DealRoomDetailPage,
    },
    '/calls/:id': {
      title: 'Call',
      nav: false,
      visitors: false,
      component: CallDetailPage,
    },
  },
  surfaces: {
    'record:deal@2': DealRecordSurface,
  },
  widgets: {
    queue: QueueWidget,
  },
})
