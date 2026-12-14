import { useState } from 'react'
import { useAction, useCollection, useMe } from '@openbase/app-sdk/react'
import { Button, Card, Dialog, EmptyState, Form, Grid, Heading, List, ListItem, Page, Section, Select, Stack, Text, TextField, notify, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app, { LOCALES } from '../../openbase.app'
import { formatRange } from '../../shared/strings'
import { useFormat, useStrings } from '../i18n'
import { EVENTS_QUERY } from './event'

const LANGUAGE_NAMES: Record<(typeof LOCALES)[number], string> = { en: 'English', de: 'Deutsch', pl: 'Polski', nb: 'Norsk bokmål' }

function isUpcoming(e: { startsAt: string; endsAt?: string | null }): boolean {
  return new Date(e.endsAt ?? e.startsAt).getTime() >= Date.now()
}

export function VisitorHome() {
  const t = useStrings()
  const navigate = useNavigate()
  const { locale } = useShellContext()
  const { items: data, loading } = useCollection(app, 'events', { where: { published: true }, orderBy: { field: 'startsAt', direction: 'asc' }, limit: 100 })
  const events = data.filter(isUpcoming)
  return (
    <Page title={t.titles.events}>
      {loading ? <Text tone="muted">{t.common.loading}</Text> : events.length ? (
        <Grid columns={2} gap="lg">
          {events.map((e) => (
            <Card key={e.id} padding="lg" onPress={() => navigate(`/e/${e.slug}`)} label={e.title}>
              <Stack gap="sm">
                <Text tone="muted" size="sm">
                  {formatRange(e.startsAt, e.endsAt, locale, e.timeZone)}
                </Text>
                <Heading level={2}>{e.title}</Heading>
                {e.tagline ? <Text>{e.tagline}</Text> : null}
                {e.venue ? <Text tone="muted">{e.venue}</Text> : null}
              </Stack>
            </Card>
          ))}
        </Grid>
      ) : (
        <EmptyState title={t.home.visitorsEmpty} icon="calendar" />
      )}
    </Page>
  )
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
  const start = new Date(Date.now() + 30 * 86_400_000)
  const lang = (LOCALES as readonly string[]).includes(locale.split('-')[0]!) ? (locale.split('-')[0] as (typeof LOCALES)[number]) : 'en'
  const [form, setForm] = useState({ title: '', date: localDate(start), from: '18:00', until: '22:00', venue: '', address: '', language: lang, capacity: '100', organizer: '', brief: '' })
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const startsAt = instant(form.date, form.from)
  const endsAt = form.until ? instant(form.date, form.until) : null
  const valid = !!form.title.trim() && !!startsAt

  const submit = async () => {
    if (!valid || !startsAt || create.loading) return
    let r: { id: string }
    try {
      r = await create.run({
        title: form.title.trim(),
        startsAt,
        ...(endsAt && endsAt > startsAt ? { endsAt } : {}),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(form.venue.trim() ? { venue: form.venue.trim() } : {}),
        ...(form.address.trim() ? { address: form.address.trim() } : {}),
        ...(form.organizer.trim() ? { organizer: form.organizer.trim() } : {}),
        language: form.language,
        capacity: Math.max(0, Number(form.capacity) || 0),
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
          <Grid columns={2} gap="md">
            <TextField label={t.create.date} type="date" value={form.date} onChange={set('date')} required />
            <Grid columns={2} gap="md" phoneColumns={2}>
              <TextField label={t.create.startsAt} type="time" value={form.from} onChange={set('from')} required />
              <TextField label={t.create.endsAt} type="time" value={form.until} onChange={set('until')} />
            </Grid>
            <TextField label={t.create.venue} value={form.venue} onChange={set('venue')} />
            <TextField label={t.create.address} value={form.address} onChange={set('address')} />
            <TextField label={t.create.capacity} type="number" min="0" value={form.capacity} onChange={set('capacity')} />
            <Select label={t.create.language} value={form.language} options={LOCALES.map((l) => ({ value: l, label: LANGUAGE_NAMES[l] }))} onChange={(v) => set('language')(v)} />
          </Grid>
          <TextField label={t.create.organizer} value={form.organizer} onChange={set('organizer')} />
          <TextField label={t.create.brief} description={t.create.briefHint} placeholder={t.create.briefPlaceholder} multiline value={form.brief} onChange={set('brief')} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function MemberHome() {
  const t = useStrings()
  const navigate = useNavigate()
  const fmt = useFormat()
  const me = useMe(app)
  const [creating, setCreating] = useState(false)
  const { items: data, loading } = useCollection(app, 'events', EVENTS_QUERY)
  const organizer = !!me.access && (me.access.isAdmin || me.access.roles.includes('organizer'))
  const teams = useCollection(app, 'eventTeams', { limit: 500 })
  const shared = new Set(teams.items.map((team) => team.event))
  const visible = organizer ? data : data.filter((e) => shared.has(e.id))
  const upcoming = visible.filter(isUpcoming)
  const past = visible.filter((e) => !isUpcoming(e)).reverse()

  const item = (e: (typeof data)[number]) => (
    <ListItem
      key={e.id}
      title={e.title}
      subtitle={[fmt.date(e.startsAt, e.timeZone), e.venue].filter(Boolean).join(' · ')}
      icon="calendar"
      meta={e.published ? t.home.live : t.home.draft}
      onPress={() => navigate(`/events/${e.id}`)}
    />
  )

  return (
    <Page
      title={t.titles.events}
      actions={
        organizer ? (
          <Button variant="primary" icon="add" onPress={() => setCreating(true)}>
            {t.home.newEvent}
          </Button>
        ) : undefined
      }
    >
      {!loading && !teams.loading && !visible.length ? (
        <EmptyState title={t.home.empty} description={t.home.emptyText} icon="calendar" />
      ) : (
        <Stack gap="lg">
          {upcoming.length ? (
            <Section title={t.home.upcoming}>
              <List>{upcoming.map(item)}</List>
            </Section>
          ) : null}
          {past.length ? (
            <Section title={t.home.past}>
              <List>{past.map(item)}</List>
            </Section>
          ) : null}
        </Stack>
      )}
      {organizer ? <CreateDialog open={creating} onClose={() => setCreating(false)} /> : null}
    </Page>
  )
}

export function HomePage() {
  const me = useMe(app)
  return me.user ? <MemberHome /> : <VisitorHome />
}
