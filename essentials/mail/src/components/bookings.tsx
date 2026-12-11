import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Card, Disclosure, Divider, Grid, Heading, Icon, Link, List, ListItem, Menu, Stack, Text, notify, type MenuEntry } from '@openbase/app-sdk/ui'
import appDef from '../../openbase.app'
import { useSettings } from '../mail'
import type { BookingItem, BookingKind, Bookings } from '../../shared/mail'
import type { T } from '../i18n'

type Target = { mailbox: string; uid: number }

const LEGS: BookingKind[] = ['flight', 'train', 'bus', 'boat']
const KIND_KEY = { flight: 'kindFlight', train: 'kindTrain', bus: 'kindBus', boat: 'kindBoat', hotel: 'kindHotel', car: 'kindCar', restaurant: 'kindRestaurant', event: 'kindEvent' } as const
const KIND_ICON: Record<BookingKind, string> = { flight: 'globe', train: 'globe', bus: 'globe', boat: 'globe', hotel: 'pin', car: 'pin', restaurant: 'pin', event: 'calendar' }

/** Legs of one booking that follow each other within a day form one journey, like outbound and return. */
function journeys(items: BookingItem[]): BookingItem[][] {
  const out: BookingItem[][] = []
  for (const item of items) {
    const last = out[out.length - 1]
    const prev = last?.[last.length - 1]
    const joins =
      prev &&
      LEGS.includes(item.kind) &&
      LEGS.includes(prev.kind) &&
      (prev.confirmation ?? '') === (item.confirmation ?? '') &&
      Date.parse(item.start) - Date.parse(prev.end ?? prev.start) < 24 * 3_600_000 &&
      (!prev.to?.code || !item.from?.code || prev.to.code === item.from.code)
    if (joins) last!.push(item)
    else out.push([item])
  }
  return out
}

function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''))
}

/** The time as written for the place it happens; without it, in the reader's zone. */
function clockOf(local: string | null, instant: string, locale: string): string {
  if (local) return local.slice(11, 16)
  return new Date(instant).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
}

function dayOf(local: string | null, instant: string, locale: string): string {
  const d = local ? new Date(`${local.slice(0, 10)}T12:00:00Z`) : new Date(instant)
  return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', ...(local ? { timeZone: 'UTC' } : {}) })
}

