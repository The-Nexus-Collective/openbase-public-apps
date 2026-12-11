import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, List, ListItem, Menu, PersonSelect, Section, Select, Skeleton, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ACTIVITY_DIRECTIONS, ACTIVITY_KINDS, type ActivityDirection, type ActivityKind } from '../../shared/constants'
import { ACTIVITY_ICONS, activityKey, attempt, todayIso, TIMELINE_COLLECTIONS, useCrm, type Rec } from '../lib'

/** The record a part belongs to: exactly one of person, organization or deal. */
export type Target = { person?: string; organization?: string; deal?: string }

const whereOf = (target: Target) => ({ ...(target.person ? { person: target.person } : {}), ...(target.organization ? { organization: target.organization } : {}), ...(target.deal ? { deal: target.deal } : {}) })

const MANUAL_KINDS: ActivityKind[] = ['note', 'call', 'meeting', 'email', 'other']

/** The shared timeline of a record, newest first, with what other apps wrote and activities of merged records. */
export function TimelineSection({ target, editable, limit }: { target: Target; editable: boolean; limit?: number }) {
  const { t, dateTime } = useCrm()
  const [shown, setShown] = useState(limit ?? 50)
  const [adding, setAdding] = useState<ActivityKind | null>(null)
  const { data, loading } = useReadAction<{ items: Rec<'activities'>[] }>(app, 'listTimeline', { ...whereOf(target), limit: Math.min(shown + 1, 200) }, { collections: TIMELINE_COLLECTIONS })
  const items = data?.items ?? []
  const more = items.length > shown && shown < 200
  const addMenu = editable ? (
    <Menu label={t('logActivity')} icon="add" items={MANUAL_KINDS.map((k) => ({ id: k, label: t(activityKey(k)), icon: ACTIVITY_ICONS[k] }))} onSelect={(id) => setAdding(id as ActivityKind)} />
  ) : undefined
  return (
    <Section title={t('timeline')} actions={addMenu}>
      {loading && !data ? (
        <Skeleton variant="list" lines={4} />
      ) : items.length ? (
        <Stack gap="sm">
          <List>
            {items.slice(0, shown).map((a) => (
              <ListItem
                key={a.id}
                icon={ACTIVITY_ICONS[a.kind as ActivityKind] ?? 'circle'}
                title={a.title}
                subtitle={[t(activityKey(a.kind as ActivityKind)), a.direction ? t(`direction.${a.direction}` as 'direction.inbound') : '', a.sourceApp && a.sourceApp !== 'crm' ? a.sourceApp : ''].filter(Boolean).join(' · ')}
                preview={a.summary ?? undefined}
                meta={dateTime(a.occurredAt)}
                {...(a.author ? { person: a.author } : {})}
              />
            ))}
          </List>
          {more ? (
            <Button variant="ghost" onPress={() => setShown((n) => n + 50)}>
              {t('showMore')}
            </Button>
          ) : null}
        </Stack>
      ) : (
        <EmptyState icon="history" title={t('timelineEmpty')} description={editable ? t('timelineEmptyHint') : undefined} />
      )}
      <ActivityDialog kind={adding} target={target} onClose={() => setAdding(null)} />
    </Section>
  )
}

function localNow(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function ActivityDialog({ kind, target, onClose }: { kind: ActivityKind | null; target: Target; onClose: () => void }) {
  const { t } = useCrm()
  const add = useAction(app, 'addActivity')
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [day, setDay] = useState('')
  const [direction, setDirection] = useState<ActivityDirection>('outbound')
  const [chosen, setChosen] = useState<ActivityKind>('note')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!kind) return
    setChosen(kind)
    setTitle('')
    setSummary('')
    setDay(localNow())
    setDirection(kind === 'note' ? 'internal' : 'outbound')
  }, [kind])
  async function submit() {
    if (!title.trim()) return
    setBusy(true)
    const occurredAt = day && day !== localNow() ? new Date(`${day}T12:00:00`).toISOString() : undefined
    const ok = await attempt(t, () => add.run({ kind: chosen, title: title.trim(), ...(summary.trim() ? { summary: summary.trim() } : {}), direction, ...(occurredAt ? { occurredAt } : {}), ...whereOf(target) }), t('activityLogged'))
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog
      open={kind !== null}
      title={t('logActivity')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" loading={busy} disabled={!title.trim()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Select label={t('activityKind')} value={chosen} options={ACTIVITY_KINDS.filter((k) => MANUAL_KINDS.includes(k)).map((k) => ({ value: k, label: t(activityKey(k)), icon: ACTIVITY_ICONS[k] }))} onChange={(v) => setChosen(v as ActivityKind)} />
          <TextField label={t('activityTitle')} value={title} placeholder={t('activityTitleExample')} onChange={setTitle} required autoFocus />
          <TextField label={t('activitySummary')} value={summary} multiline onChange={setSummary} />
          <Select label={t('direction')} value={direction} options={ACTIVITY_DIRECTIONS.map((d) => ({ value: d, label: t(`direction.${d}` as 'direction.inbound') }))} onChange={(v) => setDirection(v as ActivityDirection)} />
          <TextField label={t('activityDay')} type="date" value={day} max={localNow()} onChange={setDay} />
        </Stack>
      </Form>
    </Dialog>
  )
}

