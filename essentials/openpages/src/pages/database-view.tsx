import { useEffect, useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import {
  Banner,
  Board,
  Disclosure,
  Button,
  Calendar,
  Card,
  Dialog,
  Draggable,
  DropTarget,
  EmptyState,
  FileLink,
  FilterBar,
  Form,
  Grid,
  Image,
  Link,
  List,
  ListItem,
  Menu,
  notify,
  openFileDialog,
  Properties,
  Property,
  Select,
  Sortable,
  SortableItem,
  Stack,
  Switch,
  Tabs,
  Table,
  TableCell,
  Text,
  TextField,
  Timeline,
  UploadButton,
  useNavigate,
  useNavigationLayout,
  useShellContext,
  type BoardColumn,
  type BoardLane,
  type BoardMove,
  type DropDetail,
  type MenuEntry,
  type SelectOption,
  type TableColumn,
  type TableRow,
  type Tint,
  type PageView,
  type TimelineRow,
  type TimelineScale,
  type ViewGroupChange,
} from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app, { CONVERTIBLE_TYPES, ROLLUP_AGGREGATES, STATUS_GROUPS, TEXTLIKE_TYPES, type Calculation, type CellLink, type DatabaseProperty, type PropertyType, type SelectChoice, type StatusGroup, type ViewFilter, type ViewLayout } from '../../openbase.app'
import { useCall } from '../call'
import type { AutomationsResult, QueryViewResult, RowResult, TreeResult } from '../../server/index'
import { fill, useStrings, type Strings } from '../i18n'
import { errorText } from '../shared'
import { useDebounced } from '../debounced'
import { aboutDatabases, aboutPages, templateTouches, treeTouches, useLiveRead } from '../live-touches'
import { CLOUD_LABELS, cloudIcon, type CloudConnector } from '../../shared/cloud-files'
import { toggleViewInSidebar, viewInSidebar } from '../navigation'
import { AutomationsPanel, mailFailureText } from './automations'
import { ChartLayout, FeedLayout, FormEditor, FormFill } from './database-layouts'
import { DashboardLayout } from './dashboard'
import { DataSourcesDialog } from './data-sources'
import { RowAccessDialog } from './row-access'
import { PeekRow } from './peek-comments'
import { columnWraps, descriptionDraft, headerChoice, headerEntries, subItemLines, wrapToggle } from './row-extras'
import { calculationOf, displayChoice, displayMenu, formatCalc, GROUPABLE, groupChange, groupLabel as labelOfGroup, GroupSections, reorderedPosition, tintOf, toggled, viewGroups, type DisplayPatch } from './view-display'
import { AdvancedFilter, FilterChip, rulesCount, SortsDialog, sortsLabel, titleProperty, type Rules } from './database-filters'
import { DuplicateDatabase, EmptyRowHint, PeekToolbar, RowSelection } from './database-rows'
import { ButtonExtras, extrasDraft, extrasSpec, usePressFlow, type ExtrasDraft, type PressExtra } from './button-steps'
import { arranged, iconOf, PageLayoutDialog } from './page-layout'
import { ColorRulesDialog } from './view-colors'
import { ACCESS_TYPES, PropertyAccessDialog } from './property-access'
import { hasSettings, PropertySettingsDialog } from './property-settings'
import { ComputedDialog, editsComputed } from './computed-edit'
import { FormulaEditor } from './formula-editor'
import { RepeatFields, repeatTrigger, type Repeating } from './repeat-template'
import { MoveRowsDialog } from './move-rows'
import { formulaProblemText, isFormulaErrorCode, type FormulaParams } from '../../shared/formula-words'
import { computedNumberText, dateText, hasDateLook, hasNumberLook, numberFormat, shapeText, type DateValue } from '../../shared/property-look'

const WATCHED = ['pages', 'cells', 'views', 'cellFiles'] as const
const COLOR_HEX: Record<string, string> = {
  gray: '#9ca3af',
  brown: '#a16207',
  orange: '#ea580c',
  yellow: '#ca8a04',
  green: '#16a34a',
  blue: '#2563eb',
  purple: '#9333ea',
  pink: '#db2777',
  red: '#dc2626',
}
const COLORS = Object.keys(COLOR_HEX)
const TYPES: PropertyType[] = ['text', 'number', 'date', 'select', 'multi', 'status', 'checkbox', 'url', 'email', 'phone', 'place', 'person', 'relation', 'files', 'uniqueId', 'button', 'verification', 'formula', 'rollup', 'created', 'createdBy', 'edited', 'editedBy']
const FILES_MAX = 10
const SKILL_DESCRIPTION = 'skill:description'
const RELATION_SLOTS = [0, 1, 2, 3]
const TYPED_AT_ONCE = new Set<string>(['text', 'email', 'phone', 'url', 'number', 'checkbox'])

export function withTyped<R extends { id: string; values: unknown }>(rows: R[], cells: Record<string, unknown>): R[] {
  const keys = Object.keys(cells)
  if (!keys.length) return rows
  const byRow = new Map<string, [string, unknown][]>()
  for (const k of keys) {
    const [row, property] = k.split('\u0000') as [string, string]
    byRow.get(row)?.push([property, cells[k]]) ?? byRow.set(row, [[property, cells[k]]])
  }
  return rows.map((r) => {
    const typed = byRow.get(r.id)
    return typed ? { ...r, values: { ...(r.values as Record<string, unknown>), ...Object.fromEntries(typed) } } : r
  })
}
const ME = '@me'
const TODAY = '@today'
type Verification = { by: string; at: string; until: string | null; expired: boolean }
const verificationOf = (v: unknown): Verification | null => (v && typeof v === 'object' && !Array.isArray(v) && typeof (v as Verification).by === 'string' ? (v as Verification) : null)
const verifiedText = (t: Strings, v: unknown): string | null => {
  const found = verificationOf(v)
  return found ? (found.expired ? t.verificationExpired : t.verified) : null
}
const VERIFY_FOR: { id: string; days: number | null }[] = [{ id: 'verify:7', days: 7 }, { id: 'verify:30', days: 30 }, { id: 'verify:90', days: 90 }, { id: 'verify:365', days: 365 }, { id: 'verify:0', days: null }]
type Pressed = { url: string | null; page: string | null; mailFailed?: string | null }
type ButtonDraft = { set: { property: string; value: string }[]; open: 'none' | 'url' | 'page'; url: string; page: string; automation: string; extra: ExtrasDraft }
const settable = (p: DatabaseProperty) => !computed(p) && !['relation', 'files', 'uniqueId', 'button', 'verification'].includes(p.type)

function buttonValue(p: DatabaseProperty, raw: string): unknown {
  if (p.type === 'checkbox') return raw === 'yes'
  if (p.type === 'multi') return raw ? [raw] : []
  if (p.type === 'person') return raw === ME ? ME : []
  if (p.type === 'date') return raw === TODAY ? TODAY : null
  if (p.type === 'number') return raw.trim() === '' ? null : Number(raw)
  return raw.trim() || null
}

function buttonText(v: unknown): string {
  if (v === true) return 'yes'
  if (v === false) return 'no'
  if (Array.isArray(v)) return typeof v[0] === 'string' ? v[0] : ''
  if (typeof v === 'number') return String(v)
  return typeof v === 'string' ? v : ''
}

function buttonSpec(draft: ButtonDraft, properties: DatabaseProperty[]): Record<string, unknown> {
  const set = Object.fromEntries(draft.set.flatMap((s) => {
    const p = properties.find((x) => x.id === s.property)
    return p ? [[p.id, buttonValue(p, s.value)]] : []
  }))
  return { ...(Object.keys(set).length ? { set } : {}), ...extrasSpec(draft.extra), ...(draft.open === 'url' && draft.url.trim() ? { url: draft.url.trim() } : {}), ...(draft.open === 'page' && draft.page ? { page: draft.page } : {}), ...(draft.automation ? { automation: draft.automation } : {}) }
}

function buttonDraft(p: DatabaseProperty | undefined): ButtonDraft {
  const spec = p?.button
  return {
    set: Object.entries(spec?.set ?? {}).filter(([id]) => !id.endsWith(':end')).map(([property, v]) => ({ property, value: buttonText(v) })),
    open: spec?.url ? 'url' : spec?.page ? 'page' : 'none',
    url: spec?.url ?? '',
    page: spec?.page ?? '',
    automation: spec?.automation ?? '',
    extra: extrasDraft(spec),
  }
}
type CellFile = { id: string; file: FileRef | null; link?: CellLink | null }
const filesOf = (v: unknown): CellFile[] => (Array.isArray(v) ? v.filter((f): f is CellFile => !!f && typeof f === 'object' && 'id' in f && ('file' in f || 'link' in f)) : [])
const fileName = (f: CellFile) => f.file?.name ?? f.link?.name ?? ''
const idText = (p: DatabaseProperty, v: unknown): string | null => (typeof v === 'number' ? (p.prefix ? `${p.prefix}-${v}` : String(v)) : null)
const isImage = (f: FileRef) => f.contentType.startsWith('image/')
const AGGREGATES = ROLLUP_AGGREGATES
const computed = (p: DatabaseProperty) => p.type === 'formula' || p.type === 'rollup' || p.type === 'created' || p.type === 'createdBy' || p.type === 'edited' || p.type === 'editedBy'
const stamped = (p: DatabaseProperty) => p.type === 'created' || p.type === 'edited'
const single = (p: DatabaseProperty) => p.type === 'select' || p.type === 'status'
const choosing = (p: DatabaseProperty) => single(p) || p.type === 'multi'

function stampText(v: unknown): string | null {
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) return null
  return new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}
const isError = (v: unknown): v is { error: string; code?: unknown; params?: FormulaParams } => !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { error?: unknown }).error === 'string'
export const VIEW_ICONS: Record<string, string> = { table: 'grid', board: 'layout', list: 'list', gallery: 'image', calendar: 'calendar', timeline: 'chart', chart: 'chart', form: 'edit', feed: 'inbox', dashboard: 'chart' }
type ViewKind = 'table' | 'board' | 'list' | 'gallery' | 'calendar' | 'timeline' | 'chart' | 'form' | 'feed' | 'dashboard'
const ROW_DRAG = 'openpages-row'
const OPEN_LABEL = (t: Strings, mode: 'side' | 'center' | 'page') => (mode === 'side' ? t.openInSide : mode === 'center' ? t.openInCenter : t.openInPage)
const VIEW_LABEL = (t: Strings, type: ViewKind) => t[`view${type[0]!.toUpperCase()}${type.slice(1)}` as keyof Strings] as string
type Linked = Record<string, { title: string; icon: string | null }>
const DAY = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')
const dayOf = (iso: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)
const NO_VALUE = '__none'
const LANE = 'lane:'
const ZOOMS: TimelineScale[] = ['hours', 'day', 'week', 'biweek', 'month', 'quarter', 'year']
const GALLERY_COLUMNS = { small: 4, medium: 3, large: 2 } as const
const shortDate = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString()
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

type Values = Record<string, unknown>
type Draft = { name: string; type: PropertyType; options: string; relation: string; formula: string; rollupRelation: string; rollupProperty: string; aggregate: string; prefix: string; button: ButtonDraft; ai: AiDraft }
type AiDraft = { on: boolean; instruction: string; auto: boolean }
const AI_TYPES: PropertyType[] = ['text', 'select', 'multi']
type Run = (call: () => Promise<unknown>, done?: string) => Promise<void>

const typeLabel = (t: Strings, type: PropertyType) => t[`propType_${type}` as keyof Strings] as string

export function optionsOf(p: DatabaseProperty): SelectOption[] {
  return (p.options ?? []).map((o) => ({ value: o.id, label: o.label, color: o.color ? COLOR_HEX[o.color] : undefined }))
}

function linkedTitles(v: unknown, linked: Linked): string[] {
  return (Array.isArray(v) ? (v as string[]) : []).map((id) => linked[id]).filter((l): l is Linked[string] => !!l).map((l) => (l.icon ? `${l.icon} ${l.title}` : l.title))
}

const computedShown = (p: DatabaseProperty, v: unknown, t: Strings, locale?: string): string | null => (typeof v === 'number' ? (computedNumberText(p, v, locale) ?? computedText(v, t)) : computedText(v, t))

function computedText(v: unknown, t: Strings): string | null {
  if (v === null || v === undefined || v === false || v === '') return null
  if (isError(v)) return `⚠ ${isFormulaErrorCode(v.code) ? formulaProblemText(t, { code: v.code, params: v.params ?? {} }) : v.error}`
  if (v === true) return '✓'
  return String(v)
}

function shownText(p: DatabaseProperty, v: unknown, t: Strings, linked: Linked = {}, locale?: string): string | string[] | null {
  if (stamped(p)) return stampText(v)
  if (p.type === 'createdBy' || p.type === 'editedBy') return typeof v === 'string' ? [v] : []
  if (p.type === 'uniqueId') return idText(p, v)
  if (p.type === 'files') return filesOf(v).map(fileName)
  if (p.type === 'verification') return verifiedText(t, v)
  if (p.type === 'button') return null
  if (computed(p)) return computedShown(p, v, t, locale)
  if (v === null || v === undefined) return null
  if (p.type === 'status' && p.settings?.checkbox) return statusDone(p, v) ? '☑' : '☐'
  if (single(p)) return (p.options ?? []).find((o) => o.id === v)?.label ?? null
  if (p.type === 'multi') return (v as string[]).map((id) => (p.options ?? []).find((o) => o.id === id)?.label).filter((l): l is string => !!l)
  if (p.type === 'checkbox') return v === true ? '✓' : null
  if (p.type === 'date') {
    const d = v as DateValue
    if (hasDateLook(p)) return dateText(d, p, locale)
    return d.end ? `${d.start} → ${d.end}` : d.start
  }
  if (p.type === 'relation') {
    const titles = linkedTitles(v, linked)
    return titles.length ? titles : (v as string[]).length ? fill(t.linkedPages, { n: (v as string[]).length }) : null
  }
  if (p.type === 'number') return typeof v === 'number' ? shapeText(v, p, locale) : null
  return v as string | string[]
}

const looked = (p: DatabaseProperty) => (p.type === 'number' && hasNumberLook(p)) || (p.type === 'date' && hasDateLook(p))

function column(p: DatabaseProperty, editable: boolean, linkOptions?: SelectOption[]): TableColumn {
  const base: TableColumn = { key: p.id, label: p.ai && AI_TYPES.includes(p.type) ? `${p.name} ✨` : p.name, sortable: p.type !== 'multi' && p.type !== 'person' && p.type !== 'relation' }
  if (looked(p)) return p.type === 'number' ? { ...base, align: 'end' } : base
  if (p.type === 'status' && p.settings?.checkbox) return editable ? { ...base, type: 'checkbox', editor: { type: 'checkbox' } } : { ...base, type: 'checkbox' }
  if (p.type === 'createdBy' || p.type === 'editedBy') return { ...base, type: 'people', sortable: false }
  if (p.type === 'files' || p.type === 'verification') return { ...base, type: 'tag', sortable: false }
  if (p.type === 'button') return { ...base, sortable: false }
  if (computed(p) || p.type === 'uniqueId') return base
  if (p.type === 'relation') return editable && linkOptions ? { ...base, editor: { type: p.settings?.limitOne ? 'select' : 'multi-select', options: linkOptions } } : { ...base, type: 'tag' }
  if (choosing(p)) {
    const editor = { type: single(p) ? ('select' as const) : ('multi-select' as const), options: optionsOf(p) }
    return editable ? { ...base, editor } : { ...base, type: 'tag', colors: Object.fromEntries((p.options ?? []).filter((o) => o.color).map((o) => [o.label, COLOR_HEX[o.color!]!])) }
  }
  const shown: TableColumn =
    p.type === 'number' ? { ...base, type: 'number', align: 'end' } : p.type === 'person' ? { ...base, type: 'people' } : p.type === 'checkbox' ? { ...base, type: 'checkbox' } : p.type === 'url' ? { ...base, type: 'url', ...(p.settings?.fullUrl ? { wrap: true } : {}) } : p.type === 'email' ? { ...base, type: 'email' } : p.type === 'phone' ? { ...base, type: 'phone' } : p.type === 'date' ? { ...base, type: 'date' } : base
  if (!editable) return shown
  const editor = p.type === 'person' ? 'people' : p.type === 'email' || p.type === 'phone' || p.type === 'place' ? 'text' : p.type
  return { ...shown, editor: { type: editor as 'text' | 'number' | 'url' | 'date' | 'checkbox' | 'people' } }
}

function cellOf(p: DatabaseProperty, v: unknown, editable: boolean, t: Strings, linked: Linked, locale?: string): string | number | boolean | string[] | null {
  if (stamped(p)) return stampText(v)
  if (p.type === 'status' && p.settings?.checkbox) return statusDone(p, v)
  if (looked(p)) return shownText(p, v, t, linked, locale) as string | null
  if (p.type === 'createdBy' || p.type === 'editedBy') return typeof v === 'string' ? [v] : []
  if (computed(p)) return computedShown(p, v, t, locale)
  if (p.type === 'uniqueId') return idText(p, v)
  if (p.type === 'files') return filesOf(v).map(fileName)
  if (p.type === 'verification') return verifiedText(t, v)
  if (p.type === 'button') return `▶ ${p.name}`
  if (p.type === 'relation') return editable ? (p.settings?.limitOne ? (linkIds(v)[0] ?? null) : linkIds(v)) : linkedTitles(v, linked)
  if (!editable) {
    if (p.type === 'checkbox') return v === true
    if (p.type === 'person') return (v as string[] | null) ?? []
    if (p.type === 'date') return (v as { start: string } | null)?.start ?? null
    return shownText(p, v, t, linked, locale)
  }
  if (p.type === 'date') return (v as { start: string } | null)?.start ?? null
  if (p.type === 'checkbox') return v === true
  return (v as string | number | string[] | null) ?? (p.type === 'multi' || p.type === 'person' ? [] : null)
}

