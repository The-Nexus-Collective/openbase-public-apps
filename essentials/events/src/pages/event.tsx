import { useState } from 'react'
import type { RecordOf } from '@openbase/app-sdk'
import { useCollection, useMe } from '@openbase/app-sdk/react'
import { Button, EmptyState, Page } from '@openbase/app-sdk/ui'
import app, { events } from '../../openbase.app'
import { useFormat, useStrings } from '../i18n'
import { registrationMode } from '../../shared/rsvp'
import { publicEventUrl } from '../../shared/settings'
import { CheckInView } from './checkin'
import { DesignView } from './design'
import { DetailsView, useTickets } from './details'
import { GuestsView } from './guests'
import { RegistrationView } from './RegistrationView'
import { TeamView } from './team'

export type EventRow = RecordOf<typeof events>

/** The organizers' list of events, the one home shows, so opening an event reads it from there and stays live. */
export const EVENTS_QUERY = { orderBy: { field: 'startsAt', direction: 'asc' as const }, limit: 500 }

type View = 'registration' | 'team' | 'design' | 'details' | 'guests' | 'checkin'

function Share({ event }: { event: EventRow }) {
  const t = useStrings()
  const { items, loading } = useCollection(app, 'settings', { where: { scope: 'site' }, limit: 1 })
  if (loading) return null
  const url = publicEventUrl(items[0]?.siteUrl, document.baseURI, event.slug)
  return (
    <>
      <Button variant="secondary" icon="external" href={url}>
        {t.design.openPage}
      </Button>
      <Button variant="secondary" icon="copy" copy={url}>
        {t.design.copyLink}
      </Button>
    </>
  )
}

export function EventPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const fmt = useFormat()
  const me = useMe(app)
  const [selected, setView] = useState<View | null>(null)
  const teams = useCollection(app, 'eventTeams', { where: { event: params.id! }, limit: 1 })
  const team = teams.items[0]
  const organizer = !!me.access && (me.access.isAdmin || me.access.roles.includes('organizer'))
  const manage = organizer || !!team?.managers?.includes(me.user?.id ?? '')
  const allowed = manage || !!team?.viewers?.includes(me.user?.id ?? '')
  const requested = organizer ? (selected ?? 'design') : manage && (selected === 'details' || selected === 'checkin') ? selected : 'guests'
  const { items: data, loading } = useCollection(app, 'events', EVENTS_QUERY)
  const row = data.find((e) => e.id === params.id)
  const tickets = useTickets(params.id!)
  const event = row && { ...row, registrationMode: registrationMode(row, tickets.items) }
  const ticketed = event?.registrationMode === 'ticket'
  const view = requested === 'checkin' && !ticketed ? 'guests' : requested
  if (!event || !allowed)
    return <Page title={t.titles.event}>{loading || teams.loading || !me.access ? null : <EmptyState title={t.team.denied} icon="calendar" />}</Page>
  return (
    <Page
      title={event.title}
      subtitle={[fmt.date(event.startsAt, event.timeZone), event.venue].filter(Boolean).join(' · ')}
      width={view === 'design' || view === 'guests' ? 'full' : 'default'}
      breadcrumbs={[{ label: t.titles.events, path: '/' }, { label: event.title }]}
      actions={
        organizer && (
          <>
            {event.published && <Share event={event} />}
            {view !== 'team' && (
              <Button variant="secondary" icon="users" onPress={() => setView('team')}>
                {t.team.title}
              </Button>
            )}
          </>
        )
      }
      icon="calendar"
      views={[
        ...(organizer ? [{ value: 'design', label: t.views.design, icon: 'layout' as const }] : []),
        ...(manage ? [{ value: 'details', label: t.views.details, icon: 'settings' as const }] : []),
        ...(organizer ? [{ value: 'registration', label: t.registration.title, icon: 'list' as const }] : []),
        { value: 'guests', label: t.views.guests, icon: 'users' },
        ...(manage && ticketed ? [{ value: 'checkin', label: t.views.checkin, icon: 'check' as const }] : []),
        ...(organizer ? [{ value: 'team', label: t.team.title, icon: 'users' as const }] : []),
      ]}
      view={view}
      onViewChange={(v) => setView(v as View)}
    >
      {view === 'design' ? <DesignView event={event} /> : null}
      {view === 'details' ? <DetailsView event={event} tickets={tickets} /> : null}
      {view === 'registration' ? <RegistrationView key={event.id} event={event} /> : null}
      {view === 'guests' ? <GuestsView key={event.id + event.registrationMode} event={event} manage={manage} organizer={organizer} /> : null}
      {view === 'team' ? <TeamView key={event.id} event={event.id} team={team} /> : null}
      {view === 'checkin' ? <CheckInView event={event} /> : null}
    </Page>
  )
}
