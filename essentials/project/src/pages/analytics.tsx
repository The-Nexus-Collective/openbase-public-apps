import { useState } from 'react'
import { useClient, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Chart, Dialog, EmptyState, Filter, FilterBar, Grid, Heading, Page, saveFileDialog, Section, Select, Skeleton, Stack, Stat, Switch, Table, Text, useNavigate, type ChartSeries, type Tone } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ANALYTICS_X, NONE, PRIORITIES, type Analytics, type AnalyticsGroup, type AnalyticsOverview, type AnalyticsTrend, type AnalyticsX, type Category, type Space } from '../../shared/project'
import { useT, type Key, type T } from '../i18n'
import { attempt, CATEGORY_KEYS } from '../project'

type Scope = { spaces?: string[]; cycle?: string; module?: string }

const X_KEYS: Record<AnalyticsX, Key> = { stage: 'stage', state: 'stateGroup', priority: 'priority', label: 'labels', assignee: 'assignee', estimate: 'estimatePoint', cycle: 'cycle', module: 'module', closed: 'completedDate', due: 'dueDate', start: 'startDay', created: 'createdDate', space: 'space' }
const DAYS: AnalyticsX[] = ['closed', 'due', 'start', 'created']
const PRIORITY_COLORS = ['#ced4da', '#22c55e', '#eab308', '#f97316', '#ef4444']
const RESOLVED = '#198038'
const CREATED = '#1192E8'
const TABLE_STATES: Category[] = ['backlog', 'started', 'todo', 'done', 'cancelled']

function dayName(day: string, locale: string, year?: boolean): string {
  const date = new Date(`${day}T00:00:00Z`)
  const other = year ?? date.getUTCFullYear() !== new Date().getUTCFullYear()
  return date.toLocaleDateString(locale, { month: 'short', day: year ? '2-digit' : 'numeric', ...(other ? { year: 'numeric' } : {}), timeZone: 'UTC' })
}

function nameOf(kind: AnalyticsX, g: AnalyticsGroup, t: T, locale: string): string {
  if (g.id === NONE) return t(kind === 'assignee' ? 'unassigned' : 'none')
  if (kind === 'state') return t(CATEGORY_KEYS[g.id as Category])
  if (kind === 'priority') return t(PRIORITIES[Number(g.id)] ?? 'none')
  if (DAYS.includes(kind)) return dayName(g.id, locale)
  return g.name
}

