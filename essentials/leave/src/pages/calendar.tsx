import { useState } from 'react'
import { useCollection, usePeople } from '@openbase/app-sdk/react'
import { EmptyState, Page, Timeline } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { addDays, addMonths, firstOfMonth, lastOfMonth } from '../../rules/core/dates'
import { typeName, useAccess, useT } from '../i18n'

/**
 * Who is away (L11): every member sees that someone is away, a half day, and the types HR shows; the manager
 * and HR see the type, every sickness only as sick. What a reader may not see comes masked from the platform.
 */
export function CalendarPage() {
  const { t } = useT()
  const { me } = useAccess()
  const [range] = useState(() => {
    const today = new Date().toISOString().slice(0, 10)
    return { from: addDays(firstOfMonth(today), -7), to: lastOfMonth(addMonths(today, 2)) }
  })
  const { items, loading } = useCollection(app, 'absences', {
    where: { state: { in: ['requested', 'approved'] }, startDate: { lte: range.to }, endDate: { gte: range.from } },
    orderBy: { field: 'startDate', direction: 'asc' },
    limit: 500,
  })
  const { name } = usePeople(app, { ids: [...new Set(items.map((a) => a.person))] })
  if (!me) return <Page title={t('calendar')} icon="calendar" />
  const rows = items.map((a) => {
    const label = typeName(t, a.healthType || a.type || a.shownAs || null)
    const half = a.half && a.half !== 'none' ? ` · ${t('halfDay')}` : ''
    return {
      id: a.id,
      title: name(a.person) || '',
      caption: `${label}${half}`,
      person: a.person,
      start: a.startDate,
      end: a.endDate,
      tone: a.state === 'requested' ? ('warning' as const) : a.away === 'no' ? ('info' as const) : ('success' as const),
      group: name(a.person) || a.person,
    }
  })
  return (
    <Page title={t('calendar')} icon="calendar" width="wide">
      {rows.length || loading ? (
        <Timeline rows={rows} from={range.from} to={range.to} label={t('calendar')} scale="month" />
      ) : (
        <EmptyState icon="calendar" title={t('noAbsences')} />
      )}
    </Page>
  )
}
