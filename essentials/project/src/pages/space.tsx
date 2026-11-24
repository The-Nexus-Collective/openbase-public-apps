import { useEffect, useState } from 'react'
import { prefetchReadAction, useAction, useClient, useCollection, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Command, Dialog, EmptyState, Filter, FilterBar, Menu, Page, Popover, saveFileDialog, Select, Stack, Switch, Text, Toggle, useNavigate, type IconName, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES, GROUP_BYS, NONE, ORDER_KEYS, TASK_GROUPS, type Cycle, type GroupBy, type Label, type Module, type OrderKey, type Space, type Stage, type TaskList, type TaskType } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, CATEGORY_KEYS, LAYOUTS, listOf, PROPS, priorityOptions, stageOptions, taskQuery, useEstimates, useLastView, useVisit, viewState, type Display, type Filters, type Layout, type Prop, type Scope, type ViewState } from '../project'
import { AnalyticsDialog } from './analytics'
import { EMPTY_TASK, NewTaskDialog, type NewTask } from './drafts'
import { BoardLayout, CalendarLayout, firstRead, ListLayout, TimelineLayout, type Context } from './layouts'
import { TaskPanel, useTask } from './task'
import { useSavedViews, ViewsMenu } from './views'

const PREFETCH_AFTER_MS = 800
const LAYOUT_ICONS: Record<Layout, IconName> = { board: 'kanban', list: 'list', spreadsheet: 'sheet', calendar: 'calendar', timeline: 'gantt' }
const LAYOUT_KEYS: Record<Layout, Key> = { board: 'board', list: 'layoutList', spreadsheet: 'layoutSpreadsheet', calendar: 'layoutCalendar', timeline: 'layoutTimeline' }
const GROUP_KEYS: Record<GroupBy, Key> = { stage: 'stage', priority: 'priority', assignee: 'assignees', label: 'labels', cycle: 'cycle', module: 'modules', estimate: 'estimate', none: 'none' }
const USUAL_DIRECTION: Record<OrderKey, 'asc' | 'desc'> = { rank: 'asc', priority: 'desc', createdAt: 'desc', updatedAt: 'desc', start: 'asc', due: 'asc' }
const ORDER_LABELS: Record<OrderKey, Key> = { rank: 'orderManual', priority: 'priority', createdAt: 'created', updatedAt: 'updated', start: 'start', due: 'due' }
const PROP_KEYS: Record<Prop, Key> = { key: 'key', stage: 'stage', assignees: 'assignees', priority: 'priority', labels: 'labels', estimate: 'estimate', cycle: 'cycle', modules: 'modules', start: 'start', due: 'due', subtasks: 'subtaskCount', attachments: 'attachmentCount', links: 'linkCount', created: 'created', updated: 'updated' }
type ListKey = 'stage' | 'state' | 'assignee' | 'author' | 'priority' | 'label' | 'cycle' | 'module'
type RangeKey = 'start' | 'due' | 'created' | 'updated'
const SCOPE_KEYS: Record<Exclude<Scope, ''>, Key> = { active: 'active', backlog: 'backlog', closed: 'closed', all: 'all', archived: 'archivedTasks' }