/** The notes of a record: write one, edit and delete them. */
export function NotesSection({ target, editable }: { target: Target; editable: boolean }) {
  const { t, dateTime } = useCrm()
  const notes = useCollection(app, 'notes', { where: whereOf(target), orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const save = useAction(app, 'saveNote')
  const remove = useAction(app, 'deleteNote')
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<Rec<'notes'> | null>(null)
  const [busy, setBusy] = useState(false)
  async function add() {
    if (!draft.trim()) return
    setBusy(true)
    const ok = await attempt(t, () => save.run({ body: draft.trim(), ...whereOf(target) }))
    setBusy(false)
    if (ok) setDraft('')
  }
  return (
    <Section title={t('notes')}>
      <Stack gap="md">
        {editable ? (
          <Form onSubmit={() => void add()}>
            <Stack gap="sm">
              <TextField label={t('newNote')} value={draft} placeholder={t('notePlaceholder')} multiline onChange={setDraft} />
              <Stack direction="horizontal" justify="end">
                <Button variant="primary" type="submit" loading={busy} disabled={!draft.trim()}>
                  {t('addNote')}
                </Button>
              </Stack>
            </Stack>
          </Form>
        ) : null}
        {notes.loading ? (
          <Skeleton variant="list" lines={3} />
        ) : notes.items.length ? (
          <List>
            {notes.items.map((n) => (
              <ListItem
                key={n.id}
                person={n.author}
                title={n.body.split('\n')[0] ?? ''}
                preview={n.body.includes('\n') ? n.body.split('\n').slice(1).join(' ') : undefined}
                meta={dateTime(n.createdAt)}
                {...(editable
                  ? {
                      menu: [
                        { id: 'edit', label: t('edit'), icon: 'edit' },
                        { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const },
                      ],
                      onMenuSelect: (id: string) => (id === 'edit' ? setEditing(n) : void attempt(t, () => remove.run({ note: n.id }))),
                    }
                  : {})}
              />
            ))}
          </List>
        ) : (
          <EmptyState icon="document" title={t('notesEmpty')} />
        )}
      </Stack>
      <NoteEditDialog note={editing} onClose={() => setEditing(null)} />
    </Section>
  )
}

function NoteEditDialog({ note, onClose }: { note: Rec<'notes'> | null; onClose: () => void }) {
  const { t } = useCrm()
  const save = useAction(app, 'saveNote')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (note) setBody(note.body)
  }, [note])
  async function submit() {
    if (!note || !body.trim()) return
    setBusy(true)
    const ok = await attempt(t, () => save.run({ id: note.id, body: body.trim() }))
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog
      open={note !== null}
      title={t('editNote')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" loading={busy} disabled={!body.trim()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('note')} value={body} multiline onChange={setBody} autoFocus />
      </Form>
    </Dialog>
  )
}

/** The follow-up tasks of a record: add, complete in place, delete. */
export function TasksSection({ target, editable }: { target: Target; editable: boolean }) {
  const { t, date } = useCrm()
  const tasks = useCollection(app, 'tasks', { where: whereOf(target), orderBy: [{ field: 'completed' }, { field: 'dueDate' }], limit: 200 })
  const complete = useAction(app, 'completeTask')
  const remove = useAction(app, 'deleteTask')
  const [open, setOpen] = useState(false)
  const today = todayIso()
  return (
    <Section
      title={t('tasks')}
      actions={
        editable ? (
          <Button icon="add" onPress={() => setOpen(true)}>
            {t('newTask')}
          </Button>
        ) : undefined
      }
    >
      {tasks.loading ? (
        <Skeleton variant="list" lines={3} />
      ) : tasks.items.length ? (
        <List>
          {tasks.items.map((task) => (
            <ListItem
              key={task.id}
              title={task.title}
              done={task.completed}
              {...(editable ? { onDoneChange: (done: boolean) => void attempt(t, () => complete.run({ task: task.id, completed: done })) } : {})}
              subtitle={task.dueDate ? (task.dueDate < today && !task.completed ? t('overdueSince', { date: date(task.dueDate) }) : t('dueOn', { date: date(task.dueDate) })) : undefined}
              preview={task.notes ?? undefined}
              {...(task.assignee ? { person: task.assignee } : {})}
              {...(editable ? { menu: [{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const }], onMenuSelect: () => void attempt(t, () => remove.run({ task: task.id })) } : {})}
            />
          ))}
        </List>
      ) : (
        <EmptyState icon="check" title={t('tasksEmpty')} />
      )}
      <TaskDialog open={open} target={target} onClose={() => setOpen(false)} />
    </Section>
  )
}

export function TaskDialog({ open, target, onClose }: { open: boolean; target: Target; onClose: () => void }) {
  const { t, me } = useCrm()
  const save = useAction(app, 'saveTask')
  const [title, setTitle] = useState('')
  const [notes, setNotes] = useState('')
  const [due, setDue] = useState('')
  const [assignee, setAssignee] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setTitle('')
    setNotes('')
    setDue('')
    setAssignee(me ?? '')
  }, [open])
  async function submit() {
    if (!title.trim()) return
    setBusy(true)
    const ok = await attempt(t, () => save.run({ title: title.trim(), ...(notes.trim() ? { notes: notes.trim() } : {}), ...(due ? { dueDate: due } : {}), ...(assignee ? { assignee } : {}), ...whereOf(target) }), t('taskSaved'))
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      title={t('newTask')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" loading={busy} disabled={!title.trim()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('taskTitle')} value={title} placeholder={t('taskTitleExample')} onChange={setTitle} required autoFocus />
          <TextField label={t('dueDate')} type="date" value={due} onChange={setDue} />
          <PersonSelect app={app} label={t('assignee')} value={assignee} onChange={setAssignee} />
          <TextField label={t('taskNotes')} value={notes} multiline onChange={setNotes} />
        </Stack>
      </Form>
    </Dialog>
  )
}

