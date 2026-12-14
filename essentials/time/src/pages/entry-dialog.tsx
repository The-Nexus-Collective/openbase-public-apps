import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Form, Stack, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { addDays } from '../../shared/time'
import { attempt, deviceZone, instant, localParts, useT } from '../i18n'

export type Editable = { id: string; start: string; end: string; breakMinutes: number | null; note: string | null }

/** Adds or changes one entry; an end before the start means the next day (a night shift). */
export function EntryDialog({ entry, day, person, onClose }: { entry: Editable | null; day: string; person?: string; onClose: () => void }) {
  const { t, locale } = useT()
  const save = useAction(app, 'saveEntry')
  const from = entry ? localParts(entry.start) : { day, time: '08:00' }
  const [date, setDate] = useState(from.day)
  const [start, setStart] = useState(from.time)
  const [end, setEnd] = useState(entry ? localParts(entry.end).time : '16:00')
  const [breakMinutes, setBreakMinutes] = useState(String(entry?.breakMinutes ?? 0))
  const [note, setNote] = useState(entry?.note ?? '')
  const [reason, setReason] = useState('')
  async function submit() {
    const endDay = end <= start ? addDays(date, 1) : date
    const ok = await attempt(t, () =>
      save.run({
        ...(entry ? { id: entry.id } : {}),
        ...(person ? { person } : {}),
        start: instant(date, start),
        end: instant(endDay, end),
        breakMinutes: Number(breakMinutes) || 0,
        timeZone: deviceZone(),
        note,
        reason,
      }),
      locale,
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      title={entry ? t('editEntry') : t('addEntry')}
      description={t('entryHint')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={save.loading} disabled={!date || !start || !end}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('day')} type="date" value={date} onChange={setDate} />
        <Stack direction="horizontal" wrap gap="md">
          <TextField label={t('start')} type="time" value={start} onChange={setStart} />
          <TextField label={t('end')} type="time" value={end} onChange={setEnd} description={end <= start ? t('endNextDay') : undefined} />
          <TextField label={t('breakMinutes')} type="number" min="0" max="720" value={breakMinutes} onChange={setBreakMinutes} />
        </Stack>
        <TextField label={t('note')} value={note} onChange={setNote} />
        <TextField label={t('reason')} description={t('reasonHint')} multiline value={reason} onChange={setReason} />
      </Form>
    </Dialog>
  )
}
