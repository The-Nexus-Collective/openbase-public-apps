import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, Form, Page, PersonSelect, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { localDay } from '../../shared/day'
import { Help } from '../help'
import { attempt, formatDate, useAdmin, useT } from '../i18n'

type Delegation = RecordOf<(typeof app)['collections']['delegations']>
type CallingApp = { id: string; name: string; allowed: boolean }
type DayZones = { company: string; mine: string; people: Record<string, string> }

/** Today for each person as the server counts it: in their zone from HR Core; FALLBACK_ZONE while it loads. */
function useToday(people: string[]): (person: string) => string {
  const { data } = useReadAction<DayZones>(app, 'dayZones', people.length ? { people } : null, { collections: [] })
  return (person) => localDay(data?.people[person] ?? data?.company)
}

function DelegationDialog({ open, admin, me, apps, onClose }: { open: boolean; admin: boolean; me: string; apps: CallingApp[]; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveDelegation')
  const [from, setFrom] = useState(me)
  const [to, setTo] = useState('')
  // Empty means today of the approver, which the server fills in.
  const [startsOn, setStartsOn] = useState('')
  const today = useToday(from ? [from] : [])(from)
  const [endsOn, setEndsOn] = useState('')
  const [only, setOnly] = useState<string[]>([])
  async function submit() {
    const ok = await attempt(t, () => save.run({ from, to, ...(startsOn ? { startsOn } : {}), endsOn, apps: only }))
    if (ok) {
      setTo('')
      setStartsOn('')
      setEndsOn('')
      setOnly([])
      onClose()
    }
  }
  return (
    <Dialog
      open={open}
      title={t('newDelegation')}
      description={t('delegationsHint')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={save.loading} disabled={!to || !endsOn}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        {admin && <PersonSelect app={app} label={t('approver')} value={from} onChange={setFrom} />}
        <PersonSelect app={app} label={t('substitute')} value={to || null} onChange={setTo} />
        <Stack direction="horizontal" gap="md">
          <TextField label={t('startsOn')} type="date" value={startsOn || today} onChange={setStartsOn} />
          <TextField label={t('endsOn')} type="date" value={endsOn} min={startsOn || today} onChange={setEndsOn} />
        </Stack>
        {apps.length > 0 && (
          <Stack gap="sm">
            <Text weight="medium">{t('onlyApps')}</Text>
            {apps.map((a) => (
              <Checkbox key={a.id} label={a.name} checked={only.includes(a.id)} onChange={(on) => setOnly((s) => (on ? [...s, a.id] : s.filter((x) => x !== a.id)))} />
            ))}
          </Stack>
        )}
      </Form>
    </Dialog>
  )
}

function stateOf(d: Delegation, day: string, t: ReturnType<typeof useT>['t']): string {
  if (d.endsOn < day) return t('ended')
  return d.startsOn > day ? t('planned') : t('running')
}

export function DelegationsPage() {
  const { t, locale } = useT()
  const { admin, me } = useAdmin()
  const [open, setOpen] = useState(false)
  const end = useAction(app, 'endDelegation')
  const { items } = useCollection(app, 'delegations', { ...(admin || !me ? {} : { where: { or: [{ from: me }, { to: me }] } }), orderBy: { field: 'startsOn', direction: 'desc' }, limit: 200 })
  const listed = useReadAction<{ items: CallingApp[] }>(app, 'callingApps', admin ? {} : null, { collections: ['connections', 'policies'] })
  const apps = (listed.data?.items ?? []).filter((a) => a.allowed)
  const appName = new Map(apps.map((a) => [a.id, a.name]))
  const todayOf = useToday([...new Set(items.map((d) => d.from))])
  if (!me) return <Page title={t('delegations')} icon="users" />
  const rows = items.map((d) => ({
    id: d.id,
    from: d.from,
    to: d.to,
    startsOn: formatDate(d.startsOn, locale),
    endsOn: formatDate(d.endsOn, locale),
    apps: Array.isArray(d.apps) && d.apps.length ? (d.apps as string[]).map((a) => appName.get(a) ?? a).join(', ') : t('allApps'),
    state: stateOf(d, todayOf(d.from), t),
  }))
  const mine = (id: string) => admin || items.find((d) => d.id === id)?.from === me
  return (
    <Page
      title={t('delegations')}
      subtitle={t('delegationsHint')}
      icon="users"
      actions={
        <>
          <Help topic={t('delegations')} terms={[{ term: 'delegations', text: 'term_delegation' }, { term: 'onlyApps', text: 'term_onlyApps' }]} />
          <Button variant="primary" icon="add" onPress={() => setOpen(true)}>
            {t('newDelegation')}
          </Button>
        </>
      }
    >
      {rows.length ? (
        <Table
          columns={[
            { key: 'from', label: t('approver'), type: 'person' },
            { key: 'to', label: t('substitute'), type: 'person' },
            { key: 'startsOn', label: t('startsOn'), width: 'sm' },
            { key: 'endsOn', label: t('endsOn'), width: 'sm' },
            { key: 'apps', label: t('onlyApps') },
            { key: 'state', label: t('state'), type: 'badge', width: 'sm', tones: { [t('running')]: 'success', [t('planned')]: 'info' } },
          ]}
          rows={rows}
          rowActions={[{ id: 'end', label: t('end'), icon: 'x', tone: 'danger' }]}
          onRowAction={(detail) => {
            if (detail.actionId === 'end' && mine(detail.rowId)) void attempt(t, () => end.run({ delegation: detail.rowId }))
          }}
        />
      ) : (
        <EmptyState icon="users" title={t('noDelegations')} description={t('noDelegationsHint')} />
      )}
      <DelegationDialog open={open} admin={admin} me={me} apps={apps} onClose={() => setOpen(false)} />
    </Page>
  )
}
