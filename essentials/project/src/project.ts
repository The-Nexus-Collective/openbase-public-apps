import { useCallback, useEffect, useState } from 'react'
import { useClient, useCollection, useMe } from '@openbase/app-sdk/react'
import { notify, type SelectOption, type StateGroup, type TableColumn, type Tone } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { MAX_ESTIMATES, NONE, PRIORITIES, type Category, type Estimate, type GroupBy, type OrderKey, type Space, type Stage, type TaskGroup } from '../shared/project'
import type { Key, T } from './i18n'

export const CATEGORY_KEYS: Record<Category, Key> = { backlog: 'backlog', todo: 'todo', started: 'inProgress', done: 'done', cancelled: 'cancelled' }
export const LABEL_COLORS = ['#64748b', '#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#2563eb', '#7c3aed', '#db2777'] as const
export const CATEGORY_TONES: Record<Category, Tone> = { backlog: 'neutral', todo: 'neutral', started: 'info', done: 'success', cancelled: 'warning' }
export const CATEGORY_STATES: Record<Category, StateGroup> = { backlog: 'backlog', todo: 'unstarted', started: 'started', done: 'completed', cancelled: 'cancelled' }

export function errorText(err: unknown, t: T): string {
  const message = (err as { message?: unknown } | null)?.message
  return typeof message === 'string' && message ? message : t('failed')
}

export function attempt(run: Promise<unknown>, t: T): Promise<boolean> {
  return run.then(
    () => true,
    (err: unknown) => {
      void notify({ message: errorText(err, t), tone: 'danger' })
      return false
    },
  )
}

export function priorityOptions(t: T): SelectOption[] {
  const levels = priorityLevels(t)
  return PRIORITIES.map((p, i) => ({ value: String(i), label: t(p), level: levels[String(i)] })).reverse()
}

export function priorityLevels(t: T): NonNullable<TableColumn['levels']> {
  return {
    '4': { bars: 3, tone: 'danger', label: t('urgent'), alert: true },
    '3': { bars: 3, tone: 'warning', label: t('high') },
    '2': { bars: 2, label: t('medium') },
    '1': { bars: 1, label: t('low') },
    '0': { bars: 0, label: t('none') },
  }
}

export function stageOptions(stages: Stage[]): SelectOption[] {
  return stages.map((s) => ({ value: s.id, label: s.name, state: CATEGORY_STATES[s.category] }))
}

export function stageStates(stages: Stage[]): NonNullable<TableColumn['states']> {
  return Object.fromEntries(stages.map((s) => [s.name, { group: CATEGORY_STATES[s.category], label: s.name }]))
}

export function useEstimates(space: Space | null | undefined): Estimate[] {
  const on = !!space?.estimates
  const items = useCollection(app, 'estimates', { where: { space: space?.id ?? '' }, orderBy: { field: 'position', direction: 'asc' }, limit: MAX_ESTIMATES * 2 }).items as unknown as Estimate[]
  return on ? items : []
}

export function estimateText(estimate: Estimate | undefined, t: T): string | undefined {
  if (!estimate) return undefined
  return estimate.points != null ? t('pointsShort', { n: estimate.name }) : estimate.name
}

export function useLastView<F extends Record<string, unknown>>(view: string) {
  const me = useMe(app).user?.id
  const c = useCollection(app, 'views', me ? { where: { person: me, view }, limit: 1 } : { where: { view }, limit: 1 })
  const record = c.items.find((item) => item.person === me && item.view === view) as { id: string; filters?: F | null } | undefined
  const save = useCallback(
    (filters: F) => {
      if (!me || !view) return
      void (record ? c.update(record.id, { filters }) : c.insert({ person: me, view, filters })).catch(() => undefined)
    },
    [me, view, record, c],
  )
  return { saved: record?.filters ?? null, ready: !!me && !!view && !c.loading, save }
}

export const LAYOUTS = ['board', 'list', 'spreadsheet', 'calendar', 'timeline'] as const
export type Layout = (typeof LAYOUTS)[number]
export const PROPS = ['key', 'stage', 'assignees', 'priority', 'labels', 'estimate', 'cycle', 'modules', 'start', 'due', 'subtasks', 'attachments', 'links', 'created', 'updated'] as const
export type Prop = (typeof PROPS)[number]
export type Scope = TaskGroup | 'archived' | ''
export type Display = { layout: Layout; by: GroupBy; sub: GroupBy; order: OrderKey; direction: '' | 'asc' | 'desc'; empty: boolean; subtasks: boolean; props: Prop[]; scope: Scope }
export type Multi = string | string[]
export type Range = { from?: string; to?: string } | null
export type Filters = { search: string; stage: Multi; state: Multi; assignee: Multi; author: Multi; mention: Multi; priority: Multi; label: Multi; cycle: Multi; module: Multi; type: string; start: Range; due: Range; created: Range; updated: Range }
export const listOf = (v: Multi | null | undefined): string[] => (Array.isArray(v) ? v.filter(Boolean) : v ? [v] : [])
export type ViewState = { display: Display; filters: Filters }

