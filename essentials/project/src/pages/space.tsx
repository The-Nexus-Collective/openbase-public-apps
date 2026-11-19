import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Board, Button, Command, Dialog, EmptyState, Filter, FilterBar, Form, List, ListItem, Menu, Page, Select, Table, TextField, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { TASK_GROUPS, type Board as BoardData, type Cycle, type Label, type Stage, type TaskGroup, type TaskList } from '../../shared/project'
import { useT } from '../i18n'
import { attempt, CATEGORY_TONES, estimateText, priorityLevels, priorityOptions, stageOptions, stageTones, useEstimates, useLastView } from '../project'
import { TaskBody, TaskHeader, TaskMenu, useTask } from './task'

const PAGE_SIZE = 50
const PHONE_MAX = 200
const ORDER: Record<string, 'priority' | 'due' | 'updatedAt'> = { priority: 'priority', due: 'due', updatedAt: 'updatedAt' }

type View = TaskGroup | 'archived' | 'board'
type Filters = { group: View; stage: string; assignee: string; priority: string; label: string; cycle?: string; sort: { key: string; direction: 'asc' | 'desc' } | null }

export function SpacePage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const phone = useShellContext().formFactor === 'phone'
  const id = params.id ?? ''
  const [group, setGroup] = useState<TaskGroup | 'archived' | 'board'>('board')
  const [search, setSearch] = useState('')
  const [stage, setStage] = useState('')
  const [assignee, setAssignee] = useState('')
  const [priority, setPriority] = useState('')
  const [label, setLabel] = useState('')
  const [cycle, setCycle] = useState('')
  const [sort, setSort] = useState<{ key: string; direction: 'asc' | 'desc' } | undefined>()
  const [page, setPage] = useState(1)
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [newStage, setNewStage] = useState('')
  const last = useLastView<Filters>(`space:${id}`)
  const [applied, setApplied] = useState('')
  useEffect(() => {
    if (!last.ready || applied === id) return
    const f = last.saved
    setGroup(f?.group ?? 'board')
    setStage(f?.stage ?? '')
    setAssignee(f?.assignee ?? '')
    setPriority(f?.priority ?? '')
    setLabel(f?.label ?? '')
    setCycle(f?.cycle ?? '')
    setSort(f?.sort ?? undefined)
    setPage(1)
    setApplied(id)
  }, [last.ready, last.saved, id, applied])
  useEffect(() => {
    if (applied !== id) return
    const now: Filters = { group, stage, assignee, priority, label, cycle, sort: sort ?? null }
    const was = last.saved
    const same = (was?.group ?? 'board') === group && (was?.stage ?? '') === stage && (was?.assignee ?? '') === assignee && (was?.priority ?? '') === priority && (was?.label ?? '') === label && (was?.cycle ?? '') === cycle && was?.sort?.key === sort?.key && was?.sort?.direction === sort?.direction
    if (!same) last.save(now)
  }, [applied, id, group, stage, assignee, priority, label, cycle, sort])
  const stages = useCollection(app, 'stages', { where: { space: id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const cycles = useCollection(app, 'cycles', { where: { space: id, archived: null }, orderBy: { field: 'start', direction: 'desc' }, limit: 100 }).items as unknown as Cycle[]
  const list = useReadAction<TaskList>(
    app,
    'listTasks',
    id
      ? {
          space: id,
          ...(group === 'archived' ? { archived: true, group: 'all' } : group === 'board' ? { limit: 1 } : { group }),
          ...(search.trim() ? { title: search.trim() } : {}),
          ...(stage ? { stage } : {}),
          ...(assignee ? { assignee } : {}),
          ...(priority ? { priority: Number(priority) } : {}),
          ...(label ? { label } : {}),
          ...(cycle ? { cycle } : {}),
          ...(sort && ORDER[sort.key] ? { orderBy: ORDER[sort.key] } : {}),
          ...(group === 'board' ? {} : phone ? { limit: Math.min(PAGE_SIZE * page, PHONE_MAX) } : { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
        }
      : null,
    { collections: ['tasks', 'spaces'], touches: (change) => !change.record || change.collection === 'spaces' || change.record.space === id },
  )
  const board = useReadAction<BoardData>(app, 'board', id && group === 'board' ? { space: id } : null, { collections: ['tasks', 'stages'], touches: (change) => !change.record || change.record.space === id })
  const open = useTask(openId)
  const create = useAction(app, 'createTask')
  const move = useAction(app, 'moveTask')
  const archive = useAction(app, 'archiveTask')
  const filter = <V,>(set: (v: V) => void) => (v: V) => {
    set(v)
    setPage(1)
  }
  const space = list.data?.space
  const estimates = useEstimates(space)
  if (!space) {
    return <Page title={t('space')}>{list.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  }
  const stageById = new Map(stages.map((s) => [s.id, s]))
  const submit = () =>
    void attempt(create.run({ space: space.id, title, ...(newStage ? { stage: newStage } : {}) }), t).then((ok) => {
      if (!ok) return
      setCreating(false)
      setTitle('')
    })
  return (
    <Page
      title={space.name}
      subtitle={space.key}
      width="wide"
      icon="folder"
      onRefresh={list.refresh}
      views={[{ value: 'board', label: t('board') }, ...TASK_GROUPS.map((g) => ({ value: g as string, label: t(g) })), { value: 'archived', label: t('archivedTasks') }]}
      view={group}
      onViewChange={(v) => filter(setGroup)(v as TaskGroup | 'archived' | 'board')}
      actions={
        <>
          <Button variant="primary" icon="add" disabled={!!space.archived} onPress={() => setCreating(true)}>
            {t('newTask')}
          </Button>
          <Menu icon="more" label={t('space')} variant="ghost" items={[...(space.cycles ? [{ id: 'cycles', label: t('cycles'), icon: 'calendar' as const }] : []), { id: 'settings', label: t('settings'), icon: 'settings' }, { id: 'share', label: t('share'), icon: 'share', share: { path: `/spaces/${space.id}`, title: space.name } }]} onSelect={(a) => (a === 'settings' || a === 'cycles') && navigate(`/spaces/${space.id}/${a}`)} />
        </>
      }
    >
      <Command label={t('newTask')} shortcut="c" icon="add" disabled={!!space.archived} onRun={() => setCreating(true)} />
      {space.archived ? <Banner tone="warning">{t('spaceArchived')}</Banner> : null}
      {group === 'board' ? (
        <Board
          label={space.name}
          disabled={!!space.archived}
          moveLabel={t('moveTo')}
          moreLabel={t('showAll')}
          activeCard={openId ?? undefined}
          columns={(board.data?.columns ?? []).map((c) => ({
            id: c.stage.id,
            title: c.stage.name,
            tone: CATEGORY_TONES[c.stage.category],
            count: c.total,
            hasMore: c.total > c.tasks.length,
            cards: c.tasks.map(({ task, key }) => ({
              id: task.id,
              title: task.title,
              caption: key,
              person: task.assignee ?? undefined,
              date: task.due ?? undefined,
              level: task.priority >= 2 ? priorityLevels(t)[String(task.priority)] : undefined,
              tags: [estimateText(estimates.find((e) => e.id === task.estimate), t) ?? [], ...(task.labels ?? []).map((l) => labels.find((x) => x.id === l)?.name ?? [])].flat(),
            })),
          }))}
          cardMenu={space.archived ? [] : [{ id: 'archive', label: t('archive'), icon: 'archive' }]}
          onMove={({ cardId, to, before, after }) => void attempt(move.run({ id: cardId, stage: to, ...(before ? { before } : after ? { after } : {}) }), t).then((ok) => {
            if (!ok) void board.refresh()
          })}
          onCardPress={setOpenId}
          onCardAction={({ cardId }) => void attempt(archive.run({ id: cardId, archived: true }), t)}
          onLoadMore={(columnId) => {
            setStage(columnId)
            filter(setGroup)('all')
          }}
        />
      ) : (
        <>
        <FilterBar
          search={search}
          searchPlaceholder={t('searchTasks')}
          onSearchChange={filter(setSearch)}
          onClear={() => {
            setStage('')
            setAssignee('')
            setPriority('')
            setLabel('')
            setCycle('')
            setPage(1)
          }}
        >
          <Filter id="stage" label={t('stage')} value={stage} options={stageOptions(stages)} onChange={(v) => filter(setStage)(String(v ?? ''))} />
          <Filter id="assignee" label={t('assignee')} kind="person" value={assignee} onChange={(v) => filter(setAssignee)(String(v ?? ''))} />
          <Filter id="priority" label={t('priority')} value={priority} options={priorityOptions(t)} onChange={(v) => filter(setPriority)(String(v ?? ''))} />
          <Filter id="label" label={t('labels')} value={label} searchable options={labels.map((l) => ({ value: l.id, label: l.name }))} onChange={(v) => filter(setLabel)(String(v ?? ''))} />
          {space.cycles ? <Filter id="cycle" label={t('cycle')} value={cycle} options={cycles.map((c) => ({ value: c.id, label: c.name }))} onChange={(v) => filter(setCycle)(String(v ?? ''))} /> : null}
        </FilterBar>
        {phone ? (
          <>
            <List>
              {(list.data?.tasks ?? []).map(({ task, key }) => (
                <ListItem
                  key={task.id}
                  title={task.title}
                  subtitle={`${key} · ${stageById.get(task.stage)?.name ?? ''}`}
                  person={task.assignee ?? undefined}
                  meta={task.due ?? undefined}
                  marker={task.priority >= 3 ? 'chevron-up' : undefined}
                  markerLabel={task.priority >= 3 ? t(task.priority === 4 ? 'urgent' : 'high') : undefined}
                  onPress={() => navigate(`/tasks/${task.id}`)}
                />
              ))}
            </List>
            {!list.loading && !list.data?.tasks.length ? <EmptyState icon="check" title={t('noTasks')} /> : null}
            {(list.data?.total ?? 0) > (list.data?.tasks.length ?? 0) && PAGE_SIZE * page < PHONE_MAX ? <Button variant="ghost" onPress={() => setPage(page + 1)}>{t('showMore')}</Button> : null}
          </>
        ) : (
        <Table
          caption={t('tasks', { n: list.data?.total ?? 0 })}
          emptyText={t('noTasks')}
          columns={[
            { key: 'key', label: t('key'), width: 'sm' },
            { key: 'title', label: t('title') },
            { key: 'stage', label: t('stage'), type: 'badge', tones: stageTones(stages) },
            { key: 'priority', label: t('priority'), type: 'level', levels: priorityLevels(t), sortable: true },
            { key: 'assignee', label: t('assignee'), type: 'person' },
            { key: 'due', label: t('due'), type: 'date', sortable: true },
            { key: 'updatedAt', label: t('updated'), type: 'relative', sortable: true },
          ]}
          rows={(list.data?.tasks ?? []).map(({ task, key }) => ({
            id: task.id,
            key,
            title: task.title,
            stage: stageById.get(task.stage)?.name ?? '',
            priority: String(task.priority),
            assignee: task.assignee ?? null,
            due: task.due ?? null,
            updatedAt: (task as { updatedAt?: string }).updatedAt ?? task.createdAt,
          }))}
          sort={sort}
          onSortChange={(next) => filter(setSort)(sort?.key === next.key ? undefined : { key: next.key, direction: next.key === 'due' ? 'asc' : 'desc' })}
          page={page}
          pageSize={PAGE_SIZE}
          pageSizes={[PAGE_SIZE]}
          total={list.data?.total ?? 0}
          onPageChange={(p) => setPage(p.page)}
          activeRow={openId ?? undefined}
          onRowPress={setOpenId}
        />
        )}
        </>
      )}
      <Dialog open={openId !== null} side="right" size="lg" modal={false} title={open.data?.task.title ?? ''} header={open.data ? <><TaskHeader detail={open.data} /><TaskMenu detail={open.data} onGone={() => setOpenId(null)} /></> : null} onClose={() => setOpenId(null)}>
        {open.data ? <TaskBody detail={open.data} /> : null}
      </Dialog>
      <Dialog
        open={creating}
        title={t('newTask')}
        onClose={() => setCreating(false)}
        actions={
          <>
            <Button onPress={() => setCreating(false)}>{t('cancel')}</Button>
            <Button variant="primary" loading={create.loading} disabled={!title.trim()} onPress={submit}>
              {t('create')}
            </Button>
          </>
        }
      >
        <Form onSubmit={submit}>
          <TextField label={t('title')} value={title} onChange={setTitle} autoFocus required />
          <Select label={t('stage')} value={newStage} options={stageOptions(stages)} placeholder={stages.find((s) => s.category === 'todo')?.name} onChange={setNewStage} />
        </Form>
      </Dialog>
    </Page>
  )
}
