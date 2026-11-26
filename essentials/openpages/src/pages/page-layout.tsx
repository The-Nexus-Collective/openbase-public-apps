import { useEffect, useState } from 'react'
import { Button, Dialog, SegmentedControl, Select, Stack, Switch, Text, TextField } from '@openbase/app-sdk/ui'
import type { DatabaseProperty, PageLayout, PageSection, PropertyType } from '../../openbase.app'
import { fill, useStrings } from '../i18n'

export const TOP_MAX = 15
export const NO_LAYOUT: PageLayout = { top: [], hidden: [], hideEmpty: false, collapsed: false, whenEmpty: [], icons: true }
export const SECTIONS_MAX = 10
export const TABS_MAX = 5
type Place = 'top' | 'panel' | 'empty' | 'hidden' | 'details' | `section:${string}`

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
  const base = layout ?? NO_LAYOUT
  const l = { ...base, sections: base.sections ?? [], details: base.details ?? [], structure: base.structure ?? 'simple', tabs: base.tabs ?? [] }
  return l.hideEmpty ? { ...l, hideEmpty: false, whenEmpty: properties.map((p) => p.id).filter((id) => !l.top.includes(id) && !l.hidden.includes(id)) } : l
}

const empty = (v: unknown) => v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && v.length === 0)

export type ArrangedSection = { id: string; name: string; shown: DatabaseProperty[]; blank: DatabaseProperty[] }

export function arranged(properties: DatabaseProperty[], layout: PageLayout | null, values: Record<string, unknown>): { top: DatabaseProperty[]; panel: DatabaseProperty[]; empty: DatabaseProperty[]; sections: ArrangedSection[]; details: DatabaseProperty[] } {
  const l = layout ?? NO_LAYOUT
  const find = (ids: string[]) => ids.map((id) => properties.find((p) => p.id === id)).filter((p): p is DatabaseProperty => !!p)
  const top = find(l.top)
  const details = find(l.details ?? [])
  const grouped = new Set((l.sections ?? []).flatMap((s) => s.properties))
  const rest = properties.filter((p) => !l.top.includes(p.id) && !l.hidden.includes(p.id) && !(l.details ?? []).includes(p.id) && !grouped.has(p.id))
  const blank = (p: DatabaseProperty) => (l.hideEmpty || l.whenEmpty.includes(p.id)) && p.type !== 'button' && empty(values[p.id])
  const sections = (l.sections ?? []).map((s) => {
    const inside = find(s.properties).filter((p) => !l.hidden.includes(p.id))
    return { id: s.id, name: s.name, shown: inside.filter((p) => !blank(p)), blank: inside.filter(blank) }
  })
  return { top, panel: rest.filter((p) => !blank(p)), empty: rest.filter(blank), sections, details }
}

const newSection = (name: string): PageSection => ({ id: `s${Math.random().toString(36).slice(2, 10)}`, name, properties: [] })

export function PageLayoutDialog({ open, properties, layout, onClose, onSave, onReset }: { open: boolean; properties: DatabaseProperty[]; layout: PageLayout | null; onClose: () => void; onSave: (layout: PageLayout) => void; onReset: () => void }) {
  const t = useStrings()
  const [draft, setDraft] = useState<PageLayout>(() => opened(layout, properties))
  useEffect(() => {
    if (open) setDraft(opened(layout, properties))
  }, [open])
  const sections = draft.sections ?? []
  const details = draft.details ?? []
  const tabs = draft.tabs ?? []
  const placeOf = (id: string): Place => {
    if (draft.top.includes(id)) return 'top'
    if (draft.hidden.includes(id)) return 'hidden'
    if (details.includes(id)) return 'details'
    const section = sections.find((s) => s.properties.includes(id))
    if (section) return `section:${section.id}`
    return draft.whenEmpty.includes(id) ? 'empty' : 'panel'
  }
  const moved = (list: string[], id: string, here: boolean) => (here ? [...list.filter((x) => x !== id), id] : list.filter((x) => x !== id))
  const place = (id: string, to: Place) =>
    setDraft({
      ...draft,
      top: moved(draft.top, id, to === 'top'),
      hidden: moved(draft.hidden, id, to === 'hidden'),
      whenEmpty: moved(draft.whenEmpty, id, to === 'empty'),
      details: moved(details, id, to === 'details'),
      sections: sections.map((s) => ({ ...s, properties: moved(s.properties, id, to === `section:${s.id}`) })),
    })
  const renameSection = (id: string, name: string) => setDraft({ ...draft, sections: sections.map((s) => (s.id === id ? { ...s, name } : s)) })
  const removeSection = (id: string) => setDraft({ ...draft, sections: sections.filter((s) => s.id !== id) })
  const relations = properties.filter((p) => p.type === 'relation')
  const setTab = (id: string, on: boolean) => setDraft({ ...draft, tabs: on ? [...tabs.filter((x) => x !== id), id].slice(0, TABS_MAX) : tabs.filter((x) => x !== id) })
  const named = sections.every((s) => s.name.trim())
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
          <Button variant="primary" disabled={!named} onPress={() => onSave({ ...draft, sections: sections.map((s) => ({ ...s, name: s.name.trim() })) })}>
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
              ...sections.map((s) => ({ value: `section:${s.id}`, label: fill(t.layoutInSection, { name: s.name.trim() || t.untitled }) })),
              { value: 'details', label: t.layoutDetails },
              { value: 'hidden', label: t.layoutHidden },
            ]}
            onChange={(to) => place(p.id, to as Place)}
          />
        ))}
        <Text weight="semibold">{t.propertySections}</Text>
        <Text tone="muted" size="sm">{t.propertySectionsHint}</Text>
        {sections.map((s) => (
          <Stack key={s.id} direction="horizontal" gap="xs">
            <TextField label={t.sectionName} value={s.name} onChange={(name) => renameSection(s.id, name)} />
            <Button variant="ghost" icon="trash" label={t.removeSection} onPress={() => removeSection(s.id)} />
          </Stack>
        ))}
        {sections.length < SECTIONS_MAX ? (
          <Stack direction="horizontal">
            <Button variant="ghost" size="sm" icon="add" onPress={() => setDraft({ ...draft, sections: [...sections, newSection(t.newSectionName)] })}>
              {t.addSection}
            </Button>
          </Stack>
        ) : null}
        <SegmentedControl
          label={t.pageStructure}
          value={draft.structure ?? 'simple'}
          options={[
            { value: 'simple', label: t.structureSimple },
            { value: 'tabbed', label: t.structureTabbed },
          ]}
          onChange={(structure) => setDraft({ ...draft, structure: structure === 'tabbed' ? 'tabbed' : 'simple' })}
        />
        {draft.structure === 'tabbed' ? (
          relations.length ? (
            relations.map((p) => <Switch key={p.id} label={fill(t.tabOf, { name: p.name })} checked={tabs.includes(p.id)} disabled={!tabs.includes(p.id) && tabs.length >= TABS_MAX} onChange={(on) => setTab(p.id, on)} />)
          ) : (
            <Text tone="muted" size="sm">{t.noRelationTabs}</Text>
          )
        ) : null}
        <Switch label={t.propertyIcons} checked={draft.icons} onChange={(icons) => setDraft({ ...draft, icons })} />
        <Switch label={t.panelCollapsed} checked={draft.collapsed} onChange={(collapsed) => setDraft({ ...draft, collapsed })} />
      </Stack>
    </Dialog>
  )
}
