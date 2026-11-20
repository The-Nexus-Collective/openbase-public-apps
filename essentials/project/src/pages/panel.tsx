import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, EmptyState, List, ListItem, Menu, Section, Select, Stack, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Space, TaskList } from '../../shared/project'
import { useT } from '../i18n'
import { attempt } from '../project'

const SHOWN = 8

function SpaceTasks({ space }: { space: Space }) {
  const { t } = useT()
  const navigate = useNavigate()
  const detach = useAction(app, 'attachSpace')
  const list = useReadAction<TaskList>(app, 'listTasks', { space: space.id, group: 'active', limit: SHOWN }, { collections: ['tasks'], touches: (change) => !change.record || change.record.space === space.id })
  const tasks = list.data?.tasks ?? []
  const total = list.data?.total ?? 0
  return (
    <Section
      title={space.name}
      actions={
        <Menu
          icon="more"
          label={space.name}
          variant="ghost"
          items={[
            { id: 'open', label: t('openSpace'), icon: 'external' },
            { id: 'detach', label: t('detach'), icon: 'x' },
          ]}
          onSelect={(id) => (id === 'open' ? navigate(`/spaces/${space.id}`) : void attempt(detach.run({ space: space.id }), t))}
        />
      }
    >
      <List>
        {tasks.map(({ task, key }) => (
          <ListItem
            key={task.id}
            title={task.title}
            subtitle={key}
            people={task.assignees ?? undefined}
            meta={task.due ?? undefined}
            marker={task.priority >= 3 ? 'chevron-up' : undefined}
            markerLabel={task.priority >= 3 ? t(task.priority === 4 ? 'urgent' : 'high') : undefined}
            onPress={() => navigate(`/tasks/${task.id}`)}
          />
        ))}
      </List>
      {!list.loading && !tasks.length ? <EmptyState icon="check" title={t('noTasks')} /> : null}
      {total > tasks.length ? (
        <Button variant="ghost" onPress={() => navigate(`/spaces/${space.id}`)}>
          {t('allOpenTasks', { n: total })}
        </Button>
      ) : null}
    </Section>
  )
}

export function ProjectPanel({ object }: { object: { type: string; id: string; title: string } }) {
  const { t } = useT()
  const attached = useCollection(app, 'spaces', { where: { project: object.id }, orderBy: { field: 'name', direction: 'asc' }, limit: 20 }).items as unknown as Space[]
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 }).items as unknown as Space[]
  const attach = useAction(app, 'attachSpace')
  const [choice, setChoice] = useState('')
  const free = spaces.filter((s) => s.project !== object.id)
  return (
    <Stack gap="md">
      {attached.map((s) => (
        <SpaceTasks key={s.id} space={s} />
      ))}
      {attached.length ? null : <EmptyState icon="folder" title={t('noSpaceAttached')} description={t('noSpaceAttachedText', { project: object.title })} />}
      {free.length ? (
        <Stack direction="horizontal" gap="sm">
          <Select label={t('attachSpace')} value={choice} placeholder={t('chooseSpace')} options={free.map((s) => ({ value: s.id, label: s.name }))} onChange={setChoice} />
          <Button
            disabled={!choice}
            loading={attach.loading}
            onPress={() =>
              void attempt(attach.run({ space: choice, project: object.id }), t).then((ok) => {
                if (ok) setChoice('')
              })
            }
          >
            {t('attachHere')}
          </Button>
        </Stack>
      ) : null}
    </Stack>
  )
}
