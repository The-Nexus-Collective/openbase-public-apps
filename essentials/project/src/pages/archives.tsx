import { useState } from 'react'
import { useAction, useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Disclosure, EmptyState, Filter, FilterBar, List, ListItem, Menu, Page, Popover, Select, Stack, Switch, Text, useNavigate, type FilterValue, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES, NONE, PRIORITIES, type Board, type CycleList, type GroupBy, type Label, type Member, type ModuleSummary, type Space, type KeyedTask } from '../../shared/project'
import { archiveGroups } from '../archive-groups'
import { SPAN, useTaskPages } from '../task-pages'
import { useT, type Key } from '../i18n'
import { attempt, CATEGORY_KEYS, CATEGORY_STATES, priorityOptions } from '../project'

type Tab = 'tasks' | 'cycles' | 'modules'
type Row = { id: string; title: string; caption?: string; path: string; at?: string; start?: string | null; end?: string | null; lead?: string | null; members?: string[] | null }
const taskRow = ({ task, key }: KeyedTask): Row => ({ id: task.id, title: task.title, caption: key, path: `/tasks/${task.id}` })
type Order = 'name' | 'target'
type Range = { from?: string; to?: string } | null
type Ranges = { start: Range; end: Range }
const ARCHIVE_GROUPS: GroupBy[] = ['stage', 'cycle', 'module', 'priority', 'label', 'assignee', 'author', 'none']
const ARCHIVE_GROUP_KEYS: Partial<Record<GroupBy, Key>> = { stage: 'stage', cycle: 'cycle', module: 'modules', priority: 'priority', label: 'labels', assignee: 'assignees', author: 'createdBy', none: 'none' }
const inRange = (day: string | null | undefined, r: Range) => !r || ((!r.from || (!!day && day >= r.from)) && (!r.to || (!!day && day <= r.to)))
const asRange = (v: FilterValue | undefined): Range => (v && typeof v === 'object' && !Array.isArray(v) ? { from: v.from, to: v.to } : null)

export function ArchivesPage({ params }: { params: Record<string, string> }) {
  return <SpaceArchives id={params.id ?? ''} />
}