const statusDone = (p: DatabaseProperty, v: unknown) => (p.options ?? []).some((o) => o.id === v && o.group === 'done')
const statusFromCheck = (p: DatabaseProperty, on: boolean): string | null => {
  const options = p.options ?? []
  if (on) return options.find((o) => o.group === 'done')?.id ?? null
  const fallback = options.find((o) => o.id === p.settings?.defaultOption) ?? options.find((o) => o.group === 'todo')
  return fallback?.id ?? null
}
const propertyNumberFormat = (p: DatabaseProperty) => {
  const f = numberFormat(p)
  return { style: f.style === 'currency' || f.style === 'percent' ? f.style : ('decimal' as const), ...(f.currency ? { currency: f.currency } : {}), ...(typeof p.settings?.decimals === 'number' ? { decimals: p.settings.decimals } : {}) }
}

export function RelationProperty({ p, value, onChange, icon }: { p: DatabaseProperty; value: string[]; onChange: (ids: string[]) => void; icon?: string }) {
  const t = useStrings()
  const [search, setSearch] = useState('')
  const asked = useDebounced(search.trim())
  const found = useReadAction<Choices>(app, 'relationChoices', p.relation ? { database: p.relation, browse: true, ...(value.length ? { ids: value } : {}), ...(asked ? { search: asked } : {}) } : null, { collections: WATCHED, touches: aboutDatabases(p.relation ? [p.relation] : []) })
  const options = (found.data?.rows ?? []).map((r) => ({ value: r.id, label: `${r.icon ? `${r.icon} ` : ''}${r.title || t.untitled}` }))
  const pick = (ids: string[]) => (p.settings?.limitOne ? (ids.filter((id) => !value.includes(id)).slice(-1).length ? ids.filter((id) => !value.includes(id)).slice(-1) : ids.slice(0, 1)) : ids)
  return <Property label={p.name} icon={icon} type="relation" value={value} options={options} note={found.data?.more ? t.relationChoicesMore : undefined} onSearch={setSearch} onChange={(ids) => onChange(pick(Array.isArray(ids) ? ids : [ids]))} />
}

function LinkedShows({ p, ids }: { p: DatabaseProperty; ids: string[] }) {
  const t = useStrings()
  const navigate = useNavigate()
  const shows = p.settings?.shows ?? []
  const found = useReadAction<Choices>(app, 'relationChoices', p.relation && ids.length && shows.length ? { database: p.relation, browse: false, ids, properties: shows } : null, { collections: WATCHED, touches: aboutDatabases(p.relation ? [p.relation] : []) })
  const rows = (found.data?.rows ?? []).filter((r) => ids.includes(r.id))
  if (!rows.length) return null
  return (
    <Stack gap="xs">
      <Text weight="medium" size="sm">
        {p.name}
      </Text>
      <List>
        {rows.map((r) => (
          <ListItem key={r.id} icon="document" title={r.icon ? `${r.icon} ${r.title || t.untitled}` : r.title || t.untitled} subtitle={(r.cells ?? []).filter(Boolean).join(' · ') || undefined} onPress={() => navigate(`/pages/${r.id}`)} />
        ))}
      </List>
    </Stack>
  )
}

function useOptionCreate() {
  const changeProperty = useCall<DatabaseProperty>('changeProperty')
  return async (database: string, p: DatabaseProperty, label: string): Promise<string | null> => {
    const known = p.options ?? []
    const changed = await changeProperty.run({ database, property: p.id, options: [...known, { label, color: COLORS[known.length % COLORS.length] }] })
    return (changed.options ?? []).find((o) => !known.some((k) => k.id === o.id))?.id ?? null
  }
}

function withOption(p: DatabaseProperty, now: unknown, id: string): string | string[] {
  return p.type === 'multi' ? [...(Array.isArray(now) ? (now as string[]) : []), id] : id
}

function RowFiles({ row, p, files, writable, run, done }: { row: string; p: DatabaseProperty; files: CellFile[]; writable: boolean; run: Run; done: () => Promise<unknown> }) {
  const t = useStrings()
  const attach = useCall('attachCellFile')
  const attachLink = useCall('attachCellLink')
  const remove = useCall('removeCellFile')
  const move = useCall('moveCellFile')
  const [link, setLink] = useState<string | null>(null)
  const [viewing, setViewing] = useState<FileRef | null>(null)
  const reorder = ({ order, moved, to }: { order: string[]; moved: string; to: number }) => void run(() => move.run({ id: moved, before: order[to + 1] ?? null }).then(done))
  const card = (f: CellFile) => (
    <Card key={f.id} padding="sm">
      <Stack gap="xs">
        {f.file && isImage(f.file) ? <Image file={f.file} alt={f.file.name} fit="cover" aspect="video" rounded onPress={() => setViewing(f.file)} /> : null}
        {f.file ? <FileLink file={f.file} /> : null}
        {f.link ? (
          <Link href={f.link.url}>
            {`${cloudIcon(f.link)} ${f.link.name}`}
          </Link>
        ) : null}
        {f.link?.connector && f.link.connector in CLOUD_LABELS ? (
          <Text tone="muted" size="sm">
            {CLOUD_LABELS[f.link.connector as CloudConnector]}
          </Text>
        ) : null}
        <Stack direction="horizontal" gap="xs">
          {f.file && isImage(f.file) ? <Button variant="ghost" size="sm" icon="maximize" label={fill(t.fileFullScreen, { name: fileName(f) })} onPress={() => setViewing(f.file)} /> : null}
          {writable ? <Button variant="ghost" size="sm" icon="trash" label={fill(t.removeFile, { name: fileName(f) })} onPress={() => void run(() => remove.run({ id: f.id }).then(done))} /> : null}
        </Stack>
      </Stack>
    </Card>
  )
  const addLink = () =>
    void run(async () => {
      if (!link?.trim()) return
      await attachLink.run({ row, property: p.id, url: link.trim() })
      setLink(null)
      await done()
    })
  const upload = (made: FileRef[]) =>
    void run(async () => {
      for (const file of made.slice(0, FILES_MAX - files.length)) await attach.run({ row, property: p.id, file })
      await done()
    })
  return (
    <Stack gap="xs">
      <Text weight="medium" size="sm">
        {p.name}
      </Text>
      {viewing ? (
        <Dialog open title={viewing.name} expanded size="xl" onClose={() => setViewing(null)}>
          <Image file={viewing} alt={viewing.name} fit="contain" aspect="auto" />
        </Dialog>
      ) : null}
      {files.length && writable && files.length > 1 ? (
        <Sortable direction="horizontal" label={fill(t.reorderFiles, { name: p.name })} onReorder={reorder}>
          {files.map((f) => (
            <SortableItem key={f.id} id={f.id}>
              {card(f)}
            </SortableItem>
          ))}
        </Sortable>
      ) : files.length ? (
        <Grid columns={3} gap="sm" phoneColumns={2}>
          {files.map(card)}
        </Grid>
      ) : (
        <Text tone="muted" size="sm">
          {t.noFiles}
        </Text>
      )}
      {writable && files.length < FILES_MAX ? (
        <Stack direction="horizontal" gap="xs" align="end">
          <UploadButton collection="cellFiles" field="file" multiple icon="add" label={t.addFiles} onUpload={upload} />
          {link === null ? (
            <Button variant="ghost" icon="link" onPress={() => setLink('')}>
              {t.addCloudLink}
            </Button>
          ) : (
            <>
              <TextField label={t.cloudLinkLabel} type="url" value={link} autoFocus onChange={setLink} />
              <Button variant="secondary" loading={attachLink.loading} onPress={addLink}>
                {t.cloudLinkAdd}
              </Button>
            </>
          )}
        </Stack>
      ) : null}
    </Stack>
  )
}

function ButtonFields({ database, value, onChange, properties, pages, databases }: { database: string; value: ButtonDraft; onChange: (next: ButtonDraft) => void; properties: DatabaseProperty[]; pages: SelectOption[]; databases: SelectOption[] }) {
  const t = useStrings()
  const listed = useReadAction<AutomationsResult>(app, 'automations', { database }, { collections: ['automations'] })
  const runnable = (listed.data?.automations ?? []).filter((a) => a.trigger.kind === 'pressed')
  const targets = properties.filter(settable)
  const choices = (p: DatabaseProperty | undefined): SelectOption[] | null => {
    if (!p) return null
    if (choosing(p)) return [{ value: '', label: t.clearValue }, ...optionsOf(p)]
    if (p.type === 'checkbox') return [{ value: 'yes', label: t.yes }, { value: 'no', label: t.no }]
    if (p.type === 'person') return [{ value: ME, label: t.buttonMe }, { value: '', label: t.clearValue }]
    if (p.type === 'date') return [{ value: TODAY, label: t.buttonToday }, { value: '', label: t.clearValue }]
    return null
  }
  const setAt = (i: number, patch: Partial<ButtonDraft['set'][number]>) => onChange({ ...value, set: value.set.map((s, j) => (j === i ? { ...s, ...patch } : s)) })
  return (
    <Stack gap="sm">
      {value.set.map((s, i) => {
        const p = targets.find((x) => x.id === s.property)
        const options = choices(p)
        return (
          <Stack key={i} direction="horizontal" gap="xs" align="end">
            <Select label={i === 0 ? t.buttonSets : undefined} value={s.property || undefined} options={targets.map((x) => ({ value: x.id, label: x.name }))} onChange={(property) => setAt(i, { property, value: '' })} />
            {options ? <Select label={i === 0 ? t.buttonValue : undefined} value={s.value} options={options} onChange={(v) => setAt(i, { value: v })} /> : <TextField label={i === 0 ? t.buttonValue : undefined} value={s.value} onChange={(v) => setAt(i, { value: v })} />}
            <Button variant="ghost" icon="trash" label={t.removeSet} onPress={() => onChange({ ...value, set: value.set.filter((_, j) => j !== i) })} />
          </Stack>
        )
      })}
      {targets.length && value.set.length < 20 ? (
        <Button variant="ghost" icon="add" onPress={() => onChange({ ...value, set: [...value.set, { property: targets[0]!.id, value: '' }] })}>
          {t.buttonAddSet}
        </Button>
      ) : null}
      <ButtonExtras value={value.extra} onChange={(extra) => onChange({ ...value, extra })} databases={databases} properties={properties} />
      <Select
        label={t.buttonOpens}
        value={value.open}
        options={[{ value: 'none', label: t.buttonOpensNothing }, { value: 'url', label: t.buttonOpensUrl }, { value: 'page', label: t.buttonOpensPage }]}
        onChange={(open) => onChange({ ...value, open: open as ButtonDraft['open'] })}
      />
      {value.open === 'url' ? <TextField label={t.buttonUrl} type="url" value={value.url} onChange={(url) => onChange({ ...value, url })} /> : null}
      {value.open === 'page' ? <Select label={t.buttonPage} searchable value={value.page || undefined} options={pages} onChange={(page) => onChange({ ...value, page })} /> : null}
      {runnable.length || value.automation ? (
        <Select label={t.buttonRuns} value={value.automation} options={[{ value: '', label: t.buttonRunsNothing }, ...runnable.map((a) => ({ value: a.id, label: a.name }))]} onChange={(automation) => onChange({ ...value, automation })} />
      ) : null}
    </Stack>
  )
}

function usePress(run: Run, done: () => Promise<unknown>, opened: (url: string) => void) {
  const t = useStrings()
  const press = useCall<Pressed>('pressButton')
  const navigate = useNavigate()
  return (row: string, p: DatabaseProperty, followUrl = true, extra: PressExtra = {}) =>
    void run(async () => {
      const pressed = await press.run({ row, property: p.id, today: localDay(), press: crypto.randomUUID(), ...extra })
      await done()
      if (pressed.page) navigate(`/pages/${pressed.page}`)
      else if (pressed.url && followUrl) opened(pressed.url)
      if (pressed.mailFailed) throw new Error(mailFailureText(t, pressed.mailFailed) ?? t.mailFailed)
    })
}

function AiFields({ value, onChange }: { value: AiDraft; onChange: (next: Partial<AiDraft>) => void }) {
  const t = useStrings()
  return (
    <Stack gap="sm">
      <Switch label={t.aiFill} checked={value.on} onChange={(on) => onChange({ on })} />
      {value.on ? <TextField label={t.aiInstruction} description={t.aiInstructionHint} multiline value={value.instruction} onChange={(instruction) => onChange({ instruction })} /> : null}
      {value.on ? <Switch label={t.aiAuto} description={t.aiAutoHint} checked={value.auto} onChange={(auto) => onChange({ auto })} /> : null}
    </Stack>
  )
}

function OpenLink({ url, onClose }: { url: string | null; onClose: () => void }) {
  const t = useStrings()
  return (
    <Dialog
      open={url !== null}
      title={t.openLink}
      onClose={onClose}
      actions={
        <Button variant="primary" icon="external" href={url ?? undefined} onPress={onClose}>
          {t.openLink}
        </Button>
      }
    >
      <Text truncate>{url ?? ''}</Text>
    </Dialog>
  )
}

function RowVerification({ row, p, value, writable, run, done }: { row: string; p: DatabaseProperty; value: unknown; writable: boolean; run: Run; done: () => Promise<unknown> }) {
  const t = useStrings()
  const verify = useCall('verifyRow')
  const unverify = useCall('unverifyRow')
  const found = verificationOf(value)
  const choose = (id: string) => {
    if (id === 'unverify') return void run(() => unverify.run({ row, property: p.id }).then(done))
    const days = VERIFY_FOR.find((v) => v.id === id)?.days
    if (days === undefined) return
    void run(() => verify.run({ row, property: p.id, ...(days ? { until: new Date(Date.now() + days * DAY).toISOString() } : {}) }).then(done))
  }
  const items: MenuEntry[] = [
    { id: 'verify:7', label: t.verifyWeek },
    { id: 'verify:30', label: t.verifyMonth },
    { id: 'verify:90', label: t.verifyQuarter },
    { id: 'verify:365', label: t.verifyYear },
    { id: 'verify:0', label: t.verifiedForever },
    ...(found ? [{ type: 'separator' as const }, { id: 'unverify', label: t.unverify, tone: 'danger' as const }] : []),
  ]
  return (
    <Stack gap="xs">
      <Text weight="medium" size="sm">
        {p.name}
      </Text>
      <Properties>
        <Property label={t.propType_verification} type="badge" readOnly value={found ? (found.expired ? t.verificationExpired : t.verified) : t.notVerified} tones={{ [t.verified]: 'success', [t.verificationExpired]: 'warning', [t.notVerified]: 'neutral' }} />
        {found ? <Property label={t.verifiedBy} type="person" readOnly value={found.by} /> : null}
        {found ? <Property label={t.verifiedOn} readOnly value={stampText(found.at) ?? undefined} /> : null}
        {found ? <Property label={t.verifiedUntil} readOnly value={found.until ? (stampText(found.until) ?? undefined) : t.verifiedForever} /> : null}
      </Properties>
      {writable ? <Menu label={found ? t.verifyAgain : t.verify} icon="check" items={items} onSelect={choose} /> : null}
    </Stack>
  )
}

function RowPropertiesEditor({ database, properties, run, done }: { database: string; properties: DatabaseProperty[]; run: Run; done: () => Promise<unknown> }) {
  const t = useStrings()
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const move = useCall('moveProperty')
  const change = useCall('changeProperty')
  const duplicate = useCall('duplicateProperty')
  const remove = useCall('deleteProperty')
  const reorder = ({ order, moved, to }: { order: string[]; moved: string; to: number }) => void run(() => move.run({ database, property: moved, before: order[to + 1] ?? null }).then(done))
  const choose = (p: DatabaseProperty, id: string) => {
    if (id === 'rename') setRenaming({ id: p.id, name: p.name })
    if (id === 'duplicate') void run(() => duplicate.run({ database, property: p.id }).then(done))
    if (id === 'delete') void run(() => remove.run({ database, property: p.id }).then(done), t.propertyDeleted)
  }
  const rename = () =>
    void run(async () => {
      if (!renaming?.name.trim()) return
      await change.run({ database, property: renaming.id, name: renaming.name.trim() })
      setRenaming(null)
      await done()
    })
  return (
    <>
      <Stack direction="horizontal">
        <Button variant="ghost" size="sm" icon="settings" onPress={() => setOpen(true)}>
          {t.editRowProperties}
        </Button>
      </Stack>
      <Dialog open={open} title={t.editRowProperties} description={t.editRowPropertiesHint} onClose={() => setOpen(false)}>
        <Sortable label={t.editRowProperties} onReorder={reorder}>
          {properties.map((p) => (
            <SortableItem key={p.id} id={p.id}>
              {renaming?.id === p.id ? (
                <Form onSubmit={rename}>
                  <Stack direction="horizontal" gap="xs" align="end">
                    <Stack grow>
                      <TextField label={t.rename} value={renaming.name} autoFocus onChange={(name) => setRenaming({ id: p.id, name })} />
                    </Stack>
                    <Button variant="primary" type="submit" loading={change.loading}>
                      {t.save}
                    </Button>
                  </Stack>
                </Form>
              ) : (
                <Stack direction="horizontal" align="center" justify="between">
                  <Text>{p.name}</Text>
                  <Menu
                    label={fill(t.propertyActions, { name: p.name })}
                    icon="more"
                    items={[{ id: 'rename', label: t.rename, icon: 'edit' }, ...(p.type === 'uniqueId' || p.type === 'verification' ? [] : [{ id: 'duplicate', label: t.duplicateProperty, icon: 'copy' as const }]), { type: 'separator' as const }, { id: 'delete', label: fill(t.deleteProperty, { name: p.name }), icon: 'trash', tone: 'danger' as const }]}
                    onSelect={(id) => choose(p, id)}
                  />
                </Stack>
              )}
            </SortableItem>
          ))}
        </Sortable>
      </Dialog>
    </>
  )
}

const prefixed = (entries: MenuEntry[], prefix: string): MenuEntry[] => entries.map((e) => ('id' in e ? { ...e, id: `${prefix}${e.id}`, ...(e.items ? { items: prefixed(e.items, prefix) } : {}) } : e))

export const PAGE_TAB = 'page'

