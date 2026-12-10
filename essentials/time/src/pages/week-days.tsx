import { useReadAction } from '@openbase/app-sdk/react'
import { Section } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { addDays } from '../../shared/time'
import { formatDate, useT } from '../i18n'
import { Table } from '../table'

type DayView = { date: string; target: number | null; worked: number; absent: number; premiums: Record<string, number>; warnings: number }

/** The week day by day: target, worked, time off and premium hours (§12, §15, §19), on the web and the phone. */
export function WeekDays({ from, person }: { from: string; person?: string }) {
  const { t, locale } = useT()
  const read = useReadAction<{ days: DayView[] }>(app, 'timesheetDays', { ...(person ? { person } : {}), from, to: addDays(from, 6) }, { collections: ['days', 'entries'] })
  const n = (v: number | null) => (v === null ? '' : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(v))
  const days = read.data?.days ?? []
  if (!days.length) return null
  return (
    <Section title={t('dayByDay')} description={t('dayByDayHint')}>
    <Table
      columns={[
        { key: 'date', label: t('day') },
        { key: 'target', label: t('csv_target'), type: 'number', width: 'sm' },
        { key: 'worked', label: t('worked'), type: 'number', width: 'sm' },
        { key: 'absent', label: t('csv_absent'), type: 'number', width: 'sm' },
        { key: 'premiums', label: t('premiums') },
      ]}
      rows={days.map((d) => ({
        id: d.date,
        date: formatDate(d.date, locale),
        target: n(d.target),
        worked: n(d.worked),
        absent: d.absent ? n(d.absent) : '',
        premiums: Object.entries(d.premiums)
          .map(([k, h]) => `${t(`window_${k.replace(/-/g, '_')}` as 'premiums')} ${n(h)}`)
          .join(' · '),
      }))}
    />
    </Section>
  )
}
