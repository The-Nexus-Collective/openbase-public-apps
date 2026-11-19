import { useReadAction } from '@openbase/app-sdk/react'
import { EmptyState, List, ListItem, Page, Section, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { OPEN, type KeyedTask } from '../../shared/project'
import { useT } from '../i18n'
import { CATEGORY_KEYS } from '../project'

export function MyTasksPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const mine = useReadAction<{ tasks: KeyedTask[] }>(app, 'myTasks', {}, { collections: ['tasks', 'spaces'] })
  const tasks = mine.data?.tasks ?? []
  return (
    <Page title={t('myTasks')} onRefresh={mine.refresh}>
      {!mine.loading && !tasks.length ? <EmptyState icon="check" title={t('nothingAssigned')} description={t('nothingAssignedText')} /> : null}
      {OPEN.filter((state) => tasks.some((x) => x.task.state === state)).map((state) => (
        <Section key={state} title={t(CATEGORY_KEYS[state])}>
          <List>
            {tasks
              .filter((x) => x.task.state === state)
              .map(({ task, key }) => (
                <ListItem key={task.id} title={task.title} subtitle={key} meta={task.due ?? undefined} marker={task.priority >= 3 ? 'chevron-up' : undefined} markerLabel={task.priority >= 3 ? t(task.priority === 4 ? 'urgent' : 'high') : undefined} onPress={() => navigate(`/tasks/${task.id}`)} />
              ))}
          </List>
        </Section>
      ))}
    </Page>
  )
}
