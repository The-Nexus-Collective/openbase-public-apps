import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, FileLink, Form, Page, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { today } from '../../shared/day'
import { monthBefore } from '../../shared/time'
import type { LegalEntity } from '../../shared/hr'
import { attempt, useT, useTimeAdmin } from '../i18n'
import { useHours } from './account'
import { Table } from '../table'

type ReaderApp = { id: string; name: string; asks: boolean; allowed: boolean }

type Totals = { target: number | null; worked: number; overtime: number; balance: number | null; paidOut: number; warnings: number }

/** A month's totals per person: HR's view with close, reopen and export (T3, T15); a manager's of their reports (T18). */
export function MonthTable({ people, month, admin }: { people: string[] | null; month: string; admin: boolean }) {
  const { t } = useT()
  const hours = useHours()
  const close = useAction(app, 'closeMonth')
  const reopen = useAction(app, 'reopenMonth')
  const [reopening, setReopening] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const { items } = useCollection(app, 'months', {
    where: { month, ...(people === null ? {} : { person: { in: people.length ? people.slice(0, 50) : ['00000000-0000-4000-8000-000000000000'] } }) },
    limit: 500,
  })
  if (!items.length) return <EmptyState icon="calendar" title={t('noMonths')} description={t('noMonthsHint')} />
  const num = (v: number | null | undefined) => (v === null || v === undefined ? '' : hours(v))
  return (
    <>
      <Table
        columns={[
          { key: 'person', label: t('person'), type: 'person' },
          { key: 'state', label: t('state'), type: 'badge', width: 'sm', tones: { [t('csv_closed')]: 'success' } },
          { key: 'target', label: t('csv_target'), type: 'number', width: 'sm' },
          { key: 'worked', label: t('csv_worked'), type: 'number', width: 'sm' },
          { key: 'overtime', label: t('csv_overtime'), type: 'number', width: 'sm' },
          { key: 'balance', label: t('csv_balance'), type: 'number', width: 'sm' },
          { key: 'warnings', label: t('csv_warnings'), type: 'number', width: 'sm' },
          { key: 'drift', label: t('wouldChange') },
        ]}
        rows={items.map((m) => {
          const tot = (m.totals as Totals | null) ?? null
          const drift = (m.drift as Record<string, { closed: number | null; now: number | null }> | null) ?? {}
          return { id: m.id, person: m.person, state: m.state === 'closed' ? t('csv_closed') : t('csv_open'), target: num(tot?.target), worked: num(tot?.worked), overtime: num(tot?.overtime), balance: num(tot?.balance), warnings: tot ? String(tot.warnings) : '', drift: Object.entries(drift).map(([k, v]) => t('driftLine', { what: t(`csv_${k}` as 'csv_target'), closed: num(v.closed), now: num(v.now) })).join('; ') }
        })}
        rowActions={admin ? [{ id: 'close', label: t('closeMonth'), icon: 'lock' }, { id: 'reopen', label: t('reopenMonth'), icon: 'unlock' }] : []}
        onRowAction={(detail) => {
          if (detail.actionId === 'close') void attempt(t, () => close.run({ month: detail.rowId }))
          if (detail.actionId === 'reopen') setReopening(detail.rowId)
        }}
      />
      {reopening && (
        <Dialog
          open
          title={t('reopenMonth')}
          onClose={() => setReopening(null)}
          actions={
            <>
              <Button variant="secondary" onPress={() => setReopening(null)}>
                {t('cancel')}
              </Button>
              <Button variant="primary" type="submit" loading={reopen.loading} disabled={!reason.trim()}>
                {t('reopenMonth')}
              </Button>
            </>
          }
        >
          <Form onSubmit={() => void attempt(t, () => reopen.run({ month: reopening, reason })).then((ok) => ok && setReopening(null))}>
            <TextField label={t('reason')} multiline value={reason} onChange={setReason} />
          </Form>
        </Dialog>
      )}
    </>
  )
}

/** HR closes, reopens and exports months per legal entity for payroll, and names the apps that read them (T3, T15). */
export function MonthsPage() {
  const { t } = useT()
  const { admin } = useTimeAdmin()
  const [picked, setMonth] = useState<string | null>(null)
  const [entity, setEntity] = useState('')
  const run = useAction(app, 'exportMonth')
  const listed = useReadAction<{ items: (LegalEntity & { timeZone: string })[] }>(app, 'legalEntityList', {}, { collections: ['settings'] })
  const entities = listed.data?.items ?? []
  const chosen = entity || entities[0]?.ref || ''
  const month = picked ?? monthBefore(today(entities.find((e) => e.ref === chosen)?.timeZone))
  const allow = useAction(app, 'allowMonthReader')
  const readers = useReadAction<{ items: ReaderApp[] }>(app, 'monthReaderApps', admin ? {} : null, { collections: ['connections'] })
  const offered = (readers.data?.items ?? []).filter((a) => a.asks || a.allowed)
  const { items: files } = useCollection(app, 'exports', { where: chosen ? { legalEntity: chosen } : {}, orderBy: { field: 'month', direction: 'desc' }, limit: 24 })
  return (
    <Page
      title={t('months')}
      subtitle={t('monthsHint')}
      icon="calendar"
      actions={
        admin && chosen ? (
          <Button variant="primary" icon="download" loading={run.loading} onPress={() => void attempt(t, () => run.run({ legalEntity: chosen, month }))}>
            {t('exportMonth')}
          </Button>
        ) : undefined
      }
    >
      <Stack gap="lg">
        <Stack direction="horizontal" gap="md" wrap>
          {entities.length > 1 && <Select label={t('legalEntity')} value={chosen} options={entities.map((e) => ({ value: e.ref, label: e.name }))} onChange={setEntity} />}
          <TextField label={t('csv_month')} value={month} placeholder="YYYY-MM" onChange={setMonth} />
        </Stack>
        <MonthTable people={null} month={month} admin={admin} />
        {files.length > 0 && (
          <Stack gap="sm">
            <Text weight="medium">{t('exports')}</Text>
            {files.map((x) => (x.file ? <FileLink key={x.id} file={x.file as FileRef} label={`${x.name ?? ''} ${x.month}`} /> : null))}
          </Stack>
        )}
        {admin && offered.length > 0 && (
          <Stack gap="sm">
            <Text weight="medium">{t('monthReaders')}</Text>
            <Text tone="muted">{t('monthReadersHint')}</Text>
            {offered.map((a) => (
              <Checkbox key={a.id} label={a.name} checked={a.allowed} onChange={(on) => void attempt(t, () => allow.run({ app: a.id, allowed: on }))} />
            ))}
          </Stack>
        )}
      </Stack>
    </Page>
  )
}
