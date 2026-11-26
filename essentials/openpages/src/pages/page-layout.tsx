import { useEffect, useState } from 'react'
import { Button, Dialog, Select, Stack, Switch, Text } from '@openbase/app-sdk/ui'
import type { DatabaseProperty, PageLayout, PropertyType } from '../../openbase.app'
import { useStrings } from '../i18n'

export const TOP_MAX = 15
export const NO_LAYOUT: PageLayout = { top: [], hidden: [], hideEmpty: false, collapsed: false, whenEmpty: [], icons: true }
type Place = 'top' | 'panel' | 'empty' | 'hidden'

const ICONS: Record<PropertyType, string> = {
  text: 'text',
  number: 'hash',
  date: 'calendar',
  select: 'chevron-down',
  multi: 'list',
  checkbox: 'check',
  url: 'link',
  person: 'user',
  relation: 'external',
  email: 'mail',
  phone: 'phone',
  place: 'map-pin',
  status: 'circle',
  files: 'paperclip',
  uniqueId: 'tag',
  button: 'play',
  verification: 'check',
  formula: 'code',
  rollup: 'search',
  created: 'clock',
  createdBy: 'user',
  edited: 'clock',
  editedBy: 'user',
}

export const iconOf = (p: DatabaseProperty, layout: PageLayout | null): string | undefined => (layout?.icons === false ? undefined : ICONS[p.type])

export function opened(layout: PageLayout | null, properties: DatabaseProperty[]): PageLayout {
  const l = layout ?? NO_LAYOUT
  return l.hideEmpty ? { ...l, hideEmpty: false, whenEmpty: properties.map((p) => p.id).filter((id) => !l.top.includes(id) && !l.hidden.includes(id)) } : l
}

const empty = (v: unknown) => v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && v.length === 0)

export function arranged(properties: DatabaseProperty[], layout: PageLayout | null, values: Record<string, unknown>): { top: DatabaseProperty[]; panel: DatabaseProperty[]; empty: DatabaseProperty[] } {
  const l = layout ?? NO_LAYOUT
  const top = l.top.map((id) => properties.find((p) => p.id === id)).filter((p): p is DatabaseProperty => !!p)
  const rest = properties.filter((p) => !l.top.includes(p.id) && !l.hidden.includes(p.id))
  const blank = (p: DatabaseProperty) => (l.hideEmpty || l.whenEmpty.includes(p.id)) && p.type !== 'button' && empty(values[p.id])
  return { top, panel: rest.filter((p) => !blank(p)), empty: rest.filter(blank) }
}

export function PageLayoutDialog({ open, properties, layout, onClose, onSave, onReset }: { open: boolean; properties: DatabaseProperty[]; layout: PageLayout | null; onClose: () => void; onSave: (layout: PageLayout) => void; onReset: () => void }) {
  const t = useStrings()
  const [draft, setDraft] = useState<PageLayout>(() => opened(layout, properties))
  useEffect(() => {
    if (open) setDraft(opened(layout, properties))
  }, [open])
  const placeOf = (id: string): Place => (draft.top.includes(id) ? 'top' : draft.hidden.includes(id) ? 'hidden' : draft.whenEmpty.includes(id) ? 'empty' : 'panel')
  const moved = (list: string[], id: string, here: boolean) => (here ? [...list.filter((x) => x !== id), id] : list.filter((x) => x !== id))
  const place = (id: string, to: Place) =>
    setDraft({
      ...draft,
      top: moved(draft.top, id, to === 'top'),
      hidden: moved(draft.hidden, id, to === 'hidden'),
      whenEmpty: moved(draft.whenEmpty, id, to === 'empty'),
    })
  const full = draft.top.length >= TOP_MAX
  return (
    <Dialog
      open={open}
      title={t.customizePageLayout}
      onClose={onClose}
      actions={
        <>
          {layout ? <Button onPress={onReset}>{t.resetPageLayout}</Button> : null}
          <Button onPress={onClose}>{t.cancel}</Button>
          <Button variant="primary" onPress={() => onSave(draft)}>
            {t.save}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        <Text tone="muted">{t.pageLayoutHint}</Text>
        {properties.map((p) => (
          <Select
            key={p.id}
            label={p.name}
            value={placeOf(p.id)}
            options={[
              ...(full && placeOf(p.id) !== 'top' ? [] : [{ value: 'top', label: t.layoutTop }]),
              { value: 'panel', label: t.layoutPanel },
              { value: 'empty', label: t.layoutWhenEmpty },
              { value: 'hidden', label: t.layoutHidden },
            ]}
            onChange={(to) => place(p.id, to as Place)}
          />
        ))}
        <Switch label={t.propertyIcons} checked={draft.icons} onChange={(icons) => setDraft({ ...draft, icons })} />
        <Switch label={t.panelCollapsed} checked={draft.collapsed} onChange={(collapsed) => setDraft({ ...draft, collapsed })} />
      </Stack>
    </Dialog>
  )
}
