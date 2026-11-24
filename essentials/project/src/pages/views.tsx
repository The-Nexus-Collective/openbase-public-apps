import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Filter, FilterBar, Form, List, ListItem, Menu, Page, Switch, Table, TextField, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { MINE, TASK_GROUPS, type KeyedTask, type Label, type Mine, type SavedView, type Space } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, priorityLevels, priorityOptions, taskQuery, viewState, type Scope, type ViewState } from '../project'

export function useSavedViews(space: string | null) {
  return useReadAction<{ views: SavedView[] }>(app, 'listViews', space ? { space } : { workspace: true }, { collections: ['savedViews'] })
}

export function ViewsMenu({ space, state, active, onApply }: { space: string | null; state: object; active: string | null; onApply: (view: SavedView | null) => void }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const views = useSavedViews(space).data?.views ?? []
  const save = useAction(app, 'saveView')
  const remove = useAction(app, 'deleteView')
  const favorite = useAction(app, 'favoriteView')
  const [draft, setDraft] = useState<{ id: string | null; name: string; shared: boolean } | null>(null)
  const current = views.find((v) => v.id === active) ?? null
  const starred = !!me && !!current?.favorites?.includes(me)
  const items: MenuEntry[] = [
    ...views.map((v) => ({ id: `view:${v.id}`, label: v.name, icon: v.shared ? ('users' as const) : ('eye' as const), checked: v.id === active })),
    ...(views.length ? [{ type: 'separator' as const }] : []),
    { id: 'new', label: t('saveViewAs'), icon: 'add' },
    ...(current
      ? [
          { id: 'update', label: t('updateView', { name: current.name }), icon: 'edit' as const },
          { id: 'star', label: t(starred ? 'unfavorite' : 'favorite'), icon: 'star' as const },
          { id: 'reset', label: t('leaveView') },
          { id: 'delete', label: t('deleteView'), icon: 'trash' as const, tone: 'danger' as const },
        ]
      : []),
  ]
  const select = (id: string) => {
    if (id.startsWith('view:')) onApply(views.find((v) => `view:${v.id}` === id) ?? null)
    else if (id === 'new') setDraft({ id: null, name: '', shared: false })
    else if (id === 'update' && current) setDraft({ id: current.id, name: current.name, shared: !!current.shared })
    else if (id === 'star' && current) void attempt(favorite.run({ id: current.id, on: !starred }), t)
    else if (id === 'reset') onApply(null)
    else if (id === 'delete' && current) void attempt(remove.run({ id: current.id }), t).then((ok) => ok && onApply(null))
  }
  const submit = () =>
    draft?.name.trim() &&
    void save.run({ ...(draft.id ? { id: draft.id } : {}), ...(space ? { space } : {}), name: draft.name, state, shared: draft.shared }).then(
      (view) => {
        setDraft(null)
        onApply(view as unknown as SavedView)
      },
      (err: unknown) => void attempt(Promise.reject(err), t),
    )
  return (
    <>
      <Menu size="sm" icon="eye" label={current?.name ?? t('views')} variant="ghost" items={items} onSelect={select} />
      <Dialog
        open={draft !== null}
        title={draft?.id ? t('updateView', { name: draft.name }) : t('saveViewAs')}
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!draft?.name.trim()} onPress={submit}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={submit}>
          <TextField label={t('name')} value={draft?.name ?? ''} onChange={(name) => draft && setDraft({ ...draft, name })} autoFocus required />
          <Switch label={t('shareView')} description={t(space ? 'shareViewSpace' : 'shareViewWorkspace')} checked={draft?.shared ?? false} onChange={(shared) => draft && setDraft({ ...draft, shared })} />
        </Form>
      </Dialog>
    </>
  )
}

const MINE_KEYS: Record<Mine, Key> = { assigned: 'viewAssigned', created: 'viewCreated', subscribed: 'viewSubscribed' }
const SCOPE_KEYS: Record<Exclude<Scope, ''>, Key> = { active: 'active', backlog: 'backlog', closed: 'closed', all: 'all', archived: 'archivedTasks' }
const PAGE = 50

