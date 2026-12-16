import { useEffect, useMemo, useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Dialog, EmptyState, List, ListItem, Page, Section, Skeleton, Stack, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { formatRange, minutesLabel } from '../format'
import { attempt, useT } from '../i18n'
import { locationIcon, locationText } from './book'
import type { Location } from '../types'

type Host = { id: string; owner: string; handle: string; name: string | null; timeZone: string | null; calendar: string | null; active: boolean | null }
type EventType = { id: string; host: string; title: string; slug: string; duration: number; location: Location; place: string | null; active: boolean | null }
type Booking = { id: string; eventType: string; start: string; end: string; guestName: string; guestEmail: string; status: 'pending' | 'confirmed' | 'cancelled'; guestTimeZone: string | null }

export function useMyHost(): { host: Host | null; loading: boolean } {
  const { user } = useMe(app)
  const { items, loading } = useCollection(app, 'hosts', { where: { owner: user?.id ?? '' }, limit: 1 })
  return { host: (items[0] as Host | undefined) ?? null, loading: loading || !user }
}

let savingAddress = false

/**
 * The public address links are built on. Mails need it on the server, so the
 * first admin who opens the live app records the address the app runs at.
 * `saved` says whether mails carry manage links yet.
 */
export function usePublicAddress(): { url: string | null; saved: boolean } {
  const { env, access } = useMe(app)
  const { data, loading } = useReadAction<{ url: string | null }>(app, 'publicAddress', {}, { collections: ['settings'] })
  const settings = useCollection(app, 'settings', { where: { scope: 'site' }, limit: 1 })
  const own = env === 'live' && typeof location !== 'undefined' && location.protocol === 'https:' ? location.origin : null
  const missing = !loading && !!data && !data.url
  const current = settings.items[0]
  useEffect(() => {
    if (!missing || !own || !access?.isAdmin || settings.loading || savingAddress) return
    savingAddress = true
    const write = current ? settings.update(current.id, { siteUrl: own }) : settings.insert({ scope: 'site', siteUrl: own })
    write.catch(() => undefined).finally(() => { savingAddress = false })
  }, [missing, own, access?.isAdmin, settings.loading, current, settings])
  return { url: data?.url ?? own, saved: !!data?.url }
}

/** The public address a link is built on, e.g. https://termine.firma.de. */
export function usePublicBase(): string | null {
  return usePublicAddress().url
}

/** A member's booking pages and the bookings that are coming up. */
export function HomePage() {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const { host, loading } = useMyHost()
  const address = usePublicAddress()
  const base = address.url
  const types = useCollection(app, 'eventTypes', { where: { host: host?.id ?? '' }, orderBy: { field: 'title', direction: 'asc' }, limit: 100 })
  const now = useMemo(() => new Date().toISOString(), [])
  const bookings = useCollection(app, 'bookings', { where: { host: host?.id ?? '', end: { gte: now }, status: 'confirmed' }, orderBy: { field: 'start', direction: 'asc' }, limit: 100 })
  const cancelBooking = useAction(app, 'cancelBooking')
  const [cancelling, setCancelling] = useState<Booking | null>(null)
  const [reason, setReason] = useState('')

  if (loading) return <Page title={t('appName')}><Skeleton variant="list" lines={4} /></Page>
  if (!host)
    return (
      <Page title={t('appName')}>
        <Stack gap="lg">
          <EmptyState title={t('welcomeTitle')} description={t('welcomeText')} icon="calendar" />
          <Stack direction="horizontal" justify="center">
            <Button variant="primary" onPress={() => navigate('/setup')}>{t('setUp')}</Button>
          </Stack>
        </Stack>
      </Page>
    )

  const typeById = new Map((types.items as EventType[]).map((x) => [x.id, x]))
  const linkOf = (slug: string) => (base ? `${base.replace(/\/$/, '')}/b/${host.handle}/${slug}` : null)

  const confirmCancel = async () => {
    const b = cancelling
    setCancelling(null)
    if (!b) return
    await attempt(t, () => cancelBooking.run({ booking: b.id, ...(reason.trim() ? { reason: reason.trim() } : {}) }))
    setReason('')
  }

  return (
    <Page
      title={t('appName')}
      actions={
        <Stack direction="horizontal" gap="sm">
          <Button variant="secondary" icon="settings" onPress={() => navigate('/setup')}>{t('setup')}</Button>
          <Button variant="primary" icon="add" onPress={() => navigate('/types/new')}>{t('newType')}</Button>
        </Stack>
      }
    >
      <Stack gap="xl">
        {!host.calendar ? (
          <EmptyState title={t('noCalendarTitle')} description={t('noCalendarText')} icon="calendar" />
        ) : null}
        {host.calendar && !address.saved ? <Banner tone="info">{t('addressMissing')}</Banner> : null}
        <Section title={t('yourPages')}>
          {types.loading ? (
            <Skeleton variant="list" lines={2} />
          ) : types.items.length === 0 ? (
            <Text tone="muted">{t('noTypes')}</Text>
          ) : (
            <List>
              {(types.items as EventType[]).map((x) => {
                const link = linkOf(x.slug)
                const path = `/types/${x.id}`
                const edit = () => navigate(path)
                return (
                  <ListItem
                    key={x.id}
                    title={x.title}
                    subtitle={`${minutesLabel(x.duration, locale)} · ${locationText(t, x.location, x.place)}`}
                    icon={locationIcon(x.location)}
                    quiet={!x.active}
                    path={path}
                    onPress={edit}
                    actions={
                      <Stack direction="horizontal" gap="xs" align="center">
                        {!x.active ? <Badge tone="neutral">{t('off')}</Badge> : null}
                        <Button variant="ghost" size="sm" icon="edit" label={t('editType', { title: x.title })} onPress={edit} />
                        {link && x.active ? <Button variant="ghost" size="sm" icon="copy" label={t('copyLink')} copy={link} /> : null}
                      </Stack>
                    }
                  />
                )
              })}
            </List>
          )}
        </Section>
        <Section title={t('upcoming')}>
          {bookings.loading ? (
            <Skeleton variant="list" lines={3} />
          ) : bookings.items.length === 0 ? (
            <Text tone="muted">{t('noBookings')}</Text>
          ) : (
            <List>
              {(bookings.items as Booking[]).map((b) => (
                <ListItem
                  key={b.id}
                  title={b.guestName}
                  subtitle={formatRange(b.start, b.end, locale, host.timeZone ?? 'UTC')}
                  meta={typeById.get(b.eventType)?.title}
                  avatar={{ name: b.guestName }}
                  menu={[{ id: 'cancel', label: t('cancelBooking'), icon: 'x', tone: 'danger' }]}
                  onMenuSelect={() => setCancelling(b)}
                />
              ))}
            </List>
          )}
        </Section>
      </Stack>
      <Dialog
        open={cancelling !== null}
        title={t('cancelBooking')}
        description={cancelling ? t('hostCancelConfirm', { name: cancelling.guestName }) : undefined}
        size="sm"
        onClose={() => setCancelling(null)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setCancelling(null)}>{t('keepBooking')}</Button>
            <Button variant="danger" loading={cancelBooking.loading} onPress={() => void confirmCancel()}>{t('cancelBooking')}</Button>
          </>
        }
      >
        <TextField label={t('cancelReasonHost')} multiline value={reason} onChange={setReason} />
      </Dialog>
    </Page>
  )
}
