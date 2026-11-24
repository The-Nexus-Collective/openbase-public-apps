import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Command, Dialog, EmptyState, Filter, FilterBar, Form, List, ListItem, Menu, Page, Pane, Properties, Property, RichTextField, Select, Split, Stack, Switch, Text, TextField, useNavigate, type FilterValue, type ListItemProperty, type MenuEntry, type Tone } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { INTAKE_STATUSES, type IntakeStatus, type KeyedTask, type Label, type Member, type RequestList, type Stage, type Task, type TaskList } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, priorityLevels, priorityOptions, stageOptions } from '../project'
import { TaskBody, useTask } from './task'

const STATUS_KEYS: Record<IntakeStatus, Key> = { pending: 'intakePending', snoozed: 'intakeSnoozed', declined: 'intakeDeclined', duplicate: 'intakeDuplicate' }
const STATUS_TONES: Record<IntakeStatus, Tone> = { pending: 'warning', snoozed: 'neutral', declined: 'danger', duplicate: 'neutral' }
const EMPTY_KEYS: Record<IntakeStatus, [Key, Key]> = { pending: ['noRequests', 'noRequestsText'], snoozed: ['noSnoozed', 'noSnoozedText'], declined: ['noDeclined', 'noClosedText'], duplicate: ['noDuplicates', 'noClosedText'] }
const PAGE = 50
const DAY = 86_400_000
const LABELS_SHOWN = 3

type Decision = { id: string; key: string; kind: 'accept' | 'decline' | 'snooze' | 'duplicate' | 'delete'; stage: string; until: string; of: string }
type Ask = { title: string; description: string; priority: string; assignees: string[]; labels: string[]; due: string; more: boolean }
type Range = { from?: string; to?: string }
type Filters = { priority: string; assignee: string; author: string; label: string; created: Range; updated: Range }

const NO_FILTERS: Filters = { priority: '', assignee: '', author: '', label: '', created: {}, updated: {} }
const EMPTY_ASK: Ask = { title: '', description: '', priority: '', assignees: [], labels: [], due: '', more: false }

const range = (v: FilterValue): Range => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})

function daysLeft(until: string): number {
  return Math.max(1, Math.ceil((Date.parse(`${until}T00:00:00Z`) - Date.now()) / DAY))
}

function DuplicatePicker({ space, request, value, onChange }: { space: string; request: string; value: string; onChange: (id: string) => void }) {
  const { t } = useT()
  const tasks = useReadAction<TaskList>(app, 'listTasks', { space, group: 'all', orderBy: 'updatedAt', limit: 200 }, { collections: ['tasks'] }).data?.tasks ?? []
  return <Select label={t('otherTask')} value={value} searchable placeholder={t('typeToSearch')} options={tasks.filter((x) => x.task.id !== request).map((x) => ({ value: x.task.id, label: `${x.key} ${x.task.title}` }))} onChange={onChange} />
}