export function WorkspaceViewsPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const [mine, setMine] = useState<Mine | ''>('assigned')
  const [active, setActive] = useState<string | null>(params.view ?? null)
  const [view, setView] = useState<ViewState>(() => viewState({ display: { ...viewState(null).display, scope: 'active' } }))
  const [page, setPage] = useState(1)
  const saved = useSavedViews(null).data?.views ?? []
  const [applied, setApplied] = useState<string | null>(null)
  const chosen = saved.find((v) => v.id === active)
  if (chosen && applied !== chosen.id) {
    setApplied(chosen.id)
    setView(viewState(chosen.state as Partial<ViewState>))
    setMine(((chosen.state as { mine?: Mine | '' }).mine ?? '') as Mine | '')
  }
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const spaces = new Map((useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]).map((s) => [s.id, s]))
  const query = Object.fromEntries(Object.entries(taskQuery('', view)).filter(([k]) => k !== 'space'))
  const list = useReadAction<{ tasks: KeyedTask[]; total: number }>(app, 'findTasks', { ...query, ...(mine ? { mine } : {}), limit: PAGE, offset: (page - 1) * PAGE }, { collections: ['tasks'] })
  const f = view.filters
  const set = (patch: Partial<ViewState['filters']>) => {
    setView((v) => ({ ...v, filters: { ...v.filters, ...patch } }))
    setPage(1)
  }
  return (
    <Page
      title={chosen?.name ?? t('views')}
      width="full"
      bar
      count={list.data?.total}
      icon="eye"
      views={[...MINE.map((m) => ({ value: m, label: t(MINE_KEYS[m]) })), { value: '', label: t('all') }]}
      view={chosen ? undefined : mine}
      onViewChange={(v) => {
        setActive(null)
        setApplied(null)
        setMine(v as Mine | '')
        setPage(1)
      }}
      actions={<ViewsMenu space={null} state={{ ...view, mine }} active={active} onApply={(v) => (setActive(v?.id ?? null), setApplied(null))} />}
    >
      <FilterBar search={f.search} searchPlaceholder={t('searchTasks')} onSearchChange={(search) => set({ search })} onClear={() => set({ priority: '', label: '', assignee: '' })}>
        <Filter id="scope" label={t('show')} value={view.display.scope} options={[...TASK_GROUPS, 'archived' as const].map((g) => ({ value: g, label: t(SCOPE_KEYS[g]) }))} onChange={(v) => setView((x) => ({ ...x, display: { ...x.display, scope: String(v ?? '') as Scope } }))} />
        <Filter id="assignee" label={t('assignees')} kind="person" value={f.assignee} onChange={(v) => set({ assignee: String(v ?? '') })} />
        <Filter id="priority" label={t('priority')} value={f.priority} options={priorityOptions(t)} onChange={(v) => set({ priority: String(v ?? '') })} />
        <Filter id="label" label={t('labels')} value={f.label} searchable options={labels.map((l) => ({ value: l.id, label: l.name }))} onChange={(v) => set({ label: String(v ?? '') })} />
      </FilterBar>
      <Table
        caption={t('tasks', { n: list.data?.total ?? 0 })}
        emptyText={t('noTasks')}
        columns={[
          { key: 'key', label: t('key'), width: 'sm' },
          { key: 'title', label: t('title') },
          { key: 'space', label: t('space') },
          { key: 'priority', label: t('priority'), type: 'level', levels: priorityLevels(t) },
          { key: 'assignees', label: t('assignees'), type: 'people' },
          { key: 'due', label: t('due'), type: 'date' },
          { key: 'updatedAt', label: t('updated'), type: 'relative' },
        ]}
        rows={(list.data?.tasks ?? []).map(({ task, key }) => ({
          id: task.id,
          key,
          title: task.title,
          space: spaces.get(task.space)?.name ?? '',
          priority: String(task.priority),
          assignees: task.assignees ?? null,
          due: task.due ?? null,
          updatedAt: (task as { updatedAt?: string }).updatedAt ?? task.createdAt,
        }))}
        page={page}
        pageSize={PAGE}
        pageSizes={[PAGE]}
        total={list.data?.total ?? 0}
        onPageChange={(p) => setPage(p.page)}
        onRowPress={(id) => navigate(`/tasks/${id}`)}
      />
    </Page>
  )
}

export function SpaceViewsPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const space = (useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]).find((s) => s.id === id)
  const views = useSavedViews(id)
  return (
    <Page
      width="full"
      bar
      title={t('views')}
      count={views.data?.views.length}
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, ...(space ? [{ label: space.name, path: `/spaces/${id}` }] : [])]}
      icon="eye"
    >
      {views.data && !views.data.views.length ? (
        <EmptyState icon="eye" title={t('noViews')} description={t('noViewsText')} />
      ) : (
        <List>
          {(views.data?.views ?? []).map((v) => (
            <ListItem key={v.id} icon={v.shared ? 'users' : 'eye'} title={v.name} subtitle={v.description ?? undefined} onPress={() => navigate(`/spaces/${id}/views/${v.id}`)} />
          ))}
        </List>
      )}
    </Page>
  )
}
