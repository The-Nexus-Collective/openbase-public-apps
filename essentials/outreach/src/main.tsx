import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Card,
  Chart,
  CustomFields,
  Dialog,
  EmptyState,
  Form,
  Grid,
  List,
  ListItem,
  mountApp,
  notify,
  Page,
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
  usePath,
} from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { titles, useStrings } from './i18n'

type PoolOverviewData = {
  domainsCount: number
  readyDomainsCount: number
  activeMailboxesCount: number
  warmingMailboxesCount: number
  quarantinedMailboxesCount: number
  sentToday: number
  remainingDailyCapacity: number
  activeSequencesCount: number
  activeEnrollmentsCount: number
  totalSent: number
  totalReplied: number
  totalBounces: number
  openEscalationsCount?: number
  warmSentCount?: number
}

type RecordSurfaceData = {
  enrollments: {
    id: string
    sequenceId: string
    sequenceName: string
    recipientAddress: string
    currentStep: number
    status: string
    lastSubject?: string | null
  }[]
  activeSequences: { id: string; name: string; stepCount: number }[]
  logs: {
    id: string
    direction: string
    kind: string
    subject?: string | null
    excerpt?: string | null
    createdAt: string
  }[]
}

type FormChoices = {
  markets: { value: string; label: string }[]
  messages: { value: string; label: string; market: string | null }[]
  leads: { value: string; label: string }[]
}

const BUNDLE_HINT = 'Playbooks and Pipeline come with the OpenGTM bundle in the App Store; install it there if they are missing from your workspace.'

const APPROVAL_RULES = [
  { value: 'cold_step_1', label: 'Cold outreach to new contacts' },
  { value: 'follow_up', label: 'Follow-up to contacts who engaged' },
  { value: 'customer', label: 'Existing customers' },
]

function useFormChoices() {
  return useReadAction<FormChoices>(app, 'formChoices', {}, { collections: [] })
}

function LeadSelect({ choices, value, onChange }: { choices: FormChoices | null; value: string; onChange: (v: string) => void }) {
  const leads = choices?.leads ?? []
  if (choices && leads.length === 0) {
    return (
      <Banner tone="warning" title="No leads yet">
        {`Leads live in Pipeline: add them there or let Signals find them, then pick one here. ${BUNDLE_HINT}`}
      </Banner>
    )
  }
  return <Select label="Lead" value={value} placeholder="Choose a Pipeline lead" searchable={leads.length > 12} onChange={onChange} options={leads} />
}

function statusTone(status: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  if (status === 'active' || status === 'ready' || status === 'replied' || status === 'completed') return 'success'
  if (status === 'warming' || status === 'enrolled' || status === 'drafted') return 'info'
  if (status === 'quarantined' || status === 'stopped') return 'danger'
  return 'neutral'
}

function PoolHealthWidget() {
  const snap = useReadAction<PoolOverviewData>(app, 'poolOverview', {}, {
    collections: ['domains', 'mailboxes', 'sequences', 'enrollments', 'sendLog'],
  })
  if (!snap.data) return null
  return (
    <Grid columns={4}>
      <Stat label="Active mailboxes" value={String(snap.data.activeMailboxesCount)} hint={`${snap.data.warmingMailboxesCount} warming`} />
      <Stat label="Capacity left today" value={String(snap.data.remainingDailyCapacity)} hint={`${snap.data.sentToday} sent today`} />
      <Stat label="Replies" value={String(snap.data.totalReplied)} hint={`${snap.data.totalSent} total sent`} />
      <Stat label="Quarantined" value={String(snap.data.quarantinedMailboxesCount)} />
    </Grid>
  )
}

function OverviewPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const snap = useReadAction<PoolOverviewData>(app, 'poolOverview', {}, {
    collections: ['domains', 'mailboxes', 'sequences', 'enrollments', 'sendLog', 'escalations', 'warmMessages'],
  })
  const poll = useAction(app, 'pollReplies')
  const resolveEsc = useAction(app, 'resolveEscalation')
  const queueWarm = useAction(app, 'queueWarmEmail')
  const logs = useCollection(app, 'sendLog', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 })
  const escalations = useCollection(app, 'escalations', { where: { status: 'open' }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 20 })

  const [answeringId, setAnsweringId] = useState<string | null>(null)
  const [kbTitle, setKbTitle] = useState('')
  const [kbAnswer, setKbAnswer] = useState('')
  const [warmOpen, setWarmOpen] = useState(false)
  const choices = useFormChoices()
  const [warmLeadRef, setWarmLeadRef] = useState('')
  const [warmSubject, setWarmSubject] = useState('')
  const [warmBody, setWarmBody] = useState('')

  const d = snap.data

  return (
    <Page
      title={t.overview}
      subtitle={t.overviewSub}
      icon="send"
      onRefresh={snap.refresh}
      actions={
        <Stack direction="horizontal">
          <Button
            variant="secondary"
            icon="mail"
            onPress={() => {
              choices.refresh()
              setWarmOpen(true)
            }}
          >
            Warm email
          </Button>
          <Button
            variant="secondary"
            onPress={() => {
              void poll.run({}).then(() => {
                snap.refresh()
                void escalations.refresh()
                void notify('Polled connected inboxes')
              })
            }}
          >
            Poll replies
          </Button>
          <Button variant="primary" onPress={() => navigate('/sequences')}>Sequences</Button>
        </Stack>
      }
    >
      <Stack gap="lg">
        <Grid columns={4}>
          <Stat label="Active mailboxes" value={String(d?.activeMailboxesCount ?? 0)} hint={`${d?.readyDomainsCount ?? 0}/${d?.domainsCount ?? 0} domains ready`} />
          <Stat label="Remaining today" value={String(d?.remainingDailyCapacity ?? 0)} hint={`${d?.sentToday ?? 0} cold · ${d?.warmSentCount ?? 0} warm`} />
          <Stat label="Replies" value={String(d?.totalReplied ?? 0)} hint={`${d?.totalBounces ?? 0} bounces`} />
          <Stat label="Brain escalations" value={String(d?.openEscalationsCount ?? escalations.items.length)} tone={(escalations.items.length ?? 0) > 0 ? 'warning' : 'success'} />
        </Grid>

        {d && (d.totalSent > 0 || d.totalReplied > 0 || (d.warmSentCount ?? 0) > 0) ? (
          <Card>
            <Section title="Deliverability & Engagement Funnel">
              <Chart
                type="bar"
                height={190}
                x={['Cold Sent', 'Warm Sent', 'Replies', 'Bounces']}
                series={[
                  {
                    name: 'Messages',
                    values: [d.totalSent, d.warmSentCount ?? 0, d.totalReplied, d.totalBounces],
                    color: '#0d9488',
                  },
                ]}
              />
            </Section>
          </Card>
        ) : null}

        {escalations.items.length > 0 ? (
          <Section title="Unanswered Prospect Questions -> Contribute to Brain">
            <Stack>
              {escalations.items.map((esc) => (
                <Card key={esc.id}>
                  <Stack>
                    <Stack direction="horizontal" justify="between" align="center">
                      <Text weight="semibold">{`${esc.recipientName ?? esc.recipientAddress}: "${esc.question}"`}</Text>
                      <StateActions app={app} collection="escalations" record={esc} />
                    </Stack>
                    {esc.inboundExcerpt ? <Text tone="muted" size="sm">{esc.inboundExcerpt}</Text> : null}
                    {answeringId === esc.id ? (
                      <Stack>
                        <TextField label="Brain article title" value={kbTitle} onChange={setKbTitle} required />
                        <TextField label="Authoritative answer (saved to Brain & queued in Pipeline)" multiline value={kbAnswer} onChange={setKbAnswer} required />
                        <Stack direction="horizontal">
                          <Button
                            variant="primary"
                            icon="check"
                            loading={resolveEsc.loading}
                            onPress={() => {
                              void resolveEsc
                                .run({ escalationId: esc.id, title: kbTitle, answer: kbAnswer })
                                .then(() => {
                                  setAnsweringId(null)
                                  void escalations.refresh()
                                  snap.refresh()
                                  void notify('Saved to Brain & queued reply in Pipeline')
                                })
                            }}
                          >
                            Contribute to Brain & queue reply
                          </Button>
                          <Button variant="ghost" onPress={() => setAnsweringId(null)}>Cancel</Button>
                        </Stack>
                      </Stack>
                    ) : (
                      <Button
                        variant="secondary"
                        icon="star"
                        onPress={() => {
                          setAnsweringId(esc.id)
                          setKbTitle(esc.question.slice(0, 120))
                          setKbAnswer('')
                        }}
                      >
                        Answer & teach Brain
                      </Button>
                    )}
                  </Stack>
                </Card>
              ))}
            </Stack>
          </Section>
        ) : null}

        <Section title="Recent Outbound & Inbound Activity">
          {logs.items.length === 0 ? (
            <EmptyState icon="mail" title="No emails sent or received yet" description="Connect mailboxes under Mailbox pool, create a sequence for a Playbooks market and enroll Pipeline leads; every send and reply shows up here." />
          ) : (
            <Table
              columns={[
                { key: 'recipientAddress', label: 'Recipient', width: 'md' },
                { key: 'direction', label: 'Direction', width: 'sm' },
                { key: 'kind', label: 'Outcome', type: 'badge', tones: { positive_reply: 'success', replied: 'info', sent: 'neutral', ooo: 'neutral', bounced: 'danger', unsubscribed: 'warning' } },
                { key: 'subject', label: 'Subject / Excerpt', width: 'lg' },
              ]}
              rows={logs.items.map((l) => ({
                id: l.id,
                recipientAddress: l.recipientAddress,
                direction: l.direction,
                kind: l.kind,
                subject: l.subject || l.excerpt || '',
              }))}
            />
          )}
        </Section>
      </Stack>

      <Dialog open={warmOpen} title="Send 1:1 warm workspace email" onClose={() => setWarmOpen(false)}>
        <Form
          onSubmit={() => {
            void queueWarm
              .run({ leadRef: warmLeadRef, subject: warmSubject, body: warmBody })
              .then(() => {
                setWarmOpen(false)
                setWarmSubject('')
                setWarmBody('')
                snap.refresh()
                void notify('Warm workspace email queued')
              })
          }}
        >
          <Stack>
            <LeadSelect choices={choices.data} value={warmLeadRef} onChange={setWarmLeadRef} />
            <TextField label="Subject" value={warmSubject} onChange={setWarmSubject} required />
            <TextField label="Message" multiline value={warmBody} onChange={setWarmBody} required />
            <Button type="submit" variant="primary" disabled={!warmLeadRef} loading={queueWarm.loading}>Send via workspace mailbox</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function SequencesPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const list = useCollection(app, 'sequences', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 })
  const create = useAction(app, 'createSequence')
  const choices = useFormChoices()
  const markets = choices.data?.markets ?? []

  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [market, setMarket] = useState('')
  const [message, setMessage] = useState('')
  const [stepCount, setStepCount] = useState('3')
  const [stepGapDays, setStepGapDays] = useState('3')
  const [proposalKind, setProposalKind] = useState('cold_step_1')
  const [stepBriefs, setStepBriefs] = useState('Step 1: Short problem-led opener tied to company signal.\nStep 2: Concrete proof point.\nStep 3: Polite breakup note.')

  return (
    <Page
      title={t.sequences}
      subtitle={t.sequencesSub}
      icon="star"
      onRefresh={list.refresh}
      actions={
        <Button
          variant="primary"
          onPress={() => {
            choices.refresh()
            setOpen(true)
          }}
        >
          New sequence
        </Button>
      }
    >
      {!list.loading && list.items.length === 0 ? (
        choices.data && markets.length === 0 ? (
          <EmptyState
            icon="star"
            title="Start with a market in Playbooks"
            description={`A sequence writes to one market with one messaging angle from Playbooks, so replies and meetings count towards that angle. Create a market there first. ${BUNDLE_HINT}`}
          />
        ) : (
          <EmptyState icon="star" title="No sequences yet" description="Create a sequence for a Playbooks market, then enroll leads from Pipeline on its page." />
        )
      ) : (
        <List>
          {list.items.map((s) => (
            <ListItem
              key={s.id}
              icon="star"
              title={s.name}
              subtitle={`${s.stepCount} steps · ${s.stepGapDays}d gap · Policy: ${s.proposalKind}`}
              meta={s.status}
              onPress={() => navigate(`/sequences/${s.id}`)}
            />
          ))}
        </List>
      )}

      <Dialog open={open} title="Create sequence" onClose={() => setOpen(false)}>
        <Form
          onSubmit={() => {
            void create
              .run({
                name,
                market,
                message: message || undefined,
                stepCount: Number(stepCount) || 3,
                stepGapDays: Number(stepGapDays) || 3,
                proposalKind,
                stepBriefs,
              })
              .then(() => {
                setOpen(false)
                setName('')
                void notify(t.saved)
              })
          }}
        >
          <Stack>
            <TextField label="Sequence name" value={name} onChange={setName} required />
            {markets.length === 0 ? (
              <Banner tone="warning" title="No market yet">
                {`Create a market in Playbooks first; sequences are planned per market. ${BUNDLE_HINT}`}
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
                  options={markets}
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
            <TextField label="Steps (1-6)" value={stepCount} onChange={setStepCount} />
            <TextField label="Business days between steps" value={stepGapDays} onChange={setStepGapDays} />
            <Select label="Approval rule in Pipeline" value={proposalKind} onChange={setProposalKind} options={APPROVAL_RULES} />
            <TextField label="Step instructions" value={stepBriefs} onChange={setStepBriefs} multiline required />
            <Button type="submit" variant="primary" disabled={!market}>Create sequence</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function SequenceDetailPage() {
  const path = usePath()
  const id = path.split('/').pop() ?? ''
  const seqList = useCollection(app, 'sequences', { where: { id }, limit: 1 })
  const enrollments = useCollection(app, 'enrollments', { where: { sequence: id }, limit: 200 })
  const enroll = useAction(app, 'enrollLead')
  const draft = useAction(app, 'draftStep')
  const send = useAction(app, 'sendApprovedEmail')

  const [leadRef, setLeadRef] = useState('')
  const choices = useFormChoices()

  const seq = seqList.items[0]
  if (!seq) return <Page title="Sequence" icon="star"><EmptyState icon="star" title="Sequence not found" /></Page>

  return (
    <Page title={seq.name} subtitle={`${seq.stepCount} steps · ${seq.proposalKind}`} icon="star">
      <Stack>
        <Badge tone={statusTone(seq.status)}>{seq.status}</Badge>
        <StateActions app={app} collection="sequences" record={seq} />

        <Section title="Enroll Lead from Pipeline">
          <Form
            onSubmit={() => {
              void enroll.run({ sequence: seq.id, leadRef }).then(() => {
                setLeadRef('')
                void notify('Lead enrolled')
              })
            }}
          >
            <Stack direction="horizontal">
              <LeadSelect choices={choices.data} value={leadRef} onChange={setLeadRef} />
              <Button type="submit" variant="primary" disabled={!leadRef}>Enroll</Button>
            </Stack>
          </Form>
        </Section>

        <Section title="Enrolled Contacts">
          {enrollments.items.length === 0 ? (
            <EmptyState icon="users" title="No contacts enrolled yet" description="Pick a Pipeline lead above and enroll it; each step is drafted for that person and goes to the Pipeline approval queue before it is sent." />
          ) : (
            <Stack>
              {enrollments.items.map((e) => (
                <Card key={e.id}>
                  <Stack>
                    <Stack direction="horizontal">
                      <Text weight="semibold">{`${e.recipientName} (${e.recipientAddress})`}</Text>
                      <Badge tone={statusTone(e.status)}>{`${e.status} · step ${e.currentStep}`}</Badge>
                    </Stack>
                    {e.lastSubject ? <Text tone="muted">{`Draft: ${e.lastSubject}`}</Text> : null}
                    <Stack direction="horizontal">
                      {e.status === 'enrolled' ? (
                        <Button variant="secondary" onPress={() => void draft.run({ enrollment: e.id })}>
                          Draft 1:1 & propose to Queue
                        </Button>
                      ) : null}
                      {e.status === 'drafted' ? (
                        <Button variant="primary" onPress={() => void send.run({ enrollment: e.id })}>
                          Send approved via Gmail/Graph
                        </Button>
                      ) : null}
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </Section>

        <CustomFields app={app} collection="sequences" record={seq} />
      </Stack>
    </Page>
  )
}

function PoolPage() {
  const t = useStrings()
  const domains = useCollection(app, 'domains', { limit: 100 })
  const mailboxes = useCollection(app, 'mailboxes', { limit: 200 })
  const sync = useAction(app, 'syncInboxKitPool')
  const assign = useAction(app, 'assignMailbox')
  const initOAuth = useAction(app, 'initiateMailboxOAuth')

  const [selectedMbx, setSelectedMbx] = useState<string | null>(null)
  const [dailyCap, setDailyCap] = useState('35')
  const [signature, setSignature] = useState('')
  const [oauthBox, setOauthBox] = useState<string | null>(null)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [refreshToken, setRefreshToken] = useState('')
  const [tenantId, setTenantId] = useState('')

  return (
    <Page
      title={t.pool}
      subtitle={t.poolSub}
      icon="globe"
      actions={
        <Button
          variant="primary"
          onPress={() => {
            void sync.run({}).then(() => void notify('Synced InboxKit domains & mailboxes'))
          }}
        >
          Sync from InboxKit
        </Button>
      }
    >
      <Stack>
        <Section title="Outbound Domains (SPF / DKIM / DMARC / InfraGuard)">
          {domains.items.length === 0 ? (
            <EmptyState icon="globe" title="No outbound domains synced yet" description="Cold sequences send from separate domains so your main domain stays clean. An admin saves the InboxKit key on the InboxKit page, then Sync from InboxKit brings in its domains and mailboxes. 1:1 warm emails need none of this; they go from your workspace mailbox." />
          ) : (
            <List>
              {domains.items.map((d) => (
                <ListItem
                  key={d.id}
                  icon="globe"
                  title={`${d.hostname} (${d.provider})`}
                  subtitle={`Health ${d.healthScore ?? 0} · SPF ${d.spfPassed ? 'OK' : 'Pending'} · DKIM ${d.dkimPassed ? 'OK' : 'Pending'} · DMARC ${d.dmarcPassed ? 'OK' : 'Pending'}`}
                  meta={d.status}
                />
              ))}
            </List>
          )}
        </Section>

        <Section title="Account Manager Mailboxes">
          {mailboxes.items.length === 0 ? (
            <EmptyState icon="mail" title="No mailboxes synced yet" description="Mailboxes arrive with Sync from InboxKit; each warms up before it sends, and its daily cap rises on its own." />
          ) : (
            <Stack>
              {mailboxes.items.map((m) => (
                <Card key={m.id}>
                  <Stack>
                    <Stack direction="horizontal">
                      <Text weight="semibold">{`${m.senderName} <${m.address}>`}</Text>
                      <Badge tone={statusTone(m.status)}>{m.status}</Badge>
                      <Badge tone="neutral">{`${m.provider} · OAuth: ${m.oauthStatus}`}</Badge>
                    </Stack>
                    <Text tone="muted">{`Warmup ${m.warmupScore ?? 0} · Cap ${m.dailySendCap}/day`}</Text>
                    <Stack direction="horizontal">
                      <Button
                        variant="secondary"
                        onPress={() => {
                          setSelectedMbx(m.id)
                          setDailyCap(String(m.dailySendCap))
                          setSignature(m.signature ?? '')
                        }}
                      >
                        Cap & signature
                      </Button>
                      <Button variant="ghost" onPress={() => setOauthBox(m.id)}>
                        Connect OAuth (Path A)
                      </Button>
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </Section>
      </Stack>

      <Dialog open={selectedMbx !== null} title="Mailbox cap & signature" onClose={() => setSelectedMbx(null)}>
        <Form
          onSubmit={() => {
            if (!selectedMbx) return
            void assign.run({ mailbox: selectedMbx, dailySendCap: Number(dailyCap) || 35, signature }).then(() => {
              setSelectedMbx(null)
              void notify(t.saved)
            })
          }}
        >
          <Stack>
            <TextField label="Daily send cap (1-200)" value={dailyCap} onChange={setDailyCap} required />
            <TextField label="Plain-text signature" value={signature} onChange={setSignature} multiline />
            <Button type="submit" variant="primary">{t.saved}</Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={oauthBox !== null} title="Initiate InboxKit OAuth & Direct HTTPS Transport" onClose={() => setOauthBox(null)}>
        <Form
          onSubmit={() => {
            if (!oauthBox) return
            void initOAuth
              .run({
                mailbox: oauthBox,
                oauthClientId: clientId,
                oauthClientSecret: clientSecret || undefined,
                oauthRefreshToken: refreshToken || undefined,
                oauthTenantId: tenantId || undefined,
              })
              .then(() => {
                setOauthBox(null)
                void notify('OAuth configured')
              })
          }}
        >
          <Stack>
            <TextField label="OAuth Client ID" value={clientId} onChange={setClientId} required />
            <TextField label="OAuth Client Secret" value={clientSecret} onChange={setClientSecret} />
            <TextField label="OAuth Refresh Token (after consent)" value={refreshToken} onChange={setRefreshToken} />
            <TextField label="Microsoft Entra Tenant ID (optional)" value={tenantId} onChange={setTenantId} />
            <Button type="submit" variant="primary">Save & initiate</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function SettingsPage() {
  const t = useStrings()
  const configure = useAction(app, 'configureInboxKit')
  const [workspaceId, setWorkspaceId] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('https://api.inboxkit.com/v1')
  const [hooksInfo, setHooksInfo] = useState<{ eventsHookUrl?: string | null; unsubscribeHookUrl?: string | null } | null>(null)

  return (
    <Page title={t.settings} subtitle={t.settingsSub} icon="lock">
      <Stack>
        <Section title="InboxKit Control Plane & Approved HTTPS Origins">
          <Form
            onSubmit={() => {
              void configure
                .run({ inboxkitWorkspaceId: workspaceId, inboxkitApiKey: apiKey, inboxkitBaseUrl: baseUrl })
                .then((res) => {
                  setHooksInfo(res as { eventsHookUrl?: string; unsubscribeHookUrl?: string })
                  setApiKey('')
                  void notify(t.saved)
                })
            }}
          >
            <Stack>
              <TextField label="InboxKit Workspace ID" value={workspaceId} onChange={setWorkspaceId} required />
              <TextField label="InboxKit API Key" value={apiKey} onChange={setApiKey} required />
              <TextField label="InboxKit Base URL" value={baseUrl} onChange={setBaseUrl} />
              <Button type="submit" variant="primary">Save & request HTTPS origins</Button>
            </Stack>
          </Form>
        </Section>

        {hooksInfo ? (
          <Card>
            <Stack>
              <Text weight="semibold">Provisioned Webhook URLs</Text>
              <Text>{`InboxKit InfraGuard Webhook: ${hooksInfo.eventsHookUrl ?? ''}`}</Text>
              <Text>{`RFC-8058 Unsubscribe Webhook: ${hooksInfo.unsubscribeHookUrl ?? ''}`}</Text>
            </Stack>
          </Card>
        ) : null}
      </Stack>
    </Page>
  )
}

function RecordOutreachSurface({ object }: { object: SurfaceObject }) {
  const ref = object.ref ?? object.id
  const view = useReadAction<RecordSurfaceData>(app, 'recordEnrollmentsView', { ref }, {
    collections: ['enrollments', 'sequences', 'sendLog'],
  })
  const enroll = useAction(app, 'enrollLead')
  const draft = useAction(app, 'draftStep')
  const isLead = ref.startsWith('lead@1:')

  const data = view.data

  return (
    <Stack>
      {isLead && (data?.activeSequences.length ?? 0) > 0 ? (
        <Section title="Enroll in Sequence">
          <Stack direction="horizontal">
            {(data?.activeSequences ?? []).map((s) => (
              <Button
                key={s.id}
                variant="secondary"
                onPress={() => {
                  void enroll.run({ sequence: s.id, leadRef: ref }).then(() => view.refresh())
                }}
              >
                {`Enroll: ${s.name}`}
              </Button>
            ))}
          </Stack>
        </Section>
      ) : null}

      <Section title="Sequence Enrollments">
        {!data?.enrollments.length ? (
          <EmptyState icon="send" title="Not enrolled in any sequence" description="Enroll this lead on a sequence's page in Outreach." />
        ) : (
          <Stack>
            {data.enrollments.map((e) => (
              <Card key={e.id}>
                <Stack>
                  <Text weight="semibold">{`${e.sequenceName} · Step ${e.currentStep} (${e.status})`}</Text>
                  {e.lastSubject ? <Text tone="muted">{e.lastSubject}</Text> : null}
                  {e.status === 'enrolled' ? (
                    <Button
                      variant="primary"
                      onPress={() => {
                        void draft.run({ enrollment: e.id }).then(() => view.refresh())
                      }}
                    >
                      Draft 1:1 email
                    </Button>
                  ) : null}
                </Stack>
              </Card>
            ))}
          </Stack>
        )}
      </Section>

      {isLead && (data?.logs.length ?? 0) > 0 ? (
        <Section title="Email Thread Activity">
          <List>
            {(data?.logs ?? []).map((l) => (
              <ListItem
                key={l.id}
                icon="mail"
                title={`${l.direction} · ${l.kind}`}
                subtitle={l.subject || l.excerpt || ''}
              />
            ))}
          </List>
        </Section>
      ) : null}
    </Stack>
  )
}

mountApp({
  pages: {
    '/': { title: 'Overview', titles: titles('overview'), icon: 'send', component: OverviewPage },
    '/sequences': { title: 'Sequences', titles: titles('sequences'), icon: 'star', component: SequencesPage },
    '/sequences/:id': { title: 'Sequence', nav: false, component: SequenceDetailPage },
    '/pool': { title: 'Mailbox Pool', titles: titles('pool'), icon: 'globe', component: PoolPage },
    '/settings': { title: 'InboxKit', titles: titles('settings'), icon: 'lock', component: SettingsPage },
  },
  surfaces: {
    'record:lead@1': RecordOutreachSurface,
    'record:account@1': RecordOutreachSurface,
  },
  widgets: {
    poolHealth: PoolHealthWidget,
  },
})
