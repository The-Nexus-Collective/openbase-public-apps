import { useState, type ReactNode } from 'react'
import { useAction, useCollection, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Avatar, Badge, Banner, Button, Card, Chart, Command, Dialog, Disclosure, EmptyState, Filter, FilterBar, Form, Grid, Link, List, ListItem, Menu, Page, Progress as Bar, Properties, Property, Section, Select, Stack, Tabs, Text, TextField, Toggle, useNavigate, type FilterValue, type IconName, type ListItemProperty, type MenuEntry, type ProgressSegment, type StateGroup, type Tone } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CYCLE_STATUSES, NONE, type Category, type Cycle, type CycleDetail, type CycleList, type CycleStatus, type CycleSummary, type KeyedTask, type Label, type Member, type Progress, type ProgressStates, type Space, type Stage, type WorkspaceCycles } from '../../shared/project'
import { useT, type Key, type T } from '../i18n'
import { attempt, priorityLevels, useLastView, zoneBadge, type Filters } from '../project'
import { useScoped } from './scoped'

const STATUS_TONES: Record<CycleStatus, Tone> = { draft: 'neutral', upcoming: 'info', active: 'success', completed: 'neutral' }
const STATUS_KEYS: Record<CycleStatus, Key> = { draft: 'cycleDraft', upcoming: 'cycleUpcoming', active: 'cycleActive', completed: 'cycleCompleted' }
const STATUS_STATES: Record<CycleStatus, StateGroup> = { draft: 'backlog', upcoming: 'unstarted', active: 'started', completed: 'completed' }
const STATUS_ICONS: Record<CycleStatus, IconName> = { draft: 'edit', upcoming: 'clock', active: 'play', completed: 'check' }
const FILTER_STATUSES: CycleStatus[] = ['active', 'upcoming', 'completed', 'draft']
const percent = (p: Progress) => (p.total ? Math.round((p.done / p.total) * 100) : 0)

export const STATE_GROUPS: Array<{ group: StateGroup; state: Category; key: Key }> = [
  { group: 'completed', state: 'done', key: 'done' },
  { group: 'started', state: 'started', key: 'inProgress' },
  { group: 'unstarted', state: 'todo', key: 'todo' },
  { group: 'backlog', state: 'backlog', key: 'backlog' },
]
export const DATE_PRESETS: Array<{ id: string; key: Key }> = [
  { id: '1w', key: 'in1Week' },
  { id: '2w', key: 'in2Weeks' },
  { id: '1m', key: 'in1Month' },
  { id: '2m', key: 'in2Months' },
]
export type Range = { from?: string; to?: string }

export function presetDate(id: string): string {
  const d = new Date()
  if (id.endsWith('w')) d.setDate(d.getDate() + 7 * Number(id[0]))
  else d.setMonth(d.getMonth() + Number(id[0]))
  return d.toISOString().slice(0, 10)
}

export function inRange(day: string | null | undefined, r: Range | undefined): boolean {
  if (!r || (!r.from && !r.to)) return true
  return !!day && (!r.from || day >= r.from) && (!r.to || day <= r.to)
}

export function rangeOf(v: FilterValue | null | undefined): Range | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) && (v.from || v.to) ? { ...(v.from ? { from: v.from } : {}), ...(v.to ? { to: v.to } : {}) } : undefined
}

export function dateMenu(key: string, r: Range | undefined, t: T): MenuEntry[] {
  return [
    ...DATE_PRESETS.map((p) => ({ id: `${key}:${p.id}`, label: t(p.key), checked: !!r && r.from === presetDate(p.id) && !r.to })),
    { id: `${key}:custom`, label: t('customDates'), checked: !!r && !DATE_PRESETS.some((p) => r.from === presetDate(p.id) && !r.to) },
  ]
}

export function pickDate(r: Range | undefined, value: string): Range | undefined {
  if (value === 'custom') return r ? undefined : {}
  const from = presetDate(value)
  return r?.from === from && !r.to ? undefined : { from }
}

function dates(c: Cycle, t: T): string {
  return c.start && c.end ? `${c.start} – ${c.end}` : t('noDates')
}

function progressText(p: Progress, points: boolean, t: T): string {
  const tasks = t('doneOf', { done: p.done, total: p.total })
  return points ? `${tasks} · ${t('pointsDoneOf', { done: p.donePoints, total: p.points })}` : tasks
}

export function Description({ text }: { text?: string | null }) {
  const { t } = useT()
  const [all, setAll] = useState(false)
  if (!text) return null
  const long = text.length > 200
  return (
    <Stack gap="xs">
      <Text>{long && !all ? `${text.slice(0, 200)}…` : text}</Text>
      {long ? (
        <Button size="sm" variant="ghost" onPress={() => setAll(!all)}>
          {t(all ? 'showLess' : 'showAllText')}
        </Button>
      ) : null}
    </Stack>
  )
}

export function stateSegments(states: ProgressStates, t: ReturnType<typeof useT>['t']): ProgressSegment[] {
  return [
    { value: states.done, tone: 'success', label: `${t('done')}: ${states.done}` },
    { value: states.started, tone: 'warning', label: `${t('inProgress')}: ${states.started}` },
    { value: states.todo, tone: 'muted', label: `${t('todo')}: ${states.todo}` },
  ]
}

export function statesOf(tasks: KeyedTask[]): ProgressStates {
  const count = (state: Category) => tasks.filter((x) => x.task.state === state).length
  return { done: count('done'), started: count('started'), todo: count('todo'), backlog: count('backlog') }
}

