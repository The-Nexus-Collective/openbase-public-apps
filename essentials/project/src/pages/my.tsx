import { useState } from 'react'
import { useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Board, Button, Card, Chart, EmptyState, Filter, FilterBar, Grid, List, ListItem, Menu, Page, Section, Stack, Stat, useNavigate, type ListItemProperty } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES, MINE, PRIORITIES, type Category, type KeyedTask, type Mine, type OrderKey, type Space } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { CATEGORY_KEYS, CATEGORY_STATES, priorityLevels, priorityOptions } from '../project'

type Found = { tasks: KeyedTask[]; total: number }
type Tab = 'summary' | Mine

const MINE_KEYS: Record<Mine, Key> = { assigned: 'viewAssigned', created: 'viewCreated', subscribed: 'viewSubscribed' }
const THEIR_KEYS: Record<Mine, Key> = { assigned: 'theirAssigned', created: 'theirCreated', subscribed: 'theirSubscribed' }
const COUNT_KEYS: Record<Mine, Key> = { assigned: 'tasksAssigned', created: 'tasksCreated', subscribed: 'tasksSubscribed' }
const PAGE = 50
const SPAN = 200

function useTotal(input: Record<string, unknown>, person?: string) {
  return useReadAction<Found>(app, 'findTasks', { ...input, ...(person ? { person } : {}), group: 'all', limit: 1 }, { collections: ['tasks'] }).data?.total
}

function Summary({ person, onOpen }: { person?: string; onOpen: (tab: Mine) => void }) {
  const { t } = useT()
  const counts = { assigned: useTotal({ mine: 'assigned' }, person), created: useTotal({ mine: 'created' }, person), subscribed: useTotal({ mine: 'subscribed' }, person) }
  const load = {
    backlog: useTotal({ mine: 'assigned', state: 'backlog' }, person),
    todo: useTotal({ mine: 'assigned', state: 'todo' }, person),
    started: useTotal({ mine: 'assigned', state: 'started' }, person),
    done: useTotal({ mine: 'assigned', state: 'done' }, person),
    cancelled: useTotal({ mine: 'assigned', state: 'cancelled' }, person),
  } satisfies Record<Category, number | undefined>
  const open = useReadAction<Found>(app, 'findTasks', { mine: 'assigned', ...(person ? { person } : {}), group: 'all', limit: SPAN }, { collections: ['tasks'] }).data?.tasks ?? []
  const openTasks = open.filter(({ task }) => task.state !== 'done' && task.state !== 'cancelled')
  const order = [...PRIORITIES.keys()].reverse()
  const value = (n: number | undefined) => (n === undefined ? '…' : String(n))
  return (
    <Stack gap="lg">
      <Grid columns={3}>
        {MINE.map((m) => (
          <Card key={m} padding="none" label={t(COUNT_KEYS[m])} onPress={() => onOpen(m)}>
            <Stat label={t(COUNT_KEYS[m])} value={value(counts[m])} />
          </Card>
        ))}
      </Grid>
      <Section title={t('workload')}>
        <Grid columns={5}>
          {CATEGORIES.map((c) => (
            <Stat key={c} label={t(CATEGORY_KEYS[c])} value={value(load[c])} />
          ))}
        </Grid>
      </Section>
      <Grid columns={2}>
        <Section title={t('byPriority')}>
          <Chart type="bar" label={t('byPriority')} height={200} x={order.map((p) => t(PRIORITIES[p]!))} series={[{ name: t('tasksAssigned'), values: order.map((p) => openTasks.filter(({ task }) => task.priority === p).length) }]} />
        </Section>
        <Section title={t('byState')}>
          <Chart type="bar" label={t('byState')} height={200} x={CATEGORIES.map((c) => t(CATEGORY_KEYS[c]))} series={[{ name: t('tasksAssigned'), values: CATEGORIES.map((c) => load[c] ?? 0) }]} />
        </Section>
      </Grid>
    </Stack>
  )
}

type Layout = 'list' | 'board'
type Shown = { layout: Layout; order: OrderKey; state: string; priority: string; space: string }
const ORDERS: Array<{ id: OrderKey; key: Key }> = [
  { id: 'updatedAt', key: 'updated' },
  { id: 'createdAt', key: 'created' },
  { id: 'priority', key: 'priority' },
  { id: 'due', key: 'due' },
]
const START: Shown = { layout: 'list', order: 'updatedAt', state: '', priority: '', space: '' }

