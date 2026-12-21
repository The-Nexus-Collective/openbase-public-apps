import { useEffect, useMemo, useState } from 'react'
import { lendCalendar, onMailAccountsChanged, openMailSettings } from '@openbase/app-sdk/client'
import { useAction, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Checkbox, Page, Section, Select, Skeleton, Stack, Switch, Text, TextField, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { browserTimeZone } from '../format'
import { attempt, useT } from '../i18n'
import type { CalendarChoice } from '../types'
import { useMyHost, usePublicBase } from './home'

const HANDLE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/

export function zones(): string[] {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return ['UTC']
  }
}

/** A handle suggestion from the person's name: lowercase letters, digits and hyphens. */
function handleFrom(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

/** Where bookings land, which calendars count as busy, and the person's public address. */
export function SetupPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const { user } = useMe(app)
  const me = usePeople(app, { ids: user ? [user.id] : [] })
  const { host, loading } = useMyHost()
  const base = usePublicBase()
  const calendars = useReadAction<CalendarChoice[]>(app, 'myCalendars', {}, { collections: ['hosts'] })
  useEffect(() => onMailAccountsChanged(() => { void calendars.refresh().catch(() => undefined) }), [calendars.refresh])
  const save = useAction(app, 'saveHost')
  const [form, setForm] = useState<{ handle: string; name: string; timeZone: string; calendar: string; busy: string[]; active: boolean } | null>(null)
  const [lending, setLending] = useState(false)
  const [declined, setDeclined] = useState(false)
  const allZones = useMemo(() => zones().map((z) => ({ value: z, label: z.replace(/_/g, ' ') })), [])

  useEffect(() => {
    const person = user ? me.byId.get(user.id) : undefined
    if (loading || form || (!host && !person && !me.error)) return
    const name = host?.name ?? person?.name ?? ''
    setForm({
      handle: host?.handle ?? handleFrom(name),
      name,
      timeZone: host?.timeZone ?? browserTimeZone('UTC'),
      calendar: host?.calendar ?? '',
      busy: (host as { busyCalendars?: string[] } | null)?.busyCalendars ?? [],
      active: host?.active ?? true,
    })
  }, [loading, me.byId, me.error, host, user, form])

  if (loading || !form) return <Page title={t('setup')}><Skeleton lines={5} /></Page>

  const choices = calendars.data ?? []
  const bookable = choices.filter((c) => !c.readOnly)
  const target = choices.find((c) => c.id === form.calendar) ?? null
  const handleError = form.handle && !HANDLE.test(form.handle) ? t('handleRule') : undefined
  const ready = Boolean(form.name.trim() && HANDLE.test(form.handle) && target && !target.readOnly && form.timeZone)

  const submit = async () => {
    if (!ready) return
    setDeclined(false)
    setLending(true)
    try {
      // The shell asks the person for each calendar the app does not have yet; the app never grants itself.
      if (target?.lent !== 'book') {
        const ok = await lendCalendar(form.calendar, 'book')
        if (!ok) return setDeclined(true)
      }
      const busy: string[] = []
      for (const c of choices.filter((c) => c.id !== form.calendar && form.busy.includes(c.id))) {
        if (!c.lent && !(await lendCalendar(c.id, 'busy'))) return setDeclined(true)
        busy.push(c.id)
      }
      const ok = await attempt(t, () => save.run({ handle: form.handle, name: form.name.trim(), timeZone: form.timeZone, calendar: form.calendar, busyCalendars: busy, active: form.active }))
      if (ok) {
        void notify({ message: t('saved'), tone: 'success' })
        void calendars.refresh().catch(() => undefined)
        if (!host) navigate('/types/new')
      }
    } finally {
      setLending(false)
    }
  }

  return (
    <Page title={t('setup')} breadcrumbs={[{ label: t('yourPages'), path: '/' }]}>
      <Stack gap="xl">
        {declined ? <Banner tone="warning">{t('lendDeclined')}</Banner> : null}
        <Section title={t('yourAddress')} description={t('yourAddressHint')}>
          <Stack gap="md">
            <TextField label={t('shownName')} value={form.name} required onChange={(name) => setForm({ ...form, name })} />
            <TextField
              label={t('handle')}
              value={form.handle}
              required
              error={handleError}
              description={`${base ? base.replace(/^https?:\/\//, '').replace(/\/$/, '') : ''}/b/${form.handle || '…'}`}
              onChange={(handle) => setForm({ ...form, handle: handle.toLowerCase() })}
            />
            <Select label={t('timeZone')} searchable value={form.timeZone} options={allZones} onChange={(timeZone) => setForm({ ...form, timeZone })} />
            <Switch label={t('acceptBookings')} description={t('acceptBookingsHint')} checked={form.active} onChange={(active) => setForm({ ...form, active })} />
          </Stack>
        </Section>
        <Section title={t('calendarsTitle')} description={t('calendarsHint')} actions={<Button variant="secondary" onPress={openMailSettings}>{t('connectGoogleCalendar')}</Button>}>
          {calendars.loading ? (
            <Skeleton lines={3} />
          ) : bookable.length === 0 ? (
            <Text tone="muted">{t('noCalendars')}</Text>
          ) : (
            <Stack gap="md">
              <Select
                label={t('bookInto')}
                placeholder={t('choose')}
                value={form.calendar}
                options={bookable.map((c) => ({ value: c.id, label: c.name, description: c.accountName }))}
                onChange={(calendar) => setForm({ ...form, calendar, busy: form.busy.filter((x) => x !== calendar) })}
              />
              <Stack gap="xs">
                <Text weight="medium">{t('alsoBusy')}</Text>
                {choices
                  .filter((c) => c.id !== form.calendar)
                  .map((c) => (
                    <Checkbox
                      key={c.id}
                      label={`${c.name} · ${c.subscribed ? t('subscribedCalendar') : c.accountName}`}
                      checked={form.busy.includes(c.id)}
                      onChange={(on) => setForm({ ...form, busy: on ? [...form.busy, c.id] : form.busy.filter((x) => x !== c.id) })}
                    />
                  ))}
              </Stack>
              <Text size="sm" tone="muted">{t('outsideCalendarsHint')}</Text>
              <Text size="sm" tone="muted">{t('lendHint')}</Text>
            </Stack>
          )}
        </Section>
        <Stack direction="horizontal">
          <Button variant="primary" disabled={!ready} loading={lending || save.loading} onPress={() => void submit()}>{host ? t('save') : t('saveAndContinue')}</Button>
        </Stack>
      </Stack>
    </Page>
  )
}
