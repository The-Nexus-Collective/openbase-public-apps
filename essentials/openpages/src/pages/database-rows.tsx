import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Command, Dialog, Form, Menu, notify, PeopleField, Select, SelectionBar, Stack, Switch, Text, TextField, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app, { type DatabaseProperty } from '../../openbase.app'
import { fill, useStrings } from '../i18n'
import { errorText } from '../shared'

type Run = (call: () => Promise<unknown>, done?: string) => Promise<void>

const BULK_TYPES = ['text', 'number', 'date', 'select', 'multi', 'status', 'checkbox', 'url', 'email', 'phone', 'person']
export const bulkEditable = (p: DatabaseProperty) => BULK_TYPES.includes(p.type)

function bulkValue(p: DatabaseProperty, raw: string | string[]): unknown {
  if (Array.isArray(raw)) return raw
  if (raw === '') return null
  if (p.type === 'checkbox') return raw === 'yes'
  if (p.type === 'number') return Number(raw)
  if (p.type === 'multi') return [raw]
  return raw
}

function BulkValue({ p, value, onChange }: { p: DatabaseProperty; value: string | string[]; onChange: (v: string | string[]) => void }) {
  const t = useStrings()
  const text = typeof value === 'string' ? value : ''
  if (p.type === 'select' || p.type === 'status' || p.type === 'multi') return <Select label={t.filterValueLabel} value={text} options={[{ value: '', label: t.clearValue }, ...(p.options ?? []).map((o) => ({ value: o.id, label: o.label }))]} onChange={onChange} />
  if (p.type === 'checkbox') return <Select label={t.filterValueLabel} value={text || 'no'} options={[{ value: 'yes', label: t.yes }, { value: 'no', label: t.no }]} onChange={onChange} />
  if (p.type === 'person') return <PeopleField label={t.filterValueLabel} value={Array.isArray(value) ? value : []} onChange={onChange} />
  return <TextField label={t.filterValueLabel} type={p.type === 'number' ? 'number' : p.type === 'date' ? 'date' : p.type === 'url' ? 'url' : p.type === 'email' ? 'email' : 'text'} value={text} onChange={onChange} />
}

export function RowSelection({ selected, properties, writable, run, onClear }: { selected: string[]; properties: DatabaseProperty[]; writable: boolean; run: Run; onClear: () => void }) {
  const t = useStrings()
  const editRows = useAction<{ edited: number }>(app, 'editRows')
  const archiveRows = useAction<{ deleted: number }>(app, 'archiveRows')
  const duplicateRows = useAction<{ ids: string[] }>(app, 'duplicateRows')
  const [editing, setEditing] = useState<{ property: string; value: string | string[] } | null>(null)
  const editable = properties.filter(bulkEditable)
  const p = editing ? editable.find((x) => x.id === editing.property) : undefined
  if (!selected.length || !writable) return null
  const menu: MenuEntry[] = editable.map((x) => ({ id: x.id, label: x.name }))
  const save = () => {
    if (!editing || !p) return
    const value = bulkValue(p, editing.value)
    void run(async () => {
      const done = await editRows.run({ rows: selected, values: { [p.id]: value } })
      setEditing(null)
      void notify(fill(t.rowsEdited, { n: done.edited }))
    })
  }
  return (
    <>
      <SelectionBar count={selected.length} label={fill(t.selectedRows, { n: selected.length })} onClear={onClear}>
        {menu.length ? <Menu label={t.editProperty} icon="edit" items={menu} onSelect={(property) => setEditing({ property, value: properties.find((x) => x.id === property)?.type === 'person' ? [] : '' })} /> : null}
        <Button icon="copy" onPress={() => void run(async () => {
          const done = await duplicateRows.run({ rows: selected.slice(0, 50) })
          onClear()
          void notify(fill(t.rowsDuplicated, { n: done.ids.length }))
        })}>
          {t.duplicate}
        </Button>
        <Button variant="danger" icon="trash" onPress={() => void run(async () => {
          const done = await archiveRows.run({ rows: selected })
          onClear()
          void notify(fill(t.rowsDeleted, { n: done.deleted }))
        })}>
          {t.archive}
        </Button>
      </SelectionBar>
      <Dialog
        open={editing !== null}
        title={p ? fill(t.editSelected, { name: p.name, n: selected.length }) : t.editProperty}
        onClose={() => setEditing(null)}
        actions={
          <>
            <Button onPress={() => setEditing(null)}>{t.cancel}</Button>
            <Button variant="primary" loading={editRows.loading} onPress={save}>
              {t.save}
            </Button>
          </>
        }
      >
        {p && editing ? <BulkValue p={p} value={editing.value} onChange={(value) => setEditing({ ...editing, value })} /> : null}
      </Dialog>
    </>
  )
}

