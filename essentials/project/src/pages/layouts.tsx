import { Fragment, useState, type ReactNode } from 'react'
import { useAction, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Board, Button, Calendar, Disclosure, EmptyState, List, ListItem, Menu, notify, Popover, Section, Select, SelectionBar, Stack, Switch, Table, Text, Timeline, Toggle, type BoardCard, type ListItemProperty, type MenuEntry, type TableColumn, type TableRow, type TimelineScale } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { NONE, ORDER_KEYS, PRIORITIES, type Board as BoardData, type BoardColumn, type Cycle, type Estimate, type GroupBy, type KeyedTask, type TaskCounts, type Label, type Module, type OrderKey, type Space, type Stage, type Task, type TaskType } from '../../shared/project'
import { useT, type Key, type T } from '../i18n'
import { windowOptions, type useVisibility } from '../visibility'
import { calendarQuery, PAGE, SPAN, pageRequest, useTaskPages } from '../task-pages'
import { LinkPage, sourceBatches, visibleLinks, type LinkPages } from '../timeline-links'
import type { NewTask } from './drafts'
import { useDeleteTask } from './task'
import { attempt, CATEGORY_STATES, CATEGORY_TONES, estimateText, priorityLevels, priorityOptions, stageOptions, stageStates, type Display, type TaskGroupFilter, type Layout, type Prop } from '../project'

export type Context = {
  space: Space
  stages: Stage[]
  labels: Label[]
  cycles: Cycle[]
  modules: Module[]
  estimates: Estimate[]
  types: TaskType[]
  display: Display
  query: Record<string, unknown>
  openId: string | null
  onOpen: (id: string) => void
  onShowGroup: (column: TaskGroupFilter, lane?: TaskGroupFilter | null) => void
  onCreate: (patch: Partial<NewTask>) => void
  within?: { by: 'cycle' | 'module'; id: string }
}

const shows = (d: Display, p: Prop) => d.props.includes(p)

type Reading = Pick<Context, 'query' | 'display'>
const boardInput = ({ query, display: d }: Reading, limit = BOARD_ROWS) => ({ ...query, by: d.by, ...(d.sub !== 'none' ? { sub: d.sub } : {}), empty: d.empty, limit })
const groupsInput = ({ query, display: d }: Reading, limit = GROUP_ROWS) => ({ ...query, listLayout: true, by: d.by, empty: d.empty, limit })
const timelineInput = ({ query }: Reading) => ({ ...query, orderBy: query.orderBy ?? 'rank' })
const today = () => new Date().toISOString().slice(0, 10)

export function firstRead(at: Reading, layout: Layout): { name: string; input: Record<string, unknown> } | null {
  if (layout === 'board') return { name: 'board', input: boardInput(at) }
  if (layout === 'list' && at.display.by !== 'none') return { name: 'board', input: groupsInput(at) }
  if (layout === 'list' || layout === 'spreadsheet') return { name: 'listTasks', input: pageRequest(at.query, PAGE, 0) }
  if (layout === 'calendar') {
    const query = calendarQuery(at.query, monthAround(today()))
    return query && { name: 'listTasks', input: pageRequest(query, SPAN, 0) }
  }
  return { name: 'listTasks', input: pageRequest(timelineInput(at), SPAN, 0) }
}

function groupTitle(by: GroupBy, c: { id: string; name: string }, t: T): string {
  if (c.id === NONE) return by === 'assignee' ? t('noAssignee') : by === 'label' ? t('noLabel') : by === 'cycle' ? t('noCycle') : by === 'module' ? t('noModule') : by === 'estimate' ? t('noEstimate') : by === 'author' ? t('noCreator') : t('allTasks')
  if (by === 'priority') return t(PRIORITIES[Number(c.id)] ?? 'none')
  return c.name
}

function groupPatch(by: GroupBy, id: string): Record<string, unknown> {
  if (by === 'stage') return { stage: id }
  if (by === 'priority') return { priority: Number(id) }
  if (id === NONE) return {}
  if (by === 'assignee') return { assignees: [id] }
  if (by === 'label') return { labels: [id] }
  if (by === 'module') return { modules: [id] }
  if (by === 'cycle') return { cycle: id }
  if (by === 'estimate') return { estimate: id }
  return {}
}

function groupTask(by: GroupBy, id: string): Partial<NewTask> {
  const patch = groupPatch(by, id)
  return {
    ...(typeof patch.stage === 'string' ? { stage: patch.stage } : {}),
    ...(typeof patch.priority === 'number' ? { priority: String(patch.priority) } : {}),
    ...(Array.isArray(patch.assignees) ? { assignees: patch.assignees as string[] } : {}),
    ...(Array.isArray(patch.labels) ? { labels: patch.labels as string[] } : {}),
    ...(Array.isArray(patch.modules) ? { modules: patch.modules as string[] } : {}),
    ...(typeof patch.cycle === 'string' ? { cycle: patch.cycle } : {}),
    ...(typeof patch.estimate === 'string' ? { estimate: patch.estimate } : {}),
  }
}

function quickAdd(run: Promise<{ key: string }>, t: T): void {
  void run.then(
    (made) => void notify({ message: t('taskCreated', { key: made.key }), tone: 'success' }),
    (err: unknown) => void attempt(Promise.reject(err), t),
  )
}

