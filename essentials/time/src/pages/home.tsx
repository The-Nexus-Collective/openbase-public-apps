import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, EmptyState, FileLink, Heading, Page, Section, Stack, Stat, Text, notify } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { addDays, workedMinutes } from '../../shared/time'
import { useToday } from '../day'
import { attempt, deviceZone, formatDate, formatHours, formatTime, useAccess, useT, weekStart } from '../i18n'
import { NoPeople, usePeopleReady } from '../help'
import { EntryDialog, type Editable } from './entry-dialog'
import { WeekWarnings } from './warnings'
import { Balances } from './account'
import { WeekDays } from './week-days'
import { Table } from '../table'
import { AboutButton } from './about'
import { Confirm } from '../confirm'


/** The clock (T2); without one in the person's policy it says how they record instead of offering a button that is refused (Till, OPEN-274). */
export function ClockCard({ me, clock }: { me: string; clock: boolean }) {
  const { t, locale } = useT()
  const clockIn = useAction(app, 'clockIn')
  const clockOut = useAction(app, 'clockOut')
  const { items } = useCollection(app, 'clocks', { where: { person: me }, limit: 1 })
  const running = items[0]
  if (!clock && !running)
    return (
      <Card padding="lg">
        <Stack gap="xs">
          <Heading level={3}>{t('noClock')}</Heading>
          <Text tone="muted">{t('noClockHint')}</Text>
        </Stack>
      </Card>
    )
  return (
    <Card padding="lg">
      <Stack direction="horizontal" align="center" justify="between" wrap>
        <Stack gap="xs">
          <Heading level={3}>{running ? t('clockedInSince', { time: formatTime(running.start, locale) }) : t('notClockedIn')}</Heading>
          <Text tone="muted">{running ? t('clockRunningHint') : t('clockHint')}</Text>
        </Stack>
        {running ? (
          <Button variant="primary" icon="stop" loading={clockOut.loading} onPress={() => void attempt(t, () => clockOut.run({}), locale)}>
            {t('clockOut')}
          </Button>
        ) : (
          <Button variant="primary" icon="play" loading={clockIn.loading} onPress={() => void attempt(t, () => clockIn.run({ timeZone: deviceZone() }))}>
            {t('clockIn')}
          </Button>
        )}
      </Stack>
    </Card>
  )
}