export function DuplicateDatabase({ open, database, title, onClose }: { open: boolean; database: string; title: string; onClose: () => void }) {
  const t = useStrings()
  const navigate = useNavigate()
  const duplicate = useAction<{ id: string; copying: boolean }>(app, 'duplicateDatabase')
  const [draft, setDraft] = useState({ title: '', rows: true, views: true, automations: true, templates: true })
  useEffect(() => {
    if (open) setDraft({ title: fill(t.copyOf, { title }).slice(0, 300), rows: true, views: true, automations: true, templates: true })
  }, [open])
  const save = async () => {
    if (!draft.title.trim() || duplicate.loading) return
    try {
      const made = await duplicate.run({ id: database, ...draft, title: draft.title.trim() })
      onClose()
      void notify(made.copying ? t.databaseCopying : t.duplicated)
      navigate(`/pages/${made.id}`)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }
  return (
    <Dialog
      open={open}
      title={t.duplicateDatabase}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t.cancel}</Button>
          <Button variant="primary" loading={duplicate.loading} onPress={() => void save()}>
            {t.duplicate}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void save()}>
        <Stack gap="sm">
          <TextField label={t.title} value={draft.title} autoFocus onChange={(value) => setDraft({ ...draft, title: value })} />
          <Switch label={t.duplicateWithRows} checked={draft.rows} onChange={(rows) => setDraft({ ...draft, rows })} />
          <Switch label={t.duplicateWithViews} checked={draft.views} onChange={(views) => setDraft({ ...draft, views })} />
          <Switch label={t.duplicateWithAutomations} checked={draft.automations} onChange={(automations) => setDraft({ ...draft, automations })} />
          <Switch label={t.duplicateWithTemplates} checked={draft.templates} onChange={(templates) => setDraft({ ...draft, templates })} />
          <Text tone="muted" size="sm">
            {t.duplicateDatabaseHint}
          </Text>
        </Stack>
      </Form>
    </Dialog>
  )
}

export function PeekToolbar({ order, peek, onPeek, onOpen }: { order: string[]; peek: string; onPeek: (id: string) => void; onOpen: () => void }) {
  const t = useStrings()
  const at = order.indexOf(peek)
  const previous = () => at > 0 && onPeek(order[at - 1]!)
  const next = () => at >= 0 && at < order.length - 1 && onPeek(order[at + 1]!)
  return (
    <Stack direction="horizontal" gap="xs">
      <Command label={t.previousRow} shortcut="Mod+Shift+K" icon="chevron-up" disabled={at <= 0} onRun={previous} />
      <Command label={t.nextRow} shortcut="Mod+Shift+J" icon="chevron-down" disabled={at < 0 || at >= order.length - 1} onRun={next} />
      <Button variant="ghost" size="sm" icon="chevron-up" label={t.previousRow} disabled={at <= 0} onPress={previous} />
      <Button variant="ghost" size="sm" icon="chevron-down" label={t.nextRow} disabled={at < 0 || at >= order.length - 1} onPress={next} />
      <Button variant="ghost" size="sm" icon="link" label={t.copyLink} share={{ path: `/pages/${peek}` }} />
      <Button variant="ghost" size="sm" icon="maximize" label={t.openAsPage} onPress={onOpen} />
    </Stack>
  )
}
