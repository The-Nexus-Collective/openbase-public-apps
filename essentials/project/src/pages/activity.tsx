import { useState, type ReactNode } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { List, ListItem, Section, Tabs } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { PRIORITIES, type Activity, type ActivityField, type TaskDetail } from '../../shared/project'
import { useT, type Key, type T } from '../i18n'

type Tab = 'all' | 'changes' | 'comments'

const FIELD_KEYS: Record<Exclude<ActivityField, 'created' | 'archived'>, Key> = {
  title: 'title',
  description: 'description',
  stage: 'stage',
  assignees: 'assignees',
  priority: 'priority',
  labels: 'labels',
  estimate: 'estimate',
  cycle: 'cycle',
  modules: 'modules',
  start: 'start',
  due: 'due',
  parent: 'parent',
  space: 'space',
}

function value(field: ActivityField, v: string | null, t: T): string | null {
  if (v === null) return null
  if (field === 'priority') return t(PRIORITIES[Number(v)] ?? 'none')
  return v
}

export function sentence(a: Activity, t: T): string {
  if (a.field === 'created') return t('actCreated')
  if (a.field === 'archived') return t(a.to ? 'actArchived' : 'actRestored')
  if (a.field === 'description') return t('actDescription')
  const what = t(FIELD_KEYS[a.field])
  const from = value(a.field, a.from, t)
  const to = value(a.field, a.to, t)
  if (to === null) return t('actCleared', { what })
  return from === null ? t('actSet', { what, to }) : t('actChanged', { what, from, to })
}

export function ActivitySection({ detail, comments }: { detail: TaskDetail; comments: ReactNode }) {
  const { t, locale } = useT()
  const [tab, setTab] = useState<Tab>('comments')
  const activity = useReadAction<{ entries: Activity[] }>(app, 'taskActivity', tab === 'comments' ? null : { id: detail.task.id }, { collections: ['tasks'] })
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
  const changes = (activity.data?.entries ?? []).map((a, i) => ({ id: `a${i}`, at: a.at, person: a.actor ?? undefined, title: sentence(a, t), agent: a.viaAgent }))
  const said = detail.comments.map((c) => ({ id: c.id, at: c.createdAt, person: c.author ?? undefined, title: t('actCommented', { text: c.text.replace(/\s+/g, ' ').slice(0, 120) }), agent: !!c.viaAgent }))
  const rows = (tab === 'all' ? [...changes, ...said] : changes).sort((a, b) => b.at.localeCompare(a.at))
  return (
    <Section title={t('activity')}>
      <Tabs
        value={tab}
        onChange={(v) => setTab(v as Tab)}
        tabs={[
          { value: 'comments', label: t('comments'), count: detail.comments.length },
          { value: 'all', label: t('all') },
          { value: 'changes', label: t('changes') },
        ]}
      />
      {tab === 'comments' ? (
        comments
      ) : (
        <List>
          {rows.map((r) => (
            <ListItem key={r.id} title={r.title} person={r.person} meta={when(r.at)} marker={r.agent ? 'sparkles' : undefined} markerLabel={r.agent ? t('viaAgent') : undefined} />
          ))}
        </List>
      )}
    </Section>
  )
}
