import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Form, Heading, Progress, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { fill, useFormat, useStrings } from '../i18n'
import type { EventRow } from './event'
import { useGuests } from './guests'

type CheckInResult = {
  result: 'ok' | 'already' | 'not_found' | 'declined' | 'cancelled' | 'waitlisted'
  name: string | null
  seats: number | null
  ticket: string | null
  checkedInAt: string | null
  reservation: string | null
}

/** The entrance: type or scan a guest's code; a hardware scanner types it and presses Enter. */
export function CheckInView({ event }: { event: EventRow }) {
  const t = useStrings()
  const fmt = useFormat()
  const { data } = useGuests(event.id)
  const checkIn = useAction<CheckInResult>(app, 'checkIn')
  const undo = useAction(app, 'undoCheckIn')
  const [code, setCode] = useState('')
  const [last, setLast] = useState<CheckInResult | null>(null)

  const submit = async () => {
    const value = code.trim()
    if (!value) return
    const r = await checkIn.run({ event: event.id, code: value })
    setLast(r)
    setCode('')
  }

  const banner = (() => {
    if (!last) return null
    if (last.result === 'ok') return { tone: 'success' as const, title: fill(t.checkin.ok, { name: last.name ?? '' }) }
    if (last.result === 'already') return { tone: 'warning' as const, title: fill(t.checkin.already, { name: last.name ?? '', time: last.checkedInAt ? fmt.time(last.checkedInAt) : '' }) }
    if (last.result === 'declined') return { tone: 'danger' as const, title: t.team.declined }
    if (last.result === 'cancelled') return { tone: 'danger' as const, title: t.checkin.cancelled }
    if (last.result === 'waitlisted') return { tone: 'danger' as const, title: t.checkin.waitlisted }
    return { tone: 'danger' as const, title: t.checkin.notFound }
  })()

  const total = data?.totals.confirmed ?? 0
  const done = data?.totals.checkedIn ?? 0

  return (
    <Stack gap="lg">
      <Card padding="lg">
        <Form onSubmit={() => void submit()}>
          <Stack gap="md">
            <TextField label={t.checkin.code} description={t.checkin.hint} value={code} onChange={setCode} size="lg" autoFocus placeholder="K7PM-Q4XA" />
            <Stack direction="horizontal">
              <Button variant="primary" type="submit" icon="check" loading={checkIn.loading} disabled={!code.trim()}>
                {t.checkin.check}
              </Button>
            </Stack>
          </Stack>
        </Form>
      </Card>
      {banner ? (
        <Banner tone={banner.tone} title={banner.title}>
          <Stack direction="horizontal" gap="md" align="center" justify="between" wrap>
            {last?.seats ? <Text>{fill(t.checkin.seats, { n: last.seats, ticket: last.ticket ?? '' })}</Text> : <Text> </Text>}
            {last?.result === 'ok' && last.reservation ? (
              <Button
                size="sm"
                variant="ghost"
                onPress={() => {
                  const id = last.reservation
                  setLast(null)
                  if (id) void undo.run({ reservation: id })
                }}
              >
                {t.checkin.undo}
              </Button>
            ) : null}
          </Stack>
        </Banner>
      ) : null}
      <Stack gap="xs">
        <Heading level={3}>{fill(t.checkin.progress, { done, total })}</Heading>
        <Progress value={done} max={Math.max(1, total)} />
      </Stack>
    </Stack>
  )
}
