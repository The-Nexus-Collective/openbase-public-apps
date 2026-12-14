import { useEffect, useMemo, useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Banner, Badge, Button, Dialog, Divider, Form, List, ListItem, Select, SegmentedControl, Stack, Switch, Text, TextField, Toggle, Toolbar } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { isOwnVideo, type Busy, type CalendarSummary, type EventDetail, type EventInput, type Occurrence, type Repeat, type Suggestion } from '../../shared/calendar'
import { addDays, DAY_CODES, dayString, fmt, fromLocal, localInput, nthOfMonth, parseDay, rruleOf, type CalendarLook, type Prefs } from '../cal'
import type { T } from '../i18n'
import { askScope, useEventActions } from './actions'

export type Draft = {
  title: string
  start: string
  end: string
  allDay: boolean
  location: string
  description: string
  guests: { address: string; name?: string; optional?: boolean }[]
  video: boolean
  transparent: boolean
  reminders: number[]
  rrule: string | null
}

export type EditorRequest = { mode: 'new' | 'edit' | 'duplicate'; calendar: string; occurrence?: Occurrence; draft: Draft }

export function draftFrom(o: Occurrence, detail: EventDetail | null): Draft {
  return {
    title: o.title,
    start: o.start,
    end: o.end,
    allDay: o.allDay,
    location: o.location,
    description: o.description,
    guests: o.guests.map((g) => ({ address: g.address, name: g.name, optional: g.optional })),
    video: o.conferences.some(isOwnVideo),
    transparent: o.transparent,
    reminders: detail?.reminders ?? [],
    rrule: detail?.rrule ?? null,
  }
}

export function reminderLabel(m: number, t: T['t']): string {
  if (m === 0) return t('atStart')
  if (m < 60) return t('minutesBefore', { n: m })
  if (m === 60) return t('hourBefore')
  if (m % 10080 === 0 && m === 10080) return t('weekBefore')
  if (m % 1440 === 0) return m === 1440 ? t('dayBefore') : t('daysBefore', { n: m / 1440 })
  if (m % 60 === 0) return t('hoursBefore', { n: m / 60 })
  return t('minutesBefore', { n: m })
}

const REMINDERS_TIMED = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080]
const REMINDERS_ALLDAY = [0, 1440, 2880, 10080]

function weekdayName(day: string, locale: string) {
  return fmt(locale).weekday.format(parseDay(day))
}

function presets(start: string, locale: string, t: T['t']) {
  const day = start.slice(0, 10)
  const d = parseDay(day)
  const code = DAY_CODES[d.getDay()]!
  const { n, last } = nthOfMonth(day)
  const ord = t('ordinals').split(',')[n - 1] ?? String(n)
  const wd = weekdayName(day, locale)
  const list: { value: string; label: string }[] = [
    { value: '', label: t('once') },
    { value: 'FREQ=DAILY', label: t('daily') },
    { value: `FREQ=WEEKLY;BYDAY=${code}`, label: t('weeklyOn', { day: wd }) },
    ...(n <= 4 ? [{ value: `FREQ=MONTHLY;BYDAY=${n}${code}`, label: t('monthlyOn', { nth: ord, day: wd }) }] : []),
    ...(last ? [{ value: `FREQ=MONTHLY;BYDAY=-1${code}`, label: t('monthlyOnLast', { day: wd }) }] : []),
    { value: `FREQ=YEARLY`, label: t('yearlyOn', { date: fmt(locale).dateNum.format(d) }) },
    { value: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', label: t('weekdays') },
  ]
  return list
}

export function describeRule(rrule: string | null, start: string, locale: string, t: T['t']): string {
  if (!rrule) return t('once')
  const preset = presets(start, locale, t).find((p) => p.value && p.value === rrule)
  if (preset) return preset.label
  const parts = Object.fromEntries(rrule.split(';').map((p) => p.split('=') as [string, string]))
  const interval = Number(parts.INTERVAL ?? 1)
  const unit = { DAILY: t('unitDay'), WEEKLY: t('unitWeek'), MONTHLY: t('unitMonth'), YEARLY: t('unitYear') }[parts.FREQ ?? 'DAILY'] ?? ''
  const days = parts.BYDAY
    ? parts.BYDAY.split(',')
        .map((c) => {
          const code = c.replace(/^[+-]?\d+/, '')
          const i = DAY_CODES.indexOf(code as (typeof DAY_CODES)[number])
          return i >= 0 ? new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(2024, 0, 7 + i)) : c
        })
        .join(', ')
    : ''
  let text = `${t('every')} ${interval > 1 ? `${interval} ` : ''}${unit}`
  if (days) text += ` · ${days}`
  if (parts.COUNT) text += ` · ${parts.COUNT} ${t('occurrences')}`
  if (parts.UNTIL) {
    const u = parts.UNTIL
    text += ` · ${t('ends')} ${fmt(locale).dateNumYear.format(new Date(Number(u.slice(0, 4)), Number(u.slice(4, 6)) - 1, Number(u.slice(6, 8))))}`
  }
  return text
}

