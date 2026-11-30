import { useEffect, useState, type ReactElement } from 'react'
import { TypeProperties, useTypes } from './types'
import { useAction, useCollection, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Command, Conversation, Dialog, Disclosure, EmptyState, FilePreview, Form, Image, List, ListItem, Menu, Page, Popover, Progress, Properties, Property, RichText, RichTextField, Section, Skeleton, Stack, Text, TextField, UploadButton, useNavigate, type ListItemProperty, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES, CLOSED, cycleStatus, PRIORITIES, TASK_KEY, taskKey, type Category, type Cycle, type DescriptionVersion, type FileRef, type KeyedTask, type Label, type Module, type Space, type Stage, type Task, type TaskDetail, type TaskList } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { ActivitySection } from './activity'
import { EMPTY_TASK, NewTaskDialog, type NewTask } from './drafts'
import { DescriptionHistory, TaskReactions } from './extras'
import { LinksSection, RelationsSection, TaskPicker, useFolds, type RelationChoice, RELATION_CHOICES } from './relations'
import { attempt, CATEGORY_KEYS, CATEGORY_STATES, CATEGORY_TONES, estimateText, priorityLevels, priorityOptions, stageOptions, useEstimates, useLastView, useOpened, useVisit } from '../project'

/** Types a browser draws in `<img>`: others (HEIC, TIFF) stay a plain file. */
const isImage = (file: FileRef) => /^image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)$/i.test(file.contentType)

const RELATION_LABELS: Record<RelationChoice, Key> = { relates: 'relRelates', duplicates: 'relDuplicates', blockedBy: 'relBlockedBy', blocks: 'relBlocks' }

export function useTask(id: string | null) {
  const read = useReadAction<TaskDetail>(app, 'taskDetail', id ? { id } : null, { collections: ['tasks', 'comments', 'attachments', 'stages', 'spaces', 'relations', 'links', 'reactions'] })
  useVisit('task', read.data?.task.id)
  return read
}

export function useDeleteTask(onDone?: (id: string) => void) {
  const { t } = useT()
  const remove = useAction(app, 'deleteTask')
  const [asking, setAsking] = useState<{ id: string; key: string } | null>(null)
  const dialog = (
    <Dialog
      open={asking !== null}
      title={t('deleteTaskQuestion', { key: asking?.key ?? '' })}
      description={t('deleteTaskText')}
      size="sm"
      onClose={() => setAsking(null)}
      actions={
        <>
          <Button onPress={() => setAsking(null)}>{t('cancel')}</Button>
          <Button
            variant="danger"
            loading={remove.loading}
            onPress={() => {
              const target = asking
              if (!target) return
              void attempt(remove.run({ id: target.id }), t).then((ok) => {
                setAsking(null)
                if (ok) onDone?.(target.id)
              })
            }}
          >
            {t('delete')}
          </Button>
        </>
      }
    >
      {null}
    </Dialog>
  )
  return { ask: (id: string, key: string) => setAsking({ id, key }), dialog }
}

function copyOf(task: Task, t: ReturnType<typeof useT>['t']): NewTask {
  return {
    ...EMPTY_TASK,
    title: t('copyTitle', { title: task.title }),
    description: task.description ?? '',
    stage: task.stage,
    priority: task.priority ? String(task.priority) : '',
    due: task.due ?? '',
    ...(task.start ? { start: task.start } : {}),
    ...(task.labels?.length ? { labels: task.labels } : {}),
    ...(task.assignees?.length ? { assignees: task.assignees } : {}),
    ...(task.type ? { type: task.type, values: task.values ?? {} } : {}),
    ...(task.cycle ? { cycle: task.cycle } : {}),
    ...(task.modules?.length ? { modules: task.modules } : {}),
    ...(task.estimate ? { estimate: task.estimate } : {}),
    ...(task.parent ? { parent: task.parent } : {}),
  }
}

