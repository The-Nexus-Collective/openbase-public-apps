import { useMemo, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Card, EmptyState, Heading, Link, Page, Properties, Property, Skeleton, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { GuestForm, emptyGuest, guestErrors, type GuestErrors, type GuestInput } from '../components/guest-form'
import { SlotPicker } from '../components/slot-picker'
import { browserTimeZone, formatRange, minutesLabel, newRequestId, zoneName } from '../format'
import { errorKey, useT, type T } from '../i18n'
import type { BookAnswer, Location, PageAnswer, PublicBooking, PublicType } from '../types'

export function locationText(t: T, location: Location, place: string | null): string {
  if (location === 'video') return t('locationVideo')
  if (location === 'phone') return t('locationPhone')
  return place || t('locationPlace')
}

export const locationIcon = (location: Location) => (location === 'video' ? 'video' : location === 'phone' ? 'phone' : 'map-pin')

/** A host's booking pages, for a visitor who opened the short address. */
export function HostPage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const { data, error } = useReadAction<PageAnswer>(app, 'page', { handle: params.handle }, { collections: ['eventTypes', 'hosts'] })
  if (error) return <Page title={t('bookTitle')}><EmptyState title={t('pageGone')} icon="calendar" /></Page>
  if (!data) return <Page title={t('bookTitle')}><Skeleton variant="list" lines={3} /></Page>
  return (
    <Page title={data.host.name} subtitle={t('pickType')}>
      {data.types.length === 0 ? (
        <EmptyState title={t('noTypesPublic')} icon="calendar" />
      ) : (
        <Stack gap="sm">
          {data.types.map((type) => (
            <Card key={type.slug} padding="md" onPress={() => navigate(`/b/${data.host.handle}/${type.slug}`)} label={type.title}>
              <Stack gap="xs">
                <Text weight="semibold">{type.title}</Text>
                <Text size="sm" tone="muted">{`${minutesLabel(type.duration, locale)} · ${locationText(t, type.location, type.place)}`}</Text>
                {type.description ? <Text size="sm">{type.description}</Text> : null}
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
    </Page>
  )
}

type Step = 'time' | 'form' | 'done'

/** The public booking page: day, time, a few details, and the event is in the host's calendar. */
export function BookPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const { data, error } = useReadAction<PageAnswer>(app, 'page', { handle: params.handle, slug: params.slug }, { collections: ['eventTypes', 'hosts'] })
  const type = data?.types.find((x) => x.slug === params.slug)
  if (error || (data && !type)) return <Page title={t('bookTitle')}><EmptyState title={t('pageGone')} icon="calendar" /></Page>
  if (!data || !type) return <Page title={t('bookTitle')}><Skeleton lines={4} /></Page>
  return <BookFlow handle={data.host.handle} hostName={data.host.name} hostZone={data.host.timeZone} type={type} />
}

function BookFlow({ handle, hostName, hostZone, type }: { handle: string; hostName: string; hostZone: string; type: PublicType }) {
  const { t, locale } = useT()
  const guestZone = useMemo(() => browserTimeZone(hostZone), [hostZone])
  const requestId = useMemo(() => newRequestId(), [])
  const book = useAction(app, 'book')
  const [step, setStep] = useState<Step>('time')
  const [start, setStart] = useState<string | null>(null)
  const [guest, setGuest] = useState<GuestInput>(emptyGuest)
  const [errors, setErrors] = useState<GuestErrors>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [done, setDone] = useState<BookAnswer | null>(null)

  const end = start ? new Date(new Date(start).getTime() + type.duration * 60_000).toISOString() : null

  const submit = async () => {
    if (!start) return
    const found = guestErrors(guest, type.questions, type.location, t('required'))
    setErrors(found)
    if (Object.keys(found).length) return
    setFailure(null)
    try {
      const answer = (await book.run({
        handle,
        slug: type.slug,
        start,
        name: guest.name.trim(),
        email: guest.email.trim(),
        message: guest.message.trim() || undefined,
        phone: guest.phone.trim() || undefined,
        answers: guest.answers,
        timeZone: guestZone,
        locale,
        requestId,
      })) as BookAnswer
      setDone(answer)
      setStep('done')
    } catch (err) {
      const key = errorKey(err)
      setFailure(t(key))
      // A time someone else just took: back to the times, which now leave it out.
      if (key === 'errorSlotTaken') {
        setStart(null)
        setStep('time')
      }
    }
  }

  const summary = (
    <Card padding="md">
      <Stack gap="xs">
        <Text weight="semibold">{type.title}</Text>
        <Text size="sm" tone="muted">{`${hostName} · ${minutesLabel(type.duration, locale)} · ${locationText(t, type.location, type.place)}`}</Text>
        {start && end ? <Text size="sm">{formatRange(start, end, locale, guestZone)}</Text> : null}
      </Stack>
    </Card>
  )

  if (step === 'done' && done) return <Done answer={done} guestZone={guestZone} />

  return (
    <Page title={type.title} subtitle={hostName}>
      <Stack gap="lg">
        {type.description && step === 'time' ? <Text>{type.description}</Text> : null}
        {failure ? <Banner tone="danger">{failure}</Banner> : null}
        {step === 'time' ? (
          <SlotPicker
            handle={handle}
            slug={type.slug}
            guestZone={guestZone}
            selected={start}
            onPick={(s) => {
              setStart(s)
              setFailure(null)
              setStep('form')
            }}
          />
        ) : (
          <Stack gap="lg">
            {summary}
            <Stack direction="horizontal">
              <Button variant="ghost" size="sm" icon="arrow-left" onPress={() => setStep('time')}>{t('otherTime')}</Button>
            </Stack>
            <Heading level={3}>{t('yourDetails')}</Heading>
            <GuestForm value={guest} onChange={setGuest} questions={type.questions} location={type.location} errors={errors} />
            <Stack direction="horizontal">
              <Button variant="primary" loading={book.loading} onPress={() => void submit()}>{t('confirmBooking')}</Button>
            </Stack>
          </Stack>
        )}
      </Stack>
    </Page>
  )
}

function Done({ answer, guestZone }: { answer: BookAnswer; guestZone: string }) {
  const { t, locale } = useT()
  const b = answer.booking
  return (
    <Page title={t('bookedTitle')} subtitle={b.eventTitle}>
      <Stack gap="lg">
        <Banner tone="success" title={t('bookedTitle')}>{t('bookedText')}</Banner>
        <BookingCard booking={b} zone={guestZone} />
        <Stack direction="horizontal" gap="sm" wrap>
          <Link to={`/m/${answer.token}`}>{t('changeOrCancel')}</Link>
        </Stack>
        <Text size="sm" tone="muted">{t('shownIn', { zone: zoneName(guestZone, locale) })}</Text>
      </Stack>
    </Page>
  )
}

export function BookingCard({ booking: b, zone }: { booking: PublicBooking; zone: string }) {
  const { t, locale } = useT()
  const status = b.status === 'cancelled' ? <Badge tone="neutral">{t('statusCancelled')}</Badge> : <Badge tone="success">{t('statusConfirmed')}</Badge>
  return (
    <Card padding="lg">
      <Stack gap="md">
        <Stack direction="horizontal" justify="between" align="center" wrap>
          <Heading level={2}>{b.eventTitle}</Heading>
          {status}
        </Stack>
        <Properties>
          <Property label={t('when')} value={formatRange(b.start, b.end, locale, zone)} />
          <Property label={t('with')} value={b.hostName} />
          <Property label={t('where')} value={locationText(t, b.location, b.place)} />
        </Properties>
        {b.meetingUrl && b.status !== 'cancelled' ? (
          <Stack direction="horizontal">
            <Button variant="secondary" icon="video" href={b.meetingUrl}>{t('joinVideo')}</Button>
          </Stack>
        ) : null}
      </Stack>
    </Card>
  )
}
