import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Card, Dialog, EmptyState, Heading, Link, Page, Properties, Property, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { formatRange, publicStrings } from '../../shared/strings'

type Lookup = {
  reservation: { name: string; seats: number; status: 'confirmed' | 'waitlisted' | 'declined' | 'cancelled'; code: string | null; ticket: string | null; checkedIn: boolean; locale: string }
  event: { title: string; slug: string; startsAt: string; endsAt: string | null; timeZone: string | null; venue: string | null; address: string | null; language: string; past: boolean }
}

/** A guest's own reservation, opened from the link in their mail: see it, or cancel it. */
export function ManagePage({ params }: { params: Record<string, string> }) {
  const { data, error, refresh } = useReadAction<Lookup>(app, 'lookup', { token: params.token }, { collections: ['reservations'] })
  const cancel = useAction(app, 'cancel')
  const [asking, setAsking] = useState(false)
  const [done, setDone] = useState(false)
  const s = publicStrings(data?.reservation.locale ?? data?.event.language)

  if (error) return <Page title={s.manageTitle}><EmptyState title={s.notFound} icon="ticket" /></Page>
  if (!data) return <Page title={s.manageTitle} />
  const { reservation: r, event: e } = data
  const status = { declined: s.declinedTitle, confirmed: s.statusConfirmed, waitlisted: s.statusWaitlisted, cancelled: s.statusCancelled }[r.status]
  const tone = r.status === 'confirmed' ? 'success' : r.status === 'waitlisted' ? 'warning' : 'neutral'
  const where = [e.venue, e.address].filter(Boolean).join(', ')

  const confirmCancel = async () => {
    setAsking(false)
    await cancel.run({ token: params.token })
    setDone(true)
    void refresh()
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
              <Property label={s.when} value={formatRange(e.startsAt, e.endsAt, e.language, e.timeZone)} />
              {where ? <Property label={s.where} value={where} /> : null}
              {r.ticket ? <Property label={s.ticket} value={r.ticket} /> : null}
              <Property label={s.seats} value={String(r.seats)} />
              {r.code ? <Property label={s.code} value={r.code} /> : null}
            </Properties>
            {r.code && r.status === 'confirmed' ? <Text tone="muted">{s.showCode}</Text> : null}
          </Stack>
        </Card>
        <Stack direction="horizontal" gap="sm" wrap>
          <Link to={`/e/${e.slug}`}>{e.title}</Link>
        </Stack>
        {r.status !== 'cancelled' && r.status !== 'declined' && !r.checkedIn && !e.past ? (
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
            <Button variant="danger" onPress={() => void confirmCancel()}>
              {s.cancel}
            </Button>
          </>
        }
      />
    </Page>
  )
}