export function HomePage({ about = false }: { about?: boolean; params?: Record<string, string> }) {
  const { t, locale } = useT()
  const { user } = useMe(app)
  const me = user?.id ?? null
  const day = useToday('mine')
  const [picked, setWeek] = useState<string | null>(null)
  const week = picked ?? weekStart(day)
  const [editing, setEditing] = useState<Editable | 'new' | null>(null)
  const [withdrawing, setWithdrawing] = useState<string | null>(null)
  const withdraw = useAction(app, 'withdrawEntry')
  const exportSheet = useAction(app, 'exportTimesheet')
  const collect = useAction(app, 'collectPdf')
  const employed = useReadAction<{ items: { clock?: boolean }[] }>(app, 'myEmployments', me ? {} : null, { collections: ['settings', 'policies', 'assignments'] })
  const jobs = employed.data?.items ?? []
  const { hr } = useAccess()
  // Only HR without an employment of their own asks: HR Core may have nobody yet, and then that is the first step.
  const hrCoreEmpty = usePeopleReady(hr && employed.data?.items.length === 0) === false
  // The clock shows unless every running employment's policy has none.
  const clock = !jobs.length || jobs.some((j) => j.clock !== false)
  const { items: sheets } = useCollection(app, 'exports', { ...(me ? { where: { person: me } } : {}), orderBy: { field: 'createdAt', direction: 'desc' }, limit: 3 })
  const { items } = useCollection(app, 'entries', {
    ...(me ? { where: { person: me, workday: { gte: week, lte: addDays(week, 6) } } } : {}),
    orderBy: { field: 'start', direction: 'asc' },
    limit: 200,
  })
  if (!me) return <Page title={t('myTime')} icon="clock" />
  const counting = items.filter((e) => e.state === 'confirmed' || e.state === 'pending')
  const total = counting.reduce((sum, e) => sum + workedMinutes(e), 0)
  const pending = items.filter((e) => e.state === 'pending').length
  const rows = items.map((e) => ({
    id: e.id,
    workday: formatDate(e.workday, locale),
    start: formatTime(e.start, locale),
    end: formatTime(e.end, locale),
    breakMinutes: String(e.breakMinutes ?? 0),
    worked: formatHours(workedMinutes(e), locale),
    state: t(`state_${e.state}`),
    note: e.note ?? '',
  }))
  return (
    <Page
      title={t('myTime')}
      icon="clock"
      actions={
        <Stack direction="horizontal" wrap gap="sm">
          <AboutButton initiallyOpen={about} />
          <Button variant="secondary" icon="download" loading={exportSheet.loading} onPress={() => void attempt(t, () => exportSheet.run({ from: week, to: addDays(week, 6), pdf: true }))}>
            {t('exportTimesheet')}
          </Button>
          <Button variant="secondary" icon="add" onPress={() => setEditing('new')}>
            {t('addEntry')}
          </Button>
        </Stack>
      }
    >
      <Stack gap="lg">
        {hrCoreEmpty ? (
          <NoPeople />
        ) : (
          employed.data &&
          employed.data.items.length === 0 && (
            <Banner tone="info" title={t('noEmployment')}>
              {t('noEmploymentHint')}
            </Banner>
          )
        )}
        <ClockCard me={me} clock={clock} />
        <Stack direction="horizontal" align="center" justify="between" wrap>
          <Stack direction="horizontal" gap="sm" align="center">
            <Button variant="secondary" icon="chevron-left" label={t('previousWeek')} onPress={() => setWeek(addDays(week, -7))} />
            <Text weight="medium">{t('weekOf', { day: formatDate(week, locale) })}</Text>
            <Button variant="secondary" icon="chevron-right" label={t('nextWeek')} onPress={() => setWeek(addDays(week, 7))} />
          </Stack>
          <Stack direction="horizontal" wrap gap="md">
            <Stat label={t('workedThisWeek')} value={formatHours(total, locale)} />
            <Balances people={null} />
          </Stack>
        </Stack>
        <WeekWarnings people={[me]} from={week} to={addDays(week, 6)} showPerson={false} />
        {sheets.map((x) => (
          <Stack key={x.id} direction="horizontal" gap="sm" align="center" wrap>
            {x.file && <FileLink file={x.file as FileRef} label={`${t('exportTimesheet')} ${formatDate(x.from, locale)} – ${formatDate(x.to, locale)} (CSV)`} />}
            {x.pdf ? (
              <FileLink file={x.pdf as FileRef} label="PDF" />
            ) : x.pdfJob ? (
              <Button variant="secondary" size="sm" onPress={() => void attempt(t, () => collect.run({ id: x.id }))}>
                {t('getPdf')}
              </Button>
            ) : null}
          </Stack>
        ))}
        <WeekDays from={week} />
        {pending > 0 && <Banner tone="info" title={t('pendingTitle', { count: pending })}>{t('pendingHint')}</Banner>}
        <Section title={t('entriesTitle')} description={t('entriesHint')}>
          {rows.length ? (
            <Table
              columns={[
                { key: 'workday', label: t('day') },
                { key: 'start', label: t('start'), width: 'sm' },
                { key: 'end', label: t('end'), width: 'sm' },
                { key: 'breakMinutes', label: t('breakMinutes'), type: 'number', width: 'sm' },
                { key: 'worked', label: t('worked'), type: 'number', width: 'sm' },
                { key: 'state', label: t('state'), type: 'badge', width: 'sm', tones: { [t('state_pending')]: 'warning', [t('state_withdrawn')]: 'neutral', [t('state_rejected')]: 'danger' } },
                { key: 'note', label: t('note') },
              ]}
              rows={rows}
              rowActions={[
                { id: 'edit', label: t('edit'), icon: 'edit' },
                { id: 'withdraw', label: t('withdraw'), icon: 'x', tone: 'danger' },
              ]}
              onRowAction={(detail) => {
                const e = items.find((x) => x.id === detail.rowId)
                if (!e) return
                // One action list for every row (OPEN-267 #19): a withdrawn or rejected entry says what to do instead.
                if (e.state !== 'confirmed' && e.state !== 'pending') return void notify({ message: t('entryGone'), tone: 'neutral' })
                if (detail.actionId === 'edit') setEditing({ id: e.id, start: e.start, end: e.end, breakMinutes: e.breakMinutes ?? 0, note: e.note ?? null })
                if (detail.actionId === 'withdraw') setWithdrawing(e.id)
              }}
            />
          ) : (
            <EmptyState icon="clock" title={t('noEntries')} description={t('noEntriesHint')} />
          )}
        </Section>
      </Stack>
      {editing && <EntryDialog entry={editing === 'new' ? null : editing} day={day} onClose={() => setEditing(null)} />}
      {withdrawing && (
        <Confirm
          title={t('withdrawTitle')}
          text={t('withdrawText')}
          action={t('withdraw')}
          tone="danger"
          note={{ label: 'reason', hint: 'withdrawReasonHint' }}
          loading={withdraw.loading}
          onConfirm={(reason) => attempt(t, () => withdraw.run({ id: withdrawing, ...(reason ? { reason } : {}) }))}
          onClose={() => setWithdrawing(null)}
        />
      )}
    </Page>
  )
}