const GROUP_KEYS: Record<GroupBy, Key> = { stage: 'stage', priority: 'priority', assignee: 'assignees', label: 'labels', cycle: 'cycle', module: 'modules', estimate: 'estimate', author: 'createdBy', none: 'none' }
const USUAL_DIRECTION: Record<OrderKey, 'asc' | 'desc'> = { rank: 'asc', priority: 'desc', createdAt: 'desc', updatedAt: 'desc', start: 'asc', due: 'asc' }
const ORDER_LABELS: Record<OrderKey, Key> = { rank: 'orderManual', priority: 'priority', createdAt: 'created', updatedAt: 'updated', start: 'start', due: 'due' }
const PROP_KEYS: Record<Prop, Key> = { key: 'key', stage: 'stage', assignees: 'assignees', priority: 'priority', labels: 'labels', estimate: 'estimate', cycle: 'cycle', modules: 'modules', start: 'start', due: 'due', subtasks: 'subtaskCount', attachments: 'attachmentCount', links: 'linkCount', created: 'created', updated: 'updated' }

export function usualDirection(order: OrderKey): 'asc' | 'desc' {
  return USUAL_DIRECTION[order]
}

export function DisplayPanel({ display: d, shown, groupable, props, onChange, visibility }: { visibility?: ReturnType<typeof useVisibility>; display: Display; shown: Display; groupable: readonly GroupBy[]; props: readonly Prop[]; onChange: (patch: Partial<Display>) => void }) {
  const { t } = useT()
  const options = (values: readonly GroupBy[]) => values.map((g) => ({ value: g, label: t(GROUP_KEYS[g]) }))
  const windows = windowOptions(t)
  const keyOnly = d.layout === 'calendar' || d.layout === 'timeline'
  const ordered = d.layout !== 'calendar'
  const orders = ORDER_KEYS.filter((o) => d.layout === 'board' || d.layout === 'list' || o !== 'due' || d.order === 'due')
  return (
    <Popover size="sm" icon="sliders" label={t('display')} variant="secondary" align="end" width="md">
      <Stack gap="md">
        <Stack gap="xs">
          <Text size="xs" tone="muted" weight="medium">
            {t('properties')}
          </Text>
          <Stack direction="horizontal" gap="xs" wrap>
            {props.filter((p) => !keyOnly || p === 'key').map((p) => (
              <Toggle key={p} size="sm" label={t(PROP_KEYS[p])} pressed={d.props.includes(p)} onChange={(on) => onChange({ props: on ? [...d.props, p] : d.props.filter((x) => x !== p) })} />
            ))}
          </Stack>
        </Stack>
        {d.layout === 'calendar' || d.layout === 'spreadsheet' ? null : <Select label={t('groupBy')} value={shown.by} options={options(groupable)} onChange={(by) => onChange({ by: by as GroupBy, ...(d.sub === by ? { sub: 'none' as const } : {}) })} />}
        {d.layout === 'board' ? <Select label={t('subGroupBy')} value={shown.sub} options={options(groupable.filter((g) => g !== shown.by))} onChange={(sub) => onChange({ sub: sub as GroupBy })} /> : null}
        {ordered ? <Select label={t('orderBy')} value={d.order} options={orders.map((o) => ({ value: o, label: t(ORDER_LABELS[o]) }))} onChange={(order) => onChange({ order: order as OrderKey })} /> : null}
        {ordered && d.order !== 'rank' ? <Select label={t('direction')} value={d.direction || USUAL_DIRECTION[d.order]} options={[{ value: 'asc', label: t('ascending') }, { value: 'desc', label: t('descending') }]} onChange={(direction) => onChange({ direction: direction === USUAL_DIRECTION[d.order] ? '' : (direction as 'asc' | 'desc') })} /> : null}
        {visibility && !keyOnly ? (
          <>
            <Select label={t('closedVisibility')} disabled={!visibility.ready || visibility.history} value={visibility.history ? 'always' : visibility.choice.closedWindow ?? 'default'} options={[
              { value: 'default', label: t('closedSpaceDefault', { value: windows.find((o) => o.value === visibility.defaultWindow)!.label }) },
              ...windows,
            ]} onChange={(v) => visibility.change({ closedWindow: windows.find((o) => o.value === v)?.value })} />
            <Switch label={t('showCancelled')} disabled={!visibility.ready || visibility.history} checked={visibility.history || !!visibility.choice.showCancelled} onChange={(showCancelled) => visibility.change({ showCancelled })} />
            <Button size="sm" variant="ghost" onPress={visibility.toggleHistory}>{t(visibility.history ? 'backToDaily' : 'showHistory')}</Button>
          </>
        ) : null}
        <Switch label={t('showSubtasks')} checked={d.subtasks} onChange={(subtasks) => onChange({ subtasks })} />
        {d.layout === 'board' || d.layout === 'list' ? <Switch label={t('showEmpty')} checked={d.empty} onChange={(empty) => onChange({ empty })} /> : null}
      </Stack>
    </Popover>
  )
}

function movePatch(by: GroupBy, task: Task, from: string, to: string): Record<string, unknown> | null {
  if (by === 'priority') return { priority: Number(to) }
  if (by === 'cycle' || by === 'estimate') return to === NONE ? { clear: [by] } : { [by]: to }
  if (by === 'assignee') {
    const next = [...new Set([...(task.assignees ?? []).filter((p) => p !== from), ...(to === NONE ? [] : [to])])]
    return next.length ? { assignees: next } : { clear: ['assignees'] }
  }
  if (by === 'label') return { labels: [...new Set([...(task.labels ?? []).filter((l) => l !== from), ...(to === NONE ? [] : [to])])] }
  if (by === 'module') return { modules: [...new Set([...(task.modules ?? []).filter((m) => m !== from), ...(to === NONE ? [] : [to])])] }
  return null
}

function useCards(ctx: Context) {
  const chips = useChips(ctx)
  return ({ task, key, counts }: KeyedTask): BoardCard => ({
    id: task.id,
    title: task.title,
    caption: shows(ctx.display, 'key') ? key : undefined,
    properties: chips(task, counts),
  })
}