export const DEFAULT_DISPLAY: Display = { layout: 'board', by: 'stage', sub: 'none', order: 'rank', direction: '', empty: true, subtasks: true, props: ['key', 'stage', 'assignees', 'priority', 'labels', 'estimate', 'due', 'updated'], scope: '' }
export const NO_FILTERS: Filters = { search: '', stage: '', state: '', assignee: '', author: '', mention: '', priority: '', label: '', cycle: '', module: '', type: '', start: null, due: null, created: null, updated: null }

export function viewState(saved: Partial<ViewState> | null | undefined): ViewState {
  const display = { ...DEFAULT_DISPLAY, ...saved?.display }
  return { display: { ...display, layout: LAYOUTS.includes(display.layout) ? display.layout : 'board' }, filters: { ...NO_FILTERS, ...saved?.filters } }
}

export type TaskGroupFilter = { by: GroupBy; id: string }

export function groupList(view: ViewState, column: TaskGroupFilter, lane?: TaskGroupFilter | null): ViewState {
  const filters = { ...view.filters }
  for (const group of [column, lane]) {
    if (!group || group.by === 'none' || group.by === 'estimate') continue
    if (group.id !== NONE || group.by === 'assignee') filters[group.by] = group.id
  }
  return { display: { ...view.display, layout: 'list', by: 'none', sub: 'none' }, filters }
}

const multi = (key: string, list: string[]) => (!list.length ? {} : { [key]: list.length === 1 ? list[0] : list })
const range = (r: Range | undefined, from: string, to: string) => ({ ...(r?.from ? { [from]: r.from } : {}), ...(r?.to ? { [to]: r.to } : {}) })

export function groupEstimate(column: TaskGroupFilter, lane?: TaskGroupFilter | null) {
  return [column, lane].find((g) => g?.by === 'estimate')?.id ?? ''
}

export function taskQuery(space: string, v: ViewState, estimate = ''): Record<string, unknown> {
  const { display: d, filters: f } = v
  const assignees = listOf(f.assignee)
  return {
    space,
    ...(d.scope === 'archived' ? { archived: true, group: 'all' } : d.scope ? { group: d.scope } : {}),
    ...(f.search.trim() ? { title: f.search.trim() } : {}),
    ...multi('stage', listOf(f.stage)),
    ...(estimate ? { estimate } : {}),
    ...multi('state', listOf(f.state)),
    ...multi('assignee', assignees.filter((id) => id !== NONE)),
    ...(assignees.includes(NONE) ? { unassigned: true } : {}),
    ...multi('author', listOf(f.author)),
    ...multi('mention', listOf(f.mention)),
    ...(listOf(f.priority).length ? { priority: listOf(f.priority).length === 1 ? Number(listOf(f.priority)[0]) : listOf(f.priority).map(Number) } : {}),
    ...multi('label', listOf(f.label)),
    ...multi('cycle', listOf(f.cycle)),
    ...multi('module', listOf(f.module)),
    ...(f.type ? { type: f.type } : {}),
    ...range(f.start, 'startFrom', 'startBy'),
    ...range(f.due, 'dueFrom', 'dueBy'),
    ...range(f.created, 'createdFrom', 'createdUntil'),
    ...range(f.updated, 'updatedFrom', 'updatedUntil'),
    ...(d.subtasks ? {} : { topLevel: true }),
    ...(d.order !== 'rank' ? { orderBy: d.order, ...(d.direction ? { direction: d.direction } : {}) } : {}),
  }
}

function offsetOf(timeZone?: string): string {
  const part = new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
  return part.replace('GMT', 'UTC')
}

export function zoneBadge(timezone: string | null | undefined): string | null {
  if (!timezone) return null
  try {
    const there = offsetOf(timezone)
    return there === offsetOf() ? null : there
  } catch {
    return null
  }
}

export function timezones(): string[] {
  return (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
}

export function useVisit(kind: 'task' | 'space', target: string | undefined) {
  const me = useMe(app).user?.id
  const client = useClient(app)
  const seen = useCollection(app, 'recents', me && target ? { where: { person: me, kind, target }, limit: 1 } : { where: { person: '' }, limit: 1 })
  const record = seen.items[0] as { id: string; target: string } | undefined
  const ready = !!me && !!target && !seen.loading && !seen.refreshing
  useEffect(() => {
    if (!ready || !me || !target) return
    const mine = record?.target === target ? record : undefined
    const at = new Date().toISOString()
    const recents = client.collection('recents')
    void (mine ? recents.update(mine.id, { at }) : recents.insert({ person: me, kind, target, at })).catch(() => undefined)
  }, [ready, target])
}

export const OPEN_SPACES = { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' as const }, limit: 200 }

export function useOpened(open: boolean): boolean {
  const [opened, setOpened] = useState(open)
  if (open && !opened) setOpened(true)
  return opened || open
}
