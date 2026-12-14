import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Canvas, Card, Dialog, EmptyState, Heading, Link, Page, Properties, Property, Stack, Text, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { formatRange, publicStrings } from '../../shared/strings'

type Lookup = {
  reservation: {
    name: string
    seats: number
    status: 'confirmed' | 'waitlisted' | 'declined' | 'cancelled'
    code: string | null
    ticket: string | null
    checkedIn: boolean
    locale: string
  }
  event: {
    title: string
    slug: string
    startsAt: string
    endsAt: string | null
    timeZone: string | null
    venue: string | null
    address: string | null
    language: string
    past: boolean
  }
}

export function calendarLink(event: Lookup['event']) {
  const utc = (ms: number) =>
    new Date(ms)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}Z$/, 'Z')
  const start = Date.parse(event.startsAt)
  const end = event.endsAt ? Date.parse(event.endsAt) : start + 3600000
  const query = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: utc(start) + '/' + utc(end),
    location: [event.venue, event.address].filter(Boolean).join(', '),
  })
  return 'https://calendar.google.com/calendar/render?' + query.toString()
}

/** A guest's own reservation, opened from the link in their mail: see it, or cancel it. */
export function ManagePage({ params }: { params: Record<string, string> }) {
  const { data, error, refresh } = useReadAction<Lookup>(app, 'lookup', { token: params.token }, { collections: ['reservations'] })
  const cancel = useAction(app, 'cancel')
  const [asking, setAsking] = useState(false)
  const [done, setDone] = useState(false)
  const s = publicStrings(data?.reservation.locale ?? data?.event.language)

  if (error)
    return (
      <Page title={s.manageTitle}>
        <EmptyState title={s.notFound} icon="ticket" />
      </Page>
    )
  if (!data) return <Page title={s.manageTitle} />
  const { reservation: r, event: e } = data
  const status = { declined: s.declinedTitle, confirmed: s.statusConfirmed, waitlisted: s.statusWaitlisted, cancelled: s.statusCancelled }[r.status]
  const tone = r.status === 'confirmed' ? 'success' : r.status === 'waitlisted' ? 'warning' : 'neutral'
  const where = [e.venue, e.address].filter(Boolean).join(', ')

  const confirmCancel = async () => {
    setAsking(false)
    await cancel.run({ token: params.token })
    setDone(true)
    void Promise.resolve(refresh()).catch(() => notify(s.errorGeneric))
  }

  return (
    <Page title={e.title} subtitle={s.manageTitle}>
      <Stack gap="lg">
        {done ? <Banner tone="success">{s.cancelled}</Banner> : null}
        <Card padding="lg">
          <Stack gap="md">
            <Stack direction="horizontal" justify="between" align="center" wrap>
              <Heading level={2}>{r.name}</Heading>
              <Badge tone={tone}>{r.checkedIn ? s.checkedIn : status}</Badge>
            </Stack>
            <Properties>
              <Property label={s.when} value={formatRange(e.startsAt, e.endsAt, r.locale, e.timeZone)} />
              {where ? <Property label={s.where} value={where} /> : null}
              {r.ticket ? <Property label={s.ticket} value={r.ticket} /> : null}
              <Property label={s.seats} value={String(r.seats)} />
              {r.code ? <Property label={s.code} value={r.code} /> : null}
            </Properties>
            {!done && !e.past && r.status === 'confirmed' ? (
              <>
                {r.code && <>
                  <Canvas entry="pass" label={s.admissionCode} bare height={192} props={{ code: r.code, label: s.admissionCode }} />
                  <Text tone="muted">{s.showCode}</Text>
                </>}
                <Stack direction="horizontal" wrap gap="sm">
                  {r.code && <Button variant="secondary" icon="copy" copy={r.code}>{s.copyCode}</Button>}
                  <Button variant="secondary" icon="calendar" href={calendarLink(e)}>
                    {s.calendar}
                  </Button>
                </Stack>
              </>
            ) : null}
          </Stack>
        </Card>
        <Stack direction="horizontal" gap="sm" wrap>
          <Link to={`/e/${e.slug}`}>{e.title}</Link>
        </Stack>
        {!done && r.status !== 'cancelled' && r.status !== 'declined' && !r.checkedIn && !e.past ? (
          <Stack direction="horizontal">
            <Button variant="danger" loading={cancel.loading} onPress={() => setAsking(true)}>
              {s.cancel}
            </Button>
          </Stack>
        ) : null}
      </Stack>
      <Dialog
        open={asking}
        title={s.cancel}
        description={s.cancelConfirm}
        size="sm"
        onClose={() => setAsking(false)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setAsking(false)}>
              {s.keep}
            </Button>
            <Button variant="danger" onPress={() => void confirmCancel().catch(() => notify(s.errorGeneric))}>
              {s.cancel}
            </Button>
          </>
        }
      />
    </Page>
  )
}
