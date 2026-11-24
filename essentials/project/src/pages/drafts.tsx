import { useEffect, useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Dialog, EmptyState, Form, List, ListItem, notify, Page, Properties, Property, RichTextField, Select, Stack, Switch, Text, TextField, useNavigate, type ListItemProperty } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { cycleStatus, type Cycle, type Draft, type Estimate, type FieldValue, type Label, type Module, type Space, type Stage, type TaskList } from '../../shared/project'
import { useT } from '../i18n'
import { attempt, CATEGORY_STATES, estimateText, priorityLevels, priorityOptions, stageOptions, useEstimates } from '../project'
import { HomePage } from './home'
import { useTemplates } from './templates'
import { TypeProperties, useTypes } from './types'

export type NewTask = { title: string; description: string; stage: string; priority: string; due: string; start?: string; type?: string; template?: string; labels?: string[]; assignees?: string[]; values?: Record<string, FieldValue>; cycle?: string; modules?: string[]; estimate?: string; parent?: string; draft?: string }
export const EMPTY_TASK: NewTask = { title: '', description: '', stage: '', priority: '', due: '' }

function useDrafts() {
  const me = useMe(app).user?.id
  return { me, drafts: useCollection(app, 'drafts', me ? { where: { person: me }, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 200 } : { where: { person: '' }, limit: 1 }) }
}

function changed(v: NewTask): boolean {
  return !!(v.title.trim() || v.description.trim() || v.stage || v.priority || v.due || v.start || v.type || v.labels?.length || v.assignees?.length || v.cycle || v.modules?.length || v.estimate || v.parent)
}

