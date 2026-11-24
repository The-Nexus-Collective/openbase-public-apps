import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Chart, Dialog, EmptyState, Form, Grid, List, ListItem, Menu, Page, Progress as Bar, Section, Select, Stack, Stat, Table, Text, TextField, useNavigate, type StateGroup, type Tone } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CYCLE_STATUSES, type Cycle, type CycleDetail, type CycleList, type CycleStatus, type Progress, type Stage, type WorkspaceCycles } from '../../shared/project'
import { useT, type Key, type T } from '../i18n'
import { attempt, estimateText, stageStates, useEstimates } from '../project'

const STATUS_TONES: Record<CycleStatus, Tone> = { draft: 'neutral', upcoming: 'info', active: 'success', completed: 'neutral' }
const STATUS_KEYS: Record<CycleStatus, Key> = { draft: 'cycleDraft', upcoming: 'cycleUpcoming', active: 'cycleActive', completed: 'cycleCompleted' }
const STATUS_STATES: Record<CycleStatus, StateGroup> = { draft: 'backlog', upcoming: 'unstarted', active: 'started', completed: 'completed' }
const percent = (p: Progress) => (p.total ? Math.round((p.done / p.total) * 100) : 0)
type Tab = (typeof CYCLE_STATUSES)[number] | 'archived'

function dates(c: Cycle, t: T): string {
  return c.start && c.end ? `${c.start} – ${c.end}` : t('noDates')
}

function progressText(p: Progress, points: boolean, t: T): string {
  const tasks = t('doneOf', { done: p.done, total: p.total })
  return points ? `${tasks} · ${t('pointsDoneOf', { done: p.donePoints, total: p.points })}` : tasks
}

type Draft = { name: string; description: string; start: string; end: string }

function CycleForm({ draft, onChange, onSubmit }: { draft: Draft; onChange: (d: Draft) => void; onSubmit: () => void }) {
  const { t } = useT()
  return (
    <Form onSubmit={onSubmit}>
      <TextField label={t('name')} value={draft.name} onChange={(name) => onChange({ ...draft, name })} placeholder={t('cycleNameExample')} required autoFocus />
      <Stack direction="horizontal" gap="sm" wrap>
        <TextField label={t('startDate')} type="date" value={draft.start} onChange={(start) => onChange({ ...draft, start })} />
        <TextField label={t('endDate')} type="date" value={draft.end} onChange={(end) => onChange({ ...draft, end })} />
      </Stack>
      <Text tone="muted">{t('cycleDatesText')}</Text>
      <TextField label={t('description')} value={draft.description} onChange={(description) => onChange({ ...draft, description })} multiline />
    </Form>
  )
}

