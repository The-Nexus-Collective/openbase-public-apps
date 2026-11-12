import { useState } from 'react'
import type { RecordOf } from '@openbase/app-sdk'
import { useCollection } from '@openbase/app-sdk/react'
import { EmptyState, Page } from '@openbase/app-sdk/ui'
import app, { events } from '../../openbase.app'
import { useFormat, useStrings } from '../i18n'
import { CheckInView } from './checkin'
import { DesignView } from './design'
import { DetailsView } from './details'
import { GuestsView } from './guests'

export type EventRow = RecordOf<typeof events>

/** The organizers' list of events, the one home shows, so opening an event reads it from there and stays live. */
export const EVENTS_QUERY = { orderBy: { field: 'startsAt', direction: 'asc' as const }, limit: 500 }

type View = 'design' | 'details' | 'guests' | 'checkin'

export function EventPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const fmt = useFormat()
  const [view, setView] = useState<View>('design')
  const { items: data, loading } = useCollection(app, 'events', EVENTS_QUERY)
  const event = data.find((e) => e.id === params.id)
  if (!event) return <Page title={t.titles.event}>{loading ? null : <EmptyState title={t.common.error} icon="calendar" />}</Page>
  return (
    <Page
      title={event.title}
      subtitle={[fmt.date(event.startsAt, event.timeZone), event.venue].filter(Boolean).join(' · ')}
      width="full"
      icon="calendar"
      views={[
        { value: 'design', label: t.views.design, icon: 'layout' },
        { value: 'details', label: t.views.details, icon: 'settings' },
        { value: 'guests', label: t.views.guests, icon: 'users' },
        { value: 'checkin', label: t.views.checkin, icon: 'check' },
      ]}
      view={view}
      onViewChange={(v) => setView(v as View)}
    >
      {view === 'design' ? <DesignView event={event} /> : null}
      {view === 'details' ? <DetailsView event={event} /> : null}
      {view === 'guests' ? <GuestsView event={event} /> : null}
      {view === 'checkin' ? <CheckInView event={event} /> : null}
    </Page>
  )
}
