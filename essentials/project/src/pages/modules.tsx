import { useState } from 'react'
import { useAction, useCollection, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Avatar, Badge, Button, Card, Command, Dialog, Disclosure, EmptyState, Filter, FilterBar, Form, Grid, Link, List, ListItem, Menu, Page, PeopleField, Properties, Property, Progress, Section, Select, Stack, Text, TextField, Timeline, Toggle, useNavigate, type IconName, type ListItemProperty, type MenuEntry, type StateGroup, type Tone } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { MODULE_STATUSES, type Member, type Module, type ModuleDetail, type ModuleLink, type ModuleStatus, type ModuleSummary, type Space } from '../../shared/project'
import { useT, type Key, type T } from '../i18n'
import { attempt, type Filters } from '../project'
import { dateMenu, Description, GroupProgress, inRange, pickDate, rangeOf, stateSegments, statesOf, WorkStats, type Range } from './cycles'
import { useScoped } from './scoped'

export const STATUS_KEYS: Record<ModuleStatus, Key> = { backlog: 'backlog', planned: 'modPlanned', started: 'inProgress', paused: 'modPaused', completed: 'modCompleted', cancelled: 'cancelled' }
const STATUS_TONES: Record<ModuleStatus, Tone> = { backlog: 'neutral', planned: 'info', started: 'info', paused: 'warning', completed: 'success', cancelled: 'neutral' }
const STATUS_STATES: Record<ModuleStatus, StateGroup> = { backlog: 'backlog', planned: 'unstarted', started: 'started', paused: 'started', completed: 'completed', cancelled: 'cancelled' }
const STATUS_ICONS: Record<ModuleStatus, IconName> = { backlog: 'circle', planned: 'clock', started: 'play', paused: 'minus', completed: 'check', cancelled: 'x' }
const ORDERS = ['name', 'progress', 'tasks', 'target', 'created'] as const
type Order = (typeof ORDERS)[number]
const ORDER_KEYS: Record<Order, Key> = { name: 'name', progress: 'progress', tasks: 'taskCount', target: 'modTarget', created: 'created' }
type Layout = 'list' | 'gallery' | 'timeline'

type Draft = { id: string | null; space: string; name: string; description: string; status: ModuleStatus; lead: string; members: string[]; start: string; target: string }
const statusOptions = (t: T) => MODULE_STATUSES.map((s) => ({ value: s, label: t(STATUS_KEYS[s]), state: STATUS_STATES[s] }))
const pct = (p: ModuleSummary['progress']) => (p.total ? Math.round((p.done / p.total) * 100) : 0)
const today = () => new Date().toISOString().slice(0, 10)

function ModuleDialog({ draft, spaces, onClose }: { draft: Draft | null; spaces?: Space[]; onClose: () => void }) {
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
    void attempt(d.id ? update.run({ id: d.id, ...fields, ...(clear.length ? { clear } : {}) }) : create.run({ space: d.space, ...fields }), t).then((ok) => ok && close())
  }
  return (
    <Dialog
      open={draft !== null}
      title={d?.id ? t('edit') : t('newModule')}
      onClose={close}
      actions={
        <>
          <Button onPress={close}>{t('cancel')}</Button>
          <Button variant="primary" loading={create.loading || update.loading} disabled={!d?.name.trim()} onPress={save}>
            {d?.id ? t('save') : t('create')}
          </Button>
        </>
      }
    >
      {d ? (
        <Form onSubmit={save}>
          {!d.id && spaces?.length ? <Select label={t('space')} value={d.space} options={spaces.map((s) => ({ value: s.id, label: s.name, icon: s.icon ?? 'folder' }))} onChange={(space) => setD({ ...d, space })} /> : null}
          <TextField label={t('name')} value={d.name} onChange={(name) => setD({ ...d, name })} autoFocus required />
          <TextField label={t('description')} value={d.description} multiline onChange={(description) => setD({ ...d, description })} />
          <Select label={t('status')} value={d.status} options={statusOptions(t)} onChange={(status) => setD({ ...d, status: status as ModuleStatus })} />
          <PeopleField label={t('modLead')} value={d.lead ? [d.lead] : []} onChange={(ids: string[]) => setD({ ...d, lead: ids[ids.length - 1] ?? '' })} />
          <PeopleField label={t('members')} value={d.members} onChange={(members: string[]) => setD({ ...d, members })} />
          <TextField label={t('start')} type="date" value={d.start} onChange={(start) => setD({ ...d, start })} />
          <TextField label={t('modTarget')} type="date" value={d.target} onChange={(target) => setD({ ...d, target })} />
        </Form>
      ) : null}
    </Dialog>
  )
}

