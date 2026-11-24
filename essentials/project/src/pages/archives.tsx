import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Filter, FilterBar, List, ListItem, Menu, Page, Text, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES, type CycleList, type Member, type ModuleSummary, type Space, type TaskList } from '../../shared/project'
import { useT } from '../i18n'
import { attempt, CATEGORY_KEYS, priorityOptions } from '../project'

type Tab = 'tasks' | 'cycles' | 'modules'
type Row = { id: string; title: string; caption?: string; path: string; at?: string }
type Order = 'name' | 'target'

function ArchivedSpaces() {
  const { t } = useT()
  const navigate = useNavigate()
  const me = useMe(app).user?.id
  const [search, setSearch] = useState('')
  const spaces = useCollection(app, 'spaces', { where: { archived: true }, orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const mine = useCollection(app, 'members', me ? { where: { person: me, role: 'admin' }, limit: 500 } : { where: { person: '' }, limit: 1 }).items as unknown as Member[]
  const restore = useAction(app, 'archiveSpace')
  const items = (spaces.items as unknown as Space[]).filter((s) => !search.trim() || `${s.name} ${s.key}`.toLowerCase().includes(search.trim().toLowerCase()))
  const admin = (s: Space) => !!me && (s.owners.includes(me) || mine.some((m) => m.space === s.id))
  const menu = (s: Space): MenuEntry[] => [
    { id: 'open', label: t('openInNewTab'), icon: 'external', openInNewTab: `/spaces/${s.id}` },
    { id: 'link', label: t('copyLink'), icon: 'link', share: { path: `/spaces/${s.id}`, title: s.name } },
    ...(admin(s) ? [{ id: 'restore', label: t('unarchive'), icon: 'undo' }] : []),
  ]
  return (
    <Page width="full" bar title={t('archivedSpaces')} count={spaces.loading ? undefined : spaces.items.length} icon="archive" breadcrumbs={[{ label: t('spaces'), path: '/spaces' }]}>
      <FilterBar search={search} searchPlaceholder={t('searchSpaces')} onSearchChange={setSearch} />
      {!spaces.loading && !items.length ? (
        <EmptyState icon="archive" title={spaces.items.length ? t('nothingFound') : t('noArchivedSpaces')} description={spaces.items.length ? undefined : t('noArchivedSpacesText')} />
      ) : (
        <List>
          {items.map((s) => (
            <ListItem
              key={s.id}
              icon={s.icon ?? 'folder'}
              caption={s.key}
              title={s.name}
              marker="archive"
              markerLabel={t('archivedMark')}
              menu={menu(s)}
              quickActions={admin(s) ? ['restore'] : []}
              onMenuSelect={(id) => (id === 'restore' ? void attempt(restore.run({ id: s.id, archived: false }), t) : undefined)}
              onPress={() => navigate(`/spaces/${s.id}`)}
            />
          ))}
        </List>
      )}
    </Page>
  )
}

export function ArchivesPage({ params }: { params: Record<string, string> }) {
  return params.id ? <SpaceArchives id={params.id} /> : <ArchivedSpaces />
}

function SpaceArchives({ id }: { id: string }) {
  const { t } = useT()
  const navigate = useNavigate()
  const [chosen, setTab] = useState<Tab>('tasks')
  const [search, setSearch] = useState('')
  const [state, setState] = useState('')
  const [priority, setPriority] = useState('')
  const [order, setOrder] = useState<Order>('target')
  const space = (useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]).find((s) => s.id === id)
  const tab: Tab = (chosen === 'cycles' && space && !space.cycles) || (chosen === 'modules' && space && !space.modules) ? 'tasks' : chosen
  const tasks = useReadAction<TaskList>(
    app,
    'listTasks',
    tab === 'tasks' ? { space: id, archived: true, group: 'all', limit: 200, ...(search.trim() ? { title: search.trim() } : {}), ...(state ? { state } : {}), ...(priority ? { priority: Number(priority) } : {}) } : null,
    { collections: ['tasks'] },
  )
  const cycles = useReadAction<CycleList>(app, 'listCycles', tab === 'cycles' ? { space: id, archived: true } : null, { collections: ['cycles', 'tasks'] })
  const modules = useReadAction<{ modules: ModuleSummary[] }>(app, 'listModules', tab === 'modules' ? { space: id, archived: true } : null, { collections: ['modules', 'tasks'] })
  const restoreTask = useAction(app, 'archiveTask')
  const restoreCycle = useAction(app, 'archiveCycle')
  const restoreModule = useAction(app, 'archiveModule')
  const remove = useAction(app, 'deleteTask')
  const [deleting, setDeleting] = useState<Row | null>(null)
  const query = search.trim().toLowerCase()
  const found = (r: Row) => tab === 'tasks' || !query || r.title.toLowerCase().includes(query)
  const all: Row[] | undefined =
    tab === 'tasks'
      ? tasks.data?.tasks.map(({ task, key }) => ({ id: task.id, title: task.title, caption: key, path: `/tasks/${task.id}` }))
      : tab === 'cycles'
        ? cycles.data?.cycles.map(({ cycle }) => ({ id: cycle.id, title: cycle.name, path: `/cycles/${cycle.id}` }))
        : modules.data?.modules.map(({ module }) => ({ id: module.id, title: module.name, path: `/modules/${module.id}`, at: module.target ?? '' }))
  const filtered = all?.filter(found)
  const rows = tab !== 'modules' ? filtered : filtered?.slice().sort((a, b) => (order === 'name' ? a.title.localeCompare(b.title) : (a.at || '9999').localeCompare(b.at || '9999')))
  const restore = (row: string) => void attempt((tab === 'tasks' ? restoreTask : tab === 'cycles' ? restoreCycle : restoreModule).run({ id: row, archived: false }), t)
  const menu = (r: Row): MenuEntry[] => [
    { id: 'restore', label: t('unarchive'), icon: 'undo' },
    { id: 'open', label: t('openInNewTab'), icon: 'external', openInNewTab: r.path },
    { id: 'link', label: t('copyLink'), icon: 'link', share: { path: r.path, title: r.title } },
    ...(tab === 'tasks' ? [{ type: 'separator' as const }, { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const }] : []),
  ]
  return (
    <Page
      width="full"
      bar
      title={t('archives')}
      count={rows?.length}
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
        tab === 'modules' ? (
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
        }}
      >
        {tab === 'tasks' ? <Filter id="state" label={t('state')} value={state} options={CATEGORIES.map((c) => ({ value: c, label: t(CATEGORY_KEYS[c]) }))} onChange={(v) => setState(typeof v === 'string' ? v : '')} /> : null}
        {tab === 'tasks' ? <Filter id="priority" label={t('priority')} value={priority} options={priorityOptions(t)} onChange={(v) => setPriority(typeof v === 'string' ? v : '')} /> : null}
      </FilterBar>
      {rows && !rows.length ? (
        <EmptyState icon="archive" title={search.trim() || state || priority ? t('nothingFound') : t('noArchived')} description={search.trim() || state || priority ? undefined : t('noArchivedText')} />
      ) : (
        <List>
          {(rows ?? []).map((r) => (
            <ListItem key={r.id} caption={r.caption} title={r.title} menu={menu(r)} quickActions={['restore']} onMenuSelect={(a) => (a === 'restore' ? restore(r.id) : a === 'delete' ? setDeleting(r) : undefined)} onPress={() => navigate(r.path)} />
          ))}
        </List>
      )}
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
