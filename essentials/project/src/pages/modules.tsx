import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Dialog, EmptyState, Form, List, ListItem, Menu, Page, PeopleField, Properties, Property, Progress, Select, Stack, Table, TextField, useNavigate, type ListItemProperty, type StateGroup, type Tone } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { MODULE_STATUSES, type ModuleDetail, type ModuleStatus, type ModuleSummary, type Space } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, priorityLevels } from '../project'

export const STATUS_KEYS: Record<ModuleStatus, Key> = { backlog: 'backlog', planned: 'modPlanned', started: 'inProgress', paused: 'modPaused', completed: 'modCompleted', cancelled: 'cancelled' }
const STATUS_TONES: Record<ModuleStatus, Tone> = { backlog: 'neutral', planned: 'info', started: 'info', paused: 'warning', completed: 'success', cancelled: 'neutral' }
const STATUS_STATES: Record<ModuleStatus, StateGroup> = { backlog: 'backlog', planned: 'unstarted', started: 'started', paused: 'started', completed: 'completed', cancelled: 'cancelled' }

type Draft = { id: string | null; name: string; description: string; status: ModuleStatus; lead: string; members: string[]; start: string; target: string }
const EMPTY: Draft = { id: null, name: '', description: '', status: 'backlog', lead: '', members: [], start: '', target: '' }

function ModuleDialog({ space, draft, onClose }: { space: string; draft: Draft | null; onClose: () => void }) {
  const { t } = useT()
  const [d, setD] = useState<Draft | null>(draft)
  if (draft !== null && d === null) setD(draft)
  const create = useAction(app, 'createModule')
  const update = useAction(app, 'updateModule')
  const close = () => {
    setD(null)
    onClose()
  }
  const save = () => {
    if (!d?.name.trim()) return
    const fields = { name: d.name, status: d.status, ...(d.description ? { description: d.description } : {}), ...(d.lead ? { lead: d.lead } : {}), members: d.members, ...(d.start ? { start: d.start } : {}), ...(d.target ? { target: d.target } : {}) }
    const clear = d.id ? (['lead', 'start', 'target', 'description'] as const).filter((k) => !d[k]) : []
    void attempt(d.id ? update.run({ id: d.id, ...fields, ...(clear.length ? { clear } : {}) }) : create.run({ space, ...fields }), t).then((ok) => ok && close())
  }
  return (
    <Dialog
      open={draft !== null}
      title={d?.id ? t('edit') : t('newModule')}
      onClose={close}
      actions={
        <>
          <Button onPress={close}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!d?.name.trim()} onPress={save}>
            {t('save')}
          </Button>
        </>
      }
    >
      {d ? (
        <Form onSubmit={save}>
          <TextField label={t('name')} value={d.name} onChange={(name) => setD({ ...d, name })} autoFocus required />
          <TextField label={t('description')} value={d.description} multiline onChange={(description) => setD({ ...d, description })} />
          <Select label={t('status')} value={d.status} options={MODULE_STATUSES.map((s) => ({ value: s, label: t(STATUS_KEYS[s]) }))} onChange={(status) => setD({ ...d, status: status as ModuleStatus })} />
          <PeopleField label={t('modLead')} value={d.lead ? [d.lead] : []} onChange={(ids: string[]) => setD({ ...d, lead: ids[ids.length - 1] ?? '' })} />
          <PeopleField label={t('members')} value={d.members} onChange={(members: string[]) => setD({ ...d, members })} />
          <TextField label={t('start')} type="date" value={d.start} onChange={(start) => setD({ ...d, start })} />
          <TextField label={t('modTarget')} type="date" value={d.target} onChange={(target) => setD({ ...d, target })} />
        </Form>
      ) : null}
    </Dialog>
  )
}

const draftOf = (m: ModuleSummary['module']): Draft => ({ id: m.id, name: m.name, description: m.description ?? '', status: m.status, lead: m.lead ?? '', members: m.members ?? [], start: m.start ?? '', target: m.target ?? '' })

