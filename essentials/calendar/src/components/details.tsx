import { useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Dialog, Divider, Link, List, ListItem, Menu, SegmentedControl, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { VIDEO_LABEL, type CalendarSummary, type EventDetail, type Occurrence, type PartStat } from '../../shared/calendar'
import { whenText, type CalendarLook } from '../cal'
import type { T } from '../i18n'
import { useEventActions } from './actions'
import { describeRule, reminderLabel } from './editor'

const STATUS_ICON: Record<PartStat, string> = { ACCEPTED: 'check', DECLINED: 'x', TENTATIVE: 'circle', 'NEEDS-ACTION': 'clock' }
const LINK_RE = /\b(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]|mailto:[^\s<>"']+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi

function statusText(p: PartStat, t: T['t']) {
  return p === 'ACCEPTED' ? t('accepted') : p === 'DECLINED' ? t('declined') : p === 'TENTATIVE' ? t('tentative') : t('pending')
}

function LinkifiedLine({ line }: { line: string }) {
  if (!line) return <Text>{'\u00a0'}</Text>
  const parts: { kind: 'text' | 'link'; text: string; href?: string }[] = []
  let last = 0
  for (const m of line.matchAll(LINK_RE)) {
    const raw = m[0]
    const at = m.index ?? 0
    if (at > last) parts.push({ kind: 'text', text: line.slice(last, at) })
    const href = /^https?:|^mailto:/i.test(raw) ? raw : `mailto:${raw}`
    parts.push({ kind: 'link', text: raw, href })
    last = at + raw.length
  }
  if (last < line.length) parts.push({ kind: 'text', text: line.slice(last) })
  if (parts.length === 1 && parts[0]?.kind === 'text') return <Text>{line}</Text>
  return (
    <Stack direction="horizontal" gap="xs" wrap align="baseline">
      {parts.map((p, idx) =>
        p.kind === 'link' && p.href ? (
          <Link key={idx} href={p.href}>
            {p.text}
          </Link>
        ) : (
          <Text key={idx}>{p.text}</Text>
        ),
      )}
    </Stack>
  )
}

function Lines({ text }: { text: string }) {
  const lines = text.split(/\r?\n/)
  return (
    <Stack gap="xs">
      {lines.map((l, i) => (
        <LinkifiedLine key={i} line={l} />
      ))}
    </Stack>
  )
}

type Props = {
  event: Occurrence | null
  calendars: CalendarSummary[]
  looks: Map<string, CalendarLook>
  i18n: T
  onClose: () => void
  onEdit: (e: Occurrence, detail: EventDetail | null) => void
  onDuplicate: (e: Occurrence, detail: EventDetail | null) => void
}

export function EventDetails({ event, calendars, i18n, onClose, onEdit, onDuplicate }: Props) {
  const { t, locale } = i18n
  const navigate = useNavigate()
  const actions = useEventActions(i18n)
  const detail = useReadAction<EventDetail>(app, 'event', event ? { calendar: event.calendar, uid: event.uid } : null, { collections: [] })
  if (!event) return <Dialog open={false} title="" onClose={onClose} />
  const cal = calendars.find((c) => c.id === event.calendar)
  const d = detail.data && detail.data.uid === event.uid ? detail.data : null
  const counts = { yes: 0, no: 0, maybe: 0, awaiting: 0 }
  for (const g of event.guests) {
    if (g.partstat === 'ACCEPTED') counts.yes++
    else if (g.partstat === 'DECLINED') counts.no++
    else if (g.partstat === 'TENTATIVE') counts.maybe++
    else counts.awaiting++
  }
  const organizerIsMe = event.editable && event.guests.length > 0
  const webLinks = event.conferences.filter((c) => /^https?:/i.test(c.url))
  // The public page when the event has one, so an older event that also carries the in-app address still opens for guests.
  const guestLink = webLinks.find((c) => /\/meet\/g\//i.test(c.url)) ?? webLinks.find((c) => !/\/apps\/meet\/j\//i.test(c.url)) ?? webLinks[0]
  // Colleagues join a meeting of Meet in the Meet app, signed in; the public page is what they pass on to guests.
  const joinLink = webLinks.find((c) => /\/apps\/meet\/j\//i.test(c.url)) ?? guestLink
  const ownVideo = event.conferences.some((c) => c.label === VIDEO_LABEL)
  const joinPath = event.call ? `/call/${event.call}` : ownVideo ? `/join/${encodeURIComponent(event.calendar)}/${encodeURIComponent(event.uid)}` : null
  const phone = event.conferences.find((c) => /^tel:/i.test(c.url))
  const summary = [
    counts.yes ? t('yesCount', { n: counts.yes + (organizerIsMe ? 1 : 0) }) : organizerIsMe ? t('yesCount', { n: 1 }) : '',
    counts.maybe ? t('maybeCount', { n: counts.maybe }) : '',
    counts.no ? t('noCount', { n: counts.no }) : '',
    counts.awaiting ? t('awaitingCount', { n: counts.awaiting }) : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const total = event.guests.length + (event.organizer ? 1 : 0)

  const headerBadge = event.cancelled ? (
    <Badge tone="danger">{t('declined')}</Badge>
  ) : event.response === 'NEEDS-ACTION' ? (
    <Badge tone="warning">{t('pending')}</Badge>
  ) : event.response === 'ACCEPTED' ? (
    <Badge tone="success">{t('accepted')}</Badge>
  ) : null

  return (
    <Dialog
      open
      side="right"
      modal={false}
      title={event.title || t('noTitle')}
      description={whenText(event, locale)}
      header={headerBadge}
      onClose={onClose}
      actions={
        <>
          <Menu
            items={[
              { id: 'duplicate', label: t('duplicate'), icon: 'copy' },
              ...(event.guests.length ? [{ id: 'emails', label: t('emailGuests'), icon: 'at', copy: event.guests.map((g) => g.address).join(', ') }] : []),
              { type: 'separator' as const },
              { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const },
            ]}
            onSelect={async (id) => {
              if (id === 'duplicate') onDuplicate(event, d)
              if (id === 'delete' && (await actions.remove(event))) onClose()
            }}
          />
          {event.editable ? (
            <Button variant="primary" icon="edit" onPress={() => onEdit(event, d)}>
              {t('edit')}
            </Button>
          ) : (
            <Button variant="secondary" icon="bell" onPress={() => onEdit(event, d)}>
              {t('reminder')}
            </Button>
          )}
        </>
      }
    >
      <Stack gap="md">
        {event.recurring && d?.rrule ? (
          <Text tone="muted" size="sm">
            {describeRule(d.rrule, d.seriesStart, locale, t)}
          </Text>
        ) : null}
        {joinPath || joinLink ? (
          <Stack gap="xs">
            <Stack direction="horizontal" gap="sm" wrap align="center">
              {/* A room of this app opens inside it: its guest link is for people outside the workspace and may have run out. */}
              {joinPath ? (
                <Button variant="primary" icon="video" onPress={() => navigate(joinPath)}>
                  {t('joinVideo')}
                </Button>
              ) : joinLink ? (
                <Button variant="primary" icon="video" href={joinLink.url}>
                  {t('joinVideo')}
                </Button>
              ) : null}
              {guestLink && event.editable ? <Menu icon="link" label={t('guestLink')} variant="ghost" items={[{ id: 'copy', label: t('copyLink'), icon: 'copy', copy: guestLink.url }]} onSelect={() => undefined} /> : null}
            </Stack>
            {phone ? (
              <Text tone="muted" size="sm">
                {t('phone')}: {phone.url.replace(/^tel:/i, '')}
              </Text>
            ) : null}
          </Stack>
        ) : null}
        {event.location ? (
          <Stack direction="horizontal" gap="sm" align="start">
            <Text tone="muted">{t('location')}</Text>
            {/^https?:\/\//i.test(event.location.trim()) ? <Link href={event.location.trim()}>{event.location}</Link> : <Text>{event.location}</Text>}
          </Stack>
        ) : null}
        {event.response ? (
          <Stack gap="xs">
            <Text weight="medium">{t('going')}</Text>
            <SegmentedControl
              label={t('going')}
              value={event.response === 'NEEDS-ACTION' ? '' : event.response}
              options={[
                { value: 'ACCEPTED', label: t('yes') },
                { value: 'TENTATIVE', label: t('maybe') },
                { value: 'DECLINED', label: t('no') },
              ]}
              onChange={(v) => void actions.respond(event, v as Exclude<PartStat, 'NEEDS-ACTION'>)}
            />
          </Stack>
        ) : null}
        {event.guests.length ? (
          <Stack gap="xs">
            <Stack direction="horizontal" justify="between" align="baseline">
              <Text weight="medium">{total === 1 ? t('oneGuest') : t('guestCount', { n: total })}</Text>
              <Text tone="muted" size="sm">
                {summary}
              </Text>
            </Stack>
            <List>
              {event.organizer ? <ListItem title={d?.organizerName || event.organizer} subtitle={`${event.organizer} · ${t('organizer')}`} icon="user" marker="check" markerLabel={t('accepted')} /> : null}
              {event.guests.map((g) => (
                <ListItem
                  key={g.address}
                  title={g.name || g.address}
                  subtitle={[g.name ? g.address : '', g.optional ? t('optional') : ''].filter(Boolean).join(' · ') || undefined}
                  meta={statusText(g.partstat, t)}
                  icon={g.room ? 'layout' : 'user'}
                  marker={STATUS_ICON[g.partstat]}
                  markerLabel={statusText(g.partstat, t)}
                  quiet={g.partstat === 'DECLINED'}
                />
              ))}
            </List>
          </Stack>
        ) : null}
        {d?.reminders.length ? (
          <Stack gap="none">
            {d.reminders.map((m) => (
              <Text key={m} tone="muted" size="sm">
                {reminderLabel(m, t)}
              </Text>
            ))}
          </Stack>
        ) : null}
        {event.description ? (
          <>
            <Divider />
            <Lines text={event.description} />
          </>
        ) : null}
        <Divider />
        <Text tone="muted" size="sm">
          {cal ? (cal.own ? cal.name : `${cal.name} · ${cal.accountName}`) : ''}
          {event.transparent ? ` · ${t('free')}` : ''}
        </Text>
      </Stack>
    </Dialog>
  )
}