export function GroupProgress({ tasks, onFilter }: { tasks: KeyedTask[]; onFilter?: (state: Category) => void }) {
  const { t } = useT()
  const cancelled = tasks.filter((x) => x.task.state === 'cancelled').length
  return (
    <Stack gap="xs">
      <List>
        {STATE_GROUPS.map((g) => (
          <ListItem
            key={g.group}
            title={t(g.key)}
            properties={[{ type: 'state', name: t(g.key), state: { group: g.group, label: String(tasks.filter((x) => x.task.state === g.state).length) } }]}
            onPress={onFilter ? () => onFilter(g.state) : undefined}
          />
        ))}
      </List>
      {cancelled ? <Text size="sm" tone="muted">{t('cancelledLeftOut', { n: cancelled })}</Text> : null}
    </Stack>
  )
}

type StatTab = 'priority' | 'states' | 'assignees' | 'labels'
const TAB_KEYS: Record<StatTab, Key> = { priority: 'priorityTasks', states: 'byStage', assignees: 'byAssignee', labels: 'byLabel' }
const TAB_EMPTY: Record<StatTab, Key> = { priority: 'noPriorityTasks', states: 'noStatsYet', assignees: 'noAssigneeStats', labels: 'noLabelStats' }

export function WorkStats({ tasks, space, tabs, onFilter, onTask }: { tasks: KeyedTask[]; space: string; tabs: StatTab[]; onFilter?: (patch: Partial<Filters>) => void; onTask?: (id: string) => void }) {
  const { t } = useT()
  const remembered = useLastView<{ tab: StatTab }>(`workStats:${tabs.join(',')}`)
  const [own, setOwn] = useState<StatTab | null>(null)
  const kept = own ?? remembered.saved?.tab
  const tab: StatTab = kept && tabs.includes(kept) ? kept : (tabs[0] ?? 'assignees')
  const setTab = (next: StatTab) => {
    setOwn(next)
    remembered.save({ tab: next })
  }
  const stages = useCollection(app, 'stages', { where: { space }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const counted = tasks.filter((x) => x.task.state !== 'cancelled')
  const sums = (keys: (x: KeyedTask) => string[]) => {
    const map = new Map<string, { done: number; total: number }>()
    for (const x of counted) {
      for (const k of keys(x)) {
        const row = map.get(k) ?? { done: 0, total: 0 }
        map.set(k, { done: row.done + (x.task.state === 'done' ? 1 : 0), total: row.total + 1 })
      }
    }
    return map
  }
  const byPerson = sums((x) => (x.task.assignees?.length ? x.task.assignees : ['']))
  const people = usePeople(app, { ids: [...byPerson.keys()].filter(Boolean) })
  const byLabel = sums((x) => (x.task.labels?.length ? x.task.labels : ['']))
  const byStage = sums((x) => [x.task.stage])
  const urgent = counted.filter((x) => x.task.priority >= 3 && x.task.state !== 'done').sort((a, b) => b.task.priority - a.task.priority)
  const levels = priorityLevels(t)
  const rows: Array<{ id: string; title: string; person?: string; done: number; total: number; patch: Partial<Filters> }> =
    tab === 'assignees'
      ? [...byPerson].map(([p, r]) => ({ id: p || 'none', title: p ? people.name(p) : t('noAssignee'), ...(p ? { person: p } : {}), ...r, patch: { assignee: p || NONE } }))
      : tab === 'labels'
        ? [...byLabel].map(([l, r]) => ({ id: l || 'none', title: l ? (labels.find((x) => x.id === l)?.name ?? '') : t('noLabel'), ...r, patch: l ? { label: l } : {} }))
        : tab === 'states'
          ? stages.flatMap((s) => (byStage.has(s.id) ? [{ id: s.id, title: s.name, ...byStage.get(s.id)!, patch: { stage: s.id } }] : []))
          : []
  return (
    <Stack gap="sm">
      <Tabs value={tab} tabs={tabs.map((x) => ({ value: x, label: t(TAB_KEYS[x]) }))} onChange={(v) => setTab(v as StatTab)} />
      {tab === 'priority' ? (
        urgent.length ? (
          <List>
            {urgent.map(({ task, key }) => (
              <ListItem
                key={task.id}
                caption={key}
                title={task.title}
                properties={[{ type: 'level', name: t('priority'), level: levels[String(task.priority)]! }, ...(task.due ? [{ type: 'date' as const, name: t('due'), date: task.due }] : [])] satisfies ListItemProperty[]}
                onPress={onTask ? () => onTask(task.id) : undefined}
              />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t(TAB_EMPTY.priority)}</Text>
        )
      ) : rows.length ? (
        <List>
          {rows.map((r) => (
            <ListItem key={r.id} title={r.title} person={r.person} meta={t('doneOf', { done: r.done, total: r.total })} onPress={onFilter ? () => onFilter(r.patch) : undefined} />
          ))}
        </List>
      ) : (
        <Text tone="muted">{t(TAB_EMPTY[tab])}</Text>
      )}
    </Stack>
  )
}

function Burndown({ detail }: { detail: CycleDetail }) {
  const { t } = useT()
  const { progress } = detail
  const points = detail.space.estimates === 'points' && progress.points > 0
  const [kind, setKind] = useState<'tasks' | 'points'>('points')
  const byPoints = points && kind === 'points'
  if (!detail.burndown || detail.status === 'upcoming') return <Text tone="muted">{t('noDataYet')}</Text>
  const scope = byPoints ? progress.points : progress.total
  const pending = byPoints ? progress.points - progress.donePoints : progress.total - progress.done
  return (
    <Stack gap="sm">
      <Stack direction="horizontal" justify="between" align="center" wrap>
        <Text size="sm" tone="muted">{t(byPoints ? 'pendingPoints' : 'pendingTasks', { n: pending })}</Text>
        {points ? <Select value={byPoints ? 'points' : 'tasks'} options={[{ value: 'tasks', label: t('tasksTotal') }, { value: 'points', label: t('estimates') }]} onChange={(v) => setKind(v as 'tasks' | 'points')} /> : null}
      </Stack>
      <Chart
        type="line"
        label={t('burndown')}
        x={detail.burndown.days.map((d) => d.slice(5))}
        series={[
          byPoints ? { name: t('pointsLeft'), values: detail.burndown.points } : { name: t('tasksNotDone'), values: detail.burndown.tasks },
          { name: t('idealPace'), values: detail.burndown.days.map((_, i, all) => (all.length > 1 ? Math.round(((scope * (all.length - 1 - i)) / (all.length - 1)) * 10) / 10 : scope)) },
        ]}
      />
    </Stack>
  )
}

function CycleDetails({ detail, onFilter, onTask }: { detail: CycleDetail; onFilter?: (patch: Partial<Filters>) => void; onTask?: (id: string) => void }) {
  const { t } = useT()
  const { cycle, status, progress, space } = detail
  const update = useAction(app, 'updateCycle')
  const [open, setOpen] = useState(true)
  const locked = !!space.archived || !space.cycles || status === 'completed' || !!cycle.archived
  const points = space.estimates === 'points'
  const members = [...new Set(detail.tasks.flatMap((x) => x.task.assignees ?? []))]
  const setDates = (v: string | string[]) => {
    const [start, end] = Array.isArray(v) ? v : [v, v]
    if (!start && !end) void attempt(update.run({ id: cycle.id, clear: ['dates'] }), t)
    else if (start && end) void attempt(update.run({ id: cycle.id, start, end }), t)
  }
  const label = t(STATUS_KEYS[status])
  return (
    <Stack gap="lg">
      <Description text={cycle.description} />
      <Section title={t('properties')}>
        <Properties>
          <Property label={t('dates')} type="date" range value={[cycle.start ?? '', cycle.end ?? '']} readOnly={locked} onChange={setDates} />
          <Property label={t('status')} type="badge" value={label} tones={{ [label]: STATUS_TONES[status] }} />
          <Property label={t('modLead')} type="person" value={cycle.createdBy ?? ''} readOnly />
          <Property label={t('cycleMembers')} type="people" value={members} readOnly />
          {zoneBadge(space.timezone) ? <Property label={t('spaceTimezone')} icon="globe" value={`${space.timezone} · ${zoneBadge(space.timezone)}`} readOnly /> : null}
          <Property label={t('tasksTotal')} value={t('doneOf', { done: progress.done, total: progress.total })} readOnly />
          {points ? <Property label={t('pointsDone')} value={t('doneOf', { done: progress.donePoints, total: progress.points })} readOnly /> : null}
        </Properties>
      </Section>
      <Disclosure title={t('progress')} open={open} onToggle={setOpen}>
        <Stack gap="md">
          <Bar value={points && progress.points ? progress.donePoints : progress.done} max={(points && progress.points ? progress.points : progress.total) || 1} label={progressText(progress, points, t)} tone="success" segments={points && progress.points ? undefined : stateSegments(progress.byState, t)} />
          <Burndown detail={detail} />
          <GroupProgress tasks={detail.tasks} onFilter={onFilter ? (state) => onFilter({ state: [state] }) : undefined} />
        </Stack>
      </Disclosure>
      <WorkStats tasks={detail.tasks} space={space.id} tabs={['states', 'assignees', 'labels']} onFilter={onFilter} onTask={onTask} />
    </Stack>
  )
}

function CyclePeek({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const detail = useReadAction<CycleDetail>(app, 'cycleDetail', id ? { id } : null, { collections: ['cycles', 'tasks', 'spaces'] })
  const data = id ? detail.data : undefined
  return (
    <Dialog
      open={id !== null}
      side="right"
      size="lg"
      modal={false}
      title={data?.cycle.name ?? ''}
      header={data ? <Badge tone={STATUS_TONES[data.status]}>{t(STATUS_KEYS[data.status])}</Badge> : null}
      toolbar={id ? <Button size="sm" variant="ghost" icon="external" label={t('openPage')} onPress={() => navigate(`/cycles/${id}`)} /> : null}
      onClose={onClose}
    >
      {data ? <CycleDetails detail={data} onTask={(task) => navigate(`/tasks/${task}`)} /> : null}
    </Dialog>
  )
}

type Draft = { space: string; name: string; description: string; start: string; end: string }

function CycleForm({ draft, spaces, onChange, onSubmit }: { draft: Draft; spaces?: Space[]; onChange: (d: Draft) => void; onSubmit: () => void }) {
  const { t } = useT()
  return (
    <Form onSubmit={onSubmit}>
      {spaces?.length ? <Select label={t('space')} value={draft.space} options={spaces.map((s) => ({ value: s.id, label: s.name, icon: s.icon ?? 'folder' }))} onChange={(space) => onChange({ ...draft, space })} /> : null}
      <TextField label={t('name')} value={draft.name} onChange={(name) => onChange({ ...draft, name })} placeholder={t('cycleNameExample')} required autoFocus />
      <Stack direction="horizontal" gap="sm" wrap>
        <TextField label={t('startDate')} type="date" value={draft.start} onChange={(start) => onChange({ ...draft, start })} />
        <TextField label={t('endDate')} type="date" value={draft.end} onChange={(end) => onChange({ ...draft, end })} />
      </Stack>
      <Text tone="muted">{t('cycleDatesText')}</Text>
      <TextField label={t('description')} value={draft.description} onChange={(description) => onChange({ ...draft, description })} multiline />
    </Form>
  )
}

type Act = { kind: 'archive' | 'delete' | 'transfer'; c: CycleSummary }

function useCycleActions({ all, locked, onPeek, onGone }: { all: CycleSummary[]; locked: boolean; onPeek?: (id: string) => void; onGone?: () => void }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const [act, setAct] = useState<Act | null>(null)
  const [editing, setEditing] = useState<{ id: string; draft: Draft } | null>(null)
  const [find, setFind] = useState('')
  const update = useAction(app, 'updateCycle')
  const archive = useAction(app, 'archiveCycle')
  const remove = useAction(app, 'deleteCycle')
  const transfer = useAction<{ moved: number; left: number }>(app, 'transferCycle')
  const favorite = useAction(app, 'favoriteCycle')
  const unfinished = (c: CycleSummary) => c.progress.total - c.progress.done
  const menu = (c: CycleSummary): MenuEntry[] => {
    const { cycle, status } = c
    const free = !locked && !cycle.archived
    const starred = !!me && !!cycle.favorites?.includes(me)
    return [
      ...(onPeek ? [{ id: 'details', label: t('details'), icon: 'eye' as const }] : []),
      ...(free && status !== 'completed' ? [{ id: 'edit', label: t('edit'), icon: 'edit' as const }] : []),
      { id: 'tab', label: t('openInNewTab'), icon: 'external', openInNewTab: `/cycles/${cycle.id}` },
      { id: 'link', label: t('copyLink'), icon: 'link', share: { path: `/cycles/${cycle.id}`, title: cycle.name } },
      ...(free ? [starred ? { id: 'unstar', label: t('unstarCycle'), icon: 'star-filled' as const } : { id: 'star', label: t('starCycle'), icon: 'star' as const }] : []),
      ...(free && status === 'completed' && !cycle.transferred && unfinished(c) > 0 ? [{ id: 'transfer', label: t('transferN', { n: unfinished(c) }), icon: 'arrow-right' as const }] : []),
      ...(locked ? [] : cycle.archived ? [{ id: 'restore', label: t('unarchive'), icon: 'restore' as const }] : [{ id: 'archive', label: t('archive'), icon: 'archive' as const, disabled: status !== 'completed' }]),
      ...(free && status !== 'completed' ? [{ type: 'separator' as const }, { id: 'delete', label: t('delete'), icon: 'trash' as const, tone: 'danger' as const }] : []),
    ]
  }
  const select = (c: CycleSummary, id: string) => {
    const { cycle } = c
    if (id === 'details') onPeek?.(cycle.id)
    else if (id === 'edit') setEditing({ id: cycle.id, draft: { space: cycle.space, name: cycle.name, description: cycle.description ?? '', start: cycle.start ?? '', end: cycle.end ?? '' } })
    else if (id === 'star' || id === 'unstar') void attempt(favorite.run({ id: cycle.id, on: id === 'star' }), t)
    else if (id === 'restore') void attempt(archive.run({ id: cycle.id, archived: false }), t)
    else if (id === 'archive' || id === 'delete' || id === 'transfer') {
      setFind('')
      setAct({ kind: id, c })
    }
  }
  const moveOn = async (from: string, to: string) => {
    for (;;) {
      const out = await transfer.run({ from, to })
      if (!out || !out.left) break
    }
  }
  const save = () =>
    editing &&
    void attempt(
      update.run({
        id: editing.id,
        name: editing.draft.name,
        ...(editing.draft.description ? { description: editing.draft.description } : {}),
        ...(editing.draft.start && editing.draft.end ? { start: editing.draft.start, end: editing.draft.end } : {}),
        clear: [...(editing.draft.description ? [] : ['description']), ...(editing.draft.start && editing.draft.end ? [] : ['dates'])],
      }),
      t,
    ).then((ok) => ok && setEditing(null))
  const q = find.trim().toLowerCase()
  const targets = act ? all.filter((x) => x.cycle.id !== act.c.cycle.id && x.cycle.space === act.c.cycle.space && x.status !== 'completed' && (!q || x.cycle.name.toLowerCase().includes(q))) : []
  const name = act?.c.cycle.name ?? ''
  const dialogs = (
    <>
      <Dialog
        open={editing !== null}
        title={t('editCycle')}
        onClose={() => setEditing(null)}
        actions={
          <>
            <Button onPress={() => setEditing(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={update.loading} disabled={!editing?.draft.name.trim() || !editing.draft.start !== !editing.draft.end} onPress={save}>
              {t('save')}
            </Button>
          </>
        }
      >
        {editing ? <CycleForm draft={editing.draft} onChange={(draft) => setEditing({ ...editing, draft })} onSubmit={save} /> : null}
      </Dialog>
      <Dialog
        open={act?.kind === 'archive'}
        title={t('archiveCycleTitle', { name })}
        onClose={() => setAct(null)}
        actions={
          <>
            <Button onPress={() => setAct(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={archive.loading} onPress={() => act && void attempt(archive.run({ id: act.c.cycle.id, archived: true }), t).then((ok) => ok && setAct(null))}>
              {t('archive')}
            </Button>
          </>
        }
      >
        <Text>{t('archiveCycleText')}</Text>
      </Dialog>
      <Dialog
        open={act?.kind === 'delete'}
        title={t('deleteCycle')}
        onClose={() => setAct(null)}
        actions={
          <>
            <Button onPress={() => setAct(null)}>{t('cancel')}</Button>
            <Button
              variant="danger"
              loading={remove.loading}
              onPress={() =>
                act &&
                void attempt(remove.run({ id: act.c.cycle.id }), t).then((ok) => {
                  if (!ok) return
                  setAct(null)
                  onGone?.()
                })
              }
            >
              {t('delete')}
            </Button>
          </>
        }
      >
        <Text>{t('deleteCycleNamed', { name })}</Text>
      </Dialog>
      <Dialog open={act?.kind === 'transfer'} title={t('transferTasks')} onClose={() => setAct(null)}>
        <Stack gap="md">
          <Text>{t('transferText', { n: act ? unfinished(act.c) : 0 })}</Text>
          <TextField label={t('search')} value={find} placeholder={t('searchCycle')} onChange={setFind} autoFocus />
          {targets.length ? (
            <List>
              {targets.map((x) => (
                <ListItem
                  key={x.cycle.id}
                  icon={STATUS_ICONS[x.status]}
                  title={x.cycle.name}
                  properties={[{ type: 'state', name: t('status'), state: { group: STATUS_STATES[x.status], label: t(STATUS_KEYS[x.status]) } }]}
                  onPress={() => act && !transfer.loading && void attempt(moveOn(act.c.cycle.id, x.cycle.id), t).then((ok) => ok && setAct(null))}
                />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t('noTransferTarget')}</Text>
          )}
        </Stack>
      </Dialog>
    </>
  )
  return { menu, select, dialogs, moveOn, moving: transfer.loading }
}

function ActiveWidget({ id }: { id: string }) {
  const { t } = useT()
  const navigate = useNavigate()
  const detail = useReadAction<CycleDetail>(app, 'cycleDetail', { id }, { collections: ['cycles', 'tasks'] })
  const data = detail.data
  if (!data) return null
  const { progress } = data
  return (
    <Grid columns={3}>
      <Card padding="md">
        <Section title={t('progress')}>
          {progress.total ? (
            <Stack gap="sm">
              <Bar value={progress.done} max={progress.total} label={t('closedOf', { done: progress.done, total: progress.total })} tone="success" segments={stateSegments(progress.byState, t)} />
              <GroupProgress tasks={data.tasks} onFilter={() => navigate(`/cycles/${id}`)} />
            </Stack>
          ) : (
            <Text tone="muted">{t('noProgressYet')}</Text>
          )}
        </Section>
      </Card>
      <Card padding="md">
        <Section title={t('burndown')} actions={<Link to={`/cycles/${id}`}>{t('openPage')}</Link>}>
          {progress.total ? <Burndown detail={data} /> : <Text tone="muted">{t('noBurndownYet')}</Text>}
        </Section>
      </Card>
      <Card padding="md">
        <WorkStats tasks={data.tasks} space={data.space.id} tabs={['priority', 'assignees', 'labels']} onFilter={() => navigate(`/cycles/${id}`)} onTask={(task) => navigate(`/tasks/${task}`)} />
      </Card>
    </Grid>
  )
}

type CycleFilters = { status: CycleStatus[]; start?: Range; end?: Range }

export function CyclesPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const me = useMe(app).user?.id
  const id = params.id ?? ''
  const [layout, setLayout] = useState<'list' | 'gallery'>('list')
  const [archived, setArchived] = useState(false)
  const [searching, setSearching] = useState(false)
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<CycleFilters>({ status: [] })
  const [shut, setShut] = useState<Record<string, boolean>>({ completed: true })
  const [peek, setPeek] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const list = useReadAction<CycleList>(app, 'listCycles', id ? { space: id, ...(archived ? { archived: true } : {}) } : null, { collections: ['cycles', 'tasks', 'spaces'] })
  const create = useAction<{ id: string }>(app, 'createCycle')
  const spaces = (useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 }).items as unknown as Space[]).filter((s) => s.cycles)
  const mine = useCollection(app, 'members', { where: { space: id, person: me ?? '' }, limit: 1 }).items as unknown as Member[]
  const space = list.data?.space
  const all = list.data?.cycles ?? []
  const actions = useCycleActions({ all, locked: !space?.cycles || !!space?.archived, onPeek: setPeek })
  if (!space) {
    return <Page title={t('cycles')}>{list.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  }
  const admin = !!me && (space.owners.includes(me) || mine[0]?.role === 'admin')
  const points = space.estimates === 'points'
  const zone = zoneBadge(space.timezone)
  const q = search.trim().toLowerCase()
  const shown = all.filter((c) => (!q || c.cycle.name.toLowerCase().includes(q)) && (archived || !filters.status.length || filters.status.includes(c.status)) && inRange(c.cycle.start, filters.start) && inRange(c.cycle.end, filters.end))
  const filtering = !!q || (!archived && !!filters.status.length) || !!filters.start || !!filters.end
  const of = (statuses: CycleStatus[]) => shown.filter((c) => statuses.includes(c.status))
  const active = of(['active'])
  const upcoming = of(['upcoming', 'draft']).sort((a, b) => (a.cycle.start ?? '9999').localeCompare(b.cycle.start ?? '9999'))
  const completed = of(['completed'])
  const open = (c: CycleSummary) => (archived ? setPeek(c.cycle.id) : navigate(`/cycles/${c.cycle.id}`))
  const row = (c: CycleSummary) => (
    <ListItem
      key={c.cycle.id}
      icon={STATUS_ICONS[c.status]}
      title={c.cycle.name}
      marker={me && c.cycle.favorites?.includes(me) ? 'star-filled' : undefined}
      markerLabel={t('favorites')}
      properties={[
        { type: 'text', name: t('progress'), icon: 'list', label: `${progressText(c.progress, points, t)} · ${percent(c.progress)}%` },
        { type: 'text', name: t('dates'), icon: 'calendar', label: dates(c.cycle, t) },
        ...(zone ? [{ type: 'text' as const, name: t('spaceTimezone'), icon: 'globe' as const, label: zone }] : []),
        ...(c.cycle.createdBy ? [{ type: 'people' as const, name: t('modLead'), people: [c.cycle.createdBy] }] : []),
        ...(c.members?.length ? [{ type: 'people' as const, name: t('cycleMembers'), people: c.members }] : []),
      ] satisfies ListItemProperty[]}
      menu={actions.menu(c)}
      quickActions={['details']}
      onMenuSelect={(a) => actions.select(c, a)}
      path={archived ? undefined : `/cycles/${c.cycle.id}`}
      onPress={() => open(c)}
    />
  )
  const card = (c: CycleSummary) => (
    <Card key={c.cycle.id} padding="md">
      <Stack gap="sm">
        <Stack direction="horizontal" justify="between" align="center">
          <Link to={`/cycles/${c.cycle.id}`}>{c.cycle.name}</Link>
          <Menu size="sm" icon="more" variant="ghost" tooltip={t('cycle')} items={actions.menu(c)} onSelect={(a) => actions.select(c, a)} />
        </Stack>
        <Stack direction="horizontal" gap="sm" align="center" wrap>
          <Badge tone={STATUS_TONES[c.status]}>{t(STATUS_KEYS[c.status])}</Badge>
          <Text size="sm" tone="muted">{dates(c.cycle, t)}</Text>
        </Stack>
        <Bar value={c.progress.done} max={c.progress.total || 1} label={`${progressText(c.progress, points, t)} · ${percent(c.progress)}%`} tone="success" segments={points && c.progress.points ? undefined : stateSegments(c.progress.byState, t)} />
        {c.cycle.createdBy ? <Avatar person={c.cycle.createdBy} size="sm" /> : null}
      </Stack>
    </Card>
  )
  const many = (items: CycleSummary[]) => (layout === 'gallery' ? <Grid columns={3}>{items.map(card)}</Grid> : <List>{items.map(row)}</List>)
  const section = (key: string, title: string, group: StateGroup, items: CycleSummary[], empty?: ReactNode) => (
    <Disclosure variant="group" title={title} state={group} count={items.length} open={!shut[key]} onToggle={(o) => setShut({ ...shut, [key]: !o })}>
      {items.length ? many(items) : (empty ?? null)}
    </Disclosure>
  )
  const onFilterMenu = (entry: string) => {
    const [key, value] = entry.split(':') as [string, string]
    if (key === 'status') {
      const s = value as CycleStatus
      setFilters({ ...filters, status: filters.status.includes(s) ? filters.status.filter((x) => x !== s) : [...filters.status, s] })
    } else if (key === 'start' || key === 'end') setFilters({ ...filters, [key]: pickDate(filters[key], value) })
  }
  const filterMenu: MenuEntry[] = [
    ...(archived ? [] : [{ id: 'status', label: t('cycleStatusFilter'), items: FILTER_STATUSES.map((s) => ({ id: `status:${s}`, label: `${t(STATUS_KEYS[s])} (${all.filter((c) => c.status === s).length})`, checked: filters.status.includes(s) })) }]),
    { id: 'start', label: t('startDate'), items: dateMenu('start', filters.start, t) },
    { id: 'end', label: t('due'), items: dateMenu('end', filters.end, t) },
  ]
  const submit = () =>
    draft &&
    void attempt(
      create.run({ space: draft.space, name: draft.name, ...(draft.description ? { description: draft.description } : {}), ...(draft.start && draft.end ? { start: draft.start, end: draft.end } : {}) }).then((c) => {
        setDraft(null)
        if (c) navigate(`/cycles/${c.id}`)
      }),
      t,
    )
  const startDraft = () => setDraft({ space: space.id, name: '', description: '', start: '', end: '' })
  const canCreate = !!space.cycles && !space.archived
  return (
    <Page
      width="full"
      bar
      title={t('cycles')}
      subtitle={space.name}
      count={shown.length}
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }]}
      icon="calendar"
      onRefresh={list.refresh}
      views={[
        { value: 'list', label: t('layoutList'), icon: 'list' },
        { value: 'gallery', label: t('layoutGallery'), icon: 'grid' },
      ]}
      view={layout}
      onViewChange={(v) => setLayout(v as 'list' | 'gallery')}
      actions={
        space.cycles ? (
          <>
            <Button size="sm" variant="ghost" icon="search" label={t('search')} onPress={() => setSearching(!searching)} />
            <Menu size="sm" icon="filter" tooltip={t('filters')} variant="ghost" items={filterMenu} onSelect={onFilterMenu} />
            <Toggle size="sm" icon="archive" label={t('archivedCycles')} pressed={archived} onChange={setArchived} />
            <Button size="sm" variant="primary" icon="add" disabled={!canCreate} onPress={startDraft}>
              {t('newCycle')}
            </Button>
          </>
        ) : null
      }
    >
      {!space.cycles ? (
        <Stack gap="md" align="center">
          <EmptyState icon="calendar" title={t('cyclesOffTitle')} description={t('cyclesOff')} />
          <Button disabled={!admin} icon="settings" onPress={() => navigate(`/spaces/${space.id}/settings`)}>
            {t('manageFeatures')}
          </Button>
        </Stack>
      ) : (
        <>
          {searching || filtering ? (
            <FilterBar collapseAfter={0} search={search} searchPlaceholder={t('searchCycles')} onSearchChange={setSearch} onClear={() => setFilters({ status: [] })}>
              {!archived && filters.status.length ? <Filter id="status" label={t('status')} multiple value={filters.status} options={FILTER_STATUSES.map((s) => ({ value: s, label: t(STATUS_KEYS[s]) }))} onChange={(v) => setFilters({ ...filters, status: (Array.isArray(v) ? v : []) as CycleStatus[] })} /> : null}
              {filters.start ? <Filter id="start" kind="date-range" label={t('startDate')} value={filters.start} onChange={(v) => setFilters({ ...filters, start: rangeOf(v) })} /> : null}
              {filters.end ? <Filter id="end" kind="date-range" label={t('due')} value={filters.end} onChange={(v) => setFilters({ ...filters, end: rangeOf(v) })} /> : null}
            </FilterBar>
          ) : null}
          {list.loading && !all.length ? null : !all.length && !archived ? (
            <Stack gap="md" align="center">
              <EmptyState icon="calendar" title={t('noCycles')} description={t('noCyclesText')} />
              <Button variant="primary" icon="add" disabled={!canCreate} onPress={startDraft}>
                {t('firstCycle')}
              </Button>
            </Stack>
          ) : filtering && !shown.length ? (
            <EmptyState icon="search" title={t('noMatchingCycles')} description={t('noMatchingText')} />
          ) : archived ? (
            shown.length ? many(shown) : <EmptyState icon="archive" title={t('noArchived')} />
          ) : (
            <Stack gap="md">
              {section(
                'active',
                t('activeCycle'),
                'started',
                active,
                <EmptyState icon="play" title={t('noActiveCycle')} description={t('noActiveCycleText')} />,
              )}
              {active[0] && !shut.active ? <ActiveWidget id={active[0].cycle.id} /> : null}
              {section('upcoming', t('upcomingCycles'), 'unstarted', upcoming)}
              {section('completed', t('completedCycles'), 'completed', completed)}
            </Stack>
          )}
        </>
      )}
      {actions.dialogs}
      <CyclePeek id={peek} onClose={() => setPeek(null)} />
      <Dialog
        open={draft !== null}
        title={t('newCycle')}
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={create.loading} disabled={!draft?.name.trim() || !draft.start !== !draft.end} onPress={submit}>
              {t('create')}
            </Button>
          </>
        }
      >
        {draft ? <CycleForm draft={draft} spaces={spaces} onChange={setDraft} onSubmit={submit} /> : null}
      </Dialog>
    </Page>
  )
}

export function WorkspaceCyclesPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const [tab, setTab] = useState<(typeof CYCLE_STATUSES)[number]>('active')
  const list = useReadAction<WorkspaceCycles>(app, 'workspaceCycles', {}, { collections: ['cycles', 'tasks', 'spaces'] })
  const shown = (list.data?.cycles ?? []).filter((c) => c.status === tab || (tab === 'upcoming' && c.status === 'draft'))
  const ordered = tab === 'upcoming' ? [...shown].sort((a, b) => (a.cycle.start ?? '9999').localeCompare(b.cycle.start ?? '9999')) : shown
  return (
    <Page
      width="full"
      bar
      title={t('cycles')}
      count={shown.length}
      icon="refresh"
      onRefresh={list.refresh}
      views={CYCLE_STATUSES.map((s) => ({ value: s as string, label: t(STATUS_KEYS[s]) }))}
      view={tab}
      onViewChange={(v) => setTab(v as (typeof CYCLE_STATUSES)[number])}
    >
      {ordered.length ? (
        <List>
          {ordered.map(({ cycle, status, progress, space }) => (
            <ListItem
              key={cycle.id}
              title={cycle.name}
              properties={[
                { type: 'text', name: t('space'), icon: 'folder', label: space.name },
                { type: 'state', name: t('status'), state: { group: STATUS_STATES[status], label: t(STATUS_KEYS[status]) } },
                { type: 'text', name: t('progress'), icon: 'chart', label: `${progressText(progress, space.estimates === 'points', t)} · ${percent(progress)}%` },
                { type: 'text', name: t('dates'), icon: 'calendar', label: dates(cycle, t) },
              ]}
              onPress={() => navigate(`/cycles/${cycle.id}`)}
            />
          ))}
        </List>
      ) : list.loading ? null : (
        <EmptyState icon="calendar" title={t('noCycles')} description={t('noCyclesText')} />
      )}
    </Page>
  )
}

export function CyclePage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const detail = useReadAction<CycleDetail>(app, 'cycleDetail', id ? { id } : null, { collections: ['cycles', 'tasks', 'spaces'] })
  const data = detail.data
  const others = useReadAction<CycleList>(app, 'listCycles', data ? { space: data.space.id } : null, { collections: ['cycles', 'tasks'] })
  const start = useAction(app, 'startCycle')
  const complete = useAction(app, 'completeCycle')
  const [completing, setCompleting] = useState(false)
  const [to, setTo] = useState('')
  const [details, setDetails] = useState(false)
  const me = useMe(app).user?.id
  const locked = !data || !!data.space.archived || !data.space.cycles
  const scoped = useScoped(data?.space, 'cycle', id, !locked && data?.status !== 'completed' && !data?.cycle.archived, data?.status === 'completed', data?.cycle.name)
  const actions = useCycleActions({ all: others.data?.cycles ?? [], locked, onGone: () => data && navigate(`/spaces/${data.space.id}/cycles`) })
  if (!data) {
    return (
      <Page title={t('cycle')}>
        {detail.loading ? null : (
          <Stack gap="md" align="center">
            <EmptyState icon="search" title={t('cycleMissing')} description={t('notFoundText')} />
            <Button onPress={() => navigate('/cycles')}>{t('otherCycles')}</Button>
          </Stack>
        )}
      </Page>
    )
  }
  const { cycle, status, progress, space } = data
  const summary: CycleSummary = { cycle, status, progress }
  const points = space.estimates === 'points'
  const targets = (others.data?.cycles ?? []).filter((c) => c.cycle.id !== cycle.id && c.status !== 'completed')
  const finish = () =>
    void attempt(
      complete.run({ id: cycle.id }).then(async () => {
        if (to) await actions.moveOn(cycle.id, to)
      }),
      t,
    ).then(() => {
      setCompleting(false)
      setTo('')
    })
  const filterFromStats = (patch: Partial<Filters>) => {
    scoped.filter(patch)
    setDetails(false)
  }
  const label = t(STATUS_KEYS[status])
  const starred = !!me && !!cycle.favorites?.includes(me)
  return (
    <Page
      width="full"
      bar
      title={cycle.name}
      subtitle={`${space.name} · ${dates(cycle, t)}`}
      count={scoped.count}
      countLabel={scoped.count === undefined ? undefined : t('thereAreTasks', { n: scoped.count })}
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }, { label: t('cycles'), path: `/spaces/${space.id}/cycles` }]}
      icon={STATUS_ICONS[status]}
      onRefresh={detail.refresh}
      views={scoped.views}
      view={scoped.view}
      onViewChange={scoped.onViewChange}
      actions={
        <>
          <Menu size="sm" icon="chevron-down" tooltip={t('cycles')} variant="ghost" items={(others.data?.cycles ?? []).map((c) => ({ id: c.cycle.id, label: c.cycle.name, checked: c.cycle.id === cycle.id }))} onSelect={(c) => c !== cycle.id && navigate(`/cycles/${c}`)} />
          {status === 'upcoming' && !locked ? <Button size="sm" loading={start.loading} onPress={() => void attempt(start.run({ id: cycle.id }), t)}>{t('startNow')}</Button> : null}
          {status === 'active' && !locked ? <Button size="sm" variant="secondary" onPress={() => setCompleting(true)}>{t('completeCycle')}</Button> : null}
          {scoped.actions}
          <Button size="sm" variant="ghost" icon="layout" label={t('details')} onPress={() => setDetails(!details)} />
          <Menu size="sm" icon="more" tooltip={t('cycle')} variant="ghost" items={actions.menu(summary)} onSelect={(a) => actions.select(summary, a)} />
        </>
      }
    >
      {status === 'completed' ? (
        <Banner tone="info">
          <Stack direction="horizontal" gap="sm" align="center" justify="between" wrap>
            <Text>{t('completedNotEditable')}</Text>
            {!cycle.transferred && data.open > 0 && !locked && !cycle.archived ? (
              <Button size="sm" onPress={() => actions.select(summary, 'transfer')}>
                {t('transferTasks')}
              </Button>
            ) : null}
          </Stack>
        </Banner>
      ) : null}
      <Properties layout="inline">
        <Property label={t('status')} type="badge" value={label} tones={{ [label]: STATUS_TONES[status] }} />
        <Property label={t('dates')} icon="calendar" value={dates(cycle, t)} />
        <Property label={t('progress')} icon="chart" value={`${progressText(progress, points, t)} · ${percent(progress)}%`} />
        {cycle.createdBy ? <Property label={t('modLead')} type="person" value={cycle.createdBy} readOnly /> : null}
      </Properties>
      <Command label={t('copyLink')} shortcut="Mod+Shift+," icon="link" group={cycle.name} share={{ path: `/cycles/${cycle.id}`, title: cycle.name }} />
      {locked || cycle.archived ? null : <Command label={t(starred ? 'unstarCycle' : 'starCycle')} shortcut="Shift+F" icon="star" group={cycle.name} onRun={() => actions.select(summary, starred ? 'unstar' : 'star')} />}
      {scoped.body}
      <Dialog open={details} side="right" size="lg" modal={false} title={cycle.name} header={<Badge tone={STATUS_TONES[status]}>{label}</Badge>} onClose={() => setDetails(false)}>
        {details ? <CycleDetails detail={data} onFilter={filterFromStats} onTask={(task) => scoped.open(task)} /> : null}
      </Dialog>
      {actions.dialogs}
      <Dialog
        open={completing}
        title={t('completeCycle')}
        onClose={() => setCompleting(false)}
        actions={
          <>
            <Button onPress={() => setCompleting(false)}>{t('cancel')}</Button>
            <Button variant="primary" loading={complete.loading || actions.moving} onPress={finish}>{t('completeCycle')}</Button>
          </>
        }
      >
        <Stack gap="md">
          <Text>{t('completeCycleText', { n: data.open })}</Text>
          {data.open ? <Select label={t('unfinishedTasks')} value={to} options={[{ value: '', label: t('keepInCycle') }, ...targets.map((c) => ({ value: c.cycle.id, label: t('moveToCycle', { name: c.cycle.name }) }))]} onChange={setTo} /> : null}
        </Stack>
      </Dialog>
    </Page>
  )
}
