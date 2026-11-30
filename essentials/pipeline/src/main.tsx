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
} from '@openbase/app-sdk/ui'
import app, {
  DEAL_STATUSES,
  ROOM_BUYER_ROLES,
  SUPPRESSION_REASONS,
  TRUST_LEVELS,
} from '../openbase.app'

type AppAccessChoices = {
  apps: { id: string; name: string; usesPipeline: boolean }[]
  callers: string[]
  readers: string[]
  ungranted: { id: string; name: string }[]
  proposalKinds: { kind: string; channels: string[] }[]
}

const humanize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' ')

const TRUST_LABELS: Record<string, string> = {
  manual: 'Always ask me',
  veto_15m: 'Send after 15 minutes unless someone stops it',
  auto: 'Send right away',
}

const OTHER_KIND = '__other'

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
import { ACCOUNT_TIERS, BUYING_ROLES, LEAD_BASES, MESSAGE_CHANNELS } from '../shared/contracts'
import { titles, useStrings } from './i18n'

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
                const lead = leadMap.get(p.lead)
                const isEditing = editingId === p.id
                return (
                  <Card key={p.id}>
                    <Stack>
                      <Stack direction="horizontal" justify="between" align="center">
                        <Stack direction="horizontal" align="center">
                          <Badge tone="info">{p.channel}</Badge>
                          <Badge tone="neutral">{p.kind}</Badge>
                          {p.vetoDeadline ? <Badge tone="warning">15m veto window</Badge> : null}
                          <Text weight="semibold">{lead ? `${lead.name} (${lead.contactEmail})` : p.lead}</Text>
                        </Stack>
                        {lead ? (
                          <Button variant="ghost" size="sm" onPress={() => navigate(`/leads/${lead.id}`)}>
                            Inspect lead
                          </Button>
                        ) : null}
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
  const policies = useCollection(app, 'policies', { limit: 100 })
  const suppressions = useCollection(app, 'suppressions', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const integrations = useCollection(app, 'integrations', { limit: 5 })
  const savePolicy = useAction(app, 'setPolicy')
  const suppressAddress = useAction(app, 'suppressAddress')
  const saveIntegrations = useAction(app, 'grantApps')
  const [view, setView] = useState<'policies' | 'suppressions' | 'integrations'>('policies')

  const [channel, setChannel] = useState<(typeof MESSAGE_CHANNELS)[number]>('email')
  const access = useAppAccess()
  const knownKinds = access.data?.proposalKinds ?? []
  const [kindChoice, setKindChoice] = useState('')
  const [customKind, setCustomKind] = useState('')
  const kind = kindChoice === OTHER_KIND || knownKinds.length === 0 ? customKind.trim() : kindChoice
  const [callers, setCallers] = useState<string[]>([])
  const [readers, setReaders] = useState<string[]>([])
  const [trustLevel, setTrustLevel] = useState<(typeof TRUST_LEVELS)[number]>('manual')
  const [dailyCap, setDailyCap] = useState('50')

  const [supTarget, setSupTarget] = useState('')
  const [supReason, setSupReason] = useState<(typeof SUPPRESSION_REASONS)[number]>('manual')

  useEffect(() => {
    if (access.data) {
      setCallers(access.data.callers)
      setReaders(access.data.readers)
    }
  }, [access.data])

  return (
    <Page
      title={t.policies}
      subtitle={t.policiesSub}
      icon="lock"
      views={[
        { value: 'policies', label: 'Trust Policies' },
        { value: 'suppressions', label: 'Suppressions', count: suppressions.items.length },
        { value: 'integrations', label: 'App Permissions' },
      ]}
      view={view}
      onViewChange={(v) => setView(v as 'policies' | 'suppressions' | 'integrations')}
    >
      {view === 'policies' ? (
        <Stack gap="lg">
          <Card>
            <Section title="Configure Graduated Trust Policy">
              <Form
                onSubmit={() => {
                  void savePolicy.run({ channel, kind, trustLevel, dailyCap: Number(dailyCap) || 50 }).then(() => {
                    void notify(t.saved)
                    void policies.refresh()
                  })
                }}
              >
                <Stack>
                  <Grid columns={4}>
                    <Select
                      label="Channel"
                      value={channel}
                      onChange={(v) => setChannel(v as (typeof MESSAGE_CHANNELS)[number])}
                      options={MESSAGE_CHANNELS.map((c) => ({ value: c, label: humanize(c) }))}
                    />
                    {knownKinds.length > 0 ? (
                      <Select
                        label="Kind of draft"
                        value={kindChoice}
                        placeholder="Choose what the rule covers"
                        onChange={setKindChoice}
                        options={[
                          ...knownKinds.map((k) => ({ value: k.kind, label: `${humanize(k.kind)} (${k.channels.map(humanize).join(', ')})` })),
                          { value: OTHER_KIND, label: 'Another kind…' },
                        ]}
                      />
                    ) : null}
                    {knownKinds.length === 0 || kindChoice === OTHER_KIND ? (
                      <TextField label="Kind of draft" value={customKind} onChange={setCustomKind} placeholder="cold_step_1" />
                    ) : null}
                    <Select
                      label="Trust level"
                      value={trustLevel}
                      onChange={(v) => setTrustLevel(v as (typeof TRUST_LEVELS)[number])}
                      options={TRUST_LEVELS.map((tl) => ({ value: tl, label: TRUST_LABELS[tl] ?? humanize(tl) }))}
                    />
                    <TextField label="Daily cap" value={dailyCap} onChange={setDailyCap} />
                  </Grid>
                  {knownKinds.length === 0 ? (
                    <Text tone="muted" size="sm">
                      The kinds Outreach, Signals and other apps send appear here as a choice once their first draft reaches the queue.
                    </Text>
                  ) : null}
                  <Button type="submit" variant="primary" disabled={!kind} loading={savePolicy.loading}>
                    Save policy
                  </Button>
                </Stack>
              </Form>
            </Section>
          </Card>

          <Table
            columns={[
              { key: 'channel', label: 'Channel', width: 'sm' },
              { key: 'kind', label: 'Proposal kind', width: 'md' },
              { key: 'trustLevel', label: 'Trust level', type: 'badge', tones: { auto: 'success', veto_15m: 'warning', manual: 'neutral' } },
              { key: 'dailyCap', label: 'Daily cap', type: 'number', align: 'end' },
            ]}
            rows={policies.items.map((p) => ({
              id: p.id,
              channel: p.channel,
              kind: p.kind,
              trustLevel: TRUST_LABELS[p.trustLevel] ?? p.trustLevel,
              dailyCap: p.dailyCap,
            }))}
          />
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
                void saveIntegrations.run({ callers, readers }).then(() => {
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
                          label="Read in the background"
                          checked={readers.includes(a.id)}
                          onChange={(on) => setReaders((cur) => (on ? [...new Set([...cur, a.id])] : cur.filter((x) => x !== a.id)))}
                        />
                        <Checkbox
                          label="Send drafts and updates"
                          checked={callers.includes(a.id)}
                          onChange={(on) => setCallers((cur) => (on ? [...new Set([...cur, a.id])] : cur.filter((x) => x !== a.id)))}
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
  const path = usePath()
  const navigate = useNavigate()
  const accountId = path.split('/')[2] ?? ''
  const { item: account, refresh: refreshAccount } = useRecord('accounts', accountId)
  const signals = useCollection(app, 'signals', { where: { account: accountId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })
  const facts = useCollection(app, 'facts', { where: { account: accountId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })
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
                <Property label="Domain">{account.domain}</Property>
                <Property label="Tier"><Badge tone="info">{account.tier ?? 'tier_2'}</Badge></Property>
                <Property label="Status"><Badge tone="info">{account.status}</Badge></Property>
                <Property label="Industry">{account.industry ?? '—'}</Property>
                <Property label="Intent score">{String(account.intentScore ?? 0)}</Property>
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
  const path = usePath()
  const leadId = path.split('/')[2] ?? ''
  const { item: lead } = useRecord('leads', leadId)
  const touches = useCollection(app, 'touches', { where: { lead: leadId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 })
  const [tab, setTab] = useState('timeline')

  if (!lead) {
    return (
      <Page title="Lead" icon="user">
        <EmptyState icon="user" title="Lead not found" description="Return to Accounts & Leads to select a contact." />
      </Page>
    )
  }

  return (
    <Page title={lead.name} subtitle={`${lead.contactEmail} · Score ${lead.score ?? 0}`} icon="user">
      <Stack gap="lg">
        <StateActions app={app} collection="leads" record={lead} />
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'timeline', label: 'Timeline', count: touches.items.length },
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
                <Property label="Score">{`${lead.score ?? 0} (${lead.scoreReasons ?? 'initial'})`}</Property>
                <Property label="Legal basis">{lead.basis}</Property>
                <Property label="Suppression">{lead.suppressionState}</Property>
                <Property label="SLA due">{lead.responseDue ?? '—'}</Property>
                {lead.clickId ? <Property label="Attributed Click">{`${lead.clickNetwork ?? 'ads'} · ${lead.clickId}`}</Property> : null}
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
  const path = usePath()
  const navigate = useNavigate()
  const dealId = path.split('/')[2] ?? ''
  const { item: deal, refresh: refreshDeal } = useRecord('deals', dealId)
  const rooms = useCollection(app, 'dealRooms', { where: { deal: dealId }, limit: 1 })
  const calls = useCollection(app, 'calls', { where: { deal: dealId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 20 })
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
                  <Property label="Status">
                    <Badge tone={call.status === 'analyzed' ? 'success' : 'info'}>{call.status}</Badge>
                  </Property>
                  <Property label="Competitors">{call.competitorsMentioned ?? 'None surfaced'}</Property>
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
  widgets: {
    queue: QueueWidget,
  },
})
