import { useState, type ReactNode } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Button, List, ListItem, Menu, Section, Tabs, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { PRIORITIES, type Activity, type ActivityField, type IntakeStatus, type RelationView, type TaskDetail } from '../../shared/project'
import { useT, type Key, type T } from '../i18n'
import { useLastView } from '../project'

type Tab = 'all' | 'changes' | 'comments'
const INTAKE_KEYS: Record<IntakeStatus, Key> = { pending: 'intakePending', snoozed: 'intakeSnoozed', declined: 'intakeDeclined', duplicate: 'intakeDuplicate' }
const RELATION_KEYS: Record<RelationView, Key> = { blocks: 'relBlocks', blockedBy: 'relBlockedBy', relates: 'relRelates', duplicates: 'relDuplicates', duplicatedBy: 'relDuplicatedBy' }

const FIELD_KEYS: Record<Exclude<ActivityField, 'created' | 'archived' | 'intake' | 'relation' | 'link' | 'attachment'>, Key> = {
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
  if (a.field === 'intake') return a.to ? t('actIntake', { to: t(INTAKE_KEYS[a.to as IntakeStatus] ?? 'intake') }) : t('actAccepted')
  if (a.field === 'relation') return t('actRelated', { kind: t(RELATION_KEYS[a.from as RelationView] ?? 'relRelates'), to: a.to ?? '' })
  if (a.field === 'link') return t('actLinked', { to: a.to ?? '' })
  if (a.field === 'attachment') return t('actAttached', { to: a.to ?? '' })
  const what = t(FIELD_KEYS[a.field])
  const from = value(a.field, a.from, t)
  const to = value(a.field, a.to, t)
  if (to === null) return t('actCleared', { what })
  return from === null ? t('actSet', { what, to }) : t('actChanged', { what, from, to })
}

const FILTERS = ['updates', 'comments', 'state', 'assignee'] as const
type ActivityFilter = (typeof FILTERS)[number]
const FILTER_KEYS: Record<ActivityFilter, Key> = { updates: 'actUpdates', comments: 'comments', state: 'stage', assignee: 'assignees' }
type Prefs = { tab: Tab; order: 'asc' | 'desc'; filters: ActivityFilter[] }
const DEFAULT_PREFS: Prefs = { tab: 'comments', order: 'asc', filters: [...FILTERS] }

function kindOf(field: ActivityField): ActivityFilter {
  return field === 'stage' ? 'state' : field === 'assignees' ? 'assignee' : 'updates'
}

export function ActivitySection({ detail, comments, composer }: { detail: TaskDetail; comments: ReactNode; composer?: ReactNode }) {
  const { t, locale } = useT()
  const last = useLastView<Prefs>('taskActivity')
  const [own, setOwn] = useState<Prefs | null>(null)
  const prefs: Prefs = { ...DEFAULT_PREFS, ...(own ?? last.saved) }
  const change = (patch: Partial<Prefs>) => {
    const next = { ...prefs, ...patch }
    setOwn(next)
    last.save(next)
  }
  const tab = prefs.tab
  const offered = FILTERS.filter((f) => tab === 'all' || f !== 'comments')
  const on = offered.filter((f) => prefs.filters.includes(f))
  const shown = on.length ? on : offered
  const toggle = (f: ActivityFilter) => {
    const next = shown.includes(f) ? shown.filter((x) => x !== f) : [...shown, f]
    if (next.length) change({ filters: [...prefs.filters.filter((x) => !offered.includes(x)), ...next] })
  }
  const activity = useReadAction<{ entries: Activity[] }>(app, 'taskActivity', tab === 'comments' ? null : { id: detail.task.id }, { collections: ['tasks'] })
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
  const changes = (activity.data?.entries ?? []).filter((a) => shown.includes(kindOf(a.field))).map((a, i) => ({ id: `a${i}`, at: a.at, person: a.actor ?? undefined, title: sentence(a, t), agent: a.viaAgent }))
  const said = tab === 'all' && shown.includes('comments') ? detail.comments.map((c) => ({ id: c.id, at: c.createdAt, person: c.author ?? undefined, title: t('actCommented', { text: c.text.replace(/\s+/g, ' ').slice(0, 120) }), agent: !!c.viaAgent })) : []
  const rows = [...changes, ...said].sort((a, b) => (prefs.order === 'asc' ? a.at.localeCompare(b.at) : b.at.localeCompare(a.at)))
  const narrowed = shown.length < offered.length
  return (
    <Section
      title={t('activity')}
      actions={
        tab === 'comments' ? null : (
          <>
            <Menu size="sm" icon="filter" tooltip={t('filters')} variant={narrowed ? 'secondary' : 'ghost'} items={offered.map((f) => ({ id: f, label: t(FILTER_KEYS[f]), checked: shown.includes(f) }))} onSelect={(f) => toggle(f as ActivityFilter)} />
            <Button size="sm" variant="ghost" icon="sort" onPress={() => change({ order: prefs.order === 'asc' ? 'desc' : 'asc' })}>
              {t(prefs.order === 'asc' ? 'oldestFirst' : 'newestFirst')}
            </Button>
          </>
        )
      }
    >
      <Tabs
        value={tab}
        onChange={(v) => change({ tab: v as Tab })}
        tabs={[
          { value: 'comments', label: t('comments'), count: detail.comments.length },
          { value: 'all', label: t('all') },
          { value: 'changes', label: t('changes') },
        ]}
      />
      {tab === 'all' && prefs.order === 'desc' ? composer : null}
      {tab === 'comments' ? (
        comments
      ) : rows.length || activity.loading ? (
        <List>
          {rows.map((r) => (
            <ListItem key={r.id} title={r.title} person={r.person} meta={when(r.at)} marker={r.agent ? 'sparkles' : undefined} markerLabel={r.agent ? t('viaAgent') : undefined} />
          ))}
        </List>
      ) : (
        <Text tone="muted">{t('noActivity')}</Text>
      )}
      {tab === 'all' && prefs.order === 'asc' ? composer : null}
    </Section>
  )
}