export function BoardLayout({ ctx }: { ctx: Context }) {
  const { t } = useT()
  const { display: d, space } = ctx
  const [rows, setRows] = useState(BOARD_ROWS)
  const data = useReadAction<BoardData>(app, 'board', boardInput(ctx, rows), { collections: ['tasks', 'stages'], touches: (change) => !change.record || change.record.space === space.id })
  const move = useAction(app, 'moveTask')
  const update = useAction(app, 'updateTask')
  const create = useAction<{ id: string; key: string }>(app, 'createTask')
  const card = useCards(ctx)
  const edits = useRowEdits(ctx)
  const board = (columns: BoardColumn[], lane: { by: GroupBy; id: string } | null) => (
    <Board
      fill={!lane}
      label={space.name}
      disabled={!!space.archived}
      moveLabel={t('moveTo')}
      moreLabel={rows < MAX_ROWS ? t('loadMore') : t('showAll')}
      addLabel={t('addTask')}
      activeCard={ctx.openId ?? undefined}
      columns={columns.map((c) => ({ id: c.id, title: groupTitle(d.by, c, t), state: c.stage ? CATEGORY_STATES[c.stage.category] : undefined, count: c.total, hasMore: c.total > c.tasks.length, cards: c.tasks.map(card) }))}
      cardMenu={edits.menu.filter((m) => 'id' in m && ['edit', 'link', 'newtab', 'duplicate', 'remove', 'archive', 'delete'].includes(m.id))}
      onMove={({ cardId, from, to, before, after }) => {
        const task = columns.flatMap((c) => c.tasks).find((x) => x.task.id === cardId)?.task
        if (d.by === 'stage') return attempt(move.run({ id: cardId, stage: to, ...(before ? { before } : after ? { after } : {}) }), t).then((ok) => void (ok || data.refresh()))
        const patch = task && from !== to ? movePatch(d.by, task, from, to) : null
        if (patch) return attempt(update.run({ id: cardId, ...patch }), t).then((ok) => void (ok || data.refresh()))
        return data.refresh()
      }}
      onAdd={space.archived || d.by === 'author' || lane?.by === 'author' ? undefined : ({ columnId, title }) => quickAdd(create.run({ space: space.id, title, ...groupPatch(d.by, columnId), ...(lane ? groupPatch(lane.by, lane.id) : {}) }), t)}
      onCardPress={ctx.onOpen}
      onCardPropertyChange={space.archived ? undefined : ({ cardId, id, value }) => edits.change(cardId, id, value)}
      onCardAction={({ cardId, actionId }) => {
        const found = columns.flatMap((c) => c.tasks).find((x) => x.task.id === cardId)
        edits.run(cardId, actionId, found?.task, undefined, found?.key)
      }}
      onLoadMore={(columnId) => (rows < MAX_ROWS ? setRows(Math.min(rows + BOARD_ROWS, MAX_ROWS)) : ctx.onShowGroup({ by: d.by, id: columnId }, lane))}
    />
  )
  if (!data.data) return null
  if (!data.data.lanes) return <>{board(data.data.columns, null)}{edits.dialog}</>
  return (
    <Stack gap="lg">
      {edits.dialog}
      {data.data.lanes.map((lane) => (
        <Section key={lane.id} title={`${groupTitle(d.sub, lane, t)} · ${lane.columns.reduce((n, c) => n + c.total, 0)}`}>
          {board(lane.columns, { by: d.sub, id: lane.id })}
        </Section>
      ))}
    </Stack>
  )
}

