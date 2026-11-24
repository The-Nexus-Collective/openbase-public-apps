import { useEffect, useState, type ReactNode } from 'react'
import { useCollection, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Filter, FilterBar, Menu, Popover, Select, Stack, Switch, Text, Toggle, type IconName, type MenuEntry, type PageView } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES, GROUP_BYS, NONE, ORDER_KEYS, TASK_GROUPS, type Cycle, type GroupBy, type Label, type Module, type OrderKey, type Space, type Stage, type TaskList, type TaskType } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { CATEGORY_KEYS, DEFAULT_DISPLAY, LAYOUTS, listOf, PROPS, priorityOptions, stageOptions, taskQuery, useEstimates, useLastView, viewState, type Display, type Filters, type Layout, type Prop, type Scope, type ViewState } from '../project'
import { AnalyticsDialog } from './analytics'
import { EMPTY_TASK, NewTaskDialog, type NewTask } from './drafts'
import { BoardLayout, CalendarLayout, ListLayout, TimelineLayout, type Context } from './layouts'
import { TaskBody, TaskHeader, TaskToolbar, useTask } from './task'
import { ViewsMenu } from './views'

const LAYOUT_ICONS: Record<Layout, IconName> = { board: 'kanban', list: 'list', spreadsheet: 'sheet', calendar: 'calendar', timeline: 'gantt' }
const LAYOUT_KEYS: Record<Layout, Key> = { board: 'board', list: 'layoutList', spreadsheet: 'layoutSpreadsheet', calendar: 'layoutCalendar', timeline: 'layoutTimeline' }
const GROUP_KEYS: Record<GroupBy, Key> = { stage: 'stage', priority: 'priority', assignee: 'assignees', label: 'labels', cycle: 'cycle', module: 'modules', estimate: 'estimate', none: 'none' }
const USUAL_DIRECTION: Record<OrderKey, 'asc' | 'desc'> = { rank: 'asc', priority: 'desc', createdAt: 'desc', updatedAt: 'desc', start: 'asc', due: 'asc' }
const ORDER_LABELS: Record<OrderKey, Key> = { rank: 'orderManual', priority: 'priority', createdAt: 'created', updatedAt: 'updated', start: 'start', due: 'due' }
const PROP_KEYS: Record<Prop, Key> = { key: 'key', stage: 'stage', assignees: 'assignees', priority: 'priority', labels: 'labels', estimate: 'estimate', cycle: 'cycle', modules: 'modules', start: 'start', due: 'due', subtasks: 'subtaskCount', attachments: 'attachmentCount', links: 'linkCount', created: 'created', updated: 'updated' }
type ListKey = 'stage' | 'state' | 'assignee' | 'author' | 'priority' | 'label' | 'cycle' | 'module'
type RangeKey = 'start' | 'due' | 'created' | 'updated'
const SCOPE_KEYS: Record<Exclude<Scope, ''>, Key> = { active: 'active', backlog: 'backlog', closed: 'closed', all: 'all', archived: 'archivedTasks' }
const START: Partial<ViewState> = { display: { ...DEFAULT_DISPLAY, layout: 'list' } }

export type Scoped = {
  views: PageView[]
  view: string
  onViewChange: (value: string) => void
  count?: number
  actions: ReactNode
  body: ReactNode
  filter: (patch: Partial<Filters>) => void
  open: (task: string) => void
}

