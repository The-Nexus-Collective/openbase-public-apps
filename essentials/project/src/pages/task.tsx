import { useState } from 'react'
import { TypeProperties, useTypes } from './types'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Command, Conversation, Dialog, Disclosure, EmptyState, FileLink, Form, List, ListItem, Menu, Page, Properties, Property, RichText, RichTextField, Section, Stack, Text, TextField, UploadButton, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CLOSED, cycleStatus, PRIORITIES, type Cycle, type FileRef, type Label, type Module, type Space, type Stage, type TaskDetail } from '../../shared/project'
import { useT } from '../i18n'
import { ActivitySection } from './activity'
import { DescriptionHistory, TaskReactions } from './extras'
import { LinksSection, RelationsSection } from './relations'
import { attempt, CATEGORY_KEYS, CATEGORY_TONES, estimateText, priorityOptions, stageOptions, useEstimates, useVisit } from '../project'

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

export function TaskMenu({ detail, onGone, inToolbar }: { detail: TaskDetail; onGone?: () => void; inToolbar?: boolean }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 })
  const subscribe = useAction(app, 'subscribe')
  const archive = useAction(app, 'archiveTask')
  const move = useAction(app, 'moveToSpace')
  const copy = useAction(app, 'copyTask')
  const update = useAction(app, 'updateTask')
  const navigate = useNavigate()
  const [history, setHistory] = useState(false)
  const [title, setTitle] = useState<string | null>(null)
  const removal = useDeleteTask(() => onGone ? onGone() : navigate('/'))
  const { task, key } = detail
  const subscribed = !!me && (task.subscribers ?? []).includes(me)
  const others = (spaces.items as unknown as Space[]).filter((s) => s.id !== task.space)
  const items: MenuEntry[] = [
    ...(inToolbar ? [] : [{ id: 'subscribe', label: t(subscribed ? 'unsubscribe' : 'subscribe'), icon: 'bell' as const }]),
    { id: 'copy', label: t('copyKey'), icon: 'copy', copy: key },
    { id: 'newtab', label: t('openInNewTab'), icon: 'external', openInNewTab: `/tasks/${task.id}` },
    ...(inToolbar ? [] : [{ id: 'share', label: t('share'), icon: 'share' as const, share: { path: `/tasks/${task.id}`, title: `${key} ${task.title}` } }]),
    { type: 'separator' },
    ...(detail.space.archived ? [] : [{ id: 'rename', label: t('rename'), icon: 'edit' as const }]),
    { id: 'duplicate', label: t('makeCopy'), icon: 'copy' },
    { id: 'history', label: t('descriptionHistory'), icon: 'history' },
    ...(others.length && !task.parent && !detail.subtasks.length ? [{ id: 'move', label: t('moveToSpace'), icon: 'folder', items: others.map((s) => ({ id: `space:${s.id}`, label: s.name })) }] : []),
    ...(task.archived || task.state === 'done' || task.state === 'cancelled' ? [{ id: 'archive', label: t(task.archived ? 'unarchive' : 'archive'), icon: 'archive' as const }] : []),
    { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' },
  ]
  const select = (id: string) => {
    if (id === 'subscribe') void attempt(subscribe.run({ id: task.id, on: !subscribed }), t)
    else if (id === 'archive') void attempt(archive.run({ id: task.id, archived: !task.archived }), t).then((ok) => ok && !task.archived && onGone?.())
    else if (id.startsWith('space:')) void attempt(move.run({ id: task.id, space: id.slice(6) }), t)
    else if (id === 'history') setHistory(true)
    else if (id === 'rename') setTitle(task.title)
    else if (id === 'delete') removal.ask(task.id, key)
    else if (id === 'duplicate') void copy.run({ id: task.id }).then((made) => navigate(`/tasks/${(made as { id: string }).id}`), (err: unknown) => void attempt(Promise.reject(err), t))
  }
  return (
    <>
      {inToolbar ? <Menu size="sm" icon="more" tooltip={t('task')} variant="ghost" items={items} onSelect={select} /> : <Menu icon="more" label={t('task')} variant="ghost" items={items} onSelect={select} />}
      <DescriptionHistory detail={detail} open={history} onClose={() => setHistory(false)} />
      {removal.dialog}
      <Dialog
        open={title !== null}
        title={t('rename')}
        onClose={() => setTitle(null)}
        actions={
          <>
            <Button onPress={() => setTitle(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={update.loading} disabled={!title?.trim()} onPress={() => title?.trim() && void attempt(update.run({ id: task.id, title }), t).then((ok) => ok && setTitle(null))}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => title?.trim() && void attempt(update.run({ id: task.id, title }), t).then((ok) => ok && setTitle(null))}>
          <TextField label={t('title')} value={title ?? ''} onChange={setTitle} autoFocus required />
        </Form>
      </Dialog>
    </>
  )
}

export function TaskBody({ detail }: { detail: TaskDetail }) {
  const { t, locale } = useT()
  const me = useMe(app).user?.id
  const navigate = useNavigate()
  const { task, space, stage } = detail
  const stages = useCollection(app, 'stages', { where: { space: space.id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const estimates = useEstimates(space)
  const cycles = (useCollection(app, 'cycles', { where: { space: space.cycles ? space.id : '' }, orderBy: { field: 'start', direction: 'desc' }, limit: 100 }).items as unknown as Cycle[]).filter((c) => c.id === task.cycle || (!c.archived && cycleStatus(c) !== 'completed'))
  const modules = useCollection(app, 'modules', { where: { space: space.modules ? space.id : '', archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 100 }).items as unknown as Module[]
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
  const [description, setDescription] = useState<string | null>(null)
  const [subtasksOpen, setSubtasksOpen] = useState(false)
  const [asks, setAsks] = useState({ relation: 0, link: 0 })
  const [showDetails, setShowDetails] = useState(true)
  const [showStructure, setShowStructure] = useState(true)
  const [editing, setEditing] = useState<string>()
  const locked = !!space.archived || !!task.archived
  const restore = useAction(app, 'archiveTask')
  const set = (patch: Record<string, unknown>) => void attempt(update.run({ id: task.id, ...patch }), t)
  const doneStage = stages.find((s) => s.category === 'done')
  const todoStage = stages.find((s) => s.category === 'todo')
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
          <Command label={t('assignToMe')} shortcut="i" icon="user" group={detail.key} disabled={!me || (task.assignees ?? []).includes(me)} onRun={() => me && set({ assignees: [...(task.assignees ?? []), me] })} />
          {PRIORITIES.map((p, i) => (
            <Command key={p} label={t('setPriority', { p: t(p) })} shortcut={String(i)} group={detail.key} disabled={task.priority === i} onRun={() => set({ priority: i })} />
          ))}
          {stages.map((s) => (
            <Command key={s.id} label={`${t('moveTo')} ${s.name}`} group={detail.key} disabled={s.id === stage.id} onRun={() => void attempt(move.run({ id: task.id, stage: s.id }), t)} />
          ))}
        </>
      )}
      <TaskReactions detail={detail} locked={locked} />
      <Properties layout="inline">
        <Property label={t('stage')} icon="circle" type="select" value={stage.id} options={stageOptions(stages)} readOnly={locked} onChange={(v) => void attempt(move.run({ id: task.id, stage: v }), t)} />
        <Property label={t('priority')} icon="chart" type="select" value={String(task.priority)} options={priorityOptions(t)} readOnly={locked} onChange={(v) => set({ priority: Number(v) })} />
        <Property label={t('assignees')} icon="users" type="people" value={task.assignees ?? []} readOnly={locked} onChange={(v) => set(Array.isArray(v) && v.length ? { assignees: v } : { clear: ['assignees'] })} />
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
              <Button size="sm" variant="primary" onPress={() => void attempt(update.run({ id: task.id, ...(description ? { description } : { clear: ['description'] }) }), t).then((ok) => ok && setDescription(null))}>
                {t('save')}
              </Button>
            </>
          )
        }
      >
        {description !== null ? (
          <RichTextField value={description} onChange={setDescription} mentions collection="attachments" field="file" minRows={6} autoFocus />
        ) : task.description ? (
          <RichText value={task.description} />
        ) : (
          <Text tone="muted">{t('noDescription')}</Text>
        )}
      </Section>
      {locked ? null : (
        <Stack direction="horizontal" gap="xs" wrap>
          {!task.parent ? (
            <Button size="sm" variant="secondary" icon="add" onPress={() => setSubtasksOpen(true)}>
              {t('addSubtask')}
            </Button>
          ) : null}
          <Button size="sm" variant="secondary" icon="gantt" onPress={() => setAsks((a) => ({ ...a, relation: a.relation + 1 }))}>
            {t('addRelation')}
          </Button>
          <Button size="sm" variant="secondary" icon="link" onPress={() => setAsks((a) => ({ ...a, link: a.link + 1 }))}>
            {t('addLink')}
          </Button>
          <UploadButton size="sm" variant="secondary" icon="paperclip" label={t('attach')} collection="attachments" field="file" multiple onUpload={(files: FileRef[]) => void attempt(attach.run({ task: task.id, files }), t)} />
        </Stack>
      )}
      {!task.parent && (detail.subtasks.length || subtasksOpen) ? (
        <Section title={t('subtasks')}>
          <List addLabel={t('addSubtask')} onAdd={locked ? undefined : (title) => void attempt(create.run({ space: space.id, title, parent: task.id }), t)}>
            {detail.subtasks.map((s) => (
              <ListItem
                key={s.id}
                title={s.title}
                people={s.assignees ?? undefined}
                done={CLOSED.includes(s.state)}
                onDoneChange={locked ? undefined : (done) => void attempt(move.run({ id: s.id, stage: (done ? doneStage : todoStage)?.id }), t)}
                onPress={() => navigate(`/tasks/${s.id}`)}
              />
            ))}
          </List>
        </Section>
      ) : null}
      <RelationsSection detail={detail} locked={locked} request={asks.relation} />
      <LinksSection detail={detail} locked={locked} request={asks.link} />
      {detail.attachments.length ? (
        <Section title={t('attachments')} actions={locked ? null : <UploadButton size="sm" variant="ghost" icon="paperclip" label={t('attach')} collection="attachments" field="file" multiple onUpload={(files: FileRef[]) => void attempt(attach.run({ task: task.id, files }), t)} />}>
          <List>
            {detail.attachments.map((a) =>
              a.file ? (
                <ListItem key={a.id} title={a.file.name} icon="document" actions={<FileLink file={a.file} collection="attachments" record={a.id} field="file" />} menu={locked ? undefined : [{ id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' }]} onMenuSelect={() => void attempt(detach.run({ id: a.id }), t)} />
              ) : null,
            )}
          </List>
        </Section>
      ) : null}
      <Disclosure title={t('details')} open={showDetails} onToggle={setShowDetails}>
        <Properties>
          <Property label={t('labels')} icon="tag" type="multi-select" value={task.labels ?? []} options={labels.map((l) => ({ value: l.id, label: l.name, color: l.color ?? undefined }))} readOnly={locked} onChange={(v) => set({ labels: v })} />
          {typed.types.length || task.type ? (
            <Property label={t('type')} icon="layers" type="select" value={task.type ?? ''} options={[{ value: '', label: t('noType') }, ...typed.types.map((x) => ({ value: x.id, label: x.name, icon: x.icon ?? undefined }))]} readOnly={locked} onChange={(v) => set(v ? { type: v } : { clear: ['type'] })} />
          ) : null}
          <TypeProperties fields={typed.fieldsOf(task.type)} values={task.values ?? {}} readOnly={locked} onChange={(id, value) => set({ values: { [id]: value } })} />
          {space.estimates ? (
            <Property label={t('estimate')} icon="hash" type="select" value={task.estimate ?? ''} options={[{ value: '', label: t('none') }, ...estimates.map((e) => ({ value: e.id, label: estimateText(e, t)! }))]} readOnly={locked} onChange={(v) => set(v ? { estimate: v } : { clear: ['estimate'] })} />
          ) : null}
          {detail.parent ? <Property label={t('parent')} icon="arrow-left" type="link" value={detail.parent.title} onPress={() => navigate(`/tasks/${detail.parent!.id}`)} /> : null}
        </Properties>
      </Disclosure>
      <Disclosure title={t('spaceStructure')} open={showStructure} onToggle={setShowStructure}>
        <Properties>
          <Property label={t('space')} icon="folder" type="link" value={space.name} onPress={() => navigate(`/spaces/${space.id}`)} />
          {space.cycles ? (
            <Property label={t('cycle')} icon="refresh" type="select" value={task.cycle ?? ''} options={[{ value: '', label: t('noCycle') }, ...cycles.map((c) => ({ value: c.id, label: c.name }))]} readOnly={locked} onChange={(v) => set(v ? { cycle: v } : { clear: ['cycle'] })} />
          ) : null}
          {space.modules ? (
            <Property label={t('modules')} icon="layers" type="multi-select" value={task.modules ?? []} options={modules.map((m) => ({ value: m.id, label: m.name }))} readOnly={locked} onChange={(v) => set({ modules: v })} />
          ) : null}
        </Properties>
      </Disclosure>
      <Text tone="muted" size="xs">
        {t('createdOn', { date: new Date(task.createdAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })}
        {task.updatedAt ? ` · ${t('updatedOn', { date: new Date(task.updatedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })}` : ''}
      </Text>
      <ActivitySection
        detail={detail}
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
          reactions={!locked}
          onReact={({ messageId, emoji }) => void attempt(react.run({ task: task.id, comment: messageId, emoji }), t)}
          editing={editing}
          onSend={({ value }) => void attempt(comment.run({ task: task.id, text: value }), t)}
          onMessageMenu={({ messageId, actionId }) => (actionId === 'edit' ? setEditing(messageId) : void attempt(deleteComment.run({ id: messageId }), t))}
          onEdit={({ messageId, value }) => {
            setEditing(undefined)
            void attempt(editComment.run({ id: messageId, text: value }), t)
          }}
          onEditCancel={() => setEditing(undefined)}
        />
        }
      />
    </Stack>
  )
}

export function TaskToolbar({ detail, onGone }: { detail: TaskDetail; onGone?: () => void }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const navigate = useNavigate()
  const subscribe = useAction(app, 'subscribe')
  const { task, key } = detail
  const subscribed = !!me && (task.subscribers ?? []).includes(me)
  return (
    <>
      <Button size="sm" variant="ghost" icon="maximize" label={t('openPage')} onPress={() => navigate(`/tasks/${task.id}`)} />
      <Button size="sm" variant="secondary" icon="bell" loading={subscribe.loading} onPress={() => void attempt(subscribe.run({ id: task.id, on: !subscribed }), t)}>
        {t(subscribed ? 'unsubscribe' : 'subscribe')}
      </Button>
      <Button size="sm" variant="ghost" icon="link" label={t('copyLink')} share={{ path: `/tasks/${task.id}`, title: `${key} ${task.title}` }} />
      <TaskMenu detail={detail} onGone={onGone} inToolbar />
    </>
  )
}

export function TaskHeader({ detail }: { detail: TaskDetail }) {
  const { t } = useT()
  return <Badge tone={CATEGORY_TONES[detail.stage.category]}>{`${detail.key} · ${t(CATEGORY_KEYS[detail.stage.category])}`}</Badge>
}

export function TaskPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const task = useTask(params.id ?? null)
  const detail = task.data
  if (!detail) {
    return <Page title={t('task')}>{task.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  }
  return (
    <Page title={detail.task.title} subtitle={`${detail.key} · ${detail.stage.name}`} breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: detail.space.name, path: `/spaces/${detail.space.id}` }, { label: detail.key }]} onRefresh={task.refresh} actions={<TaskMenu detail={detail} onGone={() => navigate(`/spaces/${detail.space.id}`)} />}>
      <TaskBody detail={detail} />
    </Page>
  )
}
