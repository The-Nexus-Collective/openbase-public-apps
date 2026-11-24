import { useState } from 'react'
import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Chart, Dialog, EmptyState, Page, Section, Select, Stack, Switch, Table } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ANALYTICS_SPLIT, ANALYTICS_X, NONE, PRIORITIES, type Analytics, type AnalyticsSplit, type AnalyticsX, type Board, type Category, type GroupBy } from '../../shared/project'
import { useT, type Key, type T } from '../i18n'
import { CATEGORY_KEYS } from '../project'

const CHARTS: Array<{ by: GroupBy; key: Key }> = [
  { by: 'stage', key: 'byStage' },
  { by: 'priority', key: 'byPriorityAll' },
  { by: 'assignee', key: 'byAssignee' },
]

function GroupChart({ query, by, title }: { query: Record<string, unknown>; by: GroupBy; title: string }) {
  const { t } = useT()
  const data = useReadAction<Board>(app, 'board', { group: 'all', ...query, by, empty: true, limit: 1 }, { collections: ['tasks', 'stages'] })
  const columns = data.data?.columns ?? []
  const people = usePeople(app, { ids: by === 'assignee' ? columns.map((c) => c.id).filter((id) => id !== NONE) : [] })
  const label = (id: string, name: string) => (by === 'priority' ? t(PRIORITIES[Number(id)] ?? 'none') : by === 'assignee' ? (id === NONE ? t('noAssignee') : people.name(id)) : name)
  if (!columns.length) return null
  return (
    <Section title={title}>
      <Chart type="bar" label={title} height={180} x={columns.map((c) => label(c.id, c.name))} series={[{ name: t('tasksTotal'), values: columns.map((c) => c.total) }]} />
    </Section>
  )
}

export function AnalyticsDialog({ open, query, onClose }: { open: boolean; query: Record<string, unknown>; onClose: () => void }) {
  const { t } = useT()
  return (
    <Dialog open={open} title={t('analytics')} size="lg" onClose={onClose}>
      {open ? (
        <Stack gap="lg">
          {CHARTS.map((c) => (
            <GroupChart key={c.by} query={query} by={c.by} title={t(c.key)} />
          ))}
        </Stack>
      ) : null}
    </Dialog>
  )
}

const X_KEYS: Record<AnalyticsX, Key> = { space: 'space', state: 'state', priority: 'priority', assignee: 'assignees', label: 'labels' }
const SPLIT_KEYS: Record<AnalyticsSplit, Key> = { none: 'none', state: 'state', priority: 'priority' }

function nameOf(kind: AnalyticsX | AnalyticsSplit, id: string, name: string, t: T): string {
  if (kind === 'state') return t(CATEGORY_KEYS[id as Category])
  if (kind === 'priority') return t(PRIORITIES[Number(id)] ?? 'none')
  if (id === NONE) return t(kind === 'assignee' ? 'noAssignee' : kind === 'label' ? 'noLabel' : 'none')
  return name
}

export function WorkspaceAnalyticsPage() {
  const { t } = useT()
  const [x, setX] = useState<AnalyticsX>('space')
  const [split, setSplit] = useState<AnalyticsSplit>('state')
  const [open, setOpen] = useState(false)
  const data = useReadAction<Analytics>(app, 'workspaceAnalytics', { x, split: x === split ? 'none' : split, ...(open ? { open: true } : {}) }, { collections: ['tasks', 'spaces', 'labels'] }).data
  const shownSplit = x === split ? 'none' : split
  const labels = (data?.x ?? []).map((g) => nameOf(x, g.id, g.name, t))
  const series = (data?.split ?? []).map((s, i) => ({ name: shownSplit === 'none' ? t('tasksTotal') : nameOf(shownSplit, s.id, s.name, t), values: data?.values[i] ?? [] }))
  const title = t('tasksBy', { what: t(X_KEYS[x]) })
  return (
    <Page width="full" bar title={t('analytics')} count={data?.total} icon="chart">
      <Stack gap="lg">
        <Stack direction="horizontal" gap="sm" wrap align="end">
          <Select label={t('analyticsX')} value={x} options={ANALYTICS_X.map((v) => ({ value: v, label: t(X_KEYS[v]) }))} onChange={(v) => setX(v as AnalyticsX)} />
          <Select label={t('analyticsSplit')} value={shownSplit} options={ANALYTICS_SPLIT.filter((v) => v !== x).map((v) => ({ value: v, label: t(SPLIT_KEYS[v]) }))} onChange={(v) => setSplit(v as AnalyticsSplit)} />
          <Switch label={t('openTasksOnly')} checked={open} onChange={setOpen} />
        </Stack>
        {data && !data.total ? (
          <EmptyState icon="chart" title={t('noTasks')} />
        ) : data ? (
          <>
            <Section title={title}>
              <Chart type="bar" label={title} height={320} x={labels} series={series} />
            </Section>
            <Table
              caption={title}
              columns={[{ key: 'name', label: t(X_KEYS[x]) }, ...series.map((s, i) => ({ key: `s${i}`, label: s.name, type: 'number' as const })), ...(series.length > 1 ? [{ key: 'sum', label: t('total'), type: 'number' as const }] : [])]}
              rows={labels.map((name, xi) => ({ id: data.x[xi]!.id, name, ...Object.fromEntries(series.map((s, i) => [`s${i}`, s.values[xi] ?? 0])), sum: series.reduce((n, s) => n + (s.values[xi] ?? 0), 0) }))}
            />
          </>
        ) : null}
      </Stack>
    </Page>
  )
}
