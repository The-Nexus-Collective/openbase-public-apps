import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Button,
  Card,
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
import app, { CREATOR_CHANNELS, CREATOR_KINDS } from '../openbase.app'

const KIND_LABELS: Record<(typeof CREATOR_KINDS)[number], string> = {
  ugc_creator: 'Content creator',
  affiliate: 'Referral affiliate',
  customer_advocate: 'Customer advocate',
}

type OverviewData = {
  activeCreatorsCount: number
  advocatesCount: number
  approvedDeliverablesCount: number
  activeRightsCount: number
  totalPayoutMinor: number
}

function fmtMoney(minor: number, currency = 'USD'): string {
  return `${currency} ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
}

function CreatorPortalShell() {
  const portal = useReadAction<{
    creator: { id: string; name: string; channel: string; kind: string; referralCode: string; status: string }
    referralUrl: string
    briefs: Array<{ id: string; title: string; talkingPoints: string; prohibitedClaims?: string | null; payoutMinor: number; currency: string; status: string }>
    deliverables: Array<{ id: string; assetUrl: string; aiComplianceScore: number; disclosureCheckPassed: boolean; status: string }>
    totalEarnedMinor: number
  }>(app, 'creatorPortalView', {}, { collections: ['briefs', 'deliverables', 'payoutLedger'] })

  const submit = useAction(app, 'creatorSubmitDeliverable')
  const [briefId, setBriefId] = useState<string | null>(null)
  const [assetUrl, setAssetUrl] = useState('')
  const [captionText, setCaptionText] = useState('')

  const p = portal.data

  return (
    <Page
      title={p ? `Creator Portal · ${p.creator.name}` : 'Creator Portal'}
      subtitle="External partner workspace — review briefs, submit deliverables & track referral payouts"
      icon="star"
      onRefresh={() => portal.refresh()}
    >
      <Stack gap="lg">
        <Grid columns={3}>
          <Stat label="Referral Code" value={p?.creator.referralCode ?? '—'} hint={p?.referralUrl ?? ''} />
          <Stat label="Assigned Briefs" value={String(p?.briefs.length ?? 0)} />
          <Stat label="Earned Payouts" value={fmtMoney(p?.totalEarnedMinor ?? 0)} tone="success" />
        </Grid>

        <Section title="Assigned Briefs">
          {(p?.briefs ?? []).length === 0 ? (
            <EmptyState icon="file" title="No briefs assigned yet" description="Your partner team sends you briefs here. Each one says what to make, what to avoid and what it pays." />
          ) : (
            (p?.briefs ?? []).map((b) => (
              <Card key={b.id}>
                <Stack>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Text weight="semibold">{b.title}</Text>
                    <Badge tone={b.status === 'approved' ? 'success' : 'info'}>{b.status}</Badge>
                  </Stack>
                  <Text size="sm">{b.talkingPoints}</Text>
                  {b.prohibitedClaims ? <Text tone="muted" size="sm">{`Guardrails: ${b.prohibitedClaims}`}</Text> : null}
                  <Stack direction="horizontal" justify="between" align="center">
                    <Text size="sm" weight="semibold">{fmtMoney(b.payoutMinor, b.currency)}</Text>
                    <Button variant="primary" icon="send" onPress={() => setBriefId(b.id)}>
                      Submit Deliverable
                    </Button>
                  </Stack>
                </Stack>
              </Card>
            ))
          )}
        </Section>
      </Stack>

      <Dialog open={Boolean(briefId)} title="Submit deliverable for compliance review" onClose={() => setBriefId(null)}>
        <Form
          onSubmit={() => {
            if (!briefId) return
            void submit.run({ briefId, assetUrl, captionText }).then(() => {
              setBriefId(null)
              setAssetUrl('')
              setCaptionText('')
              portal.refresh()
              void notify('Deliverable submitted & checked')
            })
          }}
        >
          <Stack>
            <TextField label="Draft video / post URL" value={assetUrl} onChange={setAssetUrl} placeholder="https://youtube.com/watch?v=..." required />
            <TextField label="Caption & transcript (#ad required for paid briefs)" value={captionText} onChange={setCaptionText} multiline required />
            <Button type="submit" variant="primary" loading={submit.loading}>Submit deliverable</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function RosterPage() {
  const me = useMe(app)
  const navigate = useNavigate()
  const snap = useReadAction<OverviewData>(app, 'creatorsOverview', {}, {
    collections: ['creators', 'deliverables', 'payoutLedger'],
  })
  const roster = useCollection(app, 'creators', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })
  const enroll = useAction(app, 'enrollCreator')
  const createBrief = useAction(app, 'createCreatorBrief')

  const [openEnroll, setOpenEnroll] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [handle, setHandle] = useState('')
  const [channel, setChannel] = useState<(typeof CREATOR_CHANNELS)[number]>('linkedin')
  const [kind, setKind] = useState<(typeof CREATOR_KINDS)[number]>('ugc_creator')

  const [briefCreatorId, setBriefCreatorId] = useState<string | null>(null)
  const [briefTitle, setBriefTitle] = useState('')
  const [payout, setPayout] = useState('1500')

  if (me.user?.customer) {
    return <CreatorPortalShell />
  }

  const d = snap.data

  return (
    <Page
      title="Creators & Customer Advocates"
      subtitle="UGC creators, referral affiliates & closed-won customer champions"
      icon="star"
      onRefresh={() => {
        snap.refresh()
        void roster.refresh()
      }}
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" icon="check" onPress={() => navigate('/deliverables')}>
            Review Deliverables
          </Button>
          <Button variant="primary" icon="add" onPress={() => setOpenEnroll(true)}>
            Enroll Partner
          </Button>
        </Stack>
      }
    >
      <Stack gap="lg">
        <Grid columns={4}>
          <Stat label="Active Roster" value={String(d?.activeCreatorsCount ?? 0)} hint={`${d?.advocatesCount ?? 0} customer advocates`} />
          <Stat label="Approved Assets" value={String(d?.approvedDeliverablesCount ?? 0)} tone="success" />
          <Stat label="Active Usage Rights" value={String(d?.activeRightsCount ?? 0)} />
          <Stat label="Total Payouts" value={fmtMoney(d?.totalPayoutMinor ?? 0)} />
        </Grid>

        <Section title="Creator & Advocate Roster">
          {roster.items.length === 0 ? (
            <EmptyState icon="users" title="No creators or customer advocates enrolled yet" description="Enroll a creator, an affiliate or a customer champion, then send a brief. Customer champions are also suggested on their own when a Pipeline deal is won. Admins set the referral landing page and commission under Settings first." />
          ) : (
            roster.items.map((c) => (
              <Card key={c.id}>
                <Stack direction="horizontal" justify="between" align="center">
                  <Stack>
                    <Text weight="semibold">{`${c.name} · ${c.channel.toUpperCase()}`}</Text>
                    <Text tone="muted" size="sm">{`${KIND_LABELS[c.kind] ?? c.kind} · referral code ${c.referralCode}`}</Text>
                  </Stack>
                  <Stack direction="horizontal">
                    <Button variant="secondary" icon="file" onPress={() => setBriefCreatorId(c.id)}>
                      Send Brief
                    </Button>
                    <StateActions app={app} collection="creators" record={c} />
                  </Stack>
                </Stack>
              </Card>
            ))
          )}
        </Section>
      </Stack>

      <Dialog open={openEnroll} title="Enroll creator or customer advocate" onClose={() => setOpenEnroll(false)}>
        <Form
          onSubmit={() => {
            void enroll.run({ name, email, handle, channel, kind }).then(() => {
              setOpenEnroll(false)
              setName('')
              setEmail('')
              setHandle('')
              void roster.refresh()
              snap.refresh()
              void notify('Partner enrolled')
            })
          }}
        >
          <Stack>
            <TextField label="Name" value={name} onChange={setName} required />
            <TextField label="Email" value={email} onChange={setEmail} required />
            <TextField label="Social handle" value={handle} onChange={setHandle} placeholder="@alexbuilds" />
            <Select
              label="Primary channel"
              value={channel}
              onChange={(v) => setChannel(v as (typeof CREATOR_CHANNELS)[number])}
              options={CREATOR_CHANNELS.map((c) => ({ value: c, label: c.toUpperCase() }))}
            />
            <Select
              label="Partner type"
              value={kind}
              onChange={(v) => setKind(v as (typeof CREATOR_KINDS)[number])}
              options={CREATOR_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] }))}
            />
            <Button type="submit" variant="primary" loading={enroll.loading}>Enroll partner</Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={Boolean(briefCreatorId)} title="Create Brain-grounded creator brief" onClose={() => setBriefCreatorId(null)}>
        <Form
          onSubmit={() => {
            if (!briefCreatorId) return
            void createBrief
              .run({
                creatorId: briefCreatorId,
                title: briefTitle,
                payoutMinor: Math.round((Number(payout.replace(',', '.')) || 0) * 100),
              })
              .then(() => {
                setBriefCreatorId(null)
                setBriefTitle('')
                void notify('Brief assigned & creator notified')
              })
          }}
        >
          <Stack>
            <TextField label="Brief title" value={briefTitle} onChange={setBriefTitle} required />
            <TextField label="Flat fee" value={payout} onChange={setPayout} required />
            <Button type="submit" variant="primary" loading={createBrief.loading}>Assign brief</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function DeliverablesPage() {
  const briefs = useCollection(app, 'briefs', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 40 })
  const deliverables = useCollection(app, 'deliverables', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 40 })
  const review = useAction(app, 'reviewDeliverable')

  return (
    <Page
      title="Briefs & Deliverables"
      subtitle="AI #ad disclosure checks, Brain compliance scores & usage-rights windows"
      icon="check"
      onRefresh={() => {
        void briefs.refresh()
        void deliverables.refresh()
      }}
    >
      <Stack gap="lg">
        <Section title="Submitted Deliverables">
          {deliverables.items.length === 0 ? (
            <EmptyState icon="check" title="No deliverables submitted yet" description="Creators submit drafts in their portal; each one is checked for the #ad label and against the brief before you review it here." />
          ) : (
            deliverables.items.map((del) => (
              <Card key={del.id}>
                <Stack>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Text weight="semibold">{del.assetUrl}</Text>
                    <Stack direction="horizontal">
                      <Badge tone={del.disclosureCheckPassed ? 'success' : 'danger'}>
                        {del.disclosureCheckPassed ? '#ad Verified' : 'Missing #ad'}
                      </Badge>
                      <Badge tone={del.aiComplianceScore >= 75 ? 'success' : 'warning'}>
                        {`Safety ${del.aiComplianceScore}/100`}
                      </Badge>
                      <StateActions app={app} collection="deliverables" record={del} />
                    </Stack>
                  </Stack>
                  <Text size="sm">{del.captionText}</Text>
                  {del.aiReviewNotes ? <Text tone="muted" size="sm">{del.aiReviewNotes}</Text> : null}
                  {del.status === 'submitted' ? (
                    <Stack direction="horizontal">
                      <Button
                        variant="primary"
                        icon="check"
                        loading={review.loading}
                        onPress={() => {
                          void review.run({ deliverableId: del.id, decision: 'approve' }).then(() => {
                            void deliverables.refresh()
                            void briefs.refresh()
                            void notify('Deliverable approved & payout logged')
                          })
                        }}
                      >
                        Approve & Log Payout
                      </Button>
                      <Button
                        variant="secondary"
                        icon="x"
                        loading={review.loading}
                        onPress={() => {
                          void review.run({ deliverableId: del.id, decision: 'reject' }).then(() => {
                            void deliverables.refresh()
                            void briefs.refresh()
                            void notify('Revision requested')
                          })
                        }}
                      >
                        Request Revision
                      </Button>
                    </Stack>
                  ) : null}
                </Stack>
              </Card>
            ))
          )}
        </Section>

        <Section title="Active Briefs">
          {briefs.items.map((b) => (
            <Card key={b.id}>
              <Stack direction="horizontal" justify="between" align="center">
                <Stack>
                  <Text weight="semibold">{b.title}</Text>
                  <Text tone="muted" size="sm">{`${fmtMoney(b.payoutMinor, b.currency)} · ${b.rightsMonths} mo rights`}</Text>
                </Stack>
                <StateActions app={app} collection="briefs" record={b} />
              </Stack>
            </Card>
          ))}
        </Section>
      </Stack>
    </Page>
  )
}

function PayoutsPage() {
  const ledger = useCollection(app, 'payoutLedger', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })

  return (
    <Page title="Payout & Commission Ledger" subtitle="Immutable flat-fee deliverable payouts and referral UTM commissions" icon="gift">
      <Stack>
        {ledger.items.length === 0 ? (
          <EmptyState icon="gift" title="No payouts or commissions recorded yet" description="Approved deliverables and referred deals that are won in Pipeline add their fee or commission here." />
        ) : (
          <Table
            columns={[
              { key: 'kind', label: 'Type', type: 'badge', tones: { flat_fee: 'info', commission: 'success' } },
              { key: 'amount', label: 'Amount', align: 'end', width: 'md' },
              { key: 'note', label: 'Note', width: 'lg' },
            ]}
            rows={ledger.items.map((l) => ({
              id: l.id,
              kind: l.kind,
              amount: fmtMoney(l.amountMinor, l.currency),
              note: l.note ?? '—',
            }))}
          />
        )}
      </Stack>
    </Page>
  )
}

function SettingsPage() {
  const me = useMe(app)
  const cfgs = useCollection(app, 'portalConfig', { limit: 1 })
  const configure = useAction(app, 'configureCreators')
  const [referralBaseUrl, setReferralBaseUrl] = useState('https://openbase.one/try')
  const [commissionPercent, setCommissionPercent] = useState('10')

  const cfg = cfgs.items[0]

  return (
    <Page title="Portal & Referral Settings" subtitle="Referral landing page, default commission and the referral webhook" icon="settings">
      <Stack gap="lg">
        {cfg ? (
          <Card>
            <Properties>
              <Property label="Referral Base URL" type="url" value={cfg.referralBaseUrl} />
              <Property label="Default Commission" value={`${cfg.defaultCommissionBps / 100}%`} />
              <Property label="Referral Webhook" value={cfg.referralHookUrl ?? '—'} />
            </Properties>
          </Card>
        ) : null}

        {me.user?.role === 'admin' ? (
          <Card>
            <Form
              onSubmit={() => {
                void configure
                  .run({
                    referralBaseUrl,
                    defaultCommissionBps: Math.round((Number(commissionPercent.replace(',', '.')) || 10) * 100),
                  })
                  .then(() => {
                    void cfgs.refresh()
                    void notify('Referral settings updated')
                  })
              }}
            >
              <Stack>
                <TextField label="Referral landing base URL" value={referralBaseUrl} onChange={setReferralBaseUrl} required />
                <TextField label="Default referral commission (%)" value={commissionPercent} onChange={setCommissionPercent} required />
                <Button type="submit" variant="primary" loading={configure.loading}>Save & provision webhook</Button>
              </Stack>
            </Form>
          </Card>
        ) : (
          <Text tone="muted">Only workspace admins can configure referral webhook settings.</Text>
        )}
      </Stack>
    </Page>
  )
}

function AccountAdvocacySurface({ object }: { object: SurfaceObject }) {
  const view = useReadAction<{
    advocates: Array<{ id: string; name: string; channel: string; referralCode: string; status: string }>
  }>(app, 'accountAdvocacyView', { ref: object.ref }, { collections: ['creators'] })

  const items = view.data?.advocates ?? []
  return (
    <Section title="Customer Advocates & Case-Study Champions">
      {items.length === 0 ? (
        <EmptyState icon="star" title="No customer advocates enrolled for this account yet" description="When a deal for this account is won, its champion is suggested as an advocate in Creators." />
      ) : (
        <List>
          {items.map((a) => (
            <ListItem
              key={a.id}
              icon="star"
              title={a.name}
              subtitle={`Channel: ${a.channel.toUpperCase()} · UTM: ${a.referralCode}`}
              meta={a.status}
            />
          ))}
        </List>
      )}
    </Section>
  )
}

function CreatorPulseWidget() {
  const snap = useReadAction<OverviewData>(app, 'creatorsOverview', {}, { collections: ['creators', 'deliverables', 'payoutLedger'] })
  const d = snap.data
  return (
    <Card>
      <Grid columns={2}>
        <Stat label="Active Creators" value={String(d?.activeCreatorsCount ?? 0)} />
        <Stat label="Approved Assets" value={String(d?.approvedDeliverablesCount ?? 0)} />
      </Grid>
    </Card>
  )
}

mountApp({
  pages: {
    '/': { title: 'Roster', icon: 'star', component: RosterPage },
    '/deliverables': { title: 'Deliverables', icon: 'check', component: DeliverablesPage },
    '/payouts': { title: 'Payouts', icon: 'gift', component: PayoutsPage },
    '/settings': { title: 'Settings', icon: 'settings', component: SettingsPage },
  },
  surfaces: {
    'record:organization@1': AccountAdvocacySurface,
  },
  widgets: {
    creatorPulse: CreatorPulseWidget,
  },
})