export function TaskMenu({ detail, onGone, inToolbar }: { detail: TaskDetail; onGone?: () => void; inToolbar?: boolean }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 })
  const subscribe = useAction(app, 'subscribe')
  const archive = useAction(app, 'archiveTask')
  const move = useAction(app, 'moveToSpace')
  const update = useAction(app, 'updateTask')
  const navigate = useNavigate()
  const [history, setHistory] = useState(false)
  const [title, setTitle] = useState<string | null>(null)
  const [archiving, setArchiving] = useState(false)
  const [copying, setCopying] = useState<NewTask | null>(null)
  const copied = useOpened(!!copying)
  const removal = useDeleteTask(() => onGone ? onGone() : navigate('/'))
  const { task, key } = detail
  const subscribed = !!me && (task.subscribers ?? []).includes(me)
  const others = (spaces.items as unknown as Space[]).filter((s) => s.id !== task.space)
  const items: MenuEntry[] = [
    ...(detail.space.archived ? [] : [{ id: 'duplicate', label: t('makeCopy'), icon: 'copy' as const }]),
    { id: 'newtab', label: t('openInNewTab'), icon: 'external', openInNewTab: `/tasks/${task.id}` },
    ...(task.archived || task.state === 'done' || task.state === 'cancelled' ? [{ id: 'archive', label: t(task.archived ? 'unarchive' : 'archive'), icon: 'archive' as const }] : []),
    { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' },
    { type: 'separator' },
    ...(inToolbar ? [] : [{ id: 'subscribe', label: t(subscribed ? 'unsubscribe' : 'subscribe'), icon: 'bell' as const }]),
    { id: 'copy', label: t('copyKey'), icon: 'copy', copy: key },
    ...(inToolbar ? [] : [{ id: 'share', label: t('share'), icon: 'share' as const, share: { path: `/tasks/${task.id}`, title: `${key} ${task.title}` } }]),
    ...(detail.space.archived ? [] : [{ id: 'rename', label: t('rename'), icon: 'edit' as const }]),
    { id: 'history', label: t('descriptionHistory'), icon: 'history' },
    ...(others.length && !task.parent && !detail.subtasks.length ? [{ id: 'move', label: t('moveToSpace'), icon: 'folder', items: others.map((s) => ({ id: `space:${s.id}`, label: s.name })) }] : []),
  ]
  const rename = () => title?.trim() && title.length <= 300 && void attempt(update.run({ id: task.id, title }), t).then((ok) => ok && setTitle(null))
  const select = (id: string) => {
    if (id === 'subscribe') void attempt(subscribe.run({ id: task.id, on: !subscribed }), t)
    else if (id === 'archive' && !task.archived) setArchiving(true)
    else if (id === 'archive') void attempt(archive.run({ id: task.id, archived: false }), t)
    else if (id.startsWith('space:')) void attempt(move.run({ id: task.id, space: id.slice(6) }), t)
    else if (id === 'history') setHistory(true)
    else if (id === 'rename') setTitle(task.title)
    else if (id === 'delete') removal.ask(task.id, key)
    else if (id === 'duplicate') setCopying(copyOf(task, t))
  }
  return (
    <>
      {inToolbar ? <Menu size="sm" icon="more" tooltip={t('task')} variant="ghost" items={items} onSelect={select} /> : <Menu icon="more" label={t('task')} variant="ghost" items={items} onSelect={select} />}
      <DescriptionHistory detail={detail} open={history} onClose={() => setHistory(false)} />
      {removal.dialog}
      {copied ? <NewTaskDialog space={detail.space} value={copying} onChange={setCopying} onClose={() => setCopying(null)} onCreated={(id) => {
        setCopying(null)
        navigate(`/tasks/${id}`)
      }} /> : null}
      <Dialog
        open={archiving}
        title={t('archiveTaskQuestion', { key })}
        description={t('archiveTaskText')}
        size="sm"
        onClose={() => setArchiving(false)}
        actions={
          <>
            <Button onPress={() => setArchiving(false)}>{t('cancel')}</Button>
            <Button variant="primary" loading={archive.loading} onPress={() => void attempt(archive.run({ id: task.id, archived: true }), t).then((ok) => {
              setArchiving(false)
              if (ok) onGone?.()
            })}>
              {t('archive')}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
      <Dialog
        open={title !== null}
        title={t('rename')}
        onClose={() => setTitle(null)}
        actions={
          <>
            <Button onPress={() => setTitle(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={update.loading} disabled={!title?.trim() || title.length > 300} onPress={rename}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={rename}>
          <TextField label={t('title')} value={title ?? ''} onChange={setTitle} description={`${(title ?? '').length}/300`} error={title !== null && !title.trim() ? t('titleRequired') : (title ?? '').length > 300 ? t('titleTooLong') : undefined} autoFocus required />
        </Form>
      </Dialog>
    </>
  )
}

type Pick = 'stage' | 'priority' | 'assignees' | 'labels' | 'estimate' | 'cycle' | 'modules'
type SubBy = 'none' | 'stage' | 'priority' | 'assignee'
type SubOrder = 'rank' | 'createdAt' | 'updatedAt' | 'start' | 'priority'
type SubProp = 'key' | 'stage' | 'priority' | 'start' | 'due' | 'assignees' | 'estimate'
type SubView = { by: SubBy; order: SubOrder; props: SubProp[]; priorities: string[]; states: Category[]; assignees: string[] }
const SUB_VIEW: SubView = { by: 'none', order: 'rank', props: ['key', 'stage', 'priority', 'start', 'due', 'assignees', 'estimate'], priorities: [], states: [], assignees: [] }
const SUB_BY_KEYS: Record<SubBy, Key> = { none: 'none', stage: 'stage', priority: 'priority', assignee: 'assignees' }
const SUB_ORDER_KEYS: Record<SubOrder, Key> = { rank: 'orderManual', createdAt: 'lastCreated', updatedAt: 'lastUpdated', start: 'start', priority: 'priority' }
const SUB_PROP_KEYS: Record<SubProp, Key> = { key: 'key', stage: 'stage', priority: 'priority', start: 'start', due: 'due', assignees: 'assignees', estimate: 'estimate' }
const NOBODY = '-'

function sorted(tasks: Task[], order: SubOrder): Task[] {
  if (order === 'rank') return tasks
  const value = (x: Task) => (order === 'priority' ? String(9 - x.priority) : order === 'createdAt' || order === 'updatedAt' ? (x[order] ?? '') : (x.start ?? '￿'))
  const flip = order === 'createdAt' || order === 'updatedAt' ? -1 : 1
  return [...tasks].sort((a, b) => flip * value(a).localeCompare(value(b)))
}

export function TaskBody({ detail, onOpen, onGone }: { detail: TaskDetail; onOpen?: (id: string) => void; onGone?: () => void }) {
  const { t, locale } = useT()
  const me = useMe(app).user?.id
  const navigate = useNavigate()
  const { task, space, stage } = detail
  const open = onOpen ?? ((id: string) => navigate(`/tasks/${id}`))
  const stages = useCollection(app, 'stages', { where: { space: space.id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const labelsC = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const labels = labelsC.items as unknown as Label[]
  const estimates = useEstimates(space)
  const cycles = (useCollection(app, 'cycles', { where: { space: space.cycles ? space.id : '' }, orderBy: { field: 'start', direction: 'desc' }, limit: 100 }).items as unknown as Cycle[]).filter((c) => c.id === task.cycle || (!c.archived && cycleStatus(c) !== 'completed'))
  const modules = useCollection(app, 'modules', { where: { space: space.modules ? space.id : '', archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 100 }).items as unknown as Module[]
  const siblings = (useCollection(app, 'tasks', { where: { parent: task.parent ?? '' }, orderBy: { field: 'rank', direction: 'asc' }, limit: 50 }).items as unknown as Task[]).filter((x) => task.parent && x.id !== task.id)
  const typed = useTypes(space.id)
  const update = useAction(app, 'updateTask')
  const move = useAction(app, 'moveTask')
  const create = useAction(app, 'createTask')
  const attach = useAction(app, 'attachFile')
  const detach = useAction(app, 'removeAttachment')
  const comment = useAction(app, 'addComment')
  const editComment = useAction(app, 'editComment')
  const deleteComment = useAction(app, 'deleteComment')
  const react = useAction(app, 'react')
  const subscribe = useAction(app, 'subscribe')
  const removal = useDeleteTask((id) => id === task.id && (onGone ? onGone() : navigate(`/spaces/${space.id}`)))
  const [description, setDescription] = useState<string | null>(null)
  const [asks, setAsks] = useState({ link: 0 })
  const [relating, setRelating] = useState<RelationChoice | null>(null)
  const [creating, setCreating] = useState<NewTask | null>(null)
  const created = useOpened(!!creating)
  const [adopting, setAdopting] = useState(false)
  const [picking, setPicking] = useState<Pick | null>(null)
  const [history, setHistory] = useState(false)
  const [dropping, setDropping] = useState<{ id: string; name: string } | null>(null)
  const [viewing, setViewing] = useState<{ id: string; file: FileRef } | null>(null)
  const [parentQuery, setParentQuery] = useState('')
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  const [sub, setSub] = useState<SubView>(SUB_VIEW)
  const [showDetails, setShowDetails] = useState(true)
  const [showStructure, setShowStructure] = useState(true)
  const [editing, setEditing] = useState<string>()
  const folds = useFolds()
  const locked = !!space.archived || !!task.archived
  const restore = useAction(app, 'archiveTask')
  const versions = useReadAction<{ versions: DescriptionVersion[] }>(app, 'descriptionHistory', task.description ? { id: task.id } : null, { collections: ['tasks'] }).data?.versions ?? []
  const lastEdit = versions[0]
  const parentFinds = useReadAction<TaskList>(app, 'listTasks', !locked && !detail.subtasks.length ? { space: space.id, topLevel: true, group: 'all', limit: 20, ...(parentQuery.trim() ? { title: parentQuery.trim().slice(0, 100) } : {}) } : null, { collections: ['tasks'] }).data?.tasks ?? []
  const mentionable = useReadAction<TaskList>(app, 'listTasks', locked || mentionQuery === null ? null : { space: space.id, group: 'all', limit: 20, ...(mentionQuery.trim() ? { title: mentionQuery.trim().slice(0, 100) } : {}) }, { collections: ['tasks'] }).data?.tasks ?? []
  const taskSuggestions = [{ trigger: '@', items: mentionable.filter((x) => x.task.id !== task.id).map((x) => ({ id: x.task.id, label: `${x.key} ${x.task.title}`, icon: 'document' as const, insert: `[${x.key}](/tasks/${x.task.id})` })) }]
  const people = usePeople(app, { ids: [...new Set([lastEdit?.actor, task.author, ...detail.subtasks.flatMap((s) => s.assignees ?? [])].filter((x): x is string => !!x))] })
  const set = (patch: Record<string, unknown>) => void attempt(update.run({ id: task.id, ...patch }), t)
  const doneStage = stages.find((s) => s.category === 'done')
  const todoStage = stages.find((s) => s.category === 'todo')
  const subscribed = !!me && (task.subscribers ?? []).includes(me)
  const assigned = !!me && (task.assignees ?? []).includes(me)
  const keyOf = (x: Task) => taskKey(space.key, x.number)
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const levels = priorityLevels(t)

  const fields: Record<Pick, ReactElement | null> = {
    stage: <Property key="stage" label={t('stage')} icon="circle" type="select" value={stage.id} options={stageOptions(stages)} readOnly={locked} onChange={(v) => void attempt(move.run({ id: task.id, stage: v }), t)} />,
    priority: <Property key="priority" label={t('priority')} icon="chart" type="select" value={String(task.priority)} options={priorityOptions(t)} readOnly={locked} onChange={(v) => set({ priority: Number(v) })} />,
    assignees: <Property key="assignees" label={t('assignees')} icon="users" type="people" value={task.assignees ?? []} readOnly={locked} onChange={(v) => set(Array.isArray(v) && v.length ? { assignees: v } : { clear: ['assignees'] })} />,
    labels: (
      <Property
        key="labels"
        label={t('labels')}
        icon="tag"
        type="multi-select"
        value={task.labels ?? []}
        options={labels.map((l) => ({ value: l.id, label: l.name, color: l.color ?? undefined }))}
        readOnly={locked}
        onChange={(v) => set({ labels: v })}
        onOptionCreate={locked ? undefined : (name) => void labelsC.insert({ name: name.trim().slice(0, 40) }).then((made) => set({ labels: [...(task.labels ?? []), (made as unknown as { id: string }).id] }), (err: unknown) => void attempt(Promise.reject(err), t))}
      />
    ),
    estimate: space.estimates ? <Property key="estimate" label={t('estimate')} icon="hash" type="select" value={task.estimate ?? ''} options={[{ value: '', label: t('none') }, ...estimates.map((e) => ({ value: e.id, label: estimateText(e, t)! }))]} readOnly={locked} onChange={(v) => set(v ? { estimate: v } : { clear: ['estimate'] })} /> : null,
    cycle: space.cycles ? <Property key="cycle" label={t('cycle')} icon="refresh" type="select" value={task.cycle ?? ''} options={[{ value: '', label: t('noCycle') }, ...cycles.map((c) => ({ value: c.id, label: c.name }))]} readOnly={locked} onChange={(v) => set(v ? { cycle: v } : { clear: ['cycle'] })} /> : null,
    modules: space.modules ? <Property key="modules" label={t('modules')} icon="layers" type="multi-select" value={task.modules ?? []} options={modules.map((m) => ({ value: m.id, label: m.name }))} readOnly={locked} onChange={(v) => set({ modules: v })} /> : null,
  }
  const PICK_LABELS: Record<Pick, Key> = { stage: 'stage', priority: 'priority', assignees: 'assignees', labels: 'labels', estimate: 'estimate', cycle: 'cycle', modules: 'modules' }
  const PICK_KEYS: Array<[Pick, string]> = [['stage', 's'], ['priority', 'p'], ['assignees', 'a'], ['labels', 'l'], ['estimate', 'Shift+E'], ['cycle', 'Shift+C'], ['modules', 'Shift+M']]

  const shows = (p: SubProp) => sub.props.includes(p)
  const filtered = detail.subtasks.filter((s) => (!sub.priorities.length || sub.priorities.includes(String(s.priority))) && (!sub.states.length || sub.states.includes(s.state)) && (!sub.assignees.length || sub.assignees.some((p) => (p === NOBODY ? !s.assignees?.length : (s.assignees ?? []).includes(p)))))
  const narrowed = !!(sub.priorities.length || sub.states.length || sub.assignees.length)
  const subPeople = [...new Set(detail.subtasks.flatMap((s) => s.assignees ?? []))]
  const groups: Array<{ id: string; title: string; tasks: Task[] }> =
    sub.by === 'stage'
      ? stages.map((g) => ({ id: g.id, title: g.name, tasks: filtered.filter((s) => s.stage === g.id) }))
      : sub.by === 'priority'
        ? PRIORITIES.map((p, i) => ({ id: String(i), title: t(p), tasks: filtered.filter((s) => s.priority === i) })).reverse()
        : sub.by === 'assignee'
          ? [...subPeople.map((p) => ({ id: p, title: people.name(p), tasks: filtered.filter((s) => (s.assignees ?? []).includes(p)) })), { id: NOBODY, title: t('noAssignee'), tasks: filtered.filter((s) => !s.assignees?.length) }]
          : [{ id: 'all', title: '', tasks: filtered }]
  const doneCount = detail.subtasks.filter((s) => s.state === 'done').length
  const subChips = (s: Task): ListItemProperty[] => {
    const st = stages.find((x) => x.id === s.stage)
    const est = estimateText(estimates.find((e) => e.id === s.estimate), t)
    return [
      ...(shows('stage') && st ? [{ type: 'state' as const, name: t('stage'), state: { group: CATEGORY_STATES[st.category], label: st.name }, ...(locked ? {} : { id: 'stage', edit: { type: 'select' as const, options: stageOptions(stages) }, value: s.stage }) }] : []),
      ...(shows('priority') ? [{ type: 'level' as const, name: t('priority'), level: levels[String(s.priority)]!, ...(locked ? {} : { id: 'priority', edit: { type: 'select' as const, options: priorityOptions(t) }, value: String(s.priority) }) }] : []),
      ...(shows('start') && s.start ? [{ type: 'date' as const, name: t('start'), date: s.start }] : []),
      ...(shows('due') && s.due ? [{ type: 'date' as const, name: t('due'), date: s.due }] : []),
      ...(shows('assignees') && (s.assignees?.length || !locked) ? [{ type: 'people' as const, name: t('assignees'), people: s.assignees ?? [], ...(locked ? {} : { id: 'assignees', edit: { type: 'people' as const } }) }] : []),
      ...(shows('estimate') && est ? [{ type: 'text' as const, name: t('estimate'), label: est, icon: 'hash' as const }] : []),
    ]
  }
  const subMenu = (s: Task): MenuEntry[] => [
    { id: 'open', label: t('open'), icon: 'arrow-right' },
    { id: 'link', label: t('copyLink'), icon: 'link', share: { path: `/tasks/${s.id}`, title: `${keyOf(s)} ${s.title}` } },
    ...(locked ? [] : [{ type: 'separator' as const }, { id: 'unparent', label: t('removeParent'), icon: 'x' }, { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const }]),
  ]
  const subRow = (s: Task) => (
    <ListItem
      key={s.id}
      caption={shows('key') ? keyOf(s) : undefined}
      title={s.title}
      properties={subChips(s)}
      done={CLOSED.includes(s.state)}
      onDoneChange={locked ? undefined : (done) => void attempt(move.run({ id: s.id, stage: (done ? doneStage : todoStage)?.id }), t)}
      onPropertyChange={
        locked
          ? undefined
          : ({ id, value }) => {
              if (id === 'stage' && typeof value === 'string') void attempt(move.run({ id: s.id, stage: value }), t)
              else if (id === 'priority') void attempt(update.run({ id: s.id, priority: Number(value ?? 0) }), t)
              else if (id === 'assignees') void attempt(update.run({ id: s.id, ...(Array.isArray(value) && value.length ? { assignees: value } : { clear: ['assignees'] }) }), t)
            }
      }
      menu={subMenu(s)}
      onMenuSelect={(id) => {
        if (id === 'open') open(s.id)
        else if (id === 'unparent') void attempt(update.run({ id: s.id, clear: ['parent'] }), t)
        else if (id === 'delete') removal.ask(s.id, keyOf(s))
      }}
      onPress={() => open(s.id)}
    />
  )
  const checkList = <V extends string>(id: string, label: string, options: Array<{ value: V; label: string }>, chosen: V[]): MenuEntry => ({ type: 'group', label, items: options.map((o) => ({ id: `${id}:${o.value}`, label: o.label, checked: chosen.includes(o.value) })) })
  const flip = <V extends string>(list: V[], v: V) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const onDisplay = (id: string) => {
    const [what, v] = id.split(':') as [string, string]
    if (what === 'by') setSub({ ...sub, by: v as SubBy })
    else if (what === 'order') setSub({ ...sub, order: v as SubOrder })
    else if (what === 'prop') setSub({ ...sub, props: flip(sub.props, v as SubProp) })
  }
  const onFilter = (id: string) => {
    const [what, v] = id.split(':') as [string, string]
    if (what === 'priority') setSub({ ...sub, priorities: flip(sub.priorities, v) })
    else if (what === 'state') setSub({ ...sub, states: flip(sub.states, v as Category) })
    else if (what === 'assignee') setSub({ ...sub, assignees: flip(sub.assignees, v) })
  }
  const addSubItems: MenuEntry[] = [
    { id: 'create', label: t('createNew'), icon: 'add' },
    { id: 'existing', label: t('addExisting'), icon: 'search' },
  ]
  const onAddSub = (id: string) => (id === 'create' ? setCreating({ ...EMPTY_TASK, parent: task.id }) : setAdopting(true))
  const adopt = (picked: KeyedTask[]) => void attempt(Promise.all(picked.map((p) => update.run({ id: p.task.id, parent: task.id }))), t).then((ok) => ok && setAdopting(false))
  const send = ({ value, attachments }: { value: string; attachments: FileRef[] }) => {
    const files = attachments.map((f) => (f.contentType.startsWith('image/') ? `![${f.name}](file:${f.id})` : `[${f.name}](file:${f.id})`))
    void attempt(comment.run({ task: task.id, text: [value, ...files].filter((x) => x.trim()).join('\n\n') }), t)
  }
  const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

  return (
    <Stack gap="lg">
      {space.archived ? <Banner tone="warning">{t('spaceArchived')}</Banner> : null}
      {task.archived && !space.archived ? (
        <Stack direction="horizontal" gap="sm" align="center">
          <Stack grow>
            <Banner tone="info">{t('taskArchivedBanner')}</Banner>
          </Stack>
          <Button size="sm" icon="undo" loading={restore.loading} onPress={() => void attempt(restore.run({ id: task.id, archived: false }), t)}>
            {t('restore')}
          </Button>
        </Stack>
      ) : null}
      {locked ? null : (
        <>
          <Command label={t(assigned ? 'unassignMe' : 'assignToMe')} shortcut="i" icon="user" group={detail.key} disabled={!me} onRun={() => me && set(assigned ? ((task.assignees ?? []).length > 1 ? { assignees: (task.assignees ?? []).filter((p) => p !== me) } : { clear: ['assignees'] }) : { assignees: [...(task.assignees ?? []), me] })} />
          {PRIORITIES.map((p, i) => (
            <Command key={p} label={t('setPriority', { p: t(p) })} shortcut={String(i)} group={detail.key} disabled={task.priority === i} onRun={() => set({ priority: i })} />
          ))}
          {stages.map((s) => (
            <Command key={s.id} label={`${t('moveTo')} ${s.name}`} group={detail.key} disabled={s.id === stage.id} onRun={() => void attempt(move.run({ id: task.id, stage: s.id }), t)} />
          ))}
          {PICK_KEYS.map(([p, key]) => (fields[p] ? <Command key={p} label={t('changeField', { what: t(PICK_LABELS[p]) })} shortcut={key} group={detail.key} onRun={() => setPicking(p)} /> : null))}
          <Command label={t(subscribed ? 'unsubscribe' : 'subscribe')} shortcut="Shift+S" icon="bell" group={detail.key} disabled={!me} onRun={() => void attempt(subscribe.run({ id: task.id, on: !subscribed }), t)} />
          <Command label={t('delete')} shortcut="Mod+Backspace" icon="trash" group={detail.key} onRun={() => removal.ask(task.id, detail.key)} />
          <Command label={t('copyKey')} shortcut="Mod+." icon="copy" group={detail.key} copy={detail.key} />
          <Command label={t('copyName')} shortcut="Mod+Shift+'" icon="copy" group={detail.key} copy={task.title} />
          <Command label={t('copyLink')} shortcut="Mod+Shift+," icon="link" group={detail.key} share={{ path: `/tasks/${task.id}`, title: `${detail.key} ${task.title}` }} />
        </>
      )}
      <Stack direction="horizontal" gap="xs" align="center" wrap>
        {detail.parent ? (
          <>
            <Button size="sm" variant="ghost" icon="arrow-left" onPress={() => open(detail.parent!.id)}>
              {keyOf(detail.parent)}
            </Button>
            <Menu
              size="sm"
              icon="more"
              tooltip={t('moreActions')}
              variant="ghost"
              items={[
                { type: 'group', label: t('siblingTasks'), items: siblings.length ? siblings.map((x) => ({ id: `sibling:${x.id}`, label: `${keyOf(x)} ${x.title}` })) : [{ id: 'none', label: t('noSiblings'), disabled: true }] },
                ...(locked ? [] : [{ type: 'separator' as const }, { id: 'unparent', label: t('removeParent'), icon: 'x', tone: 'danger' as const }]),
              ]}
              onSelect={(id) => (id === 'unparent' ? set({ clear: ['parent'] }) : id.startsWith('sibling:') ? open(id.slice(8)) : undefined)}
            />
            <Text tone="muted">/</Text>
          </>
        ) : null}
        <Button size="sm" variant="ghost" copy={detail.key}>
          {detail.key}
        </Button>
      </Stack>
      <Properties layout="inline">
        {fields.stage}
        {fields.priority}
        {fields.assignees}
        <Property label={t('start')} icon="calendar" type="date" value={task.start ?? ''} readOnly={locked} onChange={(v) => set(v ? { start: v } : { clear: ['start'] })} />
        <Property label={t('due')} icon="clock" type="date" value={task.due ?? ''} readOnly={locked} onChange={(v) => set(v ? { due: v } : { clear: ['due'] })} />
      </Properties>
      <Section
        title={t('description')}
        actions={
          locked ? null : description === null ? (
            <Button size="sm" variant="ghost" icon="edit" onPress={() => setDescription(task.description ?? '')}>
              {t('edit')}
            </Button>
          ) : (
            <>
              <Button size="sm" variant="ghost" onPress={() => setDescription(null)}>
                {t('cancel')}
              </Button>
              <Button size="sm" variant="primary" loading={update.loading} onPress={() => void attempt(update.run({ id: task.id, ...(description ? { description } : { clear: ['description'] }) }), t).then((ok) => ok && setDescription(null))}>
                {t('save')}
              </Button>
            </>
          )
        }
      >
        {description !== null ? (
          <RichTextField value={description} onChange={setDescription} mentions suggestions={taskSuggestions} onSuggest={({ query }) => setMentionQuery(query)} collection="attachments" field="file" minRows={6} autoFocus />
        ) : task.description ? (
          <RichText value={task.description} clamp={6} />
        ) : (
          <Text tone="muted">{t('noDescription')}</Text>
        )}
      </Section>
      <Stack direction="horizontal" gap="sm" align="center" wrap>
        <TaskReactions detail={detail} locked={locked} />
        {lastEdit && !locked ? (
          <Button size="sm" variant="ghost" icon="history" onPress={() => setHistory(true)}>
            {t('lastEditedBy', { name: lastEdit.actor ? people.name(lastEdit.actor) : '?', date: when(lastEdit.at) })}
          </Button>
        ) : null}
      </Stack>
      <DescriptionHistory detail={detail} open={history} onClose={() => setHistory(false)} />
      {locked ? null : (
        <Stack direction="horizontal" gap="xs" wrap>
          {!task.parent ? <Menu size="sm" variant="secondary" icon="add" label={t('addSubtask')} items={addSubItems} onSelect={onAddSub} /> : null}
          <Menu size="sm" variant="secondary" icon="gantt" label={t('addRelation')} items={RELATION_CHOICES.map((k) => ({ id: k, label: t(RELATION_LABELS[k]) }))} onSelect={(k) => setRelating(k as RelationChoice)} />
          <Button size="sm" variant="secondary" icon="link" onPress={() => setAsks((a) => ({ link: a.link + 1 }))}>
            {t('addLink')}
          </Button>
          <UploadButton size="sm" variant="secondary" icon="paperclip" label={t('attach')} collection="attachments" field="file" multiple onUpload={(files: FileRef[]) => void attempt(attach.run({ task: task.id, files }), t)} />
        </Stack>
      )}
      {!task.parent && detail.subtasks.length ? (
        <Disclosure
          title={t('subtasks')}
          count={detail.subtasks.length}
          open={folds.open('subtasks')}
          onToggle={folds.toggle('subtasks')}
          actions={
            <>
              <Popover size="sm" variant="ghost" label={`${doneCount}/${detail.subtasks.length}`} icon="circle" width="sm">
                <Stack gap="sm">
                  <Text weight="semibold">{t('progress')}</Text>
                  <Progress value={Math.round((doneCount / detail.subtasks.length) * 100)} max={100} label={`${Math.round((doneCount / detail.subtasks.length) * 100)} %`} tone={doneCount === detail.subtasks.length ? 'success' : undefined} />
                  {CATEGORIES.map((c) => (
                    <Text key={c} size="sm">{`${t(CATEGORY_KEYS[c])}: ${detail.subtasks.filter((s) => s.state === c).length}`}</Text>
                  ))}
                </Stack>
              </Popover>
              <Menu
                size="sm"
                variant="ghost"
                icon="sliders"
                tooltip={t('display')}
                items={[
                  checkList('by', t('groupBy'), (['stage', 'priority', 'assignee', 'none'] as const).map((b) => ({ value: b, label: t(SUB_BY_KEYS[b]) })), [sub.by]),
                  checkList('order', t('orderBy'), (['rank', 'createdAt', 'updatedAt', 'start', 'priority'] as const).map((o) => ({ value: o, label: t(SUB_ORDER_KEYS[o]) })), [sub.order]),
                  checkList('prop', t('properties'), (Object.keys(SUB_PROP_KEYS) as SubProp[]).map((p) => ({ value: p, label: t(SUB_PROP_KEYS[p]) })), sub.props),
                ]}
                onSelect={onDisplay}
              />
              <Menu
                size="sm"
                variant={narrowed ? 'secondary' : 'ghost'}
                icon="filter"
                tooltip={t('filters')}
                items={[
                  checkList('priority', t('priority'), PRIORITIES.map((p, i) => ({ value: String(i), label: t(p) })).reverse(), sub.priorities),
                  checkList('state', t('stage'), CATEGORIES.map((c) => ({ value: c, label: t(CATEGORY_KEYS[c]) })), sub.states),
                  checkList('assignee', t('assignees'), [...subPeople.map((p) => ({ value: p, label: people.name(p) })), { value: NOBODY, label: t('noAssignee') }], sub.assignees),
                ]}
                onSelect={onFilter}
              />
              {locked ? null : <Menu size="sm" variant="ghost" icon="add" tooltip={t('addSubtask')} items={addSubItems} onSelect={onAddSub} />}
            </>
          }
        >
          {!filtered.length ? (
            <Stack gap="sm" align="start">
              <Text tone="muted">{t('noFilterMatch')}</Text>
              <Button size="sm" onPress={() => setSub({ ...sub, priorities: [], states: [], assignees: [] })}>
                {t('clearFilters')}
              </Button>
            </Stack>
          ) : sub.by === 'none' ? (
            <List addLabel={t('addSubtask')} onAdd={locked ? undefined : (title) => void attempt(create.run({ space: space.id, title, parent: task.id }), t)}>
              {sorted(filtered, sub.order).map(subRow)}
            </List>
          ) : (
            <Stack gap="sm">
              {groups
                .filter((g) => g.tasks.length)
                .map((g) => (
                  <Disclosure key={g.id} variant="group" title={g.title} count={g.tasks.length} open={folds.open(`g:${g.id}`)} onToggle={folds.toggle(`g:${g.id}`)}>
                    <List>{sorted(g.tasks, sub.order).map(subRow)}</List>
                  </Disclosure>
                ))}
            </Stack>
          )}
        </Disclosure>
      ) : null}
      <RelationsSection detail={detail} locked={locked} relating={relating} onRelating={setRelating} onOpen={open} onDelete={removal.ask} />
      <LinksSection detail={detail} locked={locked} request={asks.link} />
      {detail.attachments.length ? (
        <Disclosure title={t('attachments')} count={detail.attachments.length} open={folds.open('files')} onToggle={folds.toggle('files')} actions={locked ? null : <UploadButton size="sm" variant="ghost" icon="add" tooltip={t('attach')} collection="attachments" field="file" multiple onUpload={(files: FileRef[]) => void attempt(attach.run({ task: task.id, files }), t)} />}>
          <List>
            {detail.attachments.map((a) =>
              a.file ? (
                <ListItem
                  key={a.id}
                  title={a.file.name}
                  subtitle={size(a.file.size)}
                  icon="document"
                  thumbnail={isImage(a.file) ? a.file : undefined}
                  meta={a.createdAt ? when(a.createdAt) : undefined}
                  properties={a.createdBy ? [{ type: 'people', name: t('uploadedBy'), people: [a.createdBy] }] : undefined}
                  onPress={() => a.file && setViewing({ id: a.id, file: a.file })}
                  menu={locked ? undefined : [{ id: 'remove', label: t('delete'), icon: 'trash', tone: 'danger' }]}
                  onMenuSelect={() => a.file && setDropping({ id: a.id, name: a.file.name })}
                />
              ) : null,
            )}
          </List>
        </Disclosure>
      ) : null}
      <Section title={t('properties')} description={task.updatedAt ? t('updatedOn', { date: when(task.updatedAt) }) : undefined}>
        <Stack gap="md">
          <Disclosure title={t('details')} open={showDetails} onToggle={setShowDetails}>
            <Properties>
              {!detail.subtasks.length ? (
                <Property
                  label={t('parent')}
                  icon="arrow-left"
                  type="relation"
                  placeholder={t('addParent')}
                  value={task.parent ? [task.parent] : []}
                  options={[...(detail.parent ? [{ value: detail.parent.id, label: `${keyOf(detail.parent)} ${detail.parent.title}` }] : []), ...parentFinds.filter((x) => x.task.id !== task.id && x.task.id !== task.parent).map((x) => ({ value: x.task.id, label: `${x.key} ${x.task.title}` }))]}
                  readOnly={locked}
                  onSearch={setParentQuery}
                  onChange={(v) => {
                    const ids = (Array.isArray(v) ? v : [v]).filter((x) => x)
                    const next = ids.find((x) => x !== task.parent) ?? ids[0]
                    set(next ? { parent: next } : { clear: ['parent'] })
                  }}
                />
              ) : null}
              {fields.labels}
              {typed.types.length || task.type ? (
                <Property label={t('type')} icon="layers" type="select" value={task.type ?? ''} options={[{ value: '', label: t('noType') }, ...typed.types.map((x) => ({ value: x.id, label: x.name, icon: x.icon ?? undefined }))]} readOnly={locked} onChange={(v) => set(v ? { type: v } : { clear: ['type'] })} />
              ) : null}
              <TypeProperties fields={typed.fieldsOf(task.type)} values={task.values ?? {}} readOnly={locked} onChange={(id, value) => set({ values: { [id]: value } })} />
              {fields.estimate}
            </Properties>
          </Disclosure>
          <Disclosure title={t('spaceStructure')} open={showStructure} onToggle={setShowStructure}>
            <Properties>
              <Property label={t('space')} icon="folder" type="link" value={space.name} onPress={() => navigate(`/spaces/${space.id}`)} />
              {fields.cycle}
              {fields.modules}
            </Properties>
          </Disclosure>
          <Properties>
            {task.author ? <Property label={t('createdBy')} icon="user" type="person" value={task.author} readOnly /> : null}
            <Property label={t('createdOnLabel')} icon="calendar" value={when(task.createdAt)} readOnly />
            {task.updatedAt ? <Property label={t('updatedOnLabel')} icon="clock" value={when(task.updatedAt)} readOnly /> : null}
            {task.state === 'done' && task.closedAt ? <Property label={t('completedOn')} icon="check" value={when(task.closedAt)} readOnly /> : null}
          </Properties>
        </Stack>
      </Section>
      <ActivitySection
        detail={detail}
        composer={locked ? null : <RichTextField placeholder={t('writeComment')} mentions suggestions={taskSuggestions} onSuggest={({ query }) => setMentionQuery(query)} collection="attachments" field="file" submitLabel={t('comments')} onSubmit={send} />}
        comments={
        <Conversation
          messages={detail.comments.map((c) => ({
            id: c.id,
            at: c.createdAt,
            author: c.author ? { person: c.author } : { name: c.externalAuthor ?? '?' },
            text: c.text,
            mine: c.author === me,
            edited: !!c.edited,
            badges: c.viaAgent ? [{ icon: 'sparkles', label: t('viaAgent') }] : undefined,
            reactions: detail.reactions.filter((r) => r.comment === c.id).map((r) => ({ emoji: r.emoji, count: r.count, mine: r.mine, people: r.people })),
            menu: c.author === me && !locked ? [{ id: 'edit', label: t('edit'), icon: 'edit' }, { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' }] : [],
          }))}
          scrollKey={`task:${task.id}`}
          composer={!locked}
          placeholder={t('writeComment')}
          mentions
          suggestions={taskSuggestions}
          onSuggest={({ query }) => setMentionQuery(query)}
          collection="attachments"
          field="file"
          reactions={!locked}
          onReact={({ messageId, emoji }) => void attempt(react.run({ task: task.id, comment: messageId, emoji }), t)}
          editing={editing}
          onSend={send}
          onMessageMenu={({ messageId, actionId }) => (actionId === 'edit' ? setEditing(messageId) : void attempt(deleteComment.run({ id: messageId }), t))}
          onEdit={({ messageId, value }) => {
            setEditing(undefined)
            void attempt(editComment.run({ id: messageId, text: value }), t)
          }}
          onEditCancel={() => setEditing(undefined)}
        />
        }
      />
      {removal.dialog}
      {created ? <NewTaskDialog space={space} value={creating} onChange={setCreating} onClose={() => setCreating(null)} onCreated={() => setCreating(null)} /> : null}
      <TaskPicker open={adopting} title={t('addExisting')} space={space.id} topLevel exclude={[task.id, ...detail.subtasks.map((s) => s.id)]} multiple busy={update.loading} onPick={adopt} onClose={() => setAdopting(false)} />
      <Dialog open={picking !== null} title={picking ? t('changeField', { what: t(PICK_LABELS[picking]) }) : ''} size="sm" onClose={() => setPicking(null)} actions={<Button onPress={() => setPicking(null)}>{t('close')}</Button>}>
        <Properties>{picking ? fields[picking] : null}</Properties>
      </Dialog>
      <Dialog open={viewing !== null} title={viewing?.file.name ?? ''} size={viewing && isImage(viewing.file) ? 'xl' : 'md'} onClose={() => setViewing(null)} actions={<Button onPress={() => setViewing(null)}>{t('close')}</Button>}>
        {viewing ? (
          <Stack gap="md">
            {isImage(viewing.file) ? <Image file={viewing.file} alt={viewing.file.name} fit="contain" aspect="auto" height={560} /> : null}
            <FilePreview collection="attachments" record={viewing.id} field="file" file={viewing.file} />
          </Stack>
        ) : null}
      </Dialog>
      <Dialog
        open={dropping !== null}
        title={t('deleteAttachment')}
        description={t('deleteAttachmentText', { name: dropping?.name ?? '' })}
        size="sm"
        onClose={() => setDropping(null)}
        actions={
          <>
            <Button onPress={() => setDropping(null)}>{t('cancel')}</Button>
            <Button variant="danger" loading={detach.loading} onPress={() => dropping && void attempt(detach.run({ id: dropping.id }), t).then(() => setDropping(null))}>
              {t('delete')}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
    </Stack>
  )
}

export type PeekMode = 'side' | 'modal'

export function TaskToolbar({ detail, onGone, mode, onMode, page }: { detail: TaskDetail; onGone?: () => void; mode?: PeekMode; onMode?: (mode: PeekMode) => void; page?: boolean }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const navigate = useNavigate()
  const subscribe = useAction(app, 'subscribe')
  const { task, key } = detail
  const subscribed = !!me && (task.subscribers ?? []).includes(me)
  return (
    <>
      {page ? null : <Button size="sm" variant="ghost" icon="maximize" label={t('openPage')} onPress={() => navigate(`/tasks/${task.id}`)} />}
      {onMode ? (
        <Menu
          size="sm"
          variant="ghost"
          icon={mode === 'modal' ? 'square' : 'layout'}
          tooltip={t('peekLayout')}
          items={[
            { id: 'side', label: t('peekSide'), icon: 'layout', checked: mode !== 'modal' },
            { id: 'modal', label: t('peekModal'), icon: 'square', checked: mode === 'modal' },
            { id: 'full', label: t('peekFull'), icon: 'maximize' },
          ]}
          onSelect={(id) => (id === 'full' ? navigate(`/tasks/${task.id}`) : onMode(id as PeekMode))}
        />
      ) : null}
      {task.archived ? null : (
        <Button size="sm" variant="secondary" icon="bell" loading={subscribe.loading} onPress={() => void attempt(subscribe.run({ id: task.id, on: !subscribed }), t)}>
          {t(subscribed ? 'unsubscribe' : 'subscribe')}
        </Button>
      )}
      <Button size="sm" variant="ghost" icon="link" label={t('copyLink')} share={{ path: `/tasks/${task.id}`, title: `${key} ${task.title}` }} />
      <TaskMenu detail={detail} onGone={onGone} inToolbar />
    </>
  )
}

export function TaskHeader({ detail }: { detail: TaskDetail }) {
  const { t } = useT()
  return <Badge tone={CATEGORY_TONES[detail.stage.category]}>{`${detail.key} · ${t(CATEGORY_KEYS[detail.stage.category])}`}</Badge>
}

export function TaskPanel({ openId, read, onClose, onOpen }: { openId: string | null; read: ReturnType<typeof useTask>; onClose: () => void; onOpen: (id: string) => void }) {
  const { t } = useT()
  const last = useLastView<{ mode: PeekMode }>('taskPeek')
  const [own, setOwn] = useState<PeekMode | null>(null)
  const mode: PeekMode = own ?? last.saved?.mode ?? 'side'
  const detail = read.data
  const change = (next: PeekMode) => {
    setOwn(next)
    last.save({ mode: next })
  }
  return (
    <Dialog
      open={openId !== null}
      side={mode === 'modal' ? 'center' : 'right'}
      size="lg"
      modal={mode === 'modal'}
      title={detail?.task.title ?? (read.loading ? t('loading') : t('taskMissing'))}
      toolbar={detail ? <TaskToolbar detail={detail} onGone={onClose} mode={mode} onMode={change} /> : null}
      header={detail ? <TaskHeader detail={detail} /> : null}
      onClose={onClose}
    >
      {detail ? (
        <TaskBody detail={detail} onOpen={onOpen} onGone={onClose} />
      ) : read.loading ? (
        <Skeleton lines={6} />
      ) : (
        <Stack gap="md" align="center">
          <EmptyState icon="search" title={t('taskMissing')} description={t('taskMissingText')} />
          <Button onPress={onClose}>{t('closePeek')}</Button>
        </Stack>
      )}
    </Dialog>
  )
}

export function TaskPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const raw = params.id ?? ''
  const keyed = TASK_KEY.test(raw.toUpperCase())
  const found = useReadAction<{ id: string }>(app, 'findTask', keyed ? { key: raw } : null, { collections: ['tasks'] })
  const task = useTask(keyed ? (found.data?.id ?? null) : raw || null)
  const [peek, setPeek] = useState<string | null>(null)
  const peeked = useTask(peek)
  const detail = task.data
  const request = detail?.task.intake ? detail : null
  useEffect(() => {
    if (request) navigate(`/spaces/${request.space.id}/intake`, { replace: true })
  }, [request?.task.id])
  if (!detail || request) {
    return (
      <Page title={t('task')}>
        {task.loading || found.loading || request ? null : (
          <Stack gap="md" align="center">
            <EmptyState icon="search" title={t('taskMissing')} description={t('taskMissingText')} />
            <Button onPress={() => navigate('/my')}>{t('viewOtherTasks')}</Button>
          </Stack>
        )}
      </Page>
    )
  }
  return (
    <Page title={detail.task.title} documentTitle={`${detail.key} ${detail.task.title}`} subtitle={`${detail.key} · ${detail.stage.name}`} breadcrumbs={[{ label: detail.space.name, path: `/spaces/${detail.space.id}/overview` }, { label: t('spaceTasks'), path: `/spaces/${detail.space.id}/items` }, { label: detail.key }]} onRefresh={task.refresh} actions={<TaskToolbar detail={detail} page onGone={() => navigate(`/spaces/${detail.space.id}`)} />}>
      <TaskBody detail={detail} onOpen={(id) => (id === detail.task.id ? setPeek(null) : setPeek(id))} />
      <TaskPanel openId={peek} read={peeked} onClose={() => setPeek(null)} onOpen={setPeek} />
    </Page>
  )
}
