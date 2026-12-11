import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, EmptyState, List, ListItem, Page, Section, Skeleton, Stack, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { TaskDialog } from '../components/record-parts'
import { attempt, todayIso, useCrm, useSetup, type Rec } from '../lib'

const none = { where: { id: { in: [] } }, limit: 1 }

/** The person's open follow-ups, by when they are due, each leading to its record. */
export function TasksPage() {
  const { t, me, date, editor } = useCrm()
  const { word } = useSetup()
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)
  const tasks = useCollection(app, 'tasks', me ? { where: { assignee: me, completed: false }, orderBy: [{ field: 'dueDate' }, { field: 'title' }], limit: 500 } : none)
  const complete = useAction(app, 'completeTask')
  const ids = (k: 'person' | 'organization' | 'deal') => [...new Set(tasks.items.map((x) => x[k]).filter((v): v is string => Boolean(v)))].slice(0, 50)
  const people = useCollection(app, 'people', ids('person').length ? { where: { id: { in: ids('person') } }, limit: 50 } : none)
  const orgs = useCollection(app, 'organizations', ids('organization').length ? { where: { id: { in: ids('organization') } }, limit: 50 } : none)
  const deals = useCollection(app, 'deals', ids('deal').length ? { where: { id: { in: ids('deal') } }, limit: 50 } : none)
  const today = todayIso()
  const groups = [
    { id: 'overdue', title: t('tasksOverdue'), items: tasks.items.filter((x) => x.dueDate && x.dueDate < today) },
    { id: 'today', title: t('tasksToday'), items: tasks.items.filter((x) => x.dueDate === today) },
    { id: 'later', title: t('tasksLater'), items: tasks.items.filter((x) => x.dueDate && x.dueDate > today) },
    { id: 'none', title: t('tasksNoDate'), items: tasks.items.filter((x) => !x.dueDate) },
  ].filter((g) => g.items.length)

  const linkOf = (x: Rec<'tasks'>): { label: string; path: string } | null => {
    if (x.deal) return { label: deals.items.find((d) => d.id === x.deal)?.title ?? word('deal'), path: `/deals/${x.deal}` }
    if (x.person) return { label: people.items.find((p) => p.id === x.person)?.name ?? t('person'), path: `/people/${x.person}` }
    if (x.organization) return { label: orgs.items.find((o) => o.id === x.organization)?.name ?? t('organization'), path: `/organizations/${x.organization}` }
    return null
  }
  const actions = editor ? (
    <Button variant="primary" icon="add" onPress={() => setAdding(true)}>
      {t('newTask')}
    </Button>
  ) : undefined

  return (
    <Page title={t('myTasks')} icon="check" actions={actions} onRefresh={tasks.refresh}>
      {tasks.loading ? (
        <Skeleton variant="list" lines={6} />
      ) : groups.length ? (
        <Stack gap="lg">
          {groups.map((g) => (
            <Section key={g.id} title={t('taskGroupTitle', { title: g.title, count: g.items.length })}>
              <List>
                {g.items.map((x) => {
                  const link = linkOf(x)
                  return (
                    <ListItem
                      key={x.id}
                      title={x.title}
                      done={x.completed}
                      onDoneChange={(done) => void attempt(t, () => complete.run({ task: x.id, completed: done }), done ? t('taskDone') : undefined)}
                      subtitle={link?.label}
                      preview={x.notes ?? undefined}
                      meta={x.dueDate ? date(x.dueDate) : undefined}
                      {...(link ? { path: link.path, onPress: () => navigate(link.path) } : {})}
                      menu={[{ id: 'done', label: t('markDone'), icon: 'check', swipe: 'leading' }]}
                      onMenuSelect={() => void attempt(t, () => complete.run({ task: x.id, completed: true }), t('taskDone'))}
                    />
                  )
                })}
              </List>
            </Section>
          ))}
        </Stack>
      ) : (
        <EmptyState icon="check" title={t('myTasksEmpty')} description={t('myTasksEmptyHint')} />
      )}
      <TaskDialog open={adding} target={{}} onClose={() => setAdding(false)} />
    </Page>
  )
}
