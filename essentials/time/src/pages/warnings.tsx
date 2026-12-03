import { useCollection } from '@openbase/app-sdk/react'
import { Stack, Text } from '@openbase/app-sdk/ui'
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
  const deducted = items.filter((d) => (d.deductedMinutes ?? 0) > 0)
  if (!rows.length && !deducted.length) return null
  return (
    <Stack gap="sm">
      <Text weight="medium">{t('warningsTitle')}</Text>
      {rows.length > 0 && (
        <Table
          columns={[
            ...(showPerson ? [{ key: 'person', label: t('person'), type: 'person' as const }] : []),
            { key: 'date', label: t('day'), width: 'sm' },
            { key: 'hours', label: t('worked'), type: 'number', width: 'sm' },
            { key: 'warning', label: t('warning') },
          ]}
          rows={rows}
        />
      )}
      {deducted.map((d) => (
        <Text key={d.id} tone="muted">
          {t('breakDeducted', { day: formatDate(d.date, locale), minutes: String(d.deductedMinutes ?? 0) })}
        </Text>
      ))}
    </Stack>
  )
}