function LinkedRowsTab({ p, ids }: { p: DatabaseProperty; ids: string[] }) {
  const t = useStrings()
  const navigate = useNavigate()
  const found = useReadAction<Choices>(app, 'relationChoices', p.relation && ids.length ? { database: p.relation, browse: false, ids } : null, { collections: WATCHED, touches: aboutDatabases(p.relation ? [p.relation] : []) })
  const rows = found.data?.rows ?? []
  if (!ids.length) return <EmptyState icon="document" title={t.noLinkedRows} />
  return (
    <List>
      {rows.map((r) => (
        <ListItem key={r.id} icon="document" title={r.icon ? `${r.icon} ${r.title || t.untitled}` : r.title || t.untitled} onPress={() => navigate(`/pages/${r.id}`)} />
      ))}
    </List>
  )
}

export function RowProperties({ page, run, part, tab, onTab, onComment, threads }: { page: string; run: Run; part?: 'details'; tab?: string; onTab?: (tab: string) => void; onComment?: (property: string) => void; threads?: Record<string, number> }) {
  const t = useStrings()
  const { locale } = useShellContext()
  const row = useLiveRead<RowResult>('row', page ? { page } : null, WATCHED, (data, c) => aboutPages([page])(c) || c.id === data.row?.database.id)
  const setCell = useCall('setCell')
  const createOption = useOptionCreate()
  const pressNow = usePress(run, () => row.refresh(), () => undefined)
  const pressing = usePressFlow((row, p, extra) => pressNow(row, p, false, extra))
  const fillWithAi = useCall('fillWithAi')
  const [panelOpen, setPanelOpen] = useState<boolean | null>(null)
  const [showEmpty, setShowEmpty] = useState(false)
  const [closed, setClosed] = useState<string[]>([])
  const layoutNow = row.data?.row?.layout ?? null
  useEffect(() => {
    if (!tab || tab === PAGE_TAB || !row.data) return
    if (layoutNow?.structure !== 'tabbed' || !(layoutNow.tabs ?? []).includes(tab)) onTab?.(PAGE_TAB)
  }, [row.data, tab])
  const data = row.data?.row
  if (!data || !data.properties.length) return null
  const set = (property: string, value: unknown, end?: string | null) => void run(() => setCell.run({ row: page, property, value, ...(end ? { end } : {}) }).then(() => row.refresh()))
  const create = (p: DatabaseProperty, now: unknown) => (label: string) =>
    void run(async () => {
      const id = await createOption(data.database.id, p, label)
      if (id) await setCell.run({ row: page, property: p.id, value: withOption(p, now, id) })
      await row.refresh()
    })
  const field = (p: DatabaseProperty) => {
    const v = (data.values as Values)[p.id]
    const icon = iconOf(p, data.layout)
    if (p.type === 'createdBy' || p.type === 'editedBy') return <Property key={p.id} label={p.name} icon={icon} type="people" readOnly value={typeof v === 'string' ? [v] : []} />
    if (p.type === 'uniqueId') return <Property key={p.id} label={p.name} icon={icon} readOnly value={idText(p, v) ?? undefined} />
    if (p.type === 'files') return <Property key={p.id} label={p.name} icon={icon} type="tag" readOnly value={filesOf(v).map(fileName)} />
    if (p.type === 'button' || p.type === 'verification') return null
    if (stamped(p)) return <Property key={p.id} label={p.name} icon={icon} readOnly value={stampText(v) ?? undefined} />
    if (computed(p)) return <Property key={p.id} label={p.name} icon={icon} readOnly value={computedShown(p, v, t, locale) ?? undefined} />
    if (p.type === 'status' && p.settings?.checkbox) return <Property key={p.id} label={p.name} icon={icon} type="checkbox" value={statusDone(p, v) ? 'true' : 'false'} onChange={(x) => set(p.id, statusFromCheck(p, x === 'true'))} />
    if (single(p)) return <Property key={p.id} label={p.name} icon={icon} type="select" options={optionsOf(p)} value={(v as string | null) ?? undefined} onChange={(x) => set(p.id, x || null)} onOptionCreate={create(p, v)} />
    if (p.type === 'multi') return <Property key={p.id} label={p.name} icon={icon} type="multi-select" options={optionsOf(p)} value={(v as string[]) ?? []} onChange={(x) => set(p.id, x)} onOptionCreate={create(p, v)} />
    if (p.type === 'person') return p.settings?.limitOne ? <Property key={p.id} label={p.name} icon={icon} type="person" value={((v as string[] | null) ?? [])[0]} onChange={(x) => set(p.id, x ? [Array.isArray(x) ? x[0] : x] : [])} /> : <Property key={p.id} label={p.name} icon={icon} type="people" value={(v as string[]) ?? []} onChange={(x) => set(p.id, x)} />
    if (p.type === 'date') {
      const d = v as DateValue | null
      const timed = (day: string, time: string | undefined) => (day && time ? `${day}T${time}` : day)
      const times = p.settings?.includeTime ? (
        <Property
          key={`${p.id}:time`}
          label={fill(t.propertyTime, { name: p.name })}
          icon={icon}
          placeholder={t.timePlaceholder}
          value={[d?.time, d?.end ? d.endTime : undefined].filter(Boolean).join(' – ') || undefined}
          readOnly={!d?.start}
          onChange={(x) => {
            const [from, to] = String(x).split(/[–-]/).map((part) => part.trim())
            const ok = (time: string | undefined) => !time || /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
            if (!d?.start || !ok(from) || !ok(to)) return
            set(p.id, timed(d.start, from), d.end ? timed(d.end, to) : null)
          }}
        />
      ) : null
      const range = (
        <Property
          key={p.id}
          label={p.name}
          icon={icon}
          type="date"
          range
          value={[d?.start ?? '', d?.end ?? '']}
          onChange={(x) => {
            const [start, end] = Array.isArray(x) ? x : [x, '']
            set(p.id, start ? timed(start, d?.time) : null, start && end ? timed(end, d?.endTime) : null)
          }}
        />
      )
      return times ? [range, times] : range
    }
    if (p.type === 'checkbox') return <Property key={p.id} label={p.name} icon={icon} type="checkbox" value={v === true ? 'true' : 'false'} onChange={(x) => set(p.id, x === 'true')} />
    if (p.type === 'relation') return <RelationProperty key={p.id} p={p} icon={icon} value={(v as string[]) ?? []} onChange={(ids) => set(p.id, p.id === data.subItems?.property ? ids.filter((id) => !((v as string[] | null) ?? []).includes(id)).slice(-1) : ids)} />
    if (p.type === 'number') {
      return <Property key={p.id} label={p.name} icon={icon} type="number" numberFormat={p.format || hasNumberLook(p) ? propertyNumberFormat(p) : undefined} value={v === null || v === undefined ? undefined : String(v)} onChange={(x) => set(p.id, x === '' ? null : Number(x))} />
    }
    if (p.type === 'url') return <Property key={p.id} label={p.name} icon={icon} type="url" value={(v as string | null) ?? undefined} onChange={(x) => set(p.id, x || null)} />
    return <Property key={p.id} label={p.name} icon={icon} value={(v as string | null) ?? undefined} onChange={(x) => set(p.id, x || null)} />
  }
  const placed = arranged(data.properties, data.layout, data.values as Values)
  if (part === 'details') return placed.details.length ? <Properties>{placed.details.map(field)}</Properties> : null
  const tabbed = data.layout?.structure === 'tabbed' ? (data.layout.tabs ?? []).map((id) => data.properties.find((p) => p.id === id && p.type === 'relation')).filter((p): p is DatabaseProperty => !!p) : []
  const openTab = tabbed.find((p) => p.id === tab)
  const idsOf = (p: DatabaseProperty) => ((data.values as Values)[p.id] as string[] | null) ?? []
  const tabs = tabbed.length ? (
    <Stack gap="sm">
      <Tabs label={t.pageStructure} value={openTab ? openTab.id : PAGE_TAB} tabs={[{ value: PAGE_TAB, label: t.pageTab, icon: 'document' }, ...tabbed.map((p) => ({ value: p.id, label: p.name, icon: 'external', count: idsOf(p).length }))]} onChange={(to) => onTab?.(to)} />
      {openTab ? <LinkedRowsTab p={openTab} ids={idsOf(openTab)} /> : null}
    </Stack>
  ) : null
  const blankInSections = placed.sections.reduce((n, sec) => n + sec.blank.length, 0)
  const sections = placed.sections.map((sec) => {
    const inside = [...sec.shown, ...(showEmpty ? sec.blank : [])]
    return inside.length ? (
      <Disclosure key={sec.id} title={sec.name} count={sec.shown.length + sec.blank.length} open={!closed.includes(sec.id)} onToggle={(open) => setClosed((now) => (open ? now.filter((x) => x !== sec.id) : [...now, sec.id]))}>
        <Properties>{inside.map(field)}</Properties>
      </Disclosure>
    ) : null
  })
  const linking = (
    <>
      {data.subItems ? <Property label={t.subItems} type="tag" readOnly value={data.subItems.rows.map((r) => (r.icon ? `${r.icon} ${r.title}` : r.title || t.untitled))} /> : null}
      {data.blocking ? <Property label={t.blocking} type="tag" readOnly value={data.blocking.rows.map((r) => (r.icon ? `${r.icon} ${r.title}` : r.title || t.untitled))} /> : null}
    </>
  )
  const panel = [...placed.panel, ...(showEmpty ? placed.empty : [])]
  const fields = data.layout ? (
    <Stack gap="sm">
      {placed.top.length ? <Properties layout="inline">{placed.top.map(field)}</Properties> : null}
      <Disclosure title={t.properties} count={placed.panel.length + placed.empty.length} open={panelOpen ?? !data.layout.collapsed} onToggle={setPanelOpen}>
        <Stack gap="xs">
          <Properties>
            {panel.map(field)}
            {linking}
          </Properties>
          {placed.empty.length + blankInSections ? (
            <Stack direction="horizontal">
              <Button variant="ghost" size="sm" icon={showEmpty ? 'eye-off' : 'eye'} onPress={() => setShowEmpty(!showEmpty)}>
                {showEmpty ? t.hideEmptyProperties : fill(t.emptyProperties, { n: placed.empty.length + blankInSections })}
              </Button>
            </Stack>
          ) : null}
        </Stack>
      </Disclosure>
      {sections}
      {tabs}
    </Stack>
  ) : (
    <Properties>
      {data.properties.map(field)}
      {linking}
    </Properties>
  )
  const editor = data.writable && !part ? <RowPropertiesEditor database={data.database.id} properties={data.properties} run={run} done={() => row.refresh()} /> : null
  const commentable = data.properties.filter((p) => data.myAccess[p.id] !== 'none')
  const commenting = onComment && commentable.length ? (
    <Stack direction="horizontal">
      <Menu label={t.commentOnProperty} icon="message" items={commentable.map((p) => ({ id: p.id, label: threads?.[p.id] ? fill(t.propertyWithThreads, { name: p.name, n: threads[p.id]! }) : p.name }))} onSelect={onComment} />
    </Stack>
  ) : null
  const shownHere = new Set([...placed.top, ...panel, ...placed.details, ...placed.sections.flatMap((sec) => [...sec.shown, ...(showEmpty ? sec.blank : [])])].map((p) => p.id))
  const files = data.properties.filter((p) => p.type === 'files' && shownHere.has(p.id))
  const buttons = data.properties.filter((p) => p.type === 'button' && shownHere.has(p.id))
  const verification = data.properties.find((p) => p.type === 'verification' && shownHere.has(p.id))
  const filling = data.properties.filter((p) => p.ai && AI_TYPES.includes(p.type))
  const showing = data.properties.filter((p) => p.type === 'relation' && p.settings?.shows?.length && shownHere.has(p.id) && idsOf(p).length)
  if (!files.length && !buttons.length && !verification && !filling.length && !showing.length && !editor && !commenting) return fields
  return (
    <Stack gap="md">
      {fields}
      {editor}
      {commenting}
      {showing.map((p) => (
        <LinkedShows key={p.id} p={p} ids={idsOf(p)} />
      ))}
      {buttons.length && data.writable ? (
        <Stack direction="horizontal" gap="xs">
          {buttons.map((p) => (
            <Button key={p.id} icon="play" href={p.button?.url} onPress={() => pressing.start(page, p)}>
              {p.name}
            </Button>
          ))}
        </Stack>
      ) : null}
      {pressing.dialog}
      {verification ? <RowVerification row={page} p={verification} value={(data.values as Values)[verification.id]} writable={data.writable} run={run} done={() => row.refresh()} /> : null}
      {files.map((p) => <RowFiles key={p.id} row={page} p={p} files={filesOf((data.values as Values)[p.id])} writable={data.writable} run={run} done={() => row.refresh()} />)}
    </Stack>
  )
}

function filledByFilters(properties: DatabaseProperty[], view: { filters: ViewFilter[]; match: string }): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  if (view.match === 'or') return values
  for (const f of view.filters) {
    const p = properties.find((x) => x.id === f.property)
    if (!p) continue
    if (single(p) && f.op === 'is' && Array.isArray(f.value) && f.value.length === 1) values[p.id] = f.value[0]
    else if (single(p) && f.op === 'is' && typeof f.value === 'string') values[p.id] = f.value
    else if (p.type === 'multi' && f.op === 'has' && typeof f.value === 'string') values[p.id] = [f.value]
    else if (p.type === 'person' && (f.op === 'has' || f.op === 'is') && typeof f.value === 'string') values[p.id] = [f.value]
    else if (p.type === 'checkbox' && typeof f.value === 'boolean') values[p.id] = f.value
    else if (p.type === 'date' && (f.op === 'gte' || f.op === 'is') && typeof f.value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.value)) values[p.id] = f.value
    else if (p.type === 'date' && f.op === 'between' && Array.isArray(f.value) && f.value[0]) values[p.id] = f.value[0]
  }
  return values
}

type Choices = { rows: { id: string; title: string; icon: string | null; cells?: string[] }[]; more: boolean }

export type DatabaseTabs = { title: string; views: PageView[]; view: string; showTitle: boolean; display: 'both' | 'icon' | 'text'; add?: () => void; reorder?: (values: string[]) => void }

const linkIds = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

function nest<R extends { id: string; values: unknown }>(rows: R[], parent: string | null, expanded: Record<string, boolean>): { rows: R[]; depth: Record<string, number>; open: Record<string, boolean> } {
  const depth: Record<string, number> = {}
  const open: Record<string, boolean> = {}
  if (!parent) return { rows, depth, open }
  const ids = new Set(rows.map((r) => r.id))
  const children = new Map<string, R[]>()
  const roots: R[] = []
  for (const r of rows) {
    const up = linkIds((r.values as Values)[parent])[0]
    if (up && up !== r.id && ids.has(up)) children.set(up, [...(children.get(up) ?? []), r])
    else roots.push(r)
  }
  const out: R[] = []
  const placed = new Set<string>()
  const walk = (r: R, level: number, visible: boolean) => {
    if (placed.has(r.id)) return
    placed.add(r.id)
    if (visible) {
      out.push(r)
      depth[r.id] = level
    }
    const kids = children.get(r.id) ?? []
    if (kids.length) open[r.id] = expanded[r.id] === true
    for (const k of kids) walk(k, level + 1, visible && expanded[r.id] === true)
  }
  for (const r of roots) walk(r, 0, true)
  for (const r of rows) walk(r, 0, true)
  return { rows: out, depth, open }
}

export function InlineDatabase({ database, run, holder }: { database: string; run: Run; holder?: string }) {
  const t = useStrings()
  const navigate = useNavigate()
  const [viewId, setViewId] = useState<string | null>(null)
  const [tabs, setTabs] = useState<DatabaseTabs | null>(null)
  return (
    <Stack>
      <Stack direction="horizontal" align="center" justify={tabs?.showTitle === false ? 'end' : 'between'}>
        {tabs?.showTitle === false ? null : <Text weight="semibold">{tabs?.title || t.untitled}</Text>}
        <Button icon="maximize" variant="ghost" onPress={() => navigate(`/pages/${database}`)}>
          {t.openFullPage}
        </Button>
      </Stack>
      {tabs ? (
        <Stack direction="horizontal" align="center">
          <Tabs value={tabs.view} tabs={tabs.views} label={t.views} onChange={setViewId} display={tabs.display} {...(tabs.reorder ? { movable: true, onReorder: tabs.reorder } : {})} />
          {tabs.add ? <Button icon="add" variant="ghost" onPress={tabs.add}>{t.newView}</Button> : null}
        </Stack>
      ) : null}
      <DatabaseView database={database} holder={holder} run={run} viewId={viewId} onViewId={setViewId} onTabs={setTabs} />
    </Stack>
  )
}

function localDay(): string {
  const today = new Date()
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
}

