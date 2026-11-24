import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { EmptyState, List, ListItem, Page, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { CycleList, ModuleSummary, Space, TaskList } from '../../shared/project'
import { useT } from '../i18n'
import { attempt } from '../project'

type Tab = 'tasks' | 'cycles' | 'modules'
type Row = { id: string; title: string; caption?: string; path: string }

export function ArchivesPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const [tab, setTab] = useState<Tab>('tasks')
  const space = (useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]).find((s) => s.id === id)
  const tasks = useReadAction<TaskList>(app, 'listTasks', tab === 'tasks' ? { space: id, archived: true, group: 'all', limit: 200 } : null, { collections: ['tasks'] })
  const cycles = useReadAction<CycleList>(app, 'listCycles', tab === 'cycles' ? { space: id, archived: true } : null, { collections: ['cycles', 'tasks'] })
  const modules = useReadAction<{ modules: ModuleSummary[] }>(app, 'listModules', tab === 'modules' ? { space: id, archived: true } : null, { collections: ['modules', 'tasks'] })
  const restoreTask = useAction(app, 'archiveTask')
  const restoreCycle = useAction(app, 'archiveCycle')
  const restoreModule = useAction(app, 'archiveModule')
  const rows: Row[] | undefined =
    tab === 'tasks'
      ? tasks.data?.tasks.map(({ task, key }) => ({ id: task.id, title: task.title, caption: key, path: `/tasks/${task.id}` }))
      : tab === 'cycles'
        ? cycles.data?.cycles.map(({ cycle }) => ({ id: cycle.id, title: cycle.name, path: `/cycles/${cycle.id}` }))
        : modules.data?.modules.map(({ module }) => ({ id: module.id, title: module.name, path: `/modules/${module.id}` }))
  const restore = (row: string) => void attempt((tab === 'tasks' ? restoreTask : tab === 'cycles' ? restoreCycle : restoreModule).run({ id: row, archived: false }), t)
  const menu: MenuEntry[] = [{ id: 'restore', label: t('unarchive'), icon: 'undo' }]
  return (
    <Page
      width="full"
      bar
      title={t('archives')}
      count={rows?.length}
      breadcrumbs={[{ label: t('spaces'), path: '/spaces' }, ...(space ? [{ label: space.name, path: `/spaces/${id}` }] : [])]}
      icon="archive"
      views={[
        { value: 'tasks', label: t('archivedTasksTab') },
        { value: 'cycles', label: t('cycles') },
        { value: 'modules', label: t('modules') },
      ]}
      view={tab}
      onViewChange={(v) => setTab(v as Tab)}
    >
      {rows && !rows.length ? (
        <EmptyState icon="archive" title={t('noArchived')} description={t('noArchivedText')} />
      ) : (
        <List>
          {(rows ?? []).map((r) => (
            <ListItem key={r.id} caption={r.caption} title={r.title} menu={menu} quickActions={['restore']} onMenuSelect={() => restore(r.id)} onPress={() => navigate(r.path)} />
          ))}
        </List>
      )}
    </Page>
  )
}
