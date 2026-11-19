import { useCallback } from 'react'
import { useCollection, useMe } from '@openbase/app-sdk/react'
import { notify, type SelectOption, type TableColumn, type Tone } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { MAX_ESTIMATES, PRIORITIES, type Category, type Estimate, type Space, type Stage } from '../shared/project'
import type { Key, T } from './i18n'

export const CATEGORY_KEYS: Record<Category, Key> = { backlog: 'backlog', todo: 'todo', started: 'inProgress', done: 'done', cancelled: 'cancelled' }
export const CATEGORY_TONES: Record<Category, Tone> = { backlog: 'neutral', todo: 'neutral', started: 'info', done: 'success', cancelled: 'warning' }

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
  return PRIORITIES.map((p, i) => ({ value: String(i), label: t(p) })).reverse()
}

export function priorityLevels(t: T): NonNullable<TableColumn['levels']> {
  return {
    '4': { bars: 3, tone: 'danger', label: t('urgent') },
    '3': { bars: 2, tone: 'warning', label: t('high') },
    '2': { bars: 1, label: t('medium') },
    '1': { bars: 0, label: t('low') },
    '0': { bars: 0, label: '' },
  }
}

export function stageOptions(stages: Stage[]): SelectOption[] {
  return stages.map((s) => ({ value: s.id, label: s.name }))
}

export function stageTones(stages: Stage[]): Record<string, Tone> {
  return Object.fromEntries(stages.map((s) => [s.name, CATEGORY_TONES[s.category]]))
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
  const record = c.items[0] as { id: string; filters?: F | null } | undefined
  const save = useCallback(
    (filters: F) => {
      if (!me || !view) return
      void (record ? c.update(record.id, { filters }) : c.insert({ person: me, view, filters })).catch(() => undefined)
    },
    [me, view, record, c],
  )
  return { saved: record?.filters ?? null, ready: !!me && !!view && !c.loading, save }
}