function useRows(ctx: Context) {
  const { t } = useT()
  const stageById = new Map(ctx.stages.map((s) => [s.id, s]))
  const edit = !ctx.space.archived
  const named = (list: Array<{ name: string }>) => [...new Set(list.map((x) => x.name))].map((name) => ({ value: name, label: name }))
  const sortMenu = (key: string): MenuEntry[] => [
    { id: 'asc', label: t('ascending'), icon: 'arrow-up' },
    { id: 'desc', label: t('descending'), icon: 'arrow-down' },
    ...(ctx.display.order === key ? [{ id: 'clear', label: t('clearSorting'), icon: 'x' }] : []),
  ]
  const columns: TableColumn[] = [
    { key: 'key', label: t('key'), width: 'sm', hidden: !shows(ctx.display, 'key') },
    { key: 'title', label: t('title'), ...(edit ? { editor: { type: 'text' as const } } : {}) },
    { key: 'stage', label: t('stage'), type: 'state', states: stageStates(ctx.stages), hidden: !shows(ctx.display, 'stage'), ...(edit ? { editor: { type: 'select' as const, options: stageOptions(ctx.stages).map((o) => ({ ...o, value: o.label })) } } : {}) },
    { key: 'priority', label: t('priority'), type: 'level', levels: priorityLevels(t), sortable: true, hidden: !shows(ctx.display, 'priority'), ...(edit ? { editor: { type: 'select' as const, options: priorityOptions(t) } } : {}) },
    { key: 'assignees', label: t('assignees'), type: 'people', hidden: !shows(ctx.display, 'assignees'), ...(edit ? { editor: { type: 'people' as const } } : {}) },
    { key: 'labels', label: t('labels'), type: 'tag', colors: Object.fromEntries(ctx.labels.flatMap((l) => (l.color ? [[l.name, l.color]] : []))), hidden: !shows(ctx.display, 'labels'), ...(edit ? { editor: { type: 'multi-select' as const, options: named(ctx.labels) } } : {}) },
    ...(ctx.space.estimates ? [{ key: 'estimate', label: t('estimate'), type: 'tag' as const, hidden: !shows(ctx.display, 'estimate'), ...(edit ? { editor: { type: 'select' as const, options: ctx.estimates.map((e) => ({ value: estimateText(e, t)!, label: estimateText(e, t)! })) } } : {}) }] : []),
    ...(ctx.space.cycles ? [{ key: 'cycle', label: t('cycle'), hidden: !shows(ctx.display, 'cycle'), ...(edit ? { editor: { type: 'select' as const, options: named(ctx.cycles.filter((c) => !c.completedAt)) } } : {}) }] : []),
    ...(ctx.space.modules ? [{ key: 'modules', label: t('modules'), type: 'tag' as const, hidden: !shows(ctx.display, 'modules'), ...(edit ? { editor: { type: 'multi-select' as const, options: named(ctx.modules) } } : {}) }] : []),
    { key: 'start', label: t('start'), type: 'date', sortable: true, hidden: !shows(ctx.display, 'start'), ...(edit ? { editor: { type: 'date' as const } } : {}) },
    { key: 'due', label: t('due'), type: 'date', sortable: true, hidden: !shows(ctx.display, 'due'), ...(edit ? { editor: { type: 'date' as const } } : {}) },
    { key: 'subtasks', label: t('subtaskCount'), type: 'number', hidden: !shows(ctx.display, 'subtasks') },
    { key: 'attachments', label: t('attachmentCount'), type: 'number', hidden: !shows(ctx.display, 'attachments') },
    { key: 'links', label: t('linkCount'), type: 'number', hidden: !shows(ctx.display, 'links') },
    { key: 'createdAt', label: t('created'), type: 'relative', sortable: true, hidden: !shows(ctx.display, 'created') },
    { key: 'updatedAt', label: t('updated'), type: 'relative', sortable: true, hidden: !shows(ctx.display, 'updated') },
  ]
  const sortable = (column: TableColumn): TableColumn => (column.sortable ? { ...column, menu: sortMenu(column.key) } : column)
  const idOf = (list: Array<{ id: string; name: string }>, name: unknown) => list.find((x) => x.name === name)?.id ?? null
  const ids = (list: Array<{ id: string; name: string }>, names: unknown) => (Array.isArray(names) ? names.flatMap((n) => idOf(list, n) ?? []) : [])
  const cellValue = (key: string, value: unknown): string | string[] | null => {
    if (key === 'stage') return idOf(ctx.stages, value)
    if (key === 'labels') return ids(ctx.labels, value)
    if (key === 'modules') return ids(ctx.modules, value)
    if (key === 'cycle') return idOf(ctx.cycles, value)
    if (key === 'estimate') return ctx.estimates.find((e) => estimateText(e, t) === value)?.id ?? null
    return value as string | string[] | null
  }
  const row = ({ task, key, counts }: KeyedTask): TableRow => ({
    id: task.id,
    key,
    title: task.title,
    stage: stageById.get(task.stage)?.name ?? '',
    priority: String(task.priority),
    assignees: task.assignees ?? null,
    labels: (task.labels ?? []).flatMap((l) => ctx.labels.find((x) => x.id === l)?.name ?? []),
    estimate: estimateText(ctx.estimates.find((e) => e.id === task.estimate), t) ?? null,
    cycle: ctx.cycles.find((c) => c.id === task.cycle)?.name ?? null,
    modules: (task.modules ?? []).flatMap((m) => ctx.modules.find((x) => x.id === m)?.name ?? []),
    start: task.start ?? null,
    due: task.due ?? null,
    subtasks: counts?.subtasks ?? 0,
    attachments: counts?.attachments ?? 0,
    links: counts?.links ?? 0,
    createdAt: task.createdAt,
    updatedAt: (task as { updatedAt?: string }).updatedAt ?? task.createdAt,
  })
  return { columns: columns.map(sortable), row, cellValue }
}