function repeatFrom(rrule: string | null, start: string): Repeat {
  const day = start.slice(0, 10)
  const base: Repeat = { freq: 'WEEKLY', interval: 1, byDay: [DAY_CODES[parseDay(day).getDay()]!], setpos: null, until: null, count: null }
  if (!rrule) return base
  const parts = Object.fromEntries(rrule.split(';').map((p) => p.split('=') as [string, string]))
  const freq = (parts.FREQ as Repeat['freq']) ?? 'WEEKLY'
  const byDayRaw = parts.BYDAY ? parts.BYDAY.split(',') : []
  const m = freq === 'MONTHLY' && byDayRaw.length === 1 ? /^([+-]?\d+)([A-Z]{2})$/.exec(byDayRaw[0]!) : null
  return {
    freq,
    interval: Number(parts.INTERVAL ?? 1) || 1,
    byDay: m ? [m[2]!] : byDayRaw.length ? byDayRaw : freq === 'WEEKLY' ? base.byDay : [],
    setpos: m ? Number(m[1]) : null,
    until: parts.UNTIL ? `${parts.UNTIL.slice(0, 4)}-${parts.UNTIL.slice(4, 6)}-${parts.UNTIL.slice(6, 8)}` : null,
    count: parts.COUNT ? Number(parts.COUNT) : null,
  }
}

