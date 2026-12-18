import { useState } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import { Button, EmptyState, Page, Section, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { addDays, monthBefore, workedMinutes } from '../../shared/time'
import { useToday } from '../day'
import { formatDate, formatHours, formatTime, useAccess, useT, weekStart } from '../i18n'
import { WeekWarnings } from './warnings'
import { WeeksToDecide } from './weeks'
import { Balances } from './account'
import { MonthTable } from './months'
import { Table } from '../table'
import { Help, NoPeople, usePeopleReady } from '../help'

/** Matches no record: a manager without reports sees nothing. */
const NOBODY = '00000000-0000-4000-8000-000000000000'

/**
 * The days and totals of one's reports (T18); HR sees everyone. No live
 * presence: a running clock shows only where the legal entity allows it,
 * which the platform decides through the clock's readers.
 */
export function TeamPage() {
  const { t, locale } = useT()
  const { admin, scoped, reports: all } = useAccess()
  // HR of the whole company and HR for some legal entities see everyone they may read; managers their reports.
  const everyone = admin || scoped
  const reports = all.slice(0, 50)
  const day = useToday('company')
  const [picked, setWeek] = useState<string | null>(null)
  const week = picked ?? weekStart(day)
  const { items, loading } = useCollection(app, 'entries', {
    where: { ...(everyone ? {} : { person: { in: reports.length ? reports : [NOBODY] } }), workday: { gte: week, lte: addDays(week, 6) }, state: { in: ['confirmed', 'pending'] } },
    orderBy: { field: 'start', direction: 'asc' },
    limit: 500,
  })
  const { items: clocks } = useCollection(app, 'clocks', { limit: 200 })
  const totals = new Map<string, number>()
  for (const e of items) totals.set(e.person, (totals.get(e.person) ?? 0) + workedMinutes(e))
  const live = clocks.filter((c) => everyone || reports.includes(c.person))
  // A week without time is usual; for HR, an empty HR Core is the likelier reason, and the page says so.
  const hrCoreEmpty = usePeopleReady(everyone && !loading && items.length === 0) === false
  if (hrCoreEmpty)
    return (
      <Page title={t('team')} subtitle={t('teamHint')} icon="users" actions={<Help label="helpWhen" texts={['when_team']} />}>
        <NoPeople />
      </Page>
    )
  // The workspace says who reports to whom (its teams and managers): without that a manager sees nobody here, and nobody's week reaches them.
  if (!everyone && !reports.length)
    return (
      <Page title={t('team')} subtitle={t('teamHint')} icon="users" actions={<Help label="helpWhen" texts={['when_team']} />}>
        <EmptyState icon="users" title={t('noReports')} description={t('noReportsHint')} />
      </Page>
    )
  return (
    <Page title={t('team')} subtitle={t('teamHint')} icon="users" actions={<Help label="helpWhen" texts={['when_team']} />}>
      <Stack gap="lg">
        <Stack direction="horizontal" gap="sm" align="center">
          <Button variant="secondary" icon="chevron-left" label={t('previousWeek')} onPress={() => setWeek(addDays(week, -7))} />
          <Text weight="medium">{t('weekOf', { day: formatDate(week, locale) })}</Text>
          <Button variant="secondary" icon="chevron-right" label={t('nextWeek')} onPress={() => setWeek(addDays(week, 7))} />
        </Stack>
        <WeeksToDecide people={everyone ? null : reports} />
        {reports.length > 0 && (
          <Section title={t('teamAccounts')} description={t('teamAccountsHint')}>
            <Balances people={reports} />
          </Section>
        )}
        {reports.length > 0 && (
          <Section title={t('lastMonth')} description={t('lastMonthHint')}>
            <MonthTable people={reports} month={monthBefore(day)} manage={false} />
          </Section>
        )}
        <WeekWarnings people={everyone ? null : reports} from={week} to={addDays(week, 6)} showPerson />
        <Section title={t('teamWeek')} description={t('teamWeekHint')}>
        {totals.size ? (
          <Table
            columns={[
              { key: 'person', label: t('person'), type: 'person' },
              { key: 'worked', label: t('worked'), type: 'number', width: 'sm' },
            ]}
            rows={[...totals.entries()].map(([person, minutes]) => ({ id: person, person, worked: formatHours(minutes, locale) }))}
          />
        ) : (
          <EmptyState icon="users" title={t('noTeamEntries')} description={everyone ? t('noTeamEntriesHrHint') : t('noTeamEntriesHint')} />
        )}
        </Section>
        {items.length > 0 && (
          <Section title={t('entriesTitle')} description={t('teamEntriesHint')}>
          <Table
            columns={[
              { key: 'person', label: t('person'), type: 'person' },
              { key: 'workday', label: t('day') },
              { key: 'start', label: t('start'), width: 'sm' },
              { key: 'end', label: t('end'), width: 'sm' },
              { key: 'worked', label: t('worked'), type: 'number', width: 'sm' },
              { key: 'state', label: t('state'), type: 'badge', width: 'sm', tones: { [t('state_pending')]: 'warning' } },
            ]}
            rows={items.map((e) => ({
              id: e.id,
              person: e.person,
              workday: formatDate(e.workday, locale),
              start: formatTime(e.start, locale),
              end: formatTime(e.end, locale),
              worked: formatHours(workedMinutes(e), locale),
              state: t(`state_${e.state}`),
            }))}
          />
          </Section>
        )}
        {live.length > 0 && (
          <Section title={t('clockedInNow')} description={t('clockedInNowHint')}>
            <Table
              columns={[
                { key: 'person', label: t('person'), type: 'person' },
                { key: 'start', label: t('since'), width: 'sm' },
              ]}
              rows={live.map((c) => ({ id: c.id, person: c.person, start: formatTime(c.start, locale) }))}
            />
          </Section>
        )}
      </Stack>
    </Page>
  )
}