function useChips(ctx: Context) {
  const { t } = useT()
  const levels = priorityLevels(t)
  const stageById = new Map(ctx.stages.map((s) => [s.id, s]))
  const single: Partial<Record<GroupBy, Prop>> = { stage: 'stage', priority: 'priority', cycle: 'cycle', estimate: 'estimate' }
  const on = (p: Prop) => shows(ctx.display, p) && single[ctx.display.by] !== p
  const editable = !ctx.space.archived
  const stages = stageOptions(ctx.stages)
  const priorities = priorityOptions(t)
  const labelOptions = ctx.labels.map((l) => ({ value: l.id, label: l.name, color: l.color ?? undefined }))
  const estimateOptions = [{ value: '', label: t('none') }, ...ctx.estimates.map((e) => ({ value: e.id, label: estimateText(e, t)! }))]
  const cycleOptions = [{ value: '', label: t('noCycle') }, ...ctx.cycles.filter((c) => !c.completedAt).map((c) => ({ value: c.id, label: c.name }))]
  const moduleOptions = ctx.modules.map((m) => ({ value: m.id, label: m.name }))
  const date = (key: 'start' | 'due', value: string | null | undefined): ListItemProperty[] =>
    value
      ? [{ type: 'date', name: t(key), date: value, ...(editable ? { id: key, edit: { type: 'date' as const }, value } : {}) }]
      : editable
        ? [{ type: 'text', name: t(key), label: t(key), icon: 'calendar', id: key, edit: { type: 'date' }, value: null }]
        : []
  return (task: Task, counts?: TaskCounts): ListItemProperty[] => {
    const stage = stageById.get(task.stage)
    const estimate = estimateText(ctx.estimates.find((e) => e.id === task.estimate), t)
    const cycle = ctx.cycles.find((c) => c.id === task.cycle)?.name
    const type = task.type ? ctx.types.find((x) => x.id === task.type) : undefined
    return [
      ...(type ? [{ type: 'text' as const, name: t('type'), label: type.name, icon: type.icon ?? ('document' as const) }] : []),
      ...(on('stage') && stage ? [{ type: 'state' as const, name: t('stage'), state: { group: CATEGORY_STATES[stage.category], label: stage.name }, ...(editable ? { id: 'stage', edit: { type: 'select' as const, options: stages }, value: task.stage } : {}) }] : []),
      ...(on('priority') && (task.priority > 0 || editable) ? [{ type: 'level' as const, name: t('priority'), level: levels[String(task.priority)]!, ...(editable ? { id: 'priority', edit: { type: 'select' as const, options: priorities }, value: String(task.priority) } : {}) }] : []),
      ...(on('assignees') && (task.assignees?.length || editable) ? [{ type: 'people' as const, name: t('assignees'), people: task.assignees ?? [], ...(editable ? { id: 'assignees', edit: { type: 'people' as const } } : {}) }] : []),
      ...(on('labels') && editable ? [{ type: 'text' as const, name: t('labels'), label: (task.labels ?? []).flatMap((l) => ctx.labels.find((x) => x.id === l)?.name ?? []).join(', ') || t('labels'), icon: 'tag' as const, id: 'labels', edit: { type: 'multi-select' as const, options: labelOptions }, value: task.labels ?? [] }] : []),
      ...(on('labels') && !editable ? (task.labels ?? []).flatMap((l) => ctx.labels.find((x) => x.id === l) ?? []).map((l) => ({ type: 'tag' as const, name: t('labels'), label: l.name, color: l.color ?? undefined })) : []),
      ...(on('estimate') && ctx.space.estimates && (estimate || editable) ? [{ type: 'text' as const, name: t('estimate'), label: estimate ?? t('estimate'), icon: 'chart' as const, ...(editable ? { id: 'estimate', edit: { type: 'select' as const, options: estimateOptions }, value: task.estimate ?? '' } : {}) }] : []),
      ...(on('cycle') && ctx.space.cycles && (cycle || editable) ? [{ type: 'text' as const, name: t('cycle'), label: cycle ?? t('cycle'), icon: 'calendar' as const, ...(editable ? { id: 'cycle', edit: { type: 'select' as const, options: cycleOptions }, value: task.cycle ?? '' } : {}) }] : []),
      ...(on('modules') && ctx.space.modules && (task.modules?.length || editable) ? [{ type: 'text' as const, name: t('modules'), label: (task.modules ?? []).flatMap((m) => ctx.modules.find((x) => x.id === m)?.name ?? []).join(', ') || t('modules'), icon: 'layers' as const, ...(editable ? { id: 'modules', edit: { type: 'multi-select' as const, options: moduleOptions }, value: task.modules ?? [] } : {}) }] : []),
      ...(on('start') ? date('start', task.start) : []),
      ...(on('due') ? date('due', task.due) : []),
      ...(on('subtasks') && counts?.subtasks ? [{ type: 'text' as const, name: t('subtaskCount'), label: String(counts.subtasks), icon: 'gantt' as const }] : []),
      ...(on('attachments') && counts?.attachments ? [{ type: 'text' as const, name: t('attachmentCount'), label: String(counts.attachments), icon: 'paperclip' as const }] : []),
      ...(on('links') && counts?.links ? [{ type: 'text' as const, name: t('linkCount'), label: String(counts.links), icon: 'link' as const }] : []),
    ]
  }
}