export function NewTaskDialog({ space: given, value, onChange, onClose, spaces, onSpace, onCreated }: { space: Space; value: NewTask | null; onChange: (v: NewTask) => void; onClose: () => void; spaces?: Space[]; onSpace?: (id: string) => void; onCreated?: (id: string) => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const { me, drafts } = useDrafts()
  const writable = (useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 }).items as unknown as Space[])
  const [picked, setPicked] = useState<Space | null>(null)
  useEffect(() => {
    if (value === null) setPicked(null)
  }, [value === null])
  const space = !onSpace && picked ? picked : given
  const choices = spaces ?? writable
  const chooseSpace = (id: string) => {
    if (onSpace) return onSpace(id)
    const next = writable.find((s) => s.id === id)
    if (!next || !value) return
    setPicked(next)
    onChange({ ...value, stage: '', type: '', template: '', values: {}, cycle: '', modules: [], estimate: '', parent: '' })
  }
  const create = useAction<{ id: string; key: string }>(app, 'createTask')
  const stages = useCollection(app, 'stages', { where: { space: space.id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const labels = useCollection(app, 'labels', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 }).items as unknown as Label[]
  const cycles = (useCollection(app, 'cycles', { where: { space: space.cycles ? space.id : '', archived: null }, orderBy: { field: 'start', direction: 'desc' }, limit: 100 }).items as unknown as Cycle[]).filter((c) => cycleStatus(c) !== 'completed')
  const modules = useCollection(app, 'modules', { where: { space: space.modules ? space.id : '', archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 100 }).items as unknown as Module[]
  const estimates = useEstimates(space)
  const parents = useReadAction<TaskList>(app, 'listTasks', value ? { space: space.id, topLevel: true, group: 'all', limit: 200 } : null, { collections: ['tasks'] }).data?.tasks ?? []
  const [saving, setSaving] = useState(false)
  const [more, setMore] = useState(false)
  const [asking, setAsking] = useState(false)
  const { types, fieldsOf } = useTypes(space.id)
  const templates = useTemplates(space.id)
  const v = value ?? EMPTY_TASK
  const fromTemplate = (id: string) => {
    const x = templates.find((tpl) => tpl.id === id)
    if (!x) return onChange({ ...EMPTY_TASK, ...(v.draft ? { draft: v.draft } : {}) })
    onChange({ ...v, template: x.id, title: x.title ?? v.title, description: x.description ?? '', priority: x.priority ? String(x.priority) : '', type: x.type ?? '', labels: x.labels ?? [], assignees: x.assignees ?? [], values: x.values ?? {} })
  }
  const submit = () =>
    v.title.trim() &&
    void create
      .run({
        space: space.id,
        title: v.title,
        ...(v.description.trim() ? { description: v.description } : {}),
        ...(v.stage ? { stage: v.stage } : {}),
        ...(v.priority ? { priority: Number(v.priority) } : {}),
        ...(v.start ? { start: v.start } : {}),
        ...(v.due ? { due: v.due } : {}),
        ...(v.type ? { type: v.type } : {}),
        ...(v.type && v.values && Object.keys(v.values).length ? { values: v.values } : {}),
        ...(v.labels?.length ? { labels: v.labels } : {}),
        ...(v.assignees?.length ? { assignees: v.assignees } : {}),
        ...(v.cycle ? { cycle: v.cycle } : {}),
        ...(v.modules?.length ? { modules: v.modules } : {}),
        ...(v.estimate ? { estimate: v.estimate } : {}),
        ...(v.parent ? { parent: v.parent } : {}),
      })
      .then(
        (made) => {
          if (v.draft) void drafts.remove(v.draft).catch(() => undefined)
          if (more) return onChange(EMPTY_TASK)
          if (onCreated) return onCreated(made.id)
          onClose()
          void notify({ message: t('taskCreated', { key: made.key }), tone: 'success', action: t('open'), links: [{ label: t('copyLink'), share: { path: `/tasks/${made.id}` } }, { label: made.key, copy: made.key }] }).then((r) => r === 'action' && navigate(`/tasks/${made.id}`))
        },
        (err: unknown) => void attempt(Promise.reject(err), t),
      )
  const saveDraft = () => {
    if (!me) return
    const fields = {
      space: space.id,
      title: v.title,
      description: v.description || null,
      stage: v.stage || null,
      priority: v.priority ? Number(v.priority) : null,
      due: v.due || null,
      start: v.start || null,
      assignees: v.assignees?.length ? v.assignees : null,
      labels: v.labels?.length ? v.labels : null,
      cycle: v.cycle || null,
      modules: v.modules?.length ? v.modules : null,
      estimate: v.estimate || null,
      parent: v.parent || null,
      type: v.type || null,
      values: v.type && v.values && Object.keys(v.values).length ? v.values : null,
    }
    setSaving(true)
    void attempt(v.draft ? drafts.update(v.draft, fields) : drafts.insert({ person: me, ...fields }), t).then((ok) => {
      setSaving(false)
      if (!ok) return
      setAsking(false)
      onClose()
      void notify({ message: t('draftSaved'), tone: 'success' })
    })
  }
  const discard = () => (changed(v) ? setAsking(true) : onClose())
  const parent = parents.find((x) => x.task.id === v.parent)
  const list = (x: string | string[]) => (Array.isArray(x) ? x : x ? [x] : [])
  return (
    <>
      <Dialog
        open={value !== null && !asking}
        title={v.draft ? t('editDraft') : t('newTask')}
        size="lg"
        dismissible={false}
        header={parent ? <Badge>{`${t('parent')}: ${parent.key}`}</Badge> : undefined}
        onClose={discard}
        actions={
          <>
            <Switch label={t('createMore')} checked={more} onChange={setMore} />
            <Button onPress={discard}>{t('discard')}</Button>
            <Button variant="primary" loading={create.loading} disabled={!v.title.trim()} onPress={submit}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={submit}>
          <Stack direction="horizontal" gap="sm" wrap>
            {choices.length > 1 ? <Select label={t('space')} value={space.id} options={choices.map((s) => ({ value: s.id, label: s.name, icon: s.icon ?? 'folder' }))} onChange={chooseSpace} /> : null}
            {templates.length ? <Select label={t('template')} value={v.template ?? ''} options={[{ value: '', label: t('blankTask') }, ...templates.map((x) => ({ value: x.id, label: x.name }))]} onChange={fromTemplate} /> : null}
            {types.length ? <Select label={t('type')} value={v.type ?? ''} options={[{ value: '', label: t('noType') }, ...types.map((x) => ({ value: x.id, label: x.name, icon: x.icon ?? undefined }))]} onChange={(type) => onChange({ ...v, type, values: {} })} /> : null}
          </Stack>
          <TextField label={t('title')} value={v.title} onChange={(title) => onChange({ ...v, title })} placeholder={t('title')} autoFocus required />
          <RichTextField label={t('description')} value={v.description} onChange={(description) => onChange({ ...v, description })} placeholder={t('descriptionPlaceholder')} mentions minRows={4} />
          <Properties layout="inline">
            <Property label={t('stage')} icon="circle" type="select" value={v.stage || (stages.find((s) => s.category === 'todo')?.id ?? '')} options={stageOptions(stages)} onChange={(stage) => onChange({ ...v, stage: String(stage) })} />
            <Property label={t('priority')} icon="chart" type="select" value={v.priority} options={priorityOptions(t)} onChange={(priority) => onChange({ ...v, priority: String(priority) })} />
            <Property label={t('assignees')} icon="users" type="people" value={v.assignees ?? []} onChange={(x) => onChange({ ...v, assignees: list(x) })} />
            <Property label={t('labels')} icon="tag" type="multi-select" value={v.labels ?? []} options={labels.map((l) => ({ value: l.id, label: l.name, color: l.color ?? undefined }))} onChange={(x) => onChange({ ...v, labels: list(x) })} />
            <Property label={t('start')} icon="calendar" type="date" value={v.start ?? ''} onChange={(start) => onChange({ ...v, start: String(start) })} />
            <Property label={t('due')} icon="clock" type="date" value={v.due} onChange={(due) => onChange({ ...v, due: String(due) })} />
            {space.cycles ? <Property label={t('cycle')} icon="refresh" type="select" value={v.cycle ?? ''} options={[{ value: '', label: t('noCycle') }, ...cycles.map((c) => ({ value: c.id, label: c.name }))]} onChange={(cycle) => onChange({ ...v, cycle: String(cycle) })} /> : null}
            {space.modules ? <Property label={t('modules')} icon="layers" type="multi-select" value={v.modules ?? []} options={modules.map((m) => ({ value: m.id, label: m.name }))} onChange={(x) => onChange({ ...v, modules: list(x) })} /> : null}
            {space.estimates ? <Property label={t('estimate')} icon="hash" type="select" value={v.estimate ?? ''} options={[{ value: '', label: t('none') }, ...estimates.map((e) => ({ value: e.id, label: estimateText(e, t)! }))]} onChange={(estimate) => onChange({ ...v, estimate: String(estimate) })} /> : null}
            <Property label={t('parent')} icon="arrow-left" type="select" value={v.parent ?? ''} options={[{ value: '', label: t('noParent') }, ...parents.map((x) => ({ value: x.task.id, label: `${x.key} ${x.task.title}` }))]} onChange={(p) => onChange({ ...v, parent: String(p) })} />
          </Properties>
          {fieldsOf(v.type).length ? (
            <Properties>
              <TypeProperties
                fields={fieldsOf(v.type)}
                values={v.values ?? {}}
                readOnly={false}
                onChange={(id, value) => {
                  const values = { ...(v.values ?? {}) }
                  if (value === null) delete values[id]
                  else values[id] = value
                  onChange({ ...v, values })
                }}
              />
            </Properties>
          ) : null}
        </Form>
      </Dialog>
      <Dialog
        open={asking}
        title={t('saveDraftQuestion')}
        description={t('saveDraftQuestionText')}
        size="sm"
        onClose={() => setAsking(false)}
        actions={
          <>
            <Button
              onPress={() => {
                setAsking(false)
                onClose()
              }}
            >
              {t('discard')}
            </Button>
            <Button onPress={() => setAsking(false)}>{t('cancel')}</Button>
            <Button variant="primary" loading={saving} onPress={saveDraft}>
              {t('saveToDrafts')}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
    </>
  )
}

function fromDraft(d: Draft): NewTask {
  return {
    title: d.title ?? '',
    description: d.description ?? '',
    stage: d.stage ?? '',
    priority: d.priority ? String(d.priority) : '',
    due: d.due ?? '',
    start: d.start ?? '',
    assignees: d.assignees ?? [],
    labels: d.labels ?? [],
    cycle: d.cycle ?? '',
    modules: d.modules ?? [],
    estimate: d.estimate ?? '',
    parent: d.parent ?? '',
    type: d.type ?? '',
    values: d.values ?? {},
    draft: d.id,
  }
}

export function DraftsPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const { me, drafts } = useDrafts()
  const items = drafts.items as unknown as Draft[]
  const all = useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]
  const spaces = new Map(all.map((s) => [s.id, s]))
  const writable = all.filter((s) => !s.archived)
  const ids = [...new Set(items.map((d) => d.space))]
  const within = ids.length ? { where: { space: { in: ids } }, limit: 500 } : { where: { space: '' }, limit: 1 }
  const stages = new Map((useCollection(app, 'stages', within).items as unknown as Stage[]).map((s) => [s.id, s]))
  const cycles = new Map((useCollection(app, 'cycles', within).items as unknown as Cycle[]).map((c) => [c.id, c.name]))
  const modules = new Map((useCollection(app, 'modules', within).items as unknown as Module[]).map((m) => [m.id, m.name]))
  const estimates = new Map((useCollection(app, 'estimates', within).items as unknown as Estimate[]).map((e) => [e.id, e]))
  const create = useAction(app, 'createTask')
  const levels = priorityLevels(t)
  const [open, setOpen] = useState<{ space: Space; task: NewTask; pick?: boolean } | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const publish = (d: Draft) =>
    void attempt(
      create
        .run({
          space: d.space,
          title: d.title ?? '',
          ...(d.description ? { description: d.description } : {}),
          ...(d.stage ? { stage: d.stage } : {}),
          ...(d.priority ? { priority: d.priority } : {}),
          ...(d.start ? { start: d.start } : {}),
          ...(d.due ? { due: d.due } : {}),
          ...(d.type ? { type: d.type } : {}),
          ...(d.type && d.values && Object.keys(d.values).length ? { values: d.values } : {}),
          ...(d.labels?.length ? { labels: d.labels } : {}),
          ...(d.assignees?.length ? { assignees: d.assignees } : {}),
          ...(d.cycle ? { cycle: d.cycle } : {}),
          ...(d.modules?.length ? { modules: d.modules } : {}),
          ...(d.estimate ? { estimate: d.estimate } : {}),
          ...(d.parent ? { parent: d.parent } : {}),
        })
        .then(() => drafts.remove(d.id)),
      t,
    )
  const select = (d: Draft, id: string) => {
    const space = spaces.get(d.space)
    if (id === 'edit') space && setOpen({ space, task: fromDraft(d) })
    else if (id === 'copy' && me) {
      const { id: _id, version: _version, createdAt: _created, updatedAt: _updated, ...fields } = d
      void attempt(drafts.insert({ ...fields, person: me }), t)
    }
    else if (id === 'publish') publish(d)
    else if (id.startsWith('space:')) void attempt(drafts.update(d.id, { space: id.slice(6), stage: null, type: null, values: null, cycle: null, modules: null, estimate: null, parent: null }), t)
    else setDeleting(d.id)
  }
  const chips = (d: Draft, space: Space | undefined): ListItemProperty[] => [
    ...(d.stage && stages.get(d.stage) ? [{ type: 'state' as const, name: t('stage'), state: { group: CATEGORY_STATES[stages.get(d.stage)!.category], label: stages.get(d.stage)!.name } }] : []),
    ...(d.priority ? [{ type: 'level' as const, name: t('priority'), level: levels[String(d.priority)]! }] : []),
    ...(d.assignees?.length ? [{ type: 'people' as const, name: t('assignees'), people: d.assignees }] : []),
    ...(d.due ? [{ type: 'date' as const, name: t('due'), date: d.due }] : []),
    ...(space?.cycles && d.cycle && cycles.get(d.cycle) ? [{ type: 'text' as const, name: t('cycle'), icon: 'refresh', label: cycles.get(d.cycle)! }] : []),
    ...(space?.modules ? (d.modules ?? []).flatMap((m) => (modules.get(m) ? [{ type: 'text' as const, name: t('module'), icon: 'layers', label: modules.get(m)! }] : [])) : []),
    ...(space?.estimates && d.estimate && estimates.get(d.estimate) ? [{ type: 'text' as const, name: t('estimate'), icon: 'hash', label: estimateText(estimates.get(d.estimate), t)! }] : []),
    ...(space ? [{ type: 'text' as const, name: t('space'), icon: 'folder', label: space.name }] : []),
  ]
  return (
    <Page
      width="full"
      bar
      title={t('drafts')}
      count={drafts.loading ? undefined : items.length}
      icon="edit"
      actions={
        <Button size="sm" variant="primary" icon="add" disabled={!writable.length} onPress={() => writable[0] && setOpen({ space: writable[0], task: EMPTY_TASK, pick: true })}>
          {t('draftTask')}
        </Button>
      }
    >
      {!drafts.loading && !items.length ? (
        <Stack gap="md" align="center">
          <EmptyState icon="edit" title={t('noDrafts')} description={writable.length ? t('noDraftsText') : t('draftsNeedSpace')} />
          {!writable.length ? (
            <Button variant="primary" icon="add" onPress={() => navigate('/new-space')}>
              {t('newSpace')}
            </Button>
          ) : null}
        </Stack>
      ) : (
        <List>
          {items.map((d) => {
            const space = spaces.get(d.space)
            return (
              <ListItem
                key={d.id}
                caption={space?.key}
                title={d.title?.trim() || t('untitledDraft')}
                properties={chips(d, space)}
                menu={[
                  { id: 'edit', label: t('edit'), icon: 'edit', disabled: !space },
                  { id: 'copy', label: t('makeCopy'), icon: 'copy' },
                  { id: 'publish', label: t('publishDraft'), icon: 'send', disabled: !d.title?.trim() || !space || !!space.archived },
                  ...(writable.length > 1 ? [{ id: 'move', label: t('moveToSpace'), icon: 'folder' as const, items: writable.filter((s) => s.id !== d.space).map((s) => ({ id: `space:${s.id}`, label: s.name })) }] : []),
                  { type: 'separator' },
                  { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' },
                ]}
                quickActions={['delete']}
                onMenuSelect={(id) => select(d, id)}
                onPress={() => space && setOpen({ space, task: fromDraft(d) })}
              />
            )
          })}
        </List>
      )}
      {open ? (
        <NewTaskDialog
          space={open.space}
          value={open.task}
          onChange={(task) => setOpen({ ...open, task })}
          onClose={() => setOpen(null)}
          {...(open.pick ? { spaces: writable, onSpace: (id: string) => spaces.get(id) && setOpen({ ...open, space: spaces.get(id)!, task: { ...open.task, stage: '', type: '', template: '', values: {} } }) } : {})}
        />
      ) : null}
      <Dialog
        open={deleting !== null}
        title={t('deleteDraft')}
        onClose={() => setDeleting(null)}
        actions={
          <>
            <Button onPress={() => setDeleting(null)}>{t('cancel')}</Button>
            <Button variant="danger" onPress={() => deleting && void attempt(drafts.remove(deleting), t).then((ok) => ok && setDeleting(null))}>
              {t('delete')}
            </Button>
          </>
        }
      >
        <Text>{t('deleteDraftText')}</Text>
      </Dialog>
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
