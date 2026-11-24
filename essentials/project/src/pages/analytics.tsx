import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Chart, Dialog, Section, Stack } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { NONE, PRIORITIES, type Board, type GroupBy } from '../../shared/project'
import { useT, type Key } from '../i18n'

const CHARTS: Array<{ by: GroupBy; key: Key }> = [
  { by: 'stage', key: 'byStage' },
  { by: 'priority', key: 'byPriorityAll' },
  { by: 'assignee', key: 'byAssignee' },
]

function GroupChart({ query, by, title }: { query: Record<string, unknown>; by: GroupBy; title: string }) {
  const { t } = useT()
  const data = useReadAction<Board>(app, 'board', { group: 'all', ...query, by, empty: true, limit: 1 }, { collections: ['tasks', 'stages'] })
  const columns = data.data?.columns ?? []
  const people = usePeople(app, { ids: by === 'assignee' ? columns.map((c) => c.id).filter((id) => id !== NONE) : [] })
  const label = (id: string, name: string) => (by === 'priority' ? t(PRIORITIES[Number(id)] ?? 'none') : by === 'assignee' ? (id === NONE ? t('noAssignee') : people.name(id)) : name)
  if (!columns.length) return null
  return (
    <Section title={title}>
      <Chart type="bar" label={title} height={180} x={columns.map((c) => label(c.id, c.name))} series={[{ name: t('tasksTotal'), values: columns.map((c) => c.total) }]} />
    </Section>
  )
}

export function AnalyticsDialog({ open, query, onClose }: { open: boolean; query: Record<string, unknown>; onClose: () => void }) {
  const { t } = useT()
  return (
    <Dialog open={open} title={t('analytics')} size="lg" onClose={onClose}>
      {open ? (
        <Stack gap="lg">
          {CHARTS.map((c) => (
            <GroupChart key={c.by} query={query} by={c.by} title={t(c.key)} />
          ))}
        </Stack>
      ) : null}
    </Dialog>
  )
}
