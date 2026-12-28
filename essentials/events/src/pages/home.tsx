import { useState } from 'react'
import { useAction, useCollection, useMe } from '@openbase/app-sdk/react'
import { Button, Canvas, Dialog, Form, Grid, Page, Select, Stack, TextField, notify, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app, { LOCALES } from '../../openbase.app'
import { LANGUAGE_NAMES } from '../../shared/languages'
import { themeOf, type Theme } from '../../shared/starter'
import type { DirectoryProps, DirectoryMessage } from '../canvas/Directory'
import { validTimeZone } from '../../shared/strings'
import type { RegistrationMode } from '../../shared/rsvp'
import { RegistrationModePicker } from './RegistrationModePicker'
import { ThemePicker } from './ThemePicker'
import { useStrings } from '../i18n'
import { EVENTS_QUERY, type EventRow } from './event'

function isUpcoming(e: { startsAt: string; endsAt?: string | null }): boolean {
  return new Date(e.endsAt ?? e.startsAt).getTime() >= Date.now()
}

function Agenda({ events, loading, visitor = false, create }: { events: EventRow[]; loading: boolean; visitor?: boolean; create?: () => void }) {
  const t = useStrings()
  const navigate = useNavigate()
  const { locale } = useShellContext()
  const list = events.map((e) => {
    const start = new Date(e.startsAt)
    const zone = validTimeZone(e.timeZone)
    const format = (options: Intl.DateTimeFormatOptions) => {
      return start.toLocaleString(locale, { ...options, timeZone: zone })
    }
    return {
      id: e.id,
      title: e.title,
      venue: e.venue || e.address || '',
      tagline: e.tagline ?? '',
      date: format({ day: 'numeric', month: 'short', year: 'numeric' }),
      weekday: format({ weekday: 'long' }),
      time: format({ hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }),
      cover: e.socialImage?.id,
      theme: themeOf(e.page) ?? 'alpine',
      published: !!e.published,
      upcoming: isUpcoming(e),
      closed: e.registration === 'closed',
    }
  })
  return (
    <Page width="full" documentTitle={t.titles.events}>
      <Canvas<DirectoryProps, DirectoryMessage>
        bare
        fill
        entry="directory"
        label={t.titles.events}
        files={visitor ? [] : events.flatMap((e) => (e.socialImage ? [e.socialImage] : []))}
        props={{
          locale,
          title: t.titles.events,
          home: t.home,
          labels: t.experience,
          events: list,
          visitor,
          organizer: !!create,
          loading: loading ? t.common.loading : null,
        }}
        onMessage={(message) => {
          if (message.type === 'create') create?.()
          if (message.type === 'open') {
            const event = events.find((e) => e.id === message.id)
            if (event) navigate(visitor ? '/e/' + event.slug : '/events/' + event.id)
          }
        }}
      />
    </Page>
  )
}

export function VisitorHome() {
  const { items: data, loading } = useCollection(app, 'events', { where: { published: true }, orderBy: { field: 'startsAt', direction: 'asc' }, limit: 500 })
  return <Agenda visitor loading={loading} events={data.filter(isUpcoming)} />
}

const pad = (n: number) => String(n).padStart(2, '0')

function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** A local date and time of the person's device as an instant. */
export function instant(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null
  const d = new Date(`${date}T${time}`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function CreateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useStrings()
  const navigate = useNavigate()
  const { locale } = useShellContext()
  const create = useAction<{ id: string }>(app, 'createEvent')
  const [registrationMode, setMode] = useState<RegistrationMode>('simple')
  const [theme, setTheme] = useState<Theme>('alpine')
  const [more, setMore] = useState(false)
  const start = new Date(Date.now() + 30 * 86_400_000)
  const lang = (LOCALES as readonly string[]).includes(locale.split('-')[0]!) ? (locale.split('-')[0] as (typeof LOCALES)[number]) : 'en'
  const [form, setForm] = useState({
    title: '',
    date: localDate(start),
    from: '18:00',
    until: '22:00',
    venue: '',
    address: '',
    language: lang,
    capacity: '100',
    organizer: '',
    brief: '',
  })
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const startsAt = instant(form.date, form.from)
  const endsAt = form.until ? instant(form.date, form.until) : null
  const endError = !!startsAt && !!endsAt && endsAt <= startsAt
  const valid = !!form.title.trim() && !!startsAt && !endError && /^\d+$/.test(form.capacity) && Number(form.capacity) <= 100000

  const submit = async () => {
    if (!valid || !startsAt || create.loading) return
    let r: { id: string }
    try {
      r = await create.run({
        theme,
        registrationMode,
        title: form.title.trim(),
        startsAt,
        ...(endsAt && endsAt > startsAt ? { endsAt } : {}),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(form.venue.trim() ? { venue: form.venue.trim() } : {}),
        ...(form.address.trim() ? { address: form.address.trim() } : {}),
        ...(form.organizer.trim() ? { organizer: form.organizer.trim() } : {}),
        language: form.language,
        capacity: Number(form.capacity),
        ...(form.brief.trim() ? { brief: form.brief.trim() } : {}),
      })
    } catch {
      void notify(t.common.error)
      return
    }
    onClose()
    navigate(`/events/${r.id}`)
  }

  return (
    <Dialog
      open={open}
      title={t.create.title}
      size="lg"
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t.create.cancel}
          </Button>
          <Button variant="primary" disabled={!valid} loading={create.loading} onPress={() => void submit()}>
            {t.create.submit}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t.create.name} value={form.title} onChange={set('title')} required autoFocus />
          <RegistrationModePicker value={registrationMode} onChange={setMode} />
          <ThemePicker selected={theme} onChange={setTheme} />
          <Grid columns={2} gap="md">
            <TextField label={t.create.date} type="date" value={form.date} onChange={set('date')} required />
            <Grid columns={2} gap="md" phoneColumns={2}>
              <TextField label={t.create.startsAt} type="time" value={form.from} onChange={set('from')} required />
              <TextField label={t.create.endsAt} error={endError ? t.experience.endError : undefined} type="time" value={form.until} onChange={set('until')} />
            </Grid>
            <TextField label={t.create.venue} value={form.venue} onChange={set('venue')} />
            <TextField label={t.create.capacity} type="number" min="0" max="100000" required value={form.capacity} onChange={set('capacity')} />
          </Grid>
          <Button variant="ghost" onPress={() => setMore(!more)}>
            {more ? t.common.close : t.experience.more}
          </Button>
          {more && (
            <>
              <TextField label={t.create.address} value={form.address} onChange={set('address')} />
              <Select
                label={t.create.language}
                value={form.language}
                options={LOCALES.map((l) => ({ value: l, label: LANGUAGE_NAMES[l] }))}
                onChange={(v) => set('language')(v)}
              />
              <TextField label={t.create.organizer} value={form.organizer} onChange={set('organizer')} />
              <TextField
                label={t.create.brief}
                description={t.create.briefHint}
                placeholder={t.create.briefPlaceholder}
                multiline
                value={form.brief}
                onChange={set('brief')}
              />
            </>
          )}
        </Stack>
      </Form>
    </Dialog>
  )
}

function MemberHome() {
  const me = useMe(app)
  const [creating, setCreating] = useState(false)
  const { items: data, loading } = useCollection(app, 'events', EVENTS_QUERY)
  const organizer = !!me.access && (me.access.isAdmin || me.access.roles.includes('organizer'))
  const teams = useCollection(app, 'eventTeams', { limit: 500 })
  const shared = new Set(teams.items.map((team) => team.event))
  const visible = organizer ? data : data.filter((e) => shared.has(e.id))
  return (
    <>
      <Agenda events={visible} loading={loading || teams.loading || !me.access} create={organizer ? () => setCreating(true) : undefined} />
      {organizer && creating && <CreateDialog open onClose={() => setCreating(false)} />}
    </>
  )
}

export function HomePage() {
  const me = useMe(app)
  return me.user && me.user.role !== 'visitor' ? <MemberHome /> : <VisitorHome />
}
