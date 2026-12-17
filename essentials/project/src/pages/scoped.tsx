import { useEffect, useState, type ReactNode } from 'react'
import { useAction, useCollection, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Filter, FilterBar, Menu, type IconName, type MenuEntry, type PageView } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES, GROUP_BYS, NONE, TASK_GROUPS, type Cycle, type KeyedTask, type Label, type Module, type OrderKey, type Space, type Stage, type TaskList, type TaskType } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, groupEstimate, groupList, CATEGORY_KEYS, DEFAULT_DISPLAY, LAYOUTS, listOf, PROPS, priorityOptions, stageOptions, taskQuery, useEstimates, useLastView, useOpened, viewState, type Display, type Filters, type Layout, type Scope, type ViewState } from '../project'
import { useVisibility } from '../visibility'
import { AnalyticsDialog } from './analytics'
import { EMPTY_TASK, NewTaskDialog, type NewTask } from './drafts'
import { BoardLayout, CalendarLayout, DisplayPanel, ListLayout, TimelineLayout, usualDirection, type Context } from './layouts'
import { TaskPicker } from './relations'
import { TaskBody, TaskHeader, TaskToolbar, useTask } from './task'
import { ViewsMenu } from './views'

const LAYOUT_ICONS: Record<Layout, IconName> = { board: 'kanban', list: 'list', spreadsheet: 'sheet', calendar: 'calendar', timeline: 'gantt' }
const LAYOUT_KEYS: Record<Layout, Key> = { board: 'board', list: 'layoutList', spreadsheet: 'layoutSpreadsheet', calendar: 'layoutCalendar', timeline: 'layoutTimeline' }
type ListKey = 'stage' | 'state' | 'assignee' | 'author' | 'mention' | 'priority' | 'label' | 'cycle' | 'module'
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

