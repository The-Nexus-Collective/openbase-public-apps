import { useCollection } from '@openbase/app-sdk/react'
import { Section } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { findingsOf, findingText, formatDate, formatHours, useT } from '../i18n'
import { Table } from '../table'

const NOBODY = '00000000-0000-4000-8000-000000000000'

/** The warnings of the country rules on workdays of a week: the person's own, or a manager's reports. Never blocks anything. */
export function WeekWarnings({ people, from, to, showPerson }: { people: string[] | null; from: string; to: string; showPerson: boolean }) {
  const { t, locale } = useT()
  const { items } = useCollection(app, 'days', { where: { ...(people === null ? {} : { person: { in: people.length ? people.slice(0, 50) : [NOBODY] } }), date: { gte: from, lte: to }, warnings: { gte: 1 } }, orderBy: { field: 'date', direction: 'asc' }, limit: 300 })
  const rows = items.flatMap((d) =>
    [...findingsOf(d.findings), ...findingsOf(d.hrFindings)].map((f, i) => ({
      id: `${d.id}:${i}`,
      person: d.person,
      date: formatDate(d.date, locale),
      hours: formatHours(d.workedMinutes ?? 0, locale),
      warning: findingText(t, f, locale),
    })),
  )
  // A break the system added is one more line of the same table, not a list of its own.
  for (const d of items.filter((x) => (x.deductedMinutes ?? 0) > 0))
    rows.push({ id: `${d.id}:break`, person: d.person, date: formatDate(d.date, locale), hours: formatHours(d.workedMinutes ?? 0, locale), warning: t('breakAdded', { minutes: String(d.deductedMinutes ?? 0) }) })
  if (!rows.length) return null
  const order = new Map(items.map((d, i) => [d.id, i]))
  rows.sort((a, b) => (order.get(a.id.split(':')[0]!) ?? 0) - (order.get(b.id.split(':')[0]!) ?? 0))
  return (
    <Section title={t('warningsTitle')} description={t('warningsHint')}>
        <Table
          columns={[
            ...(showPerson ? [{ key: 'person', label: t('person'), type: 'person' as const }] : []),
            { key: 'date', label: t('day') },
            { key: 'hours', label: t('worked'), type: 'number', width: 'sm' },
            { key: 'warning', label: t('warning') },
          ]}
          rows={rows}
        />
    </Section>
  )
}
