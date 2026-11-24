import { useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Avatar, Badge, EmptyState, Grid, List, ListItem, Page, RichText, Section, Stack, Stat, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { TASK_GROUPS, type KeyedTask, type Space, type TaskGroup, type TaskList } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { CATEGORY_KEYS } from '../project'

const RECENT = 8
const GROUP_KEYS: Record<Exclude<TaskGroup, 'all'>, Key> = { active: 'active', backlog: 'backlog', closed: 'closed' }

function useCount(space: string, group: TaskGroup) {
  return useReadAction<TaskList>(app, 'listTasks', space ? { space, group, limit: 1 } : null, { collections: ['tasks'] }).data?.total
}

export function OverviewPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const recent = useReadAction<TaskList>(app, 'listTasks', id ? { space: id, group: 'all', orderBy: 'updatedAt', limit: RECENT } : null, { collections: ['tasks', 'spaces'] })
  const space = recent.data?.space as Space | undefined
  const counts = { active: useCount(id, 'active'), backlog: useCount(id, 'backlog'), closed: useCount(id, 'closed') }
  const members = useCollection(app, 'members', { where: { space: id }, limit: 200 }).items as unknown as Array<{ id: string; person: string; role: string }>
  if (!space) return <Page title={t('overview')}>{recent.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  const people = [...new Set([...space.owners, ...members.map((m) => m.person)])]
  const features = [space.cycles && t('cycles'), space.modules && t('modules'), space.intake && t('intake'), space.estimates && t('estimates')].filter((x): x is string => !!x)
  return (
    <Page width="full" bar title={t('overview')} icon="chart" breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }]}>
      <Stack gap="lg">
        <Stack gap="xs">
          <Stack direction="horizontal" gap="sm" align="center">
            <Text weight="semibold" size="lg">{space.name}</Text>
            <Badge>{space.key}</Badge>
            {space.open ? null : <Badge tone="neutral">{t('privateMark')}</Badge>}
          </Stack>
          {space.description ? <RichText value={space.description} /> : <Text tone="muted">{t('noDescription')}</Text>}
        </Stack>
        <Grid columns={3}>
          {TASK_GROUPS.filter((g): g is Exclude<TaskGroup, 'all'> => g !== 'all').map((g) => (
            <Stat key={g} label={t(GROUP_KEYS[g])} value={counts[g] === undefined ? '…' : String(counts[g])} />
          ))}
        </Grid>
        <Section title={t('people')}>
          <Stack direction="horizontal" gap="xs" wrap>
            {people.map((p) => (
              <Avatar key={p} person={p} size="sm" />
            ))}
          </Stack>
        </Section>
        {features.length ? (
          <Section title={t('features')}>
            <Stack direction="horizontal" gap="xs" wrap>
              {features.map((f) => (
                <Badge key={f}>{f}</Badge>
              ))}
            </Stack>
          </Section>
        ) : null}
        <Section title={t('recentWork')}>
          {recent.data?.tasks.length ? (
            <List>
              {recent.data.tasks.map(({ task, key }: KeyedTask) => (
                <ListItem key={task.id} caption={key} title={task.title} properties={[{ type: 'text', name: t('state'), label: t(CATEGORY_KEYS[task.state]) }]} people={task.assignees ?? undefined} onPress={() => navigate(`/tasks/${task.id}`)} />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t('noTasks')}</Text>
          )}
        </Section>
      </Stack>
    </Page>
  )
}