export function IntakePage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const me = useMe(app).user?.id
  const id = params.id ?? ''
  const [status, setStatus] = useState<IntakeStatus>('pending')
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [order, setOrder] = useState<{ by: 'createdAt' | 'updatedAt'; asc: boolean }>({ by: 'createdAt', asc: false })
  const [limit, setLimit] = useState(PAGE)
  const [openId, setOpenId] = useState<string | null>(null)
  const [asking, setAsking] = useState<Ask | null>(null)
  const [decision, setDecision] = useState<Decision | null>(null)
  const input = {
    space: id,
    status,
    ...(filters.priority ? { priority: Number(filters.priority) } : {}),
    ...(filters.assignee ? { assignee: filters.assignee } : {}),
    ...(filters.author ? { author: filters.author } : {}),
    ...(filters.label ? { label: filters.label } : {}),
    ...(filters.created.from ? { createdFrom: filters.created.from } : {}),
    ...(filters.created.to ? { createdTo: filters.created.to } : {}),
    ...(filters.updated.from ? { updatedFrom: filters.updated.from } : {}),
    ...(filters.updated.to ? { updatedTo: filters.updated.to } : {}),
    orderBy: order.by,
    ...(order.asc ? { ascending: true } : {}),
    limit,
  }
  const data = useReadAction<RequestList>(app, 'listRequests', input, { collections: ['tasks'] })
  const stages = useCollection(app, 'stages', { where: { space: id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const roles = useCollection(app, 'members', me ? { where: { space: id, person: me }, limit: 1 } : { where: { person: '' }, limit: 1 }).items as unknown as Member[]
  const submit = useAction(app, 'submitRequest')
  const triage = useAction(app, 'triageRequest')
  const remove = useAction(app, 'deleteRequest')
  const open = useTask(openId)
  const space = data.data?.space
  const rows = data.data?.tasks ?? []
  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS)
  const locked = !space || !!space.archived
  const admin = !!me && !!space && (space.owners.includes(me) || roles.some((m) => m.role === 'admin'))
  const at = rows.findIndex((x) => x.task.id === openId)
  const step = (by: number) => {
    const next = rows[at + by]
    if (next) setOpenId(next.task.id)
  }
  const pick = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }))
    setLimit(PAGE)
  }
  const send = () => {
    if (!asking?.title.trim()) return
    const ask = asking
    void attempt(
      submit.run({
        space: id,
        title: ask.title,
        ...(ask.description.trim() ? { description: ask.description } : {}),
        ...(ask.priority ? { priority: Number(ask.priority) } : {}),
        ...(ask.assignees.length ? { assignees: ask.assignees } : {}),
        ...(ask.labels.length ? { labels: ask.labels } : {}),
        ...(ask.due ? { due: ask.due } : {}),
      }),
      t,
    ).then((ok) => ok && setAsking(ask.more ? { ...EMPTY_ASK, more: true } : null))
  }
  const decide = () => {
    if (!decision) return
    const done = (ok: boolean) => {
      if (!ok) return
      if (decision.id === openId) setOpenId(null)
      setDecision(null)
    }
    if (decision.kind === 'delete') return void attempt(remove.run({ id: decision.id }), t).then(done)
    const extra = decision.kind === 'accept' ? (decision.stage ? { stage: decision.stage } : {}) : decision.kind === 'snooze' ? { until: decision.until } : decision.kind === 'duplicate' ? { of: decision.of } : {}
    void attempt(triage.run({ id: decision.id, decision: decision.kind, ...extra }), t).then(done)
  }
  const entries = (task: Task, key: string): MenuEntry[] => {
    const open = status === 'pending' || status === 'snoozed'
    const deciding: MenuEntry[] = locked
      ? []
      : [
          ...(status !== 'duplicate' ? [{ id: 'accept', label: t('intakeAccept'), icon: 'check' as const }] : []),
          ...(open ? [{ id: 'decline', label: t('intakeDecline'), icon: 'x' as const }] : []),
          ...(status === 'snoozed' ? [{ id: 'unsnooze', label: t('intakeUnsnooze'), icon: 'restore' as const }] : status !== 'duplicate' ? [{ id: 'snooze', label: t('intakeSnooze'), icon: 'clock' as const }] : []),
          ...(status !== 'duplicate' ? [{ id: 'duplicate', label: t('intakeMarkDuplicate'), icon: 'copy' as const }] : []),
          { type: 'separator' as const },
        ]
    return [
      ...deciding,
      { id: 'link', label: t('copyLink'), icon: 'link', share: { path: `/tasks/${task.id}`, title: `${key} ${task.title}` } },
      { id: 'open', label: t('openTask'), icon: 'external' },
      ...(!locked && (admin || task.author === me) ? [{ id: 'delete', label: t('deleteRequest'), icon: 'trash' as const, tone: 'danger' as const }] : []),
    ]
  }
  const act = (task: Task, key: string, action: string) => {
    if (action === 'open') navigate(`/tasks/${task.id}`)
    else if (action === 'unsnooze') void attempt(triage.run({ id: task.id, decision: 'unsnooze' }), t)
    else if (action !== 'link') setDecision({ id: task.id, key, kind: action as Decision['kind'], stage: '', until: '', of: '' })
  }
  const chips = ({ task }: KeyedTask): ListItemProperty[] => {
    const own = (task.labels ?? []).map((l) => labels.find((x) => x.id === l)).filter((l): l is Label => !!l)
    return [
      ...(status === 'snoozed' && task.snoozedUntil ? [{ type: 'tag' as const, name: t('status'), label: t('snoozedDaysLeft', { n: daysLeft(task.snoozedUntil) }) }] : status !== 'pending' ? [{ type: 'tag' as const, name: t('status'), label: t(STATUS_KEYS[status]) }] : []),
      { type: 'date', name: t('createdOn'), date: task.createdAt },
      ...(task.priority ? [{ type: 'level' as const, name: t('priority'), level: priorityLevels(t)[String(task.priority)]! }] : []),
      ...(own.length > LABELS_SHOWN ? [{ type: 'text' as const, name: t('labels'), label: t('nLabels', { n: own.length }), icon: 'tag' }] : own.map((l) => ({ type: 'tag' as const, name: t('labels'), label: l.name, color: l.color ?? undefined }))),
    ]
  }
  if (space && !space.intake) {
    return (
      <Page width="full" bar title={t('intake')} breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }]} icon="inbox">
        <Stack gap="md" align="center">
          <EmptyState icon="inbox" title={t('intakeOff')} description={t('intakeOffText')} />
          {admin ? <Button variant="primary" icon="settings" onPress={() => navigate(`/spaces/${space.id}/settings`)}>{t('manageFeatures')}</Button> : null}
        </Stack>
      </Page>
    )
  }
  if (data.error && !data.data) {
    return (
      <Page width="full" bar title={t('intake')} icon="inbox">
        <EmptyState icon="inbox" title={t('intakeFailed')} description={data.error.message} />
      </Page>
    )
  }
  const chosen = open.data && open.data.task.id === openId ? open.data : null
  const list = (
    <Stack gap="sm">
      <FilterBar onClear={() => pick(NO_FILTERS)}>
        <Filter id="priority" label={t('priority')} value={filters.priority} options={priorityOptions(t)} onChange={(v) => pick({ priority: String(v ?? '') })} />
        <Filter id="assignee" label={t('assignees')} kind="person" value={filters.assignee} onChange={(v) => pick({ assignee: String(v ?? '') })} />
        <Filter id="author" label={t('createdBy')} kind="person" value={filters.author} onChange={(v) => pick({ author: String(v ?? '') })} />
        <Filter id="label" label={t('labels')} value={filters.label} searchable options={labels.map((l) => ({ value: l.id, label: l.name }))} onChange={(v) => pick({ label: String(v ?? '') })} />
        <Filter id="created" label={t('createdDate')} kind="date-range" value={filters.created} onChange={(v) => pick({ created: range(v) })} />
        <Filter id="updated" label={t('updatedDate')} kind="date-range" value={filters.updated} onChange={(v) => pick({ updated: range(v) })} />
      </FilterBar>
      {!data.loading && !rows.length ? (
        filtered ? (
          <EmptyState icon="search" title={t('nothingFound')} />
        ) : (
          <Stack gap="md" align="center">
            <EmptyState icon={status === 'pending' ? 'check' : 'inbox'} title={t(EMPTY_KEYS[status][0])} description={t(EMPTY_KEYS[status][1])} />
            {status === 'pending' && !locked ? <Button variant="primary" icon="add" onPress={() => setAsking(EMPTY_ASK)}>{t('sendRequest')}</Button> : null}
          </Stack>
        )
      ) : null}
      <List>
        {rows.map((row) => (
          <ListItem
            key={row.task.id}
            caption={row.key}
            title={row.task.title}
            person={row.task.author ?? undefined}
            properties={chips(row)}
            selected={row.task.id === openId}
            menu={entries(row.task, row.key)}
            onMenuSelect={(action) => act(row.task, row.key, action)}
            onPress={() => setOpenId(row.task.id)}
          />
        ))}
      </List>
      {(data.data?.total ?? 0) > rows.length ? (
        <Stack direction="horizontal" justify="center">
          <Button variant="ghost" icon="chevron-down" loading={data.loading} onPress={() => setLimit(limit + PAGE)}>
            {t('showMore')}
          </Button>
        </Stack>
      ) : null}
    </Stack>
  )
  const detail = chosen ? (
    <Stack gap="md">
      <Command label={t('previous')} shortcut="Up" group={chosen.key} disabled={at <= 0} onRun={() => step(-1)} />
      <Command label={t('next')} shortcut="Down" group={chosen.key} disabled={at < 0 || at >= rows.length - 1} onRun={() => step(1)} />
      <Stack direction="horizontal" gap="sm" align="center" wrap>
        <Badge>{chosen.key}</Badge>
        {chosen.task.intake ? <Badge tone={STATUS_TONES[status]}>{status === 'snoozed' && chosen.task.snoozedUntil ? t('snoozedDaysLeft', { n: daysLeft(chosen.task.snoozedUntil) }) : t(STATUS_KEYS[status])}</Badge> : null}
        <Stack direction="horizontal" gap="xs" align="center" grow justify="end">
          <Button size="sm" variant="ghost" icon="chevron-up" label={t('previous')} disabled={at <= 0} onPress={() => step(-1)} />
          <Button size="sm" variant="ghost" icon="chevron-down" label={t('next')} disabled={at < 0 || at >= rows.length - 1} onPress={() => step(1)} />
          {!locked && chosen.task.intake && (status === 'pending' || status === 'snoozed') ? (
            <>
              <Button size="sm" variant="primary" icon="check" onPress={() => act(chosen.task, chosen.key, 'accept')}>
                {t('intakeAccept')}
              </Button>
              <Button size="sm" variant="secondary" icon="x" onPress={() => act(chosen.task, chosen.key, 'decline')}>
                {t('intakeDecline')}
              </Button>
            </>
          ) : null}
          <Menu size="sm" variant="ghost" tooltip={t('more')} items={entries(chosen.task, chosen.key)} onSelect={(action) => act(chosen.task, chosen.key, action)} />
        </Stack>
      </Stack>
      <Text size="lg" weight="semibold">
        {chosen.task.title}
      </Text>
      <TaskBody detail={chosen} />
    </Stack>
  ) : (
    <EmptyState icon="inbox" title={t('selectRequest')} />
  )
  const counts = data.data?.counts
  return (
    <Page
      width="full"
      bar
      title={t('intake')}
      count={data.data?.total}
      icon="inbox"
      breadcrumbs={space ? [{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }] : undefined}
      views={INTAKE_STATUSES.map((s) => ({ value: s, label: t(STATUS_KEYS[s]), ...(counts ? { count: counts[s] } : {}) }))}
      view={status}
      onViewChange={(v) => {
        setStatus(v as IntakeStatus)
        setOpenId(null)
        setLimit(PAGE)
      }}
      actions={
        <>
          <Menu
            size="sm"
            icon="sort"
            label={t(order.by === 'createdAt' ? 'created' : 'updated')}
            variant="ghost"
            items={[
              { id: 'createdAt', label: t('created'), checked: order.by === 'createdAt' },
              { id: 'updatedAt', label: t('updated'), checked: order.by === 'updatedAt' },
              { type: 'separator' },
              { id: 'asc', label: t('ascending'), checked: order.asc },
              { id: 'desc', label: t('descending'), checked: !order.asc },
            ]}
            onSelect={(o) => setOrder(o === 'asc' || o === 'desc' ? { ...order, asc: o === 'asc' } : { by: o as 'createdAt' | 'updatedAt', asc: order.asc })}
          />
          {locked ? null : <Button size="sm" variant="primary" icon="add" onPress={() => setAsking(EMPTY_ASK)}>{t('sendRequest')}</Button>}
        </>
      }
    >
      <Split sizes={[40, 60]} resizable fill>
        <Pane label={t('intake')} minSize={28}>
          {list}
        </Pane>
        <Pane label={chosen?.key ?? t('intake')} minSize={35}>
          {detail}
        </Pane>
      </Split>
      <Dialog
        open={asking !== null}
        title={t('sendRequest')}
        onClose={() => setAsking(null)}
        actions={
          <>
            <Switch label={t('createMore')} checked={asking?.more ?? false} onChange={(more) => asking && setAsking({ ...asking, more })} />
            <Button onPress={() => setAsking(null)}>{t('discard')}</Button>
            <Button variant="primary" loading={submit.loading} disabled={!asking?.title.trim()} onPress={send}>
              {t('create')}
            </Button>
          </>
        }
      >
        {asking ? (
          <Form onSubmit={send}>
            <TextField label={t('title')} value={asking.title} onChange={(title) => setAsking({ ...asking, title })} autoFocus required />
            <RichTextField label={t('description')} value={asking.description} minRows={4} mentions onChange={(description) => setAsking({ ...asking, description })} />
            <Properties layout="inline">
              <Property label={t('priority')} icon="chart" type="select" value={asking.priority} options={priorityOptions(t)} onChange={(v) => setAsking({ ...asking, priority: String(v) })} />
              <Property label={t('assignees')} icon="user" type="people" value={asking.assignees} onChange={(v) => setAsking({ ...asking, assignees: Array.isArray(v) ? v : [v] })} />
              <Property label={t('labels')} icon="tag" type="multi-select" value={asking.labels} options={labels.map((l) => ({ value: l.id, label: l.name, color: l.color ?? undefined }))} onChange={(v) => setAsking({ ...asking, labels: Array.isArray(v) ? v : [v] })} />
              <Property label={t('due')} icon="calendar" type="date" value={asking.due} onChange={(v) => setAsking({ ...asking, due: String(v) })} />
            </Properties>
          </Form>
        ) : null}
      </Dialog>
      <Dialog
        open={decision !== null}
        title={decision ? (decision.kind === 'decline' ? t('declineConfirm', { key: decision.key }) : decision.kind === 'delete' ? t('deleteRequestConfirm') : t(decision.kind === 'accept' ? 'intakeAccept' : decision.kind === 'snooze' ? 'intakeSnooze' : 'intakeMarkDuplicate')) : ''}
        description={decision?.kind === 'decline' ? t('declineConfirmText') : decision?.kind === 'delete' ? t('deleteRequestConfirmText') : undefined}
        size={decision?.kind === 'decline' || decision?.kind === 'delete' ? 'sm' : 'md'}
        onClose={() => setDecision(null)}
        actions={
          <>
            <Button onPress={() => setDecision(null)}>{t('cancel')}</Button>
            <Button
              variant={decision?.kind === 'decline' || decision?.kind === 'delete' ? 'danger' : 'primary'}
              loading={triage.loading || remove.loading}
              disabled={(decision?.kind === 'snooze' && !decision.until) || (decision?.kind === 'duplicate' && !decision.of)}
              onPress={decide}
            >
              {decision?.kind === 'decline' ? t('intakeDecline') : decision?.kind === 'delete' ? t('delete') : decision?.kind === 'accept' ? t('addToSpace') : t('save')}
            </Button>
          </>
        }
      >
        {decision && (decision.kind === 'accept' || decision.kind === 'snooze' || decision.kind === 'duplicate') ? (
          <Form onSubmit={decide}>
            {decision.kind === 'accept' ? <Select label={t('stage')} value={decision.stage} options={stageOptions(stages)} placeholder={stages.find((s) => s.category === 'todo')?.name} onChange={(stage) => setDecision({ ...decision, stage })} /> : null}
            {decision.kind === 'snooze' ? <TextField label={t('intakeUntil')} type="date" min={new Date(Date.now() + DAY).toISOString().slice(0, 10)} value={decision.until} onChange={(until) => setDecision({ ...decision, until })} required /> : null}
            {decision.kind === 'duplicate' ? <DuplicatePicker space={id} request={decision.id} value={decision.of} onChange={(of) => setDecision({ ...decision, of })} /> : null}
          </Form>
        ) : null}
      </Dialog>
    </Page>
  )
}