function datesPatch(value: string | string[]): Record<string, unknown> {
  const [start, target] = Array.isArray(value) ? value : [value, value]
  return { ...(start ? { start } : {}), ...(target ? { target } : {}), ...(!start || !target ? { clear: [...(start ? [] : ['start']), ...(target ? [] : ['target'])] } : {}) }
}

const draftOf = (m: Module): Draft => ({ id: m.id, space: m.space, name: m.name, description: m.description ?? '', status: m.status, lead: m.lead ?? '', members: m.members ?? [], start: m.start ?? '', target: m.target ?? '' })

function useModuleActions({ locked, onPeek, onGone }: { locked: boolean; onPeek?: (id: string) => void; onGone?: () => void }) {
  const { t } = useT()
  const me = useMe(app).user?.id
  const [act, setAct] = useState<{ kind: 'archive' | 'delete'; m: Module } | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const update = useAction(app, 'updateModule')
  const archive = useAction(app, 'archiveModule')
  const remove = useAction(app, 'deleteModule')
  const favorite = useAction(app, 'favoriteModule')
  const starred = (m: Module) => !!me && !!m.favorites?.includes(me)
  const menu = (m: Module): MenuEntry[] => {
    const free = !locked && !m.archived
    return [
      ...(onPeek ? [{ id: 'details', label: t('details'), icon: 'eye' as const }] : []),
      ...(free ? [{ id: 'edit', label: t('edit'), icon: 'edit' as const }] : []),
      { id: 'tab', label: t('openInNewTab'), icon: 'external', openInNewTab: `/modules/${m.id}` },
      { id: 'link', label: t('copyLink'), icon: 'link', share: { path: `/modules/${m.id}`, title: m.name } },
      ...(free ? [starred(m) ? { id: 'unstar', label: t('unstarModule'), icon: 'star-filled' as const } : { id: 'star', label: t('starModule'), icon: 'star' as const }] : []),
      ...(locked ? [] : m.archived ? [{ id: 'restore', label: t('unarchive'), icon: 'restore' as const }] : [{ id: 'archive', label: t('archive'), icon: 'archive' as const, disabled: m.status !== 'completed' && m.status !== 'cancelled' }]),
      ...(free ? [{ type: 'separator' as const }, { id: 'delete', label: t('delete'), icon: 'trash' as const, tone: 'danger' as const }] : []),
    ]
  }
  const select = (m: Module, id: string) => {
    if (id === 'details') onPeek?.(m.id)
    else if (id === 'edit') setDraft(draftOf(m))
    else if (id === 'star' || id === 'unstar') void attempt(favorite.run({ id: m.id, on: id === 'star' }), t)
    else if (id === 'restore') void attempt(archive.run({ id: m.id, archived: false }), t)
    else if (id === 'archive' || id === 'delete') setAct({ kind: id, m })
  }
  const change = (m: Module, field: string, value: string | string[] | null) => {
    const v = Array.isArray(value) ? (value[value.length - 1] ?? '') : (value ?? '')
    if (field === 'status' && v) void attempt(update.run({ id: m.id, status: v }), t)
    else if (field === 'lead' || field === 'start' || field === 'target') void attempt(update.run({ id: m.id, ...(v ? { [field]: v } : { clear: [field] }) }), t)
  }
  const setDates = (m: Module, value: string | string[]) => void attempt(update.run({ id: m.id, ...datesPatch(value) }), t)
  const name = act?.m.name ?? ''
  const dialogs = (
    <>
      <ModuleDialog draft={draft} onClose={() => setDraft(null)} />
      <Dialog
        open={act?.kind === 'archive'}
        title={t('archiveModuleTitle', { name })}
        onClose={() => setAct(null)}
        actions={
          <>
            <Button onPress={() => setAct(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={archive.loading} onPress={() => act && void attempt(archive.run({ id: act.m.id, archived: true }), t).then((ok) => ok && setAct(null))}>
              {t('archive')}
            </Button>
          </>
        }
      >
        <Text>{t('archiveModuleText')}</Text>
      </Dialog>
      <Dialog
        open={act?.kind === 'delete'}
        title={t('deleteModule')}
        onClose={() => setAct(null)}
        actions={
          <>
            <Button onPress={() => setAct(null)}>{t('cancel')}</Button>
            <Button
              variant="danger"
              loading={remove.loading}
              onPress={() =>
                act &&
                void attempt(remove.run({ id: act.m.id }), t).then((ok) => {
                  if (!ok) return
                  setAct(null)
                  onGone?.()
                })
              }
            >
              {t('delete')}
            </Button>
          </>
        }
      >
        <Text>{t('deleteModuleText', { name })}</Text>
      </Dialog>
    </>
  )
  return { menu, select, change, setDates, starred, dialogs }
}

function Links({ module, editable }: { module: string; editable: boolean }) {
  const { t } = useT()
  const links = useCollection(app, 'moduleLinks', { where: { module }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 }).items as unknown as ModuleLink[]
  const people = usePeople(app, { ids: [...new Set(links.flatMap((l) => (l.createdBy ? [l.createdBy] : [])))] })
  const add = useAction(app, 'addModuleLink')
  const edit = useAction(app, 'editModuleLink')
  const remove = useAction(app, 'removeModuleLink')
  const [open, setOpen] = useState<boolean | null>(null)
  const [form, setForm] = useState<{ id: string | null; url: string; title: string } | null>(null)
  const save = () =>
    form?.url.trim() &&
    void attempt(form.id ? edit.run({ id: form.id, url: form.url, title: form.title }) : add.run({ module, url: form.url, ...(form.title.trim() ? { title: form.title } : {}) }), t).then((ok) => ok && setForm(null))
  return (
    <Disclosure
      title={t('links')}
      count={links.length}
      open={open ?? links.length > 0}
      onToggle={setOpen}
      actions={editable ? <Button size="sm" variant="ghost" icon="add" label={t('addLink')} onPress={() => setForm({ id: null, url: '', title: '' })} /> : null}
    >
      {links.length ? (
        <List>
          {links.map((l) => (
            <ListItem
              key={l.id}
              icon="link"
              title={l.title || l.url}
              subtitle={t('addedBy', { when: l.createdAt.slice(0, 10), name: l.createdBy ? people.name(l.createdBy) : '' })}
              actions={<Button size="sm" variant="ghost" icon="external" label={t('open')} href={l.url} />}
              menu={[
                ...(editable ? [{ id: 'edit', label: t('edit'), icon: 'edit' as const }] : []),
                { id: 'copy', label: t('copyLink'), icon: 'copy', copy: l.url },
                ...(editable ? [{ id: 'delete', label: t('delete'), icon: 'trash' as const, tone: 'danger' as const }] : []),
              ]}
              onMenuSelect={(a) => {
                if (a === 'edit') setForm({ id: l.id, url: l.url, title: l.title ?? '' })
                else if (a === 'delete') void attempt(remove.run({ id: l.id }), t)
              }}
            />
          ))}
        </List>
      ) : (
        <Text tone="muted">{t('noLinksYet')}</Text>
      )}
      <Dialog
        open={form !== null}
        title={form?.id ? t('updateLink') : t('addLink')}
        onClose={() => setForm(null)}
        actions={
          <>
            <Button onPress={() => setForm(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={add.loading || edit.loading} disabled={!form?.url.trim()} onPress={save}>
              {form?.id ? t('updateLink') : t('addLink')}
            </Button>
          </>
        }
      >
        {form ? (
          <Form onSubmit={save}>
            <TextField label={t('linkUrl')} value={form.url} placeholder={t('linkUrlHint')} onChange={(url) => setForm({ ...form, url })} autoFocus required />
            <TextField label={t('linkTitle')} value={form.title} placeholder={t('linkTitleHint')} onChange={(title) => setForm({ ...form, title })} />
          </Form>
        ) : null}
      </Dialog>
    </Disclosure>
  )
}

function ModuleDetails({ detail, onFilter, onTask }: { detail: ModuleDetail; onFilter?: (patch: Partial<Filters>) => void; onTask?: (id: string) => void }) {
  const { t } = useT()
  const m = detail.module
  const p = detail.progress
  const locked = !!detail.space.archived || !!m.archived
  const update = useAction(app, 'updateModule')
  const [open, setOpen] = useState(true)
  const points = detail.space.estimates === 'points'
  const [kind, setKind] = useState<'tasks' | 'points'>('tasks')
  const byPoints = points && kind === 'points'
  const done = byPoints ? p.donePoints : p.done
  const scope = byPoints ? p.points : p.total
  const started = !!m.start && m.start <= today()
  const invalid = !!m.start && !!m.target && m.start > m.target
  return (
    <Stack gap="lg">
      <Description text={m.description} />
      <Section title={t('properties')}>
        <Properties>
          <Property label={t('status')} type="select" value={m.status} options={statusOptions(t)} readOnly={locked} onChange={(v) => void attempt(update.run({ id: m.id, status: v }), t)} />
          <Property label={t('dates')} type="date" range value={[m.start ?? '', m.target ?? '']} readOnly={locked} onChange={(v) => void attempt(update.run({ id: m.id, ...datesPatch(v) }), t)} />
          <Property label={t('modLead')} type="person" value={m.lead ?? ''} readOnly={locked} onChange={(v) => void attempt(update.run({ id: m.id, ...(v ? { lead: v } : { clear: ['lead'] }) }), t)} />
          <Property label={t('cycleMembers')} type="people" value={m.members ?? []} readOnly={locked} onChange={(v) => void attempt(update.run({ id: m.id, ...(Array.isArray(v) && v.length ? { members: v } : { clear: ['members'] }) }), t)} />
          <Property label={t('tasksTotal')} value={p.total ? t('doneOf', { done: p.done, total: p.total }) : t('tasks', { n: 0 })} />
          {points ? <Property label={t('pointsDone')} value={t('doneOf', { done: p.donePoints, total: p.points })} /> : null}
        </Properties>
      </Section>
      <Disclosure
        title={t('progress')}
        open={open}
        onToggle={setOpen}
        actions={points ? <Select value={kind} options={[{ value: 'tasks', label: t('tasksTotal') }, { value: 'points', label: t('estimates') }]} onChange={(v) => setKind(v as 'tasks' | 'points')} /> : null}
      >
        <Stack gap="md">
          {invalid ? <Text tone="warning">{t('invalidDates')}</Text> : !started ? <Text tone="muted">{t('moduleNotActive')}</Text> : null}
          <Text weight="medium">{`${scope ? Math.round((done / scope) * 100) : 0}% · ${t(byPoints ? 'pointsDoneSummary' : 'tasksDoneSummary', { done, total: scope })}`}</Text>
          <Progress value={done} max={scope || 1} label={t('progress')} tone="success" segments={byPoints ? undefined : stateSegments(statesOf(detail.tasks), t)} />
          <GroupProgress tasks={detail.tasks} onFilter={onFilter ? (state) => onFilter({ state: [state] }) : undefined} />
        </Stack>
      </Disclosure>
      {started && !invalid ? <WorkStats tasks={detail.tasks} space={detail.space.id} tabs={['assignees', 'labels']} onFilter={onFilter} onTask={onTask} /> : null}
      <Links module={m.id} editable={!locked} />
    </Stack>
  )
}

function ModulePeek({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const detail = useReadAction<ModuleDetail>(app, 'moduleDetail', id ? { id } : null, { collections: ['modules', 'tasks'] })
  const data = id ? detail.data : undefined
  return (
    <Dialog
      open={id !== null}
      side="right"
      size="lg"
      modal={false}
      title={data?.module.name ?? ''}
      header={data ? <Badge tone={STATUS_TONES[data.module.status]}>{t(STATUS_KEYS[data.module.status])}</Badge> : null}
      toolbar={id ? <Button size="sm" variant="ghost" icon="external" label={t('openPage')} onPress={() => navigate(`/modules/${id}`)} /> : null}
      onClose={onClose}
    >
      {data ? <ModuleDetails detail={data} onTask={(task) => navigate(`/tasks/${task}`)} /> : null}
    </Dialog>
  )
}

type ModFilters = { status: ModuleStatus[]; lead: string[]; members: string[]; start?: Range; target?: Range; favorites: boolean }
const NO_FILTERS: ModFilters = { status: [], lead: [], members: [], favorites: false }

export function ModulesPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const me = useMe(app).user?.id
  const id = params.id ?? ''
  const [layout, setLayout] = useState<Layout>('list')
  const [archived, setArchived] = useState(false)
  const [searching, setSearching] = useState(false)
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<ModFilters>(NO_FILTERS)
  const [order, setOrder] = useState<{ by: Order; desc: boolean }>({ by: 'name', desc: false })
  const [peek, setPeek] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const data = useReadAction<{ space: Space; modules: ModuleSummary[] }>(app, 'listModules', { space: id, ...(archived ? { archived: true } : {}) }, { collections: ['modules', 'tasks'] })
  const spaces = (useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 }).items as unknown as Space[]).filter((s) => s.modules)
  const memberships = useCollection(app, 'members', { where: { space: id }, limit: 500 }).items as unknown as Member[]
  const space = data.data?.space
  const memberIds = [...new Set([...(space?.owners ?? []), ...memberships.map((m) => m.person)])]
  const people = usePeople(app, { ids: memberIds })
  const update = useAction(app, 'updateModule')
  const locked = !space || !space.modules || !!space.archived
  const actions = useModuleActions({ locked, onPeek: setPeek })
  if (!space) return <Page title={t('modules')}>{data.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  const admin = !!me && (space.owners.includes(me) || memberships.some((m) => m.person === me && m.role === 'admin'))
  const all = data.data?.modules ?? []
  const q = search.trim().toLowerCase()
  const shown = all.filter(
    ({ module: m }) =>
      (!q || m.name.toLowerCase().includes(q)) &&
      (archived || !filters.status.length || filters.status.includes(m.status)) &&
      (!filters.lead.length || (!!m.lead && filters.lead.includes(m.lead))) &&
      (!filters.members.length || (m.members ?? []).some((x) => filters.members.includes(x))) &&
      inRange(m.start, filters.start) &&
      inRange(m.target, filters.target) &&
      (archived || !filters.favorites || actions.starred(m)),
  )
  const filtering = !!q || (!archived && (!!filters.status.length || filters.favorites)) || !!filters.lead.length || !!filters.members.length || !!filters.start || !!filters.target
  const compare = (a: ModuleSummary, b: ModuleSummary): number => {
    if (order.by === 'progress') return pct(a.progress) - pct(b.progress)
    if (order.by === 'tasks') return a.progress.total - b.progress.total
    if (order.by === 'target') return (a.module.target ?? '9999').localeCompare(b.module.target ?? '9999')
    if (order.by === 'created') return (a.module.createdAt ?? '').localeCompare(b.module.createdAt ?? '')
    return a.module.name.localeCompare(b.module.name, undefined, { numeric: true })
  }
  const sorted = [...shown].sort((a, b) => (order.desc ? compare(b, a) : compare(a, b)))
  const editable = (m: Module) => !locked && !m.archived
  const open = (m: Module) => (archived ? setPeek(m.id) : navigate(`/modules/${m.id}`))
  const dateChip = (m: Module, field: 'start' | 'target', name: string): ListItemProperty => ({
    id: field,
    name,
    value: m[field] ?? null,
    ...(editable(m) ? { edit: { type: 'date' as const } } : {}),
    ...(m[field] ? { type: 'date' as const, date: m[field]! } : { type: 'text' as const, label: name, icon: 'calendar' }),
  })
  const row = ({ module: m, progress: p }: ModuleSummary) => (
    <ListItem
      key={m.id}
      icon={STATUS_ICONS[m.status]}
      title={m.name}
      marker={actions.starred(m) ? 'star-filled' : undefined}
      markerLabel={t('favorites')}
      properties={[
        { type: 'text', name: t('progress'), icon: 'chart', label: t('doneOf', { done: p.done, total: p.total }) },
        dateChip(m, 'start', t('start')),
        dateChip(m, 'target', t('modTarget')),
        { id: 'status', type: 'state', name: t('status'), state: { group: STATUS_STATES[m.status], tone: m.status === 'paused' ? 'warning' : undefined, label: t(STATUS_KEYS[m.status]) }, value: m.status, ...(editable(m) ? { edit: { type: 'select' as const, options: statusOptions(t) } } : {}) },
        { id: 'lead', type: 'people', name: m.lead ? t('modLead') : t('noLead'), people: m.lead ? [m.lead] : [], value: m.lead ?? null, ...(editable(m) ? { edit: { type: 'person' as const } } : {}) },
        ...(m.members?.length ? [{ type: 'people' as const, name: t('members', { n: m.members.length }), people: m.members }] : []),
      ] satisfies ListItemProperty[]}
      onPropertyChange={({ id: field, value }) => actions.change(m, field, value)}
      menu={actions.menu(m)}
      quickActions={['details']}
      actions={<Progress variant="ring" value={p.done} max={p.total || 1} label={t('progress')} segments={stateSegments(p.byState, t)} />}
      onMenuSelect={(a) => actions.select(m, a)}
      path={archived ? undefined : `/modules/${m.id}`}
      onPress={() => open(m)}
    />
  )
  const card = ({ module: m, progress: p }: ModuleSummary) => (
    <Card key={m.id} padding="md">
      <Stack gap="sm">
        <Stack direction="horizontal" justify="between" align="center">
          <Link to={`/modules/${m.id}`}>{m.name}</Link>
          <Stack direction="horizontal" gap="xs" align="center">
            <Button size="sm" variant="ghost" icon="eye" label={t('details')} onPress={() => setPeek(m.id)} />
            {editable(m) ? <Button size="sm" variant="ghost" icon={actions.starred(m) ? 'star-filled' : 'star'} label={t(actions.starred(m) ? 'unstarModule' : 'starModule')} onPress={() => actions.select(m, actions.starred(m) ? 'unstar' : 'star')} /> : null}
            <Menu size="sm" icon="more" variant="ghost" tooltip={t('module')} items={actions.menu(m)} onSelect={(a) => actions.select(m, a)} />
          </Stack>
        </Stack>
        <Stack direction="horizontal" justify="between" align="center">
          <Text size="sm" tone="muted">{p.total && p.done !== p.total ? t('tasksDoneOf', { done: p.done, total: p.total }) : t('tasks', { n: p.total })}</Text>
          {m.lead ? <Avatar person={m.lead} size="sm" /> : <Text size="sm" tone="muted">{t('noLead')}</Text>}
        </Stack>
        <Progress value={p.done} max={p.total || 1} label={`${pct(p)}%`} tone="success" segments={stateSegments(p.byState, t)} />
        <Properties layout="inline">
          <Property label={t('dates')} type="date" range value={[m.start ?? '', m.target ?? '']} readOnly={!editable(m)} onChange={(v) => actions.setDates(m, v)} />
          <Property label={t('status')} type="select" value={m.status} options={statusOptions(t)} readOnly={!editable(m)} onChange={(v) => actions.change(m, 'status', v)} />
        </Properties>
      </Stack>
    </Card>
  )
  const memberOptions = memberIds.map((p) => ({ value: p, label: people.name(p) }))
  const pick = <K extends 'status' | 'lead' | 'members'>(key: K, value: string) => {
    const list = filters[key] as string[]
    setFilters({ ...filters, [key]: list.includes(value) ? list.filter((x) => x !== value) : [...list, value] })
  }
  const onFilterMenu = (entry: string) => {
    const at = entry.indexOf(':')
    const key = at < 0 ? entry : entry.slice(0, at)
    const value = entry.slice(at + 1)
    if (key === 'favorites') setFilters({ ...filters, favorites: !filters.favorites })
    else if (key === 'status' || key === 'lead' || key === 'members') pick(key, value)
    else if (key === 'start' || key === 'target') setFilters({ ...filters, [key]: pickDate(filters[key], value) })
  }
  const filterMenu: MenuEntry[] = [
    ...(archived
      ? []
      : [
          { id: 'favorites', label: t('favoritesOnly'), icon: 'star' as const, checked: filters.favorites },
          { id: 'status', label: t('status'), items: MODULE_STATUSES.map((s) => ({ id: `status:${s}`, label: t(STATUS_KEYS[s]), checked: filters.status.includes(s) })) },
        ]),
    { id: 'lead', label: t('modLead'), items: memberOptions.map((o) => ({ id: `lead:${o.value}`, label: o.label, checked: filters.lead.includes(o.value) })) },
    { id: 'members', label: t('cycleMembers'), items: memberOptions.map((o) => ({ id: `members:${o.value}`, label: o.label, checked: filters.members.includes(o.value) })) },
    { id: 'start', label: t('start'), items: dateMenu('start', filters.start, t) },
    { id: 'target', label: t('modTarget'), items: dateMenu('target', filters.target, t) },
  ]
  const orderMenu: MenuEntry[] = [
    ...ORDERS.map((o) => ({ id: o, label: t(ORDER_KEYS[o]), checked: order.by === o })),
    { type: 'separator' },
    { id: 'asc', label: t('ascending'), checked: !order.desc },
    { id: 'desc', label: t('descending'), checked: order.desc },
  ]
  const startDraft = () => setDraft({ id: null, space: space.id, name: '', description: '', status: 'backlog', lead: '', members: [], start: '', target: '' })
  return (
    <Page
      width="full"
      bar
      title={t('modules')}
      subtitle={space.name}
      count={shown.length}
      icon="layers"
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }]}
      onRefresh={data.refresh}
      views={[
        { value: 'list', label: t('layoutList'), icon: 'list' },
        { value: 'gallery', label: t('layoutGallery'), icon: 'grid' },
        { value: 'timeline', label: t('layoutTimeline'), icon: 'gantt' },
      ]}
      view={layout}
      onViewChange={(v) => setLayout(v as Layout)}
      actions={
        space.modules ? (
          <>
            <Button size="sm" variant="ghost" icon="search" label={t('search')} onPress={() => setSearching(!searching)} />
            <Menu size="sm" icon="filter" tooltip={t('filters')} variant="ghost" items={filterMenu} onSelect={onFilterMenu} />
            <Menu size="sm" icon="sort" tooltip={t('orderBy')} variant="ghost" items={orderMenu} onSelect={(o) => setOrder(o === 'asc' || o === 'desc' ? { ...order, desc: o === 'desc' } : { ...order, by: o as Order })} />
            <Toggle size="sm" icon="archive" label={t('archivedModules')} pressed={archived} onChange={setArchived} />
            {!space.archived ? (
              <Button size="sm" variant="primary" icon="add" onPress={startDraft}>
                {t('newModule')}
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {!space.modules ? (
        <Stack gap="md" align="center">
          <EmptyState icon="layers" title={t('modulesOffTitle')} description={t('modulesOffText')} />
          <Button disabled={!admin} icon="settings" onPress={() => navigate(`/spaces/${space.id}/settings`)}>
            {t('manageFeatures')}
          </Button>
        </Stack>
      ) : (
        <>
          {searching || filtering ? (
            <FilterBar collapseAfter={0} search={search} searchPlaceholder={t('searchModules')} onSearchChange={setSearch} onClear={() => setFilters(NO_FILTERS)}>
              {!archived && filters.favorites ? <Filter id="favorites" label={t('favorites')} value="yes" options={[{ value: 'yes', label: t('favoritesOnly') }]} onChange={(v) => setFilters({ ...filters, favorites: v === 'yes' })} /> : null}
              {!archived && filters.status.length ? <Filter id="status" label={t('status')} multiple value={filters.status} options={statusOptions(t)} onChange={(v) => setFilters({ ...filters, status: (Array.isArray(v) ? v : []) as ModuleStatus[] })} /> : null}
              {filters.lead.length ? <Filter id="lead" label={t('modLead')} multiple searchable value={filters.lead} options={memberOptions} onChange={(v) => setFilters({ ...filters, lead: Array.isArray(v) ? v : [] })} /> : null}
              {filters.members.length ? <Filter id="members" label={t('cycleMembers')} multiple searchable value={filters.members} options={memberOptions} onChange={(v) => setFilters({ ...filters, members: Array.isArray(v) ? v : [] })} /> : null}
              {filters.start ? <Filter id="start" kind="date-range" label={t('start')} value={filters.start} onChange={(v) => setFilters({ ...filters, start: rangeOf(v) })} /> : null}
              {filters.target ? <Filter id="target" kind="date-range" label={t('modTarget')} value={filters.target} onChange={(v) => setFilters({ ...filters, target: rangeOf(v) })} /> : null}
            </FilterBar>
          ) : null}
          {data.loading && !all.length ? null : !all.length ? (
            archived ? (
              <EmptyState icon="archive" title={t('noArchived')} />
            ) : (
              <Stack gap="md" align="center">
                <EmptyState icon="layers" title={t('noModules')} description={t('noModulesText')} />
                <Button variant="primary" icon="add" disabled={!!space.archived} onPress={startDraft}>
                  {t('firstModule')}
                </Button>
              </Stack>
            )
          ) : !sorted.length ? (
            <EmptyState icon="search" title={t('noMatchingModules')} description={t('noMatchingText')} />
          ) : layout === 'gallery' ? (
            <Grid columns={3}>{sorted.map(card)}</Grid>
          ) : layout === 'timeline' ? (
            <Timeline
              label={t('modules')}
              rows={sorted.map(({ module: m }) => ({ id: m.id, title: m.name, caption: t(STATUS_KEYS[m.status]), ...(m.start ? { start: m.start } : {}), ...(m.target ? { end: m.target } : {}), tone: STATUS_TONES[m.status], ...(m.lead ? { person: m.lead } : {}) }))}
              editable={!locked && !archived}
              onMove={({ id: mid, start, end }) => void attempt(update.run({ id: mid, start, target: end }), t)}
              onRowPress={(mid) => navigate(`/modules/${mid}`)}
            />
          ) : (
            <List>{sorted.map(row)}</List>
          )}
        </>
      )}
      {actions.dialogs}
      <ModuleDialog draft={draft} spaces={spaces} onClose={() => setDraft(null)} />
      <ModulePeek id={peek} onClose={() => setPeek(null)} />
    </Page>
  )
}

export function ModulePage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const data = useReadAction<ModuleDetail>(app, 'moduleDetail', { id }, { collections: ['modules', 'tasks'] })
  const update = useAction(app, 'updateModule')
  const [details, setDetails] = useState(false)
  const [picking, setPicking] = useState<'status' | 'members' | null>(null)
  const me = useMe(app).user?.id
  const d = data.data
  const locked = !d || !!d.space.archived || !!d.module.archived
  const scoped = useScoped(d?.space, 'module', id, !locked, false, d?.module.name)
  const siblings = useCollection(app, 'modules', { where: { space: d?.space.id ?? '', archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 100 }).items as unknown as Module[]
  const actions = useModuleActions({ locked: !d || !!d.space.archived, onGone: () => d && navigate(`/spaces/${d.space.id}/modules`) })
  if (!d) {
    return (
      <Page title={t('module')}>
        {data.loading ? null : (
          <Stack gap="md" align="center">
            <EmptyState icon="search" title={t('moduleMissing')} description={t('notFoundText')} />
            <Button onPress={() => navigate('/spaces')}>{t('otherModules')}</Button>
          </Stack>
        )}
      </Page>
    )
  }
  const m = d.module
  const p = d.progress
  const filterFromStats = (patch: Partial<Filters>) => {
    scoped.filter(patch)
    setDetails(false)
  }
  return (
    <Page
      width="full"
      bar
      title={m.name}
      subtitle={d.space.name}
      count={scoped.count}
      countLabel={scoped.count === undefined ? undefined : t('thereAreTasks', { n: scoped.count })}
      icon={STATUS_ICONS[m.status]}
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: d.space.name, path: `/spaces/${d.space.id}` }, { label: t('modules'), path: `/spaces/${d.space.id}/modules` }]}
      onRefresh={data.refresh}
      views={scoped.views}
      view={scoped.view}
      onViewChange={scoped.onViewChange}
      actions={
        <>
          <Menu size="sm" icon="chevron-down" tooltip={t('modules')} variant="ghost" items={siblings.map((x) => ({ id: x.id, label: x.name, checked: x.id === m.id }))} onSelect={(x) => x !== m.id && navigate(`/modules/${x}`)} />
          {scoped.actions}
          <Button size="sm" variant="ghost" icon="layout" label={t('details')} onPress={() => setDetails(!details)} />
          <Menu size="sm" icon="more" tooltip={t('module')} variant="ghost" items={actions.menu(m)} onSelect={(a) => actions.select(m, a)} />
        </>
      }
    >
      <Properties layout="inline">
        <Property label={t('status')} type="select" value={m.status} options={statusOptions(t)} readOnly={locked} onChange={(v) => void attempt(update.run({ id: m.id, status: v }), t)} />
        <Property label={t('dates')} type="date" range value={[m.start ?? '', m.target ?? '']} readOnly={locked} onChange={(v) => actions.setDates(m, v)} />
        <Property label={t('modLead')} type="person" value={m.lead ?? ''} readOnly={locked} onChange={(v) => void attempt(update.run({ id: m.id, ...(v ? { lead: v } : { clear: ['lead'] }) }), t)} />
        <Property label={t('progress')} icon="chart" value={`${t('doneOf', { done: p.done, total: p.total })} · ${pct(p)}%`} />
      </Properties>
      {locked ? null : (
        <>
          <Command label={t('changeField', { what: t('cycleMembers') })} shortcut="m" icon="users" group={m.name} onRun={() => setPicking('members')} />
          <Command label={t('changeField', { what: t('status') })} shortcut="s" icon="circle" group={m.name} onRun={() => setPicking('status')} />
          <Command label={t('copyLink')} shortcut="Mod+Shift+," icon="link" group={m.name} share={{ path: `/modules/${m.id}`, title: m.name }} />
          <Command label={t(m.favorites?.includes(me ?? '') ? 'unstarModule' : 'starModule')} shortcut="Shift+F" icon="star" group={m.name} onRun={() => actions.select(m, m.favorites?.includes(me ?? '') ? 'unstar' : 'star')} />
        </>
      )}
      <Dialog open={picking !== null} title={t('changeField', { what: t(picking === 'members' ? 'cycleMembers' : 'status') })} size="sm" onClose={() => setPicking(null)} actions={<Button onPress={() => setPicking(null)}>{t('close')}</Button>}>
        <Properties>
          {picking === 'status' ? <Property label={t('status')} type="select" value={m.status} options={statusOptions(t)} onChange={(v) => void attempt(update.run({ id: m.id, status: v }), t)} /> : null}
          {picking === 'members' ? <Property label={t('cycleMembers')} type="people" value={m.members ?? []} onChange={(v) => void attempt(update.run({ id: m.id, ...(Array.isArray(v) && v.length ? { members: v } : { clear: ['members'] }) }), t)} /> : null}
        </Properties>
      </Dialog>
      {scoped.body}
      <Dialog open={details} side="right" size="lg" modal={false} title={m.name} header={<Badge tone={STATUS_TONES[m.status]}>{t(STATUS_KEYS[m.status])}</Badge>} onClose={() => setDetails(false)}>
        {details ? <ModuleDetails detail={d} onFilter={filterFromStats} onTask={(task) => scoped.open(task)} /> : null}
      </Dialog>
      {actions.dialogs}
    </Page>
  )
}