function CustomRepeat({ open, rrule, start, i18n, onClose, onDone }: { open: boolean; rrule: string | null; start: string; i18n: T; onClose: () => void; onDone: (rrule: string) => void }) {
  const { t, locale } = i18n
  const [r, setR] = useState<Repeat>(() => repeatFrom(rrule, start))
  const [end, setEnd] = useState<'never' | 'on' | 'after'>(r.count ? 'after' : r.until ? 'on' : 'never')
  useEffect(() => {
    if (!open) return
    const next = repeatFrom(rrule, start)
    setR(next)
    setEnd(next.count ? 'after' : next.until ? 'on' : 'never')
  }, [open, rrule, start])
  const day = start.slice(0, 10)
  const { n, last } = nthOfMonth(day)
  const code = DAY_CODES[parseDay(day).getDay()]!
  const short = (i: number) => new Intl.DateTimeFormat(locale, { weekday: 'narrow' }).format(new Date(2024, 0, 7 + i))
  const finish = () => {
    const value: Repeat = { ...r, count: end === 'after' ? Math.max(1, r.count ?? 10) : null, until: end === 'on' ? (r.until ?? addDays(day, 90)) : null }
    if (value.freq === 'WEEKLY' && !value.byDay.length) value.byDay = [code]
    if (value.freq !== 'WEEKLY' && value.freq !== 'MONTHLY') value.byDay = []
    if (value.freq !== 'MONTHLY') value.setpos = null
    onDone(rruleOf(value))
  }
  return (
    <Dialog open={open} title={t('customRepeat')} size="sm" onClose={onClose} actions={<><Button variant="ghost" onPress={onClose}>{t('cancel')}</Button><Button variant="primary" onPress={finish}>{t('done')}</Button></>}>
      <Stack gap="md">
        <Stack direction="horizontal" gap="sm" align="end">
          <TextField label={t('every')} type="number" min="1" max="99" value={String(r.interval)} onChange={(v) => setR({ ...r, interval: Math.max(1, Math.min(99, Number(v) || 1)) })} />
          <Select
            label=" "
            value={r.freq}
            options={[
              { value: 'DAILY', label: t('unitDay') },
              { value: 'WEEKLY', label: t('unitWeek') },
              { value: 'MONTHLY', label: t('unitMonth') },
              { value: 'YEARLY', label: t('unitYear') },
            ]}
            onChange={(v) => setR({ ...r, freq: v as Repeat['freq'], byDay: v === 'WEEKLY' ? [code] : [], setpos: null })}
          />
        </Stack>
        {r.freq === 'WEEKLY' ? (
          <Stack gap="xs">
            <Text size="sm" weight="medium">{t('onDays')}</Text>
            <Toolbar label={t('onDays')}>
              {[1, 2, 3, 4, 5, 6, 0].map((i) => (
                <Toggle key={i} label={short(i)} pressed={r.byDay.includes(DAY_CODES[i]!)} onChange={(on) => setR({ ...r, byDay: on ? [...r.byDay, DAY_CODES[i]!] : r.byDay.filter((x) => x !== DAY_CODES[i]) })} />
              ))}
            </Toolbar>
          </Stack>
        ) : null}
        {r.freq === 'MONTHLY' ? (
          <Select
            label={t('repeat')}
            value={r.setpos != null ? `${r.setpos}` : 'date'}
            options={[
              { value: 'date', label: t('monthlyOnDate', { date: parseDay(day).getDate() }) },
              ...(n <= 4 ? [{ value: String(n), label: presets(start, locale, t).find((p) => p.value === `FREQ=MONTHLY;BYDAY=${n}${code}`)?.label ?? '' }] : []),
              ...(last ? [{ value: '-1', label: t('monthlyOnLast', { day: weekdayName(day, locale) }) }] : []),
            ]}
            onChange={(v) => setR({ ...r, setpos: v === 'date' ? null : Number(v), byDay: v === 'date' ? [] : [code] })}
          />
        ) : null}
        <SegmentedControl
          label={t('ends')}
          value={end}
          options={[
            { value: 'never', label: t('never') },
            { value: 'on', label: t('onDate') },
            { value: 'after', label: t('after') },
          ]}
          onChange={(v) => setEnd(v as typeof end)}
        />
        {end === 'on' ? <TextField label={t('onDate')} type="date" value={r.until ?? addDays(day, 90)} min={day} onChange={(v) => setR({ ...r, until: v || null })} /> : null}
        {end === 'after' ? <TextField label={t('after')} type="number" min="1" max="999" suffix={t('occurrences')} value={String(r.count ?? 10)} onChange={(v) => setR({ ...r, count: Math.max(1, Math.min(999, Number(v) || 1)) })} /> : null}
      </Stack>
    </Dialog>
  )
}

function useDebounced<V>(value: V, ms: number): V {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return v
}

const ADDRESS = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/

function overlaps(busy: Busy[] | null | undefined, start: string, end: string): Busy | null {
  if (!busy) return null
  return busy.find((b) => b.start < end && b.end > start) ?? null
}

type Props = {
  request: EditorRequest | null
  calendars: CalendarSummary[]
  looks: Map<string, CalendarLook>
  prefs: Prefs
  i18n: T
  onClose: () => void
}