export function CyclesPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const [tab, setTab] = useState<Tab>('active')
  const [draft, setDraft] = useState<Draft | null>(null)
  const list = useReadAction<CycleList>(app, 'listCycles', id ? { space: id, ...(tab === 'archived' ? { archived: true } : {}) } : null, { collections: ['cycles', 'tasks', 'spaces'] })
  const create = useAction<{ id: string }>(app, 'createCycle')
  const space = list.data?.space
  if (!space) {
    return <Page title={t('cycles')}>{list.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  }
  const points = space.estimates === 'points'
  const shown = (list.data?.cycles ?? []).filter((c) => tab === 'archived' || c.status === tab || (tab === 'upcoming' && c.status === 'draft'))
  const ordered = tab === 'upcoming' ? [...shown].sort((a, b) => (a.cycle.start ?? '9999').localeCompare(b.cycle.start ?? '9999')) : shown
  const submit = () =>
    draft &&
    void attempt(
      create.run({ space: space.id, name: draft.name, ...(draft.description ? { description: draft.description } : {}), ...(draft.start && draft.end ? { start: draft.start, end: draft.end } : {}) }).then((c) => {
        setDraft(null)
        if (c) navigate(`/cycles/${c.id}`)
      }),
      t,
    )
  return (
    <Page
      width="full"
      bar
      title={t('cycles')}
      subtitle={space.name}
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }]}
      icon="calendar"
      onRefresh={list.refresh}
      views={[...CYCLE_STATUSES.map((s) => ({ value: s as string, label: t(STATUS_KEYS[s]) })), { value: 'archived', label: t('archivedCycles') }]}
      view={tab}
      onViewChange={(v) => setTab(v as Tab)}
      actions={
        <Button size="sm" variant="primary" icon="add" disabled={!space.cycles || !!space.archived} onPress={() => setDraft({ name: '', description: '', start: '', end: '' })}>
          {t('newCycle')}
        </Button>
      }
    >
      {!space.cycles ? <Banner tone="info">{t('cyclesOff')}</Banner> : null}
      {ordered.length ? (
        <List>
          {ordered.map(({ cycle, status, progress }) => (
            <ListItem
              key={cycle.id}
              title={cycle.name}
              properties={[
                { type: 'state', name: t('status'), state: { group: STATUS_STATES[status], label: t(STATUS_KEYS[status]) } },
                { type: 'text', name: t('progress'), icon: 'chart', label: `${progressText(progress, points, t)} · ${percent(progress)}%` },
                { type: 'text', name: t('dates'), icon: 'calendar', label: dates(cycle, t) },
              ]}
              onPress={() => navigate(`/cycles/${cycle.id}`)}
            />
          ))}
        </List>
      ) : list.loading ? null : (
        <EmptyState icon="calendar" title={t('noCycles')} description={t('noCyclesText')} />
      )}
      <Dialog
        open={draft !== null}
        title={t('newCycle')}
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={create.loading} disabled={!draft?.name.trim() || !draft.start !== !draft.end} onPress={submit}>
              {t('create')}
            </Button>
          </>
        }
      >
        {draft ? <CycleForm draft={draft} onChange={setDraft} onSubmit={submit} /> : null}
      </Dialog>
    </Page>
  )
}

export function WorkspaceCyclesPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const [tab, setTab] = useState<(typeof CYCLE_STATUSES)[number]>('active')
  const list = useReadAction<WorkspaceCycles>(app, 'workspaceCycles', {}, { collections: ['cycles', 'tasks', 'spaces'] })
  const shown = (list.data?.cycles ?? []).filter((c) => c.status === tab || (tab === 'upcoming' && c.status === 'draft'))
  const ordered = tab === 'upcoming' ? [...shown].sort((a, b) => (a.cycle.start ?? '9999').localeCompare(b.cycle.start ?? '9999')) : shown
  return (
    <Page
      width="full"
      bar
      title={t('cycles')}
      count={shown.length}
      icon="refresh"
      onRefresh={list.refresh}
      views={CYCLE_STATUSES.map((s) => ({ value: s as string, label: t(STATUS_KEYS[s]) }))}
      view={tab}
      onViewChange={(v) => setTab(v as (typeof CYCLE_STATUSES)[number])}
    >
      {ordered.length ? (
        <List>
          {ordered.map(({ cycle, status, progress, space }) => (
            <ListItem
              key={cycle.id}
              title={cycle.name}
              properties={[
                { type: 'text', name: t('space'), icon: 'folder', label: space.name },
                { type: 'state', name: t('status'), state: { group: STATUS_STATES[status], label: t(STATUS_KEYS[status]) } },
                { type: 'text', name: t('progress'), icon: 'chart', label: `${progressText(progress, space.estimates === 'points', t)} · ${percent(progress)}%` },
                { type: 'text', name: t('dates'), icon: 'calendar', label: dates(cycle, t) },
              ]}
              onPress={() => navigate(`/cycles/${cycle.id}`)}
            />
          ))}
        </List>
      ) : list.loading ? null : (
        <EmptyState icon="calendar" title={t('noCycles')} description={t('noCyclesText')} />
      )}
    </Page>
  )
}