function dateOnly(day: string, locale: string): string {
  return new Date(`${day.slice(0, 10)}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}

function span(first: BookingItem, last: BookingItem, locale: string): string {
  if (first.allDay) {
    const end = last.end ?? last.start
    return end.slice(0, 10) !== first.start.slice(0, 10) ? `${dateOnly(first.start, locale)} – ${dateOnly(end, locale)}` : dateOnly(first.start, locale)
  }
  const from = `${dayOf(first.startLocal, first.start, locale)} · ${clockOf(first.startLocal, first.start, locale)}`
  const endAt = last.end ?? null
  if (!endAt) return from
  const endDay = dayOf(last.endLocal, endAt, locale)
  const sameDay = endDay === dayOf(first.startLocal, first.start, locale)
  return `${from} – ${sameDay ? '' : `${endDay} · `}${clockOf(last.endLocal, endAt, locale)}`
}

function duration(first: BookingItem, last: BookingItem, t: T['t']): string | null {
  if (!last.end) return null
  const min = Math.round((Date.parse(last.end) - Date.parse(first.start)) / 60_000)
  if (min <= 0) return null
  return min < 60 ? fill(t('minutesOnly'), { m: min }) : fill(t('hoursMinutes'), { h: Math.floor(min / 60), m: min % 60 })
}

function nights(item: BookingItem, t: T['t']): string | null {
  if (!item.end) return null
  const n = Math.round((Date.parse(item.end.slice(0, 10)) - Date.parse(item.start.slice(0, 10))) / 86_400_000)
  return n > 0 ? (n === 1 ? t('nights1') : fill(t('nights'), { n })) : null
}

function journeyTitle(legs: BookingItem[]): string {
  const first = legs[0]!
  const last = legs[legs.length - 1]!
  if (LEGS.includes(first.kind) && first.from && last.to) return `${first.from.city ?? first.from.name} – ${last.to.city ?? last.to.name}`
  return first.title
}

function Endpoint({ code, name, time, align }: { code: string | null; name: string; time: string; align: 'start' | 'end' }) {
  return (
    <Stack gap="none" align={align}>
      <Text size="xl" weight="semibold" numeric>{code ?? name}</Text>
      <Text size="sm" tone="muted" numeric>{code ? `${time} · ${name}` : time}</Text>
    </Stack>
  )
}

function Hero({ legs, i18n }: { legs: BookingItem[]; i18n: T }) {
  const { t, locale } = i18n
  const first = legs[0]!
  const last = legs[legs.length - 1]!
  const stops = legs.slice(0, -1).map((l) => l.to?.code ?? l.to?.city ?? l.to?.name).filter(Boolean)
  const length = duration(first, last, t)
  const via = stops.length === 0 ? (first.kind === 'flight' ? t('direct') : null) : `${stops.length === 1 ? t('oneStop') : fill(t('stops'), { n: stops.length })} · ${stops.join(', ')}`
  return (
    <Stack direction="horizontal" align="center" justify="between" gap="sm">
      <Endpoint code={first.from?.code ?? null} name={first.from?.city ?? first.from?.name ?? ''} time={clockOf(first.startLocal, first.start, locale)} align="start" />
      <Stack gap="none" align="center" grow>
        <Icon name={KIND_ICON[first.kind]} tone="primary" />
        {length ? <Text size="sm" numeric>{length}</Text> : null}
        {via ? <Text size="xs" tone="muted">{via}</Text> : null}
      </Stack>
      <Endpoint code={last.to?.code ?? null} name={last.to?.city ?? last.to?.name ?? ''} time={last.end ? clockOf(last.endLocal, last.end, locale) : ''} align="end" />
    </Stack>
  )
}

function Stay({ item, i18n }: { item: BookingItem; i18n: T }) {
  const { t, locale } = i18n
  const car = item.kind === 'car'
  const side = (label: string, local: string | null, instant: string, align: 'start' | 'end') => (
    <Stack gap="none" align={align}>
      <Text size="xs" tone="muted">{label}</Text>
      <Text size="lg" weight="semibold">{dayOf(local, instant, locale)}</Text>
      {item.allDay ? null : <Text size="sm" tone="muted" numeric>{clockOf(local, instant, locale)}</Text>}
    </Stack>
  )
  return (
    <Stack direction="horizontal" align="center" justify="between" gap="sm">
      {side(car ? t('pickUp') : t('checkIn'), item.startLocal, item.start, 'start')}
      <Icon name={KIND_ICON[item.kind]} tone="primary" />
      {item.end ? side(car ? t('dropOff') : t('checkOut'), item.endLocal, item.end, 'end') : <Stack gap="none" />}
    </Stack>
  )
}

function Facts({ legs, i18n }: { legs: BookingItem[]; i18n: T }) {
  const { t } = i18n
  const first = legs[0]!
  const numbers = [...new Set(legs.map((l) => l.number).filter(Boolean))].join(' · ')
  const seats = [...new Set(legs.map((l) => l.seat).filter(Boolean))].join(', ')
  const facts: { label: string; value: string; icon: string }[] = []
  if (first.confirmation) facts.push({ label: t('confirmationNo'), value: first.confirmation, icon: 'hash' })
  if (first.provider || numbers) facts.push({ label: first.provider ?? t(KIND_KEY[first.kind]), value: numbers || t(KIND_KEY[first.kind]), icon: KIND_ICON[first.kind] })
  if (!LEGS.includes(first.kind) && first.place?.address) facts.push({ label: t('addressLabel'), value: first.place.address, icon: 'pin' })
  if (first.kind === 'car' && first.from) facts.push({ label: t('pickUp'), value: first.from.name, icon: 'pin' })
  if (first.kind === 'car' && first.to && first.to.name !== first.from?.name) facts.push({ label: t('dropOff'), value: first.to.name, icon: 'pin' })
  if (seats) facts.push({ label: t('seatNo'), value: seats, icon: 'user' })
  if (first.travellers.length) facts.push({ label: t('travellersLabel'), value: first.travellers.join(', '), icon: 'users' })
  if (!facts.length) return null
  return (
    <Grid columns={2} gap="md">
      {facts.map((f) => (
        <Stack key={f.label + f.value} direction="horizontal" gap="sm" align="start">
          <Icon name={f.icon} tone="muted" />
          <Stack gap="none">
            <Text size="sm" weight="medium">{f.label}</Text>
            <Text size="sm" tone="muted">{f.value}</Text>
          </Stack>
        </Stack>
      ))}
    </Grid>
  )
}

function Legs({ legs, i18n }: { legs: BookingItem[]; i18n: T }) {
  const { locale } = i18n
  if (legs.length < 2) return null
  return (
    <List>
      {legs.map((l) => (
        <ListItem
          key={l.key}
          icon={KIND_ICON[l.kind]}
          title={`${l.from?.code ?? l.from?.name ?? ''} → ${l.to?.code ?? l.to?.name ?? ''}${l.number ? ` · ${l.number}` : ''}`}
          subtitle={span(l, l, locale)}
          meta={l.seat ?? undefined}
        />
      ))}
    </List>
  )
}

function useCalendarActions(target: Target, i18n: T, refresh: () => Promise<unknown> | void) {
  const add = useAction(appDef, 'addBooking')
  const remove = useAction(appDef, 'removeBooking')
  const [busy, setBusy] = useState<string | null>(null)
  async function put(group: string, legs: BookingItem[]) {
    setBusy(group)
    try {
      for (const l of legs) await add.run({ mailbox: target.mailbox, uid: target.uid, key: l.key, locale: i18n.lang })
      await refresh()
      void notify({ message: i18n.t('addedToCalendar'), tone: 'success' })
    } catch (err) {
      void notify({ message: `${i18n.t('error')}: ${err instanceof Error ? err.message : String(err)}`, tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }
  async function take(group: string, legs: BookingItem[]) {
    setBusy(group)
    try {
      for (const l of legs) await remove.run({ key: l.key })
      await refresh()
      void notify({ message: i18n.t('removedFromCalendar') })
    } catch (err) {
      void notify({ message: `${i18n.t('error')}: ${err instanceof Error ? err.message : String(err)}`, tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }
  return { put, take, busy }
}

function CalendarButton({ group, legs, calendar, actions, i18n, size }: { group: string; legs: BookingItem[]; calendar: string | null; actions: ReturnType<typeof useCalendarActions>; i18n: T; size?: 'sm' }) {
  const { t } = i18n
  if (!calendar) return null
  const cancelled = legs.every((l) => l.cancelled)
  const all = legs.every((l) => l.inCalendar)
  const any = legs.some((l) => l.inCalendar)
  if (cancelled)
    return any ? (
      <Button size={size} variant="secondary" icon="trash" loading={actions.busy === group} onPress={() => void actions.take(group, legs.filter((l) => l.inCalendar))}>
        {t('removeFromCalendar')}
      </Button>
    ) : null
  if (all) {
    const items: MenuEntry[] = [{ id: 'remove', label: t('removeFromCalendar'), icon: 'trash', tone: 'danger' }]
    return (
      <Menu icon="check" variant="secondary" size={size} align="start" label={t('inCalendar')} items={items} onSelect={() => void actions.take(group, legs)} />
    )
  }
  return (
    <Button size={size} variant={size ? 'secondary' : 'primary'} icon="calendar" loading={actions.busy === group} onPress={() => void actions.put(group, legs.filter((l) => !l.inCalendar))}>
      {t('addToCalendar')}
    </Button>
  )
}

function Header({ legs, i18n }: { legs: BookingItem[]; i18n: T }) {
  const { t, locale } = i18n
  const first = legs[0]!
  const last = legs[legs.length - 1]!
  const stay = first.kind === 'hotel' ? nights(first, t) : null
  return (
    <Stack gap="none">
      <Stack direction="horizontal" gap="sm" align="center" wrap>
        <Heading level={2}>{journeyTitle(legs)}</Heading>
        {legs.every((l) => l.cancelled) ? <Badge tone="danger">{t('cancelledBooking')}</Badge> : null}
      </Stack>
      <Text size="sm" tone="muted">{(first.kind === 'hotel' || first.kind === 'car' ? [first.place?.city ?? first.from?.city ?? first.from?.name, stay] : [span(first, last, locale), stay]).filter(Boolean).join(' · ')}</Text>
    </Stack>
  )
}

/** Asks once whether AI may read the mail the person opens; either answer is kept in their settings. */
function AskAi({ i18n, answered }: { i18n: T; answered: () => Promise<void> }) {
  const { t } = i18n
  const { save } = useSettings()
  const [busy, setBusy] = useState(false)

  async function answer(aiBookings: boolean) {
    setBusy(true)
    try {
      await save({ aiBookings })
      await answered()
    } catch (err) {
      void notify({ message: `${t('error')}: ${err instanceof Error ? err.message : String(err)}`, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card padding="md">
      <Stack gap="sm">
        <Heading level={3}>{t('aiAskTitle')}</Heading>
        <Text size="sm">{t('aiAskText')}</Text>
        <Stack direction="horizontal" gap="sm">
          <Button variant="primary" size="sm" disabled={busy} onPress={() => void answer(true)}>
            {t('aiAllow')}
          </Button>
          <Button variant="secondary" size="sm" disabled={busy} onPress={() => void answer(false)}>
            {t('aiNotNow')}
          </Button>
        </Stack>
      </Stack>
    </Card>
  )
}

export function BookingCard({ target, i18n }: { target: Target; i18n: T }) {
  const { t } = i18n
  const r = useReadAction<Bookings>(appDef, 'bookings', { mailbox: target.mailbox, uid: target.uid }, { collections: ['bookings', 'settings'] })
  const hide = useAction(appDef, 'hideBookings')
  const actions = useCalendarActions(target, i18n, r.refresh)
  const data = r.data
  if (data?.ask) return <AskAi i18n={i18n} answered={r.refresh} />
  if (!data || !data.items.length) return null

  async function setHidden(hidden: boolean) {
    try {
      await hide.run({ mailbox: target.mailbox, uid: target.uid, hidden })
      await r.refresh()
      if (hidden) {
        const choice = await notify({ message: t('bookingHidden'), action: t('undo') })
        if (choice === 'action') await setHidden(false)
      }
    } catch (err) {
      void notify({ message: `${t('error')}: ${err instanceof Error ? err.message : String(err)}`, tone: 'danger' })
    }
  }

  if (data.hidden)
    return (
      <Stack direction="horizontal">
        <Button variant="ghost" size="sm" icon="eye" onPress={() => void setHidden(false)}>
          {t('showBookings')}
        </Button>
      </Stack>
    )

  const groups = journeys(data.items)
  const [main, ...rest] = groups
  const manage = data.items.find((i) => i.manageUrl)?.manageUrl ?? null
  const transport = LEGS.includes(main![0]!.kind)

  return (
    <Card padding="md">
      <Stack gap="md">
        <Header legs={main!} i18n={i18n} />
        {transport ? <Hero legs={main!} i18n={i18n} /> : main![0]!.kind === 'hotel' || main![0]!.kind === 'car' ? <Stay item={main![0]!} i18n={i18n} /> : null}
        <Facts legs={main!} i18n={i18n} />
        <Legs legs={main!} i18n={i18n} />
        <Stack direction="horizontal" gap="md" align="center" wrap>
          <CalendarButton group="main" legs={rest.length ? data.items : main!} calendar={data.calendar} actions={actions} i18n={i18n} />
          {manage ? <Link href={manage}>{t('manageBooking')}</Link> : null}
        </Stack>
        {rest.length ? (
          <Stack gap="none">
            <Divider />
            {rest.map((legs, i) => (
              <Disclosure key={legs[0]!.key} title={journeyTitle(legs)} description={span(legs[0]!, legs[legs.length - 1]!, i18n.locale)}>
                <Stack gap="md">
                  {LEGS.includes(legs[0]!.kind) ? <Hero legs={legs} i18n={i18n} /> : null}
                  <Facts legs={legs} i18n={i18n} />
                  <Legs legs={legs} i18n={i18n} />
                  <Stack direction="horizontal">
                    <CalendarButton group={`rest-${i}`} legs={legs} calendar={data.calendar} actions={actions} i18n={i18n} size="sm" />
                  </Stack>
                </Stack>
              </Disclosure>
            ))}
          </Stack>
        ) : null}
        <Divider />
        <Stack direction="horizontal" justify="between" align="center">
          <Text size="xs" tone="muted">{data.source === 'ai' ? t('recognisedAi') : t('recognised')}</Text>
          <Button variant="ghost" size="sm" icon="eye-off" onPress={() => void setHidden(true)}>
            {t('wrongBooking')}
          </Button>
        </Stack>
      </Stack>
    </Card>
  )
}
