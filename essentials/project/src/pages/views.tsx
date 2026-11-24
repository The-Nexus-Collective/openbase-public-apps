import { useEffect, useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Filter, FilterBar, Form, List, ListItem, Menu, notify, Page, Select, Stack, Switch, Table, TextField, useNavigate, type FilterValue, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES, GROUP_BYS, MINE, SPACE_ICONS, TASK_GROUPS, type KeyedTask, type Label, type Member, type Mine, type SavedView, type Space } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, CATEGORY_KEYS, LAYOUTS, listOf, priorityLevels, priorityOptions, PROPS, taskQuery, viewState, type Layout, type Prop, type Scope, type ViewState } from '../project'
import { DisplayPanel } from './layouts'
import { TaskBody, TaskHeader, TaskToolbar, useDeleteTask, useTask } from './task'

export function useSavedViews(space: string | null) {
  return useReadAction<{ views: SavedView[] }>(app, 'listViews', space ? { space } : { workspace: true }, { collections: ['savedViews'] })
}

const LAYOUT_KEYS: Record<Layout, Key> = { board: 'board', list: 'layoutList', spreadsheet: 'layoutSpreadsheet', calendar: 'layoutCalendar', timeline: 'layoutTimeline' }

type Draft = { id: string | null; name: string; description: string; icon: string; shared: boolean; state: Record<string, unknown> }

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map((k) => `${JSON.stringify(k)}:${stable(record[k])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function sameState(a: object, b: object): boolean {
  return stable({ ...a, ...viewState(a as Partial<ViewState>) }) === stable({ ...b, ...viewState(b as Partial<ViewState>) })
}

const pathOf = (v: SavedView) => (v.space ? `/spaces/${v.space}/views/${v.id}` : `/views/${v.id}`)

function draftOf(v: SavedView): Draft {
  return { id: v.id, name: v.name, description: v.description ?? '', icon: v.icon ?? '', shared: !!v.shared, state: v.state }
}

function useMayChange(space: string | null) {
  const me = useMe(app)
  const id = me.user?.id
  const row = (useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]).find((s) => s.id === space)
  const roles = useCollection(app, 'members', id && space ? { where: { space, person: id }, limit: 1 } : { where: { person: '' }, limit: 1 }).items as unknown as Member[]
  const admin = space ? !!id && (!!row?.owners.includes(id) || roles.some((m) => m.role === 'admin')) : me.access?.isAdmin === true
  return (v: SavedView) => v.owner === id || admin
}

function ViewDialog({ space, draft, onChange, onClose, onSaved }: { space: string | null; draft: Draft | null; onChange: (d: Draft) => void; onClose: () => void; onSaved: (v: SavedView) => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveView')
  const current = viewState(draft?.state as Partial<ViewState> | undefined)
  const layout = current.display.layout
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const setState = (patch: { display?: Partial<ViewState['display']>; filters?: Partial<ViewState['filters']> }) =>
    draft && onChange({ ...draft, state: { ...draft.state, display: { ...current.display, ...patch.display }, filters: { ...current.filters, ...patch.filters } } })
  const listValue = (v: FilterValue) => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : [])
  const submit = () =>
    draft?.name.trim() &&
    void save.run({ ...(draft.id ? { id: draft.id } : {}), ...(space ? { space } : {}), name: draft.name, description: draft.description, icon: draft.icon, state: draft.state, shared: draft.shared }).then(
      (view) => {
        if (draft.id) void notify({ message: t('viewUpdated'), tone: 'success' })
        onSaved(view as unknown as SavedView)
      },
      (err: unknown) => void attempt(Promise.reject(err), t),
    )
  return (
    <Dialog
      open={draft !== null}
      title={draft?.id ? t('editView') : t('saveViewAs')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" loading={save.loading} disabled={!draft?.name.trim()} onPress={submit}>
            {draft?.id ? t('updateViewButton') : t('createView')}
          </Button>
        </>
      }
    >
      {draft ? (
        <Form onSubmit={submit}>
          <TextField label={t('name')} value={draft.name} onChange={(name) => onChange({ ...draft, name })} autoFocus required />
          <TextField label={t('description')} multiline value={draft.description} onChange={(description) => onChange({ ...draft, description })} />
          <Select label={t('viewIcon')} value={draft.icon} placeholder={t('none')} options={[{ value: '', label: t('none') }, ...SPACE_ICONS.map((i) => ({ value: i, label: i, icon: i }))]} onChange={(icon) => onChange({ ...draft, icon })} />
          {space ? (
            <Select
              label={t('viewLayout')}
              value={layout}
              options={LAYOUTS.map((l) => ({ value: l, label: t(LAYOUT_KEYS[l]) }))}
              onChange={(l) => {
                const state = viewState(draft.state as Partial<ViewState>)
                onChange({ ...draft, state: { ...draft.state, display: { ...state.display, layout: l as Layout } } })
              }}
            />
          ) : null}
          <Stack direction="horizontal" gap="sm" align="center" wrap>
            {space ? (
              <DisplayPanel display={current.display} shown={current.display} groupable={GROUP_BYS} props={PROPS} onChange={(display) => setState({ display })} />
            ) : (
              <Menu size="sm" icon="sliders" label={t('display')} variant="secondary" items={COLUMNS.map((p) => ({ id: p, label: t(COLUMN_KEYS[p]!), checked: current.display.props.includes(p) }))} onSelect={(p) => setState({ display: { props: current.display.props.includes(p as Prop) ? current.display.props.filter((x) => x !== p) : [...current.display.props, p as Prop] } })} />
            )}
          </Stack>
          <FilterBar collapseAfter={0} onClear={() => setState({ filters: viewState(null).filters })}>
            <Filter id="state" label={t('stateGroup')} multiple value={listOf(current.filters.state)} options={CATEGORIES.map((c) => ({ value: c, label: t(CATEGORY_KEYS[c]) }))} onChange={(v) => setState({ filters: { state: listValue(v) } })} />
            <Filter id="priority" label={t('priority')} multiple value={listOf(current.filters.priority)} options={priorityOptions(t)} onChange={(v) => setState({ filters: { priority: listValue(v) } })} />
            <Filter id="assignee" label={t('assignees')} kind="person" value={listOf(current.filters.assignee)[0] ?? ''} onChange={(v) => setState({ filters: { assignee: typeof v === 'string' ? v : '' } })} />
            {labels.length ? <Filter id="label" label={t('labels')} multiple searchable value={listOf(current.filters.label)} options={labels.map((l) => ({ value: l.id, label: l.name }))} onChange={(v) => setState({ filters: { label: listValue(v) } })} /> : null}
          </FilterBar>
          <Switch label={t('shareView')} description={t(space ? 'shareViewSpace' : 'shareViewWorkspace')} checked={draft.shared} onChange={(shared) => onChange({ ...draft, shared })} />
        </Form>
      ) : null}
    </Dialog>
  )
}

function DeleteViewDialog({ view, onClose, onDeleted }: { view: SavedView | null; onClose: () => void; onDeleted: () => void }) {
  const { t } = useT()
  const remove = useAction(app, 'deleteView')
  return (
    <Dialog
      open={view !== null}
      title={t('deleteViewConfirm')}
      description={t('deleteViewConfirmText')}
      size="sm"
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="danger" loading={remove.loading} onPress={() => view && void attempt(remove.run({ id: view.id }), t).then((ok) => ok && onDeleted())}>
            {t('delete')}
          </Button>
        </>
      }
    />
  )
}

export function ViewsMenu({ space, state, active, onApply }: { space: string | null; state: Record<string, unknown>; active: string | null; onApply: (view: SavedView | null) => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const me = useMe(app).user?.id
  const views = useSavedViews(space).data?.views ?? []
  const save = useAction(app, 'saveView')
  const favorite = useAction(app, 'favoriteView')
  const mayChange = useMayChange(space)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [removing, setRemoving] = useState<SavedView | null>(null)
  const current = views.find((v) => v.id === active) ?? null
  const starred = !!me && !!current?.favorites?.includes(me)
  const changed = !!current && mayChange(current) && !sameState(state, current.state)
  const items: MenuEntry[] = [
    ...views.map((v) => ({ id: `view:${v.id}`, label: v.name, icon: v.shared ? ('users' as const) : ('lock' as const), checked: v.id === active })),
    ...(views.length ? [{ type: 'separator' as const }] : []),
    { id: 'all', label: t('allViews'), icon: 'list' },
    { id: 'new', label: t('saveViewAs'), icon: 'add' },
    ...(current
      ? [
          ...(changed ? [{ id: 'update', label: t('updateView', { name: current.name }), icon: 'save' as const }] : []),
          ...(mayChange(current) ? [{ id: 'edit', label: t('editView'), icon: 'edit' as const }] : []),
          { id: 'link', label: t('copyLink'), icon: 'link', share: { path: pathOf(current), title: current.name } },
          { id: 'star', label: t(starred ? 'unfavorite' : 'favorite'), icon: 'star' as const },
          { id: 'reset', label: t('leaveView') },
          ...(mayChange(current) ? [{ id: 'delete', label: t('deleteView'), icon: 'trash' as const, tone: 'danger' as const }] : []),
        ]
      : []),
  ]
  const select = (id: string) => {
    if (id.startsWith('view:')) onApply(views.find((v) => `view:${v.id}` === id) ?? null)
    else if (id === 'all') navigate(space ? `/spaces/${space}/views` : '/views/all')
    else if (id === 'new') setDraft({ id: null, name: current ? `${current.name} 2` : '', description: '', icon: '', shared: false, state })
    else if (id === 'edit' && current) setDraft({ ...draftOf(current), state })
    else if (id === 'update' && current)
      void attempt(save.run({ id: current.id, ...(space ? { space } : {}), name: current.name, description: current.description ?? '', icon: current.icon ?? '', state, shared: !!current.shared }), t).then((ok) => ok && void notify({ message: t('viewUpdated'), tone: 'success' }))
    else if (id === 'star' && current) void attempt(favorite.run({ id: current.id, on: !starred }), t)
    else if (id === 'reset') onApply(null)
    else if (id === 'delete' && current) setRemoving(current)
  }
  return (
    <>
      <Menu size="sm" icon="eye" label={current?.name ?? t('views')} variant="ghost" items={items} onSelect={select} />
      <ViewDialog
        space={space}
        draft={draft}
        onChange={setDraft}
        onClose={() => setDraft(null)}
        onSaved={(view) => {
          setDraft(null)
          onApply(view)
        }}
      />
      <DeleteViewDialog
        view={removing}
        onClose={() => setRemoving(null)}
        onDeleted={() => {
          setRemoving(null)
          onApply(null)
        }}
      />
    </>
  )
}

type Sort = 'name' | 'createdAt' | 'updatedAt'
const SORT_KEYS: Record<Sort, Key> = { name: 'name', createdAt: 'created', updatedAt: 'updated' }

function within(at: string | undefined, range: FilterValue): boolean {
  if (!range || typeof range === 'string' || Array.isArray(range)) return true
  const day = (at ?? '').slice(0, 10)
  return (!range.from || day >= range.from) && (!range.to || day <= range.to)
}

function ViewListPage({ space, fresh }: { space: Space | null; fresh: Record<string, unknown> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const me = useMe(app).user?.id
  const views = useSavedViews(space?.id ?? null)
  const favorite = useAction(app, 'favoriteView')
  const mayChange = useMayChange(space?.id ?? null)
  const [search, setSearch] = useState('')
  const [only, setOnly] = useState('')
  const [created, setCreated] = useState<FilterValue>({})
  const [owner, setOwner] = useState('')
  const [sort, setSort] = useState<{ by: Sort; asc: boolean }>({ by: 'name', asc: true })
  const [draft, setDraft] = useState<Draft | null>(null)
  const [removing, setRemoving] = useState<SavedView | null>(null)
  const all = views.data?.views ?? []
  const starred = (v: SavedView) => !!me && !!v.favorites?.includes(me)
  const query = search.trim().toLowerCase()
  const shown = all
    .filter((v) => (!query || v.name.toLowerCase().includes(query)) && (!only || starred(v)) && (!owner || v.owner === owner) && within(v.createdAt, created))
    .sort((a, b) => {
      const order = sort.by === 'name' ? a.name.localeCompare(b.name) : (a[sort.by] ?? '').localeCompare(b[sort.by] ?? '')
      return sort.asc ? order : -order
    })
  const add = () => setDraft({ id: null, name: '', description: '', icon: '', shared: false, state: fresh })
  const menu = (v: SavedView): MenuEntry[] => [
    ...(mayChange(v) ? [{ id: 'edit', label: t('editView'), icon: 'edit' as const }] : []),
    { id: 'link', label: t('copyLink'), icon: 'link', share: { path: pathOf(v), title: v.name } },
    { id: 'star', label: t(starred(v) ? 'unfavorite' : 'favorite'), icon: starred(v) ? 'star-filled' : 'star' },
    ...(mayChange(v) ? [{ type: 'separator' as const }, { id: 'delete', label: t('deleteView'), icon: 'trash' as const, tone: 'danger' as const }] : []),
  ]
  const onMenu = (v: SavedView, id: string) => {
    if (id === 'edit') setDraft(draftOf(v))
    else if (id === 'star') void attempt(favorite.run({ id: v.id, on: !starred(v) }), t)
    else if (id === 'delete') setRemoving(v)
  }
  return (
    <Page
      width="full"
      bar
      title={space ? t('views') : t('allViews')}
      count={all.length}
      breadcrumbs={space ? [{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }] : [{ label: t('views'), path: '/views' }]}
      icon="eye"
      actions={
        <>
          <Menu
            size="sm"
            icon="sort"
            label={t(SORT_KEYS[sort.by])}
            variant="ghost"
            items={[
              ...(['name', 'createdAt', 'updatedAt'] as const).map((by) => ({ id: by, label: t(SORT_KEYS[by]), checked: sort.by === by })),
              { type: 'separator' as const },
              { id: 'asc', label: t('ascending'), checked: sort.asc },
              { id: 'desc', label: t('descending'), checked: !sort.asc },
            ]}
            onSelect={(id) => setSort(id === 'asc' || id === 'desc' ? { ...sort, asc: id === 'asc' } : { by: id as Sort, asc: sort.asc })}
          />
          <Button size="sm" variant="primary" icon="add" onPress={add}>
            {t('addView')}
          </Button>
        </>
      }
    >
      <FilterBar
        search={search}
        searchPlaceholder={t('searchViews')}
        onSearchChange={setSearch}
        onClear={() => {
          setOnly('')
          setCreated({})
          setOwner('')
        }}
      >
        <Filter id="favorites" label={t('favorites')} value={only} options={[{ value: 'yes', label: t('onlyFavorites') }]} onChange={(v) => setOnly(String(v ?? ''))} />
        <Filter id="created" label={t('createdDate')} kind="date-range" value={created} onChange={setCreated} />
        <Filter id="owner" label={t('createdBy')} kind="person" value={owner} onChange={(v) => setOwner(String(v ?? ''))} />
      </FilterBar>
      {views.data && !all.length ? (
        <Stack gap="md" align="center">
          <EmptyState icon="eye" title={t('noViews')} description={t('noViewsText')} />
          <Button variant="primary" icon="add" onPress={add}>
            {t('createView')}
          </Button>
        </Stack>
      ) : null}
      {all.length > 0 && !shown.length ? <EmptyState icon="search" title={t('nothingFound')} /> : null}
      <List>
        {shown.map((v) => (
          <ListItem
            key={v.id}
            icon={v.icon ?? 'eye'}
            title={v.name}
            subtitle={v.description ?? undefined}
            marker={starred(v) ? 'star-filled' : undefined}
            markerLabel={starred(v) ? t('favorites') : undefined}
            properties={[
              { type: 'text', name: t('viewAccess'), label: t(v.shared ? 'viewShared' : 'viewPrivate'), icon: v.shared ? 'globe' : 'lock' },
              { type: 'people', name: t('createdBy'), people: [v.owner] },
            ]}
            menu={menu(v)}
            quickActions={['star']}
            onMenuSelect={(id) => onMenu(v, id)}
            onPress={() => navigate(pathOf(v))}
          />
        ))}
      </List>
      <ViewDialog
        space={space?.id ?? null}
        draft={draft}
        onChange={setDraft}
        onClose={() => setDraft(null)}
        onSaved={(view) => {
          const made = !draft?.id
          setDraft(null)
          if (made) navigate(pathOf(view))
        }}
      />
      <DeleteViewDialog view={removing} onClose={() => setRemoving(null)} onDeleted={() => setRemoving(null)} />
    </Page>
  )
}

const MINE_KEYS: Record<Mine, Key> = { assigned: 'viewAssigned', created: 'viewCreated', subscribed: 'viewSubscribed' }
const SCOPE_KEYS: Record<Exclude<Scope, ''>, Key> = { active: 'active', backlog: 'backlog', closed: 'closed', all: 'all', archived: 'archivedTasks' }
const COLUMNS: Prop[] = ['key', 'priority', 'assignees', 'start', 'due', 'created', 'updated']
const COLUMN_KEYS: Partial<Record<Prop, Key>> = { key: 'key', priority: 'priority', assignees: 'assignees', start: 'start', due: 'due', created: 'created', updated: 'updated' }
const PAGE = 50

const freshWorkspace = () => viewState({ display: { ...viewState(null).display, scope: 'active' } })

function mineOf(value: string | undefined): Mine | '' {
  if (value === 'all') return ''
  return MINE.find((m) => m === value) ?? 'assigned'
}

export function WorkspaceViewsPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const [mine, setMine] = useState<Mine | ''>(mineOf(params.mine))
  useEffect(() => {
    if (params.mine) setMine(mineOf(params.mine))
  }, [params.mine])
  const [active, setActive] = useState<string | null>(params.view ?? null)
  const [view, setView] = useState<ViewState>(freshWorkspace)
  const [inSpace, setInSpace] = useState('')
  const [page, setPage] = useState(1)
  const [peek, setPeek] = useState<string | null>(null)
  const savedRead = useSavedViews(null)
  const saved = savedRead.data?.views ?? []
  const [applied, setApplied] = useState<string | null>(null)
  const chosen = saved.find((v) => v.id === active)
  if (chosen && applied !== chosen.id) {
    const state = chosen.state as { mine?: Mine | ''; space?: string }
    setApplied(chosen.id)
    setView(viewState(chosen.state as Partial<ViewState>))
    setMine(state.mine ?? '')
    setInSpace(state.space ?? '')
  }
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const spaceList = useCollection(app, 'spaces', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Space[]
  const spaces = new Map(spaceList.map((s) => [s.id, s]))
  const query = Object.fromEntries(Object.entries(taskQuery('', view)).filter(([k]) => k !== 'space'))
  const list = useReadAction<{ tasks: KeyedTask[]; total: number }>(app, 'findTasks', { ...query, ...(mine ? { mine } : {}), ...(inSpace ? { space: inSpace } : {}), limit: PAGE, offset: (page - 1) * PAGE }, { collections: ['tasks'] })
  const open = useTask(peek)
  const copy = useAction<{ id: string; key: string }>(app, 'copyTask')
  const archive = useAction(app, 'archiveTask')
  const removal = useDeleteTask()
  const rowMenu: MenuEntry[] = [
    { id: 'edit', label: t('edit'), icon: 'edit' },
    { id: 'duplicate', label: t('makeCopy'), icon: 'copy' },
    { id: 'newtab', label: t('openInNewTab'), icon: 'external', openInNewTab: '/tasks/{id}' },
    { id: 'link', label: t('copyLink'), icon: 'link', share: { path: '/tasks/{id}' } },
    { id: 'archive', label: t('archive'), icon: 'archive' },
    { type: 'separator' },
    { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' },
  ]
  const onRow = (id: string, action: string) => {
    const row = list.data?.tasks.find((x) => x.task.id === id)
    if (action === 'edit') setPeek(id)
    else if (action === 'duplicate') void copy.run({ id }).then((made) => void notify({ message: t('taskCreated', { key: made.key }), tone: 'success' }), (err: unknown) => void attempt(Promise.reject(err), t))
    else if (action === 'archive') void attempt(archive.run({ id, archived: true }), t)
    else if (action === 'delete') removal.ask(id, row?.key ?? '')
  }
  const f = view.filters
  const props = view.display.props
  const set = (patch: Partial<ViewState['filters']>) => {
    setView((v) => ({ ...v, filters: { ...v.filters, ...patch } }))
    setPage(1)
  }
  if (params.view && savedRead.data && !chosen) {
    return (
      <Page title={t('views')} width="full" bar icon="eye">
        <Stack gap="md" align="center">
          <EmptyState icon="eye" title={t('viewMissing')} description={t('viewMissingText')} />
          <Button variant="primary" onPress={() => navigate('/views')}>
            {t('allTasks')}
          </Button>
        </Stack>
      </Page>
    )
  }
  return (
    <Page
      title={chosen?.name ?? t('views')}
      width="full"
      bar
      count={list.data?.total}
      icon={chosen?.icon ?? 'eye'}
      breadcrumbs={chosen ? [{ label: t('allViews'), path: '/views/all' }] : undefined}
      views={[...MINE.map((m) => ({ value: m, label: t(MINE_KEYS[m]) })), { value: '', label: t('all') }]}
      view={chosen ? undefined : mine}
      onViewChange={(v) => {
        setActive(null)
        setApplied(null)
        setMine(v as Mine | '')
        setPage(1)
      }}
      actions={
        <>
          <Menu
            size="sm"
            icon="sliders"
            tooltip={t('display')}
            variant="ghost"
            items={COLUMNS.map((p) => ({ id: p, label: t(COLUMN_KEYS[p]!), checked: props.includes(p) }))}
            onSelect={(p) => setView((v) => ({ ...v, display: { ...v.display, props: props.includes(p as Prop) ? props.filter((x) => x !== p) : [...props, p as Prop] } }))}
          />
          <ViewsMenu space={null} state={{ ...view, mine, space: inSpace }} active={active} onApply={(v) => (setActive(v?.id ?? null), setApplied(null))} />
        </>
      }
    >
      <FilterBar search={f.search} searchPlaceholder={t('searchTasks')} onSearchChange={(search) => set({ search })} onClear={() => (set({ priority: '', label: '', assignee: '' }), setInSpace(''))}>
        <Filter id="scope" label={t('show')} value={view.display.scope} options={[...TASK_GROUPS, 'archived' as const].map((g) => ({ value: g, label: t(SCOPE_KEYS[g]) }))} onChange={(v) => setView((x) => ({ ...x, display: { ...x.display, scope: String(v ?? '') as Scope } }))} />
        <Filter id="space" label={t('space')} value={inSpace} searchable options={spaceList.map((s) => ({ value: s.id, label: s.name }))} onChange={(v) => (setInSpace(String(v ?? '')), setPage(1))} />
        <Filter id="assignee" label={t('assignees')} kind="person" value={f.assignee} onChange={(v) => set({ assignee: String(v ?? '') })} />
        <Filter id="priority" label={t('priority')} value={f.priority} options={priorityOptions(t)} onChange={(v) => set({ priority: String(v ?? '') })} />
        <Filter id="label" label={t('labels')} value={f.label} searchable options={labels.map((l) => ({ value: l.id, label: l.name }))} onChange={(v) => set({ label: String(v ?? '') })} />
      </FilterBar>
      <Table
        caption={t('tasks', { n: list.data?.total ?? 0 })}
        emptyText={t('noTasks')}
        columns={[
          ...(props.includes('key') ? [{ key: 'key', label: t('key'), width: 'sm' as const }] : []),
          { key: 'title', label: t('title') },
          { key: 'space', label: t('space') },
          ...(props.includes('priority') ? [{ key: 'priority', label: t('priority'), type: 'level' as const, levels: priorityLevels(t) }] : []),
          ...(props.includes('assignees') ? [{ key: 'assignees', label: t('assignees'), type: 'people' as const }] : []),
          ...(props.includes('start') ? [{ key: 'start', label: t('start'), type: 'date' as const }] : []),
          ...(props.includes('due') ? [{ key: 'due', label: t('due'), type: 'date' as const }] : []),
          ...(props.includes('created') ? [{ key: 'createdAt', label: t('created'), type: 'relative' as const }] : []),
          ...(props.includes('updated') ? [{ key: 'updatedAt', label: t('updated'), type: 'relative' as const }] : []),
        ]}
        rows={(list.data?.tasks ?? []).map(({ task, key }) => ({
          id: task.id,
          key,
          title: task.title,
          space: spaces.get(task.space)?.name ?? '',
          priority: String(task.priority),
          assignees: task.assignees ?? null,
          start: task.start ?? null,
          due: task.due ?? null,
          createdAt: task.createdAt,
          updatedAt: task.updatedAt ?? task.createdAt,
        }))}
        page={page}
        pageSize={PAGE}
        pageSizes={[PAGE]}
        total={list.data?.total ?? 0}
        onPageChange={(p) => setPage(p.page)}
        onRowPress={setPeek}
        rowPath="/tasks/{id}"
        rowMenu={rowMenu}
        onRowAction={({ rowId, actionId }) => onRow(rowId, actionId)}
      />
      {removal.dialog}
      <Dialog open={peek !== null} side="right" size="lg" modal={false} title={open.data?.task.title ?? ''} toolbar={open.data ? <TaskToolbar detail={open.data} onGone={() => setPeek(null)} /> : null} header={open.data ? <TaskHeader detail={open.data} /> : null} onClose={() => setPeek(null)}>
        {open.data ? <TaskBody detail={open.data} /> : null}
      </Dialog>
    </Page>
  )
}

export function WorkspaceViewListPage() {
  return <ViewListPage space={null} fresh={{ ...freshWorkspace(), mine: 'assigned' }} />
}

export function SpaceViewsPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const id = params.id ?? ''
  const spaces = useCollection(app, 'spaces', { limit: 500 })
  const space = (spaces.items as unknown as Space[]).find((s) => s.id === id)
  if (!space) return <Page title={t('views')}>{spaces.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  return <ViewListPage space={space} fresh={viewState(null)} />
}
