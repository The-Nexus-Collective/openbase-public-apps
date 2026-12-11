import { useEffect, useMemo, useState } from 'react'
import { useAction, useClient, useCollection, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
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
  Progress,
  Properties,
  Property,
  Section,
  Select,
  Stack,
  Stat,
  StateActions,
  Switch,
  Table,
  type SurfaceObject,
  Text,
  TextField,
  type Tone,
  useNavigate,
  usePath,
} from '@openbase/app-sdk/ui'
import app, { MAILBOX_PROVIDERS, SEND_WINDOW_DAYS, type UsedDossierFact } from '../openbase.app'
import { titles, useLocale, useStrings } from './i18n'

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
  return { item, loading }
}

type Strings = ReturnType<typeof useStrings>
type QueueState = keyof Strings['queueStates']
type CapState = keyof Strings['capStates']
type CapReason = keyof Strings['capReasons']
type ReplyKind = keyof Strings['replyKinds']
type Weekday = (typeof SEND_WINDOW_DAYS)[number]

type Overview = {
  autopilot: { enabled: boolean; lastRunAt: string | null; lastNote: string | null; lastReplyCheckAt: string | null }
  sentToday: number
  capacityToday: number
  remainingDailyCapacity: number
  dueNow: number
  waitingApproval: number
  activeEnrollmentsCount: number
  daysToClearQueue: number | null
  queue: { id: string; recipientName: string; recipientAddress: string; sequenceId: string; sequenceName: string; step: number; stepCount: number; state: QueueState; at: string; problem: string | null }[]
  mailboxes: {
    id: string
    address: string
    senderName: string
    status: string
    state: CapState
    reason: CapReason
    capToday: number
    targetCap: number
    rampDay: number
    sentToday: number
    bounceRate7d: number
    warmupScore: number | null
    lastError: string | null
  }[]
  replies7d: Record<Exclude<ReplyKind, 'sent'>, number>
  recentReplies: { id: string; recipientAddress: string; kind: string; excerpt: string; at: string }[]
  activeMailboxesCount: number
  warmingMailboxesCount: number
  quarantinedMailboxesCount: number
  openEscalationsCount: number
  warmSentCount: number
}

type RecordSurfaceData = {
  primaryLeadRef?: string | null
  enrollments: {
    id: string
    sequenceId: string
    sequenceName: string
    currentStep: number
    status: string
    lastSubject?: string | null
    lastProposalStatus?: string | null
    nextStepAt?: string | null
    stopReason?: string | null
    lastError?: string | null
    lastDossierFactsUsed?: UsedDossierFact[]
    lastReplyCategory?: string | null
    lastReplySentiment?: string | null
    lastReplyReason?: string | null
  }[]
  activeSequences: { id: string; name: string; stepCount: number }[]
  logs: {
    id: string
    direction: string
    kind: string
    subject?: string | null
    excerpt?: string | null
    classification?: string | null
    sentiment?: string | null
    classificationReason?: string | null
    nextStep?: string | null
    dossierFactsUsed?: UsedDossierFact[]
    createdAt: string
  }[]
  replies?: {
    id: string
    source: string
    subject?: string | null
    category?: string | null
    sentiment?: string | null
    reason?: string | null
    summary?: string | null
    nextStep?: string | null
    proposalId?: string | null
    dealId?: string | null
    createdAt: string
  }[]
}

type FormChoices = {
  markets: { value: string; label: string }[]
  messages: { value: string; label: string; market: string | null }[]
  leads: { value: string; label: string }[]
}

type BulkResult = { enrolled: number; skipped: Record<string, number>; continuing: boolean }

const OVERVIEW_COLLECTIONS = ['domains', 'mailboxes', 'sequences', 'enrollments', 'sendLog', 'escalations', 'warmMessages', 'providerConfig'] as const
const WORKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri']

/** Runs an action call and tells the person in their language when it failed. */
function useRun() {
  const t = useStrings()
  return (call: Promise<unknown>, done?: (result: unknown) => void) => {
    call.then((result) => done?.(result)).catch((err: unknown) => void notify(t.failed(err instanceof Error ? err.message : String(err))))
  }
}

function noteText(t: Strings, note: string | null | undefined): string {
  if (!note) return ''
  if (note === 'note:waiting_approval') return t.notes.waitingApproval
  if (note === 'note:no_capacity_today') return t.notes.noCapacity
  if (note === 'note:pipeline_outdated') return t.notes.pipelineOutdated
  if (note === 'note:angle_stopped') return t.notes.angleStopped
  if (note === 'note:angle_not_reviewed') return t.notes.angleNotReviewed
  if (note === 'note:basis_changed') return t.notes.basisChanged
  if (note === 'note:lead_market_missing') return t.notes.leadMarketMissing
  if (note === 'note:sequence_paused') return t.notes.sequencePaused
  if (note === 'note:briefing_unavailable') return t.notes.briefingUnavailable
  if (note === 'note:dossier_unavailable') return t.notes.dossierUnavailable
  if (note === 'note:human_review') return t.notes.humanReview
  if (note === 'note:crm_or_pipeline_missing') return t.notes.crmOrPipelineMissing
  return note
}

function runNoteText(t: Strings, raw: string | null): string {
  if (!raw) return ''
  try {
    const n = JSON.parse(raw) as { sent?: number; drafted?: number; waiting?: number; stopped?: number; failed?: number }
    return t.lastRun(t.runNote(n.sent ?? 0, n.drafted ?? 0, n.waiting ?? 0, n.stopped ?? 0, n.failed ?? 0))
  } catch {
    return ''
  }
}

function weekdayLabel(locale: string, day: Weekday): string {
  // 1 January 2024 was a Monday.
  const index = SEND_WINDOW_DAYS.indexOf(day)
  return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + index)))
}