export function EventEditor({ request, calendars, looks, prefs, i18n, onClose }: Props) {
  const { t, locale } = i18n
  const actions = useEventActions(i18n)
  const [d, setD] = useState<Draft | null>(request?.draft ?? null)
  const [calendar, setCalendar] = useState(request?.calendar ?? '')
  const [guestText, setGuestText] = useState('')
  const [custom, setCustom] = useState(false)
  const [saving, setSaving] = useState(false)
  const [touched, setTouched] = useState(false)
  const occ = request?.occurrence
  const detail = useReadAction<EventDetail>(app, 'event', request?.mode === 'edit' && occ ? { calendar: occ.calendar, uid: occ.uid } : null, { collections: [] })
  const initial = useMemo(() => {
    if (!request) return null
    if (request.mode === 'new') return request.draft
    return detail.data && occ ? draftFrom(occ, detail.data) : request.draft
  }, [request, detail.data, occ])

  useEffect(() => {
    if (!request) return
    setD(request.draft)
    setCalendar(request.calendar)
    setGuestText('')
    setTouched(false)
  }, [request])

  useEffect(() => {
    if (request?.mode === 'edit' && detail.data && occ && !touched) setD(draftFrom(occ, detail.data))
  }, [detail.data, request, occ, touched])

  const query = useDebounced(guestText.trim(), 180)
  const suggestions = useReadAction<{ items: Suggestion[] }>(app, 'suggest', query.length >= 1 ? { query } : null, { collections: [] })
  const guestAddresses = (d?.guests ?? []).map((g) => g.address)
  const fbRange = d && !d.allDay ? { from: new Date(new Date(d.start).getTime() - 12 * 3_600_000).toISOString(), to: new Date(new Date(d.end).getTime() + 12 * 3_600_000).toISOString() } : null
  const fb = useReadAction<{ items: { address: string; busy: Busy[] | null }[] }>(app, 'freeBusy', fbRange && guestAddresses.length ? { addresses: guestAddresses.slice(0, 50), ...fbRange } : null, { collections: [] })

  if (!request || !d) return <Dialog open={false} title="" onClose={onClose} />

  const readOnly = request.mode === 'edit' && occ ? !occ.editable : false
  const cal = calendars.find((c) => c.id === calendar)
  const writable = calendars.filter((c) => !c.readOnly && (c.canSend || !d.guests.length))
  const change = (patch: Partial<Draft>) => {
    setTouched(true)
    setD({ ...d, ...patch })
  }
  const start = d.allDay ? { date: d.start.slice(0, 10), time: '09:00' } : localInput(d.start)
  const endLocal = d.allDay ? { date: addDays(d.end.slice(0, 10), -1), time: '10:00' } : localInput(d.end)
  const lengthMs = d.allDay ? 0 : new Date(d.end).getTime() - new Date(d.start).getTime()

  const setStartDate = (date: string) => {
    if (!date) return
    if (d.allDay) {
      const days = Math.max(1, Math.round((parseDay(d.end.slice(0, 10)).getTime() - parseDay(d.start.slice(0, 10)).getTime()) / 86_400_000))
      change({ start: date, end: addDays(date, days) })
    } else {
      const s = fromLocal(date, start.time)
      change({ start: s, end: new Date(new Date(s).getTime() + lengthMs).toISOString() })
    }
  }
  const setStartTime = (time: string) => {
    if (!time) return
    const s = fromLocal(start.date, time)
    change({ start: s, end: new Date(new Date(s).getTime() + lengthMs).toISOString() })
  }
  const setEndDate = (date: string) => {
    if (!date) return
    if (d.allDay) change({ end: addDays(date < d.start.slice(0, 10) ? d.start.slice(0, 10) : date, 1) })
    else {
      const e = fromLocal(date, endLocal.time)
      change({ end: e < d.start ? new Date(new Date(d.start).getTime() + 30 * 60_000).toISOString() : e })
    }
  }
  const setEndTime = (time: string) => {
    if (!time) return
    let e = fromLocal(endLocal.date, time)
    if (e <= d.start) e = fromLocal(addDays(endLocal.date, endLocal.date === start.date ? 1 : 0), time)
    change({ end: e })
  }
  const setAllDay = (on: boolean) => {
    if (on) {
      const s = localInput(d.start).date
      const lastDay = localInput(new Date(new Date(d.end).getTime() - 1).toISOString()).date
      change({ allDay: true, start: s, end: addDays(lastDay < s ? s : lastDay, 1), reminders: prefs.reminder >= 0 ? [1440] : [] })
    } else {
      const s = fromLocal(d.start.slice(0, 10), '09:00')
      change({ allDay: false, start: s, end: new Date(new Date(s).getTime() + prefs.duration * 60_000).toISOString(), reminders: prefs.reminder >= 0 ? [prefs.reminder] : [] })
    }
  }

  const addGuest = (s: { address: string; name?: string }) => {
    const address = s.address.trim().toLowerCase()
    if (!ADDRESS.test(address) || d.guests.some((g) => g.address === address)) {
      setGuestText('')
      return
    }
    const guests = [...d.guests, { address, ...(s.name ? { name: s.name } : {}) }]
    const firstGuests = !d.guests.length && request.mode === 'new'
    change({ guests, ...(firstGuests && prefs.video ? { video: true } : {}) })
    setGuestText('')
  }

  const presetList = presets(d.start, locale, t)
  const repeatValue = d.rrule ?? ''
  const repeatOptions = presetList.some((p) => p.value === repeatValue) ? presetList : [...presetList, { value: repeatValue, label: describeRule(d.rrule, d.start, locale, t) }]
  const reminderChoices = d.allDay ? REMINDERS_ALLDAY : REMINDERS_TIMED

  async function submit() {
    if (!d || !initial || !request) return
    let event: EventInput
    if (request.mode === 'edit') {
      event = {}
      if (d.title !== initial.title) event.title = d.title
      if (d.start !== initial.start || d.end !== initial.end || d.allDay !== initial.allDay) Object.assign(event, { start: d.start, end: d.end, allDay: d.allDay })
      if (d.location !== initial.location) event.location = d.location
      if (d.description !== initial.description) event.description = d.description
      if (JSON.stringify(d.guests) !== JSON.stringify(initial.guests)) event.guests = d.guests
      if (d.video !== initial.video) event.video = d.video
      if (d.transparent !== initial.transparent) event.transparent = d.transparent
      if (JSON.stringify(d.reminders) !== JSON.stringify(initial.reminders)) event.reminders = d.reminders
      if ((d.rrule ?? null) !== (initial.rrule ?? null)) event.rrule = d.rrule
      if (!Object.keys(event).length && calendar === request.calendar) return onClose()
    } else {
      event = { title: d.title, start: d.start, end: d.end, allDay: d.allDay, location: d.location, description: d.description, guests: d.guests, video: d.video && d.guests.length > 0 ? true : d.video, transparent: d.transparent, reminders: d.reminders, ...(d.rrule ? { rrule: d.rrule } : {}) }
    }
    let scope: 'one' | 'following' | 'all' = 'all'
    if (request.mode === 'edit' && occ?.recurring && occ.recurrenceId && !readOnly) {
      const ruleChanged = event.rrule !== undefined
      const s = await askScope('edit', true)
      if (!s) return
      scope = ruleChanged && s === 'one' ? 'all' : s
    }
    setSaving(true)
    const ok = await actions.save({ calendar: request.mode === 'edit' ? request.calendar : calendar, ...(request.mode === 'edit' && occ ? { uid: occ.uid, occurrence: occ } : {}), event, scope, ...(request.mode === 'edit' && calendar !== request.calendar ? { moveTo: calendar } : {}) })
    setSaving(false)
    if (ok) onClose()
  }

  const fbItems = new Map((fb.data?.items ?? []).map((x) => [x.address, x.busy]))
  const timeF = fmt(locale).time
  const durationMinutes = !d.allDay ? Math.round(lengthMs / 60_000) : 0
  const conflicts = !d.allDay && fb.data ? d.guests.filter((g) => overlaps(fbItems.get(g.address), d.start, d.end)).length : 0
  const durationPresets = [
    { minutes: 15, label: t('dur15m') },
    { minutes: 30, label: t('dur30m') },
    { minutes: 45, label: t('dur45m') },
    { minutes: 60, label: t('dur1h') },
    { minutes: 90, label: t('dur90m') },
  ]

  return (
    <>
      <Dialog
        open
        title={request.mode === 'edit' ? t('edit') : t('newEvent')}
        size="lg"
        header={conflicts > 0 ? <Badge tone="warning">{t('conflictCount', { n: conflicts })}</Badge> : undefined}
        onClose={onClose}
        actions={
          <>
            <Button variant="ghost" onPress={onClose}>
              {t('cancel')}
            </Button>
            <Button variant="primary" loading={saving} onPress={() => void submit()}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Stack gap="md">
          {readOnly ? <Banner tone="info">{t('noAccessEdit')}</Banner> : null}
          <TextField label={t('title')} placeholder={t('addTitle')} value={d.title} disabled={readOnly} onChange={(v) => change({ title: v })} />
          <Stack direction="horizontal" gap="sm" wrap align="end">
            <TextField label={t('start')} type="date" value={start.date} disabled={readOnly} onChange={setStartDate} />
            {!d.allDay ? <TextField label={t('startTime')} type="time" step="900" value={start.time} disabled={readOnly} onChange={setStartTime} /> : null}
            {!d.allDay ? <TextField label={t('endTime')} type="time" step="900" value={endLocal.time} disabled={readOnly} onChange={setEndTime} /> : null}
            <TextField label={t('end')} type="date" value={endLocal.date} min={start.date} disabled={readOnly} onChange={setEndDate} />
          </Stack>
          {!d.allDay && !readOnly ? (
            <Stack direction="horizontal" gap="xs" align="center" wrap>
              <Text size="xs" tone="muted">{t('durationLabel')}</Text>
              {durationPresets.map((p) => (
                <Button
                  key={p.minutes}
                  size="sm"
                  variant={durationMinutes === p.minutes ? 'primary' : 'secondary'}
                  onPress={() => change({ end: new Date(new Date(d.start).getTime() + p.minutes * 60_000).toISOString() })}
                >
                  {p.label}
                </Button>
              ))}
            </Stack>
          ) : null}
          <Stack direction="horizontal" gap="md" wrap align="center">
            <Switch label={t('allDay')} checked={d.allDay} disabled={readOnly} onChange={setAllDay} />
            <Select
              label={t('repeat')}
              value={repeatValue}
              disabled={readOnly || (request.mode === 'edit' && occ?.recurring === true && !detail.data)}
              options={[...repeatOptions, { value: '__custom', label: t('custom') }]}
              onChange={(v) => (v === '__custom' ? setCustom(true) : change({ rrule: v || null }))}
            />
          </Stack>
          <Divider />
          <Stack direction="horizontal" gap="md" wrap>
            <Select
              label={t('calendar')}
              value={calendar}
              disabled={readOnly || (request.mode === 'edit' && d.guests.length > 0)}
              options={writable.map((c) => ({ value: c.id, label: c.own ? c.name : `${c.name} · ${c.accountName}`, icon: 'calendar', description: looks.get(c.id)?.color }))}
              onChange={setCalendar}
            />
            <Select
              label={t('showAs')}
              value={d.transparent ? 'free' : 'busy'}
              disabled={readOnly}
              options={[
                { value: 'busy', label: t('busy') },
                { value: 'free', label: t('free') },
              ]}
              onChange={(v) => change({ transparent: v === 'free' })}
            />
          </Stack>
          <Switch label={t('addVideo')} description={d.video ? t('joinHint') : undefined} checked={d.video} disabled={readOnly} onChange={(v) => change({ video: v })} />
          <TextField label={t('location')} placeholder={t('addLocation')} value={d.location} disabled={readOnly} onChange={(v) => change({ location: v })} />
          <Stack gap="xs">
            {!readOnly ? (
              <Form onSubmit={() => (suggestions.data?.items[0] && !ADDRESS.test(guestText.trim()) ? addGuest(suggestions.data.items[0]) : addGuest({ address: guestText }))}>
                <TextField label={t('guests')} placeholder={t('addGuests')} description={t('addGuestHint')} type="email" value={guestText} onChange={setGuestText} />
              </Form>
            ) : (
              <Text weight="medium">{t('guests')}</Text>
            )}
            {guestText.trim() && suggestions.data?.items.length ? (
              <List>
                {suggestions.data.items
                  .filter((s) => !guestAddresses.includes(s.address))
                  .map((s) => (
                    <ListItem key={s.address} title={s.name || s.address} subtitle={s.name ? s.address : undefined} icon={s.source === 'directory' ? 'users' : 'user'} onPress={() => addGuest(s)} />
                  ))}
              </List>
            ) : null}
            {d.guests.length ? (
              <List>
                {cal ? <ListItem title={cal.accountName} subtitle={`${cal.addresses[0] ?? ''} · ${t('organizer')}`} icon="user" /> : null}
                {d.guests.map((g) => {
                  const busy = fbItems.get(g.address)
                  const hit = overlaps(busy, d.start, d.end)
                  const meta = d.allDay || !fb.data ? undefined : busy === null || busy === undefined ? t('unknownAvailability') : hit ? t('conflictsAt', { time: `${timeF.format(new Date(hit.start))}–${timeF.format(new Date(hit.end))}` }) : t('available')
                  return (
                    <ListItem
                      key={g.address}
                      title={g.name || g.address}
                      subtitle={[g.name ? g.address : '', g.optional ? t('optional') : ''].filter(Boolean).join(' · ') || undefined}
                      meta={meta}
                      icon="user"
                      marker={hit ? 'clock' : undefined}
                      markerLabel={hit ? t('unavailable') : undefined}
                      menu={readOnly ? undefined : [{ id: 'optional', label: g.optional ? t('makeRequired') : t('makeOptional'), icon: 'user' }, { id: 'remove', label: t('remove'), icon: 'x', tone: 'danger' }]}
                      onMenuSelect={(id) => (id === 'remove' ? change({ guests: d.guests.filter((x) => x.address !== g.address) }) : change({ guests: d.guests.map((x) => (x.address === g.address ? { ...x, optional: !x.optional } : x)) }))}
                    />
                  )
                })}
              </List>
            ) : null}
            {d.guests.some((g) => fbItems.get(g.address) === null) ? (
              <Text tone="muted" size="sm">
                {t('inviteExternal')}
              </Text>
            ) : null}
          </Stack>
          <Stack gap="xs">
            {d.reminders.map((m, i) => (
              <Stack key={i} direction="horizontal" gap="sm" align="end">
                <Select
                  label={i === 0 ? t('reminder') : undefined}
                  value={String(m)}
                  options={Array.from(new Set([...reminderChoices, m])).sort((a, b) => a - b).map((x) => ({ value: String(x), label: reminderLabel(x, t) }))}
                  onChange={(v) => change({ reminders: d.reminders.map((x, j) => (j === i ? Number(v) : x)) })}
                />
                <Button variant="ghost" icon="x" label={t('remove')} onPress={() => change({ reminders: d.reminders.filter((_, j) => j !== i) })} />
              </Stack>
            ))}
            {d.reminders.length < 5 ? (
              <Button variant="ghost" icon="bell" onPress={() => change({ reminders: [...d.reminders, d.allDay ? 1440 : d.reminders.length ? 60 : 10] })}>
                {d.reminders.length ? t('reminder') : t('noReminder')}
              </Button>
            ) : null}
          </Stack>
          <TextField label={t('description')} placeholder={t('addDescription')} multiline value={d.description} disabled={readOnly} onChange={(v) => change({ description: v })} />
        </Stack>
      </Dialog>
      <CustomRepeat open={custom} rrule={d.rrule} start={d.start} i18n={i18n} onClose={() => setCustom(false)} onDone={(r) => { setCustom(false); change({ rrule: r }) }} />
    </>
  )
}

export function newDraft(start: string, end: string, allDay: boolean, prefs: Prefs): Draft {
  return { title: '', start, end, allDay, location: '', description: '', guests: [], video: false, transparent: allDay, reminders: prefs.reminder >= 0 ? [allDay ? 1440 : prefs.reminder] : [], rrule: null }
}

export { dayString }
