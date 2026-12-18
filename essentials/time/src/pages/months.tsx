import { useState } from 'react'
import { useAction, useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, EmptyState, FileLink, Page, Section, Select, Stack, notify } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { today } from '../../shared/day'
import { monthBefore } from '../../shared/time'
import type { LegalEntity } from '../../shared/hr'
import { attempt, monthName, useAccess, useT } from '../i18n'
import { Confirm } from '../confirm'
import { Help, NoPeople, usePeopleReady } from '../help'
import { useHours } from './account'
import { Table } from '../table'

const NOBODY = '00000000-0000-4000-8000-000000000000'

type Totals = { target: number | null; worked: number; overtime: number; balance: number | null; paidOut: number; warnings: number }
type Step = { kind: 'close' | 'reopen'; id: string; person: string; month: string }

/** The months a person picks from: the last two years, newest first, by name. */
export function monthOptions(current: string, locale: string): { value: string; label: string }[] {
  const out: string[] = []
  let m = current
  for (let i = 0; i < 24; i++) {
    out.push(m)
    m = monthBefore(`${m}-01`)
  }
  return out.map((value) => ({ value, label: monthName(value, locale) }))
}

/** Close or reopen one person's month: says what happens before it does. Reopening needs a reason. */
function MonthStep({ step, onClose }: { step: Step; onClose: () => void }) {
  const { t, locale } = useT()
  const close = useAction(app, 'closeMonth')
  const reopen = useAction(app, 'reopenMonth')
  const name = usePeople(app, { ids: [step.person] }).name(step.person)
  const vars = { name, month: monthName(step.month, locale) }
  if (step.kind === 'close')
    return (
      <Confirm
        title={t('closeMonthTitle', vars)}
        text={t('closeMonthText')}
        action={t('closeMonth')}
        loading={close.loading}
        onConfirm={() => attempt(t, () => close.run({ month: step.id }))}
        onClose={onClose}
      />
    )
  return (
    <Confirm
      title={t('reopenMonthTitle', vars)}
      text={t('reopenMonthText')}
      action={t('reopenMonth')}
      note={{ label: 'reason', hint: 'reopenReasonHint' }}
      noteRequired
      loading={reopen.loading}
      onConfirm={(reason) => attempt(t, () => reopen.run({ month: step.id, reason }))}
      onClose={onClose}
    />
  )
}

/** A month's totals per person: HR's view with close and reopen (T3, T15); a manager's of their reports (T18). */
export function MonthTable({ people, month, legalEntity, manage }: { people: string[] | null; month: string; legalEntity?: string; manage: boolean }) {
  const { t } = useT()
  const hours = useHours()
  const [step, setStep] = useState<Step | null>(null)
  const { items, loading } = useCollection(app, 'months', {
    where: { month, ...(legalEntity ? { legalEntity } : {}), ...(people === null ? {} : { person: { in: people.length ? people.slice(0, 50) : [NOBODY] } }) },
    limit: 500,
  })
  // HR's list of everyone is empty until HR Core has people; a manager's list of reports never asks.
  const hrCoreEmpty = usePeopleReady(people === null && !loading && items.length === 0) === false
  if (!items.length) return loading ? null : hrCoreEmpty ? <NoPeople /> : <EmptyState icon="calendar" title={t('noMonths')} description={t('noMonthsHint')} />
  const num = (v: number | null | undefined) => (v === null || v === undefined ? '' : hours(v))
  // An open month is counted when it closes: lists read no person's days (Till, OPEN-274); one person's month by month shows it up to today.
  const open = '–'
  return (
    <>
      <Table
        columns={[
          { key: 'person', label: t('person'), type: 'person' },
          { key: 'state', label: t('state'), type: 'badge', width: 'sm', tones: { [t('monthClosed')]: 'success' } },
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
          return { id: m.id, person: m.person, state: m.state === 'closed' ? t('monthClosed') : t('monthOpen'), target: tot ? num(tot.target) : open, worked: tot ? num(tot.worked) : open, overtime: tot ? num(tot.overtime) : open, balance: tot ? num(tot.balance) : open, warnings: tot ? String(tot.warnings) : open, drift: Object.entries(drift).map(([k, v]) => t('driftLine', { what: t(`csv_${k}` as 'csv_target'), closed: num(v.closed), now: num(v.now) })).join('; ') }
        })}
        rowActions={manage ? [{ id: 'close', label: t('closeMonth'), icon: 'lock' }, { id: 'reopen', label: t('reopenMonth'), icon: 'unlock' }] : []}
        onRowAction={(detail) => {
          const m = items.find((x) => x.id === detail.rowId)
          if (!m) return
          // One action list for every row (OPEN-267 #19): a step that does not fit the month says why instead of failing.
          if (detail.actionId === 'close' && m.state === 'closed') return void notify({ message: t('closedAlready'), tone: 'neutral' })
          if (detail.actionId === 'reopen' && m.state !== 'closed') return void notify({ message: t('openAlready'), tone: 'neutral' })
          if (detail.actionId === 'close' || detail.actionId === 'reopen') setStep({ kind: detail.actionId, id: m.id, person: m.person, month: m.month })
        }}
      />
      {step && <MonthStep step={step} onClose={() => setStep(null)} />}
    </>
  )
}

