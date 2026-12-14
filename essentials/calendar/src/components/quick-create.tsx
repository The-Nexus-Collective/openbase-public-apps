import { useEffect, useState } from 'react'
import { Button, Dialog, Form, Select, Stack, Switch, Text, TextField } from '@openbase/app-sdk/ui'
import type { CalendarSummary } from '../../shared/calendar'
import { addDays, dayString, fromLocal, localInput, whenText, type Prefs } from '../cal'
import type { T } from '../i18n'
import { useEventActions } from './actions'
import type { Draft } from './editor'

const DURATION_PRESETS = [
  { minutes: 15, key: 'dur15m' },
  { minutes: 30, key: 'dur30m' },
  { minutes: 45, key: 'dur45m' },
  { minutes: 60, key: 'dur1h' },
  { minutes: 90, key: 'dur90m' },
] as const

type Props = {
  draft: Draft | null
  calendar: string
  calendars: CalendarSummary[]
  prefs: Prefs
  i18n: T
  onClose: () => void
  onMore: (draft: Draft, calendar: string) => void
}

export function QuickCreate({ draft, calendar, calendars, prefs, i18n, onClose, onMore }: Props) {
  const { t, locale } = i18n
  const actions = useEventActions(i18n)
  const [title, setTitle] = useState('')
  const [cal, setCal] = useState(calendar)
  const [allDay, setAllDay] = useState(false)
  const [startIso, setStartIso] = useState('')
  const [endIso, setEndIso] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setTitle('')
    setCal(calendar)
    setAllDay(draft?.allDay ?? false)
    setStartIso(draft?.start ?? '')
    setEndIso(draft?.end ?? '')
  }, [draft, calendar])

  if (!draft) return <Dialog open={false} title="" onClose={onClose} />
  const baseDraft: Draft = { ...draft, start: startIso || draft.start, end: endIso || draft.end }
  const current = allDay === draft.allDay ? baseDraft : allDay ? toAllDay(baseDraft) : toTimed(baseDraft, prefs.duration)
  const durationMinutes = !current.allDay ? Math.round((new Date(current.end).getTime() - new Date(current.start).getTime()) / 60_000) : 0
  const own = calendars.filter((c) => !c.readOnly && (c.own || c.canSend))

  const setDuration = (minutes: number) => {
    const startMs = new Date(current.start).getTime()
    setStartIso(current.start)
    setEndIso(new Date(startMs + minutes * 60_000).toISOString())
  }

  const save = async () => {
    if (saving) return
    setSaving(true)
    const ok = await actions.save({
      calendar: cal,
      event: {
        title: title.trim(),
        start: current.start,
        end: current.end,
        allDay: current.allDay,
        transparent: current.allDay,
        reminders: current.allDay ? (draft.reminders.length ? [1440] : []) : draft.reminders,
      },
    })
    setSaving(false)
    if (ok) onClose()
  }

  const startLocal = !current.allDay ? localInput(current.start) : null

  return (
    <Dialog
      open
      size="sm"
      title={t('newEvent')}
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" onPress={() => onMore({ ...current, title }, cal)}>
            {t('moreOptions')}
          </Button>
          <Button variant="primary" loading={saving} onPress={() => void save()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void save()}>
        <Stack gap="sm">
          <TextField label={t('title')} placeholder={t('addTitle')} value={title} onChange={setTitle} autoFocus />
          <Text size="sm" tone="muted">{whenText(current, locale)}</Text>
          {!current.allDay && startLocal ? (
            <Stack gap="xs">
              <TextField
                label={t('startTime')}
                type="time"
                step="900"
                value={startLocal.time}
                onChange={(time) => {
                  if (!time) return
                  const nextStart = fromLocal(startLocal.date, time)
                  setStartIso(nextStart)
                  setEndIso(new Date(new Date(nextStart).getTime() + Math.max(15, durationMinutes) * 60_000).toISOString())
                }}
              />
              <Stack direction="horizontal" gap="xs" align="center" wrap>
                <Text size="xs" tone="muted">{t('durationLabel')}</Text>
                {DURATION_PRESETS.map((p) => (
                  <Button
                    key={p.minutes}
                    size="sm"
                    variant={durationMinutes === p.minutes ? 'primary' : 'secondary'}
                    onPress={() => setDuration(p.minutes)}
                  >
                    {t(p.key)}
                  </Button>
                ))}
              </Stack>
            </Stack>
          ) : null}
          <Switch label={t('allDay')} checked={allDay} onChange={setAllDay} />
          {own.length > 1 ? <Select label={t('calendar')} value={cal} options={own.map((c) => ({ value: c.id, label: c.own ? c.name : `${c.name} · ${c.accountName}` }))} onChange={setCal} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

function toAllDay(d: Draft): Draft {
  const day = dayString(new Date(d.start))
  return { ...d, allDay: true, start: day, end: addDays(day, 1) }
}

function toTimed(d: Draft, duration: number): Draft {
  const start = fromLocal(d.start.slice(0, 10), '09:00')
  return { ...d, allDay: false, start, end: new Date(new Date(start).getTime() + duration * 60_000).toISOString() }
}