export function DatabaseView({ database, holder, run, viewId, onViewId, onTabs, sourcesOf }: { database: string; holder?: string; run: Run; viewId: string | null; onViewId: (id: string | null) => void; onTabs: (tabs: DatabaseTabs | null) => void; sourcesOf?: string }) {
  const t = useStrings()
  const { locale } = useShellContext()
  const navigate = useNavigate()
  const setViewId = onViewId
  const [search, setSearch] = useState('')
  const searched = useDebounced(search.trim())
  const [posts, setPosts] = useState(30)
  const [shownRows, setShownRows] = useState<{ view: string | null; n: number }>({ view: null, n: 0 })
  const loaded = shownRows.view === viewId ? shownRows.n : 0
  const [rowWindow, setRowWindow] = useState<{ view: string | null; from: number }>({ view: null, from: 0 })
  const from = rowWindow.view === viewId ? rowWindow.from : 0
  const query = useLiveRead<QueryViewResult>('queryView', { database, timeZone: ZONE, today: localDay(), posts, choices: true, ...(holder ? { holder } : {}), ...(loaded ? { shown: loaded } : {}), ...(from ? { from } : {}), ...(viewId ? { view: viewId } : {}), ...(searched ? { search: searched } : {}) }, WATCHED, (data, c) => aboutDatabases([database, data.database.id, ...data.properties.flatMap((p) => (p.relation ? [p.relation] : []))])(c))
  const relationProps = (query.data?.properties ?? []).filter((p) => p.type === 'relation' && p.relation)
  const relationReads = RELATION_SLOTS.map((i) => relationProps[i]).map((p) => ({ p, read: { data: (p?.relation ? query.data?.relationChoices[p.relation] : undefined) ?? null } }))
  const duplicateView = useCall<{ id: string }>('duplicateView')
  const movePage = useCall('movePage')
  const [inserting, setInserting] = useState<{ key: string; after: boolean } | null>(null)
  const addRow = useCall<{ id: string }>('addRow')
  const rowTemplates = useLiveRead<{ templates: { id: string; title: string; icon: string | null }[]; defaultTemplate: string | null }>('rowTemplates', { database }, ['pages'], (data, c) => c.id === database || templateTouches(data.templates)(c))
  const setDefault = useCall('setDefaultTemplate')
  const favorite = useCall('favorite')
  const favorites = useReadAction<{ pages: { id: string }[] }>(app, 'favorites', rowTemplates.data?.templates.length ? {} : null, { collections: ['favorites'] })
  const addProperty = useCall('addProperty')
  const deleteProperty = useCall('deleteProperty')
  const renameProperty = useCall('changeProperty')
  const createView = useCall<{ id: string }>('createView')
  const updateView = useCall('updateView')
  const deleteView = useCall('deleteView')
  const setCell = useCall('setCell')
  const setCells = useCall('setCells')
  const createOption = useOptionCreate()
  const archive = useCall('archivePage')
  const setSubItems = useCall('setSubItems')
  const setDependencies = useCall('setDependencies')
  const mergeCsv = useCall<{ rows: number; skipped: string[] }>('mergeCsv')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [subOf, setSubOf] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [buttoning, setButtoning] = useState<{ id: string; draft: ButtonDraft } | null>(null)
  const [aiing, setAiing] = useState<({ id: string } & AiDraft) | null>(null)
  const fillWithAi = useCall<{ filled: number; more: boolean }>('fillWithAi')
  const tree = useLiveRead<TreeResult>('tree', draft?.type === 'relation' || draft?.type === 'button' || buttoning ? {} : null, ['pages'], (data, c) => treeTouches(data.nodes)(c))
  const rollupTarget = draft?.type === 'rollup' ? (query.data?.properties.find((p) => p.id === draft.rollupRelation)?.relation ?? null) : null
  const targetProps = useReadAction<{ properties: { id: string; name: string; type: PropertyType }[] }>(app, 'databaseProperties', rollupTarget ? { database: rollupTarget } : null, { collections: ['pages'], touches: (c) => c.id === rollupTarget })
  const [newRow, setNewRow] = useState<string | null>(null)
  const [peek, setPeek] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [copyingDatabase, setCopyingDatabase] = useState(false)
  const duplicateRows = useCall<{ ids: string[] }>('duplicateRows')
  const [moved, setMoved] = useState<{ view: string; layout: ViewLayout } | null>(null)
  const [naming, setNaming] = useState<{ type: ViewKind; name: string } | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [prefixing, setPrefixing] = useState<{ id: string; prefix: string } | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const [retyping, setRetyping] = useState<{ id: string; name: string; type: PropertyType; relation: string } | null>(null)
  const [unmatched, setUnmatched] = useState<DatabaseProperty | null>(null)
  const [guarding, setGuarding] = useState<string | null>(null)
  const [setting, setSetting] = useState<string | null>(null)
  const [computing, setComputing] = useState<string | null>(null)
  const [moving, setMoving] = useState<string[] | null>(null)
  const [retitling, setRetitling] = useState<{ id: string; title: string } | null>(null)
  const renamePage = useCall('renamePage')
  const [repeating, setRepeating] = useState<Repeating | null>(null)
  const saveAutomation = useCall('saveAutomation')
  const [editing, setEditing] = useState<{ id: string; name: string; options: SelectChoice[]; added: string; addedGroup: StatusGroup } | null>(null)
  const [automating, setAutomating] = useState(false)
  const [sourcing, setSourcing] = useState(false)
  const [ruling, setRuling] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [sorting, setSorting] = useState(false)
  const [coloring, setColoring] = useState(false)
  const [laying, setLaying] = useState(false)
  const setPageLayout = useCall('setPageLayout')
  const setMyView = useCall('setMyView')
  const resetMyView = useCall('resetMyView')
  const saveForEveryone = useCall('saveViewForEveryone')
  const pressNow = usePress(run, () => query.refresh(), setOpening)
  const pressing = usePressFlow((row, p, extra) => pressNow(row, p, true, extra))
  const press = pressing.start
  const duplicateProperty = useCall<{ property: DatabaseProperty; copying: boolean }>('duplicateProperty')
  const [describing, setDescribing] = useState<string | null>(null)
  const [wording, setWording] = useState<{ kind: 'database' | 'icon'; value: string } | null>(null)
  const describeDatabase = useCall('describeDatabase')
  const [peekMode, setPeekMode] = useState<'side' | 'center' | null>(null)
  const [typed, setTyped] = useState<{ data: QueryViewResult | null; cells: Record<string, unknown> }>({ data: null, cells: {} })
  const sidebarLayout = useNavigationLayout()

  const data = query.data
  const tabsKey = data ? `${data.view.id}|${data.view.display?.showTitle !== false}|${data.view.display?.tabs ?? ''}|${data.views.map((v) => `${v.id}:${v.name}:${v.type}:${v.position}:${v.display?.icon ?? ''}`).join(',')}` : ''
  useEffect(() => {
    if (!data) return
    const views = data.views
    const reorder = (values: string[]) => {
      const moved = reorderedPosition(views, values)
      if (moved) void run(async () => {
        await updateView.run(moved)
        await query.refresh()
      })
    }
    onTabs(views.length ? { title: data.database.title, views: views.map((v) => ({ value: v.id, label: v.display?.icon ? `${v.display.icon} ${v.name}` : v.name, icon: VIEW_ICONS[v.type] as PageView['icon'] })), view: data.view.id, showTitle: data.view.display?.showTitle !== false, display: data.view.display?.tabs ?? 'both', ...(data.database.writable ? { add: () => setNaming({ type: 'table', name: t.viewTable }), reorder } : {}) } : null)
  }, [tabsKey, data?.database.writable, data?.database.title])
  useEffect(() => () => onTabs(null), [])
  if (query.error) return <Banner tone="danger">{errorText(query.error, t)}</Banner>
  if (!data) return null
  const { properties, view, groups } = data
  const pendingCells = typed.data === data ? typed.cells : {}
  const rows = withTyped(view.display?.showIcons === false ? data.rows.map((r) => ({ ...r, icon: null })) : data.rows, pendingCells)
  const colorOf = (id: string) => {
    const tint = tintOf(data.colors?.[id])
    return tint ? { tint } : {}
  }
  const linked: Linked = data.linked ?? {}
  const writable = data.database.writable
  const addsRows = data.database.adds
  const refresh = () => query.refresh()
  const act = async (call: () => Promise<unknown>, done?: string) => {
    try {
      await call()
      if (done) void notify(done)
      await refresh()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const changeView = (patch: Record<string, unknown>) => {
    if (!writable || !view.id) return
    void act(() => updateView.run({ view: view.id, ...patch }))
  }
  const display = view.display ?? {}
  const viewTemplate = display.defaultTemplate && (rowTemplates.data?.templates ?? []).some((tpl) => tpl.id === display.defaultTemplate) ? { template: display.defaultTemplate } : {}
  const setDisplay = (patch: DisplayPatch) => changeView({ display: patch })
  const onGroupChange = (change: ViewGroupChange) => setDisplay(groupChange(display, change))
  const calcText = (v: Parameters<typeof formatCalc>[0]) => formatCalc(v, t, shortDate)
  const calculationFor = (key: string, type: PropertyType | 'title') => calculationOf(key, type, display, data.calculations, writable, t, shortDate)
  const changeQuery = (patch: Partial<Rules> & { sorts?: { property: string; direction: 'asc' | 'desc' }[] }) => {
    if (!view.id) return
    void act(() => setMyView.run({ view: view.id, ...patch }))
  }

  const saveProperty = async () => {
    if (!draft?.name.trim()) return
    const options = draft.type === 'select' || draft.type === 'multi'
      ? draft.options.split(',').map((l, i) => ({ label: l.trim(), color: COLORS[i % COLORS.length] })).filter((o) => o.label)
      : draft.type === 'status'
        ? [{ label: t.statusNotStarted, color: 'gray', group: 'todo' }, { label: t.statusInProgress, color: 'blue', group: 'progress' }, { label: t.statusDone, color: 'green', group: 'done' }]
        : undefined
    if (draft.type === 'relation' && !draft.relation) return
    if (draft.type === 'formula' && !draft.formula.trim()) return
    if (draft.type === 'rollup' && (!draft.rollupRelation || !draft.rollupProperty)) return
    const extra = draft.type === 'formula' ? { formula: draft.formula.trim() } : draft.type === 'rollup' ? { rollup: { relation: draft.rollupRelation, property: draft.rollupProperty, aggregate: draft.aggregate } } : draft.type === 'uniqueId' && draft.prefix.trim() ? { prefix: draft.prefix.trim() } : draft.type === 'button' ? { button: buttonSpec(draft.button, properties) } : AI_TYPES.includes(draft.type) && draft.ai.on && draft.ai.instruction.trim() ? { ai: { instruction: draft.ai.instruction.trim(), auto: draft.ai.auto } } : {}
    const at = inserting
    await act(async () => {
      const made = (await addProperty.run({ database, name: draft.name.trim(), type: draft.type, ...(options ? { options } : {}), ...(draft.type === 'relation' ? { relation: draft.relation } : {}), ...extra })) as DatabaseProperty
      if (!at || !view.id) return
      const order = tableColumns.map((c) => c.key)
      const index = order.indexOf(at.key)
      order.splice(index < 0 ? order.length : index + (at.after ? 1 : 0), 0, made.id)
      await updateView.run({ view: view.id, layout: { order, sizes: layout.sizes }, ...(view.shown.length ? { shown: [...view.shown, made.id] } : {}) })
    }, t.propertyAdded)
    setInserting(null)
    setDraft(null)
  }

  const saveRow = async () => {
    if (!newRow?.trim() || addRow.loading) return
    const parent = subOf && data.subItems ? { [data.subItems.property]: [subOf] } : {}
    await act(() => addRow.run({ database, title: newRow.trim(), values: { ...filledByFilters(properties, view), ...parent }, today: localDay(), ...viewTemplate }))
    if (subOf) setExpanded((e) => ({ ...e, [subOf]: true }))
    setSubOf(null)
    setNewRow(null)
  }
  const startSubItem = (rowId: string) => {
    setSubOf(rowId)
    setNewRow('')
  }
  const closeNewRow = () => {
    setSubOf(null)
    setNewRow(null)
  }
  const nestBy = data.subItems?.display === 'nested' ? data.subItems.property : null
  const treed = nest(rows, nestBy, expanded)
  const toggle = (rowId: string, open: boolean) => setExpanded((e) => ({ ...e, [rowId]: open }))
  const openRow = (id: string) => (view.openIn === 'page' ? navigate(`/pages/${id}`) : setPeek(id))
  const peekOrder = (view.type === 'table' || view.type === 'list' ? treed.rows : rows).map((r) => r.id)
  const carded = view.type === 'board' || view.type === 'gallery' || view.type === 'calendar'
  const subsOf = (id: string) => subItemLines(t, data.subRows?.[id] ?? [], t.untitled)
  const subItemEntry: MenuEntry[] = writable && data.subItems ? [{ id: 'sub-item', label: t.addSubItem, icon: 'add' }] : []
  const buttonProps = properties.filter((p) => p.type === 'button')
  const pressEntries: MenuEntry[] = writable ? buttonProps.map((p) => ({ id: `press:${p.id}`, label: p.name, icon: 'play' })) : []
  const aiEntries: MenuEntry[] = writable ? properties.filter((p) => p.ai && AI_TYPES.includes(p.type)).map((p) => ({ id: `ai:${p.id}`, label: fill(t.aiFillCell, { name: p.name }), icon: 'sparkles' })) : []
  const fillCell = (rowId: string, property: string) => void act(() => fillWithAi.run({ database, property, row: rowId }))
  const pressEntry = (rowId: string, id: string) => {
    const p = id.startsWith('press:') ? buttonProps.find((x) => x.id === id.slice('press:'.length)) : undefined
    if (p) press(rowId, p)
  }
  const linksMenu: MenuEntry[] = [
    { id: 'sub-items', label: t.subItems, icon: 'layers', checked: !!data.subItems },
    ...(data.subItems
      ? [
          { type: 'group' as const, label: t.subItemsShow, items: [{ id: 'display:nested', label: carded ? t.subItemsCard : t.subItemsNested, checked: data.subItems.display === 'nested' }, { id: 'display:flat', label: t.subItemsFlat, checked: data.subItems.display === 'flat' }] },
          ...(view.id && writable ? [{ type: 'group' as const, label: t.subItemsInclude, items: (['parents', 'both', 'subs'] as const).map((f) => ({ id: `include:${f}`, label: { parents: t.subItemsParents, both: t.subItemsBoth, subs: t.subItemsSubs }[f], checked: (view.display?.subItemFilter ?? (carded && data.subItems?.display === 'nested' ? 'parents' : 'both')) === f })) }] : []),
        ]
      : []),
    { type: 'separator' as const },
    { id: 'dependencies', label: t.dependencies, icon: 'link', checked: !!data.dependencies },
    ...(data.dependencies
      ? [
          { type: 'group' as const, label: t.dependencyShift, items: [{ id: 'shift:overlap', label: t.shiftOverlap, checked: data.dependencies.shift === 'overlap' }, { id: 'shift:keep', label: t.shiftKeep, checked: data.dependencies.shift === 'keep' }, { id: 'shift:none', label: t.shiftNone, checked: data.dependencies.shift === 'none' }] },
          { id: 'weekends', label: t.avoidWeekends, checked: data.dependencies.weekends === true },
        ]
      : []),
    { type: 'separator' as const },
    { id: 'page-layout', label: t.customizePageLayout, icon: 'layout' },
    { id: 'describe-database', label: data.database.description ? t.editDatabaseDescription : t.addDatabaseDescription, icon: 'edit' },
    { id: 'duplicate-database', label: t.duplicateDatabase, icon: 'copy' },
    { id: 'merge-csv', label: t.mergeCsv, icon: 'upload' },
    ...(sourcesOf ? [{ id: 'data-sources', label: t.dataSources, icon: 'layers' }] : []),
    { id: 'row-access', label: t.rowAccess, icon: 'lock' },
  ]
  const mergeFromCsv = async () => {
    const [file] = (await openFileDialog({ title: t.importCsvPick, accept: ['.csv'] })) ?? []
    if (!file) return
    await run(async () => {
      const merged = await mergeCsv.run({ database, file: file.id })
      await refresh()
      void notify(merged.skipped.length ? fill(t.csvMergedSkipped, { n: merged.rows, columns: merged.skipped.join(', ') }) : fill(t.csvImported, { n: merged.rows }))
    })
  }
  const onLinksMenu = (id: string) => {
    if (id === 'duplicate-database') setCopyingDatabase(true)
    if (id === 'merge-csv') void mergeFromCsv()
    if (id === 'data-sources') setSourcing(true)
    if (id === 'row-access') setRuling(true)
    if (id === 'page-layout') setLaying(true)
    if (id === 'describe-database') setWording({ kind: 'database', value: data.database.description ?? '' })
    if (id === 'sub-items') void act(() => setSubItems.run({ database, on: !data.subItems, name: t.parentItem }))
    if (id.startsWith('display:')) void act(() => setSubItems.run({ database, on: true, display: id.slice('display:'.length) }))
    if (id === 'dependencies') void act(() => setDependencies.run({ database, on: !data.dependencies, name: t.blockedBy }))
    if (id.startsWith('shift:')) void act(() => setDependencies.run({ database, on: true, shift: id.slice('shift:'.length) }))
    if (id === 'weekends') void act(() => setDependencies.run({ database, on: true, weekends: data.dependencies?.weekends !== true }))
    if (id.startsWith('include:')) setDisplay({ subItemFilter: id.slice('include:'.length) as 'parents' | 'both' | 'subs' })
  }
  const blockedBy = data.dependencies?.property ?? null
  const links = blockedBy ? rows.flatMap((r) => linkIds((r.values as Values)[blockedBy]).map((from) => ({ from, to: r.id }))) : undefined
  const addLink = ({ from, to }: { from: string; to: string }) => {
    const now = linkIds((rows.find((r) => r.id === to)?.values as Values | undefined)?.[blockedBy ?? ''])
    if (!blockedBy || from === to || now.includes(from)) return
    void act(() => setCell.run({ row: to, property: blockedBy, value: [...now, from] }))
  }

  const saveView = async () => {
    if (!naming?.name.trim() || createView.loading) return
    try {
      const made = await createView.run({ database, name: naming.name.trim(), type: naming.type, ...(holder ? { holder } : {}) })
      setNaming(null)
      setViewId(made.id)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const shown = view.shown.length ? view.shown.map((id) => properties.find((p) => p.id === id)).filter((p): p is DatabaseProperty => !!p) : properties
  const rowTints: Record<string, Tint> = Object.fromEntries(treed.rows.flatMap((r) => {
    const tint = tintOf(data.colors?.[r.id])
    return tint ? [[r.id, tint]] : []
  }))
  const relationOptions: Record<string, SelectOption[]> = Object.fromEntries(
    relationReads.flatMap(({ p, read }) => {
      if (!p || !read.data) return []
      const listed = read.data.rows.map((r) => ({ value: r.id, label: `${r.icon ? `${r.icon} ` : ''}${r.title || t.untitled}` }))
      const there = new Set(listed.map((o) => o.value))
      const used = new Set(rows.flatMap((r) => linkIds((r.values as Values)[p.id])))
      const held = [...used].flatMap((id) => {
        const l = linked[id]
        return l && !there.has(id) ? [{ value: id, label: `${l.icon ? `${l.icon} ` : ''}${l.title || t.untitled}` }] : []
      })
      return [[p.id, [...listed, ...held]]]
    }),
  )
  const editable = (p: DatabaseProperty) => writable && (data.myAccess[p.id] ?? 'write') === 'write' && (p.type !== 'relation' || !!relationOptions[p.id])
  const tableRows: TableRow[] = treed.rows.map((r) => ({
    id: r.id,
    title: r.icon ? `${r.icon} ${r.title}` : r.title,
    ...Object.fromEntries(shown.map((p) => [p.id, cellOf(p, (r.values as Values)[p.id], editable(p), t, linked, locale)])),
  }))
  const verification = shown.find((p) => p.type === 'verification')
  const verifiedOf = (r: (typeof rows)[number]) => !!verification && verificationOf((r.values as Values)[verification.id])?.expired === false
  const idProp = shown.find((p) => p.type === 'uniqueId')
  const idOf = (r: (typeof rows)[number]) => (idProp ? (idText(idProp, (r.values as Values)[idProp.id]) ?? undefined) : undefined)
  const labelOf = (r: (typeof rows)[number]) => [idOf(r), r.icon, r.title].filter(Boolean).join(' ')
  const pictureOf = (r: (typeof rows)[number]) => (display.cardFiles ? properties.filter((p) => p.id === display.cardFiles) : shown.filter((p) => p.type === 'files')).flatMap((p) => filesOf((r.values as Values)[p.id])).find((f) => !!f.file && isImage(f.file))?.file ?? null
  const layout = moved?.view === view.id ? moved.layout : view.layout
  const sortEntries: MenuEntry[] = [
    { id: 'asc', label: t.sortAscending, icon: 'arrow-up' },
    { id: 'desc', label: t.sortDescending, icon: 'arrow-down' },
  ]
  const columnMenu = (p: DatabaseProperty): MenuEntry[] => {
    const sorts = p.type === 'files' || p.type === 'button' || p.type === 'verification' ? [] : sortEntries
    return writable
      ? [{ id: 'rename', label: t.rename, icon: 'edit' }, ...(hasSettings(p) ? [{ id: 'settings', label: t.propertySettings, icon: 'settings' as const }] : []), ...(editsComputed(p) ? [{ id: 'computed', label: p.type === 'formula' ? t.editFormula : t.editRollup, icon: 'edit' as const }] : []), ...(choosing(p) ? [{ id: 'options', label: t.editOptions, icon: 'list' }] : []), ...(p.type === 'uniqueId' ? [{ id: 'prefix', label: t.changePrefix, icon: 'edit' }] : []), ...(p.type === 'button' ? [{ id: 'button', label: t.editButton, icon: 'edit' }] : []), ...(AI_TYPES.includes(p.type) ? [{ id: 'ai', label: t.aiSettings, icon: 'sparkles' }, ...(p.ai ? [{ id: 'ai-fill', label: t.aiFillNow, icon: 'sparkles' }] : [])] : []), ...(CONVERTIBLE_TYPES.includes(p.type as (typeof CONVERTIBLE_TYPES)[number]) ? [{ id: 'type', label: t.changeType, icon: 'type' }] : []), ...(p.unmatched ? [{ id: 'unmatched', label: fill(t.unmatchedValues, { n: p.unmatched.count }), icon: 'search' as const }] : []), ...sorts, ...(ACCESS_TYPES.includes(p.type) ? [{ id: 'access', label: t.propertyAccess, icon: 'lock' as const }] : []), { id: 'insert-left', label: t.insertLeft, icon: 'arrow-left' }, { id: 'insert-right', label: t.insertRight, icon: 'arrow-right' }, { id: 'hide', label: t.hideInView, icon: 'eye-off' }, ...(p.type === 'uniqueId' || p.type === 'verification' ? [] : [{ id: 'duplicate', label: t.duplicateProperty, icon: 'copy' as const }]), { type: 'separator' as const }, { id: 'delete', label: fill(t.deleteProperty, { name: p.name }), icon: 'trash', tone: 'danger' as const }]
      : sorts
  }
  const wrapEntry = (key: string): MenuEntry[] => (writable && view.id ? [{ id: 'wrap', label: t.wrapColumn, icon: 'text', checked: columnWraps(display, key) }] : [])
  const wrapOf = (key: string) => (display.wrapColumns && key in display.wrapColumns ? { wrap: display.wrapColumns[key] } : {})
  const headerOf = (key: string, type: PropertyType | 'title', calculation: TableColumn['calculation']): MenuEntry[] => (writable && view.id ? headerEntries(t, view, key, type, calculation) : [])
  const titleCalc = calculationFor('title', 'title')
  const placed = [{ key: 'title', label: t.title, sortable: true, menu: [...sortEntries, ...headerOf('title', 'title', titleCalc), ...wrapEntry('title')], calculation: titleCalc, ...wrapOf('title') } as TableColumn, ...shown.map((p) => {
    const calculation = calculationFor(p.id, p.type)
    return { ...column(p, editable(p), relationOptions[p.id]), menu: [...columnMenu(p), ...headerOf(p.id, p.type, calculation), ...wrapEntry(p.id)], calculation, ...wrapOf(p.id) }
  })]
  const onColumnMenu = ({ key, id }: { key: string; id: string }) => {
    if (id === 'asc' || id === 'desc') return changeQuery({ sorts: [{ property: key, direction: id }] })
    if (id === 'wrap') return setDisplay(wrapToggle(display, key).display)
    const header = headerChoice(id, key, view)
    if (header) return changeView(header)
    const p = properties.find((x) => x.id === key)
    if (!p) return
    if (id === 'rename') setRenaming({ id: p.id, name: p.name })
    if (id === 'settings') setSetting(p.id)
    if (id === 'computed') setComputing(p.id)
    if (id === 'prefix') setPrefixing({ id: p.id, prefix: p.prefix ?? '' })
    if (id === 'button') setButtoning({ id: p.id, draft: buttonDraft(p) })
    if (id === 'ai') setAiing({ id: p.id, on: true, instruction: p.ai?.instruction ?? '', auto: p.ai?.auto ?? false })
    if (id === 'ai-fill') fillAll(p)
    if (id === 'type') setRetyping({ id: p.id, name: p.name, type: p.type === 'person' || p.type === 'relation' ? 'text' : p.type, relation: '' })
    if (id === 'unmatched') setUnmatched(p)
    if (id === 'access') setGuarding(p.id)
    if (id === 'options') setEditing({ id: p.id, name: p.name, options: (p.options ?? []).map((o) => ({ ...o })), added: '', addedGroup: 'todo' })
    if (id === 'hide') changeView({ shown: shown.map((x) => x.id).filter((x) => x !== p.id) })
    if (id === 'insert-left' || id === 'insert-right') {
      setInserting({ key: p.id, after: id === 'insert-right' })
      newProperty()
    }
    if (id === 'delete') void act(() => deleteProperty.run({ database, property: p.id }), t.propertyDeleted)
    if (id === 'duplicate')
      void act(async () => {
        const made = await duplicateProperty.run({ database, property: p.id })
        if (!view.id) return
        const order = tableColumns.map((c) => c.key)
        const at = order.indexOf(p.id)
        order.splice(at < 0 ? order.length : at + 1, 0, made.property.id)
        const shownIds = view.shown.length ? view.shown.flatMap((x) => (x === p.id ? [x, made.property.id] : [x])) : null
        await updateView.run({ view: view.id, layout: { order, sizes: layout.sizes }, ...(shownIds ? { shown: shownIds } : {}) })
      }, t.propertyDuplicated)
  }
  const saveOptions = async () => {
    if (!editing || renameProperty.loading) return
    const extra = editing.added.trim() ? [{ label: editing.added.trim(), color: COLORS[editing.options.length % COLORS.length], group: editing.addedGroup }] : []
    await act(() => renameProperty.run({ database, property: editing.id, options: [...editing.options.filter((o) => o.label.trim()), ...extra] }))
    setEditing(null)
  }
  const setOption = (i: number, patch: Partial<SelectChoice>) => editing && setEditing({ ...editing, options: editing.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) })
  const colorOptions = COLORS.map((c) => ({ value: c, label: t[`color_${c}` as keyof Strings] as string, color: COLOR_HEX[c] }))
  const groupOptions = STATUS_GROUPS.map((g) => ({ value: g, label: t[`statusGroup_${g}`] }))
  const newProperty = () => setDraft({ name: '', type: 'text', options: '', relation: '', formula: '', rollupRelation: '', rollupProperty: '', aggregate: 'count', prefix: '', button: buttonDraft(undefined), ai: { on: false, instruction: '', auto: false } })
  const saveType = async () => {
    if (!retyping || renameProperty.loading) return
    await act(async () => {
      const made = (await renameProperty.run({ database, property: retyping.id, type: retyping.type, ...(retyping.type === 'relation' ? { relation: retyping.relation } : {}) })) as DatabaseProperty
      if (made.unmatched) setUnmatched(made)
    })
    setRetyping(null)
  }
  const pageOptions = (tree.data?.nodes ?? []).filter((n) => n.kind !== 'database').map((n) => ({ value: n.id, label: n.title || t.untitled }))
  const databaseOptions = (tree.data?.nodes ?? []).filter((n) => n.kind === 'database').map((n) => ({ value: n.id, label: n.title || t.untitled }))
  const saveAi = async () => {
    if (!aiing || renameProperty.loading) return
    const instruction = aiing.instruction.trim()
    if (aiing.on && !instruction) return
    await act(() => renameProperty.run({ database, property: aiing.id, ...(aiing.on ? { ai: { instruction, auto: aiing.auto } } : { clearAi: true }) }))
    setAiing(null)
  }
  const fillAll = (p: DatabaseProperty) =>
    void run(async () => {
      const done = await fillWithAi.run({ database, property: p.id })
      await refresh()
      void notify(fill(done.more ? t.aiFilledMore : t.aiFilled, { n: done.filled }))
    })
  const saveButton = async () => {
    if (!buttoning || renameProperty.loading) return
    await act(() => renameProperty.run({ database, property: buttoning.id, button: buttonSpec(buttoning.draft, properties) }))
    setButtoning(null)
  }
  const savePrefix = async () => {
    if (!prefixing || renameProperty.loading) return
    await act(() => renameProperty.run({ database, property: prefixing.id, prefix: prefixing.prefix.trim() }))
    setPrefixing(null)
  }
  const saveRename = async () => {
    const name = renaming?.name.trim()
    if (!renaming || !name || renameProperty.loading) return
    await act(() => renameProperty.run({ database, property: renaming.id, name }))
    setRenaming(null)
  }
  const rank = (key: string) => {
    const at = layout.order.indexOf(key)
    return at < 0 ? layout.order.length + placed.findIndex((c) => c.key === key) : at
  }
  const tableColumns = [...placed].sort((a, b) => rank(a.key) - rank(b.key)).map((c) => (layout.sizes[c.key] ? { ...c, size: layout.sizes[c.key] } : c))
  const editCell = ({ rowId, key, value }: { rowId: string; key: string; value: string | number | boolean | string[] | null }) => {
    const p = properties.find((x) => x.id === key)
    if (!p) return
    if (rows.find((r) => r.id === rowId)?.source) return void notify(t.mixedReadOnly)
    const before = (rows.find((r) => r.id === rowId)?.values as Values | undefined)?.[key] as DateValue | null | undefined
    if (p.type === 'status' && p.settings?.checkbox) return void act(() => setCell.run({ row: rowId, property: key, value: statusFromCheck(p, value === true) }))
    if (p.type === 'relation') return void act(() => setCell.run({ row: rowId, property: key, value: Array.isArray(value) ? value : value ? [value] : [] }))
    const end = p.type === 'date' && typeof value === 'string' && before?.end && before.end >= value ? before.end : null
    const cell = `${rowId}\u0000${key}`
    if (TYPED_AT_ONCE.has(p.type)) setTyped({ data, cells: { ...pendingCells, [cell]: value } })
    void act(async () => {
      try {
        await setCell.run({ row: rowId, property: key, value, ...(end ? { end } : {}) })
      } catch (err) {
        setTyped((now) => ({ data: now.data, cells: Object.fromEntries(Object.entries(now.cells).filter(([k]) => k !== cell)) }))
        throw err
      }
    })
  }
  const createCellOption = ({ rowId, key, label }: { rowId: string; key: string; label: string }) => {
    const p = properties.find((x) => x.id === key)
    if (!p) return
    const now = (rows.find((r) => r.id === rowId)?.values as Values | undefined)?.[key]
    void act(async () => {
      const id = await createOption(database, p, label)
      if (id) await setCell.run({ row: rowId, property: key, value: withOption(p, now, id) })
    })
  }
  const sort = view.sorts[0] ? { key: view.sorts[0].property, direction: view.sorts[0].direction } : undefined

  const sidebarEntry: MenuEntry[] = view.id && !holder ? [viewInSidebar(sidebarLayout, view.id) ? { id: 'sidebar', label: t.removeViewFromSidebar, icon: 'pin' } : { id: 'sidebar', label: t.addViewToSidebar, icon: 'pin' }] : []
  const viewMenu: MenuEntry[] = [
    { id: 'new-table', label: t.newTableView, icon: 'grid' },
    { id: 'new-board', label: t.newBoardView, icon: 'layout' },
    { id: 'new-list', label: t.newListView, icon: 'list' },
    { id: 'new-gallery', label: t.newGalleryView, icon: 'image' },
    { id: 'new-calendar', label: t.newCalendarView, icon: 'calendar' },
    { id: 'new-timeline', label: t.newTimelineView, icon: 'chart' },
    { id: 'new-chart', label: t.newChartView, icon: 'chart' },
    { id: 'new-form', label: t.newFormView, icon: 'edit' },
    { id: 'new-feed', label: t.newFeedView, icon: 'inbox' },
    { id: 'new-dashboard', label: t.newDashboardView, icon: 'chart' },
    ...(view.id
      ? [
          { type: 'separator' as const },
          { type: 'group' as const, label: t.openPagesIn, items: (['side', 'center', 'page'] as const).map((mode) => ({ id: `open-in:${mode}`, label: OPEN_LABEL(t, mode), checked: view.openIn === mode })) },
          ...(view.type === 'table' || view.type === 'list' || view.type === 'gallery' ? [{ type: 'group' as const, label: t.loadLimit, items: [10, 25, 50, 100, 0].map((n) => ({ id: `limit:${n}`, label: n ? String(n) : t.loadAll, checked: (view.limit ?? 0) === n })) }] : []),
          { type: 'separator' as const },
          { id: 'colors', label: t.conditionalColor, icon: 'brush' },
          { id: 'describe-view', label: view.description ? t.editViewDescription : t.addViewDescription, icon: 'edit' },
          { id: 'view-icon', label: t.viewIcon, icon: 'star' },
          { id: 'copy-view-link', label: t.copyViewLink, icon: 'link', share: { path: `/pages/${database}/${view.id}`, title: view.name } },
          { id: 'duplicate-view', label: t.duplicateView, icon: 'copy' },
          ...sidebarEntry,
        ]
      : []),
    ...(data.views.length > 1 && view.id ? [{ id: 'delete-view', label: t.deleteView, icon: 'trash', tone: 'danger' as const }] : []),
  ]
  const propertyMenu: MenuEntry[] = properties.map((p) => ({ id: `delete:${p.id}`, label: fill(t.deleteProperty, { name: p.name }), icon: 'trash', tone: 'danger' as const }))

  const templates = rowTemplates.data?.templates ?? []
  const shortcuts = new Set((favorites.data?.pages ?? []).map((p) => p.id))
  const preset = rowTemplates.data?.defaultTemplate ?? null
  const viewPreset = templates.find((tpl) => tpl.id === view.display?.defaultTemplate)?.id ?? null
  const templateMenu: MenuEntry[] = [
    ...templates.map((tpl) => ({ id: `use:${tpl.id}`, label: `${tpl.icon ? `${tpl.icon} ` : ''}${tpl.title}`, icon: 'copy' })),
    ...(templates.length ? [{ type: 'separator' as const }] : []),
    { id: 'default:', label: t.noDefaultTemplate, checked: preset === null },
    ...templates.map((tpl) => ({ id: `default:${tpl.id}`, label: fill(t.defaultTemplateIs, { title: tpl.title }), checked: preset === tpl.id })),
    ...(view.id && templates.length
      ? [{ type: 'separator' as const }, { id: 'viewdefault:', label: t.viewDefaultTemplateNone, checked: viewPreset === null }, ...templates.map((tpl) => ({ id: `viewdefault:${tpl.id}`, label: fill(t.viewDefaultTemplate, { title: tpl.title }), checked: viewPreset === tpl.id }))]
      : []),
    { type: 'separator' as const },
    ...templates.map((tpl) => ({ id: `repeat:${tpl.id}`, label: fill(t.repeatTemplate, { title: tpl.title }), icon: 'refresh' as const })),
    { type: 'separator' as const },
    ...templates.map((tpl) => ({ id: `dup:${tpl.id}`, label: fill(t.duplicateTemplate, { title: tpl.title }), icon: 'copy' })),
    { type: 'separator' as const },
    ...templates.map((tpl) => (shortcuts.has(tpl.id) ? { id: `unshortcut:${tpl.id}`, label: fill(t.removeShortcut, { title: tpl.title }), icon: 'star' } : { id: `shortcut:${tpl.id}`, label: fill(t.addShortcut, { title: tpl.title }), icon: 'star' })),
  ]
  const saveRepeat = async () => {
    if (!repeating || saveAutomation.loading) return
    const tpl = templates.find((x) => x.id === repeating.template)
    await act(() => saveAutomation.run({ database, name: fill(t.repeatName, { title: tpl?.title || t.untitled }).slice(0, 100), trigger: repeatTrigger(repeating), steps: [{ kind: 'addRow', database, title: '', template: repeating.template, values: [] }], zone: ZONE }), t.repeatSaved)
    setRepeating(null)
  }
  const onTemplateMenu = (id: string) => {
    const today = new Date()
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    if (id.startsWith('use:')) void act(() => addRow.run({ database, template: id.slice(4), today: day }).then((made) => openRow(made.id)))
    if (id.startsWith('dup:')) void act(() => duplicateRows.run({ rows: [id.slice(4)] }).then(() => rowTemplates.refresh()))
    if (id.startsWith('shortcut:')) void run(() => favorite.run({ page: id.slice('shortcut:'.length), on: true }).then(() => favorites.refresh()), t.shortcutAdded)
    if (id.startsWith('unshortcut:')) void run(() => favorite.run({ page: id.slice('unshortcut:'.length), on: false }).then(() => favorites.refresh()))
    if (id.startsWith('viewdefault:')) changeView({ display: { defaultTemplate: id.slice('viewdefault:'.length) || null } })
    if (id.startsWith('repeat:')) setRepeating({ template: id.slice('repeat:'.length), when: 'weekly', at: '09:00', weekday: '1', day: '1', month: '1' })
    if (id.startsWith('default:')) void act(() => setDefault.run({ database, ...(id.length > 8 ? { template: id.slice(8) } : {}) }).then(() => rowTemplates.refresh()))
  }

  const onViewMenu = (id: string) => {
    if (id === 'new-table') setNaming({ type: 'table', name: t.viewTable })
    if (id === 'new-board') setNaming({ type: 'board', name: t.viewBoard })
    if (id === 'new-list') setNaming({ type: 'list', name: t.viewList })
    if (id === 'new-gallery') setNaming({ type: 'gallery', name: t.viewGallery })
    if (id === 'new-calendar') setNaming({ type: 'calendar', name: t.viewCalendar })
    if (id === 'new-timeline') setNaming({ type: 'timeline', name: t.viewTimeline })
    if (id === 'new-chart') setNaming({ type: 'chart', name: t.viewChart })
    if (id === 'new-form') setNaming({ type: 'form', name: t.viewForm })
    if (id === 'new-feed') setNaming({ type: 'feed', name: t.viewFeed })
    if (id === 'new-dashboard') setNaming({ type: 'dashboard', name: t.viewDashboard })
    if (id === 'delete-view') void act(() => deleteView.run({ view: view.id }).then(() => setViewId(null)))
    if (id.startsWith('open-in:')) changeView({ openIn: id.slice('open-in:'.length) })
    if (id.startsWith('limit:')) changeView({ limit: Number(id.slice('limit:'.length)) })
    if (id === 'duplicate-view') void run(async () => setViewId((await duplicateView.run({ view: view.id, name: fill(t.copyOf, { title: view.name }).slice(0, 100) })).id))
    if (id === 'colors') setColoring(true)
    if (id === 'describe-view') setDescribing(view.description ?? '')
    if (id === 'view-icon') setWording({ kind: 'icon', value: display.icon ?? '' })
    if (id === 'sidebar') void toggleViewInSidebar(sidebarLayout, view.id, `${data.database.title} · ${view.name}`)
  }
  const readerViewMenu: MenuEntry[] = view.id ? [{ id: 'copy-view-link', label: t.copyViewLink, icon: 'link', share: { path: `/pages/${database}/${view.id}`, title: view.name } }, ...sidebarEntry] : []

  const groupProp = view.groupBy ? properties.find((p) => p.id === view.groupBy) : null
  const subProp = view.subGroupBy ? properties.find((p) => p.id === view.subGroupBy) : null
  const groupContext = { display, linked, locale }
  const groupLabel = (g: { id: string; label: string }) => labelOfGroup(groupProp, g.id, g.label, t, groupContext)
  const sections = data.sections ? viewGroups(data.sections, display, (s, depth) => labelOfGroup(depth ? subProp : groupProp, s.value, s.label, t, depth ? { ...groupContext, display: {} } : groupContext), (c) => (c ? COLOR_HEX[c] : undefined), calcText) : undefined
  const sectionOf = new Map((data.sections ?? []).map((s) => [s.id, s]))
  const boardCalc = Object.keys(display.calculations ?? {})[0]
  const preview = display.cardPreview ?? (view.type === 'gallery' ? (view.coverBy === 'none' ? 'none' : 'cover') : 'none')
  const size = display.cardSize ?? 'medium'
  const viewOptions = displayMenu(view.type, properties, view, tableColumns.filter((c) => !c.hidden), t, data.mixable)
  const onViewOptions = (id: string) => {
    const patch = displayChoice(id, view)
    if (patch) changeView(patch)
  }
  const listed = (p: DatabaseProperty) => p.type === 'person' || p.type === 'multi' || p.type === 'relation'
  const groupValue = (columnId: string, prop: DatabaseProperty | null | undefined = groupProp): unknown => {
    if (!prop) return null
    if (prop.type === 'checkbox') return columnId === 'true'
    if (columnId === NO_VALUE) return listed(prop) ? [] : null
    if (listed(prop)) return [columnId]
    if (prop.type === 'number') return Number(columnId)
    if (prop.type === 'date') return /^\d{4}(-\d{2}){0,2}$/.test(columnId) ? `${columnId}${columnId.length === 4 ? '-01-01' : columnId.length === 7 ? '-01' : ''}` : undefined
    return columnId
  }
  const movedValue = (cardId: string, from: string, to: string, prop: DatabaseProperty | null | undefined = groupProp): unknown => {
    if (!prop || !listed(prop)) return groupValue(to, prop)
    const now = (rows.find((r) => r.id === cardId)?.values as Values | undefined)?.[prop.id]
    const kept = (Array.isArray(now) ? (now as string[]) : []).filter((p) => p !== from)
    return to === NO_VALUE || kept.includes(to) ? kept : [...kept, to]
  }
  const laneProp = view.type === 'board' && data.lanes ? subProp : null
  const laneOf = new Map<string, string>()
  for (const lane of laneProp ? (data.lanes ?? []) : []) for (const id of lane.rows) if (!laneOf.has(id)) laneOf.set(id, lane.id)
  const firstLane = data.lanes?.[0]?.id
  const lanes: BoardLane[] | undefined = laneProp && data.lanes
    ? data.lanes.filter((l) => !display.hideEmpty || l.rows.length > 0).map((l) => ({
        id: l.id,
        label: labelOfGroup(laneProp, l.id, l.label, t, { ...groupContext, display: {} }),
        count: l.rows.length,
        collapsed: (display.collapsed ?? []).includes(`${LANE}${l.id}`),
        ...(l.color && COLOR_HEX[l.color] ? { color: COLOR_HEX[l.color] } : {}),
      }))
    : undefined
  const placeCard = async (cardId: string, before: string | null, after: string | null) => {
    if (view.sorts.length) return
    const order = rows.map((r) => r.id).filter((id) => id !== cardId)
    const next = before ?? (after ? (order[order.indexOf(after) + 1] ?? null) : null)
    if (!before && !after) return
    await movePage.run({ id: cardId, parent: database, ...(next ? { before: next } : {}) })
  }
  const moveCard = (move: BoardMove) => {
    if (!groupProp) return
    const value = move.from === move.to ? undefined : movedValue(move.cardId, move.from, move.to)
    if (move.from !== move.to && value === undefined) return void notify(t.groupNoMove)
    const fromLane = laneOf.get(move.cardId) ?? firstLane
    const lane = laneProp && move.lane !== undefined && fromLane !== undefined && move.lane !== fromLane ? movedValue(move.cardId, fromLane, move.lane, laneProp) : undefined
    if (laneProp && move.lane !== undefined && move.lane !== fromLane && lane === undefined) return void notify(t.groupNoMove)
    void act(async () => {
      if (laneProp && lane !== undefined) await setCells.run({ row: move.cardId, values: { ...(value !== undefined ? { [groupProp.id]: value } : {}), [laneProp.id]: lane } })
      else if (value !== undefined) await setCell.run({ row: move.cardId, property: groupProp.id, value })
      await placeCard(move.cardId, move.before, move.after)
    })
  }
  const groupIds = (groups ?? []).map((g) => g.id)
  const shiftGroup = (id: string, by: number) => {
    const at = groupIds.indexOf(id)
    const to = at + by
    if (at < 0 || to < 0 || to >= groupIds.length) return
    const order = [...groupIds]
    order.splice(at, 1)
    order.splice(to, 0, id)
    setDisplay({ groupOrder: order, groupSort: 'manual' })
  }
  const columns: BoardColumn[] = (groups ?? []).filter((g) => !display.hideEmpty || g.rows.length > 0).map((g) => ({
    id: g.id,
    title: groupLabel(g),
    color: g.color ? COLOR_HEX[g.color] : undefined,
    collapsed: (display.collapsed ?? []).includes(g.id),
    hidden: (display.hidden ?? []).includes(g.id),
    calculation: boardCalc && sectionOf.get(g.id)?.calculations[boardCalc] ? `${t[`calc_${display.calculations![boardCalc]!}`]} ${calcText(sectionOf.get(g.id)!.calculations[boardCalc]!)}` : undefined,
    cards: g.rows.map((r) => {
      const tags = shown.filter((p) => p.id !== view.groupBy && choosing(p)).flatMap((p) => {
        const text = shownText(p, (r.values as Values)[p.id], t, linked, locale)
        return (Array.isArray(text) ? text : text ? [text] : []).map((label) => ({ label, color: COLOR_HEX[(p.options ?? []).find((o) => o.label === label)?.color ?? ''] }))
      })
      const person = shown.find((p) => p.type === 'person' && p.id !== view.groupBy)
      const date = shown.find((p) => p.type === 'date')
      const attached = shown.filter((p) => p.type === 'files').reduce((n, p) => n + filesOf((r.values as Values)[p.id]).length, 0)
      return {
        id: r.id,
        title: r.title,
        caption: idOf(r),
        ...(preview === 'cover' ? { cover: display.cardFiles ? pictureOf(r) : (data.covers?.[r.id] ?? pictureOf(r)), ...(!display.cardFiles && data.covers?.[r.id] && data.coverYs?.[r.id] !== undefined ? { coverY: data.coverYs[r.id] } : {}) } : preview === 'content' ? { excerpt: data.excerpts?.[r.id] } : {}),
        ...(lanes ? { lane: laneOf.get(r.id) ?? firstLane } : {}),
        tags: [...tags, ...(attached ? [{ label: `📎 ${attached}` }] : []), ...(verifiedOf(r) ? [{ label: `✓ ${t.verified}` }] : []), ...subsOf(r.id).map((label) => ({ label }))],
        people: person ? ((r.values as Values)[person.id] as string[]) : undefined,
        date: date ? ((r.values as Values)[date.id] as { start: string } | null)?.start : undefined,
        ...colorOf(r.id),
      }
    }),
  }))

  const dates = properties.filter((p) => p.type === 'date')
  const dateProp = view.dateBy ? dates.find((p) => p.id === view.dateBy) : undefined
  const endProp = view.endBy ? dates.find((p) => p.id === view.endBy) : undefined
  const startOf = (r: (typeof rows)[number]) => (dateProp ? ((r.values as Values)[dateProp.id] as { start: string; end: string | null } | null) : null)
  const endOf = (r: (typeof rows)[number]): string | null => {
    if (endProp) return ((r.values as Values)[endProp.id] as { start: string } | null)?.start ?? null
    return startOf(r)?.end ?? null
  }
  type Range = { start: string; end: string | null } | null
  const rangeOf = (r: (typeof rows)[number], p: DatabaseProperty): Range => (r.values as Values)[p.id] as Range
  const shifted = (before: Range, start: string): Record<string, string | null> => ({ value: start, end: before?.end ? shift(before.end, daysBetween(before.start, start)) : null })
  const reschedule = (rowId: string, start: string, end: string | null) => {
    const row = rows.find((r) => r.id === rowId)
    if (!dateProp || !row) return
    const values: Record<string, unknown> = {}
    const put = (p: DatabaseProperty, v: Record<string, string | null>) => {
      values[p.id] = v.value
      values[`${p.id}:end`] = v.end
    }
    if (endProp) {
      put(dateProp, shifted(rangeOf(row, dateProp), start))
      if (end) put(endProp, shifted(rangeOf(row, endProp), end))
    } else {
      const before = rangeOf(row, dateProp)
      put(dateProp, { value: start, end: end && (end > start || before?.end) ? end : null })
    }
    void act(() => setCells.run({ row: rowId, values, ...(view.type === 'timeline' && view.id ? { view: view.id } : {}) }))
  }
  const events = rows.flatMap((r) => {
    const d = startOf(r)
    if (!d?.start) return []
    const end = endOf(r)
    const subs = data.subRows?.[r.id]?.length ?? 0
    return [{ id: r.id, title: subs ? `${labelOf(r)} · ${fill(t.subItemsOnCard, { n: subs })}` : labelOf(r), start: d.start, ...(end && end >= d.start ? { end } : {}), allDay: true, ...colorOf(r.id) }]
  })
  const timelineColumns = shown.filter((p) => p.type !== 'relation' && p.type !== 'files' && p.type !== 'button' && p.id !== view.dateBy && p.id !== view.endBy).slice(0, 3)
  const timelineRows: TimelineRow[] = rows.map((r) => {
    const d = startOf(r)
    const end = endOf(r)
    const values = Object.fromEntries(
      timelineColumns.flatMap((p) => {
        const text = shownText(p, (r.values as Values)[p.id], t, linked, locale)
        const said = Array.isArray(text) ? text.join(', ') : text
        return said ? [[p.id, said]] : []
      }),
    )
    return { id: r.id, title: labelOf(r), values, ...(d?.start ? { start: d.start, end: end && end >= d.start ? end : d.start } : {}), ...colorOf(r.id) }
  })
  const unscheduled = view.type === 'timeline' ? rows.filter((r) => !startOf(r)?.start) : []
  const cardProps = shown.filter((p) => p.type !== 'relation').slice(0, 3)
  const reorderable = writable && !view.sorts.length
  const dropOnCard = (target: string) => (drop: DropDetail) => {
    if (drop.kind !== 'items') return
    const moving = drop.items.map((i) => i.data).filter((d): d is string => typeof d === 'string' && d !== target)
    void act(async () => {
      for (const id of moving) await movePage.run({ id, parent: database, before: target })
    })
  }
  type Row = (typeof rows)[number]
  const galleryOf = (list: Row[]) => (
    <Grid columns={GALLERY_COLUMNS[size]}>
      {list.map((r) => {
        const cover = preview === 'cover' ? (display.cardFiles ? pictureOf(r) : (data.covers?.[r.id] ?? pictureOf(r))) : null
        const coverY = preview === 'cover' && !display.cardFiles && data.covers?.[r.id] ? data.coverYs?.[r.id] : undefined
        const excerpt = preview === 'content' ? data.excerpts?.[r.id] : undefined
        const card = (
          <Card key={r.id} padding="none" label={r.title} onPress={() => openRow(r.id)} {...colorOf(r.id)} {...(pressEntries.length ? { menu: pressEntries, onMenuSelect: (id: string) => pressEntry(r.id, id) } : {})}>
            {cover ? <Image file={cover} alt="" fit={display.fitImage ? 'contain' : 'cover'} aspect={size === 'small' ? 'square' : 'video'} {...(coverY !== undefined ? { positionY: coverY } : {})} /> : null}
            <Stack gap="xs">
              <Text weight="medium" truncate>
                {r.icon ? `${r.icon} ${r.title}` : r.title || t.untitled}
              </Text>
              {excerpt ? (
                <Text tone="muted" size="sm">
                  {excerpt}
                </Text>
              ) : null}
              {cardProps.map((p) => {
                const text = shownText(p, (r.values as Values)[p.id], t, linked, locale)
                const said = Array.isArray(text) ? text.join(', ') : text
                return said ? (
                  <Text key={p.id} tone="muted" size="sm" truncate>
                    {said}
                  </Text>
                ) : null
              })}
              {subsOf(r.id).map((line, i) => (
                <Text key={`sub:${i}`} tone="muted" size="sm" truncate>
                  {line}
                </Text>
              ))}
            </Stack>
          </Card>
        )
        return reorderable ? (
          <DropTarget key={r.id} accept={[ROW_DRAG]} label={t.moveHere} onDrop={dropOnCard(r.id)}>
            <Draggable type={ROW_DRAG} data={r.id} label={r.title}>
              {card}
            </Draggable>
          </DropTarget>
        ) : (
          card
        )
      })}
    </Grid>
  )
  const listOf = (list: typeof treed.rows, adding: boolean) => (
    <List onAdd={writable && adding ? (title) => void act(() => addRow.run({ database, title, values: filledByFilters(properties, view), today: localDay(), ...viewTemplate })) : undefined} addLabel={t.newRow}>
      {list.map((r) => (
        <ListItem
          key={r.id}
          icon="document"
          caption={idOf(r)}
          thumbnail={pictureOf(r)}
          title={r.icon ? `${r.icon} ${r.title}` : r.title}
          onPress={() => openRow(r.id)}
          {...colorOf(r.id)}
          {...(nestBy && adding ? { depth: treed.depth[r.id] ?? 0 } : {})}
          {...(adding && r.id in treed.open ? { expanded: treed.open[r.id], onExpandChange: (open: boolean) => toggle(r.id, open) } : {})}
          {...(subItemEntry.length || pressEntries.length ? { menu: [...subItemEntry, ...pressEntries], onMenuSelect: (id: string) => (id === 'sub-item' ? startSubItem(r.id) : pressEntry(r.id, id)) } : {})}
          {...(verifiedOf(r) ? { marker: 'check', markerLabel: t.verified } : {})}
        />
      ))}
    </List>
  )
  const richCell = (r: Row, p: DatabaseProperty) => {
    if (p.type === 'files') {
      const files = filesOf((r.values as Values)[p.id])
      return files.length
        ? [
            <TableCell key={`${r.id}:${p.id}`} row={r.id} column={p.id}>
              <Stack direction="horizontal" gap="xs" wrap>
                {files.slice(0, 4).map((f) =>
                  !f.file ? (
                    <Link key={f.id} href={f.link?.url}>
                      {`${cloudIcon(f.link ?? {})} ${fileName(f)}`}
                    </Link>
                  ) : isImage(f.file) ? (
                    <Image key={f.id} file={f.file} alt={f.file.name} aspect="auto" height={24} fit="cover" rounded />
                  ) : (
                    <FileLink key={f.id} file={f.file} />
                  ),
                )}
              </Stack>
            </TableCell>,
          ]
        : []
    }
    if (p.type === 'button' && writable)
      return [
        <TableCell key={`${r.id}:${p.id}`} row={r.id} column={p.id}>
          <Button size="sm" variant="secondary" icon="play" onPress={() => press(r.id, p)}>
            {p.name}
          </Button>
        </TableCell>,
      ]
    return []
  }

  const groupable = properties.filter((p) => GROUPABLE.includes(p.type))
  const filterable = [titleProperty(t), ...properties.filter((p) => p.type !== 'button')]
  const rules: Rules = { match: view.match, filters: view.filters, groups: view.groups }
  const advancedOn = view.match === 'or' || view.groups.length > 0

  return (
    <Stack>
      {data.database.description ? <Text size="sm">{data.database.description}</Text> : null}
      {view.description ? (
        <Text tone="muted" size="sm">
          {view.description}
        </Text>
      ) : null}
      <Stack direction="horizontal" wrap>
        {writable ? (
          <Menu
            label={t.viewSettings}
            icon="sliders"
            items={[{ id: 'settings-views', label: t.views, icon: 'layout', items: prefixed(viewMenu, 'v|') }, ...(viewOptions.length ? [{ id: 'settings-options', label: t.viewOptions, icon: 'sliders' as const, items: prefixed(viewOptions, 'o|') }] : []), { id: 'settings-source', label: t.databaseMore, icon: 'layers', items: prefixed(linksMenu, 'd|') }, { id: 'settings-automations', label: t.automations, icon: 'refresh' }]}
            onSelect={(id) => (id.startsWith('v|') ? onViewMenu(id.slice(2)) : id.startsWith('o|') ? onViewOptions(id.slice(2)) : id.startsWith('d|') ? onLinksMenu(id.slice(2)) : id === 'settings-automations' ? setAutomating(true) : undefined)}
          />
        ) : null}
        {writable ? <Menu label={t.views} icon="layout" items={viewMenu} onSelect={onViewMenu} /> : readerViewMenu.length ? <Menu label={t.views} icon="layout" items={readerViewMenu} onSelect={onViewMenu} /> : null}
        {writable ? (
          <Button icon="add" onPress={newProperty}>
            {t.addProperty}
          </Button>
        ) : null}
        {writable && properties.length ? <Menu label={t.properties} icon="settings" items={propertyMenu} onSelect={(id) => {
          const gone = id.slice('delete:'.length)
          void act(() => deleteProperty.run({ database, property: gone }), t.propertyDeleted)
        }} /> : null}
        {addsRows ? (
          <Button variant="primary" icon="add" onPress={() => setNewRow('')}>
            {t.newRow}
          </Button>
        ) : null}
        {writable && templates.length ? <Menu label={t.newRowFromTemplate} icon="copy" items={templateMenu} onSelect={onTemplateMenu} /> : null}
        {writable ? <Menu label={t.databaseMore} icon="layers" items={linksMenu} onSelect={onLinksMenu} /> : null}
        {writable && viewOptions.length ? <Menu label={t.viewOptions} icon="sliders" items={viewOptions} onSelect={onViewOptions} /> : null}
        <Button icon="refresh" onPress={() => setAutomating(true)}>
          {t.automations}
        </Button>
      </Stack>
      <AutomationsPanel database={database} properties={properties} open={automating} onClose={() => setAutomating(false)} run={run} />
      {sourcesOf ? <DataSourcesDialog database={sourcesOf} open={sourcing} onClose={() => setSourcing(false)} run={act} /> : null}
      {ruling ? <RowAccessDialog database={database} properties={properties} rules={data.rowAccess ?? []} onClose={() => setRuling(false)} run={act} /> : null}

      {view.type === 'form' ? null : (
        <>
          <FilterBar
            search={search}
            searchPlaceholder={t.searchRows}
            onSearchChange={setSearch}
            onClear={view.id ? () => changeQuery({ filters: [], groups: [], match: 'and' }) : undefined}
            actions={
              view.id ? (
                <Stack direction="horizontal" gap="xs">
                  <Button variant="ghost" icon="sort" onPress={() => setSorting(true)}>
                    {sortsLabel(t, view.sorts.length)}
                  </Button>
                  <Button variant="ghost" icon="filter" onPress={() => setAdvanced(true)}>
                    {advancedOn ? fill(t.advancedFilterCount, { n: rulesCount(rules) }) : t.advancedFilter}
                  </Button>
                  {view.personal ? (
                    <Button variant="ghost" icon="undo" onPress={() => void act(() => resetMyView.run({ view: view.id }))}>
                      {t.resetView}
                    </Button>
                  ) : null}
                  {view.personal && writable ? (
                    <Button variant="primary" icon="save" onPress={() => void act(() => saveForEveryone.run({ view: view.id }))}>
                      {t.saveForEveryone}
                    </Button>
                  ) : null}
                </Stack>
              ) : undefined
            }
          >
            {advancedOn ? null : filterable.map((p) => <FilterChip key={p.id} p={p} properties={filterable} filters={view.filters} onChange={(filters) => changeQuery({ filters })} />)}
          </FilterBar>
          {view.personal ? (
            <Text tone="muted" size="sm">
              {t.viewOnlyForYou}
            </Text>
          ) : null}
          <AdvancedFilter
            open={advanced}
            properties={filterable}
            value={rules}
            onClose={() => setAdvanced(false)}
            onSave={(next) => {
              setAdvanced(false)
              changeQuery(next)
            }}
          />
          <SortsDialog open={sorting} properties={[titleProperty(t), ...properties]} sorts={view.sorts} onClose={() => setSorting(false)} onChange={(sorts) => changeQuery({ sorts })} />
        </>
      )}

      {writable && (view.type === 'calendar' || view.type === 'timeline') && dates.length ? (
        <Stack direction="horizontal">
          <Select label={t.datesFrom} value={view.dateBy ?? undefined} options={dates.filter((p) => p.id !== view.endBy).map((p) => ({ value: p.id, label: p.name }))} onChange={(dateBy) => changeView({ dateBy })} />
          {view.type === 'timeline' ? (
            <Select
              label={t.endsFrom}
              value={view.endBy ?? ''}
              options={[{ value: '', label: t.endOfRange }, ...dates.filter((p) => p.id !== view.dateBy).map((p) => ({ value: p.id, label: p.name }))]}
              onChange={(endBy) => changeView(endBy ? { endBy } : { clearEnd: true })}
            />
          ) : null}
        </Stack>
      ) : null}
      {writable && view.type === 'board' && groupable.length ? (
        <Select label={t.groupBy} value={view.groupBy ?? undefined} options={groupable.map((p) => ({ value: p.id, label: p.name }))} onChange={(groupBy) => changeView({ groupBy })} />
      ) : null}

      {data.truncated ? <Banner tone="warning">{t.rowsTruncated}</Banner> : null}
      {data.total > rows.length && (view.type === 'table' || view.type === 'list' || view.type === 'gallery') ? (
        <Button variant="ghost" icon="chevron-down" onPress={() => setShownRows({ view: viewId, n: rows.length + (view.limit ?? 25) })}>
          {fill(t.loadMore, { n: data.total - rows.length })}
        </Button>
      ) : null}
      {data.from > 0 || data.more ? (
        <Stack direction="horizontal" gap="sm" align="center" wrap>
          <Text tone="muted" size="sm">
            {fill(t.rowsWindow, { from: (data.from + 1).toLocaleString(locale), to: (data.from + data.total).toLocaleString(locale), total: data.matching.toLocaleString(locale) })}
          </Text>
          {data.from > 0 ? (
            <Button variant="ghost" icon="chevron-up" onPress={() => setRowWindow({ view: viewId, from: Math.max(0, data.from - data.total) })}>
              {t.rowsPrevious}
            </Button>
          ) : null}
          {data.more ? (
            <Button variant="ghost" icon="chevron-down" onPress={() => setRowWindow({ view: viewId, from: data.from + data.total })}>
              {fill(t.rowsNext, { n: Math.min(data.total, data.matching - data.from - data.total).toLocaleString(locale) })}
            </Button>
          ) : null}
        </Stack>
      ) : null}

      {view.type === 'chart' ? (
        <ChartLayout data={data} t={t} hex={COLOR_HEX} writable={writable} change={changeView} onOpenRow={openRow} />
      ) : view.type === 'dashboard' ? (
        <DashboardLayout data={data} t={t} hex={COLOR_HEX} writable={writable} act={act} onOpenRow={openRow} />
      ) : view.type === 'feed' ? (
        <FeedLayout data={data} t={t} size={posts} act={act} onMore={() => setPosts((n) => Math.min(300, n + 30))} onOpen={setPeek} tags={(r) => cardProps.filter((p) => p.type !== 'person' && p.type !== 'createdBy' && p.type !== 'editedBy').flatMap((p) => {
          const text = shownText(p, (r.values as Values)[p.id], t, linked, locale)
          return Array.isArray(text) ? text : text ? [text] : []
        })} />
      ) : view.type === 'form' ? (
        writable ? <FormEditor data={data} t={t} run={act} /> : data.form ? <FormFill id={data.form.id} t={t} /> : null
      ) : view.type === 'board' ? (
        groupProp ? (
          <Board
            label={view.name}
            columns={columns}
            disabled={!writable}
            cardSize={size}
            coverFit={display.fitImage ? 'contain' : 'cover'}
            onGroupChange={onGroupChange}
            onCardPress={(id) => openRow(id)}
            {...(pressEntries.length ? { cardMenu: pressEntries, onCardAction: ({ cardId, actionId }: { cardId: string; actionId: string }) => pressEntry(cardId, actionId) } : {})}
            onMove={moveCard}
            {...(lanes ? { lanes, onLaneToggle: ({ id, collapsed }: { id: string; collapsed: boolean }) => setDisplay({ collapsed: toggled(display.collapsed, `${LANE}${id}`, collapsed) }) } : {})}
            {...(writable ? { groupMenu: [{ id: 'left', label: t.moveGroupLeft, icon: 'arrow-left' as const }, { id: 'right', label: t.moveGroupRight, icon: 'arrow-right' as const }], onGroupMenu: ({ groupId, id }: { groupId: string; id: string }) => shiftGroup(groupId, id === 'left' ? -1 : 1) } : {})}
            onAdd={writable ? ({ columnId, title, lane }) => void act(() => addRow.run({ database, title, values: { [groupProp.id]: groupValue(columnId), ...(laneProp && lanes && lane !== undefined ? { [laneProp.id]: groupValue(lane, laneProp) } : {}) }, ...viewTemplate })) : undefined}
          />
        ) : (
          <EmptyState icon="layout" title={t.boardNeedsGroup} description={t.boardNeedsGroupHint} />
        )
      ) : view.type === 'calendar' ? (
        dateProp ? (
          <Calendar
            label={view.name}
            view={display.calendarView ?? 'month'}
            weekends={display.weekends !== false}
            onWeekendsChange={(weekends) => setDisplay({ weekends })}
            onNavigate={({ view: shownAs }) => {
              if ((shownAs === 'month' || shownAs === 'week') && shownAs !== (display.calendarView ?? 'month')) setDisplay({ calendarView: shownAs })
            }}
            events={events}
            editable={writable}
            onSelect={(id) => openRow(id)}
            onMove={({ id, start, end: to }) => {
              const row = rows.find((r) => r.id === id)
              const before = row ? startOf(row) : null
              const from = dayOf(start)
              const end = row ? endOf(row) : null
              if (before?.start && from === dayOf(before.start) && to && dayOf(to) !== dayOf(end ?? before.start)) return reschedule(id, before.start, dayOf(to))
              reschedule(id, from, before?.start && end ? shift(end, daysBetween(before.start, from)) : null)
            }}
            onCreate={writable ? ({ start }) => void act(() => addRow.run({ database, title: t.untitled, values: { [dateProp.id]: dayOf(start) }, ...viewTemplate })) : undefined}
          />
        ) : (
          <EmptyState icon="calendar" title={t.needsDate} description={t.needsDateHint} />
        )
      ) : view.type === 'timeline' ? (
        dateProp ? (
          <>
          <Timeline
            label={view.name}
            rows={timelineRows}
            scale={display.zoom ?? 'month'}
            scales={ZOOMS}
            onScaleChange={(zoom) => setDisplay({ zoom })}
            table={display.showTable !== false}
            onTableChange={(showTable) => setDisplay({ showTable })}
            columns={timelineColumns.map((p) => ({ key: p.id, label: p.name }))}
            {...(sections ? { groups: sections, onGroupChange } : {})}
            editable={writable}
            links={links}
            onLink={writable && blockedBy ? addLink : undefined}
            onRowPress={(id) => openRow(id)}
            onMove={({ id, start, end }) => reschedule(id, dayOf(start), end ? dayOf(end) : null)}
          />
          {unscheduled.length ? (
            <Disclosure variant="group" title={fill(t.unscheduled, { n: unscheduled.length })}>
              <List>
                {unscheduled.map((r) => (
                  <ListItem key={r.id} icon="document" title={labelOf(r) || t.untitled} onPress={() => openRow(r.id)} {...(writable ? { menu: [{ id: 'today', label: t.scheduleToday, icon: 'calendar' as const }], quickActions: ['today'], onMenuSelect: () => reschedule(r.id, localDay(), null) } : {})} />
                ))}
              </List>
            </Disclosure>
          ) : null}
          </>
        ) : (
          <EmptyState icon="chart" title={t.needsDate} description={t.needsDateHint} />
        )
      ) : view.type === 'gallery' ? (
        rows.length ? (
          sections ? (
            <GroupSections groups={sections} draw={(ids) => galleryOf(ids.flatMap((id) => rows.find((r) => r.id === id) ?? []))} onChange={writable ? onGroupChange : undefined} t={t} />
          ) : (
            galleryOf(rows)
          )
        ) : (
          <EmptyState icon="image" title={t.noRows} />
        )
      ) : view.type === 'list' ? (
        rows.length || writable ? (
          sections ? (
            <GroupSections groups={sections} draw={(ids) => listOf(treed.rows.filter((r) => ids.includes(r.id)), false)} onChange={writable ? onGroupChange : undefined} t={t} />
          ) : (
            listOf(treed.rows, true)
          )
        ) : (
          <EmptyState icon="sheet" title={t.noRows} />
        )
      ) : (
        <Table
          columns={tableColumns}
          rows={tableRows}
          {...(sections ? { groups: sections, onGroupChange } : {})}
          wrap={display.wrap}
          verticalLines={display.verticalLines}
          rowTints={rowTints}
          frozen={display.frozen}
          calculateLabel={t.calculate}
          onCalculationChange={({ key, id }) => setDisplay({ calculations: { [key]: id === 'none' ? null : (id as Calculation) } })}
          onCellChange={writable ? editCell : undefined}
          onOptionCreate={writable ? createCellOption : undefined}
          openRowLabel={t.openRow}
          columnsResizable
          columnsMovable
          onColumnLayoutChange={(next) => {
            setMoved({ view: view.id, layout: next })
            changeView({ layout: next })
          }}
          emptyText={t.noRows}
          onAdd={addsRows ? (title) => void act(() => addRow.run({ database, title, values: filledByFilters(properties, view), today: localDay(), ...viewTemplate })) : undefined}
          addLabel={t.newRow}
          sort={sort}
          onSortChange={(s) => changeQuery({ sorts: [{ property: s.key, direction: s.direction }] })}
          onColumnMenu={onColumnMenu}
          onColumnAdd={writable ? newProperty : undefined}
          addColumnLabel={t.addProperty}
          onRowPress={(id) => openRow(id)}
          {...(nestBy ? { tree: { depth: treed.depth, expanded: treed.open }, onRowExpand: ({ rowId, expanded: open }: { rowId: string; expanded: boolean }) => toggle(rowId, open) } : {})}
          rowMenu={writable ? [{ id: 'open', label: t.openAsPage, icon: 'external' }, { id: 'copy-link', label: t.copyLink, icon: 'link', share: { path: '/pages/{id}' } }, { id: 'rename-row', label: t.rename, icon: 'edit' }, { id: 'move-row', label: t.moveRowTo, icon: 'arrow-right' }, { id: 'duplicate', label: t.duplicate, icon: 'copy' }, ...subItemEntry, ...pressEntries, ...aiEntries, { id: 'delete', label: t.archive, icon: 'trash', tone: 'danger' }] : [{ id: 'open', label: t.openAsPage, icon: 'external' }, { id: 'copy-link', label: t.copyLink, icon: 'link', share: { path: '/pages/{id}' } }]}
          {...(writable ? { selectable: true, selected, onSelectionChange: setSelected } : {})}
          {...(writable && !view.sorts.length && !nestBy ? { rowDrag: ROW_DRAG, rowDropAccept: [ROW_DRAG], onRowDrop: ({ rowId, ...drop }: DropDetail & { rowId: string }) => {
            if (drop.kind !== 'items') return
            const moving = drop.items.map((i) => i.data).filter((d): d is string => typeof d === 'string' && d !== rowId)
            void act(async () => {
              for (const id of moving) await movePage.run({ id, parent: database, before: rowId })
            })
          } } : {})}
          onRowAction={({ rowId, actionId }) => {
            if (actionId === 'open') navigate(`/pages/${rowId}`)
            if (actionId === 'duplicate') void act(() => duplicateRows.run({ rows: [rowId] }))
            if (actionId === 'rename-row') setRetitling({ id: rowId, title: rows.find((r) => r.id === rowId)?.title ?? '' })
            if (actionId === 'move-row') setMoving([rowId])
            if (actionId === 'sub-item') startSubItem(rowId)
            if (actionId === 'delete') void act(() => archive.run({ id: rowId }))
            pressEntry(rowId, actionId)
            if (actionId.startsWith('ai:')) fillCell(rowId, actionId.slice('ai:'.length))
          }}
        >
          {rows.flatMap((r) => shown.flatMap((p) => richCell(r, p)))}
        </Table>
      )}

      {view.type === 'table' ? <RowSelection selected={selected.filter((id) => rows.some((r) => r.id === id))} properties={properties} writable={writable} run={act} onClear={() => setSelected([])} onMove={setMoving} /> : null}
      <MoveRowsDialog rows={moving} database={database} run={(call, done) => act(call, done).then(() => setSelected([]))} onClose={() => setMoving(null)} />
      <Dialog
        open={retitling !== null}
        title={t.renameRow}
        onClose={() => setRetitling(null)}
        actions={
          <>
            <Button onPress={() => setRetitling(null)}>{t.cancel}</Button>
            <Button
              variant="primary"
              onPress={() => {
                if (!retitling?.title.trim()) return
                const next = retitling
                setRetitling(null)
                void act(() => renamePage.run({ id: next.id, title: next.title.trim() }))
              }}
            >
              {t.save}
            </Button>
          </>
        }
      >
        {retitling ? <TextField label={t.title} value={retitling.title} autoFocus onChange={(title) => setRetitling({ ...retitling, title })} /> : null}
      </Dialog>

      <Dialog
        open={peek !== null}
        title={rows.find((r) => r.id === peek)?.title ?? ''}
        {...((peekMode ?? view.openIn) === 'center' ? { side: 'center' as const, size: 'lg' as const } : { side: 'right' as const, modal: false })}
        onClose={() => setPeek(null)}
        toolbar={
          peek ? (
            <PeekToolbar
              order={peekOrder}
              peek={peek}
              mode={(peekMode ?? view.openIn) === 'center' ? 'center' : 'side'}
              writable={writable}
              run={act}
              onPeek={setPeek}
              onOpen={() => navigate(`/pages/${peek}`)}
              onClose={() => setPeek(null)}
              onMode={(mode) => {
                if (mode === 'page') navigate(`/pages/${peek}`)
                else setPeekMode(mode)
                if (writable && view.id) void act(() => updateView.run({ view: view.id, openIn: mode }))
              }}
            />
          ) : undefined
        }
      >
        {peek ? (
          <Stack gap="md">
            <PeekRow key={peek} page={peek} run={act}>
              {(commenting) => <RowProperties page={peek} run={act} {...commenting} />}
            </PeekRow>
            <EmptyRowHint page={peek} database={database} run={act} />
          </Stack>
        ) : null}
      </Dialog>
      <Dialog
        open={describing !== null}
        title={t.viewDescription}
        onClose={() => setDescribing(null)}
        actions={
          <>
            <Button onPress={() => setDescribing(null)}>{t.cancel}</Button>
            <Button
              variant="primary"
              loading={updateView.loading}
              onPress={() => {
                const description = describing ?? ''
                setDescribing(null)
                changeView({ description })
              }}
            >
              {t.save}
            </Button>
          </>
        }
      >
        <TextField label={t.viewDescription} multiline value={describing ?? ''} autoFocus onChange={setDescribing} />
      </Dialog>
      <Dialog
        open={wording !== null}
        title={wording?.kind === 'icon' ? t.viewIcon : t.databaseDescription}
        onClose={() => setWording(null)}
        actions={
          <>
            <Button onPress={() => setWording(null)}>{t.cancel}</Button>
            <Button
              variant="primary"
              loading={describeDatabase.loading || updateView.loading}
              onPress={() => {
                if (!wording) return
                setWording(null)
                if (wording.kind === 'icon') setDisplay({ icon: wording.value.trim() })
                else void act(() => describeDatabase.run({ database, description: wording.value }))
              }}
            >
              {t.save}
            </Button>
          </>
        }
      >
        {wording ? <TextField label={wording.kind === 'icon' ? t.viewIconEmoji : t.databaseDescription} multiline={wording.kind === 'database'} value={wording.value} autoFocus onChange={(value) => setWording({ ...wording, value })} /> : null}
      </Dialog>
      {pressing.dialog}
      <DuplicateDatabase open={copyingDatabase} database={database} title={data.database.title} onClose={() => setCopyingDatabase(false)} />
      <ColorRulesDialog
        open={coloring}
        properties={filterable}
        rules={display.colors ?? []}
        hex={COLOR_HEX}
        onClose={() => setColoring(false)}
        onSave={(colors) => {
          setColoring(false)
          setDisplay({ colors })
        }}
      />
      <PageLayoutDialog
        open={laying}
        properties={properties}
        layout={data.pageLayout}
        onClose={() => setLaying(false)}
        onSave={(layout) => {
          setLaying(false)
          void act(() => setPageLayout.run({ database, ...layout }))
        }}
        onReset={() => {
          setLaying(false)
          void act(() => setPageLayout.run({ database, reset: true }))
        }}
      />

      <Dialog
        open={draft !== null}
        title={t.addProperty}
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t.cancel}</Button>
            <Button variant="primary" loading={addProperty.loading} onPress={() => void saveProperty()}>
              {t.addProperty}
            </Button>
          </>
        }
      >
        {draft ? (
          <Stack>
            <TextField label={t.propertyName} value={draft.name} autoFocus onChange={(name) => setDraft({ ...draft, name })} />
            <Select label={t.propertyType} value={draft.type} options={[...TYPES.map((type) => ({ value: type, label: typeLabel(t, type) })), { value: SKILL_DESCRIPTION, label: t.skillDescriptionType }]} onChange={(type) => setDraft(type === SKILL_DESCRIPTION ? { ...draft, ...descriptionDraft(t, draft.name) } : { ...draft, type: type as PropertyType })} />
            {draft.type === 'relation' ? (
              <Select
                label={t.relationTarget}
                value={draft.relation || undefined}
                searchable
                options={(tree.data?.nodes ?? []).filter((n) => n.kind === 'database').map((n) => ({ value: n.id, label: n.id === database ? fill(t.thisDatabase, { title: n.title }) : n.title, icon: 'sheet' }))}
                onChange={(relation) => setDraft({ ...draft, relation })}
              />
            ) : null}
            {draft.type === 'select' || draft.type === 'multi' ? (
              <TextField label={t.propertyOptions} description={t.propertyOptionsHint} value={draft.options} onChange={(options) => setDraft({ ...draft, options })} />
            ) : null}
            {draft.type === 'formula' ? (
              <FormulaEditor database={database} property={null} name={draft.name} properties={properties} row={rows[0] ?? null} value={draft.formula} onChange={(formula) => setDraft({ ...draft, formula })} />
            ) : null}
            {draft.type === 'uniqueId' ? <TextField label={t.idPrefix} description={t.idPrefixHint} value={draft.prefix} onChange={(prefix) => setDraft({ ...draft, prefix })} /> : null}
            {draft.type === 'button' ? <ButtonFields database={database} value={draft.button} onChange={(button) => setDraft({ ...draft, button })} properties={properties} pages={pageOptions} databases={databaseOptions} /> : null}
            {AI_TYPES.includes(draft.type) ? <AiFields value={draft.ai} onChange={(next) => setDraft({ ...draft, ai: { ...draft.ai, ...next } })} /> : null}
            {draft.type === 'rollup' ? (
              <>
                <Select
                  label={t.rollupRelation}
                  value={draft.rollupRelation || undefined}
                  options={properties.filter((p) => p.type === 'relation').map((p) => ({ value: p.id, label: p.name }))}
                  onChange={(rollupRelation) => setDraft({ ...draft, rollupRelation, rollupProperty: '' })}
                />
                {draft.rollupRelation ? (
                  <Select
                    label={t.rollupProperty}
                    value={draft.rollupProperty || undefined}
                    options={[{ value: 'title', label: t.title }, ...(targetProps.data?.properties ?? []).filter((p) => p.type !== 'relation' && p.type !== 'formula' && p.type !== 'rollup').map((p) => ({ value: p.id, label: p.name }))]}
                    onChange={(rollupProperty) => setDraft({ ...draft, rollupProperty })}
                  />
                ) : null}
                <Select label={t.rollupAggregate} value={draft.aggregate} options={AGGREGATES.map((a) => ({ value: a, label: t[`aggregate_${a}` as keyof Strings] as string }))} onChange={(aggregate) => setDraft({ ...draft, aggregate })} />
              </>
            ) : null}
          </Stack>
        ) : null}
      </Dialog>

      <Dialog
        open={newRow !== null}
        title={subOf ? t.newSubItem : t.newRow}
        onClose={closeNewRow}
        actions={
          <>
            <Button onPress={closeNewRow}>{t.cancel}</Button>
            <Button variant="primary" loading={addRow.loading} onPress={() => void saveRow()}>
              {subOf ? t.newSubItem : t.newRow}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void saveRow()}>
          <TextField label={t.title} value={newRow ?? ''} autoFocus onChange={setNewRow} />
        </Form>
      </Dialog>

      <Dialog
        open={naming !== null}
        title={t.newView}
        onClose={() => setNaming(null)}
        actions={
          <>
            <Button onPress={() => setNaming(null)}>{t.cancel}</Button>
            <Button variant="primary" loading={createView.loading} onPress={() => void saveView()}>
              {t.newView}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void saveView()}>
          <Stack gap="sm">
            <Select
              label={t.viewType}
              value={naming?.type ?? 'table'}
              options={(Object.keys(VIEW_ICONS) as ViewKind[]).map((type) => ({ value: type, label: VIEW_LABEL(t, type), icon: VIEW_ICONS[type] as PageView['icon'] }))}
              onChange={(type) => naming && setNaming({ type: type as ViewKind, name: naming.name === VIEW_LABEL(t, naming.type) ? VIEW_LABEL(t, type as ViewKind) : naming.name })}
            />
            <TextField label={t.viewName} value={naming?.name ?? ''} autoFocus onChange={(name) => naming && setNaming({ ...naming, name })} />
          </Stack>
        </Form>
      </Dialog>

      <Dialog
        open={editing !== null}
        title={editing ? fill(t.optionsOf, { name: editing.name }) : ''}
        onClose={() => setEditing(null)}
        actions={
          <>
            <Button onPress={() => setEditing(null)}>{t.cancel}</Button>
            <Button variant="primary" loading={renameProperty.loading} onPress={() => void saveOptions()}>
              {t.save}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void saveOptions()}>
          <Stack gap="sm">
            <Sortable label={t.reorderOptions} onReorder={({ order }) => editing && setEditing({ ...editing, options: order.map((id) => editing.options.find((o) => o.id === id)).filter((o): o is SelectChoice => !!o) })}>
              {(editing?.options ?? []).map((o, i) => (
                <SortableItem key={o.id} id={o.id}>
                  <Stack direction="horizontal" gap="xs" align="end">
                    <Stack grow>
                      <TextField label={i === 0 ? t.optionName : undefined} value={o.label} onChange={(label) => setOption(i, { label })} />
                    </Stack>
                    <Select label={i === 0 ? t.optionColor : undefined} value={o.color ?? 'gray'} options={colorOptions} onChange={(color) => setOption(i, { color })} />
                    {o.group ? <Select label={i === 0 ? t.optionGroup : undefined} value={o.group} options={groupOptions} onChange={(group) => setOption(i, { group: group as StatusGroup })} /> : null}
                    <Button variant="ghost" icon="trash" label={fill(t.removeOption, { name: o.label })} onPress={() => editing && setEditing({ ...editing, options: editing.options.filter((_, j) => j !== i) })} />
                  </Stack>
                </SortableItem>
              ))}
            </Sortable>
            <Stack direction="horizontal" gap="xs" align="end">
              <Stack grow>
                <TextField label={t.addOption} value={editing?.added ?? ''} onChange={(added) => editing && setEditing({ ...editing, added })} />
              </Stack>
              {editing && properties.find((p) => p.id === editing.id)?.type === 'status' ? <Select label={t.optionGroup} value={editing.addedGroup} options={groupOptions} onChange={(group) => setEditing({ ...editing, addedGroup: group as StatusGroup })} /> : null}
            </Stack>
            {editing && (properties.find((p) => p.id === editing.id)?.options ?? []).some((o) => !editing.options.some((k) => k.id === o.id)) ? <Text tone="muted">{t.removedOptionsCleared}</Text> : null}
          </Stack>
        </Form>
      </Dialog>

      {guarding && properties.some((p) => p.id === guarding) ? (
        <PropertyAccessDialog
          database={database}
          property={properties.find((p) => p.id === guarding)!}
          properties={properties}
          access={data.propertyAccess[guarding]}
          onClose={() => setGuarding(null)}
          onSaved={() => {
            setGuarding(null)
            void notify(t.accessSaved)
            void refresh()
          }}
        />
      ) : null}

      <Dialog
        open={retyping !== null}
        title={retyping ? fill(t.changeTypeOf, { name: retyping.name }) : ''}
        onClose={() => setRetyping(null)}
        actions={
          <>
            <Button onPress={() => setRetyping(null)}>{t.cancel}</Button>
            <Button variant="primary" loading={renameProperty.loading} disabled={retyping?.type === 'relation' && !retyping.relation} onPress={() => void saveType()}>
              {t.save}
            </Button>
          </>
        }
      >
        <Stack gap="sm">
          <Select label={t.propertyType} value={retyping?.type ?? 'text'} options={CONVERTIBLE_TYPES.filter((type) => type !== properties.find((p) => p.id === retyping?.id)?.type).map((type) => ({ value: type, label: typeLabel(t, type) }))} onChange={(type) => retyping && setRetyping({ ...retyping, type: type as PropertyType })} />
          {retyping?.type === 'relation' ? <Select label={t.relationTarget} value={retyping.relation || undefined} searchable options={(tree.data?.nodes ?? []).filter((n) => n.kind === 'database').map((n) => ({ value: n.id, label: n.id === database ? fill(t.thisDatabase, { title: n.title }) : n.title, icon: 'sheet' }))} onChange={(relation) => setRetyping({ ...retyping, relation })} /> : null}
          {retyping?.type === 'person' ? <Text tone="muted">{t.changeIntoPeople}</Text> : retyping?.type === 'relation' ? <Text tone="muted">{t.changeIntoRelation}</Text> : null}
          {retyping && !(TEXTLIKE_TYPES.includes(retyping.type as (typeof TEXTLIKE_TYPES)[number]) && TEXTLIKE_TYPES.includes((properties.find((p) => p.id === retyping.id)?.type ?? 'text') as (typeof TEXTLIKE_TYPES)[number])) ? <Text tone="muted">{t.changeTypeDrops}</Text> : null}
        </Stack>
      </Dialog>

      <Dialog
        open={unmatched !== null}
        title={unmatched ? fill(t.unmatchedTitle, { name: unmatched.name }) : ''}
        onClose={() => setUnmatched(null)}
        actions={
          <>
            <Button onPress={() => setUnmatched(null)}>{t.close}</Button>
            {writable && unmatched ? (
              <Button
                variant="primary"
                onPress={() =>
                  void act(async () => {
                    await renameProperty.run({ database, property: unmatched.id, clearUnmatched: true })
                    setUnmatched(null)
                  })
                }
              >
                {t.unmatchedDone}
              </Button>
            ) : null}
          </>
        }
      >
        {unmatched?.unmatched ? (
          <Stack gap="sm">
            <Text>{fill(unmatched.type === 'relation' ? t.unmatchedRows : t.unmatchedPeople, { n: unmatched.unmatched.count })}</Text>
            <Text tone="muted">{unmatched.unmatched.values.join(', ')}</Text>
          </Stack>
        ) : null}
      </Dialog>

      <Dialog
        open={renaming !== null}
        title={t.renameProperty}
        onClose={() => setRenaming(null)}
        actions={
          <>
            <Button onPress={() => setRenaming(null)}>{t.cancel}</Button>
            <Button variant="primary" loading={renameProperty.loading} onPress={() => void saveRename()}>
              {t.rename}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void saveRename()}>
          <TextField label={t.propertyName} value={renaming?.name ?? ''} autoFocus onChange={(name) => renaming && setRenaming({ ...renaming, name })} />
        </Form>
      </Dialog>

      <Dialog
        open={prefixing !== null}
        title={t.changePrefix}
        onClose={() => setPrefixing(null)}
        actions={
          <>
            <Button onPress={() => setPrefixing(null)}>{t.cancel}</Button>
            <Button variant="primary" loading={renameProperty.loading} onPress={() => void savePrefix()}>
              {t.save}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void savePrefix()}>
          <TextField label={t.idPrefix} description={t.idPrefixHint} value={prefixing?.prefix ?? ''} autoFocus onChange={(prefix) => prefixing && setPrefixing({ ...prefixing, prefix })} />
        </Form>
      </Dialog>

      <Dialog
        open={buttoning !== null}
        title={t.editButton}
        onClose={() => setButtoning(null)}
        actions={
          <>
            <Button onPress={() => setButtoning(null)}>{t.cancel}</Button>
            <Button variant="primary" loading={renameProperty.loading} onPress={() => void saveButton()}>
              {t.save}
            </Button>
          </>
        }
      >
        {buttoning ? <ButtonFields database={database} value={buttoning.draft} onChange={(next) => setButtoning({ ...buttoning, draft: next })} properties={properties} pages={pageOptions} databases={databaseOptions} /> : null}
      </Dialog>

      <Dialog
        open={aiing !== null}
        title={t.aiSettings}
        onClose={() => setAiing(null)}
        actions={
          <>
            <Button onPress={() => setAiing(null)}>{t.cancel}</Button>
            <Button variant="primary" loading={renameProperty.loading} onPress={() => void saveAi()}>
              {t.save}
            </Button>
          </>
        }
      >
        {aiing ? <AiFields value={aiing} onChange={(next) => setAiing({ ...aiing, ...next })} /> : null}
      </Dialog>

      <Dialog
        open={repeating !== null}
        title={t.repeatTitle}
        onClose={() => setRepeating(null)}
        actions={
          <>
            <Button onPress={() => setRepeating(null)}>{t.cancel}</Button>
            <Button variant="primary" loading={saveAutomation.loading} onPress={() => void saveRepeat()}>
              {t.save}
            </Button>
          </>
        }
      >
        {repeating ? <RepeatFields value={repeating} onChange={setRepeating} /> : null}
      </Dialog>
      <PropertySettingsDialog database={database} property={properties.find((p) => p.id === setting) ?? null} onClose={() => setSetting(null)} run={(call, done) => act(call, done)} />
      <ComputedDialog database={database} property={properties.find((p) => p.id === computing) ?? null} properties={properties} row={rows[0] ?? null} onClose={() => setComputing(null)} run={(call, done) => act(call, done)} />
      <OpenLink url={opening} onClose={() => setOpening(null)} />
    </Stack>
  )
}