function Tasks({ mine, person, shown, onShown }: { mine: Mine; person?: string; shown: Shown; onShown: (s: Shown) => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const levels = priorityLevels(t)
  const all = useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]
  const spaces = new Map(all.map((s) => [s.id, s.name]))
  const filters = { ...(shown.state ? { state: shown.state } : {}), ...(shown.priority ? { priority: Number(shown.priority) } : {}), ...(shown.space ? { space: shown.space } : {}) }
  const list = useReadAction<Found>(app, 'findTasks', { mine, ...(person ? { person } : {}), group: 'all', orderBy: shown.order, ...filters, limit: page * PAGE }, { collections: ['tasks'] })
  const chips = ({ task }: KeyedTask): ListItemProperty[] => [
    { type: 'state', name: t('stage'), state: { group: CATEGORY_STATES[task.state], label: t(CATEGORY_KEYS[task.state]) } },
    ...(task.priority > 0 ? [{ type: 'level' as const, name: t('priority'), level: levels[String(task.priority)]! }] : []),
    ...(task.assignees?.length ? [{ type: 'people' as const, name: t('assignees'), people: task.assignees }] : []),
    ...(task.due ? [{ type: 'date' as const, name: t('due'), date: task.due }] : []),
    ...(spaces.get(task.space) ? [{ type: 'text' as const, name: t('space'), label: spaces.get(task.space)!, icon: 'folder' as const }] : []),
  ]
  const set = (patch: Partial<Shown>) => onShown({ ...shown, ...patch })
  const bar = (
    <FilterBar onClear={() => set({ state: '', priority: '', space: '' })}>
      <Filter id="state" label={t('state')} value={shown.state} options={CATEGORIES.map((c) => ({ value: c, label: t(CATEGORY_KEYS[c]) }))} onChange={(v) => set({ state: typeof v === 'string' ? v : '' })} />
      <Filter id="priority" label={t('priority')} value={shown.priority} options={priorityOptions(t)} onChange={(v) => set({ priority: typeof v === 'string' ? v : '' })} />
      <Filter id="space" label={t('space')} value={shown.space} searchable options={all.map((s) => ({ value: s.id, label: s.name }))} onChange={(v) => set({ space: typeof v === 'string' ? v : '' })} />
    </FilterBar>
  )
  if (!list.data) return bar
  if (!list.data.tasks.length) {
    return (
      <Stack gap="md">
        {bar}
        <EmptyState icon="check" title={t('noTasks')} />
      </Stack>
    )
  }
  const tasks = list.data.tasks
  return (
    <Stack gap="md">
      {bar}
      {shown.layout === 'board' ? (
        <Board
          label={t('board')}
          disabled
          columns={CATEGORIES.map((c) => ({
            id: c,
            title: t(CATEGORY_KEYS[c]),
            state: CATEGORY_STATES[c],
            cards: tasks
              .filter(({ task }) => task.state === c)
              .map(({ task, key }) => ({ id: task.id, caption: key, title: task.title, people: task.assignees ?? [], ...(task.due ? { date: task.due } : {}), tags: spaces.get(task.space) ? [spaces.get(task.space)!] : [] })),
          }))}
          onCardPress={(id) => navigate(`/tasks/${id}`)}
        />
      ) : (
        <List>
          {tasks.map((x) => (
            <ListItem key={x.task.id} caption={x.key} title={x.task.title} properties={chips(x)} onPress={() => navigate(`/tasks/${x.task.id}`)} />
          ))}
        </List>
      )}
      {list.data.total > tasks.length ? (
        <Button variant="ghost" onPress={() => setPage(page + 1)}>
          {t('showMore')}
        </Button>
      ) : null}
    </Stack>
  )
}

function WorkTabs({ title, icon, person }: { title: string; icon: 'user'; person?: string }) {
  const { t } = useT()
  const [tab, setTab] = useState<Tab>('summary')
  const [shown, setShown] = useState<Shown>(START)
  const display = (id: string) => {
    if (id === 'list' || id === 'board') setShown({ ...shown, layout: id })
    else setShown({ ...shown, order: id as OrderKey })
  }
  return (
    <Page
      title={title}
      width="full"
      bar
      icon={icon}
      views={[{ value: 'summary', label: t('summary') }, ...MINE.map((m) => ({ value: m, label: t(person ? THEIR_KEYS[m] : MINE_KEYS[m]) }))]}
      view={tab}
      onViewChange={(v) => setTab(v as Tab)}
      actions={
        tab === 'summary' ? null : (
          <Menu
            size="sm"
            variant="ghost"
            icon="sliders"
            label={t('display')}
            items={[
              { type: 'group', label: t('layout'), items: [{ id: 'list', label: t('layoutList'), icon: 'list', checked: shown.layout === 'list' }, { id: 'board', label: t('board'), icon: 'kanban', checked: shown.layout === 'board' }] },
              { type: 'group', label: t('orderBy'), items: ORDERS.map((o) => ({ id: o.id, label: t(o.key), checked: shown.order === o.id })) },
            ]}
            onSelect={display}
          />
        )
      }
    >
      {tab === 'summary' ? <Summary key={person} person={person} onOpen={setTab} /> : <Tasks key={`${tab}:${person ?? ''}`} mine={tab} person={person} shown={shown} onShown={setShown} />}
    </Page>
  )
}

export function MyTasksPage() {
  const { t } = useT()
  return <WorkTabs title={t('yourWork')} icon="user" />
}

export function PersonPage({ params }: { params: Record<string, string> }) {
  const id = params.id ?? ''
  const name = usePeople(app, { ids: id ? [id] : [] }).name(id)
  return <WorkTabs title={name} icon="user" person={id} />
}