function useRowEdits(ctx: Context) {
  const { t } = useT()
  const update = useAction(app, 'updateTask')
  const move = useAction(app, 'moveTask')
  const archive = useAction(app, 'archiveTask')
  const copy = useAction<{ id: string; key: string }>(app, 'copyTask')
  const removal = useDeleteTask()
  const open = ctx.cycles.filter((c) => !c.completedAt)
  const link: MenuEntry[] = [
    { id: 'newtab', label: t('openInNewTab'), icon: 'external', openInNewTab: '/tasks/{id}' },
    { id: 'link', label: t('copyLink'), icon: 'link', share: { path: '/tasks/{id}' } },
  ]
  const menu: MenuEntry[] = ctx.space.archived
    ? link
    : [
        { id: 'edit', label: t('edit'), icon: 'edit' },
        { id: 'stage', label: t('stage'), icon: 'layout', items: ctx.stages.map((s) => ({ id: `stage:${s.id}`, label: s.name })) },
        { id: 'priority', label: t('priority'), icon: 'chevron-up', items: PRIORITIES.map((p, i) => ({ id: `priority:${i}`, label: t(p) })).reverse() },
        { id: 'me', label: t('assignToMe'), icon: 'user' },
        ...(ctx.space.estimates ? [{ id: 'estimate', label: t('estimate'), items: [...ctx.estimates.map((e) => ({ id: `estimate:${e.id}`, label: estimateText(e, t)! })), { id: 'estimate:', label: t('none') }] }] : []),
        ...(ctx.space.cycles ? [{ id: 'cycle', label: t('cycle'), icon: 'calendar' as const, items: [...open.map((c) => ({ id: `cycle:${c.id}`, label: c.name })), { id: 'cycle:', label: t('noCycle') }] }] : []),
        { type: 'separator' as const },
        ...link,
        { id: 'duplicate', label: t('makeCopy'), icon: 'copy' },
        ...(ctx.within ? [{ id: 'remove', label: t(ctx.within.by === 'cycle' ? 'removeFromCycle' : 'removeFromModule'), icon: 'x' as const }] : []),
        { id: 'archive', label: t('archive'), icon: 'archive' },
        { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' },
      ]
  const bulkMenu = menu.filter((m) => !('id' in m) || !['edit', 'duplicate', 'delete', 'link', 'newtab'].includes(m.id))
  const closed = (task: Task) => task.state === 'done' || task.state === 'cancelled'
  const menuFor = (task: Task, key: string): MenuEntry[] =>
    menu
      .filter((m) => !('id' in m) || m.id !== 'archive' || closed(task))
      .map((m) => ('id' in m && m.id === 'link' ? { ...m, share: { path: `/tasks/${task.id}`, title: `${key} ${task.title}` } } : 'id' in m && m.id === 'newtab' ? { ...m, openInNewTab: `/tasks/${task.id}` } : m))
  const run = (rowId: string, actionId: string, task: Task | undefined, me: string | undefined, key?: string) => {
    const [what, value] = actionId.split(':') as [string, string | undefined]
    if (what === 'duplicate') return void copy.run({ id: rowId }).then((made) => void notify({ message: t('taskCreated', { key: made.key }), tone: 'success' }), (err: unknown) => void attempt(Promise.reject(err), t))
    if (what === 'delete') return removal.ask(rowId, key ?? task?.title ?? '')
    if (what === 'edit') return ctx.onOpen(rowId)
    if (what === 'remove' && ctx.within) return void attempt(update.run(ctx.within.by === 'cycle' ? { id: rowId, clear: ['cycle'] } : { id: rowId, modules: (task?.modules ?? []).filter((m) => m !== ctx.within!.id) }), t)
    if (what === 'stage') return void attempt(move.run({ id: rowId, stage: value }), t)
    if (what === 'archive') return void attempt(archive.run({ id: rowId, archived: true }), t)
    if (what === 'me') return me && task && void attempt(update.run({ id: rowId, assignees: [...new Set([...(task.assignees ?? []), me])] }), t)
    if (what === 'priority') return void attempt(update.run({ id: rowId, priority: Number(value) }), t)
    if (what === 'estimate' || what === 'cycle') return void attempt(update.run({ id: rowId, ...(value ? { [what]: value } : { clear: [what] }) }), t)
  }
  const change = (id: string, key: string, value: string | string[] | null) => {
    if (key === 'title' && typeof value === 'string' && value.trim()) return void attempt(update.run({ id, title: value }), t)
    if (key === 'stage' && typeof value === 'string') return void attempt(move.run({ id, stage: value }), t)
    if (key === 'priority') return void attempt(update.run({ id, priority: Number(value ?? 0) }), t)
    if (key === 'assignees') return void attempt(update.run({ id, assignees: Array.isArray(value) ? value : [] }), t)
    if (key === 'start' || key === 'due') return void attempt(update.run({ id, ...(value ? { [key]: value } : { clear: [key] }) }), t)
    if (key === 'labels' || key === 'modules') return void attempt(update.run({ id, [key]: Array.isArray(value) ? value : [] }), t)
    if (key === 'cycle' || key === 'estimate') return void attempt(update.run({ id, ...(value ? { [key]: value } : { clear: [key] }) }), t)
  }
  return { menu, bulkMenu, menuFor, run, change, dialog: removal.dialog }
}

const NEST_MAX = 3

function treeOrder(top: KeyedTask[], open: string[], kids: KeyedTask[]): Array<{ task: KeyedTask; depth: number }> {
  const byParent = new Map<string, KeyedTask[]>()
  for (const x of kids) if (x.task.parent) byParent.set(x.task.parent, [...(byParent.get(x.task.parent) ?? []), x])
  const out: Array<{ task: KeyedTask; depth: number }> = []
  const seen = new Set<string>()
  const walk = (x: KeyedTask, depth: number) => {
    if (seen.has(x.task.id)) return
    seen.add(x.task.id)
    out.push({ task: x, depth })
    if (open.includes(x.task.id)) for (const child of byParent.get(x.task.id) ?? []) walk(child, depth + 1)
  }
  for (const x of top) walk(x, 0)
  return out
}

function childrenQuery(query: Context['query'], parent: string | string[]) {
  const { space, closedWindow, showCancelled, group, title, archived } = query
  const history = title || group === 'all' || group === 'closed'
  return { space, parent, archived, ...(history ? { group: group === 'closed' ? 'closed' : 'all' } : { closedWindow, showCancelled }) }
}

function Subtasks({ query, parent, render }: { query: Context['query']; parent: string; render: (task: KeyedTask) => ReactNode }) {
  const read = useTaskPages(childrenQuery(query, parent), SPAN, Infinity)
  return <>{(read.data?.tasks ?? []).map(render)}</>
}

export function ListLayout({ ctx, me, spreadsheet, onColumns, onSort }: { ctx: Context; me?: string; spreadsheet: boolean; onColumns: (hidden: string[]) => void; onSort: (key: string, direction: 'asc' | 'desc') => void }) {
  const { t } = useT()
  const [page, setPage] = useState(1)
  const d = ctx.display
  const grouped = !spreadsheet && d.by !== 'none'
  const { columns, row, cellValue } = useRows(ctx)
  const edits = useRowEdits(ctx)
  const chips = useChips(ctx)
  const create = useAction<{ id: string; key: string }>(app, 'createTask')
  const add = (patch: Record<string, unknown>) => (ctx.space.archived ? undefined : (title: string) => quickAdd(create.run({ space: ctx.space.id, title, ...patch }), t))
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [groupRows, setGroupRows] = useState(GROUP_ROWS)
  const touches = (change: { record?: Record<string, unknown> }) => !change.record || change.record.space === ctx.space.id
  const list = useTaskPages(grouped ? null : ctx.query, PAGE, spreadsheet ? 1 : page, spreadsheet ? page - 1 : 0)
  const [unfolded, setUnfolded] = useState<string[]>([])
  const unfold = (id: string, on: boolean, depth: number) => (depth >= NEST_MAX ? ctx.onOpen(id) : setUnfolded(on ? [...unfolded, id] : unfolded.filter((x) => x !== id)))
  const kids = useTaskPages(spreadsheet && unfolded.length ? childrenQuery(ctx.query, unfolded) : null, SPAN, Infinity)
  const groups = useReadAction<BoardData>(app, 'board', grouped ? groupsInput(ctx, groupRows) : null, { collections: ['tasks', 'stages'], touches })
  const [picked, setPicked] = useState<string[]>([])
  const shown = [...(list.data?.tasks ?? []), ...(groups.data?.columns ?? []).flatMap((c) => c.tasks)]
  const pickedShown = picked.filter((id) => shown.some((x) => x.task.id === id))
  const toggle = (id: string, on: boolean) => setPicked((cur) => (on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id)))
  const bulk = (actionId: string) => {
    for (const id of pickedShown) edits.run(id, actionId, shown.find((x) => x.task.id === id)?.task, me)
    setPicked([])
  }
  const bar =
    pickedShown.length && edits.bulkMenu.length ? (
      <SelectionBar count={pickedShown.length} label={t('tasksSelected', { n: pickedShown.length })} onClear={() => setPicked([])}>
        <Menu size="sm" label={t('changeSelected')} items={edits.bulkMenu} onSelect={bulk} />
      </SelectionBar>
    ) : null
  const sort = SORTABLE.includes(d.order) ? { key: d.order, direction: d.direction || (d.order === 'start' || d.order === 'due' ? ('asc' as const) : ('desc' as const)) } : undefined
  const table = (tasks: KeyedTask[], extra: Record<string, unknown>) => {
    const ordered = treeOrder(tasks, unfolded, kids.data?.tasks ?? [])
    const all = ordered.map((o) => o.task)
    const depth = new Map(ordered.map((o) => [o.task.task.id, o.depth]))
    return (
      <Table
        columns={columns}
        rows={all.map(row)}
        tree={{
          depth: Object.fromEntries(depth),
          expanded: Object.fromEntries(ordered.filter((o) => o.task.counts?.subtasks).map((o) => [o.task.task.id, unfolded.includes(o.task.task.id)])),
        }}
        onRowExpand={({ rowId, expanded }) => unfold(rowId, expanded, depth.get(rowId) ?? 0)}
        emptyText={t('noTasks')}
        columnsEditable
        onColumnsChange={onColumns}
        sort={sort}
        onSortChange={(next) => onSort(next.key, next.direction)}
        onColumnMenu={({ key, id }) => (id === 'clear' ? onSort('createdAt', 'desc') : onSort(key, id === 'asc' ? 'asc' : 'desc'))}
        rowMenu={edits.menu}
        selectable={!ctx.space.archived}
        selected={pickedShown}
        onSelectionChange={setPicked}
        onRowAction={({ rowId, actionId }) => edits.run(rowId, actionId, all.find((x) => x.task.id === rowId)?.task, me, all.find((x) => x.task.id === rowId)?.key)}
        activeRow={ctx.openId ?? undefined}
        rowPath="/tasks/{id}"
        onRowPress={ctx.onOpen}
        onCellChange={ctx.space.archived ? undefined : ({ rowId, key, value }) => edits.change(rowId, key, cellValue(key, value))}
        addLabel={t('addTask')}
        onAdd={add({})}
        {...extra}
      />
    )
  }
  const item = ({ task, key, counts }: KeyedTask, depth: number): ReactNode => (
    <Fragment key={task.id}>
      <ListItem
        caption={shows(d, 'key') ? key : undefined}
        title={task.title}
        properties={chips(task, counts)}
        selected={ctx.openId === task.id}
        selectable={!ctx.space.archived}
        checked={picked.includes(task.id)}
        onCheckChange={(on) => toggle(task.id, on)}
        menu={edits.menuFor(task, key)}
        onMenuSelect={(actionId) => edits.run(task.id, actionId, task, me, key)}
        onPropertyChange={ctx.space.archived ? undefined : ({ id, value }) => edits.change(task.id, id, value)}
        path={`/tasks/${task.id}`}
        onPress={() => ctx.onOpen(task.id)}
        depth={depth}
        expanded={counts?.subtasks ? unfolded.includes(task.id) : undefined}
        onExpandChange={(on) => unfold(task.id, on, depth)}
      />
      {unfolded.includes(task.id) ? <Subtasks query={ctx.query} parent={task.id} render={(x) => item(x, depth + 1)} /> : null}
    </Fragment>
  )
  const rows = (tasks: KeyedTask[], onAdd?: (title: string) => void) => (
    <List addLabel={t('addTask')} onAdd={onAdd}>
      {tasks.map((x) => item(x, 0))}
    </List>
  )
  if (!grouped && !spreadsheet) {
    if (!list.data) return null
    if (!list.data.tasks.length) return <EmptyState icon="check" title={t('noTasks')} />
    return (
      <Stack gap="md">
        {bar}
        {edits.dialog}
        {rows(list.data.tasks, add({}))}
        {list.more ? (
          <Button variant="ghost" disabled={list.loading} onPress={() => list.failed ? list.retry() : setPage(page + 1)}>
            {t('showMore')}
          </Button>
        ) : null}
      </Stack>
    )
  }
  if (!grouped)
    return list.data ? (
      <Stack gap="md">
        {bar}
        {edits.dialog}
        {table(list.data.tasks, { caption: t('tasks', { n: list.data.total }), page, pageSize: PAGE, pageSizes: [PAGE], total: list.data.total, onPageChange: (p: { page: number }) => { setUnfolded([]); setPage(p.page) } })}
      </Stack>
    ) : null
  return (
    <Stack gap="md">
      {bar}
      {edits.dialog}
      {(groups.data?.columns ?? []).map((c) => (
        <Disclosure
          key={c.id}
          variant="group"
          title={groupTitle(d.by, c, t)}
          count={c.total}
          state={c.stage ? CATEGORY_STATES[c.stage.category] : undefined}
          open={!collapsed.includes(c.id)}
          onToggle={(open) => setCollapsed((cur) => (open ? cur.filter((id) => id !== c.id) : [...cur, c.id]))}
          actions={ctx.space.archived || d.by === 'author' ? null : <Button size="sm" variant="ghost" icon="add" label={t('addTask')} onPress={() => ctx.onCreate(groupTask(d.by, c.id))} />}
        >
          {(c.tasks.length > 0 || !ctx.space.archived) && rows(c.tasks, d.by === 'author' ? undefined : add(groupPatch(d.by, c.id)))}
          {c.total > c.tasks.length ? (
            <Button size="sm" variant="ghost" icon="chevron-down" onPress={() => (groupRows < MAX_ROWS ? setGroupRows(Math.min(groupRows + GROUP_ROWS, MAX_ROWS)) : ctx.onShowGroup({ by: d.by, id: c.id }))}>
              {groupRows < MAX_ROWS ? t('loadMore') : t('showAll')}
            </Button>
          ) : null}
        </Disclosure>
      ))}
    </Stack>
  )
}