function SpaceArchives({ id }: { id: string }) {
  const { t } = useT()
  const navigate = useNavigate()
  const [chosen, setTab] = useState<Tab>('tasks')
  const [search, setSearch] = useState('')
  const [state, setState] = useState('')
  const [priority, setPriority] = useState('')
  const [assignee, setAssignee] = useState('')
  const [label, setLabel] = useState('')
  const [author, setAuthor] = useState('')
  const [by, setBy] = useState<GroupBy>('none')
  const [empty, setEmpty] = useState(false)
  const [dates, setDates] = useState<Ranges>({ start: null, end: null })
  const [lead, setLead] = useState('')
  const [member, setMember] = useState('')
  const [order, setOrder] = useState<Order>('target')
  const space = (useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]).find((s) => s.id === id)
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const memberships = useCollection(app, 'members', { where: { space: id }, limit: 500 }).items as unknown as Member[]
  const memberIds = [...new Set([...(space?.owners ?? []), ...memberships.map((m) => m.person)])]
  const people = usePeople(app, { ids: memberIds })
  const memberOptions = memberIds.map((p) => ({ value: p, label: people.name(p) }))
  const tab: Tab = (chosen === 'cycles' && space && !space.cycles) || (chosen === 'modules' && space && !space.modules) ? 'tasks' : chosen
  const groupable = ARCHIVE_GROUPS.filter((g) => (g !== 'cycle' || space?.cycles) && (g !== 'module' || space?.modules))
  const grouping = tab === 'tasks' && by !== 'none' && groupable.includes(by)
  const filters = { space: id, archived: true, group: 'all', ...(search.trim() ? { title: search.trim() } : {}), ...(state ? { state } : {}), ...(priority ? { priority: Number(priority) } : {}), ...(assignee === NONE ? { unassigned: true } : assignee ? { assignee } : {}), ...(label ? { label } : {}), ...(author ? { author } : {}) }
  const tasks = useTaskPages(tab === 'tasks' ? filters : null, SPAN, Infinity)
  const groups = useReadAction<Board>(app, 'board', grouping ? { ...filters, by, empty, limit: 1 } : null, { collections: ['tasks', 'stages'] })
  const sorted = grouping && groups.data?.by === by ? archiveGroups(tasks.data?.tasks ?? [], groups.data.columns, by) : undefined
  const cycles = useReadAction<CycleList>(app, 'listCycles', tab === 'cycles' ? { space: id, archived: true } : null, { collections: ['cycles', 'tasks'] })
  const modules = useReadAction<{ modules: ModuleSummary[] }>(app, 'listModules', tab === 'modules' ? { space: id, archived: true } : null, { collections: ['modules', 'tasks'] })
  const restoreTask = useAction(app, 'archiveTask')
  const restoreCycle = useAction(app, 'archiveCycle')
  const restoreModule = useAction(app, 'archiveModule')
  const remove = useAction(app, 'deleteTask')
  const [deleting, setDeleting] = useState<Row | null>(null)
  const query = search.trim().toLowerCase()
  const found = (r: Row) =>
    tab === 'tasks' ||
    ((!query || r.title.toLowerCase().includes(query)) && inRange(r.start, dates.start) && inRange(r.end, dates.end) && (!lead || r.lead === lead) && (!member || (r.members ?? []).includes(member)))
  const all: Row[] | undefined =
    tab === 'tasks'
      ? tasks.data?.tasks.map(taskRow)
      : tab === 'cycles'
        ? cycles.data?.cycles.map(({ cycle }) => ({ id: cycle.id, title: cycle.name, path: `/cycles/${cycle.id}`, start: cycle.start, end: cycle.end }))
        : modules.data?.modules.map(({ module }) => ({ id: module.id, title: module.name, path: `/modules/${module.id}`, at: module.target ?? '', start: module.start, end: module.target, lead: module.lead, members: module.members }))
  const filtered = all?.filter(found)
  const rows = tab !== 'modules' ? filtered : filtered?.slice().sort((a, b) => (order === 'name' ? a.title.localeCompare(b.title) : (a.at || '9999').localeCompare(b.at || '9999')))
  const restore = (row: string) => void attempt((tab === 'tasks' ? restoreTask : tab === 'cycles' ? restoreCycle : restoreModule).run({ id: row, archived: false }), t)
  const menu = (r: Row): MenuEntry[] => [
    { id: 'restore', label: t('unarchive'), icon: 'undo' },
    { id: 'open', label: t('openInNewTab'), icon: 'external', openInNewTab: r.path },
    { id: 'link', label: t('copyLink'), icon: 'link', share: { path: r.path, title: r.title } },
    ...(tab === 'tasks' ? [{ type: 'separator' as const }, { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const }] : []),
  ]
  const narrowed = !!(search.trim() || state || priority || assignee || label || author || lead || member || dates.start || dates.end)
  const groupName = (c: { id: string; name: string }) =>
    c.id === NONE ? (by === 'assignee' ? t('noAssignee') : by === 'label' ? t('noLabel') : by === 'cycle' ? t('noCycle') : by === 'module' ? t('noModule') : t('noCreator')) : by === 'priority' ? t(PRIORITIES[Number(c.id)] ?? 'none') : c.name
  const item = (r: Row) => <ListItem key={r.id} caption={r.caption} title={r.title} menu={menu(r)} quickActions={['restore']} onMenuSelect={(a) => (a === 'restore' ? restore(r.id) : a === 'delete' ? setDeleting(r) : undefined)} path={r.path} onPress={() => navigate(r.path)} />
  return (
    <Page
      width="full"
      bar
      title={t('archives')}
      count={tab === 'tasks' ? tasks.data?.total : rows?.length}
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, ...(space ? [{ label: space.name, path: `/spaces/${id}` }] : [])]}
      icon="archive"
      views={[
        { value: 'tasks', label: t('archivedTasksTab') },
        ...(space?.cycles ? [{ value: 'cycles', label: t('cycles') }] : []),
        ...(space?.modules ? [{ value: 'modules', label: t('modules') }] : []),
      ]}
      view={tab}
      onViewChange={(v) => setTab(v as Tab)}
      actions={
        tab === 'tasks' ? (
          <Popover size="sm" icon="sliders" label={t('display')} variant="secondary" align="end" width="sm">
            <Stack gap="md">
              <Select label={t('groupBy')} value={by} options={groupable.map((g) => ({ value: g, label: t(ARCHIVE_GROUP_KEYS[g]!) }))} onChange={(v) => setBy(v as GroupBy)} />
              <Switch label={t('showEmpty')} checked={empty} onChange={setEmpty} />
            </Stack>
          </Popover>
        ) : tab === 'modules' ? (
          <Menu
            size="sm"
            variant="ghost"
            icon="sort"
            label={t('orderBy')}
            items={[
              { id: 'target', label: t('modTarget'), checked: order === 'target' },
              { id: 'name', label: t('name'), checked: order === 'name' },
            ]}
            onSelect={(v) => setOrder(v as Order)}
          />
        ) : null
      }
    >
      <FilterBar
        search={search}
        searchPlaceholder={t('search')}
        onSearchChange={setSearch}
        onClear={() => {
          setState('')
          setPriority('')
          setAssignee('')
          setLabel('')
          setAuthor('')
          setDates({ start: null, end: null })
          setLead('')
          setMember('')
        }}
      >
        {tab === 'tasks' ? <Filter id="state" label={t('state')} value={state} options={CATEGORIES.map((c) => ({ value: c, label: t(CATEGORY_KEYS[c]) }))} onChange={(v) => setState(typeof v === 'string' ? v : '')} /> : null}
        {tab === 'tasks' ? <Filter id="priority" label={t('priority')} value={priority} options={priorityOptions(t)} onChange={(v) => setPriority(typeof v === 'string' ? v : '')} /> : null}
        {tab === 'tasks' ? <Filter id="assignee" label={t('assignees')} value={assignee} options={[...memberOptions, { value: NONE, label: t('noAssignee') }]} onChange={(v) => setAssignee(typeof v === 'string' ? v : '')} /> : null}
        {tab === 'tasks' && labels.length ? <Filter id="label" label={t('labels')} value={label} options={labels.map((l) => ({ value: l.id, label: l.name }))} onChange={(v) => setLabel(typeof v === 'string' ? v : '')} /> : null}
        {tab === 'tasks' ? <Filter id="author" label={t('createdBy')} value={author} options={memberOptions} onChange={(v) => setAuthor(typeof v === 'string' ? v : '')} /> : null}
        {tab === 'modules' ? <Filter id="lead" label={t('modLead')} value={lead} options={memberOptions} onChange={(v) => setLead(typeof v === 'string' ? v : '')} /> : null}
        {tab === 'modules' ? <Filter id="member" label={t('cycleMembers')} value={member} options={memberOptions} onChange={(v) => setMember(typeof v === 'string' ? v : '')} /> : null}
        {tab !== 'tasks' ? <Filter id="start" label={t('start')} kind="date-range" value={dates.start ?? {}} onChange={(v) => setDates({ ...dates, start: asRange(v) })} /> : null}
        {tab !== 'tasks' ? <Filter id="end" label={tab === 'cycles' ? t('endDate') : t('modTarget')} kind="date-range" value={dates.end ?? {}} onChange={(v) => setDates({ ...dates, end: asRange(v) })} /> : null}
      </FilterBar>
      {rows && !rows.length ? (
        <EmptyState icon="archive" title={narrowed ? t('nothingFound') : t('noArchived')} description={narrowed ? undefined : t('noArchivedText')} />
      ) : grouping ? (
        <Stack gap="md">
          {(sorted?.groups ?? []).map((c) => (
            <Disclosure key={c.id} variant="group" title={groupName(c)} count={c.total} state={c.stage ? CATEGORY_STATES[c.stage.category] : undefined} open>
              <List>{c.tasks.map((entry) => item(taskRow(entry)))}</List>
            </Disclosure>
          ))}
          {sorted?.remaining.length ? <List>{sorted.remaining.map((entry) => item(taskRow(entry)))}</List> : null}
        </Stack>
      ) : (
        <List>{(rows ?? []).map(item)}</List>
      )}
      {tasks.failed ? <Button variant="ghost" onPress={tasks.retry}>{t('loadMore')}</Button> : null}
      <Dialog
        open={deleting !== null}
        title={t('deleteTaskQuestion', { key: deleting?.caption ?? '' })}
        onClose={() => setDeleting(null)}
        actions={
          <>
            <Button onPress={() => setDeleting(null)}>{t('cancel')}</Button>
            <Button variant="danger" loading={remove.loading} onPress={() => deleting && void attempt(remove.run({ id: deleting.id }), t).then((ok) => ok && setDeleting(null))}>
              {t('delete')}
            </Button>
          </>
        }
      >
        <Text>{t('deleteTaskText')}</Text>
      </Dialog>
    </Page>
  )
}
