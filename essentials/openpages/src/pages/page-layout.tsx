import { useEffect, useState } from 'react'
import { Button, Dialog, Select, Stack, Switch, Text } from '@openbase/app-sdk/ui'
import type { DatabaseProperty, PageLayout } from '../../openbase.app'
import { useStrings } from '../i18n'

export const TOP_MAX = 4
export const NO_LAYOUT: PageLayout = { top: [], hidden: [], hideEmpty: false, collapsed: false }
type Place = 'top' | 'panel' | 'hidden'

const empty = (v: unknown) => v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && v.length === 0)

export function arranged(properties: DatabaseProperty[], layout: PageLayout | null, values: Record<string, unknown>): { top: DatabaseProperty[]; panel: DatabaseProperty[]; empty: DatabaseProperty[] } {
  const l = layout ?? NO_LAYOUT
  const top = l.top.map((id) => properties.find((p) => p.id === id)).filter((p): p is DatabaseProperty => !!p)
  const rest = properties.filter((p) => !l.top.includes(p.id) && !l.hidden.includes(p.id))
  const blank = (p: DatabaseProperty) => l.hideEmpty && p.type !== 'button' && empty(values[p.id])
  return { top, panel: rest.filter((p) => !blank(p)), empty: rest.filter(blank) }
}

export function PageLayoutDialog({ open, properties, layout, onClose, onSave }: { open: boolean; properties: DatabaseProperty[]; layout: PageLayout | null; onClose: () => void; onSave: (layout: PageLayout) => void }) {
  const t = useStrings()
  const [draft, setDraft] = useState<PageLayout>(layout ?? NO_LAYOUT)
  useEffect(() => {
    if (open) setDraft(layout ?? NO_LAYOUT)
  }, [open])
  const placeOf = (id: string): Place => (draft.top.includes(id) ? 'top' : draft.hidden.includes(id) ? 'hidden' : 'panel')
  const place = (id: string, to: Place) =>
    setDraft({
      ...draft,
      top: to === 'top' ? [...draft.top.filter((x) => x !== id), id] : draft.top.filter((x) => x !== id),
      hidden: to === 'hidden' ? [...draft.hidden.filter((x) => x !== id), id] : draft.hidden.filter((x) => x !== id),
    })
  const full = draft.top.length >= TOP_MAX
  return (
    <Dialog
      open={open}
      title={t.customizePageLayout}
      onClose={onClose}
      actions={
        <>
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
              { value: 'hidden', label: t.layoutHidden },
            ]}
            onChange={(to) => place(p.id, to as Place)}
          />
        ))}
        <Switch label={t.hideEmptyProperties} checked={draft.hideEmpty} onChange={(hideEmpty) => setDraft({ ...draft, hideEmpty })} />
        <Switch label={t.panelCollapsed} checked={draft.collapsed} onChange={(collapsed) => setDraft({ ...draft, collapsed })} />
      </Stack>
    </Dialog>
  )
}
