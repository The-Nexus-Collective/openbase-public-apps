import { useEffect, useState } from 'react'
import { useClient, useCollection, useMe } from '@openbase/app-sdk/react'
import app from '../openbase.app'
import { CLOSED_WINDOWS, DEFAULT_WINDOW, type ClosedWindow, type Space } from '../shared/project'
import { useT, type T } from './i18n'
import { attempt, type Layout } from './project'

export type Visibility = { closedWindow?: ClosedWindow; showCancelled?: boolean }

export function windowOptions(t: T) {
  return CLOSED_WINDOWS.map((value) => ({
    value,
    label: value === 'never' ? t('never') : value === 'today' ? t('closedToday') : value === 'always' ? t('alwaysClosed') : t('recentDays', { n: value }),
  }))
}

export function visibilityQuery(space: Space | undefined, choice: Visibility, history: boolean, layout: Layout) {
  if (history) return { closedWindow: 'always', showCancelled: true, group: 'closed', state: undefined }
  if (layout === 'calendar' || layout === 'timeline') return { closedWindow: 'always', showCancelled: true }
  return { closedWindow: choice.closedWindow ?? space?.closedWindow ?? DEFAULT_WINDOW, showCancelled: !!choice.showCancelled }
}

export function useVisibility(space: Space | undefined, view: string) {
  // Preferences belong to the viewer even for a shared view. History is temporary.
  const { t } = useT()
  const person = useMe(app).user?.id
  const client = useClient(app)
  const key = `closed:${view}`
  const records = useCollection(app, 'views', { where: { view: key, ...(person ? { person } : {}) }, limit: 1 })
  const record = records.items.find((row) => row.person === person && row.view === key)
  const [saving, setSaving] = useState(false)
  const [historyView, setHistoryView] = useState<string | null>(null)
  useEffect(() => setHistoryView(null), [view, person])
  const history = historyView === view
  const choice = (record?.filters ?? {}) as Visibility
  const ready = !!person && !!space && !records.loading && !records.refreshing && !records.error && !saving
  const change = (patch: Visibility) => {
    if (!ready || !person) return
    const filters = { ...choice, ...patch }
    setSaving(true)
    const write = record
      ? client.collection('views').update(record.id, { filters }, { expectedVersion: record.version })
      : client.collection('views').insert({ person, view: key, filters })
    void attempt(write, t).then(() => records.refresh()).catch(() => undefined).finally(() => setSaving(false))
  }
  return {
    choice, history, ready, defaultWindow: space?.closedWindow ?? DEFAULT_WINDOW,
    change,
    toggleHistory: () => setHistoryView(history ? null : view),
    query: (layout: Layout) => visibilityQuery(space, choice, history, layout),
  }
}