export function useScoped(space: Space | undefined, by: 'cycle' | 'module', id: string, canAdd: boolean, readOnly = false, name = ''): Scoped {
  const { t } = useT()
  const me = useMe(app).user?.id
  const sid = space?.id ?? ''
  const last = useLastView<ViewState>(`${by}:${id}`)
  const [state, setState] = useState<ViewState | null>(null)
  const [active, setActive] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [estimate, setEstimate] = useState('')
  const [searching, setSearching] = useState<boolean | null>(null)
  const [analytics, setAnalytics] = useState(false)
  const [adding, setAdding] = useState<NewTask | null>(null)
  const added = useOpened(!!adding)
  const [adopting, setAdopting] = useState(false)
  const update = useAction(app, 'updateTask')
  if (!state && last.ready) setState(viewState(last.saved ?? START))
  useEffect(() => {
    if (!active && state && JSON.stringify(viewState(last.saved)) !== JSON.stringify(state)) last.save(state)
  }, [state, active])
  const view = state ?? viewState(START)
  const change = (next: (v: ViewState) => ViewState) => setState((v) => next(v ?? viewState(START)))
  const fixed: Partial<Filters> = by === 'cycle' ? { cycle: id } : { module: id }
  const visibility = useVisibility(space, active ?? `${by}:${id}`)
  const query = { ...taskQuery(sid, { ...view, filters: { ...view.filters, ...fixed } }, estimate), ...visibility.query(view.display.layout) }
  const counted = useReadAction<TaskList>(app, 'listTasks', sid && state ? { ...query, limit: 1 } : null, { collections: ['tasks'] })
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
    { key: 'mention', label: t('mentions'), options: memberOptions },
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
  const estimateOptions = [...estimates.map((e) => ({ value: e.id, label: e.name })), { value: NONE, label: t('noEstimate') }]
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
  const filtered = Boolean(d.scope || f.type || estimate || lists.some((l) => listOf(f[l.key]).length) || ranges.some((r) => f[r.key] !== null))
  const barShown = searching ?? Boolean(f.search || filtered)
  const shownProps = PROPS.filter((p) => (p !== 'estimate' || space.estimates) && (p !== 'cycle' || space.cycles) && (p !== 'modules' || space.modules))
  const ctx: Context = {
    space: readOnly ? { ...space, archived: true } : space,
    within: { by, id },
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
    onCreate: (patch) => setAdding({ ...fresh, ...patch }),
    onShowGroup: (column, lane) => {
      setEstimate(groupEstimate(column, lane))
      setSearching(true)
      change((v) => groupList(v, column, lane))
    },
  }
  const adopt = (picked: KeyedTask[]) =>
    void attempt(Promise.all(picked.map(({ task: x }) => (by === 'cycle' ? (x.cycle === id ? null : update.run({ id: x.id, cycle: id })) : (x.modules ?? []).includes(id) ? null : update.run({ id: x.id, modules: [...(x.modules ?? []), id] })))), t).then((ok) => ok && setAdopting(false))
  const actions = (
    <>
      <ViewsMenu
        space={space.id}
        state={{ ...view, filters: { ...view.filters, ...fixed } }}
        active={active}
        onApply={(v) => {
          setEstimate('')
          setActive(v?.id ?? null)
          setState(viewState(v ? v.state as Partial<ViewState> : last.saved ?? START))
        }}
      />
      <Button size="sm" variant="ghost" icon="search" label={t('search')} onPress={() => setSearching(!barShown)} />
      <Menu size="sm" icon="filter" tooltip={t('filters')} variant="ghost" items={filterMenu} onSelect={(entry) => {
        setSearching(true)
        onFilter(entry)
      }} />
      {visibility.history ? <Button size="sm" onPress={visibility.toggleHistory}>{t('backToDaily')}</Button> : null}
      <DisplayPanel visibility={visibility} display={d} shown={ctx.display} groupable={groupable} props={shownProps} onChange={setDisplay} />
      <Button size="sm" variant="secondary" icon="chart" onPress={() => setAnalytics(true)}>
        {t('analytics')}
      </Button>
      {canAdd ? <Button size="sm" variant="ghost" icon="search" label={t('addExisting')} onPress={() => setAdopting(true)} /> : null}
      {canAdd ? (
        <Button size="sm" variant="primary" icon="add" onPress={() => setAdding(fresh)}>
          {t('newTask')}
        </Button>
      ) : null}
    </>
  )
  const body = (
    <>
      {!barShown && d.layout === 'board' ? (
        <FilterBar>
          <Filter id="assignee" label={t('assignees')} multiple searchable value={listOf(f.assignee)} options={[...memberOptions, { value: NONE, label: t('noAssignee') }]} onChange={(v) => setFilters({ assignee: Array.isArray(v) ? v : [] })} />
        </FilterBar>
      ) : null}
      {barShown ? (
        <FilterBar collapseAfter={1} actions={<Button size="sm" variant="ghost" icon="eye-off" label={t('hideFilters')} onPress={() => setSearching(false)} />} search={f.search} searchPlaceholder={t('searchTasks')} onSearchChange={(search) => setFilters({ search })} onClear={() => { setEstimate(''); change((v) => ({ display: { ...v.display, scope: '' }, filters: { ...viewState(null).filters, search: v.filters.search } })) }}>
          {d.scope ? <Filter id="scope" label={t('show')} value={d.scope} options={scopes} onChange={(v) => setDisplay({ scope: String(v ?? '') as Scope })} /> : null}
          {lists.map((l) => (listOf(f[l.key]).length || l.key === 'assignee' ? <Filter key={l.key} id={l.key} label={l.label} multiple searchable={l.key === 'assignee' || l.options.length > 8} value={listOf(f[l.key])} options={l.options} onChange={(v) => setFilters({ [l.key]: Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : [] })} /> : null))}
          {estimate ? <Filter id="estimate" label={t('estimate')} value={estimate} options={estimateOptions} onChange={(v) => setEstimate(String(v ?? ''))} /> : null}
          {f.type ? <Filter id="type" label={t('type')} value={f.type} options={types.map((x) => ({ value: x.id, label: x.name }))} onChange={(v) => setFilters({ type: String(v ?? '') })} /> : null}
          {ranges.map((r) => (f[r.key] !== null ? <Filter key={r.key} id={r.key} label={r.label} kind="date-range" value={f[r.key] ?? {}} onChange={(v) => setFilters({ [r.key]: v && typeof v === 'object' && !Array.isArray(v) ? { from: v.from, to: v.to } : null })} /> : null))}
        </FilterBar>
      ) : null}
      {state && d.layout === 'board' ? <BoardLayout ctx={ctx} /> : null}
      {state && (d.layout === 'list' || d.layout === 'spreadsheet') ? (
        <ListLayout
          key={JSON.stringify([d.layout, d.by, ctx.query])}
          ctx={ctx}
          me={me}
          spreadsheet={d.layout === 'spreadsheet'}
          onColumns={(hidden) => setDisplay({ props: PROPS.filter((p) => !hidden.includes(p === 'created' ? 'createdAt' : p === 'updated' ? 'updatedAt' : p)) })}
          onSort={(key, direction) => setDisplay({ order: key as OrderKey, direction: direction === usualDirection(key as OrderKey) ? '' : direction })}
        />
      ) : null}
      {state && d.layout === 'calendar' ? <CalendarLayout ctx={ctx} /> : null}
      {state && d.layout === 'timeline' ? <TimelineLayout ctx={ctx} /> : null}
      <Dialog open={openId !== null} side="right" size="lg" modal={false} title={task.data?.task.title ?? ''} toolbar={task.data ? <TaskToolbar detail={task.data} onGone={() => setOpenId(null)} /> : null} header={task.data ? <TaskHeader detail={task.data} /> : null} onClose={() => setOpenId(null)}>
        {task.data ? <TaskBody detail={task.data} /> : null}
      </Dialog>
      <AnalyticsDialog open={analytics} space={space} scope={{ kind: by, id, name }} onClose={() => setAnalytics(false)} />
      {added ? <NewTaskDialog space={space} value={adding} onChange={setAdding} onClose={() => setAdding(null)} /> : null}
      <TaskPicker open={adopting} title={t('addExisting')} space={space.id} exclude={[]} multiple busy={update.loading} onPick={adopt} onClose={() => setAdopting(false)} />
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
