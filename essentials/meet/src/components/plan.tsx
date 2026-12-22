import { useEffect, useMemo, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Form, Grid, List, ListItem, Select, Stack, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ADDRESS, type Attendee, type CalendarChoice, type Suggestion } from '../../shared/meet'
import { useT } from '../i18n'
import { errorText, fromLocalInput, nextHalfHour, toLocalInput } from '../meet'

type Existing = { id: string; title: string; start: string | null; end: string | null; notes: string }

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

function useDebounced<V>(value: V, ms: number): V {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return v
}

const ONCE = 'once'

export function PlanDialog({ existing, onClose, onDone }: { existing?: Existing; onClose: () => void; onDone: (id: string) => void }) {
  const { t, locale } = useT()
  const cals = useReadAction<{ items: CalendarChoice[] }>(app, 'calendars', {}, { collections: [] })
  const before = useReadAction<{ calendar: string | null; attendees: Attendee[]; rrule: string | null }>(app, 'planned', existing ? { id: existing.id } : null, { collections: [] })
  const plan = useAction<{ id: string; code: string }>(app, 'plan')

  const startAt = existing?.start ? new Date(existing.start) : nextHalfHour()
  const endAt = existing?.end ? new Date(existing.end) : new Date(startAt.getTime() + 30 * 60_000)
  const [title, setTitle] = useState(existing?.title ?? '')
  const [date, setDate] = useState(toLocalInput(startAt).date)
  const [from, setFrom] = useState(toLocalInput(startAt).time)
  const [to, setTo] = useState(toLocalInput(endAt).time)
  const [repeat, setRepeat] = useState(ONCE)
  const [calendar, setCalendar] = useState('')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [attendees, setAttendees] = useState<Attendee[]>([])
  const [guestText, setGuestText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [loaded, setLoaded] = useState(!existing)

  useEffect(() => {
    if (!existing || !before.data || loaded) return
    setAttendees(before.data.attendees)
    setRepeat(before.data.rrule ?? ONCE)
    if (before.data.calendar) setCalendar(before.data.calendar)
    setLoaded(true)
  }, [before.data, existing, loaded])

  const calendars = cals.data?.items ?? []
  useEffect(() => {
    if (!calendar && calendars.length) setCalendar((calendars.find((c) => c.own && c.isDefault && c.canSend) ?? calendars.find((c) => c.canSend) ?? calendars[0]!).id)
  }, [calendars, calendar])
  const chosen = calendars.find((c) => c.id === calendar) ?? null

  const query = useDebounced(guestText.trim(), 180)
  const suggestions = useReadAction<{ items: Suggestion[] }>(app, 'suggest', query.length >= 2 ? { query } : null, { collections: [] })
  const shown = (suggestions.data?.items ?? []).filter((s) => !attendees.some((a) => a.address === s.address))

  const start = fromLocalInput(date, from)
  const endSameDay = fromLocalInput(date, to)
  const end = start && endSameDay ? (endSameDay <= start ? new Date(endSameDay.getTime() + 86_400_000) : endSameDay) : null
  const weekday = start ? start.toLocaleDateString(locale, { weekday: 'long' }) : ''
  const repeatOptions = useMemo(() => {
    const day = start ? WEEKDAYS[start.getDay()]! : 'MO'
    const opts = [
      { value: ONCE, label: t('repeatNone') },
      { value: 'FREQ=DAILY', label: t('repeatDaily') },
      { value: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', label: t('repeatWeekdays') },
      { value: `FREQ=WEEKLY;BYDAY=${day}`, label: t('repeatWeekly', { day: weekday }) },
      { value: 'FREQ=MONTHLY', label: t('repeatMonthly') },
    ]
    if (repeat !== ONCE && !opts.some((o) => o.value === repeat)) opts.push({ value: repeat, label: repeat })
    return opts
  }, [start?.getDay(), weekday, repeat]) // eslint-disable-line react-hooks/exhaustive-deps

  function addGuest(s: { address: string; name?: string }) {
    const address = s.address.trim().toLowerCase()
    if (!ADDRESS.test(address)) {
      setError(t('badAddress', { a: s.address.trim() }))
      return
    }
    setError(null)
    if (!attendees.some((a) => a.address === address)) setAttendees([...attendees, { address, ...(s.name ? { name: s.name } : {}) }])
    setGuestText('')
  }

  function onGuestSubmit() {
    const text = guestText.trim()
    if (!text) return
    if (!ADDRESS.test(text) && shown[0]) return addGuest(shown[0])
    const parts = text.split(/[,;\s]+/).filter(Boolean)
    if (parts.length > 1 && parts.every((p) => ADDRESS.test(p))) {
      const fresh = parts.map((p) => p.toLowerCase()).filter((p) => !attendees.some((a) => a.address === p))
      setAttendees([...attendees, ...fresh.map((address) => ({ address }))])
      setGuestText('')
      return
    }
    addGuest({ address: text })
  }

  async function save() {
    if (!title.trim()) return setError(t('needTitle'))
    if (!start || !end) return setError(t('endBeforeStart'))
    if (!chosen) return setError(t('noCalendars'))
    if (attendees.length && !chosen.canSend) return setError(t('cannotSend'))
    setSaving(true)
    setError(null)
    try {
      const r = await plan.run({
        ...(existing ? { id: existing.id } : {}),
        title: title.trim(),
        start: start.toISOString(),
        end: end.toISOString(),
        calendar: chosen.id,
        attendees,
        notes: notes.trim(),
        ...(repeat !== ONCE ? { rrule: repeat } : {}),
      })
      void notify({ message: attendees.length ? t('planned_') : t('plannedNoInvites'), tone: 'success' })
      onDone(r.id)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      size="lg"
      title={existing ? t('editPlan') : t('planTitle')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" icon="calendar" loading={saving} disabled={!loaded || !calendars.length} onPress={() => void save()}>
            {t('save')}
          </Button>
        </Stack>
      }
    >
      <Stack gap="md">
        {cals.data && !calendars.length ? <Banner tone="warning">{t('noCalendars')}</Banner> : null}
        {error || before.error ? <Banner tone="danger">{error ?? errorText(before.error)}</Banner> : null}
        <TextField label={t('title')} value={title} placeholder={t('meetingTitle')} onChange={setTitle} required />
        <Grid columns={3} gap="sm">
          <TextField label={t('date')} type="date" value={date} onChange={setDate} />
          <TextField label={t('from')} type="time" value={from} onChange={setFrom} />
          <TextField label={t('to')} type="time" value={to} onChange={setTo} />
        </Grid>
        <Grid columns={2} gap="sm">
          <Select label={t('repeat')} value={repeat} options={repeatOptions} onChange={setRepeat} />
          <Select
            label={t('calendar')}
            value={calendar}
            options={calendars.map((c) => ({ value: c.id, label: c.own ? c.name : `${c.name} · ${c.accountName}` }))}
            onChange={setCalendar}
            disabled={!calendars.length}
          />
        </Grid>
        <Stack gap="xs">
          <Form onSubmit={onGuestSubmit}>
            <TextField label={t('attendeesLabel')} placeholder={t('attendeesPlaceholder')} description={t('attendeesHint')} type="email" value={guestText} onChange={setGuestText} />
          </Form>
          {guestText.trim() && shown.length ? (
            <List>
              {shown.map((s) => (
                <ListItem key={s.address} title={s.name || s.address} subtitle={s.name ? s.address : undefined} icon={s.source === 'directory' ? 'users' : 'user'} onPress={() => addGuest(s)} />
              ))}
            </List>
          ) : null}
          {attendees.length ? (
            <List>
              {attendees.map((a) => (
                <ListItem
                  key={a.address}
                  icon="user"
                  title={a.name || a.address}
                  subtitle={a.name ? a.address : undefined}
                  menu={[{ id: 'remove', label: t('removeAttendee'), icon: 'x', tone: 'danger', swipe: 'trailing' }]}
                  onMenuSelect={() => setAttendees(attendees.filter((x) => x.address !== a.address))}
                  actions={<Button size="sm" variant="ghost" icon="x" label={t('removeAttendee')} onPress={() => setAttendees(attendees.filter((x) => x.address !== a.address))} />}
                />
              ))}
            </List>
          ) : null}
        </Stack>
        <TextField label={t('description')} multiline value={notes} onChange={setNotes} />
      </Stack>
    </Dialog>
  )
}
