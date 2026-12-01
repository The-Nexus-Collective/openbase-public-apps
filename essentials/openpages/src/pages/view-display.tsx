import type { ReactNode } from 'react'
import { Disclosure, List, ListItem, Menu, TINTS, type MenuEntry, type TableColumn, type Tint, type ViewGroup, type ViewGroupChange } from '@openbase/app-sdk/ui'
import { TAB_DISPLAYS, type Calculation, type DatabaseProperty, type PropertyType, type ViewDisplay } from '../../openbase.app'
import { calculationsFor, type CalcValue } from '../../shared/calculations'
import { fill, type Strings } from '../i18n'

export type Section = { id: string; value: string; label: string; color: string | null; count: number; rows: string[]; calculations: Record<string, CalcValue>; sections?: Section[] }
export type DisplayPatch = Omit<ViewDisplay, 'calculations'> & { calculations?: Record<string, Calculation | null> }

export const NO_VALUE = '__none'

const calcLabel = (t: Strings, calc: Calculation) => t[`calc_${calc}`]

export function formatCalc(v: CalcValue, t: Strings, date: (iso: string) => string): string {
  if (v.kind === 'percent') return new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(v.value ?? 0)
  if (v.kind === 'number') return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(v.value ?? 0)
  if (v.kind === 'date') return v.from ? date(v.from) : '–'
  if (v.kind === 'dateRange') return fill(t.dateRangeDays, { n: v.value ?? 0 })
  return String(v.value ?? 0)
}

/** The footer cell of a column: the chosen calculation and its value, and for those who may change the view the calculations to choose from. */
export function calculationOf(key: string, type: PropertyType | 'title', display: ViewDisplay, totals: Record<string, CalcValue> | undefined, writable: boolean, t: Strings, date: (iso: string) => string): TableColumn['calculation'] {
  const offered = calculationsFor(type)
  const chosen = display.calculations?.[key]
  if (!offered.length || (!chosen && !writable)) return undefined
  const value = totals?.[key]
  return {
    ...(chosen ? { label: calcLabel(t, chosen), value: value ? formatCalc(value, t, date) : '–' } : {}),
    ...(writable ? { menu: [{ id: 'none', label: t.calcNone, checked: !chosen }, { type: 'separator' as const }, ...offered.map((c) => ({ id: c, label: calcLabel(t, c), checked: c === chosen }))] } : {}),
  }
}

export type GroupContext = { display?: ViewDisplay; linked?: Record<string, { title: string; icon?: string | null }>; locale?: string }

export function groupLabel(p: DatabaseProperty | null | undefined, value: string, label: string, t: Strings, at: GroupContext = {}): string {
  if (!p) return label
  if (value === NO_VALUE) return fill(t.noValue, { name: p.name })
  if (p.type === 'checkbox') return value === 'true' ? t.yes : t.no
  if (p.type === 'relation') return at.linked?.[value]?.title || t.untitled
  if (p.type === 'date') return dateGroupLabel(value, at.display?.groupDate, t, at.locale)
  if (p.type === 'number') {
    const from = Number(value)
    const step = at.display?.groupStep ?? 10
    const n = new Intl.NumberFormat(at.locale)
    return `${n.format(from)} – ${n.format(Number((from + step).toPrecision(12)))}`
  }
  return label
}

const RELATIVE_KEYS = ['earlier', 'last30', 'last7', 'yesterday', 'today', 'tomorrow', 'next7', 'next30', 'later']