function csvCell(v: string | number): string {
  const text = String(v)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function useCsv() {
  const { t } = useT()
  const client = useClient(app)
  return async (columns: Array<{ key: string; label: string }>, rows: Array<Record<string, string | number>>) => {
    const lines = [columns.map((c) => csvCell(c.label)), ...rows.map((r) => columns.map((c) => csvCell(r[c.key] ?? '')))].map((l) => l.join(','))
    const target = await saveFileDialog({ name: `${t('analytics')}-${new Date().toISOString().slice(0, 10)}.csv` })
    if (target) await attempt(client.files.save(new Blob([lines.join('\r\n')], { type: 'text/csv' }), target), t)
  }
}

function Cards({ items, columns }: { items: Array<{ key: Key; value: number | undefined }>; columns: 1 | 2 | 3 | 4 | 5 }) {
  const { t } = useT()
  return (
    <Grid columns={columns}>
      {items.map((x) => (x.value === undefined ? <Skeleton key={x.key} lines={2} /> : <Stat key={x.key} label={t(x.key)} value={String(x.value)} />))}
    </Grid>
  )
}

function SearchTable({ caption, what, columns, rows, onRowPress }: { caption: string; what: string; columns: Array<{ key: string; label: string; type?: 'number' | 'person' }>; rows: Array<Record<string, string | number> & { id: string; name: string }>; onRowPress?: (id: string) => void }) {
  const { t } = useT()
  const csv = useCsv()
  const [search, setSearch] = useState('')
  const found = rows.filter((r) => !search.trim() || r.name.toLowerCase().includes(search.trim().toLowerCase()))
  return (
    <Stack gap="sm">
      <FilterBar
        search={search}
        searchPlaceholder={t('search')}
        onSearchChange={setSearch}
        actions={
          <Stack direction="horizontal" gap="sm" align="center">
            <Text tone="muted" size="sm">{t('countOf', { n: rows.length, what })}</Text>
            <Button size="sm" variant="ghost" icon="download" onPress={() => void csv(columns, found)}>{t('exportCsv')}</Button>
          </Stack>
        }
      />
      {found.length ? <Table caption={caption} columns={columns} rows={found} onRowPress={onRowPress} /> : <EmptyState icon={search.trim() ? 'search' : 'chart'} title={search.trim() ? t('noResultsTitle') : t('analyticsEmpty')} />}
    </Stack>
  )
}

function Overview({ scope }: { scope: Scope }) {
  const { t } = useT()
  const navigate = useNavigate()
  const data = useReadAction<AnalyticsOverview>(app, 'analyticsOverview', scope, { collections: ['tasks', 'spaces', 'members', 'cycles', 'modules', 'savedViews'] }).data
  const spokes: Array<{ key: Key; value: number }> = data
    ? [
        { key: 'tasksTotal', value: data.tasks },
        { key: 'cycles', value: data.cycles },
        { key: 'modules', value: data.modules },
        { key: 'intake', value: data.intake },
        { key: 'people', value: data.people },
        { key: 'views', value: data.views },
      ]
    : []
  const percent = (a: { total: number; closed: number }) => (a.total ? Math.round((a.closed / a.total) * 100) : 0)
  return (
    <Stack gap="lg">
      <Heading>{t('overview')}</Heading>
      <Cards
        columns={4}
        items={[
          { key: 'totalUsers', value: data?.people },
          { key: 'totalAdmins', value: data?.admins },
          { key: 'totalMembers', value: data?.members },
          { key: 'totalSpaces', value: data?.spaces },
          { key: 'totalTasks', value: data?.tasks },
          { key: 'totalCycles', value: data?.cycles },
          { key: 'totalIntake', value: data?.intake },
        ]}
      />
      <Grid columns={2}>
        <Section title={t('spaceInsights')}>
          {!data ? (
            <Skeleton lines={8} />
          ) : spokes.every((s) => !s.value) ? (
            <EmptyState icon="chart" title={t('analyticsEmpty')} />
          ) : (
            <Stack gap="md">
              <Chart type="radar" label={t('spaceInsights')} height={350} x={spokes.map((s) => t(s.key))} series={[{ name: t('count'), values: spokes.map((s) => s.value) }]} />
              <Text tone="muted" size="sm">{t('summaryOfSpaces')}</Text>
              <Table
                caption={t('allSpaces')}
                columns={[{ key: 'name', label: t('trendOnCharts') }, { key: 'value', label: t('tasksTotal'), type: 'number' }]}
                rows={spokes.map((s) => ({ id: s.key, name: t(s.key), value: s.value }))}
              />
            </Stack>
          )}
        </Section>
        <Section title={t('activeSpaces')}>
          {!data ? (
            <Skeleton variant="list" lines={5} />
          ) : (
            <Table
              caption={t('activeSpaces')}
              columns={[
                { key: 'name', label: t('space') },
                { key: 'done', label: '%', type: 'badge', align: 'end', tones: Object.fromEntries(data.active.map((a): [string, Tone] => [`${percent(a)}%`, percent(a) > 50 ? 'success' : 'danger'])) },
              ]}
              rows={data.active.map((a) => ({ id: a.space.id, name: a.space.name, done: `${percent(a)}%` }))}
              onRowPress={(id) => navigate(`/spaces/${id}`)}
            />
          )}
        </Section>
      </Grid>
    </Stack>
  )
}

function Trend({ scope }: { scope: Scope }) {
  const { t, locale } = useT()
  const data = useReadAction<AnalyticsTrend>(app, 'analyticsTrend', scope, { collections: ['tasks', 'spaces', 'cycles', 'modules'] }).data
  return (
    <Section title={t('createdVsResolved')}>
      {!data ? (
        <Skeleton lines={8} />
      ) : !data.x.length || !data.created.some(Boolean) ? (
        <EmptyState icon="chart" title={t('analyticsEmpty')} />
      ) : (
        <Chart
          type="area"
          stacked
          label={t('createdVsResolved')}
          height={350}
          xLabel={t('date')}
          yLabel={t('numberOf', { what: t('tasksTotal') })}
          x={data.x.map((d) => dayName(d, locale, true))}
          series={[{ name: t('resolved'), values: data.resolved, color: RESOLVED }, { name: t('created'), values: data.created, color: CREATED }]}
        />
      )}
    </Section>
  )
}

function Customized({ scope, narrow }: { scope: Scope; narrow: boolean }) {
  const { t, locale } = useT()
  const [x, setX] = useState<AnalyticsX>('priority')
  const [split, setSplit] = useState<AnalyticsX | 'none'>('none')
  const [open, setOpen] = useState(false)
  const [metric, setMetric] = useState<'count' | 'points'>('count')
  const shownSplit = split === x ? 'none' : split
  const data = useReadAction<Analytics>(app, 'workspaceAnalytics', { ...scope, x, split: shownSplit, ...(open ? { open: true } : {}), ...(metric === 'points' ? { metric } : {}) }, { collections: ['tasks', 'spaces', 'labels', 'stages', 'estimates', 'cycles', 'modules'] }).data
  const xLabel = t(X_KEYS[x])
  const measure = metric === 'points' ? t('estimatePoints') : t('tasksTotal')
  const keep = (data?.x ?? []).map((_, i) => (data?.values ?? []).some((v) => (v[i] ?? 0) > 0))
  const groups = (data?.x ?? []).filter((_, i) => keep[i])
  const pick = (values: number[]) => values.filter((_, i) => keep[i])
  const labels = groups.map((g) => nameOf(x, g, t, locale))
  const series: ChartSeries[] =
    shownSplit === 'none'
      ? [{ name: t('count'), values: pick(data?.values[0] ?? []), ...(x === 'priority' ? { colors: groups.map((g) => PRIORITY_COLORS[Number(g.id)] ?? null) } : x === 'stage' ? { colors: groups.map((g) => g.color ?? null) } : {}) }]
      : (data?.split ?? []).map((s, i) => ({ name: nameOf(shownSplit, s, t, locale), values: pick(data?.values[i] ?? []) }))
  const splits = shownSplit === 'none' ? [] : (data?.split ?? []).map((s) => nameOf(shownSplit, s, t, locale))
  const columns = [{ key: 'name', label: xLabel }, { key: 'count', label: t('count'), type: 'number' as const }, ...splits.map((name, i) => ({ key: `s${i}`, label: name, type: 'number' as const }))]
  const rows = groups.map((g, xi) => ({ id: g.id, name: labels[xi]!, count: series.reduce((n, s) => n + (s.values[xi] ?? 0), 0), ...Object.fromEntries(splits.map((_, i) => [`s${i}`, series[i]?.values[xi] ?? 0])) }))
  const options = ANALYTICS_X.map((v) => ({ value: v, label: t(X_KEYS[v]) }))
  const controls = (
    <Stack direction="horizontal" gap="sm" wrap align="center">
      <Select value={metric} options={[{ value: 'count', label: t('tasksTotal') }, { value: 'points', label: t('estimatePoints') }]} onChange={(v) => setMetric(v as 'count' | 'points')} />
      <Select value={x} options={options.filter((o) => o.value !== shownSplit)} onChange={(v) => setX(v as AnalyticsX)} />
      <Select value={shownSplit === 'none' ? '' : shownSplit} placeholder={t('addProperty')} options={[{ value: 'none', label: t('noValue') }, ...options.filter((o) => o.value !== x)]} onChange={(v) => setSplit((v || 'none') as AnalyticsX | 'none')} />
      <Switch label={t('openTasksOnly')} checked={open} onChange={setOpen} />
    </Stack>
  )
  return (
    <Section title={t('customizedInsights')} actions={narrow ? undefined : controls}>
      <Stack gap="lg">
        {narrow ? controls : null}
        {!data ? (
          <Skeleton lines={8} />
        ) : !groups.length ? (
          <EmptyState icon="chart" title={t('analyticsEmpty')} />
        ) : (
          <>
            <Chart type="bar" stacked={shownSplit !== 'none'} label={xLabel} height={370} xLabel={xLabel} yLabel={t('numberOf', { what: measure })} x={labels} series={series} />
            <SearchTable caption={xLabel} what={xLabel} columns={columns} rows={rows} />
          </>
        )}
      </Stack>
    </Section>
  )
}

function StateTable({ scope, by, onRowPress }: { scope: Scope; by: 'space' | 'assignee'; onRowPress?: (id: string) => void }) {
  const { t, locale } = useT()
  const data = useReadAction<Analytics>(app, 'workspaceAnalytics', { ...scope, x: by, split: 'state' }, { collections: ['tasks', 'spaces'] }).data
  if (!data) return <Skeleton variant="list" lines={5} />
  const at = (c: Category) => data.split.findIndex((s) => s.id === c)
  const rows = data.x
    .map((g, xi) => ({ id: g.id, name: nameOf(by, g, t, locale), ...(by === 'assignee' ? { person: g.id === NONE ? t('unassigned') : g.id } : {}), ...Object.fromEntries(TABLE_STATES.map((c) => [c, data.values[at(c)]?.[xi] ?? 0])) }))
    .filter((r) => TABLE_STATES.some((c) => (r as Record<string, unknown>)[c]))
  const what = t(by === 'space' ? 'spaces' : 'assignees')
  const columns = [by === 'assignee' ? { key: 'person', label: t('assignee'), type: 'person' as const } : { key: 'name', label: t('space') }, ...TABLE_STATES.map((c) => ({ key: c, label: t(CATEGORY_KEYS[c]), type: 'number' as const }))]
  return <SearchTable caption={what} what={what} columns={columns} rows={rows} onRowPress={onRowPress} />
}

function WorkItems({ scope, wide, heading }: { scope: Scope; wide: boolean; heading: boolean }) {
  const { t } = useT()
  const [peek, setPeek] = useState<string | null>(null)
  const states = useReadAction<Analytics>(app, 'workspaceAnalytics', { ...scope, x: 'state' }, { collections: ['tasks', 'spaces'] }).data
  const byState = (c: Category) => (states ? (states.values[0]?.[states.x.findIndex((g) => g.id === c)] ?? 0) : undefined)
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, limit: 500 })
  const peeked = (spaces.items as unknown as Space[]).find((s) => s.id === peek)
  return (
    <Stack gap="lg">
      {heading ? <Heading>{t('archivedTasksTab')}</Heading> : null}
      <Cards
        columns={wide ? 5 : 2}
        items={[
          { key: 'totalTasks', value: states?.total },
          { key: 'startedTasks', value: byState('started') },
          { key: 'backlogTasks', value: byState('backlog') },
          { key: 'unstartedTasks', value: byState('todo') },
          { key: 'completedTasks', value: byState('done') },
        ]}
      />
      <Trend scope={scope} />
      <Customized scope={scope} narrow={!wide} />
      {scope.cycle || scope.module || (scope.spaces?.length === 1 && !heading) ? <StateTable scope={scope} by="assignee" /> : <StateTable scope={scope} by="space" onRowPress={setPeek} />}
      <Dialog open={peek !== null} side="right" size="lg" modal={false} title={peeked?.name ?? ''} onClose={() => setPeek(null)}>
        {peek ? <StateTable scope={{ spaces: [peek] }} by="assignee" /> : null}
      </Dialog>
    </Stack>
  )
}

