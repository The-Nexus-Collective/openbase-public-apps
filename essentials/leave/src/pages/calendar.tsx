import { useMemo, useState } from 'react'
import { useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import type { Colour } from '../../shared/catalog'
import { teamsUnder, teamTree, type Team } from '../../shared/teams'
import { localDay } from '../../shared/day'
import { EmptyState, Page, Select, Stack, Timeline } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { addDays, addMonths, firstOfMonth, lastOfMonth } from '../../rules/core/dates'
import { NoPeople, usePeopleReady } from '../help'
import { typeName, useAccess, useT, useZones } from '../i18n'

/**
 * Who is away (L11): every member sees that someone is away, a half day, and the types HR shows; the manager
 * and HR see the type, every sickness only as sick. What a reader may not see comes masked from the platform.
 * A department or team of HR Core narrows it to the people of that team and the teams below it.
 */
export function CalendarPage() {
  const { t, locale } = useT()
  const { me, reports, hr } = useAccess()
  const [show, setShow] = useState('all')
  const [department, setDepartment] = useState('all')
  const today = localDay(useZones().mine)
  const range = useMemo(() => ({ from: addDays(firstOfMonth(today), -7), to: lastOfMonth(addMonths(today, 2)) }), [today])
  const { items, loading } = useCollection(app, 'absences', {
    where: { state: { in: ['requested', 'approved'] }, startDate: { lte: range.to }, endDate: { gte: range.from } },
    orderBy: { field: 'startDate', direction: 'asc' },
    limit: 500,
  })
  const { name } = usePeople(app, { ids: [...new Set(items.map((a) => a.person))] })
  const types = useCollection(app, 'types', { limit: 200 })
  const colourOf = new Map(types.items.filter((x) => x.color).map((x) => [x.key, x.color as Colour]))
  const teams = useReadAction<{ teams: Team[] }>(app, 'teams', {}, { collections: [] }).data?.teams ?? []
  // Nobody away is the usual empty calendar; for HR, an empty HR Core is the likelier reason, and it says so.
  const hrCoreEmpty = usePeopleReady(hr && !loading && items.length === 0) === false
  if (!me) return <Page title={t('calendar')} icon="users" />
  const collator = new Intl.Collator(locale, { sensitivity: 'base' })
  const people = [...new Set(items.map((a) => a.person))].sort((x, y) => collator.compare(name(x) || x, name(y) || y))
  const under = department === 'all' ? null : teamsUnder(teams, department)
  const shown = items
    .filter((a) => show === 'all' || (show === 'team' ? a.person === me || reports.includes(a.person) : a.person === show))
    .filter((a) => !under || (!!a.team && under.has(a.team)))
  const order = new Map(people.map((p, i) => [p, i]))
  const rows = [...shown].sort((x, y) => (order.get(x.person) ?? 0) - (order.get(y.person) ?? 0) || x.startDate.localeCompare(y.startDate)).map((a) => {
    const label = typeName(t, a.healthType || a.type || a.shownAs || null)
    const half = a.half && a.half !== 'none' ? ` · ${t('halfDay')}` : ''
    return {
      id: a.id,
      // The person's name heads their group; each row is one absence, by what it is.
      title: `${label}${half}`,
      person: a.person,
      start: a.startDate,
      end: a.endDate,
      tone: a.state === 'requested' ? ('warning' as const) : a.away === 'no' ? ('info' as const) : ('success' as const),
      // HR's colour for the type the reader sees; a request keeps its warning tone.
      ...(a.state === 'approved' && colourOf.get(a.type || a.shownAs || '') ? { tint: colourOf.get(a.type || a.shownAs || '') } : {}),
      group: name(a.person) || a.person,
    }
  })
  return (
    <Page title={t('calendar')} subtitle={t('calendarHint')} icon="users" width="wide">
      <Stack direction="horizontal" gap="sm" wrap>
        <Select
          label={t('teamFilter')}
          value={show}
          options={[
            { value: 'all', label: t('everyone') },
            ...(reports.length ? [{ value: 'team', label: t('team') }] : []),
            ...people.map((p) => ({ value: p, label: name(p) || p })),
          ]}
          onChange={setShow}
        />
        {teams.length ? (
          <Select
            label={t('department')}
            value={department}
            options={[
              { value: 'all', label: t('allDepartments') },
              ...teamTree(teams, collator.compare).map(({ team, path }) => ({ value: team.ref, label: path.join(' › ') })),
            ]}
            onChange={setDepartment}
          />
        ) : null}
      </Stack>
      {rows.length || loading ? (
        <Timeline rows={rows} from={range.from} to={range.to} label={t('calendar')} scale="month" />
      ) : hrCoreEmpty ? (
        <NoPeople />
      ) : (
        <EmptyState icon="calendar" title={t('nobodyAway')} description={t('nobodyAwayHint')} />
      )}
    </Page>
  )
}
