import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Command, Conversation, EmptyState, FileLink, List, ListItem, Menu, Page, Properties, Property, RichText, RichTextField, Section, Stack, Text, UploadButton, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CLOSED, cycleStatus, PRIORITIES, type Cycle, type FileRef, type Label, type Space, type Stage, type TaskDetail } from '../../shared/project'
import { useT } from '../i18n'
import { attempt, CATEGORY_KEYS, CATEGORY_TONES, estimateText, priorityOptions, stageOptions, useEstimates } from '../project'

export function useTask(id: string | null) {
  return useReadAction<TaskDetail>(app, 'taskDetail', id ? { id } : null, { collections: ['tasks', 'comments', 'attachments', 'stages', 'spaces'] })
}

export function TaskMenu({ detail, onGone }: { detail: TaskDetail; onGone?: () => void }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 })
  const subscribe = useAction(app, 'subscribe')
  const archive = useAction(app, 'archiveTask')
  const move = useAction(app, 'moveToSpace')
  const { task, key } = detail
  const subscribed = !!me && (task.subscribers ?? []).includes(me)
  const others = (spaces.items as unknown as Space[]).filter((s) => s.id !== task.space)
  const items: MenuEntry[] = [
    { id: 'subscribe', label: t(subscribed ? 'unsubscribe' : 'subscribe'), icon: 'bell' },
    { id: 'copy', label: t('copyKey'), icon: 'copy', copy: key },
    { id: 'share', label: t('share'), icon: 'share', share: { path: `/tasks/${task.id}`, title: `${key} ${task.title}` } },
    { type: 'separator' },
    ...(others.length && !task.parent && !detail.subtasks.length ? [{ id: 'move', label: t('moveToSpace'), icon: 'folder', items: others.map((s) => ({ id: `space:${s.id}`, label: s.name })) }] : []),
    { id: 'archive', label: t(task.archived ? 'unarchive' : 'archive'), icon: 'archive' },
  ]
  const select = (id: string) => {
    if (id === 'subscribe') void attempt(subscribe.run({ id: task.id, on: !subscribed }), t)
    else if (id === 'archive') void attempt(archive.run({ id: task.id, archived: !task.archived }), t).then((ok) => ok && !task.archived && onGone?.())
    else if (id.startsWith('space:')) void attempt(move.run({ id: task.id, space: id.slice(6) }), t)
  }
  return <Menu icon="more" label={t('task')} variant="ghost" items={items} onSelect={select} />
}

