import { useMemo, useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Checkbox, Dialog, Form, notify, Select, Stack, Text, TextField, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { blockControls, type Control, viewFields, viewText, type Field } from '../shared/blocks'
import type { SlackAppRow } from '../shared/teams'
import { useT, type T } from './i18n'
import { errorText } from './teams'

export function useSlackApps(): SlackAppRow[] {
  return useReadAction<SlackAppRow[]>(app, 'slackAppList', {}, { collections: ['slackApps'] }).data ?? []
}

/** Where a control sits: a message everyone sees, or one only this person sees. */
export type ControlSource = { message: string } | { ephemeral: string }

const PREFIX = 'slack:'

/** The buttons, choices and dates of an app message as menu entries; ids carry the control and option index. */
export function controlMenu(blocks: unknown, appName: string): MenuEntry[] {
  const controls = blockControls(blocks)
  const items: MenuEntry[] = []
  for (const [i, c] of controls.entries()) {
    if (c.type === 'button') items.push({ id: `${PREFIX}${i}`, label: c.label || c.actionId, ...(c.style === 'danger' ? { tone: 'danger' as const } : {}) })
    else if (c.type === 'static_select' || c.type === 'overflow' || c.type === 'radio_buttons' || c.type === 'checkboxes') {
      const options = (c.options ?? []).map((o, k): MenuEntry => ({ id: `${PREFIX}${i}:${k}`, label: o.label, ...(o.value === c.initial ? { checked: true } : {}) }))
      if (options.length) items.push({ id: `${PREFIX}${i}`, label: c.label || appName, items: options })
    } else if (c.type === 'datepicker' || c.type === 'timepicker') items.push({ id: `${PREFIX}${i}`, label: c.label || '…', icon: 'calendar' })
  }
  return items.length ? [{ type: 'separator' }, { type: 'group', label: appName, items }] : []
}

export const isControlEntry = (id: string) => id.startsWith(PREFIX)

type Pending = { source: ControlSource; blocks: unknown; control: Control; value: string | null }

/** Runs a control entry of a message: at once, or after a question, a date or a link. */
export function useControls() {
  const { t } = useT()
  const act = useAction(app, 'slackAction')
  const [pending, setPending] = useState<Pending | null>(null)
  const [picked, setPicked] = useState('')
  const send = (source: ControlSource, control: Control, value: string | null) => {
    const input = { ...source, blockId: control.blockId, actionId: control.actionId, ...(value == null ? {} : { value: control.type === 'checkboxes' ? [value] : value }) }
    void act.run(input).catch((err: unknown) => notify({ message: errorText(err, t), tone: 'danger' }))
  }
  const choose = (source: ControlSource, blocks: unknown, entry: string) => {
    const [index, option] = entry.slice(PREFIX.length).split(':').map(Number)
    const control = blockControls(blocks)[index ?? -1]
    if (!control) return
    const value = option == null || Number.isNaN(option) ? control.value ?? null : control.options?.[option]?.value ?? null
    if (control.confirm || control.url || control.type === 'datepicker' || control.type === 'timepicker') {
      setPicked(control.initial ?? '')
      setPending({ source, blocks, control, value })
      return
    }
    send(source, control, value)
  }
  const close = () => setPending(null)
  const c = pending?.control
  const asks = c && (c.type === 'datepicker' || c.type === 'timepicker')
  const dialog = (
    <Dialog
      open={Boolean(pending)}
      title={c?.confirm?.title || (c?.type === 'datepicker' ? t('pickDate') : c?.type === 'timepicker' ? t('pickTime') : c?.label || '')}
      {...(c?.confirm?.text ? { description: c.confirm.text } : {})}
      size="sm"
      onClose={close}
      actions={
        <>
          <Button variant="secondary" onPress={close}>
            {c?.confirm?.deny || t('cancel')}
          </Button>
          {c?.url ? (
            <Button
              href={c.url}
              onPress={() => {
                if (pending) send(pending.source, pending.control, pending.value)
                close()
              }}
            >
              {t('openLink')}
            </Button>
          ) : (
            <Button
              variant={c?.style === 'danger' ? 'danger' : 'primary'}
              disabled={Boolean(asks && !picked)}
              onPress={() => {
                if (pending) send(pending.source, pending.control, asks ? picked : pending.value)
                close()
              }}
            >
              {c?.confirm?.confirm || t('send')}
            </Button>
          )}
        </>
      }
    >
      {asks && <TextField type={c.type === 'datepicker' ? 'date' : 'time'} value={picked} onChange={setPicked} autoFocus />}
    </Dialog>
  )
  return { choose, dialog }
}

type ViewRow = {
  id: string
  viewId: string
  previousViewId?: string | null
  channel?: string | null
  view: { title?: { text?: string }; submit?: { text?: string }; close?: { text?: string }; blocks?: unknown }
  values?: Record<string, string | string[] | null> | null
  errors?: Record<string, string> | null
  status: 'open' | 'submitting' | 'closed'
  problem?: string | null
}

/** The form a Slack app opened for this person, the top one of its stack; forms of other conversations wait there. */
export function SlackForms({ channel }: { channel: string }) {
  const { user } = useMe(app)
  const views = useCollection(app, 'slackViews', { where: { person: user?.id ?? '' }, limit: 50 })
  const rows = (views.items as unknown as ViewRow[]).filter((v) => v.status !== 'closed')
  const below = new Set(rows.map((v) => v.previousViewId).filter(Boolean))
  const top = rows.find((v) => v.channel === channel && !below.has(v.viewId)) ?? null
  return top ? <SlackForm key={`${top.id}:${JSON.stringify(top.view).length}`} view={top} /> : null
}

function SlackForm({ view }: { view: ViewRow }) {
  const { t } = useT()
  const submit = useAction(app, 'slackSubmitView')
  const cancel = useAction(app, 'slackCloseView')
  const act = useAction(app, 'slackAction')
  const fields = useMemo(() => viewFields(view.view.blocks), [view.view.blocks])
  const buttons = useMemo(() => blockControls(view.view.blocks), [view.view.blocks])
  const [values, setValues] = useState<Record<string, string | string[] | null>>(() => ({ ...Object.fromEntries(fields.map((f) => [f.actionId, f.initial])), ...(view.values ?? {}) }))
  const [missing, setMissing] = useState<Record<string, string>>({})
  const errors = { ...missing, ...(view.errors ?? {}) }
  const fail = (err: unknown) => notify({ message: errorText(err, t), tone: 'danger' })
  const set = (field: Field, value: string | string[] | null) => setValues((v) => ({ ...v, [field.actionId]: value }))
  const send = async () => {
    try {
      const r = await submit.run({ view: view.id, values })
      setMissing(((r as { errors?: Record<string, string> | null }).errors ?? {}) as Record<string, string>)
    } catch (err) {
      fail(err)
    }
  }
  const close = () => void cancel.run({ view: view.id }).catch(fail)
  const text = viewText(view.view.blocks)
  return (
    <Dialog
      open
      title={view.view.title?.text ?? ''}
      size="md"
      onClose={close}
      actions={
        <>
          <Button variant="secondary" onPress={close}>
            {view.view.close?.text || t('close')}
          </Button>
          {view.view.submit && (
            <Button type="submit" loading={view.status === 'submitting' || submit.loading} onPress={() => void send()}>
              {view.view.submit.text || t('send')}
            </Button>
          )}
        </>
      }
    >
      <Form onSubmit={() => void send()}>
        <Stack gap="md">
          {view.problem && <Banner tone="danger">{view.problem}</Banner>}
          {text && <Text>{text}</Text>}
          {fields.map((f) => (
            <FormField key={`${f.blockId}:${f.actionId}`} field={f} value={values[f.actionId] ?? null} error={errors[f.blockId]} onChange={(v) => set(f, v)} t={t} />
          ))}
          {buttons.length > 0 && (
            <Stack direction="horizontal" gap="sm" wrap>
              {buttons
                .filter((b) => b.type === 'button')
                .map((b) => (
                  <Button
                    key={`${b.blockId}:${b.actionId}`}
                    variant={b.style === 'danger' ? 'danger' : b.style === 'primary' ? 'primary' : 'secondary'}
                    {...(b.url ? { href: b.url } : {})}
                    onPress={() => void act.run({ view: view.id, blockId: b.blockId, actionId: b.actionId, values }).catch(fail)}
                  >
                    {b.label}
                  </Button>
                ))}
            </Stack>
          )}
        </Stack>
      </Form>
    </Dialog>
  )
}

function FormField({ field, value, error, onChange, t }: { field: Field; value: string | string[] | null; error: string | undefined; onChange: (v: string | string[] | null) => void; t: T }) {
  const one = Array.isArray(value) ? value[0] ?? '' : value ?? ''
  const common = { label: field.label, ...(error ? { error } : {}), ...(field.hint ? { description: field.hint } : {}) }
  switch (field.type) {
    case 'plain_text_input':
    case 'number_input':
    case 'email_input':
    case 'url_input':
    case 'datepicker':
    case 'timepicker': {
      const type = ({ number_input: 'number', email_input: 'email', url_input: 'url', datepicker: 'date', timepicker: 'time' } as const)[field.type as 'number_input'] ?? 'text'
      return <TextField {...common} type={type} value={one} required={!field.optional} multiline={field.multiline} placeholder={field.placeholder} onChange={(v) => onChange(v || null)} />
    }
    case 'static_select':
    case 'radio_buttons':
      return <Select label={field.label} value={one} options={field.options} placeholder={field.placeholder} onChange={(v) => onChange(v || null)} />
    case 'multi_static_select':
    case 'checkboxes': {
      const many = Array.isArray(value) ? value : value ? [value] : []
      return (
        <Stack gap="xs">
          <Text weight="medium">{field.label}</Text>
          {field.options.map((o) => (
            <Checkbox key={o.value} label={o.label} checked={many.includes(o.value)} onChange={(on) => onChange(on ? [...many, o.value] : many.filter((x) => x !== o.value))} />
          ))}
          {error && <Text tone="danger">{error}</Text>}
        </Stack>
      )
    }
    default:
      return (
        <Stack gap="xs">
          <Text weight="medium">{field.label}</Text>
          <Text tone="muted">{t('formNotShown')}</Text>
        </Stack>
      )
  }
}
