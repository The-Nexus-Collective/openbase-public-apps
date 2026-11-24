import { useState } from 'react'
import { useAction, useCollection, useMe } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, List, ListItem, Page, Select, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Draft, FieldValue, Space, Stage } from '../../shared/project'
import { useT } from '../i18n'
import { attempt, priorityOptions, stageOptions } from '../project'
import { HomePage } from './home'
import { useTemplates } from './templates'
import { useTypes } from './types'

export type NewTask = { title: string; description: string; stage: string; priority: string; due: string; type?: string; template?: string; labels?: string[]; assignees?: string[]; values?: Record<string, FieldValue>; draft?: string }
export const EMPTY_TASK: NewTask = { title: '', description: '', stage: '', priority: '', due: '' }

function useDrafts() {
  const me = useMe(app).user?.id
  return { me, drafts: useCollection(app, 'drafts', me ? { where: { person: me }, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 200 } : { where: { person: '' }, limit: 1 }) }
}

export function NewTaskDialog({ space, value, onChange, onClose, spaces, onSpace, onCreated }: { space: Space; value: NewTask | null; onChange: (v: NewTask) => void; onClose: () => void; spaces?: Space[]; onSpace?: (id: string) => void; onCreated?: (id: string) => void }) {
  const { t } = useT()
  const { me, drafts } = useDrafts()
  const create = useAction(app, 'createTask')
  const stages = useCollection(app, 'stages', { where: { space: space.id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const [saving, setSaving] = useState(false)
  const { types } = useTypes(space.id)
  const templates = useTemplates(space.id)
  const fromTemplate = (id: string) => {
    const x = templates.find((tpl) => tpl.id === id)
    if (!x) return onChange({ ...EMPTY_TASK, ...(v.draft ? { draft: v.draft } : {}) })
    onChange({ ...v, template: x.id, title: x.title ?? v.title, description: x.description ?? '', priority: x.priority ? String(x.priority) : '', type: x.type ?? '', labels: x.labels ?? [], assignees: x.assignees ?? [], values: x.values ?? {} })
  }
  const v = value ?? EMPTY_TASK
  const submit = () =>
    v.title.trim() &&
    void create
      .run({
        space: space.id,
        title: v.title,
        ...(v.description.trim() ? { description: v.description } : {}),
        ...(v.stage ? { stage: v.stage } : {}),
        ...(v.priority ? { priority: Number(v.priority) } : {}),
        ...(v.due ? { due: v.due } : {}),
        ...(v.type ? { type: v.type } : {}),
        ...(v.type && v.values && Object.keys(v.values).length ? { values: v.values } : {}),
        ...(v.labels?.length ? { labels: v.labels } : {}),
        ...(v.assignees?.length ? { assignees: v.assignees } : {}),
      })
      .then(
        (made) => {
          if (v.draft) void drafts.remove(v.draft).catch(() => undefined)
          if (onCreated && made) onCreated((made as { id: string }).id)
          else onClose()
        },
        (err: unknown) => void attempt(Promise.reject(err), t),
      )
  const saveDraft = () => {
    if (!me) return
    const fields = { space: space.id, title: v.title, description: v.description || null, stage: v.stage || null, priority: v.priority ? Number(v.priority) : null, due: v.due || null }
    setSaving(true)
    void attempt(v.draft ? drafts.update(v.draft, fields) : drafts.insert({ person: me, ...fields }), t).then((ok) => {
      setSaving(false)
      if (ok) onClose()
    })
  }
  return (
    <Dialog
      open={value !== null}
      title={t('newTask')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button loading={saving} disabled={!v.title.trim() && !v.description.trim()} onPress={saveDraft}>
            {t('saveDraft')}
          </Button>
          <Button variant="primary" loading={create.loading} disabled={!v.title.trim()} onPress={submit}>
            {t('create')}
          </Button>
        </>
      }
    >
      <Form onSubmit={submit}>
        {spaces && onSpace ? <Select label={t('space')} value={space.id} options={spaces.map((s) => ({ value: s.id, label: s.name, icon: s.icon ?? 'folder' }))} onChange={onSpace} /> : null}
        {templates.length ? <Select label={t('template')} value={v.template ?? ''} options={[{ value: '', label: t('blankTask') }, ...templates.map((x) => ({ value: x.id, label: x.name }))]} onChange={fromTemplate} /> : null}
        <TextField label={t('title')} value={v.title} onChange={(title) => onChange({ ...v, title })} autoFocus required />
        <TextField label={t('description')} value={v.description} onChange={(description) => onChange({ ...v, description })} multiline />
        <Select label={t('stage')} value={v.stage} options={stageOptions(stages)} placeholder={stages.find((s) => s.category === 'todo')?.name} onChange={(stage) => onChange({ ...v, stage })} />
        <Select label={t('priority')} value={v.priority} options={priorityOptions(t)} onChange={(priority) => onChange({ ...v, priority })} />
        {types.length ? <Select label={t('type')} value={v.type ?? ''} options={[{ value: '', label: t('noType') }, ...types.map((x) => ({ value: x.id, label: x.name, icon: x.icon ?? undefined }))]} onChange={(type) => onChange({ ...v, type, values: {} })} /> : null}
        {v.due ? <TextField label={t('due')} type="date" value={v.due} onChange={(due) => onChange({ ...v, due })} /> : null}
      </Form>
    </Dialog>
  )
}

function fromDraft(d: Draft): NewTask {
  return { title: d.title ?? '', description: d.description ?? '', stage: d.stage ?? '', priority: d.priority ? String(d.priority) : '', due: d.due ?? '', draft: d.id }
}

export function DraftsPage() {
  const { t } = useT()
  const { drafts } = useDrafts()
  const items = drafts.items as unknown as Draft[]
  const spaces = new Map((useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]).map((s) => [s.id, s]))
  const [open, setOpen] = useState<{ space: Space; task: NewTask } | null>(null)
  return (
    <Page width="full" bar title={t('drafts')} count={drafts.loading ? undefined : items.length} icon="edit">
      {!drafts.loading && !items.length ? (
        <EmptyState icon="edit" title={t('noDrafts')} description={t('noDraftsText')} />
      ) : (
        <List>
          {items.map((d) => {
            const space = spaces.get(d.space)
            return (
              <ListItem
                key={d.id}
                title={d.title?.trim() || t('untitledDraft')}
                properties={space ? [{ type: 'text', name: t('space'), icon: 'folder', label: space.name }] : []}
                menu={[{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' }]}
                quickActions={['delete']}
                onMenuSelect={() => void attempt(drafts.remove(d.id), t)}
                onPress={() => space && setOpen({ space, task: fromDraft(d) })}
              />
            )
          })}
        </List>
      )}
      {open ? <NewTaskDialog space={open.space} value={open.task} onChange={(task) => setOpen({ ...open, task })} onClose={() => setOpen(null)} /> : null}
    </Page>
  )
}

export function NewTaskPage() {
  const navigate = useNavigate()
  const me = useMe(app).user?.id
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 }).items as unknown as Space[]
  const last = useCollection(app, 'recents', me ? { where: { person: me, kind: 'space' }, orderBy: { field: 'at', direction: 'desc' }, limit: 1 } : { where: { person: '' }, limit: 1 }).items[0] as { target?: string } | undefined
  const [chosen, setChosen] = useState<string | null>(null)
  const [task, setTask] = useState<NewTask>(EMPTY_TASK)
  const space = spaces.find((s) => s.id === chosen) ?? spaces.find((s) => s.id === last?.target) ?? spaces.find((s) => !!me && s.favorites?.includes(me)) ?? spaces[0]
  return (
    <>
      <HomePage />
      {space ? (
        <NewTaskDialog
          space={space}
          spaces={spaces}
          onSpace={(id) => {
            setChosen(id)
            setTask({ ...task, stage: '', type: '', template: '', values: {} })
          }}
          value={task}
          onChange={setTask}
          onClose={() => navigate('/')}
          onCreated={(id) => navigate(`/tasks/${id}`)}
        />
      ) : null}
    </>
  )
}