export function useScoped(space: Space | undefined, by: 'cycle' | 'module', id: string, canAdd: boolean): Scoped {
  const { t } = useT()
  const me = useMe(app).user?.id
  const sid = space?.id ?? ''
  const last = useLastView<ViewState>(`${by}:${id}`)
  const [state, setState] = useState<ViewState | null>(null)
  const [active, setActive] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [analytics, setAnalytics] = useState(false)
  const [adding, setAdding] = useState<NewTask | null>(null)
  if (!state && last.ready) setState(viewState(last.saved ?? START))
  useEffect(() => {
    if (state && JSON.stringify(viewState(last.saved)) !== JSON.stringify(state)) last.save(state)
  }, [state])
  const view = state ?? viewState(START)
  const change = (next: (v: ViewState) => ViewState) => setState((v) => next(v ?? viewState(START)))
  const fixed: Partial<Filters> = by === 'cycle' ? { cycle: id } : { module: id }
  const query = taskQuery(sid, { ...view, filters: { ...view.filters, ...fixed } })
  const counted = useReadAction<TaskList>(app, 'listTasks', sid ? { ...query, limit: 1 } : null, { collections: ['tasks'] })
  const stages = useCollection(app, 'stages', { where: { space: sid }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const cycles = useCollection(app, 'cycles', { where: { space: sid, archived: null }, orderBy: { field: 'start', direction: 'desc' }, limit: 100 }).items as unknown as Cycle[]
  const modules = useCollection(app, 'modules', { where: { space: sid, archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 100 }).items as unknown as Module[]
  const types = useCollection(app, 'taskTypes', { where: { space: sid }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as TaskType[]
  const memberships = useCollection(app, 'members', { where: { space: sid }, limit: 500 }).items as unknown as Array<{ person: string }>
  const estimates = useEstimates(space)
  const memberIds = [...new Set([...(space?.owners ?? []), ...memberships.map((m) => m.person)])]
  const people = usePeople(app, { ids: memberIds })
  const task = useTask(openId)
  const fresh: NewTask = { ...EMPTY_TASK, ...(by === 'cycle' ? { cycle: id } : { modules: [id] }) }
  const d = view.display
  const f = view.filters
  const setDisplay = (patch: Partial<Display>) => change((v) => ({ ...v, display: { ...v.display, ...patch } }))
  const setFilters = (patch: Partial<Filters>) => change((v) => ({ ...v, filters: { ...v.filters, ...patch } }))
  const filter = (patch: Partial<Filters>) => {
    change((v) => ({ ...v, filters: { ...v.filters, ...patch } }))
    setSearching(true)
  }
  if (!space) return { views: [], view: '', onViewChange: () => undefined, actions: null, body: null, filter, open: setOpenId }
  const scopes = [...TASK_GROUPS, 'archived' as const].map((g) => ({ value: g, label: t(SCOPE_KEYS[g]) }))
  const groupable = GROUP_BYS.filter((g) => g !== by && (g !== 'cycle' || space.cycles) && (g !== 'module' || space.modules) && (g !== 'estimate' || space.estimates))
  const memberOptions = [...memberIds].sort((a, b) => (a === me ? -1 : b === me ? 1 : people.name(a).localeCompare(people.name(b)))).map((p) => ({ value: p, label: people.name(p) }))
  const lists: Array<{ key: ListKey; label: string; options: Array<{ value: string; label: string }> }> = [
    { key: 'stage', label: t('stage'), options: stageOptions(stages) },
    { key: 'state', label: t('stateGroup'), options: CATEGORIES.map((c) => ({ value: c, label: t(CATEGORY_KEYS[c]) })) },
    { key: 'assignee', label: t('assignees'), options: [...memberOptions, { value: NONE, label: t('noAssignee') }] },
    { key: 'priority', label: t('priority'), options: priorityOptions(t) },
    ...(labels.length ? [{ key: 'label' as const, label: t('labels'), options: labels.map((l) => ({ value: l.id, label: l.name })) }] : []),
    ...(by !== 'cycle' && space.cycles && cycles.length ? [{ key: 'cycle' as const, label: t('cycle'), options: cycles.map((c) => ({ value: c.id, label: c.name })) }] : []),
    ...(by !== 'module' && space.modules && modules.length ? [{ key: 'module' as const, label: t('modules'), options: modules.map((m) => ({ value: m.id, label: m.name })) }] : []),
    { key: 'author', label: t('createdBy'), options: memberOptions },
  ]
  const ranges: Array<{ key: RangeKey; label: string }> = [
    { key: 'start', label: t('start') },
    { key: 'due', label: t('due') },
    { key: 'created', label: t('created') },
    { key: 'updated', label: t('updated') },
  ]
  const filterMenu: MenuEntry[] = [
    { id: 'scope', label: t('show'), items: scopes.map((g) => ({ id: `scope:${g.value}`, label: g.label, checked: d.scope === g.value })) },
    ...lists.map((l) => ({ id: l.key, label: l.label, items: l.options.map((o) => ({ id: `${l.key}:${o.value}`, label: o.label, checked: listOf(f[l.key]).includes(o.value) })) })),
    ...(types.length ? [{ id: 'type', label: t('type'), items: types.map((x) => ({ id: `type:${x.id}`, label: x.name, checked: f.type === x.id })) }] : []),
    { type: 'separator' },
    ...ranges.map((r) => ({ id: `range:${r.key}`, label: r.label, icon: 'calendar' as const, checked: f[r.key] !== null })),
  ]
  const onFilter = (entry: string) => {
    const at = entry.indexOf(':')
    const key = entry.slice(0, at)
    const value = entry.slice(at + 1)
    if (key === 'scope') return setDisplay({ scope: (d.scope === value ? '' : value) as Scope })
    if (key === 'type') return setFilters({ type: f.type === value ? '' : value })
    if (key === 'range') {
      const k = value as RangeKey
      return setFilters({ [k]: f[k] === null ? {} : null })
    }
    const k = key as ListKey
    const current = listOf(f[k])
    setFilters({ [k]: current.includes(value) ? current.filter((x) => x !== value) : [...current, value] })
  }
  const filtered = Boolean(d.scope || f.type || lists.some((l) => listOf(f[l.key]).length) || ranges.some((r) => f[r.key] !== null))
  const shownProps = PROPS.filter((p) => (p !== 'estimate' || space.estimates) && (p !== 'cycle' || space.cycles) && (p !== 'modules' || space.modules))
  const groupOptions = (values: readonly GroupBy[]) => values.map((g) => ({ value: g, label: t(GROUP_KEYS[g]) }))
  const ctx: Context = {
    space,
    stages,
    labels,
    cycles,
    modules,
    estimates,
    types,
    display: d.by === by || d.sub === by ? { ...d, by: d.by === by ? 'stage' : d.by, sub: d.sub === by ? 'none' : d.sub } : d,
    query,
    openId,
    onOpen: setOpenId,
    onCreateOn: (due) => setAdding({ ...fresh, due }),
    onShowGroup: (group, value) =>
      change((v) => ({
        display: { ...v.display, layout: 'list', by: 'none', scope: v.display.scope || 'all' },
        filters: { ...v.filters, ...(group === 'stage' ? { stage: value } : group === 'priority' ? { priority: value } : group === 'assignee' ? { assignee: value } : group === 'label' && value !== NONE ? { label: value } : group === 'cycle' && value !== NONE ? { cycle: value } : group === 'module' && value !== NONE ? { module: value } : {}) },
      })),
  }
  const actions = (
    <>
      <ViewsMenu
        space={space.id}
        state={{ ...view, filters: { ...view.filters, ...fixed } }}
        active={active}
        onApply={(v) => {
          setActive(v?.id ?? null)
          if (v) setState(viewState(v.state as Partial<ViewState>))
        }}
      />
      <Button size="sm" variant="ghost" icon="search" label={t('search')} onPress={() => setSearching(!searching)} />
      <Menu size="sm" icon="filter" tooltip={t('filters')} variant="ghost" items={filterMenu} onSelect={onFilter} />
      <Popover size="sm" icon="sliders" label={t('display')} variant="secondary" align="end" width="md">
        <Stack gap="md">
          <Stack gap="xs">
            <Text size="xs" tone="muted" weight="medium">
              {t('properties')}
            </Text>
            <Stack direction="horizontal" gap="xs" wrap>
              {shownProps.map((p) => (
                <Toggle key={p} size="sm" label={t(PROP_KEYS[p])} pressed={d.props.includes(p)} onChange={(on) => setDisplay({ props: on ? [...d.props, p] : d.props.filter((x) => x !== p) })} />
              ))}
            </Stack>
          </Stack>
          {d.layout === 'calendar' || d.layout === 'spreadsheet' ? null : <Select label={t('groupBy')} value={ctx.display.by} options={groupOptions(groupable)} onChange={(g) => setDisplay({ by: g as GroupBy, ...(d.sub === g ? { sub: 'none' as const } : {}) })} />}
          {d.layout === 'board' ? <Select label={t('subGroupBy')} value={ctx.display.sub} options={groupOptions(groupable.filter((g) => g !== ctx.display.by))} onChange={(sub) => setDisplay({ sub: sub as GroupBy })} /> : null}
          {d.layout === 'board' || d.layout === 'list' || d.layout === 'spreadsheet' ? <Select label={t('orderBy')} value={d.order} options={ORDER_KEYS.map((o) => ({ value: o, label: t(ORDER_LABELS[o]) }))} onChange={(order) => setDisplay({ order: order as OrderKey })} /> : null}
          {(d.layout === 'board' || d.layout === 'list' || d.layout === 'spreadsheet') && d.order !== 'rank' ? <Select label={t('direction')} value={d.direction || USUAL_DIRECTION[d.order]} options={[{ value: 'asc', label: t('ascending') }, { value: 'desc', label: t('descending') }]} onChange={(direction) => setDisplay({ direction: direction === USUAL_DIRECTION[d.order] ? '' : (direction as 'asc' | 'desc') })} /> : null}
          <Switch label={t('showSubtasks')} checked={d.subtasks} onChange={(subtasks) => setDisplay({ subtasks })} />
          <Switch label={t('showEmpty')} checked={d.empty} onChange={(empty) => setDisplay({ empty })} />
        </Stack>
      </Popover>
      <Button size="sm" variant="secondary" icon="chart" onPress={() => setAnalytics(true)}>
        {t('analytics')}
      </Button>
      {canAdd ? (
        <Button size="sm" variant="primary" icon="add" onPress={() => setAdding(fresh)}>
          {t('newTask')}
        </Button>
      ) : null}
    </>
  )
  const body = (
    <>
      {searching || f.search || filtered ? (
        <FilterBar collapseAfter={0} search={f.search} searchPlaceholder={t('searchTasks')} onSearchChange={(search) => setFilters({ search })} onClear={() => change((v) => ({ display: { ...v.display, scope: '' }, filters: { ...viewState(null).filters, search: v.filters.search } }))}>
          {d.scope ? <Filter id="scope" label={t('show')} value={d.scope} options={scopes} onChange={(v) => setDisplay({ scope: String(v ?? '') as Scope })} /> : null}
          {lists.map((l) => (listOf(f[l.key]).length ? <Filter key={l.key} id={l.key} label={l.label} multiple searchable={l.options.length > 8} value={listOf(f[l.key])} options={l.options} onChange={(v) => setFilters({ [l.key]: Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : [] })} /> : null))}
          {f.type ? <Filter id="type" label={t('type')} value={f.type} options={types.map((x) => ({ value: x.id, label: x.name }))} onChange={(v) => setFilters({ type: String(v ?? '') })} /> : null}
          {ranges.map((r) => (f[r.key] !== null ? <Filter key={r.key} id={r.key} label={r.label} kind="date-range" value={f[r.key] ?? {}} onChange={(v) => setFilters({ [r.key]: v && typeof v === 'object' && !Array.isArray(v) ? { from: v.from, to: v.to } : null })} /> : null))}
        </FilterBar>
      ) : null}
      {d.layout === 'board' ? <BoardLayout ctx={ctx} /> : null}
      {d.layout === 'list' || d.layout === 'spreadsheet' ? (
        <ListLayout
          key={d.layout}
          ctx={ctx}
          me={me}
          spreadsheet={d.layout === 'spreadsheet'}
          onColumns={(hidden) => setDisplay({ props: PROPS.filter((p) => !hidden.includes(p === 'created' ? 'createdAt' : p === 'updated' ? 'updatedAt' : p)) })}
          onSort={(key, direction) => setDisplay({ order: key as OrderKey, direction: direction === USUAL_DIRECTION[key as OrderKey] ? '' : direction })}
        />
      ) : null}
      {d.layout === 'calendar' ? <CalendarLayout ctx={ctx} /> : null}
      {d.layout === 'timeline' ? <TimelineLayout ctx={ctx} /> : null}
      <Dialog open={openId !== null} side="right" size="lg" modal={false} title={task.data?.task.title ?? ''} toolbar={task.data ? <TaskToolbar detail={task.data} onGone={() => setOpenId(null)} /> : null} header={task.data ? <TaskHeader detail={task.data} /> : null} onClose={() => setOpenId(null)}>
        {task.data ? <TaskBody detail={task.data} /> : null}
      </Dialog>
      <AnalyticsDialog open={analytics} query={query} onClose={() => setAnalytics(false)} />
      <NewTaskDialog space={space} value={adding} onChange={setAdding} onClose={() => setAdding(null)} />
    </>
  )
  return {
    views: LAYOUTS.map((l) => ({ value: l, label: t(LAYOUT_KEYS[l]), icon: LAYOUT_ICONS[l] })),
    view: d.layout,
    onViewChange: (v) => setDisplay({ layout: v as Layout }),
    count: counted.data?.total,
    actions,
    body,
    filter,
    open: setOpenId,
  }
}
