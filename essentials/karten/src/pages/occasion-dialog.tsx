import { useEffect, useState } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, Grid, Select, Stack, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { OCCASION_KINDS, type OccasionKind } from '../../shared/catalog'
import { DEFAULT_REMIND_DAYS } from '../../shared/occasions'
import { OCCASIONS_QUERY, PEOPLE_QUERY } from '../data'
import { useStrings } from '../i18n'

type Draft = { title: string; kind: OccasionKind; date: string; yearly: boolean; remindDays: string; recipient: string }

const NOBODY = '-'

/** Adds an occasion, or changes one when `editing` names it. */
export function OccasionDialog({ open, editing, recipient, onClose }: { open: boolean; editing?: string | null; recipient?: string | null; onClose: () => void }) {
  const t = useStrings()
  const { items: occasions, insert, update, remove } = useCollection(app, 'occasions', OCCASIONS_QUERY)
  const { items: people } = useCollection(app, 'recipients', PEOPLE_QUERY)
  const current = editing ? occasions.find((o) => o.id === editing) : undefined
  const [draft, setDraft] = useState<Draft>({ title: '', kind: 'birthday', date: '', yearly: true, remindDays: String(DEFAULT_REMIND_DAYS), recipient: recipient ?? NOBODY })

  useEffect(() => {
    if (!open) return
    setDraft(
      current
        ? { title: current.title, kind: current.kind, date: current.date.slice(0, 10), yearly: !!current.yearly, remindDays: String(current.remindDays ?? DEFAULT_REMIND_DAYS), recipient: current.recipient ?? NOBODY }
        : { title: '', kind: 'birthday', date: '', yearly: true, remindDays: String(DEFAULT_REMIND_DAYS), recipient: recipient ?? NOBODY },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing])

  const days = Number(draft.remindDays)
  const valid = draft.title.trim() && /^\d{4}-\d{2}-\d{2}$/.test(draft.date) && Number.isInteger(days) && days >= 0 && days <= 60
  const data = { title: draft.title.trim(), kind: draft.kind, date: draft.date, yearly: draft.yearly, remindDays: days, recipient: draft.recipient === NOBODY ? null : draft.recipient }

  const submit = async () => {
    try {
      if (current) await update(current.id, data)
      else await insert(data)
      onClose()
    } catch {
      void notify(t.common.error)
    }
  }

  const drop = async () => {
    if (!current) return
    try {
      await remove(current.id)
      onClose()
    } catch {
      void notify(t.common.error)
    }
  }

  return (
    <Dialog
      open={open}
      title={current ? current.title : t.occasions.add}
      onClose={onClose}
      actions={
        <>
          {current ? <Button variant="danger" label={t.common.delete} onPress={() => void drop()} /> : null}
          <Button variant="ghost" label={t.common.cancel} onPress={onClose} />
          <Button variant="primary" label={current ? t.common.save : t.common.create} disabled={!valid} onPress={() => void submit()} />
        </>
      }
    >
      <Stack gap="md">
        <TextField label={t.occasions.title} placeholder={t.occasions.titlePlaceholder} value={draft.title} autoFocus onChange={(v) => setDraft({ ...draft, title: v })} />
        <Grid columns={2} gap="sm">
          <Select label={t.occasions.kind} value={draft.kind} options={OCCASION_KINDS.map((k) => ({ value: k, label: t.occasions.kinds[k] ?? k }))} onChange={(v) => setDraft({ ...draft, kind: v as OccasionKind })} />
          <TextField label={t.occasions.date} type="date" value={draft.date} onChange={(v) => setDraft({ ...draft, date: v })} />
        </Grid>
        <Select
          label={t.occasions.recipient}
          value={draft.recipient}
          searchable
          options={[{ value: NOBODY, label: t.create.noRecipient }, ...people.map((p) => ({ value: p.id, label: p.name }))]}
          onChange={(v) => setDraft({ ...draft, recipient: v })}
        />
        <Grid columns={2} gap="sm">
          <Checkbox label={t.occasions.yearly} checked={draft.yearly} onChange={(v) => setDraft({ ...draft, yearly: v })} />
          <TextField label={t.occasions.remind} type="number" min="0" max="60" value={draft.remindDays} onChange={(v) => setDraft({ ...draft, remindDays: v })} />
        </Grid>
      </Stack>
    </Dialog>
  )
}