export function SpacePage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const me = useMe(app).user?.id
  const id = params.id ?? ''
  const [view, setView] = useState<ViewState>(() => viewState(null))
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState<NewTask | null>(null)
  const last = useLastView<ViewState>(`space:${id}`)
  const [applied, setApplied] = useState('')
  const [active, setActive] = useState<string | null>(null)
  const saved = useSavedViews(id || null).data?.views
  useEffect(() => {
    if (!last.ready || applied === id || (params.view && !saved)) return
    const chosen = params.view ? saved?.find((v) => v.id === params.view) : undefined
    setView(viewState(chosen ? (chosen.state as Partial<ViewState>) : last.saved))
    setActive(chosen?.id ?? null)
    setApplied(id)
  }, [last.ready, last.saved, id, applied, params.view, saved])
  useEffect(() => {
    if (applied === id && JSON.stringify(viewState(last.saved)) !== JSON.stringify(view)) last.save(view)
  }, [applied, id, view])
  const spaceRead = useReadAction<TaskList>(app, 'listTasks', id ? { space: id, limit: 1 } : null, { collections: ['spaces'] })
  const space = spaceRead.data?.space as Space | undefined
  useVisit('space', space?.id)
  const reading = space && applied === id ? JSON.stringify({ ...view, display: { ...view.display, layout: '' } }) : ''
  useEffect(() => {
    if (!reading) return
    const timer = setTimeout(() => {
      const at = { query: taskQuery(id, view), display: view.display }
      for (const layout of LAYOUTS) {
        if (layout === view.display.layout) continue
        const { name, input } = firstRead(at, layout)
        void prefetchReadAction(app, name, input)
      }
    }, PREFETCH_AFTER_MS)
    return () => clearTimeout(timer)
  }, [reading])
  const stages = useCollection(app, 'stages', { where: { space: id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const cycles = useCollection(app, 'cycles', { where: { space: id, archived: null }, orderBy: { field: 'start', direction: 'desc' }, limit: 100 }).items as unknown as Cycle[]
  const modules = useCollection(app, 'modules', { where: { space: id, archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 100 }).items as unknown as Module[]
  const estimates = useEstimates(space)
  const types = useCollection(app, 'taskTypes', { where: { space: id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as TaskType[]
  const memberships = useCollection(app, 'members', { where: { space: id }, limit: 500 }).items as unknown as Array<{ person: string }>
  const memberIds = [...new Set([...(space?.owners ?? []), ...memberships.map((m) => m.person)])]
  const people = usePeople(app, { ids: memberIds })
  const [searching, setSearching] = useState(false)
  const [analytics, setAnalytics] = useState(false)
  const open = useTask(openId)
  const exportTasks = useAction(app, 'exportTasks')
  const favorite = useAction(app, 'favoriteSpace')
  const client = useClient(app)
  if (!space) return <Page title={t('space')}>{spaceRead.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  const starred = !!me && !!space.favorites?.includes(me)
  const d = view.display
  const f = view.filters
  const setDisplay = (patch: Partial<Display>) => setView((v) => ({ ...v, display: { ...v.display, ...patch } }))
  const setFilters = (patch: Partial<Filters>) => setView((v) => ({ ...v, filters: { ...v.filters, ...patch } }))
  const groupable = GROUP_BYS.filter((g) => (g !== 'cycle' || space.cycles) && (g !== 'module' || space.modules) && (g !== 'estimate' || space.estimates))
  const memberOptions = [...memberIds].sort((a, b) => (a === me ? -1 : b === me ? 1 : people.name(a).localeCompare(people.name(b)))).map((p) => ({ value: p, label: people.name(p) }))
  const lists: Array<{ key: ListKey; label: string; options: Array<{ value: string; label: string; icon?: IconName }> }> = [
    { key: 'stage', label: t('stage'), options: stageOptions(stages) },
    { key: 'state', label: t('stateGroup'), options: CATEGORIES.map((c) => ({ value: c, label: t(CATEGORY_KEYS[c]) })) },
    { key: 'assignee', label: t('assignees'), options: [...memberOptions, { value: NONE, label: t('noAssignee') }] },
    { key: 'priority', label: t('priority'), options: priorityOptions(t) },
    ...(labels.length ? [{ key: 'label' as const, label: t('labels'), options: labels.map((l) => ({ value: l.id, label: l.name })) }] : []),
    ...(space.cycles && cycles.length ? [{ key: 'cycle' as const, label: t('cycle'), options: cycles.map((c) => ({ value: c.id, label: c.name })) }] : []),
    ...(space.modules && modules.length ? [{ key: 'module' as const, label: t('modules'), options: modules.map((m) => ({ value: m.id, label: m.name })) }] : []),
    { key: 'author', label: t('createdBy'), options: memberOptions },
  ]
  const ranges: Array<{ key: RangeKey; label: string }> = [
    { key: 'start', label: t('start') },
    { key: 'due', label: t('due') },
    { key: 'created', label: t('created') },
    { key: 'updated', label: t('updated') },
  ]
  const filterMenu: MenuEntry[] = [
    { id: 'scope', label: t('show'), items: [...TASK_GROUPS, 'archived' as const].map((g) => ({ id: `scope:${g}`, label: t(SCOPE_KEYS[g]), checked: d.scope === g })) },
    ...lists.map((l) => ({ id: l.key, label: l.label, items: l.options.map((o) => ({ id: `${l.key}:${o.value}`, label: o.label, checked: listOf(f[l.key]).includes(o.value) })) })),
    ...(types.length ? [{ id: 'type', label: t('type'), items: types.map((x) => ({ id: `type:${x.id}`, label: x.name, icon: x.icon ?? undefined, checked: f.type === x.id })) }] : []),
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
  const displayPanel = (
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
        {d.layout === 'calendar' || d.layout === 'spreadsheet' ? null : <Select label={t('groupBy')} value={d.by} options={groupOptions(groupable)} onChange={(by) => setDisplay({ by: by as GroupBy, ...(d.sub === by ? { sub: 'none' as const } : {}) })} />}
        {d.layout === 'board' ? <Select label={t('subGroupBy')} value={d.sub} options={groupOptions(groupable.filter((g) => g !== d.by))} onChange={(sub) => setDisplay({ sub: sub as GroupBy })} /> : null}
        {d.layout === 'board' || d.layout === 'list' || d.layout === 'spreadsheet' ? <Select label={t('orderBy')} value={d.order} options={ORDER_KEYS.map((o) => ({ value: o, label: t(ORDER_LABELS[o]) }))} onChange={(order) => setDisplay({ order: order as OrderKey })} /> : null}
        {(d.layout === 'board' || d.layout === 'list' || d.layout === 'spreadsheet') && d.order !== 'rank' ? <Select label={t('direction')} value={d.direction || USUAL_DIRECTION[d.order]} options={[{ value: 'asc', label: t('ascending') }, { value: 'desc', label: t('descending') }]} onChange={(direction) => setDisplay({ direction: direction === USUAL_DIRECTION[d.order] ? '' : (direction as 'asc' | 'desc') })} /> : null}
        <Switch label={t('showSubtasks')} checked={d.subtasks} onChange={(subtasks) => setDisplay({ subtasks })} />
        <Switch label={t('showEmpty')} checked={d.empty} onChange={(empty) => setDisplay({ empty })} />
      </Stack>
    </Popover>
  )
  const ctx: Context = {
    space,
    stages,
    labels,
    cycles,
    modules,
    estimates,
    types,
    display: d,
    query: taskQuery(space.id, view),
    openId,
    onOpen: setOpenId,
    onCreateOn: (due) => setCreating({ ...EMPTY_TASK, due }),
    onShowGroup: (by, value) =>
      setView((v) => ({
        display: { ...v.display, layout: 'list', by: 'none', scope: v.display.scope || 'all' },
        filters: {
          ...v.filters,
          ...(by === 'stage' ? { stage: value } : by === 'priority' ? { priority: value } : by === 'assignee' ? { assignee: value } : by === 'label' && value !== NONE ? { label: value } : by === 'cycle' && value !== NONE ? { cycle: value } : by === 'module' && value !== NONE ? { module: value } : {}),
        },
      })),
  }
  const exportAs = async (format: 'csv' | 'json') => {
    const out = await exportTasks.run({ ...taskQuery(space.id, view), format }).catch((err: unknown) => void attempt(Promise.reject(err), t))
    if (!out) return
    const file = out as { name: string; type: string; content: string }
    const target = await saveFileDialog({ name: file.name })
    if (target) await attempt(client.files.save(new Blob([file.content], { type: file.type }), target), t)
  }
  return (
    <Page
      title={t('spaceTasks')}
      subtitle={space.key}
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}/overview` }]}
      width="full"
      bar
      count={spaceRead.data?.total}
      icon="list"
      views={LAYOUTS.map((l) => ({ value: l, label: t(LAYOUT_KEYS[l]), icon: LAYOUT_ICONS[l] }))}
      view={d.layout}
      onViewChange={(v) => setDisplay({ layout: v as Layout })}
      actions={
        <>
          <ViewsMenu space={space.id} state={view} active={active} onApply={(v) => {
            setActive(v?.id ?? null)
            if (v) setView(viewState(v.state as Partial<ViewState>))
          }} />
          <Button size="sm" variant="ghost" icon="search" label={t('search')} onPress={() => setSearching(!searching)} />
          <Menu size="sm" icon="filter" tooltip={t('filters')} variant="ghost" items={filterMenu} onSelect={onFilter} />
          {displayPanel}
          <Button size="sm" variant="secondary" icon="chart" onPress={() => setAnalytics(true)}>
            {t('analytics')}
          </Button>
          <Button size="sm" variant="primary" icon="add" disabled={!!space.archived} onPress={() => setCreating(EMPTY_TASK)}>
            {t('newTask')}
          </Button>
          <Menu
            size="sm"
            icon="more"
            tooltip={t('space')}
            variant="ghost"
            items={[
              ...(space.cycles ? [{ id: 'cycles', label: t('cycles'), icon: 'calendar' as const }] : []),
              ...(space.modules ? [{ id: 'modules', label: t('modules'), icon: 'layout' as const }] : []),
              ...(space.intake ? [{ id: 'intake', label: t('intake'), icon: 'inbox' as const }] : []),
              { id: 'export', label: t('exportTasks'), icon: 'download', items: [{ id: 'export:csv', label: 'CSV' }, { id: 'export:json', label: 'JSON' }] },
              { id: 'archives', label: t('archives'), icon: 'archive' },
              { id: 'settings', label: t('settings'), icon: 'settings' },
              starred ? { id: 'unstar', label: t('unstarSpace'), icon: 'star-filled' } : { id: 'star', label: t('starSpace'), icon: 'star' },
              { id: 'share', label: t('share'), icon: 'share', share: { path: `/spaces/${space.id}`, title: space.name } },
              ...(me && !space.owners.includes(me) && memberships.some((m) => m.person === me) ? [{ type: 'separator' as const }, { id: 'leave', label: t('leaveSpace'), icon: 'arrow-right' as const, tone: 'danger' as const }] : []),
            ]}
            onSelect={(a) => {
              if (a.startsWith('export:')) void exportAs(a.slice(7) as 'csv' | 'json')
              else if (a === 'leave' && me) void attempt(client.action('removeMember', { space: space.id, person: me }), t).then((ok) => ok && navigate('/spaces'))
              else if (a === 'star' || a === 'unstar') void attempt(favorite.run({ id: space.id, on: a === 'star' }), t)
              else if (a !== 'share') navigate(`/spaces/${space.id}/${a}`)
            }}
          />
        </>
      }
    >
      <Command label={t('newTask')} shortcut="c" icon="add" disabled={!!space.archived} onRun={() => setCreating(EMPTY_TASK)} />
      <Command label={t('search')} shortcut="/" icon="search" onRun={() => setSearching(true)} />
      <Command label={t('analytics')} icon="chart" onRun={() => setAnalytics(true)} />
      {LAYOUTS.map((l) => (
        <Command key={l} label={t(LAYOUT_KEYS[l])} icon={LAYOUT_ICONS[l]} group={t('display')} disabled={d.layout === l} onRun={() => setDisplay({ layout: l })} />
      ))}
      {space.archived ? <Banner tone="warning">{t('spaceArchived')}</Banner> : null}
      {searching || f.search || filtered ? (
        <FilterBar collapseAfter={0} search={f.search} searchPlaceholder={t('searchTasks')} onSearchChange={(search) => setFilters({ search })} onClear={() => setView((v) => ({ display: { ...v.display, scope: '' }, filters: { ...viewState(null).filters, search: v.filters.search } }))}>
          {d.scope ? <Filter id="scope" label={t('show')} value={d.scope} options={[...TASK_GROUPS, 'archived' as const].map((g) => ({ value: g, label: t(SCOPE_KEYS[g]) }))} onChange={(v) => setDisplay({ scope: String(v ?? '') as Scope })} /> : null}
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
      <TaskPanel openId={openId} read={open} onClose={() => setOpenId(null)} onOpen={setOpenId} />
      <AnalyticsDialog open={analytics} query={ctx.query} onClose={() => setAnalytics(false)} />
      <NewTaskDialog space={space} value={creating} onChange={setCreating} onClose={() => setCreating(null)} />
    </Page>
  )
}