export function AnalyticsDialog({ open, space, scope, onClose }: { open: boolean; space: Space | undefined; scope?: { kind: 'cycle' | 'module'; id: string; name: string }; onClose: () => void }) {
  const { t } = useT()
  const [expanded, setExpanded] = useState(false)
  const close = () => {
    setExpanded(false)
    onClose()
  }
  const title = scope ? t('analyticsForIn', { space: space?.name ?? '', scope: scope.name }) : t('analyticsFor', { space: space?.name ?? '' })
  return (
    <Dialog open={open} side="right" size="xl" modal={false} expanded={expanded} onExpandChange={setExpanded} title={title} onClose={close}>
      {open && space ? <WorkItems scope={{ spaces: [space.id], ...(scope ? { [scope.kind]: scope.id } : {}) }} wide={expanded} heading={false} /> : null}
    </Dialog>
  )
}

type Tab = 'overview' | 'work-items'

export function WorkspaceAnalyticsPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const tab: Tab = params.tab === 'work-items' ? 'work-items' : 'overview'
  const [only, setOnly] = useState<string[]>([])
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const all = spaces.items as unknown as Space[]
  const scope: Scope = only.length ? { spaces: only } : {}
  return (
    <Page
      width="full"
      bar
      title={t('analytics')}
      icon="chart"
      views={[
        { value: 'overview', label: t('overview') },
        { value: 'work-items', label: t('archivedTasksTab') },
      ]}
      view={tab}
      onViewChange={(v) => navigate(`/analytics/${v}`)}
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
            <Filter id="spaces" label={only.length ? t('spaces') : t('allSpaces')} multiple searchable value={only} options={all.map((s) => ({ value: s.id, label: s.name, keywords: s.key, ...(s.icon ? { icon: s.icon } : {}) }))} onChange={(v) => setOnly(Array.isArray(v) ? v : [])} />
          </FilterBar>
          {tab === 'overview' ? <Overview scope={scope} /> : <WorkItems scope={scope} wide heading />}
        </Stack>
      )}
    </Page>
  )
}