const GROUP_ROWS = 25
const BOARD_ROWS = 50
const MAX_ROWS = 100
const SORTABLE: readonly OrderKey[] = ['priority', 'createdAt', 'updatedAt', 'start', 'due']

function monthAround(day: string): { from: string; to: string } {
  const d = new Date(`${day}T00:00:00Z`)
  const from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 7 * 86_400_000)
  const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0) + 7 * 86_400_000)
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) }
}

function shift(day: string, days: number): string {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10)
}

const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000)

export function CalendarLayout({ ctx }: { ctx: Context }) {
  const { t } = useT()
  const [range, setRange] = useState(() => monthAround(today()))
  const update = useAction(app, 'updateTask')
  const query = calendarQuery(ctx.query, range)
  const list = useTaskPages(query, SPAN, Infinity)
  const tasks = query ? (list.data?.tasks ?? []).filter(({ task }) => task.due && task.due >= query.dueFrom && task.due <= query.dueBy) : []
  return (
    <Calendar
      view="month"
      label={ctx.space.name}
      fill
      editable={!ctx.space.archived}
      events={tasks.map(({ task, key }) => ({ id: task.id, title: shows(ctx.display, 'key') ? `${key} ${task.title}` : task.title, start: task.start ?? task.due!, end: task.due!, allDay: true, tone: CATEGORY_TONES[task.state] }))}
      onSelect={ctx.onOpen}
      onNavigate={({ from, to }) => setRange({ from: from.slice(0, 10), to: to.slice(0, 10) })}
      onCreate={({ start }) => ctx.onCreate({ due: start.slice(0, 10) })}
      onMove={({ id, start }) => {
        const task = tasks.find((x) => x.task.id === id)?.task
        if (!task?.due) return
        const by = daysBetween(task.start ?? task.due, start.slice(0, 10))
        if (by) void attempt(update.run({ id, due: shift(task.due, by), ...(task.start ? { start: shift(task.start, by) } : {}) }), t)
      }}
    />
  )
}

