import { useState } from 'react'
import { useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Chart, EmptyState, Grid, List, ListItem, Page, Section, Stack, Stat, useNavigate, type ListItemProperty } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES, MINE, PRIORITIES, type Category, type KeyedTask, type Mine, type Space } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { CATEGORY_KEYS, CATEGORY_STATES, priorityLevels } from '../project'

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

function Summary({ person }: { person?: string }) {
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
          <Stat key={m} label={t(COUNT_KEYS[m])} value={value(counts[m])} />
        ))}
      </Grid>
      <Section title={t('workload')}>
        <Grid columns={5}>
          {CATEGORIES.map((c) => (
            <Stat key={c} label={t(CATEGORY_KEYS[c])} value={value(load[c])} />
          ))}
        </Grid>
      </Section>
      <Section title={t('byPriority')}>
        <Chart type="bar" label={t('byPriority')} height={200} x={order.map((p) => t(PRIORITIES[p]!))} series={[{ name: t('tasksAssigned'), values: order.map((p) => openTasks.filter(({ task }) => task.priority === p).length) }]} />
      </Section>
    </Stack>
  )
}

function Tasks({ mine, person }: { mine: Mine; person?: string }) {
  const { t } = useT()
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const levels = priorityLevels(t)
  const spaces = new Map((useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]).map((s) => [s.id, s.name]))
  const list = useReadAction<Found>(app, 'findTasks', { mine, ...(person ? { person } : {}), group: 'all', limit: page * PAGE }, { collections: ['tasks'] })
  if (!list.data) return null
  if (!list.data.tasks.length) return <EmptyState icon="check" title={t('noTasks')} />
  const chips = ({ task }: KeyedTask): ListItemProperty[] => [
    { type: 'state', name: t('stage'), state: { group: CATEGORY_STATES[task.state], label: t(CATEGORY_KEYS[task.state]) } },
    ...(task.priority > 0 ? [{ type: 'level' as const, name: t('priority'), level: levels[String(task.priority)]! }] : []),
    ...(task.assignees?.length ? [{ type: 'people' as const, name: t('assignees'), people: task.assignees }] : []),
    ...(task.due ? [{ type: 'date' as const, name: t('due'), date: task.due }] : []),
    ...(spaces.get(task.space) ? [{ type: 'text' as const, name: t('space'), label: spaces.get(task.space)!, icon: 'folder' as const }] : []),
  ]
  return (
    <Stack gap="md">
      <List>
        {list.data.tasks.map((x) => (
          <ListItem key={x.task.id} caption={x.key} title={x.task.title} properties={chips(x)} onPress={() => navigate(`/tasks/${x.task.id}`)} />
        ))}
      </List>
      {list.data.total > list.data.tasks.length ? (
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
  return (
    <Page
      title={title}
      width="full"
      bar
      icon={icon}
      views={[{ value: 'summary', label: t('summary') }, ...MINE.map((m) => ({ value: m, label: t(person ? THEIR_KEYS[m] : MINE_KEYS[m]) }))]}
      view={tab}
      onViewChange={(v) => setTab(v as Tab)}
    >
      {tab === 'summary' ? <Summary key={person} person={person} /> : <Tasks key={`${tab}:${person ?? ''}`} mine={tab} person={person} />}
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
