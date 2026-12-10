import { useState } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import { EmptyState, Grid, Page, Stat, Table, Tabs, useNavigate, type TableRow } from '@openbase/app-sdk/ui'
import type { RecordOf, Where } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { readPlan } from '../../shared/rules'
import { titleIn } from '../../shared/text'
import { Help } from '../help'
import { formatDate, useAdmin, useT, type T } from '../i18n'

type Req = RecordOf<(typeof app)['collections']['requests']>

function rowsOf(items: readonly Req[], t: T, locale: string): TableRow[] {
  return items.map((r) => ({
    id: r.id,
    title: titleIn(r, locale),
    from: r.requestedBy,
    about: r.subject,
    app: r.callerName ?? '',
    step: r.state === 'pending' && r.steps ? t('stepOf', { n: r.step ?? 0, total: r.steps }) : '',
    askedOn: formatDate(r.askedAt ?? r.createdAt, locale),
    state: r.state,
  }))
}

function RequestTable({ where, empty, hint }: { where: Where; empty: string; hint?: string }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const { items, loading } = useCollection(app, 'requests', { where, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  if (!loading && !items.length) return <EmptyState icon="check-circle" title={empty} {...(hint ? { description: hint } : {})} />
  return (
    <Table
      columns={[
        { key: 'title', label: t('title') },
        { key: 'from', label: t('from'), type: 'person' },
        { key: 'about', label: t('about'), type: 'person' },
        { key: 'app', label: t('app'), width: 'sm' },
        { key: 'step', label: t('step'), width: 'sm' },
        { key: 'askedOn', label: t('askedOn'), width: 'sm' },
        {
          key: 'state',
          label: t('state'),
          type: 'badge',
          width: 'sm',
          tones: { [t('state_pending')]: 'warning', [t('state_approved')]: 'success', [t('state_rejected')]: 'danger', [t('state_withdrawn')]: 'neutral' },
        },
      ]}
      rows={rowsOf(items, t, locale).map((r) => ({ ...r, state: t(`state_${r.state as Req['state']}`) }))}
      rowPath="/requests/{id}"
      onRowPress={(id) => navigate(`/requests/${id}`)}
    />
  )
}

/** Open requests of the workspace at a glance: how many, how many escalated, the oldest. */
function Overview() {
  const { t, locale } = useT()
  const { items } = useCollection(app, 'requests', { where: { state: 'pending' }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 500 })
  const escalated = items.filter((r) => readPlan(r.plan)[(r.step ?? 0) - 1]?.escalated).length
  return (
    <Grid columns={3}>
      <Stat label={t('statOpen')} value={String(items.length)} />
      <Stat label={t('statEscalated')} value={String(escalated)} {...(escalated ? { tone: 'warning' as const } : {})} />
      <Stat label={t('statWaiting')} value={items[0] ? formatDate(items[0].askedAt ?? items[0].createdAt, locale) : '–'} />
    </Grid>
  )
}

export function InboxPage() {
  const { t } = useT()
  const { admin, me } = useAdmin()
  const [tab, setTab] = useState('decide')
  const toDecide = useCollection(app, 'requests', { where: { approvers: me ?? '', state: 'pending' }, limit: 200 })
  if (!me) return <Page title={t('appName')} icon="inbox" />
  const tabs = [
    { value: 'decide', label: t('toDecide'), count: toDecide.items.length },
    { value: 'mine', label: t('mine') },
    { value: 'watching', label: t('watching') },
    { value: 'decided', label: t('decided') },
    ...(admin ? [{ value: 'all', label: t('allOpen') }] : []),
  ]
  return (
    <Page
      title={t('appName')}
      subtitle={t('inboxHint')}
      icon="inbox"
      width="wide"
      actions={
        <Help
          topic={t('appName')}
          terms={[
            { term: 'step', text: 'term_step' },
            { term: 'statEscalated', text: 'term_escalation' },
            { term: 'watching', text: 'term_observers' },
            { term: 'substitute', text: 'term_substitute' },
          ]}
        />
      }
    >
      <Tabs value={tab} tabs={tabs} onChange={setTab} />
      {tab === 'decide' && <RequestTable where={{ approvers: me, state: 'pending' }} empty={t('noneToDecide')} hint={t('noneToDecideHint')} />}
      {tab === 'mine' && <RequestTable where={{ or: [{ requestedBy: me }, { subject: me }] }} empty={t('noneMine')} hint={t('noneMineHint')} />}
      {tab === 'watching' && <RequestTable where={{ observers: me, state: 'pending' }} empty={t('noneWatching')} hint={t('noneWatchingHint')} />}
      {tab === 'decided' && <RequestTable where={{ asked: me, state: { in: ['approved', 'rejected', 'withdrawn'] } }} empty={t('noneDecided')} hint={t('noneDecidedHint')} />}
      {tab === 'all' && admin && (
        <>
          <Overview />
          <RequestTable where={{ state: 'pending' }} empty={t('noneOpen')} hint={t('noneOpenHint')} />
        </>
      )}
    </Page>
  )
}
