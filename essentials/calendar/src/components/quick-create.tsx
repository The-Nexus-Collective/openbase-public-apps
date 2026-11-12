import { useEffect, useState } from 'react'
import { Button, Dialog, Form, Select, Stack, Switch, Text, TextField } from '@openbase/app-sdk/ui'
import type { CalendarSummary } from '../../shared/calendar'
import { addDays, dayString, fromLocal, whenText, type Prefs } from '../cal'
import type { T } from '../i18n'
import { useEventActions } from './actions'
import type { Draft } from './editor'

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
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setTitle('')
    setCal(calendar)
    setAllDay(draft?.allDay ?? false)
  }, [draft, calendar])

  if (!draft) return <Dialog open={false} title="" onClose={onClose} />
  const current = allDay === draft.allDay ? draft : allDay ? toAllDay(draft) : toTimed(draft, prefs.duration)
  const own = calendars.filter((c) => c.own || c.canSend)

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
        <Stack gap="md">
          <TextField label={t('title')} placeholder={t('addTitle')} value={title} onChange={setTitle} />
          <Text tone="muted">{whenText(current, locale)}</Text>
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