/** A 1:1 mail from the person's own mailbox; it lands on the record's timeline. */
export function MailDialog({ open, to, target, onClose }: { open: boolean; to: string[]; target: Target; onClose: () => void }) {
  const { t } = useCrm()
  const send = useAction(app, 'sendMail')
  const [recipients, setRecipients] = useState('')
  const [cc, setCc] = useState('')
  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setRecipients(to.join(', '))
    setCc('')
    setSubject('')
    setText('')
  }, [open])
  const split = (v: string) => v.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)
  const ready = split(recipients).length > 0 && subject.trim() && text.trim()
  async function submit() {
    if (!ready) return
    setBusy(true)
    const ok = await attempt(t, () => send.run({ to: split(recipients), ...(split(cc).length ? { cc: split(cc) } : {}), subject: subject.trim(), text: text.trim(), ...whereOf(target) }), t('mailSent'))
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      side="bottom-right"
      modal={false}
      size="lg"
      title={t('newMail')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" icon="send" type="submit" loading={busy} disabled={!ready}>
            {t('send')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('mailTo')} type="email" value={recipients} onChange={setRecipients} required />
          <TextField label={t('mailCc')} type="email" value={cc} onChange={setCc} />
          <TextField label={t('mailSubject')} value={subject} onChange={setSubject} required autoFocus={to.length > 0} />
          <TextField label={t('mailBody')} value={text} multiline onChange={setText} required />
          <Text size="sm" tone="muted">
            {t('mailFromHint')}
          </Text>
        </Stack>
      </Form>
    </Dialog>
  )
}

/** The record's IDs in other systems (`source:id`), unique in the workspace, by which imports and apps find it. */
export function ExternalIdsSection({ target, ids, editable }: { target: { person: string } | { organization: string }; ids: readonly string[]; editable: boolean }) {
  const { t } = useCrm()
  const isPerson = 'person' in target
  const add = useAction(app, isPerson ? 'addPersonExternalId' : 'addOrganizationExternalId')
  const remove = useAction(app, isPerson ? 'removePersonExternalId' : 'removeOrganizationExternalId')
  if (!editable && !ids.length) return null
  return (
    <Section title={t('externalIds')} description={t('externalIdsHint')}>
      <List {...(editable ? { onAdd: (value: string) => void attempt(t, () => add.run({ ...target, externalId: value.trim() })), addLabel: t('addExternalId') } : {})}>
        {ids.map((id) => (
          <ListItem
            key={id}
            icon="link"
            title={id}
            menu={[{ id: 'copy', label: t('copy'), icon: 'copy', copy: id }, ...(editable ? [{ id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' as const }] : [])]}
            onMenuSelect={(choice) => {
              if (choice === 'remove') void attempt(t, () => remove.run({ ...target, externalId: id }))
            }}
          />
        ))}
      </List>
      {!ids.length ? <Text tone="muted">{t('externalIdsEmpty')}</Text> : null}
    </Section>
  )
}