export function TimelineLayout({ ctx }: { ctx: Context }) {
  const { t } = useT()
  const update = useAction(app, 'updateTask')
  const relate = useAction(app, 'relate')
  const [scale, setScale] = useState<TimelineScale>('month')
  const list = useTaskPages(timelineInput(ctx), SPAN, Infinity)
  const [pages, setPages] = useState<LinkPages>(() => new Map())
  const authors = usePeople(app, { ids: ctx.display.by === 'author' ? [...new Set((list.data?.tasks ?? []).flatMap((x) => (x.task.author ? [x.task.author] : [])))] : [] })
  const stageById = new Map(ctx.stages.map((s) => [s.id, s]))
  const group = (task: Task): string | undefined => {
    const by = ctx.display.by
    if (by === 'stage') return stageById.get(task.stage)?.name
    if (by === 'priority') return t(PRIORITIES[task.priority] ?? 'none')
    if (by === 'cycle') return ctx.cycles.find((c) => c.id === task.cycle)?.name ?? t('noCycle')
    if (by === 'estimate') return estimateText(ctx.estimates.find((e) => e.id === task.estimate), t) ?? t('noEstimate')
    if (by === 'label') return ctx.labels.find((l) => l.id === task.labels?.[0])?.name ?? t('noLabel')
    if (by === 'module') return ctx.modules.find((m) => m.id === task.modules?.[0])?.name ?? t('noModule')
    if (by === 'author') return task.author ? authors.name(task.author) : t('noCreator')
    return undefined
  }
  const shownIds = (list.data?.tasks ?? []).map((x) => x.task.id)
  const links = visibleLinks(shownIds, pages)
  const stageOrder = new Map(ctx.stages.map((s, i) => [s.id, i]))
  const rank = (task: Task): number => (ctx.display.by === 'stage' ? (stageOrder.get(task.stage) ?? stageOrder.size) : ctx.display.by === 'priority' ? -task.priority : 0)
  return (
    <>
      <Text size="sm" tone="muted">
        {list.data ? t('tasks', { n: list.data.total }) : '\u00a0'}
      </Text>
      {sourceBatches(shownIds).map((ids) => <LinkPage key={ids.join(',')} ids={ids} update={setPages} />)}
      {list.failed ? <Button variant="ghost" onPress={list.retry}>{t('loadMore')}</Button> : null}
      <Timeline
        label={ctx.space.name}
        fill
        scale={scale}
        onScaleChange={setScale}
        editable={!ctx.space.archived}
        activeRow={ctx.openId ?? undefined}
        rows={[...(list.data?.tasks ?? [])].sort((a, b) => rank(a.task) - rank(b.task)).map(({ task, key }) => ({ id: task.id, title: task.title, caption: shows(ctx.display, 'key') ? key : undefined, start: task.start ?? undefined, end: task.due ?? undefined, tone: CATEGORY_TONES[task.state], person: task.assignees?.[0], group: group(task) }))}
        links={links}
        onLink={ctx.space.archived ? undefined : ({ from, to }) => void attempt(relate.run({ task: from, other: to, kind: 'blocks' }), t)}
        onRowPress={ctx.onOpen}
        onMove={({ id, start, end }) => void attempt(update.run({ id, start, due: end }), t)}
      />
    </>
  )
}