/** HR closes, reopens and exports months per legal entity for payroll (T3, T15); the apps that read them are named under Settings. */
export function MonthsPage() {
  const { t, locale } = useT()
  const { payroll, scoped, scopes, loading } = useAccess()
  const [picked, setMonth] = useState<string | null>(null)
  const [entity, setEntity] = useState('')
  const run = useAction(app, 'exportMonth')
  const listed = useReadAction<{ items: (LegalEntity & { timeZone: string })[] }>(app, 'legalEntityList', {}, { collections: ['settings'] })
  const entities = listed.data?.items ?? []
  // HR for some legal entities starts on their own; everyone else on the first.
  const chosen = entity || entities.find((e) => scopes.includes(e.ref))?.ref || entities[0]?.ref || ''
  const now = today(entities.find((e) => e.ref === chosen)?.timeZone).slice(0, 7)
  const month = picked ?? monthBefore(`${now}-01`)
  const { items: files } = useCollection(app, 'exports', { where: { kind: 'month', ...(chosen ? { legalEntity: chosen } : {}) }, orderBy: { field: 'month', direction: 'desc' }, limit: 24 })
  if (!loading && !payroll && !scoped)
    return (
      <Page title={t('months')} icon="calendar">
        <EmptyState icon="lock" title={t('hrOnly')} description={t('hrOnlyHint')} />
      </Page>
    )
  return (
    <Page
      title={t('months')}
      subtitle={t('monthsHint')}
      icon="calendar"
      actions={
        <Stack direction="horizontal" wrap gap="sm">
          <Help label="helpWhen" texts={['when_months']} />
          {payroll && chosen && (
            <Button variant="primary" icon="download" loading={run.loading} onPress={() => void attempt(t, () => run.run({ legalEntity: chosen, month }))}>
              {t('exportMonth')}
            </Button>
          )}
        </Stack>
      }
    >
      <Stack gap="lg">
        <Stack direction="horizontal" gap="md" wrap>
          {entities.length > 1 && <Select label={t('legalEntity')} value={chosen} options={entities.map((e) => ({ value: e.ref, label: e.name }))} onChange={setEntity} />}
          <Select label={t('csv_month')} value={month} options={monthOptions(now, locale)} onChange={setMonth} />
        </Stack>
        <Section title={t('monthPeople')} description={t('monthPeopleHint')}>
          <MonthTable people={null} month={month} legalEntity={chosen || undefined} manage={payroll} />
        </Section>
        {files.length > 0 && (
          <Section title={t('exports')} description={t('exportsHint')}>
            <Stack gap="sm">
              {files.map((x) => (x.file ? <FileLink key={x.id} file={x.file as FileRef} label={t('exportOf', { entity: x.name ?? '', month: x.month ? monthName(x.month, locale) : '' })} /> : null))}
            </Stack>
          </Section>
        )}
      </Stack>
    </Page>
  )
}
