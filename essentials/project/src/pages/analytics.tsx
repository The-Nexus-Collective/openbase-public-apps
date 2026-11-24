import { useState } from 'react'
import { useClient, useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Chart, Dialog, EmptyState, Filter, FilterBar, Grid, List, ListItem, Page, saveFileDialog, Section, Select, Stack, Stat, Switch, Table, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ANALYTICS_SPLIT, ANALYTICS_X, NONE, PRIORITIES, type Analytics, type AnalyticsOverview, type AnalyticsSplit, type AnalyticsX, type Board, type Category, type GroupBy, type Space } from '../../shared/project'
import { useT, type Key, type T } from '../i18n'
import { attempt, CATEGORY_KEYS } from '../project'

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

function csvCell(v: string | number): string {
  const text = String(v)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

type Tab = 'overview' | 'tasks'

function Overview({ scope }: { scope: Record<string, unknown> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const data = useReadAction<AnalyticsOverview>(app, 'analyticsOverview', scope, { collections: ['tasks', 'spaces', 'members', 'cycles', 'modules'] }).data
  if (!data) return null
  const totals: Array<{ key: Key; value: number }> = [
    { key: 'spaces', value: data.spaces },
    { key: 'people', value: data.people },
    { key: 'tasksTotal', value: data.tasks },
    { key: 'cycles', value: data.cycles },
    { key: 'modules', value: data.modules },
    { key: 'intake', value: data.intake },
  ]
  return (
    <Stack gap="lg">
      <Grid columns={3}>
        {totals.map((x) => (
          <Stat key={x.key} label={t(x.key)} value={String(x.value)} />
        ))}
      </Grid>
      <Section title={t('activeSpaces')} description={t('activeSpacesText')}>
        {data.active.length ? (
          <List>
            {data.active.map(({ space, open }) => (
              <ListItem key={space.id} icon={space.icon ?? 'folder'} caption={space.key} title={space.name} meta={t('openTasksN', { n: open })} onPress={() => navigate(`/spaces/${space.id}`)} />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t('noTasks')}</Text>
        )}
      </Section>
    </Stack>
  )
}

function WorkItems({ scope }: { scope: Record<string, unknown> }) {
  const { t, locale } = useT()
  const client = useClient(app)
  const [x, setX] = useState<AnalyticsX>('space')
  const [split, setSplit] = useState<AnalyticsSplit>('state')
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [peek, setPeek] = useState<string | null>(null)
  const [metric, setMetric] = useState<'count' | 'points'>('count')
  const peeked = useReadAction<Analytics>(app, 'workspaceAnalytics', peek ? { spaces: [peek], x: 'assignee', split: 'state' } : null, { collections: ['tasks', 'spaces'] }).data
  const data = useReadAction<Analytics>(app, 'workspaceAnalytics', { ...scope, x, split: x === split ? 'none' : split, ...(open ? { open: true } : {}), ...(metric === 'points' ? { metric } : {}) }, { collections: ['tasks', 'spaces', 'labels'] }).data
  const states = useReadAction<Analytics>(app, 'workspaceAnalytics', { ...scope, x: 'state' }, { collections: ['tasks', 'spaces'] }).data
  const trend = useReadAction<AnalyticsOverview>(app, 'analyticsOverview', scope, { collections: ['tasks', 'spaces'] }).data?.trend
  const shownSplit = x === split ? 'none' : split
  const labels = (data?.x ?? []).map((g) => nameOf(x, g.id, g.name, t))
  const series = (data?.split ?? []).map((s, i) => ({ name: shownSplit === 'none' ? t('tasksTotal') : nameOf(shownSplit, s.id, s.name, t), values: data?.values[i] ?? [] }))
  const title = t('tasksBy', { what: t(X_KEYS[x]) })
  const columns = [{ key: 'name', label: t(X_KEYS[x]) }, ...series.map((s, i) => ({ key: `s${i}`, label: s.name, type: 'number' as const })), ...(series.length > 1 ? [{ key: 'sum', label: t('total'), type: 'number' as const }] : [])]
  const rows = labels
    .map((name, xi) => ({ id: data?.x[xi]?.id ?? String(xi), name, ...Object.fromEntries(series.map((s, i) => [`s${i}`, s.values[xi] ?? 0])), sum: series.reduce((n, s) => n + (s.values[xi] ?? 0), 0) }))
    .filter((r) => !search.trim() || r.name.toLowerCase().includes(search.trim().toLowerCase()))
  const exportCsv = async () => {
    const lines = [columns.map((c) => csvCell(c.label)), ...rows.map((r) => columns.map((c) => csvCell((r as Record<string, string | number>)[c.key] ?? '')))].map((l) => l.join(','))
    const target = await saveFileDialog({ name: `${t('analytics')}-${new Date().toISOString().slice(0, 10)}.csv` })
    if (target) await attempt(client.files.save(new Blob([lines.join('\r\n')], { type: 'text/csv' }), target), t)
  }
  const byState = (c: Category) => states?.values[0]?.[states.x.findIndex((g) => g.id === c)] ?? 0
  return (
    <Stack gap="lg">
      {states ? (
        <Grid columns={3}>
          <Stat label={t('tasksTotal')} value={String(states.total)} />
          {(['started', 'backlog', 'todo', 'done'] as const).map((c) => (
            <Stat key={c} label={t(CATEGORY_KEYS[c])} value={String(byState(c))} />
          ))}
        </Grid>
      ) : null}
      {trend ? (
        <Section title={t('createdVsClosed')}>
          <Chart
            type="area"
            label={t('createdVsClosed')}
            height={220}
            x={trend.days.map((d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short' }))}
            series={[{ name: t('created'), values: trend.created }, { name: t('closed'), values: trend.closed }]}
          />
        </Section>
      ) : null}
      <Stack direction="horizontal" gap="sm" wrap align="end">
        <Select label={t('analyticsMetric')} value={metric} options={[{ value: 'count', label: t('tasksTotal') }, { value: 'points', label: t('estimatePoints') }]} onChange={(v) => setMetric(v as 'count' | 'points')} />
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
          <FilterBar search={search} searchPlaceholder={t('search')} onSearchChange={setSearch} actions={<Button size="sm" variant="ghost" icon="download" onPress={() => void exportCsv()}>{t('exportCsv')}</Button>} />
          <Table caption={title} columns={columns} rows={rows} onRowPress={x === 'space' ? setPeek : undefined} />
          <Dialog open={peek !== null} side="right" size="lg" modal={false} title={labels[data.x.findIndex((g) => g.id === peek)] ?? ''} onClose={() => setPeek(null)}>
            {peeked ? (
              <Table
                caption={t('tasksBy', { what: t(X_KEYS.assignee) })}
                columns={[{ key: 'name', label: t(X_KEYS.assignee) }, ...peeked.split.map((s, i) => ({ key: `s${i}`, label: nameOf('state', s.id, s.name, t), type: 'number' as const }))]}
                rows={peeked.x.map((g, xi) => ({ id: g.id, name: nameOf('assignee', g.id, g.name, t), ...Object.fromEntries(peeked.split.map((_, i) => [`s${i}`, peeked.values[i]?.[xi] ?? 0])) }))}
              />
            ) : null}
          </Dialog>
        </>
      ) : null}
    </Stack>
  )
}

export function WorkspaceAnalyticsPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const [tab, setTab] = useState<Tab>('overview')
  const [only, setOnly] = useState<string[]>([])
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const all = spaces.items as unknown as Space[]
  const scope = only.length ? { spaces: only } : {}
  return (
    <Page
      width="full"
      bar
      title={t('analytics')}
      icon="chart"
      views={[
        { value: 'overview', label: t('overview') },
        { value: 'tasks', label: t('archivedTasksTab') },
      ]}
      view={tab}
      onViewChange={(v) => setTab(v as Tab)}
    >
      {!spaces.loading && !all.length ? (
        <Stack gap="md" align="center">
          <EmptyState icon="chart" title={t('noSpaces')} description={t('noSpacesText')} />
          <Button variant="primary" icon="add" onPress={() => navigate('/new-space')}>
            {t('newSpace')}
          </Button>
        </Stack>
      ) : (
        <Stack gap="lg">
          <FilterBar onClear={() => setOnly([])}>
            <Filter id="spaces" label={t('spaces')} multiple searchable value={only} options={all.map((s) => ({ value: s.id, label: s.name }))} onChange={(v) => setOnly(Array.isArray(v) ? v : [])} />
          </FilterBar>
          {tab === 'overview' ? <Overview scope={scope} /> : <WorkItems scope={scope} />}
        </Stack>
      )}
    </Page>
  )
}