export function ModulesPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const [archived, setArchived] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const data = useReadAction<{ space: Space; modules: ModuleSummary[] }>(app, 'listModules', { space: params.id ?? '', ...(archived ? { archived: true } : {}) }, { collections: ['modules', 'tasks'] })
  const space = data.data?.space
  return (
    <Page
      width="full"
      bar
      title={t('modules')}
      subtitle={space?.name}
      breadcrumbs={space ? [{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }] : undefined}
      views={[{ value: 'open', label: t('active') }, { value: 'archived', label: t('archivedTasks') }]}
      view={archived ? 'archived' : 'open'}
      onViewChange={(v) => setArchived(v === 'archived')}
      actions={space && !space.archived ? <Button size="sm" variant="primary" icon="add" onPress={() => setDraft(EMPTY)}>{t('newModule')}</Button> : null}
    >
      {!data.loading && !data.data?.modules.length ? <EmptyState icon="layout" title={t('noModules')} description={t('noModulesText')} /> : null}
      <List>
        {(data.data?.modules ?? []).map(({ module: m, progress: p }) => (
          <ListItem
            key={m.id}
            title={m.name}
            properties={[
              { type: 'state', name: t('status'), state: { group: STATUS_STATES[m.status], tone: m.status === 'paused' ? 'warning' : undefined, label: t(STATUS_KEYS[m.status]) } },
              { type: 'text', name: t('progress'), icon: 'chart', label: `${t('doneOf', { done: p.done, total: p.total })} · ${p.total ? Math.round((p.done / p.total) * 100) : 0}%` },
              ...(m.target ? [{ type: 'date' as const, name: t('modTarget'), date: m.target }] : []),
              ...(m.lead ? [{ type: 'people' as const, name: t('modLead'), people: [m.lead] }] : []),
              ...(m.members?.length ? [{ type: 'people' as const, name: t('members', { n: m.members.length }), people: m.members }] : []),
            ] satisfies ListItemProperty[]}
            onPress={() => navigate(`/modules/${m.id}`)}
          />
        ))}
      </List>
      {space ? <ModuleDialog space={space.id} draft={draft} onClose={() => setDraft(null)} /> : null}
    </Page>
  )
}

export function ModulePage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const data = useReadAction<ModuleDetail>(app, 'moduleDetail', { id: params.id ?? '' }, { collections: ['modules', 'tasks'] })
  const update = useAction(app, 'updateModule')
  const archive = useAction(app, 'archiveModule')
  const remove = useAction(app, 'deleteModule')
  const [draft, setDraft] = useState<Draft | null>(null)
  const d = data.data
  if (!d) return <Page title={t('module')}>{data.loading ? null : <EmptyState icon="search" title={t('notFound')} />}</Page>
  const m = d.module
  const locked = !!d.space.archived
  const done = d.progress.total ? d.progress.done / d.progress.total : 0
  return (
    <Page
      width="full"
      bar
      title={m.name}
      subtitle={d.space.name}
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: d.space.name, path: `/spaces/${d.space.id}` }, { label: t('modules'), path: `/spaces/${d.space.id}/modules` }]}
      onRefresh={data.refresh}
      actions={
        locked ? null : (
          <Menu
            size="sm"
            icon="more"
            tooltip={t('module')}
            variant="ghost"
            items={[
              { id: 'edit', label: t('edit'), icon: 'edit' },
              { id: 'archive', label: t(m.archived ? 'unarchive' : 'archive'), icon: 'archive' },
              { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' },
            ]}
            onSelect={(id) => {
              if (id === 'edit') setDraft(draftOf(m))
              else if (id === 'archive') void attempt(archive.run({ id: m.id, archived: !m.archived }), t)
              else void attempt(remove.run({ id: m.id }), t).then((ok) => ok && navigate(`/spaces/${d.space.id}/modules`))
            }}
          />
        )
      }
    >
      <Stack gap="lg">
        <Properties>
          <Property label={t('status')} type="select" value={m.status} options={MODULE_STATUSES.map((s) => ({ value: s, label: t(STATUS_KEYS[s]) }))} readOnly={locked} onChange={(v) => void attempt(update.run({ id: m.id, status: v }), t)} />
          <Property label={t('modLead')} type="person" value={m.lead ?? ''} readOnly={locked} onChange={(v) => void attempt(update.run({ id: m.id, ...(v ? { lead: v } : { clear: ['lead'] }) }), t)} />
          <Property label={t('members')} type="people" value={m.members ?? []} readOnly={locked} onChange={(v) => void attempt(update.run({ id: m.id, ...(Array.isArray(v) && v.length ? { members: v } : { clear: ['members'] }) }), t)} />
          <Property label={t('start')} type="date" value={m.start ?? ''} readOnly={locked} onChange={(v) => void attempt(update.run({ id: m.id, ...(v ? { start: v } : { clear: ['start'] }) }), t)} />
          <Property label={t('modTarget')} type="date" value={m.target ?? ''} readOnly={locked} onChange={(v) => void attempt(update.run({ id: m.id, ...(v ? { target: v } : { clear: ['target'] }) }), t)} />
        </Properties>
        <Badge tone={STATUS_TONES[m.status]}>{`${d.progress.done}/${d.progress.total} · ${Math.round(done * 100)}%`}</Badge>
        <Progress value={done} label={t('progress')} />
        <Table
          caption={t('tasks', { n: d.tasks.length })}
          emptyText={t('noTasks')}
          columns={[
            { key: 'key', label: t('key'), width: 'sm' },
            { key: 'title', label: t('title') },
            { key: 'priority', label: t('priority'), type: 'level', levels: priorityLevels(t) },
            { key: 'assignees', label: t('assignees'), type: 'people' },
          ]}
          rows={d.tasks.map(({ task, key }) => ({ id: task.id, key, title: task.title, priority: String(task.priority), assignees: task.assignees ?? null }))}
          onRowPress={(id) => navigate(`/tasks/${id}`)}
        />
      </Stack>
      <ModuleDialog space={d.space.id} draft={draft} onClose={() => setDraft(null)} />
    </Page>
  )
}