export function TaskBody({ detail }: { detail: TaskDetail }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const navigate = useNavigate()
  const { task, space, stage } = detail
  const stages = useCollection(app, 'stages', { where: { space: space.id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const estimates = useEstimates(space)
  const cycles = (useCollection(app, 'cycles', { where: { space: space.cycles ? space.id : '' }, orderBy: { field: 'start', direction: 'desc' }, limit: 100 }).items as unknown as Cycle[]).filter((c) => c.id === task.cycle || (!c.archived && cycleStatus(c) !== 'completed'))
  const update = useAction(app, 'updateTask')
  const move = useAction(app, 'moveTask')
  const create = useAction(app, 'createTask')
  const attach = useAction(app, 'attachFile')
  const detach = useAction(app, 'removeAttachment')
  const comment = useAction(app, 'addComment')
  const editComment = useAction(app, 'editComment')
  const deleteComment = useAction(app, 'deleteComment')
  const [description, setDescription] = useState<string | null>(null)
  const [editing, setEditing] = useState<string>()
  const locked = !!space.archived
  const set = (patch: Record<string, unknown>) => void attempt(update.run({ id: task.id, ...patch }), t)
  const doneStage = stages.find((s) => s.category === 'done')
  const todoStage = stages.find((s) => s.category === 'todo')
  return (
    <Stack gap="lg">
      {locked ? <Banner tone="warning">{t('spaceArchived')}</Banner> : null}
      {locked ? null : (
        <>
          <Command label={t('assignToMe')} shortcut="i" icon="user" group={detail.key} disabled={!me || task.assignee === me} onRun={() => me && set({ assignee: me })} />
          {PRIORITIES.map((p, i) => (
            <Command key={p} label={t('setPriority', { p: t(p) })} shortcut={String(i)} group={detail.key} disabled={task.priority === i} onRun={() => set({ priority: i })} />
          ))}
          {stages.map((s) => (
            <Command key={s.id} label={`${t('moveTo')} ${s.name}`} group={detail.key} disabled={s.id === stage.id} onRun={() => void attempt(move.run({ id: task.id, stage: s.id }), t)} />
          ))}
        </>
      )}
      <Properties>
        <Property label={t('title')} value={task.title} readOnly={locked} onChange={(v) => String(v).trim() && set({ title: v })} />
        <Property label={t('stage')} type="select" value={stage.id} options={stageOptions(stages)} readOnly={locked} onChange={(v) => void attempt(move.run({ id: task.id, stage: v }), t)} />
        <Property label={t('assignee')} type="person" value={task.assignee ?? ''} readOnly={locked} onChange={(v) => set(v ? { assignee: v } : { clear: ['assignee'] })} />
        <Property label={t('priority')} type="select" value={String(task.priority)} options={priorityOptions(t)} readOnly={locked} onChange={(v) => set({ priority: Number(v) })} />
        <Property label={t('labels')} type="multi-select" value={task.labels ?? []} options={labels.map((l) => ({ value: l.id, label: l.name }))} readOnly={locked} onChange={(v) => set({ labels: v })} />
        {space.estimates ? (
          <Property label={t('estimate')} type="select" value={task.estimate ?? ''} options={[{ value: '', label: t('none') }, ...estimates.map((e) => ({ value: e.id, label: estimateText(e, t)! }))]} readOnly={locked} onChange={(v) => set(v ? { estimate: v } : { clear: ['estimate'] })} />
        ) : null}
        {space.cycles ? (
          <Property label={t('cycle')} type="select" value={task.cycle ?? ''} options={[{ value: '', label: t('noCycle') }, ...cycles.map((c) => ({ value: c.id, label: c.name }))]} readOnly={locked} onChange={(v) => set(v ? { cycle: v } : { clear: ['cycle'] })} />
        ) : null}
        <Property label={t('due')} type="date" value={task.due ?? ''} readOnly={locked} onChange={(v) => set(v ? { due: v } : { clear: ['due'] })} />
        <Property label={t('space')} type="link" value={space.name} onPress={() => navigate(`/spaces/${space.id}`)} />
        {detail.parent ? <Property label={t('parent')} type="link" value={detail.parent.title} onPress={() => navigate(`/tasks/${detail.parent!.id}`)} /> : null}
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
      {!task.parent ? (
        <Section title={t('subtasks')}>
          <List addLabel={t('addSubtask')} onAdd={locked ? undefined : (title) => void attempt(create.run({ space: space.id, title, parent: task.id }), t)}>
            {detail.subtasks.map((s) => (
              <ListItem
                key={s.id}
                title={s.title}
                person={s.assignee ?? undefined}
                done={CLOSED.includes(s.state)}
                onDoneChange={locked ? undefined : (done) => void attempt(move.run({ id: s.id, stage: (done ? doneStage : todoStage)?.id }), t)}
                onPress={() => navigate(`/tasks/${s.id}`)}
              />
            ))}
          </List>
        </Section>
      ) : null}
      <Section title={t('attachments')} actions={locked ? null : <UploadButton size="sm" variant="ghost" icon="paperclip" label={t('attach')} collection="attachments" field="file" multiple onUpload={(files: FileRef[]) => void attempt(attach.run({ task: task.id, files }), t)} />}>
        <List>
          {detail.attachments.map((a) =>
            a.file ? (
              <ListItem key={a.id} title={a.file.name} icon="document" actions={<FileLink file={a.file} collection="attachments" record={a.id} field="file" />} menu={locked ? undefined : [{ id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' }]} onMenuSelect={() => void attempt(detach.run({ id: a.id }), t)} />
            ) : null,
          )}
        </List>
      </Section>
      <Section title={t('comments')}>
        <Conversation
          messages={detail.comments.map((c) => ({
            id: c.id,
            at: c.createdAt,
            author: c.author ? { person: c.author } : { name: c.externalAuthor ?? '?' },
            text: c.text,
            mine: c.author === me,
            edited: !!c.edited,
            badges: c.viaAgent ? [{ icon: 'sparkles', label: t('viaAgent') }] : undefined,
            menu: c.author === me && !locked ? [{ id: 'edit', label: t('edit'), icon: 'edit' }, { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' }] : [],
          }))}
          scrollKey={`task:${task.id}`}
          composer={!locked}
          placeholder={t('writeComment')}
          mentions
          editing={editing}
          onSend={({ value }) => void attempt(comment.run({ task: task.id, text: value }), t)}
          onMessageMenu={({ messageId, actionId }) => (actionId === 'edit' ? setEditing(messageId) : void attempt(deleteComment.run({ id: messageId }), t))}
          onEdit={({ messageId, value }) => {
            setEditing(undefined)
            void attempt(editComment.run({ id: messageId, text: value }), t)
          }}
          onEditCancel={() => setEditing(undefined)}
        />
      </Section>
    </Stack>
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
    <Page title={detail.task.title} subtitle={`${detail.key} · ${detail.stage.name}`} onRefresh={task.refresh} actions={<TaskMenu detail={detail} onGone={() => navigate(`/spaces/${detail.space.id}`)} />}>
      <TaskBody detail={detail} />
    </Page>
  )
}
