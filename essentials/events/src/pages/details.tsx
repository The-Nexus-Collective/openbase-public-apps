import { useEffect, useState } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import type { RecordOf } from '@openbase/app-sdk'
import { Button, Card, FileField, Form, Grid, Section, Select, Stack, Switch, TextField, notify } from '@openbase/app-sdk/ui'
import app, { LOCALES, ticketTypes } from '../../openbase.app'
import { LANGUAGE_NAMES } from '../../shared/languages'
import { response } from '../../shared/rsvp'
import { fill, useStrings } from '../i18n'
import { EVENTS_QUERY, type EventRow } from './event'
import { RegistrationModePicker } from './RegistrationModePicker'
import { instant } from './home'

function split(iso: string | null | undefined): { date: string; time: string } {
  if (!iso) return { date: '', time: '' }
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

const text = (v: string) => (v.trim() ? v.trim() : null)

type TicketRow = RecordOf<typeof ticketTypes>

function TicketCard({ ticket, onSave }: { ticket: TicketRow; onSave: (patch: { name?: string; price?: string | null; capacity?: number; description?: string | null; hidden?: boolean }) => Promise<unknown> }) {
  const t = useStrings()
  const [form, setForm] = useState({ name: ticket.name, price: ticket.price ?? '', capacity: String(ticket.capacity), description: ticket.description ?? '' })
  const [saving, setSaving] = useState(false)
  useEffect(() => setForm({ name: ticket.name, price: ticket.price ?? '', capacity: String(ticket.capacity), description: ticket.description ?? '' }), [ticket.version])
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const capacity = Number(form.capacity)
  const valid = !!form.name.trim() && Number.isInteger(capacity) && capacity >= 0
  const dirty = form.name !== ticket.name || form.price !== (ticket.price ?? '') || form.capacity !== String(ticket.capacity) || form.description !== (ticket.description ?? '')
  const save = async () => {
    if (!valid) return
    setSaving(true)
    try {
      await onSave({ name: form.name.trim(), price: text(form.price), capacity, description: text(form.description) })
      void notify(t.details.saved)
    } catch {
      void notify(t.common.error)
    } finally {
      setSaving(false)
    }
  }
  return (
    <Card padding="md">
      <Form onSubmit={() => void save()}>
        <Stack gap="md">
          <Grid columns={3} gap="md">
            <TextField label={t.details.ticketName} value={form.name} onChange={set('name')} required />
            <TextField label={t.details.price} value={form.price} onChange={set('price')} />
            <TextField label={t.details.capacity} type="number" min="0" value={form.capacity} onChange={set('capacity')} />
          </Grid>
          <TextField label={t.details.ticketDescription} value={form.description} onChange={set('description')} />
          <Stack direction="horizontal" gap="md" align="center" justify="between">
            <Switch label={t.details.hidden} checked={!!ticket.hidden} onChange={(c) => void onSave({ hidden: c })} />
            <Button size="sm" variant="primary" type="submit" disabled={!dirty || !valid} loading={saving}>
              {t.details.save}
            </Button>
          </Stack>
        </Stack>
      </Form>
    </Card>
  )
}

export function useTickets(event: string) {
  return useCollection(app, 'ticketTypes', { where: { event }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 })
}

type DetailsProps = { event: EventRow; tickets: ReturnType<typeof useTickets> }

function TicketsSection({ event, tickets }: DetailsProps) {
  const t = useStrings()
  const add = () => tickets.insert({ event: event.id, position: tickets.items.length, name: t.details.newTicket, capacity: 50 })
  return (
    <Section
      title={t.details.tickets}
      actions={
        <Button size="sm" variant="secondary" icon="add" onPress={() => void add().catch(() => notify(t.common.error))}>
          {t.details.addTicket}
        </Button>
      }
    >
      <Stack gap="md">
        {tickets.items.map((ticket) => (
          <TicketCard key={ticket.id} ticket={ticket} onSave={(patch) => tickets.update(ticket.id, patch)} />
        ))}
      </Stack>
    </Section>
  )
}

/** The facts of the event: what the page shows through its facts, the reservation rules and what search engines read. */
export function DetailsView({ event, tickets }: DetailsProps) {
  const t = useStrings()
  const events = useCollection(app, 'events', EVENTS_QUERY)
  const init = () => {
    const s = split(event.startsAt)
    const e = split(event.endsAt)
    return {
      title: event.title,
      slug: event.slug,
      tagline: event.tagline ?? '',
      summary: event.summary ?? '',
      date: s.date,
      from: s.time,
      endDate: e.date,
      until: e.time,
      timeZone: event.timeZone ?? '',
      venue: event.venue ?? '',
      address: event.address ?? '',
      onlineUrl: event.onlineUrl ?? '',
      seoTitle: event.seoTitle ?? '',
      seoDescription: event.seoDescription ?? '',
      organizer: event.organizer ?? '',
      contactEmail: event.contactEmail ?? '',
      privacyUrl: event.privacyUrl ?? '',
    }
  }
  const [form, setForm] = useState(init)
  const [saving, setSaving] = useState(false)
  useEffect(() => setForm(init()), [event.id])
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const startsAt = instant(form.date, form.from)
  const endsAt = form.endDate && form.until ? instant(form.endDate, form.until) : null

  const endError = !!form.endDate !== !!form.until || (!!startsAt && !!endsAt && endsAt <= startsAt)
  const save = async () => {
    if (!form.title.trim() || !startsAt || endError) return
    setSaving(true)
    try {
      await events.update(event.id, {
        title: form.title.trim(),
        slug: form.slug.trim().toLowerCase(),
        tagline: text(form.tagline),
        summary: text(form.summary),
        startsAt,
        endsAt: endsAt && endsAt > startsAt ? endsAt : null,
        timeZone: text(form.timeZone),
        venue: text(form.venue),
        address: text(form.address),
        onlineUrl: text(form.onlineUrl),
        seoTitle: text(form.seoTitle),
        seoDescription: text(form.seoDescription),
        organizer: text(form.organizer),
        contactEmail: text(form.contactEmail),
        privacyUrl: text(form.privacyUrl),
      })
      void notify(t.details.saved)
    } catch {
      void notify(t.common.error)
    } finally {
      setSaving(false)
    }
  }

  const hasCompanion = response(event.registrationForm?.questions ?? event.page?.form.questions ?? [], {}).hasCompanion
  const flag = (patch: Parameters<typeof events.update>[1]) => void events.update(event.id, patch).catch(() => notify(t.common.error))

  return (
    <Stack gap="xl">
      <Form onSubmit={() => void save()}>
        <Stack gap="lg">
          <Section title={t.details.basics}>
            <Grid columns={2} gap="md">
              <TextField label={t.details.title} value={form.title} onChange={set('title')} required />
              <TextField label={t.details.slug} value={form.slug} onChange={set('slug')} description={fill(t.details.slugHint, { slug: form.slug })} />
              <TextField label={t.details.tagline} value={form.tagline} onChange={set('tagline')} />
              <TextField label={t.details.organizer} value={form.organizer} onChange={set('organizer')} />
            </Grid>
            <TextField label={t.details.summary} multiline value={form.summary} onChange={set('summary')} />
            <FileField
              label={t.details.socialImage}
              collection="events"
              field="socialImage"
              accept={['image/jpeg', 'image/png', 'image/webp']}
              value={event.socialImage ?? undefined}
              onChange={(file) => flag({ socialImage: file })}
            />
          </Section>
          <Section title={t.details.schedule}>
            <Grid columns={4} gap="md">
              <TextField label={t.details.startDate} type="date" value={form.date} onChange={set('date')} required />
              <TextField label={t.details.startTime} type="time" value={form.from} onChange={set('from')} required />
              <TextField label={t.details.endDate} type="date" value={form.endDate} onChange={set('endDate')} />
              <TextField label={t.details.endTime} error={endError ? t.experience.endError : undefined} type="time" value={form.until} onChange={set('until')} />
            </Grid>
            <TextField label={t.details.timeZone} value={form.timeZone} onChange={set('timeZone')} placeholder="Europe/Berlin" />
          </Section>
          <Section title={t.details.place}>
            <Grid columns={2} gap="md">
              <TextField label={t.details.venue} value={form.venue} onChange={set('venue')} />
              <TextField label={t.details.onlineUrl} type="url" value={form.onlineUrl} onChange={set('onlineUrl')} />
            </Grid>
            <TextField label={t.details.address} multiline value={form.address} onChange={set('address')} />
          </Section>
          <Section title={t.details.seo}>
            <Grid columns={2} gap="md">
              <TextField label={t.details.seoTitle} value={form.seoTitle} onChange={set('seoTitle')} />
              <TextField label={t.details.contactEmail} type="email" value={form.contactEmail} onChange={set('contactEmail')} />
            </Grid>
            <TextField label={t.details.seoDescription} multiline value={form.seoDescription} onChange={set('seoDescription')} />
            <TextField label={t.details.privacyUrl} type="url" value={form.privacyUrl} onChange={set('privacyUrl')} />
          </Section>
          <Stack direction="horizontal">
            <Button variant="primary" type="submit" loading={saving} disabled={endError || !form.title.trim() || !startsAt}>
              {t.details.save}
            </Button>
          </Stack>
        </Stack>
      </Form>
      <Section title={t.details.registration}>
        <RegistrationModePicker value={event.registrationMode ?? 'ticket'} onChange={(registrationMode) => flag({ registrationMode })} />
        <Grid columns={2} gap="md">
          <Select
            label={t.details.registration}
            value={event.registration}
            options={[
              { value: 'open', label: t.details.open },
              { value: 'closed', label: t.details.closed },
            ]}
            onChange={(v) => flag({ registration: v === 'closed' ? 'closed' : 'open' })}
          />
          <Select
            label={t.details.maxSeats}
            disabled={hasCompanion}
            value={hasCompanion ? '2' : String(event.maxSeats ?? 1)}
            options={Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
            onChange={(v) => flag({ maxSeats: Number(v) })}
          />
          <Select
            label={t.details.language}
            value={event.language}
            options={LOCALES.map((l) => ({ value: l, label: LANGUAGE_NAMES[l] }))}
            onChange={(v) => flag({ language: (LOCALES as readonly string[]).includes(v) ? (v as EventRow['language']) : event.language })}
          />
          <Switch label={t.details.waitlist} checked={!!event.waitlist} onChange={(c) => flag({ waitlist: c })} />
        </Grid>
      </Section>
      <TicketsSection event={event} tickets={tickets} />
    </Stack>
  )
}