function Breakdown({ title, rows }: { title: string; rows: Array<{ id: string; person?: string; label: string; done: number; total: number }> }) {
  const { t } = useT()
  if (!rows.length) return null
  return (
    <Section title={title}>
      <List>
        {rows.map((r) => (
          <ListItem key={r.id} title={r.label} person={r.person} meta={t('doneOf', { done: r.done, total: r.total })} />
        ))}
      </List>
    </Section>
  )
}

export function CyclePage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const detail = useReadAction<CycleDetail>(app, 'cycleDetail', id ? { id } : null, { collections: ['cycles', 'tasks', 'spaces'] })
  const data = detail.data
  const stages = useCollection(app, 'stages', { where: { space: data?.space.id ?? '' }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const others = useReadAction<CycleList>(app, 'listCycles', data ? { space: data.space.id } : null, { collections: ['cycles'] })
  const estimates = useEstimates(data?.space)
  const update = useAction(app, 'updateCycle')
  const start = useAction(app, 'startCycle')
  const complete = useAction(app, 'completeCycle')
  const transfer = useAction<{ moved: number; left: number }>(app, 'transferCycle')
  const remove = useAction(app, 'deleteCycle')
  const archive = useAction(app, 'archiveCycle')
  const create = useAction(app, 'createTask')
  const [editing, setEditing] = useState<Draft | null>(null)
  const [completing, setCompleting] = useState(false)
  const [moving, setMoving] = useState<string | null>(null)
  const [to, setTo] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [adding, setAdding] = useState<string | null>(null)
  if (!data) {
    return <Page title={t('cycle')}>{detail.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  }
  const { cycle, status, progress, space } = data
  const points = space.estimates === 'points'
  const byPoints = points && progress.points > 0
  const locked = !!space.archived || !space.cycles
  const targets = (others.data?.cycles ?? []).filter((c) => c.cycle.id !== cycle.id && c.status !== 'completed')
  const stageById = new Map(stages.map((s) => [s.id, s]))
  const moveOn = async (target: string) => {
    for (;;) {
      const out = await transfer.run({ from: cycle.id, to: target })
      if (!out || !out.left) break
    }
  }
  const finish = () =>
    void attempt(
      complete.run({ id: cycle.id }).then(async () => {
        if (to) await moveOn(to)
      }),
      t,
    ).then(() => {
      setCompleting(false)
      setTo('')
    })
  const save = () =>
    editing &&
    void attempt(
      update.run({
        id: cycle.id,
        name: editing.name,
        ...(editing.description ? { description: editing.description } : {}),
        ...(editing.start && editing.end ? { start: editing.start, end: editing.end } : {}),
        clear: [...(editing.description ? [] : ['description']), ...(editing.start && editing.end ? [] : ['dates'])],
      }),
      t,
    ).then((ok) => ok && setEditing(null))
  const addTask = () => adding?.trim() && void attempt(create.run({ space: space.id, title: adding, cycle: cycle.id }), t).then((ok) => ok && setAdding(null))
  const byPerson = new Map<string, { done: number; total: number }>()
  const byStage = new Map<string, { done: number; total: number }>()
  for (const { task } of data.tasks) {
    if (task.state === 'cancelled') continue
    for (const [map, keys] of [[byPerson, task.assignees?.length ? task.assignees : ['']], [byStage, [task.stage]]] as const) {
      for (const k of keys) {
        const row = map.get(k) ?? { done: 0, total: 0 }
        row.total += 1
        if (task.state === 'done') row.done += 1
        map.set(k, row)
      }
    }
  }
  const menu = [
    ...(status !== 'completed' && !locked ? [{ id: 'edit', label: t('edit'), icon: 'edit' as const }] : []),
    ...(status === 'completed' && !locked ? [{ id: 'archive', label: t(cycle.archived ? 'unarchive' : 'archive'), icon: 'archive' as const }] : []),
    ...(status !== 'completed' && !locked ? [{ id: 'delete', label: t('delete'), icon: 'trash' as const, tone: 'danger' as const }] : []),
  ]
  return (
    <Page
      width="full"
      bar
      title={cycle.name}
      subtitle={`${space.name} · ${dates(cycle, t)}`}
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }, { label: t('cycles'), path: `/spaces/${space.id}/cycles` }]}
      icon="calendar"
      onRefresh={detail.refresh}
      actions={
        <>
          <Text size="sm" tone="muted">{dates(cycle, t)}</Text>
          <Badge tone={STATUS_TONES[status]}>{t(STATUS_KEYS[status])}</Badge>
          {status === 'upcoming' && !locked ? <Button size="sm" loading={start.loading} onPress={() => void attempt(start.run({ id: cycle.id }), t)}>{t('startNow')}</Button> : null}
          {status === 'active' && !locked ? <Button size="sm" variant="primary" onPress={() => setCompleting(true)}>{t('completeCycle')}</Button> : null}
          {status === 'completed' && !cycle.transferred && data.open > 0 && !locked ? <Button size="sm" onPress={() => setMoving('')}>{t('transferTasks')}</Button> : null}
          {menu.length ? (
            <Menu
              size="sm"
              icon="more"
              tooltip={t('cycle')}
              variant="ghost"
              items={menu}
              onSelect={(a) =>
                a === 'edit'
                  ? setEditing({ name: cycle.name, description: cycle.description ?? '', start: cycle.start ?? '', end: cycle.end ?? '' })
                  : a === 'archive'
                    ? void attempt(archive.run({ id: cycle.id, archived: !cycle.archived }), t)
                    : setDeleting(true)
              }
            />
          ) : null}
        </>
      }
    >
      {cycle.description ? <Text>{cycle.description}</Text> : null}
      <Grid columns={points ? 3 : 2}>
        <Stat label={t('tasksDone')} value={t('doneOf', { done: progress.done, total: progress.total })} />
        {points ? <Stat label={t('pointsDone')} value={t('doneOf', { done: progress.donePoints, total: progress.points })} /> : null}
        <Stat label={t('unfinished')} value={String(data.open)} />
      </Grid>
      <Bar value={points && progress.points ? progress.donePoints : progress.done} max={(points && progress.points ? progress.points : progress.total) || 1} label={progressText(progress, points, t)} tone="success" />
      {data.burndown && status !== 'upcoming' ? (
        <Section title={t('burndown')}>
          <Chart
            type="line"
            label={t('burndown')}
            x={data.burndown.days.map((d) => d.slice(5))}
            series={[
              byPoints ? { name: t('pointsLeft'), values: data.burndown.points } : { name: t('tasksNotDone'), values: data.burndown.tasks },
              {
                name: t('idealPace'),
                values: data.burndown.days.map((_, i, all) => {
                  const scope = byPoints ? progress.points : progress.total
                  return all.length > 1 ? Math.round(((scope * (all.length - 1 - i)) / (all.length - 1)) * 10) / 10 : scope
                }),
              },
            ]}
          />
        </Section>
      ) : null}
      <Section
        title={t('cycleTasks')}
        actions={!locked && status !== 'completed' ? <Button size="sm" variant="ghost" icon="add" onPress={() => setAdding('')}>{t('newTask')}</Button> : null}
      >
        <Table
          caption={t('tasks', { n: data.tasks.length })}
          emptyText={t('noCycleTasks')}
          columns={[
            { key: 'key', label: t('key'), width: 'sm' },
            { key: 'title', label: t('title') },
            { key: 'stage', label: t('stage'), type: 'state', states: stageStates(stages) },
            { key: 'assignees', label: t('assignees'), type: 'people' },
            ...(space.estimates ? [{ key: 'estimate', label: t('estimate') }] : []),
          ]}
          rows={data.tasks.map(({ task, key }) => ({
            id: task.id,
            key,
            title: task.title,
            stage: stageById.get(task.stage)?.name ?? '',
            assignees: task.assignees ?? null,
            estimate: estimateText(estimates.find((e) => e.id === task.estimate), t) ?? '',
          }))}
          onRowPress={(rowId) => navigate(`/tasks/${rowId}`)}
        />
      </Section>
      <Breakdown title={t('byAssignee')} rows={[...byPerson].map(([p, r]) => ({ id: p || 'none', ...(p ? { person: p } : {}), label: p ? '' : t('unassigned'), ...r }))} />
      <Breakdown title={t('byStage')} rows={stages.flatMap((s) => (byStage.has(s.id) ? [{ id: s.id, label: s.name, ...byStage.get(s.id)! }] : []))} />
      <Dialog
        open={completing}
        title={t('completeCycle')}
        onClose={() => setCompleting(false)}
        actions={
          <>
            <Button onPress={() => setCompleting(false)}>{t('cancel')}</Button>
            <Button variant="primary" loading={complete.loading || transfer.loading} onPress={finish}>{t('completeCycle')}</Button>
          </>
        }
      >
        <Stack gap="md">
          <Text>{t('completeCycleText', { n: data.open })}</Text>
          {data.open ? <Select label={t('unfinishedTasks')} value={to} options={[{ value: '', label: t('keepInCycle') }, ...targets.map((c) => ({ value: c.cycle.id, label: t('moveToCycle', { name: c.cycle.name }) }))]} onChange={setTo} /> : null}
        </Stack>
      </Dialog>
      <Dialog
        open={moving !== null}
        title={t('transferTasks')}
        onClose={() => setMoving(null)}
        actions={
          <>
            <Button onPress={() => setMoving(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!moving} loading={transfer.loading} onPress={() => moving && void attempt(moveOn(moving), t).then((ok) => ok && setMoving(null))}>
              {t('transferTasks')}
            </Button>
          </>
        }
      >
        <Stack gap="md">
          <Text>{t('transferText', { n: data.open })}</Text>
          <Select label={t('cycle')} value={moving ?? ''} options={targets.map((c) => ({ value: c.cycle.id, label: c.cycle.name }))} onChange={setMoving} />
        </Stack>
      </Dialog>
      <Dialog
        open={editing !== null}
        title={t('editCycle')}
        onClose={() => setEditing(null)}
        actions={
          <>
            <Button onPress={() => setEditing(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={update.loading} disabled={!editing?.name.trim() || !editing.start !== !editing.end} onPress={save}>
              {t('save')}
            </Button>
          </>
        }
      >
        {editing ? <CycleForm draft={editing} onChange={setEditing} onSubmit={save} /> : null}
      </Dialog>
      <Dialog
        open={adding !== null}
        title={t('newTask')}
        onClose={() => setAdding(null)}
        actions={
          <>
            <Button onPress={() => setAdding(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={create.loading} disabled={!adding?.trim()} onPress={addTask}>
              {t('create')}
            </Button>
          </>
        }
      >
        <Form onSubmit={addTask}>
          <TextField label={t('title')} value={adding ?? ''} onChange={setAdding} autoFocus required />
        </Form>
      </Dialog>
      <Dialog
        open={deleting}
        title={t('deleteCycle')}
        onClose={() => setDeleting(false)}
        actions={
          <>
            <Button onPress={() => setDeleting(false)}>{t('cancel')}</Button>
            <Button variant="danger" loading={remove.loading} onPress={() => void attempt(remove.run({ id: cycle.id }), t).then((ok) => ok && navigate(`/spaces/${space.id}/cycles`))}>
              {t('delete')}
            </Button>
          </>
        }
      >
        <Text>{t('deleteCycleText')}</Text>
      </Dialog>
    </Page>
  )
}