const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`

function hoursText(t: Strings, locale: string, seq: { sendWindowStartHour?: number | null; sendWindowEndHour?: number | null; sendWindowDays?: readonly string[] | null; timeZone?: string | null }): string {
  const days = (seq.sendWindowDays?.length ? seq.sendWindowDays : WORKDAYS) as Weekday[]
  return t.hoursLine(hourLabel(seq.sendWindowStartHour ?? 8), hourLabel(seq.sendWindowEndHour ?? 18), days.map((d) => weekdayLabel(locale, d)).join(' '), seq.timeZone || 'Europe/Berlin')
}

function enrollmentState(t: Strings, e: { status: string; lastProposalStatus?: string | null }): string {
  if (e.status === 'drafted') return e.lastProposalStatus === 'approved' ? t.enrollmentStates.drafted_approved : e.lastProposalStatus === 'pending' ? t.enrollmentStates.drafted_pending : t.enrollmentStates.drafted
  const key = e.status as keyof Strings['enrollmentStates']
  return t.enrollmentStates[key] ?? e.status
}

function capTone(state: CapState): Tone {
  return state === 'full' ? 'success' : state === 'ramping' ? 'info' : state === 'slowed' ? 'warning' : state === 'stopped' ? 'danger' : 'neutral'
}

const replyTone: Record<ReplyKind, Tone> = {
  positive_reply: 'success',
  neutral_reply: 'info',
  negative_reply: 'danger',
  auto_reply: 'neutral',
  replied: 'info',
  ooo: 'neutral',
  bounced: 'danger',
  unsubscribed: 'warning',
  notification: 'neutral',
  sent: 'neutral',
}

function replyCategoryTone(category: string | null | undefined, sentiment: string | null | undefined): Tone {
  if (category === 'bounce') return 'danger'
  if (category === 'unsubscribe') return 'warning'
  if (category === 'auto_reply' || category === 'notification') return 'neutral'
  if (sentiment === 'positive') return 'success'
  if (sentiment === 'negative') return 'danger'
  return 'info'
}

function formatReplyClassification(t: Strings, category: string | null | undefined, sentiment: string | null | undefined): string {
  const cat = (t.replyCategories as Record<string, string>)[category ?? ''] ?? category ?? ''
  if (category === 'human_reply' && sentiment) {
    const sent = (t.replySentiments as Record<string, string>)[sentiment] ?? sentiment
    return `${cat} · ${sent}`
  }
  return cat
}

function useFormChoices() {
  return useReadAction<FormChoices>(app, 'formChoices', {}, { collections: [] })
}

function LeadSelect({ choices, value, onChange }: { choices: FormChoices | null; value: string; onChange: (v: string) => void }) {
  const t = useStrings()
  const leads = choices?.leads ?? []
  if (choices && leads.length === 0) {
    return (
      <Banner tone="warning" title={t.noLeads}>
        {`${t.noLeadsBody} ${t.bundleHint}`}
      </Banner>
    )
  }
  return <Select label={t.lead} value={value} placeholder={t.chooseLead} searchable={leads.length > 12} onChange={onChange} options={leads} />
}

function HoursFields({
  from,
  until,
  days,
  onFrom,
  onUntil,
  onDays,
}: {
  from: string
  until: string
  days: Weekday[]
  onFrom: (v: string) => void
  onUntil: (v: string) => void
  onDays: (d: Weekday[]) => void
}) {
  const t = useStrings()
  const locale = useLocale()
  return (
    <Stack>
      <Stack direction="horizontal">
        <Select label={t.sendsFrom} value={from} onChange={onFrom} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }))} />
        <Select label={t.sendsUntil} value={until} onChange={onUntil} options={Array.from({ length: 24 }, (_, i) => ({ value: String(i + 1), label: hourLabel(i + 1) }))} />
      </Stack>
      <Text size="sm" weight="medium">{t.sendingDays}</Text>
      <Stack direction="horizontal">
        {SEND_WINDOW_DAYS.map((d) => (
          <Checkbox
            key={d}
            label={weekdayLabel(locale, d)}
            checked={days.includes(d)}
            onChange={(on) => onDays(on ? SEND_WINDOW_DAYS.filter((x) => x === d || days.includes(x)) : days.filter((x) => x !== d))}
          />
        ))}
      </Stack>
      <Text tone="muted" size="sm">{t.hoursNote}</Text>
    </Stack>
  )
}

function PoolHealthWidget() {
  const t = useStrings()
  const snap = useReadAction<Overview>(app, 'poolOverview', {}, { collections: OVERVIEW_COLLECTIONS })
  const d = snap.data
  if (!d) return null
  return (
    <Grid columns={4}>
      <Stat label={t.sentToday} value={t.sentOfCapacity(d.sentToday, d.capacityToday)} hint={t.capacityLeft(d.remainingDailyCapacity)} />
      <Stat label={t.waitingApproval} value={String(d.waitingApproval)} hint={t.waitingApprovalHint} />
      <Stat
        label={t.replies7d}
        value={String(d.replies7d.replied + d.replies7d.positive_reply + (d.replies7d.neutral_reply ?? 0) + (d.replies7d.negative_reply ?? 0))}
        hint={t.repliesHint(d.replies7d.bounced, d.replies7d.unsubscribed)}
      />
      <Stat label={t.activeMailboxes} value={String(d.activeMailboxesCount)} hint={t.warmingHint(d.warmingMailboxesCount)} />
    </Grid>
  )
}

type MailboxOrderStage = 'quoted' | 'placing' | 'ordered' | 'setting_up' | 'ready' | 'failed' | 'unknown' | 'expired'

type MailboxOrderStatusView = {
  id: string
  status: 'quoted' | 'placing' | 'placed' | 'ready' | 'failed' | 'unknown' | 'expired'
  stage: MailboxOrderStage
  domain: string
  redirectUrl: string
  registrationYears: number
  warmupEnabled: true
  mailboxes: {
    email: string
    firstName: string
    lastName: string
    provisioned: boolean
    oauthStatus: string | null
    mailboxStatus: string | null
    appPassword: boolean
  }[]
  renewalCycle: 'monthly' | 'quarterly' | 'yearly'
  cycleMonths: 1 | 3 | 12
  currency: 'USD'
  pricing: {
    domainUsd: number
    mailboxMonthlyUsd: number
    mailboxDueNowUsd: number
    warmupMonthlyUsd: number
    warmupDueNowUsd: number
    totalDueNowUsd: number
    monthlyRecurringUsd: number
  }
  expiresAt: string
  placedAt: string | null
  inboxkitOrderId: string | null
  smtpApproved: boolean
  provisionedCount: number
  connectedCount: number
  lastCheckedAt: string | null
  error: string | null
  nextStep: string | null
}

function orderStageTone(stage: MailboxOrderStage): Tone {
  if (stage === 'ready') return 'success'
  if (stage === 'failed') return 'danger'
  if (stage === 'unknown') return 'warning'
  if (stage === 'ordered' || stage === 'setting_up' || stage === 'placing') return 'info'
  return 'neutral'
}

function MailboxOrderWidget({ order, code }: { order?: string; code?: string }) {
  const t = useStrings()
  const locale = useLocale()
  const run = useRun()
  const snap = useReadAction<MailboxOrderStatusView>(
    app,
    'mailboxOrderStatus',
    order ? { order } : null,
    { collections: ['mailboxOrders', 'mailboxes'] },
  )
  const place = useAction(app, 'placeSendingOrder')
  const d = snap.data
  if (!d) return null

  const fmtUsd = (n: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(n)
  const totalNowText = fmtUsd(d.pricing.totalDueNowUsd)
  const monthlyText = fmtUsd(d.pricing.monthlyRecurringUsd)

  return (
    <Card>
      <Stack gap="md">
        <Stack direction="horizontal" justify="between" align="center" wrap>
          <Stack gap="xs">
            <Text weight="semibold">{d.domain}</Text>
            <Text tone="muted" size="sm">{`${t.orderRedirect}: ${d.redirectUrl}`}</Text>
          </Stack>
          <Badge tone={orderStageTone(d.stage)}>{t.orderStages[d.stage]}</Badge>
        </Stack>

        <Section title={t.orderAddresses}>
          <List>
            {d.mailboxes.map((m) => (
              <ListItem
                key={m.email}
                icon="mail"
                title={m.email}
                subtitle={`${m.firstName} ${m.lastName}`}
                meta={
                  d.stage === 'quoted' || d.stage === 'expired'
                    ? undefined
                    : m.oauthStatus === 'connected'
                      ? t.orderMailboxConnected
                      : m.provisioned
                        ? t.orderMailboxWaitingSignIn
                        : t.orderMailboxPending
                }
              />
            ))}
          </List>
        </Section>

        <Stack gap="xs">
          <Stack direction="horizontal" justify="between">
            <Text>{t.orderLineDomain}</Text>
            <Text>{fmtUsd(d.pricing.domainUsd)}</Text>
          </Stack>
          <Stack direction="horizontal" justify="between">
            <Text>{t.orderLineMailboxes(d.mailboxes.length, d.cycleMonths)}</Text>
            <Text>{fmtUsd(d.pricing.mailboxDueNowUsd)}</Text>
          </Stack>
          <Stack direction="horizontal" justify="between">
            <Text>{t.orderLineWarmup(d.mailboxes.length)}</Text>
            <Text>{fmtUsd(d.pricing.warmupDueNowUsd)}</Text>
          </Stack>
          <Stack direction="horizontal" justify="between">
            <Text weight="semibold">{t.orderTotalNow}</Text>
            <Text weight="semibold">{totalNowText}</Text>
          </Stack>
          <Stack direction="horizontal" justify="between">
            <Text>{t.orderMonthlyCost}</Text>
            <Text>{t.orderMonthlyValue(monthlyText)}</Text>
          </Stack>
        </Stack>

        <Text tone="muted" size="sm">{t.orderYearlyRenewalNote}</Text>

        {d.stage === 'quoted' && order && code ? (
          <Button
            variant="primary"
            icon="check"
            loading={place.loading}
            onPress={() => {
              run(
                place.run({ order, code }).finally(() => {
                  snap.refresh()
                }),
                () => void notify(t.orderPlacedToast),
              )
            }}
          >
            {t.orderBuy(totalNowText)}
          </Button>
        ) : null}

        {d.stage === 'ordered' || d.stage === 'setting_up' ? (
          <Banner tone="info" title={t.orderProgress(d.provisionedCount, d.connectedCount, d.mailboxes.length)}>
            {d.stage === 'ordered' ? t.orderStageBody.ordered : t.orderStageBody.setting_up}
          </Banner>
        ) : null}

        {(d.stage === 'ordered' || d.stage === 'setting_up') && !d.smtpApproved ? (
          <Banner tone="warning" title={t.orderNeedsSendingApprovalTitle}>
            {t.orderNeedsSendingApprovalBody}
          </Banner>
        ) : null}

        {d.stage === 'ready' ? (
          <Banner tone="success" title={t.orderStages.ready}>
            {t.orderStageBody.ready}
          </Banner>
        ) : null}

        {d.stage === 'failed' ? (
          <Banner tone="danger" title={t.orderStages.failed}>
            {d.error ?? ''}
          </Banner>
        ) : null}

        {d.stage === 'unknown' ? (
          <Banner tone="warning" title={t.orderStages.unknown}>
            {d.error ?? t.orderStageBody.unknown}
          </Banner>
        ) : null}

        {d.stage === 'expired' ? (
          <Banner tone="neutral" title={t.orderStages.expired}>
            {t.orderStageBody.expired}
          </Banner>
        ) : null}
      </Stack>
    </Card>
  )
}

function OverviewPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const run = useRun()
  const snap = useReadAction<Overview>(app, 'poolOverview', {}, { collections: OVERVIEW_COLLECTIONS })
  const poll = useAction(app, 'pollReplies')
  const resolveEsc = useAction(app, 'resolveEscalation')
  const queueWarm = useAction(app, 'queueWarmEmail')
  const sendWarm = useAction(app, 'sendApprovedWarmEmail')
  const warmMessages = useCollection(app, 'warmMessages', {
    where: { status: { in: ['queued', 'blocked'] } },
    orderBy: { field: 'createdAt', direction: 'desc' },
    limit: 30,
  })
  const escalations = useCollection(app, 'escalations', { where: { status: 'open' }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 20 })
  const choices = useFormChoices()

  const [answeringId, setAnsweringId] = useState<string | null>(null)
  const [kbTitle, setKbTitle] = useState('')
  const [kbAnswer, setKbAnswer] = useState('')
  const [warmOpen, setWarmOpen] = useState(false)
  const [warmLeadRef, setWarmLeadRef] = useState('')
  const [warmSubject, setWarmSubject] = useState('')
  const [warmBody, setWarmBody] = useState('')

  const d = snap.data
  const replyLabel = (kind: string) => t.replyKinds[kind as ReplyKind] ?? kind

  return (
    <Page
      title={t.overview}
      subtitle={t.overviewSub}
      icon="send"
      onRefresh={snap.refresh}
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" icon="mail" onPress={() => run(poll.run({}), () => void notify(t.checkRepliesDone))}>
            {t.checkReplies}
          </Button>
          <Button
            variant="secondary"
            onPress={() => {
              choices.refresh()
              setWarmOpen(true)
            }}
          >
            {t.warmEmail}
          </Button>
          <Button variant="primary" onPress={() => navigate('/sequences')}>{t.sequences}</Button>
        </Stack>
      }
    >
      <Stack gap="lg">
        {d ? (
          d.autopilot.enabled ? (
            <Banner tone="success" title={t.autopilotOn}>
              {t.autopilotOnBody(runNoteText(t, d.autopilot.lastNote))}
            </Banner>
          ) : (
            <Banner tone="warning" title={t.autopilotOff}>
              <Stack>
                <Text>{t.autopilotOffBody}</Text>
                <Button variant="secondary" onPress={() => navigate('/settings')}>{t.openSettings}</Button>
              </Stack>
            </Banner>
          )
        ) : null}

        <Grid columns={4}>
          <Stat label={t.sentToday} value={t.sentOfCapacity(d?.sentToday ?? 0, d?.capacityToday ?? 0)} hint={t.capacityLeft(d?.remainingDailyCapacity ?? 0)} />
          <Stat label={t.dueNow} value={String(d?.dueNow ?? 0)} hint={d?.daysToClearQueue ? t.daysToClear(d.daysToClearQueue) : undefined} />
          <Stat label={t.waitingApproval} value={String(d?.waitingApproval ?? 0)} hint={t.waitingApprovalHint} tone={(d?.waitingApproval ?? 0) > 0 ? 'warning' : 'neutral'} />
          <Stat
            label={t.replies7d}
            value={String(
              (d?.replies7d.replied ?? 0) +
                (d?.replies7d.positive_reply ?? 0) +
                (d?.replies7d.neutral_reply ?? 0) +
                (d?.replies7d.negative_reply ?? 0),
            )}
            hint={t.repliesHint(d?.replies7d.bounced ?? 0, d?.replies7d.unsubscribed ?? 0)}
          />
        </Grid>

        {d && d.capacityToday > 0 ? (
          <Card>
            <Progress label={t.capacityBar} value={d.sentToday} max={d.capacityToday} tone={d.sentToday >= d.capacityToday ? 'success' : 'info'} />
          </Card>
        ) : null}

        <Section title={t.queueTitle}>
          <Table
            columns={[
              { key: 'recipient', label: t.recipient, width: 'md' },
              { key: 'sequence', label: t.sequenceCol, width: 'md' },
              { key: 'step', label: t.step, width: 'sm' },
              {
                key: 'state',
                label: t.state,
                type: 'badge',
                tones: {
                  [t.queueStates.waiting_approval]: 'warning',
                  [t.queueStates.approved]: 'success',
                  [t.queueStates.due]: 'info',
                  [t.queueStates.scheduled]: 'neutral',
                  [t.queueStates.outside_hours]: 'neutral',
                  [t.queueStates.mailbox_paused]: 'danger',
                  [t.queueStates.sequence_paused]: 'neutral',
                },
              },
              { key: 'at', label: t.when, type: 'datetime' },
              { key: 'problem', label: t.problem, width: 'lg' },
            ]}
            rows={(d?.queue ?? []).map((q) => ({
              id: q.id,
              recipient: q.recipientName || q.recipientAddress,
              sequence: q.sequenceName,
              step: t.stepOf(q.step, q.stepCount),
              state: t.queueStates[q.state],
              at: q.at,
              problem: noteText(t, q.problem),
            }))}
            onRowPress={(id) => {
              const row = d?.queue.find((q) => q.id === id)
              if (row) navigate(`/sequences/${row.sequenceId}`)
            }}
            emptyText={t.queueEmpty}
          />
        </Section>

        <Section title={t.mailboxesTitle}>
          <Table
            columns={[
              { key: 'mailbox', label: t.mailbox, width: 'lg' },
              { key: 'state', label: t.state, type: 'badge', tones: Object.fromEntries((Object.keys(t.capStates) as CapState[]).map((s) => [t.capStates[s], capTone(s)])) },
              { key: 'today', label: t.today, type: 'number' },
              { key: 'target', label: t.target, type: 'number' },
              { key: 'note', label: t.problem, width: 'md' },
              { key: 'bounces', label: t.bounceRate, type: 'number' },
              { key: 'warmup', label: t.warmup, type: 'number' },
            ]}
            rows={(d?.mailboxes ?? []).map((m) => ({
              id: m.id,
              mailbox: `${m.senderName} <${m.address}>`,
              state: t.capStates[m.state],
              today: t.ofCap(m.sentToday, m.capToday),
              target: String(m.targetCap),
              note: m.lastError ? noteText(t, m.lastError) : m.state === 'ramping' ? `${t.capReasons[m.reason]} · ${t.rampDay(m.rampDay)}` : t.capReasons[m.reason],
              bounces: `${m.bounceRate7d} %`,
              warmup: m.warmupScore == null ? '' : String(m.warmupScore),
            }))}
            onRowPress={() => navigate('/pool')}
            emptyText={t.mailboxesEmpty}
          />
        </Section>

        <Section title={t.repliesTitle}>
          <Table
            columns={[
              { key: 'recipient', label: t.recipient, width: 'md' },
              { key: 'kind', label: t.state, type: 'badge', tones: Object.fromEntries((Object.keys(replyTone) as ReplyKind[]).map((k) => [t.replyKinds[k], replyTone[k]])) },
              { key: 'excerpt', label: t.message, width: 'lg' },
              { key: 'at', label: t.when, type: 'relative' },
            ]}
            rows={(d?.recentReplies ?? []).map((r) => ({ id: r.id, recipient: r.recipientAddress, kind: replyLabel(r.kind), excerpt: r.excerpt, at: r.at }))}
            emptyText={t.repliesEmpty}
          />
        </Section>

        {warmMessages.items.length > 0 ? (
          <Section title={t.warmMessagesTitle}>
            <Table
              columns={[
                { key: 'recipient', label: t.recipient, width: 'md' },
                { key: 'subject', label: t.subject, width: 'md' },
                {
                  key: 'state',
                  label: t.state,
                  type: 'badge',
                  tones: {
                    [t.warmStates.queued_pending]: 'warning',
                    [t.warmStates.queued_approved]: 'success',
                    [t.warmStates.queued]: 'info',
                    [t.warmStates.blocked]: 'danger',
                  },
                },
                { key: 'note', label: t.problem, width: 'lg' },
              ]}
              rows={warmMessages.items.map((w) => {
                const state =
                  w.status === 'blocked'
                    ? t.warmStates.blocked
                    : w.proposalStatus === 'approved'
                      ? t.warmStates.queued_approved
                      : w.proposalStatus === 'pending'
                        ? t.warmStates.queued_pending
                        : t.warmStates.queued
                return {
                  id: w.id,
                  recipient: w.recipientName || w.recipientAddress,
                  subject: w.subject,
                  state,
                  note: noteText(t, w.blockReason),
                }
              })}
              rowActions={[{ id: 'send', label: t.warmSendNow, icon: 'send' }]}
              onRowAction={({ rowId, actionId }) => {
                if (actionId !== 'send') return
                const row = warmMessages.items.find((w) => w.id === rowId)
                if (!row) return
                if (row.status !== 'queued') {
                  void notify(t.warmBlockedNotice)
                  return
                }
                run(sendWarm.run({ warmMessage: row.id }), () => {
                  void warmMessages.refresh()
                  void notify(t.warmSendQueued)
                })
              }}
            />
          </Section>
        ) : null}

        {escalations.items.length > 0 ? (
          <Section title={t.escalationsTitle} description={t.escalationsBody}>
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
                        <TextField label={t.brainTitle} value={kbTitle} onChange={setKbTitle} required />
                        <TextField label={t.brainAnswer} multiline value={kbAnswer} onChange={setKbAnswer} required />
                        <Stack direction="horizontal">
                          <Button
                            variant="primary"
                            icon="check"
                            loading={resolveEsc.loading}
                            onPress={() =>
                              run(resolveEsc.run({ escalationId: esc.id, title: kbTitle, answer: kbAnswer }), () => {
                                setAnsweringId(null)
                                void escalations.refresh()
                                void notify(t.contributed)
                              })
                            }
                          >
                            {t.contribute}
                          </Button>
                          <Button variant="ghost" onPress={() => setAnsweringId(null)}>{t.cancel}</Button>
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
                        {t.answerTeach}
                      </Button>
                    )}
                  </Stack>
                </Card>
              ))}
            </Stack>
          </Section>
        ) : null}
      </Stack>

      <Dialog open={warmOpen} title={t.warmTitle} onClose={() => setWarmOpen(false)}>
        <Form
          onSubmit={() =>
            run(queueWarm.run({ leadRef: warmLeadRef, subject: warmSubject, body: warmBody }), () => {
              setWarmOpen(false)
              setWarmSubject('')
              setWarmBody('')
              void notify(t.warmQueued)
            })
          }
        >
          <Stack>
            <LeadSelect choices={choices.data} value={warmLeadRef} onChange={setWarmLeadRef} />
            <TextField label={t.subject} value={warmSubject} onChange={setWarmSubject} required />
            <TextField label={t.message} multiline value={warmBody} onChange={setWarmBody} required />
            <Button type="submit" variant="primary" disabled={!warmLeadRef} loading={queueWarm.loading}>{t.sendViaWorkspace}</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function SequencesPage() {
  const t = useStrings()
  const locale = useLocale()
  const navigate = useNavigate()
  const run = useRun()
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
  const [stepBriefs, setStepBriefs] = useState<string | null>(null)
  const [from, setFrom] = useState('8')
  const [until, setUntil] = useState('18')
  const [days, setDays] = useState<Weekday[]>(WORKDAYS)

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
          {t.newSequence}
        </Button>
      }
    >
      {!list.loading && list.items.length === 0 ? (
        choices.data && markets.length === 0 ? (
          <EmptyState icon="star" title={t.startWithMarket} description={`${t.startWithMarketBody} ${t.bundleHint}`} />
        ) : (
          <EmptyState icon="star" title={t.noSequences} description={t.noSequencesBody} />
        )
      ) : (
        <List>
          {list.items.map((s) => (
            <ListItem
              key={s.id}
              icon="star"
              title={s.name}
              subtitle={t.sequenceLine(s.stepCount, s.stepGapDays, hoursText(t, locale, s))}
              meta={t.sequenceStates[s.status as keyof Strings['sequenceStates']] ?? s.status}
              onPress={() => navigate(`/sequences/${s.id}`)}
            />
          ))}
        </List>
      )}

      <Dialog open={open} title={t.createSequence} onClose={() => setOpen(false)}>
        <Form
          onSubmit={() =>
            run(
              create.run({
                name,
                market,
                message: message || undefined,
                stepCount: Number(stepCount) || 3,
                stepGapDays: Number(stepGapDays) || 3,
                proposalKind,
                stepBriefs: stepBriefs ?? t.defaultBriefs,
                sendWindowStartHour: Number(from),
                sendWindowEndHour: Number(until),
                sendWindowDays: days,
              }),
              () => {
                setOpen(false)
                setName('')
                void notify(t.saved)
              },
            )
          }
        >
          <Stack>
            <TextField label={t.sequenceName} value={name} onChange={setName} required />
            {markets.length === 0 ? (
              <Banner tone="warning" title={t.noMarket}>
                {`${t.noMarketBody} ${t.bundleHint}`}
              </Banner>
            ) : (
              <>
                <Select
                  label={t.market}
                  value={market}
                  placeholder={t.chooseMarket}
                  searchable={markets.length > 12}
                  onChange={(v) => {
                    setMarket(v)
                    setMessage('')
                  }}
                  options={markets}
                />
                <Select
                  label={t.angle}
                  value={message}
                  placeholder={t.noAngle}
                  disabled={!market}
                  onChange={setMessage}
                  options={(choices.data?.messages ?? []).filter((m) => m.market === market).map((m) => ({ value: m.value, label: m.label }))}
                />
              </>
            )}
            <TextField label={t.steps} type="number" min="1" max="6" value={stepCount} onChange={setStepCount} />
            <TextField label={t.gap} type="number" min="1" max="30" value={stepGapDays} onChange={setStepGapDays} />
            <HoursFields from={from} until={until} days={days} onFrom={setFrom} onUntil={setUntil} onDays={setDays} />
            <Select
              label={t.approvalRule}
              value={proposalKind}
              onChange={setProposalKind}
              options={(Object.keys(t.approvalRules) as (keyof Strings['approvalRules'])[]).map((k) => ({ value: k, label: t.approvalRules[k] }))}
            />
            <TextField label={t.briefs} value={stepBriefs ?? t.defaultBriefs} onChange={setStepBriefs} multiline required />
            <Button type="submit" variant="primary" disabled={!market || days.length === 0 || Number(until) <= Number(from)} loading={create.loading}>
              {t.createSequence}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function SequenceDetailPage() {
  const t = useStrings()
  const locale = useLocale()
  const run = useRun()
  const path = usePath()
  const id = path.split('/').pop() ?? ''
  const { item: seq } = useRecord('sequences', id)
  const enrollments = useCollection(app, 'enrollments', { where: { sequence: id }, orderBy: { field: 'nextStepAt', direction: 'asc' }, limit: 200 })
  const draftFactsCol = useCollection(app, 'draftFacts', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 500 })
  const enrollMany = useAction<BulkResult>(app, 'enrollLeads')
  const setHours = useAction(app, 'setSendingHours')
  const draft = useAction(app, 'draftStep')
  const send = useAction(app, 'sendApprovedEmail')

  const [pickOpen, setPickOpen] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const pickable = useReadAction<{ leads: { value: string; label: string }[] }>(app, 'enrollChoices', pickOpen ? { sequence: id } : null, { collections: ['enrollments'] })
  const [hoursOpen, setHoursOpen] = useState(false)
  const [from, setFrom] = useState('8')
  const [until, setUntil] = useState('18')
  const [days, setDays] = useState<Weekday[]>(WORKDAYS)
  const [inspectId, setInspectId] = useState<string | null>(null)
  const inspected = inspectId ? enrollments.items.find((x) => x.id === inspectId) ?? null : null
  const factsByEnrollment = useMemo(() => {
    const map = new Map<string, UsedDossierFact[]>()
    for (const f of draftFactsCol.items) {
      if (!f.enrollment) continue
      const list = map.get(f.enrollment) ?? []
      list.push({ kind: f.factKind, text: f.factText, sourceUrl: f.sourceUrl ?? '' })
      map.set(f.enrollment, list)
    }
    return map
  }, [draftFactsCol.items])
  const inspectedFacts: UsedDossierFact[] = inspected ? (factsByEnrollment.get(inspected.id) ?? []) : []

  if (!seq) {
    return (
      <Page title={t.sequence} icon="star">
        <EmptyState icon="star" title={t.notFound} />
      </Page>
    )
  }

  const enrolled = (result: unknown) => {
    const r = result as BulkResult
    const skipped = Object.values(r.skipped ?? {}).reduce((a, b) => a + b, 0)
    void notify(r.continuing ? `${t.enrolledResult(r.enrolled, skipped)}. ${t.continuing}` : t.enrolledResult(r.enrolled, skipped))
  }

  return (
    <Page
      title={seq.name}
      subtitle={t.sequenceLine(seq.stepCount, seq.stepGapDays, hoursText(t, locale, seq))}
      icon="star"
      actions={
        <Stack direction="horizontal">
          <Button
            variant="secondary"
            icon="clock"
            onPress={() => {
              setFrom(String(seq.sendWindowStartHour ?? 8))
              setUntil(String(seq.sendWindowEndHour ?? 18))
              setDays(((seq.sendWindowDays?.length ? seq.sendWindowDays : WORKDAYS) as Weekday[]).slice())
              setHoursOpen(true)
            }}
          >
            {t.changeHours}
          </Button>
          <StateActions app={app} collection="sequences" record={seq} />
        </Stack>
      }
    >
      <Stack gap="lg">
        <Badge tone={seq.status === 'active' ? 'success' : 'neutral'}>{t.sequenceStates[seq.status as keyof Strings['sequenceStates']] ?? seq.status}</Badge>

        {seq.pauseReason === 'note:angle_stopped' ? (
          <Banner tone="warning" title={t.angleStoppedBannerTitle}>
            {t.angleStoppedBannerBody}
          </Banner>
        ) : null}

        <Section title={t.enrollTitle} description={t.enrollBody}>
          <Stack direction="horizontal">
            <Button variant="primary" icon="users" loading={enrollMany.loading} disabled={seq.status !== 'active'} onPress={() => run(enrollMany.run({ sequence: seq.id, wholeMarket: true }), enrolled)}>
              {t.enrollMarket}
            </Button>
            <Button
              variant="secondary"
              disabled={seq.status !== 'active'}
              onPress={() => {
                setPicked([])
                setPickOpen(true)
              }}
            >
              {t.enrollPick}
            </Button>
          </Stack>
        </Section>

        <Section title={t.peopleTitle}>
          <Table
            columns={[
              { key: 'name', label: t.recipient, width: 'md' },
              { key: 'address', label: '', type: 'subtitle' },
              { key: 'step', label: t.step, width: 'sm' },
              { key: 'state', label: t.state, width: 'md' },
              { key: 'next', label: t.nextEmail, type: 'datetime' },
              { key: 'note', label: t.problem, width: 'md' },
            ]}
            rows={enrollments.items.map((e) => {
              const factsCount = (factsByEnrollment.get(e.id) ?? []).length
              const noteParts = [
                noteText(t, e.lastError),
                e.lastReplyCategory
                  ? `${formatReplyClassification(t, e.lastReplyCategory, e.lastReplySentiment)}${e.lastReplyReason ? `: ${e.lastReplyReason}` : ''}`
                  : '',
                factsCount > 0 ? t.draftFactsCount(factsCount) : '',
              ].filter(Boolean)
              return {
                id: e.id,
                name: e.recipientName,
                address: e.recipientAddress,
                step: t.stepOf(e.currentStep, seq.stepCount),
                state: enrollmentState(t, e),
                next: e.status === 'enrolled' || e.status === 'drafted' ? (e.nextStepAt ?? null) : null,
                note: noteParts.join(' · '),
              }
            })}
            rowActions={[
              { id: 'now', label: t.nowAction, icon: 'send' },
              { id: 'inspect', label: t.draftInspect, icon: 'file' },
            ]}
            onRowAction={({ rowId, actionId }) => {
              const e = enrollments.items.find((x) => x.id === rowId)
              if (!e) return
              if (actionId === 'inspect') {
                setInspectId(e.id)
                return
              }
              if (e.status === 'enrolled') run(draft.run({ enrollment: e.id }), () => void notify(t.nowWritten))
              else if (e.status === 'drafted') run(send.run({ enrollment: e.id }), () => void notify(t.nowQueued))
            }}
            emptyText={t.peopleEmpty}
          />
        </Section>

        <CustomFields app={app} collection="sequences" record={seq} />
      </Stack>

      <Dialog open={inspected !== null} title={t.draftInspectTitle} onClose={() => setInspectId(null)}>
        {inspected ? (
          <Stack>
            {inspected.lastSubject ? <Text weight="semibold">{inspected.lastSubject}</Text> : null}
            {inspected.lastBody ? <Text size="sm">{inspected.lastBody}</Text> : null}
            <Section title={t.surfaceDossierFacts}>
              {inspectedFacts.length > 0 ? (
                <List>
                  {inspectedFacts.map((fact, idx) => (
                    <ListItem key={`${fact.sourceUrl}-${idx}`} icon="star" title={fact.text} subtitle={fact.sourceUrl} meta={fact.kind} />
                  ))}
                </List>
              ) : (
                <Text tone="muted" size="sm">{t.noDossierFactsUsed}</Text>
              )}
            </Section>
          </Stack>
        ) : null}
      </Dialog>

      <Dialog open={pickOpen} title={t.pickTitle} onClose={() => setPickOpen(false)}>
        <Stack>
          <Table
            columns={[{ key: 'label', label: t.lead, width: 'lg' }]}
            rows={(pickable.data?.leads ?? []).map((l) => ({ id: l.value, label: l.label }))}
            selectable
            selected={picked}
            onSelectionChange={setPicked}
            emptyText={t.pickEmpty}
          />
          <Button
            variant="primary"
            disabled={picked.length === 0}
            loading={enrollMany.loading}
            onPress={() =>
              run(enrollMany.run({ sequence: seq.id, leads: picked.slice(0, 200) }), (r) => {
                setPickOpen(false)
                enrolled(r)
              })
            }
          >
            {t.addPicked(picked.length)}
          </Button>
        </Stack>
      </Dialog>

      <Dialog open={hoursOpen} title={t.changeHours} onClose={() => setHoursOpen(false)}>
        <Form
          onSubmit={() =>
            run(setHours.run({ sequence: seq.id, sendWindowStartHour: Number(from), sendWindowEndHour: Number(until), sendWindowDays: days }), () => {
              setHoursOpen(false)
              void notify(t.saved)
            })
          }
        >
          <Stack>
            <HoursFields from={from} until={until} days={days} onFrom={setFrom} onUntil={setUntil} onDays={setDays} />
            <Button type="submit" variant="primary" disabled={days.length === 0 || Number(until) <= Number(from)} loading={setHours.loading}>
              {t.saved}
            </Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function PoolPage() {
  const t = useStrings()
  const run = useRun()
  const domains = useCollection(app, 'domains', { limit: 200 })
  const mailboxes = useCollection(app, 'mailboxes', { orderBy: { field: 'address', direction: 'asc' }, limit: 500 })
  const sync = useAction(app, 'syncInboxKitPool')
  const add = useAction<{ added: number; updated: number; connected: number; errors: string[] }>(app, 'addMailboxes')
  const assign = useAction(app, 'assignMailbox')
  const connect = useAction(app, 'initiateMailboxOAuth')

  const [addOpen, setAddOpen] = useState(false)
  const [list, setList] = useState('')
  const [provider, setProvider] = useState<(typeof MAILBOX_PROVIDERS)[number]>('GOOGLE')
  const [fullCap, setFullCap] = useState('30')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [tenantId, setTenantId] = useState('')
  const [signature, setSignature] = useState('')
  const [startNow, setStartNow] = useState(true)

  const [capBox, setCapBox] = useState<string | null>(null)
  const [cap, setCap] = useState('30')
  const [capSignature, setCapSignature] = useState('')
  const [connectBox, setConnectBox] = useState<string | null>(null)
  const [refreshToken, setRefreshToken] = useState('')

  const mailboxStates = t.mailboxStates as Record<string, string>
  const connections = t.connections as Record<string, string>

  return (
    <Page
      title={t.pool}
      subtitle={t.poolSub}
      icon="globe"
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" loading={sync.loading} onPress={() => run(sync.run({}), () => void notify(t.synced))}>
            {t.syncInboxKit}
          </Button>
          <Button variant="primary" icon="plus" onPress={() => setAddOpen(true)}>
            {t.addMailboxes}
          </Button>
        </Stack>
      }
    >
      <Stack gap="lg">
        <Section title={t.mailboxesTitle}>
          <Table
            columns={[
              { key: 'mailbox', label: t.mailbox, width: 'lg' },
              { key: 'status', label: t.state, type: 'badge', tones: { [t.mailboxStates.active]: 'success', [t.mailboxStates.warming]: 'info', [t.mailboxStates.paused]: 'neutral', [t.mailboxStates.quarantined]: 'danger' } },
              { key: 'connection', label: t.connection, type: 'badge', tones: { [t.connections.connected]: 'success', [t.connections.initiated]: 'warning', [t.connections.unconfigured]: 'neutral' } },
              { key: 'provider', label: t.provider, width: 'sm' },
              { key: 'cap', label: t.target, type: 'number' },
              { key: 'warmup', label: t.warmup, type: 'number' },
              { key: 'note', label: t.problem, width: 'md' },
            ]}
            rows={mailboxes.items.map((m) => ({
              id: m.id,
              mailbox: `${m.senderName} <${m.address}>`,
              status: mailboxStates[m.status] ?? m.status,
              connection: connections[m.oauthStatus] ?? m.oauthStatus,
              provider: t.providers[m.provider],
              cap: String(m.dailySendCap),
              warmup: m.warmupScore == null ? '' : String(m.warmupScore),
              note: noteText(t, m.lastError ?? m.quarantineReason ?? null),
            }))}
            rowActions={[
              { id: 'cap', label: t.capSignature, icon: 'edit' },
              { id: 'connect', label: t.connect, icon: 'link' },
            ]}
            onRowAction={({ rowId, actionId }) => {
              const m = mailboxes.items.find((x) => x.id === rowId)
              if (!m) return
              if (actionId === 'cap') {
                setCap(String(m.dailySendCap))
                setCapSignature(m.signature ?? '')
                setCapBox(m.id)
              } else {
                setClientId(m.oauthClientId ?? '')
                setRefreshToken('')
                setConnectBox(m.id)
              }
            }}
            emptyText={t.mailboxesEmpty}
          />
        </Section>

        <Section title={t.domainsTitle}>
          {domains.items.length === 0 ? (
            <EmptyState icon="globe" title={t.domainsTitle} description={t.domainsEmpty} />
          ) : (
            <List>
              {domains.items.map((d) => (
                <ListItem
                  key={d.id}
                  icon="globe"
                  title={d.hostname}
                  subtitle={t.domainLine(d.healthScore ?? null, d.spfPassed ?? null, d.dkimPassed ?? null, d.dmarcPassed ?? null)}
                  meta={(t.domainStates as Record<string, string>)[d.status] ?? d.status}
                />
              ))}
            </List>
          )}
        </Section>
      </Stack>

      <Dialog open={addOpen} title={t.addMailboxesTitle} onClose={() => setAddOpen(false)}>
        <Form
          onSubmit={() =>
            run(
              add.run({
                list,
                provider,
                dailySendCap: Number(fullCap) || undefined,
                oauthClientId: clientId || undefined,
                oauthClientSecret: clientSecret || undefined,
                oauthTenantId: tenantId || undefined,
                signature: signature || undefined,
                startSending: startNow,
              }),
              (r) => {
                const res = r as { added: number; updated: number; connected: number; errors: string[] }
                setAddOpen(false)
                setList('')
                setClientSecret('')
                void notify(res.errors.length ? `${t.addedResult(res.added, res.updated, res.connected)} · ${t.lineErrors(res.errors.length)}` : t.addedResult(res.added, res.updated, res.connected))
              },
            )
          }
        >
          <Stack>
            <Text tone="muted" size="sm">{t.addMailboxesBody}</Text>
            <TextField label={t.mailboxList} value={list} onChange={setList} multiline required placeholder="anna@send.example.com, Anna Berg, 1//0g…, 30" />
            <Select label={t.provider} value={provider} onChange={(v) => setProvider(v as (typeof MAILBOX_PROVIDERS)[number])} options={MAILBOX_PROVIDERS.map((p) => ({ value: p, label: t.providers[p] }))} />
            <TextField label={t.fullCap} type="number" min="1" max="200" value={fullCap} onChange={setFullCap} />
            <TextField label={t.clientId} value={clientId} onChange={setClientId} />
            <TextField label={t.clientSecret} type="password" value={clientSecret} onChange={setClientSecret} />
            {provider !== 'GOOGLE' ? <TextField label={t.tenantId} value={tenantId} onChange={setTenantId} /> : null}
            <TextField label={t.signature} value={signature} onChange={setSignature} multiline />
            <Switch label={t.startNow} checked={startNow} onChange={setStartNow} />
            <Button type="submit" variant="primary" disabled={!list.trim()} loading={add.loading}>{t.addMailboxes}</Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={capBox !== null} title={t.capTitle} onClose={() => setCapBox(null)}>
        <Form
          onSubmit={() => {
            if (!capBox) return
            run(assign.run({ mailbox: capBox, dailySendCap: Number(cap) || 30, signature: capSignature }), () => {
              setCapBox(null)
              void notify(t.saved)
            })
          }}
        >
          <Stack>
            <TextField label={t.capField} type="number" min="1" max="200" value={cap} onChange={setCap} required />
            <TextField label={t.signature} value={capSignature} onChange={setCapSignature} multiline />
            <Button type="submit" variant="primary" loading={assign.loading}>{t.saved}</Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={connectBox !== null} title={t.connectTitle} onClose={() => setConnectBox(null)}>
        <Form
          onSubmit={() => {
            if (!connectBox) return
            run(
              connect.run({
                mailbox: connectBox,
                oauthClientId: clientId,
                oauthClientSecret: clientSecret || undefined,
                oauthRefreshToken: refreshToken || undefined,
                oauthTenantId: tenantId || undefined,
              }),
              () => {
                setConnectBox(null)
                setClientSecret('')
                setRefreshToken('')
                void notify(t.connected)
              },
            )
          }}
        >
          <Stack>
            <TextField label={t.clientId} value={clientId} onChange={setClientId} required />
            <TextField label={t.clientSecret} type="password" value={clientSecret} onChange={setClientSecret} />
            <TextField label={t.refreshToken} type="password" value={refreshToken} onChange={setRefreshToken} />
            <TextField label={t.tenantId} value={tenantId} onChange={setTenantId} />
            <Button type="submit" variant="primary" loading={connect.loading}>{t.connectSave}</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

type InboxKitSetupView = {
  id: 'inboxkit'
  name: string
  origin: string
  baseUrl: string
  testPath: string
  authStyle: 'bearer'
  authName: null
  workspaceIdConfigured: boolean
  originRequested: boolean
  connectionGranted: boolean
  originApproved: boolean
  approval: string
  ready: boolean
  nextStep: string | null
}

type OutreachSetupStatus = {
  ready: boolean
  nextStep: string | null
  inboxkit: InboxKitSetupView
}

function SettingsPage() {
  const t = useStrings()
  const run = useRun()
  const config = useCollection(app, 'providerConfig', { limit: 1 })
  const setup = useReadAction<OutreachSetupStatus>(app, 'setupStatus', {}, { collections: ['providerConfig'] })
  const autopilot = useAction(app, 'setAutopilot')
  const configure = useAction<{ eventsHookUrl?: string; unsubscribeHookUrl?: string }>(app, 'configureInboxKit')
  const [workspaceId, setWorkspaceId] = useState('')
  const [baseUrl, setBaseUrl] = useState('https://api.inboxkit.com/v1')
  const [hooksInfo, setHooksInfo] = useState<{ eventsHookUrl?: string; unsubscribeHookUrl?: string } | null>(null)
  const enabled = config.items[0]?.autopilotEnabled === true
  const ik = setup.data?.inboxkit
  const approvalLabel =
    ik?.approval === 'approved'
      ? t.inboxkitApproved
      : ik?.approval === 'rejected'
        ? t.inboxkitRejected
        : ik?.approval === 'pending'
          ? t.inboxkitPending
          : t.inboxkitNotRequested

  return (
    <Page title={t.settings} subtitle={t.settingsSub} icon="settings">
      <Stack gap="lg">
        <Section title={t.autopilotTitle}>
          <Card>
            <Switch
              label={t.autopilotSwitch}
              description={t.autopilotHelp}
              checked={enabled}
              disabled={autopilot.loading}
              onChange={(on) => run(autopilot.run({ enabled: on }), () => void notify(t.autopilotSaved(on)))}
            />
          </Card>
        </Section>

        <Section title={t.inboxkitTitle}>
          <Stack>
            {ik ? (
              <Card>
                <Stack>
                  <Stack direction="horizontal" justify="between" align="center" wrap>
                    <Text weight="semibold">{ik.name}</Text>
                    <Badge tone={ik.ready ? 'success' : ik.connectionGranted ? 'info' : 'warning'}>
                      {ik.ready ? t.inboxkitReady : ik.connectionGranted ? t.inboxkitWaitingApproval : t.inboxkitNotConnected}
                    </Badge>
                  </Stack>
                  <Properties>
                    <Property label={t.inboxkitOriginRequested} value={ik.originRequested ? t.yesLabel : t.inboxkitNotRequested} />
                    <Property label={t.inboxkitConnectionGranted} value={ik.connectionGranted ? t.inboxkitConnected : t.inboxkitNotConnected} />
                    <Property label={t.inboxkitAdminApproval} value={approvalLabel} />
                    <Property label={t.inboxkitUrl} value={ik.baseUrl} />
                    <Property label={t.inboxkitTestPath} value={ik.testPath} />
                    <Property label={t.inboxkitAuthStyle} value={ik.authStyle} />
                  </Properties>
                  {ik.nextStep ? <Text tone="muted" size="sm">{ik.nextStep}</Text> : null}
                </Stack>
              </Card>
            ) : null}
            <Form
              onSubmit={() =>
                run(
                  configure.run({
                    ...(workspaceId.trim() ? { inboxkitWorkspaceId: workspaceId.trim() } : {}),
                    inboxkitBaseUrl: baseUrl,
                  }),
                  (res) => {
                    setHooksInfo(res as { eventsHookUrl?: string; unsubscribeHookUrl?: string })
                    setup.refresh()
                    void notify(t.saved)
                  },
                )
              }
            >
              <Stack>
                <TextField
                  label={t.inboxkitWorkspace}
                  value={workspaceId}
                  onChange={setWorkspaceId}
                  placeholder={config.items[0]?.inboxkitWorkspaceId ?? ''}
                  description={t.inboxkitWorkspaceHint}
                />
                <TextField label={t.inboxkitUrl} type="url" value={baseUrl} onChange={setBaseUrl} description={t.inboxkitKeyNote} />
                <Button type="submit" variant="primary" loading={configure.loading}>{t.inboxkitSave}</Button>
              </Stack>
            </Form>
          </Stack>
        </Section>

        {hooksInfo ? (
          <Card>
            <Stack>
              <Text weight="semibold">{t.hooksTitle}</Text>
              <Text>{`${t.eventsHook}: ${hooksInfo.eventsHookUrl ?? ''}`}</Text>
              <Text>{`${t.unsubscribeHook}: ${hooksInfo.unsubscribeHookUrl ?? ''}`}</Text>
            </Stack>
          </Card>
        ) : null}
      </Stack>
    </Page>
  )
}

function RecordOutreachSurface({ object }: { object: SurfaceObject }) {
  const t = useStrings()
  const run = useRun()
  const ref = object.ref ?? object.id
  const view = useReadAction<RecordSurfaceData>(app, 'recordEnrollmentsView', { ref }, { collections: ['enrollments', 'sequences', 'sendLog', 'inboundReceipts'] })
  const enroll = useAction(app, 'enrollLead')
  const isPerson = ref.startsWith('person@1:') || ref.startsWith('lead@2:')
  const data = view.data
  const enrollLeadRef = data?.primaryLeadRef ?? (ref.startsWith('lead@2:') ? ref : null)
  const inSequence = new Set((data?.enrollments ?? []).map((e) => e.sequenceId))
  const open = (data?.activeSequences ?? []).filter((s) => !inSequence.has(s.id))
  const draftedFacts = (data?.enrollments ?? []).flatMap((e) =>
    (e.lastDossierFactsUsed ?? []).map((fact) => ({
      sequenceName: e.sequenceName,
      subject: e.lastSubject ?? '',
      ...fact,
    })),
  )
  const replies = data?.replies ?? []

  return (
    <Stack>
      {isPerson && enrollLeadRef && open.length > 0 ? (
        <Section title={t.surfaceEnroll}>
          <Stack direction="horizontal">
            {open.map((s) => (
              <Button key={s.id} variant="secondary" onPress={() => run(enroll.run({ sequence: s.id, leadRef: enrollLeadRef }), () => void notify(t.added))}>
                {t.addTo(s.name)}
              </Button>
            ))}
          </Stack>
        </Section>
      ) : null}

      <Section title={t.surfaceEnrollments}>
        {!data?.enrollments.length ? (
          <EmptyState icon="send" title={t.surfaceEmpty} />
        ) : (
          <Table
            columns={[
              { key: 'sequence', label: t.sequenceCol, width: 'md' },
              { key: 'step', label: t.step, width: 'sm' },
              { key: 'state', label: t.state, width: 'md' },
              { key: 'next', label: t.nextEmail, type: 'datetime' },
            ]}
            rows={data.enrollments.map((e) => ({
              id: e.id,
              sequence: e.sequenceName,
              step: String(e.currentStep),
              state: enrollmentState(t, e),
              next: e.status === 'enrolled' || e.status === 'drafted' ? (e.nextStepAt ?? null) : null,
            }))}
          />
        )}
      </Section>

      {isPerson && draftedFacts.length > 0 ? (
        <Section title={t.surfaceDossierFacts}>
          <List>
            {draftedFacts.map((f, idx) => (
              <ListItem
                key={`${f.sourceUrl}-${idx}`}
                icon="star"
                title={f.text}
                subtitle={[f.sequenceName, f.subject, f.sourceUrl].filter(Boolean).join(' · ')}
                meta={f.kind}
              />
            ))}
          </List>
        </Section>
      ) : null}

      {isPerson && replies.length > 0 ? (
        <Section title={t.surfaceReplies}>
          <Stack>
            {replies.map((r) => (
              <Card key={r.id}>
                <Stack>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Badge tone={replyCategoryTone(r.category, r.sentiment)}>
                      {formatReplyClassification(t, r.category, r.sentiment)}
                    </Badge>
                    {r.nextStep ? (
                      <Badge tone="info">
                        {`${t.nextStepLabel}: ${(t.replyNextSteps as Record<string, string>)[r.nextStep] ?? r.nextStep}`}
                      </Badge>
                    ) : null}
                  </Stack>
                  {r.reason ? <Text size="sm" weight="medium">{`${t.classificationReason}: ${r.reason}`}</Text> : null}
                  {r.summary ? <Text tone="muted" size="sm">{r.summary}</Text> : null}
                </Stack>
              </Card>
            ))}
          </Stack>
        </Section>
      ) : null}

      {isPerson && (data?.logs.length ?? 0) > 0 ? (
        <Section title={t.surfaceActivity}>
          <List>
            {(data?.logs ?? []).map((l) => (
              <ListItem
                key={l.id}
                icon="mail"
                title={`${(t.directions as Record<string, string>)[l.direction] ?? l.direction} · ${t.replyKinds[l.kind as ReplyKind] ?? l.kind}`}
                subtitle={[l.subject || l.excerpt || '', l.classificationReason || ''].filter(Boolean).join(' — ')}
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
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', component: SettingsPage },
  },
  surfaces: {
    'record:person@1': RecordOutreachSurface,
    'record:organization@1': RecordOutreachSurface,
  },
  widgets: {
    poolHealth: PoolHealthWidget,
    mailboxOrder: MailboxOrderWidget,
  },
})