export function dateGroupLabel(key: string, by: ViewDisplay['groupDate'], t: Strings, locale?: string): string {
  if (!by || by === 'relative') return RELATIVE_KEYS.includes(key) ? (t as unknown as Record<string, string>)[`groupWhen_${key}`] ?? key : key
  if (by === 'year') return key
  if (by === 'month') return new Date(`${key}-01T00:00:00Z`).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const day = new Date(`${key}T00:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  return by === 'week' ? fill(t.groupWeekOf, { day }) : day
}

export const toggled = (list: string[] | undefined, id: string, on: boolean) => (on ? [...new Set([...(list ?? []), id])] : (list ?? []).filter((x) => x !== id))

/** The view's groups as the SDK draws them, with the view's collapsed and hidden groups and, unless shown, without empty ones. */
export function viewGroups(sections: Section[], display: ViewDisplay, label: (section: Section, depth: number) => string, color: (name: string | null) => string | undefined, calc: (v: CalcValue) => string, depth = 0): ViewGroup[] {
  return sections
    .filter((s) => !display.hideEmpty || s.count > 0)
    .map((s) => ({
      id: s.id,
      label: label(s, depth),
      color: color(s.color),
      count: s.count,
      rows: s.rows,
      ...(s.sections ? { groups: viewGroups(s.sections, display, label, color, calc, depth + 1) } : {}),
      collapsed: (display.collapsed ?? []).includes(s.id),
      hidden: (display.hidden ?? []).includes(s.id),
      calculations: Object.fromEntries(Object.entries(s.calculations).map(([k, v]) => [k, calc(v)])),
    }))
}

export function reorderedPosition(views: { id: string; position: number }[], values: string[]): { view: string; position: number } | null {
  const before = views.map((v) => v.id)
  const at = before.findIndex((id, i) => id !== values[i])
  if (at < 0) return null
  const without = (list: string[], id: string) => list.filter((x) => x !== id)
  const moved = without(before, values[at]!).join() === without(values, values[at]!).join() ? values[at]! : before[at]!
  const to = values.indexOf(moved)
  const of = (id: string | undefined) => views.find((v) => v.id === id)?.position
  const prev = of(values[to - 1])
  const next = of(values[to + 1])
  const position = prev !== undefined && next !== undefined ? (prev + next) / 2 : prev !== undefined ? prev + 1 : next !== undefined ? next - 1 : null
  return position === null ? null : { view: moved, position }
}

export function groupChange(display: ViewDisplay, change: ViewGroupChange): DisplayPatch {
  return {
    ...(change.collapsed !== undefined ? { collapsed: toggled(display.collapsed, change.id, change.collapsed) } : {}),
    ...(change.hidden !== undefined ? { hidden: toggled(display.hidden, change.id, change.hidden) } : {}),
  }
}

/** Groups of a list or gallery: a section per group that opens and closes, its sub-groups inside, the hidden ones at the end. */
export function GroupSections({ groups, draw, onChange, t }: { groups: ViewGroup[]; draw: (rows: string[]) => ReactNode; onChange?: (change: ViewGroupChange) => void; t: Strings }) {
  const section = (g: ViewGroup): ReactNode => (
    <Disclosure
      key={g.id}
      variant="group"
      title={g.label}
      count={g.count}
      color={g.color}
      open={!g.collapsed}
      onToggle={(open) => onChange?.({ id: g.id, collapsed: !open })}
      actions={onChange ? <Menu label={t.hideGroup} icon="more" variant="ghost" size="sm" items={[{ id: 'hide', label: t.hideGroup, icon: 'eye-off' }]} onSelect={() => onChange({ id: g.id, hidden: true })} /> : undefined}
    >
      {g.groups ? g.groups.filter((s) => !s.hidden).map(section) : draw(g.rows ?? [])}
    </Disclosure>
  )
  const hidden = groups.filter((g) => g.hidden)
  return (
    <>
      {groups.filter((g) => !g.hidden).map(section)}
      {hidden.length ? (
        <Disclosure variant="group" title={fill(t.hiddenGroups, { n: hidden.length })}>
          <List>
            {hidden.map((g) => (
              <ListItem key={g.id} title={g.label} meta={String(g.count ?? 0)} {...(onChange ? { menu: [{ id: 'show', label: t.showGroup, icon: 'eye' }], quickActions: ['show'], onMenuSelect: () => onChange({ id: g.id, hidden: false }) } : {})} />
            ))}
          </List>
        </Disclosure>
      ) : null}
    </>
  )
}

export const GROUPABLE: PropertyType[] = ['select', 'status', 'checkbox', 'person', 'multi', 'relation', 'date', 'text', 'email', 'phone', 'url', 'number']
const STEPS = [1, 5, 10, 100, 1000]
const GROUPED = ['table', 'list', 'gallery', 'timeline']
const ICONED = ['table', 'board', 'list', 'gallery', 'calendar', 'timeline']
const MIXABLE = ['table', 'board', 'list', 'gallery', 'calendar', 'timeline', 'chart']
export const tintOf = (color: string | undefined): Tint | undefined => TINTS.find((c) => c === color)

/** The view options menu: grouping, sub-grouping and empty groups, and per view type wrapping and freezing, cards or the timeline's table. */
export function displayMenu(kind: string, properties: DatabaseProperty[], view: { groupBy: string | null; subGroupBy: string | null; display: ViewDisplay }, columns: { key: string; label: string }[], t: Strings, mixable = false): MenuEntry[] {
  const groupable = properties.filter((p) => GROUPABLE.includes(p.type))
  const d = view.display
  const out: MenuEntry[] = []
  if (GROUPED.includes(kind) && groupable.length) {
    out.push({ id: 'group', label: t.groupBy, icon: 'layers', items: [{ id: 'group:', label: t.groupNone, checked: !view.groupBy }, ...groupable.map((p) => ({ id: `group:${p.id}`, label: p.name, checked: view.groupBy === p.id }))] })
    if (view.groupBy) {
      out.push({ id: 'sub', label: t.subGroupBy, icon: 'layers', items: [{ id: 'sub:', label: t.groupNone, checked: !view.subGroupBy }, ...groupable.filter((p) => p.id !== view.groupBy).map((p) => ({ id: `sub:${p.id}`, label: p.name, checked: view.subGroupBy === p.id }))] })
    }
  }
  if (kind === 'board' && view.groupBy && groupable.length > 1) {
    out.push({ id: 'sub', label: t.subGroupBy, icon: 'layers', items: [{ id: 'sub:', label: t.groupNone, checked: !view.subGroupBy }, ...groupable.filter((p) => p.id !== view.groupBy).map((p) => ({ id: `sub:${p.id}`, label: p.name, checked: view.subGroupBy === p.id }))] })
  }
  if (view.groupBy && (GROUPED.includes(kind) || kind === 'board')) {
    const by = properties.find((p) => p.id === view.groupBy)
    out.push({ id: 'gsort', label: t.sortGroups, icon: 'arrow-up', items: (['manual', 'asc', 'desc'] as const).map((s) => ({ id: `gsort:${s}`, label: t[`sortGroups_${s}`], checked: (d.groupSort ?? 'manual') === s })) })
    if (by?.type === 'date') out.push({ id: 'gdate', label: t.groupDatesBy, icon: 'calendar', items: (['relative', 'day', 'week', 'month', 'year'] as const).map((s) => ({ id: `gdate:${s}`, label: t[`groupDates_${s}`], checked: (d.groupDate ?? 'relative') === s })) })
    if (by?.type === 'number') out.push({ id: 'gstep', label: t.groupNumberStep, items: STEPS.map((n) => ({ id: `gstep:${n}`, label: String(n), checked: (d.groupStep ?? 10) === n })) })
    out.push({ id: 'hideEmpty', label: t.hideEmptyGroups, checked: d.hideEmpty === true })
  }
  if (out.length) out.push({ type: 'separator' })
  out.push({ id: 'showTitle', label: t.showDataSourceTitle, checked: d.showTitle !== false })
  out.push({ id: 'tabs', label: t.tabDisplay, items: TAB_DISPLAYS.map((s) => ({ id: `tabs:${s}`, label: t[`tabDisplay_${s}`], checked: (d.tabs ?? 'both') === s })) })
  if (mixable && MIXABLE.includes(kind)) out.push({ id: 'mixed', label: t.mixSources, checked: d.mixed === true })
  if (ICONED.includes(kind)) out.push({ id: 'showIcons', label: t.showPageIcon, checked: d.showIcons !== false })
  if (kind === 'table') {
    out.push({ id: 'wrap', label: t.wrapCells, checked: d.wrap === true })
    out.push({ id: 'verticalLines', label: t.showVerticalLines, checked: d.verticalLines === true })
    out.push({ id: 'freeze', label: t.freezeColumns, items: [{ id: 'freeze:0', label: t.freezeNone, checked: !d.frozen }, ...columns.slice(0, 5).map((c, i) => ({ id: `freeze:${i + 1}`, label: fill(t.freezeUpTo, { name: c.label }), checked: d.frozen === i + 1 }))] })
  }
  if (kind === 'gallery' || kind === 'board') {
    const preview = d.cardPreview ?? (kind === 'gallery' ? 'cover' : 'none')
    out.push(
      { type: 'separator' },
      { id: 'size', label: t.cardSize, items: (['small', 'medium', 'large'] as const).map((s) => ({ id: `size:${s}`, label: t[`card${s[0]!.toUpperCase()}${s.slice(1)}` as 'cardSmall'], checked: (d.cardSize ?? 'medium') === s })) },
      { id: 'preview', label: t.cardPreview, items: [...(['cover', 'content', 'none'] as const).map((s) => ({ id: `preview:${s}`, label: t[`cardPreview${s[0]!.toUpperCase()}${s.slice(1)}` as 'cardPreviewCover'], checked: preview === s && !(s === 'cover' && d.cardFiles) })), ...properties.filter((p) => p.type === 'files').map((p) => ({ id: `preview:files:${p.id}`, label: p.name, checked: preview === 'cover' && d.cardFiles === p.id }))] },
      { id: 'fit', label: t.fitImage, checked: d.fitImage === true },
    )
  }
  if (kind === 'timeline') out.push({ type: 'separator' }, { id: 'table', label: t.showTable, checked: d.showTable !== false })
  return out
}

/** What a choice in the view options menu changes on the view. */
export function displayChoice(id: string, view: { display: ViewDisplay }): Record<string, unknown> | null {
  const d = view.display
  if (id.startsWith('group:')) return id.length > 6 ? { groupBy: id.slice(6) } : { clearGroup: true }
  if (id.startsWith('sub:')) return id.length > 4 ? { subGroupBy: id.slice(4) } : { clearSubGroup: true }
  if (id === 'hideEmpty') return { display: { hideEmpty: !d.hideEmpty } }
  if (id.startsWith('gsort:')) return { display: { groupSort: id.slice(6), ...(id === 'gsort:manual' ? {} : { groupOrder: [] }) } }
  if (id.startsWith('gdate:')) return { display: { groupDate: id.slice(6) } }
  if (id.startsWith('gstep:')) return { display: { groupStep: Number(id.slice(6)) } }
  if (id === 'wrap') return { display: { wrap: !d.wrap, ...(Object.keys(d.wrapColumns ?? {}).length ? { wrapColumns: {} } : {}) } }
  if (id === 'verticalLines') return { display: { verticalLines: !d.verticalLines } }
  if (id === 'mixed') return { display: { mixed: !d.mixed } }
  if (id.startsWith('tabs:')) return { display: { tabs: id.slice(5) } }
  if (id === 'showTitle') return { display: { showTitle: d.showTitle === false } }
  if (id === 'showIcons') return { display: { showIcons: d.showIcons === false } }
  if (id.startsWith('freeze:')) return { display: { frozen: Number(id.slice(7)) } }
  if (id.startsWith('size:')) return { display: { cardSize: id.slice(5) } }
  if (id.startsWith('preview:files:')) return { display: { cardPreview: 'cover', cardFiles: id.slice(14) } }
  if (id.startsWith('preview:')) return { display: { cardPreview: id.slice(8), cardFiles: null } }
  if (id === 'fit') return { display: { fitImage: !d.fitImage } }
  if (id === 'table') return { display: { showTable: d.showTable === false } }
  return null
}
