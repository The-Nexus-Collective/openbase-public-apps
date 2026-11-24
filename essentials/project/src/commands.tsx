import type { ComponentType } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import { Command, useNavigate } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { Space } from '../shared/project'
import { useT } from './i18n'

type Params = { params: Record<string, string> }

function AppCommands({ space }: { space: string | null }) {
  const { t } = useT()
  const navigate = useNavigate()
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 }).items as unknown as Space[]
  const here = spaces.find((s) => s.id === space)
  const go = t('goTo')
  return (
    <>
      <Command label={t('newTask')} shortcut="N I" icon="add" group={t('create')} onRun={() => navigate('/new')} />
      <Command label={t('newSpace')} shortcut="N P" icon="folder" group={t('create')} onRun={() => navigate('/new-space')} />
      <Command label={t('home')} shortcut="G H" icon="home" group={go} onRun={() => navigate('/')} />
      <Command label={t('yourWork')} shortcut="G Y" icon="user" group={go} onRun={() => navigate('/my')} />
      <Command label={t('spaces')} shortcut="G P" icon="folder" group={go} onRun={() => navigate('/spaces')} />
      <Command label={t('analytics')} shortcut="G A" icon="chart" group={go} onRun={() => navigate('/analytics')} />
      <Command label={t('drafts')} shortcut="G J" icon="edit" group={go} onRun={() => navigate('/drafts')} />
      <Command label={t('allTasks')} icon="list" group={go} onRun={() => navigate('/views/tasks/all')} />
      <Command label={t('viewAssigned')} icon="user" group={go} onRun={() => navigate('/views/tasks/assigned')} />
      <Command label={t('viewCreated')} icon="edit" group={go} onRun={() => navigate('/views/tasks/created')} />
      <Command label={t('viewSubscribed')} icon="bell" group={go} onRun={() => navigate('/views/tasks/subscribed')} />
      {here ? (
        <>
          <Command label={t('spaceTasks')} shortcut="G I" icon="list" group={here.name} onRun={() => navigate(`/spaces/${here.id}`)} />
          <Command label={t('cycles')} shortcut="G C" icon="refresh" group={here.name} disabled={!here.cycles} onRun={() => navigate(`/spaces/${here.id}/cycles`)} />
          <Command label={t('modules')} shortcut="G M" icon="layers" group={here.name} disabled={!here.modules} onRun={() => navigate(`/spaces/${here.id}/modules`)} />
          <Command label={t('views')} shortcut="G V" icon="eye" group={here.name} onRun={() => navigate(`/spaces/${here.id}/views`)} />
          <Command label={t('intake')} shortcut="G K" icon="inbox" group={here.name} disabled={!here.intake} onRun={() => navigate(`/spaces/${here.id}/intake`)} />
          <Command label={t('settings')} shortcut="G S" icon="settings" group={here.name} onRun={() => navigate(`/spaces/${here.id}/settings`)} />
          <Command label={t('archives')} shortcut="G R" icon="archive" group={here.name} onRun={() => navigate(`/spaces/${here.id}/archives`)} />
        </>
      ) : (
        <>
          <Command label={t('cycles')} shortcut="G C" icon="refresh" group={go} onRun={() => navigate('/cycles')} />
          <Command label={t('archives')} shortcut="G R" icon="archive" group={go} onRun={() => navigate('/archives')} />
        </>
      )}
      {spaces.map((s) => (
        <Command key={s.id} label={s.name} icon={s.icon ?? 'folder'} group={t('openSpace')} onRun={() => navigate(`/spaces/${s.id}`)} />
      ))}
    </>
  )
}

export function withCommands(Page: ComponentType<Params>, inSpace: boolean): ComponentType<Params> {
  return function WithCommands(props: Params) {
    return (
      <>
        <AppCommands space={inSpace ? (props.params.id ?? null) : null} />
        <Page {...props} />
      </>
    )
  }
}
