import { useState } from 'react'
import { openMailSettings } from '@openbase/app-sdk/client'
import { useAction } from '@openbase/app-sdk/react'
import { Button, ColorField, Dialog, EmptyState, Form, List, ListItem, notify, Page, Section, Select, Stack, Switch, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { PALETTE, type CalendarSummary } from '../../shared/calendar'
import { errorText, fmt, refreshAll, timeZone, useCalendarLooks, useOverview, usePrefs, type Prefs, type View } from '../cal'
import { useT, type T } from '../i18n'
import { reminderLabel } from '../components/editor'

const DURATIONS = [15, 30, 45, 60, 90, 120]
const REMINDERS = [-1, 0, 5, 10, 15, 30, 60, 120, 1440]

function calendarTitle(c: CalendarSummary) {
  return c.own ? c.name : `${c.name} · ${c.accountName}`
}

export function SettingsPage() {
  const i18n = useT()
  const { t } = i18n
  const navigate = useNavigate()
  const { prefs, save } = usePrefs()
  const { calendars, loading } = useOverview()
  const { looks, set } = useCalendarLooks(calendars)
  const [creating, setCreating] = useState(false)
  const [subscribing, setSubscribing] = useState(false)
  const [ending, setEnding] = useState<CalendarSummary | null>(null)

  const update = (patch: Partial<Prefs>) => {
    save(patch).catch((err: unknown) => void notify({ message: `${t('error')}: ${errorText(err)}`, tone: 'danger' }))
  }
  const own = calendars.filter((c) => c.own)
  const shared = calendars.filter((c) => !c.own)
  const viewOptions: { value: View; label: string }[] = [
    { value: 'day', label: t('day') },
    { value: '3day', label: t('threeDays') },
    { value: 'week', label: t('week') },
    { value: 'month', label: t('month') },
    { value: 'schedule', label: t('schedule') },
  ]

  const row = (c: CalendarSummary) => {
    const look = looks.get(c.id)
    return (
      <ListItem
        key={c.id}
        title={calendarTitle(c)}
        subtitle={[c.isDefault ? t('defaultCalendar') : '', c.subscription ? (c.subscription.error ? t('subscriptionFailing') : t('subscribed')) : '', c.description ?? ''].filter(Boolean).join(' · ') || undefined}
        icon="calendar"
        quiet={look?.hidden}
        {...(look?.hidden ? { marker: 'eye-off', markerLabel: t('hideCalendar') } : {})}
        menu={[
          { id: 'toggle', label: look?.hidden ? t('showCalendar') : t('hideCalendar'), icon: look?.hidden ? 'eye' : 'eye-off' },
          { id: 'open', label: t('settings'), icon: 'settings' },
          ...(c.subscription ? [{ id: 'unsubscribe', label: t('unsubscribe'), icon: 'trash' as const, tone: 'danger' as const }] : []),
        ]}
        onMenuSelect={(id) => {
          if (id === 'toggle') void set(c.id, { hidden: !look?.hidden })
          if (id === 'unsubscribe') setEnding(c)
          if (id === 'open') navigate(`/calendars/${encodeURIComponent(c.id)}`)
        }}
        onPress={() => navigate(`/calendars/${encodeURIComponent(c.id)}`)}
      />
    )
  }

  return (
    <Page title={t('settings')} icon="settings">
      <Section title={t('general')}>
        <Form>
          <Stack gap="md">
            <Select label={t('defaultView')} value={prefs.view} options={viewOptions} onChange={(v) => update({ view: v as View })} />
            <Select
              label={t('weekStartsOn')}
              value={prefs.weekStart}
              options={[
                { value: 'monday', label: t('monday') },
                { value: 'sunday', label: t('sunday') },
                { value: 'saturday', label: t('saturday') },
              ]}
              onChange={(v) => update({ weekStart: v as Prefs['weekStart'] })}
            />
            <Select label={t('defaultDuration')} value={String(prefs.duration)} options={DURATIONS.map((m) => ({ value: String(m), label: `${m} ${t('minutes')}` }))} onChange={(v) => update({ duration: Number(v) })} />
            <Select label={t('defaultReminder')} value={String(prefs.reminder)} options={REMINDERS.map((m) => ({ value: String(m), label: m < 0 ? t('noReminder') : reminderLabel(m, t) }))} onChange={(v) => update({ reminder: Number(v) })} />
            <Switch label={t('defaultVideo')} checked={prefs.video} onChange={(v) => update({ video: v })} />
            <Switch label={t('showWeekends')} checked={prefs.weekends} onChange={(v) => update({ weekends: v })} />
            <Switch label={t('showDeclined')} checked={prefs.declined} onChange={(v) => update({ declined: v })} />
            <Text tone="muted" size="sm">
              {t('timeZone')}: {timeZone}
            </Text>
          </Stack>
        </Form>
      </Section>

      <Section
        title={t('myCalendars')}
        description={t('calendarsHint')}
        actions={
          <>
            <Button variant="secondary" icon="calendar" onPress={openMailSettings}>{t('connectGoogleCalendar')}</Button>
            <Button variant="secondary" icon="link" onPress={() => setSubscribing(true)}>
              {t('subscribeCalendar')}
            </Button>
            <Button variant="secondary" icon="add" onPress={() => setCreating(true)}>
              {t('newCalendar')}
            </Button>
          </>
        }
      >
        {loading && !calendars.length ? <Text tone="muted">{t('loading')}</Text> : own.length ? <List>{own.map(row)}</List> : <EmptyState icon="calendar" title={t('noCalendar')} description={t('noCalendarText')} />}
      </Section>

      {shared.length ? (
        <Section title={t('otherCalendars')}>
          <List>{shared.map(row)}</List>
        </Section>
      ) : null}

      <NewCalendar open={creating} calendars={calendars} i18n={i18n} onClose={() => setCreating(false)} onCreated={(id, color) => void set(id, { color })} />
      <SubscribeCalendar open={subscribing} calendars={calendars} i18n={i18n} onClose={() => setSubscribing(false)} onCreated={(id, color) => void set(id, { color })} />
      <Unsubscribe calendar={ending} i18n={i18n} onClose={() => setEnding(null)} />
    </Page>
  )
}

function NewCalendar({ open, calendars, i18n, onClose, onCreated }: { open: boolean; calendars: CalendarSummary[]; i18n: T; onClose: () => void; onCreated: (id: string, color: string) => void }) {
  const { t } = i18n
  const create = useAction<{ id: string }>(app, 'createCalendar')
  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(PALETTE[calendars.length % PALETTE.length]!)
  const accounts = [...new Map(calendars.filter((c) => c.own || c.canSend).map((c) => [c.account, c.own ? t('you') : c.accountName])).entries()]
  const [account, setAccount] = useState('')
  const submit = async () => {
    if (!name.trim()) return
    try {
      const own = calendars.find((c) => c.own)
      const r = await create.run({ name: name.trim(), color, ...(account && account !== own?.account ? { account } : {}) })
      onCreated(r.id, color)
      await refreshAll()
      void notify({ message: t('calendarCreated') })
      setName('')
      onClose()
    } catch (err) {
      void notify({ message: `${t('error')}: ${errorText(err)}`, tone: 'danger' })
    }
  }
  return (
    <Dialog
      open={open}
      size="sm"
      title={t('newCalendar')}
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={create.loading} disabled={!name.trim()} onPress={() => void submit()}>
            {t('createCalendar')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('calendarName')} value={name} required onChange={setName} />
          <ColorField label={t('color')} value={color} swatches={[...PALETTE]} onChange={setColor} />
          {accounts.length > 1 ? <Select label={t('calendar')} value={account || accounts[0]![0]} options={accounts.map(([value, label]) => ({ value, label }))} onChange={setAccount} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

function SubscribeCalendar({ open, calendars, i18n, onClose, onCreated }: { open: boolean; calendars: CalendarSummary[]; i18n: T; onClose: () => void; onCreated: (id: string, color: string) => void }) {
  const { t } = i18n
  const subscribe = useAction<{ id: string }>(app, 'subscribeCalendar')
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(PALETTE[(calendars.length + 3) % PALETTE.length]!)
  const submit = async () => {
    if (!url.trim()) return
    try {
      const r = await subscribe.run({ url: url.trim(), color, ...(name.trim() ? { name: name.trim() } : {}) })
      onCreated(r.id, color)
      await refreshAll()
      void notify({ message: t('calendarSubscribed') })
      setUrl('')
      setName('')
      onClose()
    } catch {
      void notify({ message: t('subscribeFailed'), tone: 'danger' })
    }
  }
  return (
    <Dialog
      open={open}
      size="sm"
      title={t('subscribeCalendar')}
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={subscribe.loading} disabled={!url.trim()} onPress={() => void submit()}>
            {t('subscribe')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('calendarAddress')} placeholder="webcal://… / https://…" value={url} required description={t('calendarAddressHint')} onChange={setUrl} />
          <TextField label={t('calendarName')} placeholder={t('nameFromFeed')} value={name} onChange={setName} />
          <ColorField label={t('color')} value={color} swatches={[...PALETTE]} onChange={setColor} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function Unsubscribe({ calendar, i18n, onClose, onDone }: { calendar: CalendarSummary | null; i18n: T; onClose: () => void; onDone?: () => void }) {
  const { t } = i18n
  const unsubscribe = useAction(app, 'unsubscribeCalendar')
  const confirm = async () => {
    if (!calendar) return
    try {
      await unsubscribe.run({ calendar: calendar.id })
      await refreshAll()
      void notify({ message: t('calendarUnsubscribed') })
      onClose()
      onDone?.()
    } catch (err) {
      void notify({ message: `${t('error')}: ${errorText(err)}`, tone: 'danger' })
    }
  }
  return (
    <Dialog
      open={Boolean(calendar)}
      size="sm"
      title={t('unsubscribe')}
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="danger" loading={unsubscribe.loading} onPress={() => void confirm()}>
            {t('unsubscribe')}
          </Button>
        </>
      }
    >
      <Text>{calendar ? t('confirmUnsubscribe', { name: calendar.name }) : ''}</Text>
    </Dialog>
  )
}

export function CalendarPage({ params }: { params: Record<string, string> }) {
  const i18n = useT()
  const { t, locale } = i18n
  const navigate = useNavigate()
  const [ending, setEnding] = useState<CalendarSummary | null>(null)
  const { calendars, loading } = useOverview()
  const { looks, set } = useCalendarLooks(calendars)
  const c = calendars.find((x) => x.id === params.id)
  if (!c)
    return (
      <Page title={t('calendar')}>
        {loading ? <Text tone="muted">{t('loading')}</Text> : <EmptyState icon="calendar" title={t('notFound')} description={t('notFoundText')} />}
      </Page>
    )
  const look = looks.get(c.id)
  return (
    <Page
      title={calendarTitle(c)}
      icon="calendar"
      actions={
        <Button variant="secondary" icon="arrow-left" onPress={() => navigate('/')}>
          {t('backToCalendar')}
        </Button>
      }
    >
      <Section>
        <Stack gap="md">
          {c.description ? <Text>{c.description}</Text> : null}
          <Switch label={t('showCalendar')} checked={!look?.hidden} onChange={(on) => void set(c.id, { hidden: !on })} />
          <ColorField label={t('color')} value={look?.color} swatches={[...PALETTE]} onChange={(color) => void set(c.id, { color })} />
          <Text tone="muted" size="sm">
            {[c.own ? t('you') : c.accountName, c.isDefault ? t('defaultCalendar') : '', c.addresses[0] ?? ''].filter(Boolean).join(' · ')}
          </Text>
          {c.subscription ? (
            <Stack gap="sm">
              <Text tone={c.subscription.error ? 'danger' : 'muted'} size="sm">
                {c.subscription.error
                  ? t('subscriptionFailing')
                  : c.subscription.refreshedAt
                    ? t('subscriptionUpdated', { time: `${fmt(locale).dayShort.format(new Date(c.subscription.refreshedAt))} ${fmt(locale).time.format(new Date(c.subscription.refreshedAt))}` })
                    : t('subscribed')}
              </Text>
              <Text tone="muted" size="sm">
                {t('subscriptionHint')}
              </Text>
              <Button variant="danger" icon="trash" onPress={() => setEnding(c)}>
                {t('unsubscribe')}
              </Button>
            </Stack>
          ) : (
            <Text tone="muted" size="sm">
              {t('calendarsHint')}
            </Text>
          )}
        </Stack>
      </Section>
      <Unsubscribe calendar={ending} i18n={i18n} onClose={() => setEnding(null)} onDone={() => navigate('/settings')} />
    </Page>
  )
}
