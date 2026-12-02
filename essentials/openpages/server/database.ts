import { OpenBaseError } from '@openbase/app-sdk/server'
import type { FileRef, RecordOf } from '@openbase/app-sdk'
import { placeText } from '../shared/place'
import { DEPENDENCY_SHIFTS, ROLLUP_AGGREGATES, SLOTS, SUB_ITEM_DISPLAYS, type Dependencies, type SubItems, STATUS_GROUPS, TEXTLIKE_TYPES, UNSLOTTED_TYPES, type UnslottedType, type Rollup, type StatusGroup, type StoredType, type ViewLayout, type ButtonSpec, type CellLink, type PageSection, type AiFill, type Calculation, type ViewDisplay, CARD_PREVIEWS, CARD_SIZES, TAB_DISPLAYS, CALCULATIONS, TIMELINE_ZOOMS, type cells, type cellFiles, type relationCells, type pages, type Converting, type Unmatched, type DatabaseProperty, type Reserved, type DatabaseSchema, type FilterOp, type PropertyType, type SelectChoice, type ViewFilter, type ViewSort, views, type VIEW_TYPES, type ChartSpec, type viewPrefs, FILTER_EACH, FILTER_MATCHES, FILTER_OPS, type FilterGroup, type FilterMatch, type ViewQuery, type OPEN_IN, ROW_COLORS, type ColorRule, type PageLayout, GROUP_DATES, GROUP_SORTS, type DashboardTile, SUB_ITEM_FILTERS, ROW_ACCESS_LEVELS, type RowAccessRule } from '../openbase.app'
import { requireDesign } from './access'
import { archivePage, canWrite, continueLater, forbidden, hydrate, isConflict, notFound, pageById, pageState, recordsByIds, refused, requireChange, requireUnlocked, spend, stepBudget, type Ctx, type PageState, type Step, editorOf } from './engine'
import { addsRows, insertNew, rowPosition, writableParent } from './tree'
import { copyInto, isFavorite } from './look'
import { fillBlocks, fillPlain, fillTitle, type Variables } from './templates'
import { CONVERTIBLE, CONVERTIBLE_FROM, LINKED, converted, isEmail, matchedIds, namesIn, textOf } from './convert'
import { cleanExtras } from './buttons'
import { checkFormula, COMPUTED_MAX, computeRows, formulaReads, isCellError, isComputed, renameInFormula, rolledUp, ROLLUP_LINKS, ROLLUP_TARGETS, rollupFits, type CellError, type Linked } from './computed'
import { FormulaError } from './formula'
import { calcInput, calculate, type CalcValue } from './calculate'
import { calculationsFor } from '../shared/calculations'
import { chartOf, cleanChart, defaultChart, fitChart, type ChartData } from './chart'
import { carryPolicy, dropPolicies, levelsOf, policiesOf, propertyAccessOf, requireEditable, type Levels } from './property-access'
import { atLeast, dateSlots, type PropertyAccess } from '../shared/property-access'
import { afterValues, defaultValues, limitedPeople, sortedOptions } from './property-settings'
import type { FieldAccessLevel, FieldPolicies } from '@openbase/app-sdk'
import { keepPairs, pairPlan, unpairOther } from './two-way'
import { scanRows } from './row-window'

type CellRecord = RecordOf<typeof cells>
type RelationRecord = RecordOf<typeof relationCells>
type RowCollection = 'cells' | 'relationCells'
type ViewRecord = RecordOf<typeof views>
export type ViewType = (typeof VIEW_TYPES)[number]
export type OpenIn = (typeof OPEN_IN)[number]
type Where = Record<string, unknown>

const ROWS_PAGE = 500
const HELD_MAX = 20
const VIEW_FIELDS = Object.keys(views.fields).filter((k) => k !== 'database')
const ROWS_MAX = 2_000
const SCAN_MAX = 20_000
const MIXED_SOURCES = 5
const PEOPLE_MAX = 20
const RELATIONS_MAX = 50
const OPTIONS_MAX = 50
const FILTERS_MAX = 17
const GROUPS_MAX = 5
const GROUP_DEPTH = 2
const RULES_MAX = 30
const SORTS_MAX = 5
const CONDITIONS_MAX = 20
const OR_MAX = 10
const SCHEMA_TRIES = 10
const IN_MAX = 50
const LINKING_PAGE = 100
const EMAILS_AT_ONCE = 200
const NAMESAKES = 50
const PROPERTIES_MAX = Object.values(SLOTS).reduce((a, b) => a + b, 0) + COMPUTED_MAX
const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const
const GROUPABLE: PropertyType[] = ['select', 'status', 'checkbox', 'person', 'multi', 'relation', 'date', 'text', 'email', 'phone', 'url', 'number']
const BOARD_FIRST: PropertyType[] = ['select', 'checkbox', 'person']
const STATUS_DEFAULTS = [
  { label: 'Not started', color: 'gray', group: 'todo' },
  { label: 'In progress', color: 'blue', group: 'progress' },
  { label: 'Done', color: 'green', group: 'done' },
]
const SQL_SORTED: PropertyType[] = ['text', 'number', 'date', 'url', 'uniqueId']
const DATE = /^\d{4}-\d{2}-\d{2}$/
const NO_VALUE = '__none'
const TITLE: DatabaseProperty = { id: 'title', name: 'Title', type: 'text', slot: 'title' }

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

const UNSLOTTED_MAX: Record<UnslottedType, number> = { files: 10, uniqueId: 1, button: 10, verification: 1 }
const FILES_MAX = 10
const SEQ_PAD = 9
const PREFIX = /^[A-Za-z0-9]{1,10}$/
export const unslotted = (p: { type: PropertyType }): boolean => (UNSLOTTED_TYPES as readonly string[]).includes(p.type)
const fieldOf = (p: DatabaseProperty) => (p.type === 'uniqueId' ? 'seq' : p.slot)
export const seqOf = (n: number) => String(n).padStart(SEQ_PAD, '0')
export const idText = (p: DatabaseProperty, n: number) => (p.prefix ? `${p.prefix}-${n}` : String(n))

function cleanPrefix(raw: unknown): string | null {
  const v = typeof raw === 'string' ? raw.trim() : ''
  if (!v) return null
  if (!PREFIX.test(v)) throw invalid('A prefix is up to 10 letters and digits', ['prefix'])
  return v
}

export const AI_TYPES: PropertyType[] = ['text', 'select', 'multi']
const AI_INSTRUCTION_MAX = 1_000

function cleanAi(raw: unknown): AiFill {
  const given = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as { instruction?: unknown; auto?: unknown }
  const instruction = typeof given.instruction === 'string' ? given.instruction.trim().slice(0, AI_INSTRUCTION_MAX) : ''
  if (!instruction) throw invalid('Say what the AI fills in', ['ai'])
  return { instruction, auto: given.auto === true }
}

export const ME = '@me'
export const TODAY = '@today'
const BUTTON_SETS = 20
const VERIFIED_DAYS_MAX = 400
const DAY_MS = 86_400_000
export type Verification = { by: string; at: string; until: string | null; expired: boolean }
export type VerifiedState = 'verified' | 'expired' | 'none'
const VERIFIED_STATES: VerifiedState[] = ['verified', 'expired', 'none']
const isVerification = (v: unknown): v is Verification => !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as Verification).by === 'string'
export const verifiedState = (v: unknown): VerifiedState => (!isVerification(v) ? 'none' : v.expired ? 'expired' : 'verified')

const newId = (prefix: string) => `${prefix}${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`

export function schemaOf(page: { schema?: unknown } | null | undefined): DatabaseSchema {
  const raw = (page?.schema ?? null) as { properties?: unknown; description?: unknown; clearing?: unknown; defaultTemplate?: unknown; converting?: unknown; reserved?: unknown; subItems?: unknown; dependencies?: unknown; pageLayout?: unknown; sources?: unknown; rowAccess?: unknown } | null
  const list = Array.isArray(raw?.properties) ? raw.properties : []
  const subItems = raw?.subItems
  const dependencies = raw?.dependencies
  return {
    properties: list.filter((p): p is DatabaseProperty => !!p && typeof p === 'object' && typeof (p as DatabaseProperty).id === 'string' && typeof (p as DatabaseProperty).slot === 'string'),
    clearing: Array.isArray(raw?.clearing) ? raw.clearing.filter((s): s is string => typeof s === 'string') : [],
    ...(typeof raw?.description === 'string' && raw.description ? { description: raw.description } : {}),
    ...(typeof raw?.defaultTemplate === 'string' ? { defaultTemplate: raw.defaultTemplate } : {}),
    ...(Array.isArray(raw?.converting) && raw.converting.length ? { converting: raw.converting.filter((c): c is Converting => !!c && typeof c === 'object' && typeof (c as Converting).property === 'string' && typeof (c as Converting).slot === 'string') } : {}),
    ...(Array.isArray(raw?.reserved) && raw.reserved.length ? { reserved: raw.reserved.filter((r): r is Reserved => !!r && typeof r === 'object' && typeof (r as Reserved).id === 'string' && typeof (r as Reserved).slot === 'string' && typeof (r as Reserved).touched === 'string') } : {}),
    ...(isLinking<SubItems>(subItems, 'display', SUB_ITEM_DISPLAYS) ? { subItems } : {}),
    ...(isLinking<Dependencies>(dependencies, 'shift', DEPENDENCY_SHIFTS) ? { dependencies } : {}),
    ...(isPageLayout(raw?.pageLayout) ? { pageLayout: layoutOf(raw.pageLayout) } : {}),
    ...(isIds(raw?.sources) && raw.sources.length ? { sources: raw.sources } : {}),
    ...(Array.isArray(raw?.rowAccess) && raw.rowAccess.length ? { rowAccess: raw.rowAccess.filter((r): r is RowAccessRule => !!r && typeof r === 'object' && typeof (r as RowAccessRule).property === 'string' && ROW_ACCESS_LEVELS.includes((r as RowAccessRule).level)) } : {}),
  }
}

const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')
const isPageLayout = (v: unknown): v is PageLayout => !!v && typeof v === 'object' && isIds((v as PageLayout).top) && isIds((v as PageLayout).hidden) && typeof (v as PageLayout).hideEmpty === 'boolean' && typeof (v as PageLayout).collapsed === 'boolean'
const TOP_MAX = 15
const SECTIONS_MAX = 10
const SECTION_NAME_MAX = 60
const TABS_MAX = 5
const SECTION_ID = /^[A-Za-z0-9_-]{1,32}$/

const isSection = (v: unknown): v is PageSection => !!v && typeof v === 'object' && typeof (v as PageSection).id === 'string' && typeof (v as PageSection).name === 'string' && isIds((v as PageSection).properties)

function layoutOf(raw: PageLayout): PageLayout {
  const { sections, details, structure, tabs, ...rest } = raw
  const kept = Array.isArray(sections) ? sections.filter(isSection) : []
  return {
    ...rest,
    whenEmpty: isIds(raw.whenEmpty) ? raw.whenEmpty : [],
    icons: raw.icons !== false,
    ...(kept.length ? { sections: kept } : {}),
    ...(isIds(details) && details.length ? { details } : {}),
    ...(structure === 'tabbed' ? { structure } : {}),
    ...(isIds(tabs) && tabs.length ? { tabs } : {}),
  }
}

function sectionsGiven(raw: unknown, known: (raw: unknown, name: string) => string[]): PageSection[] {
  if (!Array.isArray(raw)) throw invalid('sections is a list of { name, properties }', ['sections'])
  if (raw.length > SECTIONS_MAX) throw invalid(`A page has at most ${SECTIONS_MAX} property sections`, ['sections'])
  return raw.map((item: unknown) => {
    const given = (item && typeof item === 'object' ? item : {}) as { id?: unknown; name?: unknown; properties?: unknown }
    const name = typeof given.name === 'string' ? given.name.trim().slice(0, SECTION_NAME_MAX) : ''
    if (!name) throw invalid('Each property section has a name', ['sections'])
    const id = typeof given.id === 'string' && SECTION_ID.test(given.id) ? given.id : newId('s')
    return { id, name, properties: known(given.properties ?? [], 'sections') }
  })
}

export async function setPageLayout(ctx: Ctx, input: { database: string; top?: unknown; hidden?: unknown; whenEmpty?: unknown; hideEmpty?: boolean | null; collapsed?: boolean | null; icons?: boolean | null; reset?: boolean | null; sections?: unknown; details?: unknown; structure?: PageLayout['structure'] | null; tabs?: unknown }): Promise<PageLayout | null> {
  return withSchema(ctx, input.database, ({ schema }) => {
    if (input.reset) {
      const { pageLayout: _dropped, ...rest } = schema
      return { schema: rest, result: null }
    }
    const before = schema.pageLayout ?? { top: [], hidden: [], hideEmpty: false, collapsed: false, whenEmpty: [], icons: true }
    const known = (raw: unknown, name: string): string[] => {
      if (!Array.isArray(raw)) throw invalid(`${name} is a list of properties`, [name])
      const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string'))]
      const unknown = ids.filter((id) => !schema.properties.some((p) => p.id === id))
      if (unknown.length) throw invalid('No such property', unknown)
      return ids
    }
    const top = input.top !== undefined && input.top !== null ? known(input.top, 'top') : before.top
    const hidden = input.hidden !== undefined && input.hidden !== null ? known(input.hidden, 'hidden') : before.hidden.filter((id) => !top.includes(id))
    const whenEmpty = (input.whenEmpty !== undefined && input.whenEmpty !== null ? known(input.whenEmpty, 'whenEmpty') : before.whenEmpty).filter((id) => !top.includes(id) && !hidden.includes(id))
    if (top.length > TOP_MAX) throw invalid(`At most ${TOP_MAX} properties are pinned to the heading of a page`, ['top'])
    const both = top.filter((id) => hidden.includes(id))
    if (both.length) throw invalid('A property is pinned or hidden, not both', both)
    const given = (raw: unknown) => raw !== undefined && raw !== null
    const placedAbove = new Set([...top, ...hidden])
    const details = given(input.details) ? known(input.details, 'details') : (before.details ?? []).filter((id) => !placedAbove.has(id))
    const inDetails = new Set(details)
    const sections = given(input.sections) ? sectionsGiven(input.sections, known) : (before.sections ?? []).map((sec) => ({ ...sec, properties: sec.properties.filter((id) => !placedAbove.has(id) && !inDetails.has(id)) }))
    const places = [...top, ...hidden, ...details, ...sections.flatMap((sec) => sec.properties)]
    const twice = [...new Set(places.filter((id, i) => places.indexOf(id) !== i))]
    if (twice.length) throw invalid('A property sits in one place of the page: the heading, hidden, the details panel or one section', twice)
    const tabs = given(input.tabs) ? known(input.tabs, 'tabs') : (before.tabs ?? []).filter((id) => schema.properties.some((p) => p.id === id))
    const notRelations = tabs.filter((id) => schema.properties.find((p) => p.id === id)?.type !== 'relation')
    if (notRelations.length) throw invalid('A tab shows the rows of a relation property', notRelations)
    if (tabs.length > TABS_MAX) throw invalid(`A page has at most ${TABS_MAX} tabs of related rows`, ['tabs'])
    const structure = input.structure ?? before.structure ?? 'simple'
    const layout: PageLayout = {
      top,
      hidden,
      hideEmpty: input.hideEmpty ?? before.hideEmpty,
      collapsed: input.collapsed ?? before.collapsed,
      whenEmpty,
      icons: input.icons ?? before.icons,
      ...(sections.length ? { sections } : {}),
      ...(details.length ? { details } : {}),
      ...(structure === 'tabbed' ? { structure } : {}),
      ...(tabs.length ? { tabs } : {}),
    }
    return { schema: { ...schema, pageLayout: layout }, result: layout }
  })
}

function isLinking<T>(v: unknown, key: string, allowed: readonly string[]): v is T {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  return typeof o.on === 'boolean' && typeof o.property === 'string' && typeof o[key] === 'string' && allowed.includes(o[key] as string)
}

export async function databaseById(ctx: Ctx, id: string): Promise<{ page: PageState; schema: DatabaseSchema; policies: FieldPolicies }> {
  const r = await ctx.db.collection('pages').get(id)
  if (!r || r.kind !== 'database') throw notFound('Database')
  return { page: pageState(r), schema: schemaOf(r), policies: policiesOf(r.fieldAccess) }
}

/** Properties the caller reads on every row may be filtered and sorted in the query; the others only among the rows read. */
const queryableBy = (levels: Levels) => (p: DatabaseProperty): boolean => p === TITLE || !p.slot || atLeast(levels(p), 'read')

const MAY_CHANGE = new WeakMap<Ctx, Set<string>>()

export async function changeableDatabase(ctx: Ctx, id: string, rows = false): Promise<{ page: PageState; schema: DatabaseSchema; policies: FieldPolicies }> {
  const db = await databaseById(ctx, id)
  if (db.page.status !== 'active') throw refused('page_archived', 'The database is deleted')
  const known = MAY_CHANGE.get(ctx) ?? new Set<string>()
  const designing = !rows && !known.has(`design:${db.page.id}`)
  const [change, design] = await Promise.allSettled([known.has(`rows:${db.page.id}`) ? null : requireChange(ctx, db.page), designing ? requireDesign(ctx, db.page) : null])
  if (change.status === 'rejected') throw change.reason
  known.add(`rows:${db.page.id}`)
  MAY_CHANGE.set(ctx, known)
  requireUnlocked(db.page)
  if (design.status === 'rejected') throw design.reason
  if (designing) known.add(`design:${db.page.id}`)
  return db
}

export async function withSchema<T>(ctx: Ctx, id: string, change: (db: { page: PageState; schema: DatabaseSchema }) => { schema: DatabaseSchema; result: T }, read?: { page: PageState; schema: DatabaseSchema }): Promise<T> {
  for (let i = 0; i < SCHEMA_TRIES; i++) {
    const db = i === 0 && read ? read : await changeableDatabase(ctx, id)
    const { schema, result } = change(db)
    try {
      await ctx.db.collection('pages').update(db.page.id, { schema }, { expectedVersion: db.page.version })
      return result
    } catch (err) {
      if (!isConflict(err)) throw err
    }
  }
  throw refused('busy', 'The database changed at the same time; try again')
}

const property = (schema: DatabaseSchema, id: string): DatabaseProperty => {
  const found = schema.properties.find((p) => p.id === id)
  if (!found) throw notFound('Property')
  return found
}

const endSlot = (slot: string) => slot.replace(/^date/, 'dateEnd')
const timeSlot = (slot: string) => slot.replace(/^date/, 'time')
export const ownedSlots = (schema: DatabaseSchema): Set<string> => new Set(schema.properties.filter((p) => p.slot && !isComputed(p) && !unslotted(p)).flatMap((p) => (p.type === 'date' ? dateSlots(p.slot) : [p.slot])))
const TEXTLIKE = new Set<PropertyType>(TEXTLIKE_TYPES)
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE = /^\+?[0-9 ()./-]{3,40}$/
const familyOf = (type: StoredType): keyof typeof SLOTS => (type === 'email' || type === 'phone' || type === 'place' ? 'text' : type === 'status' ? 'select' : type)
const slotOf = (type: StoredType) => new RegExp(`^${familyOf(type)}\\d+$`)

function freeSlot(schema: DatabaseSchema, type: StoredType): string | null {
  const family = familyOf(type)
  const used = new Set([...schema.properties.map((p) => p.slot), ...(schema.clearing ?? []), ...(schema.converting ?? []).map((c) => c.slot), ...(schema.reserved ?? []).map((r) => r.slot)])
  for (let i = 1; i <= SLOTS[family]; i++) if (!used.has(`${family}${i}`)) return `${family}${i}`
  return null
}

const isGroup = (g: unknown): g is StatusGroup => typeof g === 'string' && (STATUS_GROUPS as readonly string[]).includes(g)
const choosing = (type: PropertyType) => type === 'select' || type === 'multi' || type === 'status'
const singleChoice = (type: PropertyType) => type === 'select' || type === 'status'

function cleanOptions(raw: unknown, before: SelectChoice[] = [], status = false): SelectChoice[] {
  if (!Array.isArray(raw)) return before
  const out: SelectChoice[] = []
  const seen = new Set<string>()
  for (const o of raw.slice(0, OPTIONS_MAX)) {
    const label = typeof o?.label === 'string' ? o.label.trim().slice(0, 100) : ''
    if (!label || seen.has(label.toLowerCase())) continue
    seen.add(label.toLowerCase())
    const id = typeof o?.id === 'string' && before.some((b) => b.id === o.id) ? o.id : newId('o')
    const color = typeof o?.color === 'string' && (COLORS as readonly string[]).includes(o.color) ? o.color : null
    out.push(status ? { id, label, color, group: isGroup(o?.group) ? o.group : (before.find((b) => b.id === id)?.group ?? 'todo') } : { id, label, color })
  }
  return status ? STATUS_GROUPS.flatMap((g) => out.filter((o) => o.group === g)) : out
}

export async function createDatabase(ctx: Ctx, input: { parent: string; title: string }): Promise<{ id: string; view: string }> {
  const parent = await writableParent(ctx, input.parent)
  if (parent.kind === 'database') throw refused('database_rows', 'A database holds rows; add a row instead')
  const made = await insertNew(ctx, input.title, { parent: parent.id, kind: 'database', schema: { properties: [] } })
  const view = await ctx.db.collection('views').insert({ database: made.id, name: 'Table', type: 'table', position: 1 })
  return { id: made.id, view: view.id }
}

const collectionOf = (slot: string): RowCollection => (slot.startsWith('relation') ? 'relationCells' : 'cells')

async function eachCell(ctx: Ctx, where: Where, step: Step, fn: (cell: CellRecord) => Promise<void>): Promise<boolean> {
  const col = ctx.db.collection('cells')
  for (;;) {
    const batch = await col.list({ where: where as never, orderBy: { field: 'createdAt', direction: 'asc' }, limit: ROWS_PAGE })
    for (const cell of batch) {
      await fn(cell)
      if (!spend(step)) return false
    }
    if (batch.length < ROWS_PAGE) return true
  }
}

type Cleared = 'done' | 'paused' | 'lost'
type Owns = (schema: DatabaseSchema) => boolean

async function clearField(ctx: Ctx, collection: RowCollection, database: string, field: string, owns: Owns, step: Step): Promise<Cleared> {
  const col = ctx.db.collection(collection)
  for (;;) {
    const [batch, db] = await Promise.all([col.list({ where: { database, [field]: { empty: false } } as never, limit: ROWS_PAGE }), ctx.db.collection('pages').get(database)])
    if (!owns(schemaOf(db))) return 'lost'
    let changed = false
    for (const r of batch) {
      try {
        await col.update(r.id, { [field]: null } as never, { expectedVersion: r.version })
      } catch (err) {
        if (!isConflict(err)) throw err
        changed = true
      }
      if (!spend(step)) return 'paused'
    }
    if (batch.length < ROWS_PAGE && !changed) return 'done'
  }
}

async function clearSlot(ctx: Ctx, database: string, slot: string, owns: Owns, step: Step): Promise<Cleared> {
  let result = await clearField(ctx, collectionOf(slot), database, slot, owns, step)
  if (!slot.startsWith('date')) return result
  for (const extra of dateSlots(slot).slice(1)) if (result === 'done') result = await clearField(ctx, 'cells', database, extra, owns, step)
  return result
}

export type Clearing = { database: string; drop?: { key: string; property: string; options: string[] } }

async function finishClearing(ctx: Ctx, database: string, slots: string[], step: Step): Promise<boolean> {
  const done: string[] = []
  let all = true
  for (const slot of slots) {
    const cleared = await clearSlot(ctx, database, slot, (s) => (s.clearing ?? []).includes(slot), step)
    if (cleared === 'done') done.push(slot)
    if (cleared === 'paused') {
      all = false
      break
    }
  }
  if (done.length) {
    await withSchema(ctx, database, ({ schema }) => ({ schema: { ...schema, clearing: (schema.clearing ?? []).filter((s) => !done.includes(s)) }, result: null }))
    const now = (await databaseById(ctx, database)).schema
    const used = new Set([...now.properties.map((p) => p.slot), ...(now.clearing ?? []), ...(now.converting ?? []).map((c) => c.slot)])
    await dropPolicies(ctx, database, done.filter((s) => !used.has(s)))
  }
  return all
}

async function dropOptions(ctx: Ctx, database: string, prop: DatabaseProperty, gone: string[], step: Step): Promise<boolean> {
  if (singleChoice(prop.type)) {
    return eachCell(ctx, { database, [prop.slot]: { in: gone } }, step, async (cell) => {
      await ctx.db.collection('cells').update(cell.id, { [prop.slot]: null } as never)
    })
  }
  for (const option of gone) {
    const done = await eachCell(ctx, { database, [prop.slot]: { contains: `|${option}|` } }, step, async (cell) => {
      const kept = String((cell as Record<string, unknown>)[prop.slot] ?? '').split('|').filter((v) => v && v !== option)
      await ctx.db.collection('cells').update(cell.id, { [prop.slot]: kept.length ? `|${kept.join('|')}|` : null } as never)
    })
    if (!done) return false
  }
  return true
}

export async function continueClearing(ctx: Ctx, work: Clearing, step: Step = stepBudget(ctx)): Promise<boolean> {
  const db = await ctx.db.collection('pages').get(work.database)
  if (!db || db.kind !== 'database') return true
  const schema = schemaOf(db)
  if (work.drop) {
    const { key, property, options } = work.drop
    const prop = schema.properties.find((p) => p.id === property)
    if (!prop || !choosing(prop.type)) return true
    const left = options.filter((o) => !(prop.options ?? []).some((k) => k.id === o))
    if (!left.length || (await dropOptions(ctx, db.id, prop, left, step))) return true
    await continueLater(ctx, key, { clearing: { database: db.id, drop: { key, property, options: left } } })
    return false
  }
  const current = hasStale(schema)
    ? await withSchema(ctx, db.id, ({ schema }) => {
        const next = releaseStale(schema)
        return { schema: next, result: next }
      }).catch(() => schema)
    : schema
  if (await finishClearing(ctx, db.id, current.clearing ?? [], step)) return true
  await continueLater(ctx, `clear:${db.id}`, { clearing: { database: db.id } })
  return false
}

type ComputedInput = { formula?: string | null; rollup?: unknown }

async function rollupSpec(ctx: Ctx, schema: DatabaseSchema, raw: unknown): Promise<Rollup> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { relation?: unknown; property?: unknown; aggregate?: unknown }
  const relation = schema.properties.find((p) => p.id === r.relation && p.type === 'relation')
  if (!relation?.relation) throw invalid('A rollup names a relation property of this database', ['rollup'])
  if (typeof r.aggregate !== 'string' || !(ROLLUP_AGGREGATES as readonly string[]).includes(r.aggregate)) throw invalid('A rollup names how to calculate', ['rollup'])
  const target = await ctx.db.collection('pages').get(relation.relation)
  if (!target || target.kind !== 'database' || target.status !== 'active') throw invalid('The linked database is not there or not yours to read', ['rollup'])
  const prop = r.property === 'title' ? 'title' : schemaOf(target).properties.find((p) => p.id === r.property && ROLLUP_TARGETS.includes(p.type))
  if (!prop) throw invalid('A rollup names a property of the linked database', ['rollup'])
  const aggregate = r.aggregate as Rollup['aggregate']
  if (!rollupFits(prop, aggregate)) throw invalid('This calculation does not fit that property', ['rollup'])
  return { relation: relation.id, property: prop === 'title' ? 'title' : prop.id, aggregate }
}

function formulaOf(schema: DatabaseSchema, self: { id: string; name: string }, raw: unknown): string {
  if (typeof raw !== 'string') throw invalid('A formula property needs its formula', ['formula'])
  try {
    return checkFormula(schema, self, raw.trim())
  } catch (err) {
    if (err instanceof FormulaError) throw invalid(err.message, ['formula', err.key()])
    throw err
  }
}

function requireFreeName(name: string): void {
  if (name.trim().toLowerCase() === 'title') throw refused('name_taken', 'Title is the name of the row title')
}

async function addComputed(ctx: Ctx, input: { database: string; name: string; type: PropertyType } & ComputedInput): Promise<DatabaseProperty> {
  const { schema: first } = await changeableDatabase(ctx, input.database)
  const rollup = input.type === 'rollup' ? await rollupSpec(ctx, first, input.rollup) : null
  return withSchema(ctx, input.database, ({ schema }) => {
    if (schema.properties.filter(isComputed).length >= COMPUTED_MAX) throw refused('too_many_properties', `A database has at most ${COMPUTED_MAX} formulas and rollups`)
    if (schema.properties.some((p) => p.name.toLowerCase() === input.name.toLowerCase())) throw refused('name_taken', 'Another property has this name')
    const made: DatabaseProperty = { id: newId('p'), name: input.name, type: input.type, slot: '' }
    if (input.type === 'formula') made.formula = formulaOf(schema, made, input.formula)
    if (rollup) {
      if (!schema.properties.some((p) => p.id === rollup.relation && p.type === 'relation')) throw invalid('A rollup names a relation property of this database', ['rollup'])
      made.rollup = rollup
    }
    return { schema: { ...schema, properties: [...schema.properties, made] }, result: made }
  })
}

async function buttonSpec(ctx: Ctx, database: string, schema: DatabaseSchema, raw: unknown): Promise<ButtonSpec> {
  const given = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as { set?: unknown; url?: unknown; page?: unknown; automation?: unknown } & Record<string, unknown>
  const spec: ButtonSpec = await cleanExtras(ctx, schema, given, database)
  if (given.set !== undefined && given.set !== null) {
    if (typeof given.set !== 'object' || Array.isArray(given.set) || Object.keys(given.set).length > BUTTON_SETS) throw invalid(`A button sets up to ${BUTTON_SETS} properties`, ['button'])
    const set = given.set as Record<string, unknown>
    for (const [id, value] of Object.entries(set)) {
      const prop = schema.properties.find((p) => p.id === id.replace(/:end$/, ''))
      if (!prop || isComputed(prop) || unslotted(prop)) throw invalid('A button sets properties that take values', ['button'])
      if (id.endsWith(':end') || (value === ME && prop.type === 'person') || (value === TODAY && prop.type === 'date')) continue
      await valueFor(ctx, prop, value, set[`${id}:end`])
    }
    if (Object.keys(set).length) spec.set = set
  }
  if (typeof given.url === 'string' && given.url.trim()) {
    const url = given.url.trim()
    if (url.length > 2_000 || !/^https?:\/\/\S+$/i.test(url)) throw invalid('A button opens a web address starting with http:// or https://', ['button'])
    spec.url = url
  }
  if (typeof given.page === 'string' && given.page) {
    const target = await pageById(ctx, given.page)
    if (!target || target.status !== 'active') throw invalid('The page a button opens is not there or not yours to read', ['button'])
    spec.page = target.id
  }
  if (typeof given.automation === 'string' && given.automation) {
    const a = await ctx.db.collection('automations').get(given.automation)
    if (!a || a.database !== database || a.rule?.trigger.kind !== 'pressed') throw invalid('A button runs an automation of its database that runs when a button is pressed', ['button'])
    spec.automation = a.id
  }
  if (spec.url && spec.page) throw invalid('A button opens a web address or a page, not both', ['button'])
  if (!spec.set && !spec.url && !spec.page && !spec.steps && !spec.automation) throw invalid('A button sets values, does something, runs an automation or opens a page or a web address', ['button'])
  return spec
}

async function addUnslotted(ctx: Ctx, input: { database: string; name: string; type: UnslottedType; prefix?: unknown; button?: unknown }): Promise<DatabaseProperty> {
  const prefix = input.type === 'uniqueId' ? cleanPrefix(input.prefix) : null
  const button = input.type === 'button' ? await buttonSpec(ctx, input.database, (await changeableDatabase(ctx, input.database)).schema, input.button) : null
  return withSchema(ctx, input.database, ({ schema }) => {
    const max = UNSLOTTED_MAX[input.type]
    if (schema.properties.filter((p) => p.type === input.type).length >= max) throw refused('too_many_properties', max === 1 ? 'A database has one property of this kind' : `A database has at most ${max} properties of this kind`)
    if (schema.properties.some((p) => p.name.toLowerCase() === input.name.toLowerCase())) throw refused('name_taken', 'Another property has this name')
    const made: DatabaseProperty = { id: newId('p'), name: input.name, type: input.type, slot: '' }
    if (prefix) made.prefix = prefix
    if (button) made.button = button
    return { schema: { ...schema, properties: [...schema.properties, made] }, result: made }
  })
}

export async function addProperty(ctx: Ctx, input: { database: string; name: string; type: PropertyType; options?: unknown; format?: DatabaseProperty['format']; relation?: string | null; prefix?: unknown; button?: unknown; ai?: unknown } & ComputedInput): Promise<DatabaseProperty> {
  if (input.ai !== undefined && input.ai !== null && !AI_TYPES.includes(input.type)) throw invalid('Only text, select and multi-select properties are filled by AI', ['ai'])
  const ai = input.ai !== undefined && input.ai !== null ? cleanAi(input.ai) : null
  requireFreeName(input.name)
  if (isComputed(input)) return addComputed(ctx, input)
  if (unslotted(input)) return addUnslotted(ctx, { database: input.database, name: input.name, type: input.type as UnslottedType, prefix: input.prefix, button: input.button })
  const type = input.type as StoredType
  if (type === 'relation') {
    if (!input.relation) throw invalid('A relation names the database it links to', ['relation'])
    const target = await databaseById(ctx, input.relation)
    if (target.page.status !== 'active') throw invalid('The database a relation links to is deleted', ['relation'])
  }
  for (let i = 0; i < SCHEMA_TRIES; i++) {
    const read = await changeableDatabase(ctx, input.database)
    const { page, schema } = read
    const pending = (schema.clearing ?? []).filter((s) => slotOf(type).test(s))
    if (pending.length && !(await finishClearing(ctx, page.id, pending, stepBudget(ctx)))) await continueLater(ctx, `clear:${page.id}`, { clearing: { database: page.id } })
    const mine = await withSchema(ctx, page.id, ({ schema: now }): { schema: DatabaseSchema; result: Reserved | 'released' | 'clearing' | 'full' } => {
      if (now.properties.length >= PROPERTIES_MAX) throw refused('too_many_properties', `A database has at most ${PROPERTIES_MAX} properties`)
      if (now.properties.some((p) => p.name.toLowerCase() === input.name.toLowerCase())) throw refused('name_taken', 'Another property has this name')
      const settled = releaseStale(now)
      const slot = freeSlot(settled, type)
      if (!slot) return { schema: settled, result: settled === now ? ((settled.clearing ?? []).some((s) => slotOf(type).test(s)) ? 'clearing' : 'full') : 'released' }
      const mine: Reserved = { id: newId('r'), slot, touched: new Date().toISOString() }
      return { schema: { ...settled, reserved: [...(settled.reserved ?? []), mine] }, result: mine }
    }, pending.length ? undefined : read)
    if (mine === 'released') continue
    if (mine === 'clearing') throw refused('no_free_slot', 'A deleted property of this type is still being emptied; try again in a moment')
    if (mine === 'full') throw refused('no_free_slot', `A database has at most ${SLOTS[familyOf(type)]} properties of this kind`)
    const cleared = await clearSlot(ctx, page.id, mine.slot, (s) => (s.reserved ?? []).some((r) => r.id === mine.id), stepBudget(ctx))
    if (cleared === 'lost') continue
    if (cleared === 'paused') {
      await withSchema(ctx, page.id, ({ schema }) => ({ schema: (schema.reserved ?? []).some((r) => r.id === mine.id) ? { ...schema, reserved: (schema.reserved ?? []).filter((r) => r.id !== mine.id), clearing: [...(schema.clearing ?? []), mine.slot] } : schema, result: null }))
      await continueLater(ctx, `clear:${page.id}`, { clearing: { database: page.id } })
      throw refused('busy', 'The property slot is still being emptied; try again in a moment')
    }
    const made = await withSchema(ctx, page.id, ({ schema }): { schema: DatabaseSchema; result: DatabaseProperty | 'name_taken' | null } => {
      if (!(schema.reserved ?? []).some((r) => r.id === mine.id)) return { schema, result: null }
      const reserved = (schema.reserved ?? []).filter((r) => r.id !== mine.id)
      if (schema.properties.some((p) => p.name.toLowerCase() === input.name.toLowerCase())) return { schema: { ...schema, reserved }, result: 'name_taken' }
      const made: DatabaseProperty = { id: newId('p'), name: input.name, type: input.type, slot: mine.slot }
      if (input.type === 'select' || input.type === 'multi') made.options = cleanOptions(input.options)
      if (input.type === 'status') made.options = cleanOptions(Array.isArray(input.options) && input.options.length ? input.options : STATUS_DEFAULTS, [], true)
      if (input.type === 'number' && input.format) made.format = input.format
      if (ai) made.ai = ai
      if (input.type === 'relation') made.relation = input.relation!
      return { schema: { ...schema, reserved, properties: [...schema.properties, made] }, result: made }
    })
    if (made === 'name_taken') throw refused('name_taken', 'Another property has this name')
    if (made) return made
  }
  throw refused('busy', 'The database changed at the same time; try again')
}

export async function addPropertiesToNew(ctx: Ctx, database: string, input: { name: string; type: StoredType; options?: unknown }[]): Promise<DatabaseProperty[]> {
  for (const p of input) requireFreeName(p.name)
  return withSchema(ctx, database, ({ schema }) => {
    let next = schema
    const made: DatabaseProperty[] = []
    for (const p of input) {
      if (next.properties.length >= PROPERTIES_MAX) throw refused('too_many_properties', `A database has at most ${PROPERTIES_MAX} properties`)
      if (next.properties.some((q) => q.name.toLowerCase() === p.name.toLowerCase())) throw refused('name_taken', 'Another property has this name')
      const slot = freeSlot(next, p.type)
      if (!slot) throw refused('no_free_slot', `A database has at most ${SLOTS[familyOf(p.type)]} properties of this kind`)
      const prop: DatabaseProperty = { id: newId('p'), name: p.name, type: p.type, slot }
      if (p.type === 'select' || p.type === 'multi') prop.options = cleanOptions(p.options)
      if (p.type === 'status') prop.options = cleanOptions(Array.isArray(p.options) && p.options.length ? p.options : STATUS_DEFAULTS, [], true)
      made.push(prop)
      next = { ...next, properties: [...next.properties, prop] }
    }
    return { schema: next, result: made }
  })
}

export async function changeProperty(ctx: Ctx, input: { database: string; property: string; name?: string | null; options?: unknown; format?: DatabaseProperty['format'] | null; type?: PropertyType | null; relation?: string | null; prefix?: string | null; button?: unknown; ai?: unknown; clearAi?: boolean; clearUnmatched?: boolean } & ComputedInput): Promise<DatabaseProperty> {
  let gone: string[] = []
  const { schema: was, policies } = await changeableDatabase(ctx, input.database)
  const current = property(was, input.property)
  if ((input.options !== undefined && input.options !== null) || input.type) {
    requireSettled(was, current)
    requireEditable(await levelsOf(ctx, policies), current)
  }
  if (input.type && input.type !== current.type && !(TEXTLIKE.has(current.type) && TEXTLIKE.has(input.type))) {
    const renamed = input.name ? await changeProperty(ctx, { database: input.database, property: input.property, name: input.name }) : current
    return startConversion(ctx, input.database, renamed, input.type, input.relation ?? null)
  }
  if (input.name) requireFreeName(input.name)
  const { schema: first } = await changeableDatabase(ctx, input.database)
  const kind = property(first, input.property).type
  if (input.formula !== undefined && input.formula !== null && kind !== 'formula') throw invalid('Only a formula property takes a formula', ['formula'])
  if (input.rollup !== undefined && input.rollup !== null && kind !== 'rollup') throw invalid('Only a rollup property takes a rollup', ['rollup'])
  const rollup = input.rollup !== undefined && input.rollup !== null ? await rollupSpec(ctx, first, input.rollup) : null
  if (input.button !== undefined && input.button !== null && kind !== 'button') throw invalid('Only a button takes what a button does', ['button'])
  const button = input.button !== undefined && input.button !== null ? await buttonSpec(ctx, input.database, first, input.button) : null
  if (input.ai !== undefined && input.ai !== null && !AI_TYPES.includes(kind)) throw invalid('Only text, select and multi-select properties are filled by AI', ['ai'])
  const ai = input.ai !== undefined && input.ai !== null ? cleanAi(input.ai) : null
  const next = await withSchema(ctx, input.database, ({ schema }) => {
    const before = property(schema, input.property)
    const next: DatabaseProperty = { ...before }
    let others = schema.properties
    if (input.name) {
      if (schema.properties.some((p) => p.id !== before.id && p.name.toLowerCase() === input.name!.toLowerCase())) throw refused('name_taken', 'Another property has this name')
      next.name = input.name
      if (input.name !== before.name) others = others.map((p) => (p.type === 'formula' && p.id !== before.id && p.formula ? { ...p, formula: renameInFormula(p.formula, before.name, input.name!) } : p))
      if (next.type === 'formula' && next.formula) next.formula = renameInFormula(next.formula, before.name, input.name)
    }
    if (input.formula !== undefined && input.formula !== null && before.type === 'formula') next.formula = formulaOf({ ...schema, properties: others }, next, input.formula)
    if (rollup && before.type === 'rollup') next.rollup = rollup
    if (button && before.type === 'button') next.button = button
    if (input.prefix !== undefined && before.type === 'uniqueId') {
      const prefix = cleanPrefix(input.prefix)
      if (prefix) next.prefix = prefix
      else delete next.prefix
    }
    if (input.options !== undefined && input.options !== null && choosing(before.type)) next.options = sortedOptions(cleanOptions(input.options, before.options ?? [], before.type === 'status'), before.type === 'status' ? 'manual' : before.settings?.optionSort)
    if (input.type && input.type !== before.type && TEXTLIKE.has(before.type) && TEXTLIKE.has(input.type)) next.type = input.type
    if (!AI_TYPES.includes(next.type)) delete next.ai
    if (ai) next.ai = ai
    if (input.clearAi) delete next.ai
    if (input.clearUnmatched) delete next.unmatched
    if (input.format !== undefined && before.type === 'number') {
      if (input.format) next.format = input.format
      else delete next.format
    }
    gone = (before.options ?? []).filter((o) => !(next.options ?? []).some((n) => n.id === o.id)).map((o) => o.id)
    return { schema: { ...schema, properties: others.map((p) => (p.id === before.id ? next : p)) }, result: next }
  })
  if (gone.length) await continueClearing(ctx, { database: input.database, drop: { key: `drop:${input.database}:${next.id}:${crypto.randomUUID()}`, property: next.id, options: gone } })
  return next
}

const STALE_MS = 15 * 60_000
const live = (c: { touched?: string }) => !c.touched || Date.now() - Date.parse(c.touched) < STALE_MS
const unready = (c: Converting) => c.ready === false && !live(c)
const hasStale = (schema: DatabaseSchema) => (schema.reserved ?? []).some((r) => !live(r)) || (schema.converting ?? []).some(unready)
const releaseStale = (schema: DatabaseSchema): DatabaseSchema => {
  if (!hasStale(schema)) return schema
  const slots = [...(schema.reserved ?? []).filter((r) => !live(r)).map((r) => r.slot), ...(schema.converting ?? []).filter(unready).map((c) => c.slot)]
  return { ...schema, reserved: (schema.reserved ?? []).filter((r) => live(r)), converting: (schema.converting ?? []).filter((c) => !unready(c)), clearing: [...(schema.clearing ?? []), ...slots] }
}
const isConverting = (schema: DatabaseSchema, id: string) => (schema.converting ?? []).some((c) => c.property === id && live(c))
const requireSettled = (schema: DatabaseSchema, prop: DatabaseProperty) => {
  if (isConverting(schema, prop.id)) throw refused('converting', `${prop.name} is changing its type; try again in a moment`)
}

async function startConversion(ctx: Ctx, database: string, prop: DatabaseProperty, type: PropertyType, relation: string | null): Promise<DatabaseProperty> {
  if (!CONVERTIBLE_FROM.has(prop.type) || !CONVERTIBLE.has(type)) throw refused('type_change', 'This property cannot change into that type')
  if (type === 'relation') {
    if (!relation) throw invalid('A relation names the database it links to', ['relation'])
    if ((await databaseById(ctx, relation)).page.status !== 'active') throw invalid('The database a relation links to is deleted', ['relation'])
  }
  const { schema: held } = await databaseById(ctx, database)
  if ([held.subItems?.property, held.dependencies?.property].includes(prop.id) || (held.rowAccess ?? []).some((r) => r.property === prop.id)) throw refused('type_change', `${prop.name} holds sub-items, dependencies or access rules; turn those off first`)
  const target = type as StoredType
  const keep = choosing(prop.type) && choosing(type) ? (prop.options ?? []) : []
  const slot = await withSchema(ctx, database, ({ schema: now }) => {
    property(now, prop.id)
    if (isConverting(now, prop.id)) throw refused('converting', `${prop.name} is already changing its type`)
    const settled = releaseStale(now)
    const stale = (settled.converting ?? []).filter((c) => c.property === prop.id).map((c) => c.slot)
    const slot = freeSlot(settled, target)
    if (!slot) return { schema: settled, result: null }
    return { schema: { ...settled, clearing: [...(settled.clearing ?? []), ...stale], converting: [...(settled.converting ?? []).filter((c) => c.property !== prop.id), { property: prop.id, type, slot, options: keep, after: null, seen: [], touched: new Date().toISOString(), ready: false, ...(type === 'relation' ? { relation: relation! } : {}) }] }, result: slot }
  })
  if (!slot) throw refused('no_free_slot', `A database has at most ${SLOTS[familyOf(target)]} properties of this kind`)
  await carryPolicy(ctx, database, prop, slot)
  const mine = (s: DatabaseSchema) => (s.converting ?? []).some((c) => c.property === prop.id && c.slot === slot)
  const cleared = await clearSlot(ctx, database, slot, mine, stepBudget(ctx))
  if (cleared === 'lost') throw refused('busy', 'The database changed at the same time; try again')
  if (cleared === 'paused') {
    await withSchema(ctx, database, ({ schema }) => ({ schema: (schema.converting ?? []).some((c) => c.property === prop.id && c.slot === slot) ? { ...schema, converting: (schema.converting ?? []).filter((c) => c.property !== prop.id), clearing: [...(schema.clearing ?? []), slot] } : schema, result: null }))
    await continueLater(ctx, `clear:${database}`, { clearing: { database } })
    throw refused('busy', 'The property slot is still being emptied; try again in a moment')
  }
  const ready = await withSchema(ctx, database, ({ schema }) => (mine(schema) ? { schema: { ...schema, converting: (schema.converting ?? []).map((c) => (c.property === prop.id ? { ...c, ready: true, touched: new Date().toISOString() } : c)) }, result: true } : { schema, result: false }))
  if (!ready) throw refused('busy', 'The database changed at the same time; try again')
  await continueConversion(ctx, { database, property: prop.id })
  return property((await databaseById(ctx, database)).schema, prop.id)
}

export type Conversion = { database: string; property: string }

export async function continueConversion(ctx: Ctx, work: Conversion, step: Step = stepBudget(ctx)): Promise<boolean> {
  const db = await ctx.db.collection('pages').get(work.database)
  if (!db || db.kind !== 'database') return true
  const schema = schemaOf(db)
  const conv = (schema.converting ?? []).find((c) => c.property === work.property)
  const prop = schema.properties.find((p) => p.id === work.property)
  if (!conv || !prop || conv.ready === false) return true
  const options = [...conv.options]
  const addOption = (label: string): string | null => {
    const found = options.find((o) => o.label.toLowerCase() === label.toLowerCase())
    if (found) return found.id
    if (options.length >= OPTIONS_MAX) return null
    const made: SelectChoice = { id: newId('o'), label, color: COLORS[options.length % COLORS.length] ?? null }
    options.push(made)
    return made.id
  }
  const target = { type: conv.type, slot: conv.slot, options }
  const col = ctx.db.collection('cells')
  const listed = LINKED.has(prop.type)
  const linking = LINKED.has(conv.type)
  const asText: DatabaseProperty = { ...prop, type: 'text' }
  const missed: Unmatched = { count: conv.missed?.count ?? 0, values: [...(conv.missed?.values ?? [])] }
  let after = conv.after
  let seen = conv.seen
  let done = false
  outer: for (;;) {
    const limit = Math.min((linking ? LINKING_PAGE : ROWS_PAGE) + seen.length, 2_000)
    const batch = await col.list({ where: { database: db.id, ...(after ? { createdAt: { gte: after } } : {}) } as never, orderBy: { field: 'createdAt', direction: 'asc' }, limit })
    const fresh = batch.filter((c) => !(c.createdAt === after && seen.includes(c.id)))
    const texts = listed ? await listedTexts(ctx, prop, fresh) : null
    const textFor = (cell: CellRecord) => (texts ? (texts.get(cell.page) ?? null) : textOf(prop, cell as unknown as Record<string, unknown>))
    const links = linking ? await linkedValues(ctx, conv, fresh.map((c) => ({ page: c.page, text: textFor(c) })), missed) : null
    const held = conv.type === 'relation' ? await relationRecords(ctx, db.id, fresh.map((c) => c.page)) : null
    for (const cell of fresh) {
      const ids = links?.get(cell.page) ?? []
      const write = links ? (ids.length ? { [conv.slot]: ids } : null) : texts ? converted(asText, { [prop.slot]: texts.get(cell.page) ?? null }, target, addOption) : converted(prop, cell as unknown as Record<string, unknown>, target, addOption)
      if (write && held) await ctx.db.collection('relationCells').update((held.get(cell.page) ?? (await relationsOf(ctx, { id: cell.page, parent: db.id } as PageState))).id, write as never)
      else if (write) await col.update(cell.id, write as never)
      seen = cell.createdAt === after ? [...seen, cell.id] : [cell.id]
      after = cell.createdAt
      if (write && !spend(step)) break outer
    }
    if (batch.length < limit || (!fresh.length && limit >= 2_000)) {
      done = true
      break
    }
  }
  if (!done) {
    await withSchema(ctx, db.id, ({ schema }) => ({ schema: { ...schema, converting: (schema.converting ?? []).map((c) => (c.property === prop.id ? { ...c, after, seen, options, missed, touched: new Date().toISOString() } : c)) }, result: null }))
    await continueLater(ctx, `convert:${db.id}:${prop.id}`, { converting: work })
    return false
  }
  await withSchema(ctx, db.id, ({ schema }) => {
    const before = schema.properties.find((p) => p.id === prop.id)
    if (!before) return { schema: { ...schema, converting: (schema.converting ?? []).filter((c) => c.property !== prop.id) }, result: null }
    const next: DatabaseProperty = { id: before.id, name: before.name, type: conv.type, slot: conv.slot }
    if (conv.type === 'select' || conv.type === 'multi') next.options = options.map((o) => ({ id: o.id, label: o.label, color: o.color }))
    if (conv.type === 'status') next.options = cleanOptions(options, options, true)
    if (conv.type === 'relation' && conv.relation) next.relation = conv.relation
    if (missed.count) next.unmatched = missed
    return {
      schema: {
        ...schema,
        properties: schema.properties.map((p) => (p.id === prop.id ? next : p)),
        clearing: [...(schema.clearing ?? []), before.slot],
        converting: (schema.converting ?? []).filter((c) => c.property !== prop.id),
      },
      result: null,
    }
  })
  await fitViews(ctx, db.id, prop.id, conv.type)
  await continueClearing(ctx, { database: db.id }, step)
  return true
}

async function linkedValues(ctx: Ctx, conv: Converting, rows: { page: string; text: string | null }[], missed: Unmatched): Promise<Map<string, string[]>> {
  const names = new Map(rows.map((r) => [r.page, namesIn(r.text)]))
  const wanted = [...new Set([...names.values()].flat())]
  const found = conv.type === 'person' ? await peopleNamed(ctx, wanted) : await rowsTitled(ctx, conv.relation ?? '', wanted)
  const max = conv.type === 'person' ? PEOPLE_MAX : RELATIONS_MAX
  return new Map([...names].map(([page, list]) => [page, matchedIds(list, found, max, missed)]))
}

async function peopleNamed(ctx: Ctx, names: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const emails = names.filter(isEmail)
  for (let i = 0; i < emails.length; i += EMAILS_AT_ONCE) {
    const matched = await ctx.people.byEmail(emails.slice(i, i + EMAILS_AT_ONCE)).catch((err: unknown) => {
      if ((err as { status?: number }).status === 403) return []
      throw err
    })
    for (const m of matched) found.set(m.email.toLowerCase(), m.person.id)
  }
  for (const name of names.filter((n) => !isEmail(n))) {
    const exact = (await ctx.people.list({ query: name, limit: NAMESAKES })).find((p) => p.name.toLowerCase() === name.toLowerCase())
    if (exact) found.set(name.toLowerCase(), exact.id)
  }
  return found
}

async function rowsTitled(ctx: Ctx, database: string, titles: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  for (let i = 0; i < titles.length; i += IN_MAX) {
    const rows = await ctx.db.collection('cells').list({ where: { database, title: { in: titles.slice(i, i + IN_MAX) }, status: 'active' } as never, orderBy: { field: 'createdAt', direction: 'asc' }, limit: IN_MAX * 4 })
    for (const c of rows) if (!found.has(c.title.toLowerCase())) found.set(c.title.toLowerCase(), c.page)
  }
  return found
}

async function relationRecords(ctx: Ctx, database: string, pages: string[]): Promise<Map<string, RelationRecord>> {
  const held = new Map<string, RelationRecord>()
  for (let i = 0; i < pages.length; i += IN_MAX) for (const r of await ctx.db.collection('relationCells').list({ where: { database, page: { in: pages.slice(i, i + IN_MAX) } } as never, limit: IN_MAX })) held.set(r.page, r)
  return held
}

async function listedTexts(ctx: Ctx, prop: DatabaseProperty, cells: CellRecord[]): Promise<Map<string, string | null>> {
  const held = new Map<string, string[]>()
  if (prop.type === 'person') for (const c of cells) held.set(c.page, personIds((c as unknown as Record<string, unknown>)[prop.slot]))
  else {
    const pages = cells.map((c) => c.page)
    for (let i = 0; i < pages.length; i += IN_MAX) {
      for (const r of await ctx.db.collection('relationCells').list({ where: { page: { in: pages.slice(i, i + IN_MAX) } }, limit: IN_MAX })) held.set(r.page, personIds((r as unknown as Record<string, unknown>)[prop.slot]))
    }
  }
  const ids = [...new Set([...held.values()].flat())]
  const names = new Map<string, string>()
  for (let i = 0; i < ids.length; i += IN_MAX) {
    const part = ids.slice(i, i + IN_MAX)
    if (prop.type === 'person') for (const p of await ctx.people.list({ ids: part })) names.set(p.id, p.name)
    else for (const c of await ctx.db.collection('cells').list({ where: { page: { in: part }, status: 'active' }, limit: IN_MAX })) names.set(c.page, c.title)
  }
  return new Map([...held].map(([page, list]) => [page, list.map((id) => names.get(id)).filter((n): n is string => !!n).join(', ') || null]))
}

async function fitViews(ctx: Ctx, database: string, property: string, type: PropertyType): Promise<void> {
  const left = (await databaseById(ctx, database)).schema.properties
  for (const view of await ctx.db.collection('views').list({ where: { database }, limit: 100 })) {
    const query = withoutFilterOn(view.query, property)
    const groupBy = view.groupBy === property && !GROUPABLE.includes(type) ? null : (view.groupBy ?? null)
    const subGroupBy = !groupBy || (view.subGroupBy === property && !GROUPABLE.includes(type)) ? null : (view.subGroupBy ?? null)
    const keptEnd = view.endBy === property && type !== 'date' ? null : (view.endBy ?? null)
    const dateBy = view.dateBy === property && type !== 'date' ? (left.find((p) => p.type === 'date' && p.id !== keptEnd)?.id ?? null) : (view.dateBy ?? null)
    const endBy = dateBy === null ? null : keptEnd
    const calculations = fittingCalculations(view.display, property, type)
    const colors = colorsWithout(view.display, property)
    if (ruleCount(query) !== ruleCount(view.query) || groupBy !== (view.groupBy ?? null) || subGroupBy !== (view.subGroupBy ?? null) || dateBy !== (view.dateBy ?? null) || endBy !== (view.endBy ?? null) || calculations || colors) {
      await ctx.db.collection('views').update(view.id, { query, groupBy, subGroupBy, dateBy, endBy, ...(calculations || colors ? { display: { ...view.display, ...(calculations ? { calculations } : {}), ...(colors ? { colors } : {}) } } : {}) })
    }
  }
}

export async function deleteProperty(ctx: Ctx, input: { database: string; property: string }): Promise<{ deleted: string }> {
  const db = await changeableDatabase(ctx, input.database)
  requireEditable(await levelsOf(ctx, db.policies), property(db.schema, input.property))
  const gone = await withSchema(ctx, input.database, ({ schema }) => {
    const gone = property(schema, input.property)
    const half = (schema.converting ?? []).filter((c) => c.property === gone.id).map((c) => c.slot)
    const next: DatabaseSchema = {
      ...schema,
      properties: schema.properties.filter((p) => p.id !== gone.id),
      clearing: [...(schema.clearing ?? []), ...(isComputed(gone) || !gone.slot ? [] : [gone.slot]), ...half],
      converting: (schema.converting ?? []).filter((c) => c.property !== gone.id),
    }
    if (next.subItems?.property === gone.id) delete next.subItems
    if (next.dependencies?.property === gone.id) delete next.dependencies
    return { schema: next, result: gone }
  })
  await unpairOther(ctx, gone)
  const left = (await databaseById(ctx, input.database)).schema.properties
  for (const view of await ctx.db.collection('views').list({ where: { database: input.database }, limit: 100 })) {
    const query = withoutFilterOn(view.query, gone.id)
    const shown = (view.shown ?? []).filter((s) => s !== gone.id)
    const groupBy = view.groupBy === gone.id ? null : (view.groupBy ?? null)
    const subGroupBy = !groupBy || view.subGroupBy === gone.id ? null : (view.subGroupBy ?? null)
    const keptEnd = view.endBy === gone.id ? null : (view.endBy ?? null)
    const dateBy = view.dateBy !== gone.id ? (view.dateBy ?? null) : (left.find((p) => p.type === 'date' && p.id !== keptEnd)?.id ?? null)
    const endBy = dateBy === null ? null : keptEnd
    const calculations = fittingCalculations(view.display, gone.id, null)
    const colors = colorsWithout(view.display, gone.id)
    await ctx.db.collection('views').update(view.id, { query: { ...query, sorts: query.sorts.filter((s) => s.property !== gone.id) }, shown, groupBy, subGroupBy, dateBy, endBy, ...(calculations || colors ? { display: { ...view.display, ...(calculations ? { calculations } : {}), ...(colors ? { colors } : {}) } } : {}) })
  }
  if (gone.type === 'files') await continueDropping(ctx, { database: input.database, property: gone.id })
  else if (gone.type === 'verification') await continueDropping(ctx, { database: input.database, property: gone.id, collection: 'verifications' })
  if (gone.ai) await continueDropping(ctx, { database: input.database, property: gone.id, collection: 'aiFills' })
  else if (!isComputed(gone) && !unslotted(gone)) await continueClearing(ctx, { database: input.database })
  return { deleted: gone.id }
}

export type Dropping = { database: string; property: string; collection?: 'cellFiles' | 'verifications' | 'aiFills' }

export async function continueDropping(ctx: Ctx, work: Dropping, step: Step = stepBudget(ctx)): Promise<boolean> {
  const col = ctx.db.collection(work.collection ?? 'cellFiles')
  for (;;) {
    const batch = await col.list({ where: { database: work.database, property: work.property }, limit: ROWS_PAGE })
    for (const r of batch) {
      await col.delete(r.id)
      if (!spend(step)) {
        await continueLater(ctx, `drop:${work.database}:${work.property}`, { dropping: work })
        return false
      }
    }
    if (batch.length < ROWS_PAGE) return true
  }
}

export async function moveProperty(ctx: Ctx, input: { database: string; property: string; before?: string | null }): Promise<{ order: string[] }> {
  return withSchema(ctx, input.database, ({ schema }) => {
    const moved = property(schema, input.property)
    const rest = schema.properties.filter((p) => p.id !== moved.id)
    if (input.before && !rest.some((p) => p.id === input.before)) throw notFound('Property')
    const at = input.before ? rest.findIndex((p) => p.id === input.before) : rest.length
    const properties = [...rest.slice(0, at), moved, ...rest.slice(at)]
    return { schema: { ...schema, properties }, result: { order: properties.map((p) => p.id) } }
  })
}

export type Copying = { database: string; from: string; to: string; map: Record<string, string>; after: string | null; seen: string[] }

function copyName(schema: DatabaseSchema, name: string): string {
  const taken = new Set(schema.properties.map((p) => p.name.toLowerCase()))
  for (let n = 1; ; n++) {
    const next = `${name.slice(0, 90)} (${n})`
    if (!taken.has(next.toLowerCase())) return next
  }
}

function copiedValue(from: DatabaseProperty, to: DatabaseProperty, raw: Record<string, unknown>, map: Record<string, string>): Record<string, unknown> | null {
  const v = raw[from.slot]
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return null
  if (singleChoice(from.type)) return map[v as string] ? { [to.slot]: map[v as string] } : null
  if (from.type === 'multi') {
    const ids = String(v).split('|').map((id) => map[id]).filter((id): id is string => !!id)
    return ids.length ? { [to.slot]: `|${ids.join('|')}|` } : null
  }
  if (from.type === 'date') return { [to.slot]: v, [endSlot(to.slot)]: raw[endSlot(from.slot)] ?? null, [timeSlot(to.slot)]: raw[timeSlot(from.slot)] ?? null }
  return { [to.slot]: v }
}

export async function continueCopying(ctx: Ctx, work: Copying, step: Step = stepBudget(ctx)): Promise<boolean> {
  const db = await ctx.db.collection('pages').get(work.database)
  if (!db || db.kind !== 'database') return true
  const schema = schemaOf(db)
  const from = schema.properties.find((p) => p.id === work.from)
  const to = schema.properties.find((p) => p.id === work.to)
  if (from?.type === 'files' && to?.type === 'files') return copyFiles(ctx, work, step)
  if (!from || !to || from.type !== to.type || !from.slot || !to.slot) return true
  const col = ctx.db.collection(collectionOf(from.slot))
  let after = work.after
  let seen = work.seen
  for (;;) {
    const limit = Math.min(ROWS_PAGE + seen.length, 2_000)
    const batch = await col.list({ where: { database: db.id, ...(after ? { createdAt: { gte: after } } : {}) } as never, orderBy: { field: 'createdAt', direction: 'asc' }, limit })
    const fresh = batch.filter((c) => !(c.createdAt === after && seen.includes(c.id)))
    for (const r of fresh) {
      const write = copiedValue(from, to, r as unknown as Record<string, unknown>, work.map)
      if (write) await col.update(r.id, write as never)
      seen = r.createdAt === after ? [...seen, r.id] : [r.id]
      after = r.createdAt
      if (write && !spend(step)) {
        await continueLater(ctx, `copy:${db.id}:${to.id}`, { copying: { ...work, after, seen } })
        return false
      }
    }
    if (batch.length < limit || (!fresh.length && limit >= 2_000)) return true
  }
}

async function copyFiles(ctx: Ctx, work: Copying, step: Step): Promise<boolean> {
  const col = ctx.db.collection('cellFiles')
  let after = work.after
  let seen = work.seen
  for (;;) {
    const limit = Math.min(ROWS_PAGE + seen.length, 2_000)
    const batch = await col.list({ where: { database: work.database, property: work.from, ...(after ? { createdAt: { gte: after } } : {}) } as never, orderBy: { field: 'createdAt', direction: 'asc' }, limit })
    const fresh = batch.filter((c) => !(c.createdAt === after && seen.includes(c.id)))
    for (const f of fresh) {
      const placed = typeof f.position === 'number' ? { position: f.position } : {}
      if (f.file) {
        const { bytes } = await ctx.files.read(f.file.id)
        const file = await ctx.files.upload({ collection: 'cellFiles', field: 'file', name: f.file.name, contentType: f.file.contentType }, bytes)
        await col.insert({ page: f.page, database: work.database, property: work.to, file, ...placed })
      } else if (f.link) await col.insert({ page: f.page, database: work.database, property: work.to, link: f.link, ...placed })
      seen = f.createdAt === after ? [...seen, f.id] : [f.id]
      after = f.createdAt
      if (!spend(step)) {
        await continueLater(ctx, `copy:${work.database}:${work.to}`, { copying: { ...work, after, seen } })
        return false
      }
    }
    if (batch.length < limit || (!fresh.length && limit >= 2_000)) return true
  }
}

export async function duplicateProperty(ctx: Ctx, input: { database: string; property: string }): Promise<{ property: DatabaseProperty; copying: boolean }> {
  const { schema } = await changeableDatabase(ctx, input.database)
  const from = property(schema, input.property)
  if (from.type === 'uniqueId' || from.type === 'verification') throw refused('too_many_properties', 'A database has one property of this kind')
  if ((schema.converting ?? []).some((c) => c.property === from.id)) throw refused('busy', `${from.name} is still changing type`)
  const name = copyName(schema, from.name)
  const options = from.options?.map((o) => ({ label: o.label, color: o.color, ...(o.group ? { group: o.group } : {}) }))
  const made = await addProperty(ctx, {
    database: input.database,
    name,
    type: from.type,
    ...(options ? { options } : {}),
    ...(from.format ? { format: from.format } : {}),
    ...(from.relation ? { relation: from.relation } : {}),
    ...(from.formula ? { formula: from.formula } : {}),
    ...(from.rollup ? { rollup: from.rollup } : {}),
    ...(from.button ? { button: from.button } : {}),
    ...(from.ai ? { ai: from.ai } : {}),
  })
  if (from.type === 'files') return { property: made, copying: !(await continueCopying(ctx, { database: input.database, from: from.id, to: made.id, map: {}, after: null, seen: [] })) }
  if (!from.slot || !made.slot) return { property: made, copying: false }
  const map: Record<string, string> = {}
  for (const o of from.options ?? []) {
    const twin = made.options?.find((m) => m.label.toLowerCase() === o.label.toLowerCase())
    if (twin) map[o.id] = twin.id
  }
  const done = await continueCopying(ctx, { database: input.database, from: from.id, to: made.id, map, after: null, seen: [] })
  return { property: made, copying: !done }
}

async function rowTemplate(ctx: Ctx, database: PageState, id: string | null, given: boolean): Promise<PageState | null> {
  if (!id) return null
  const tpl = await pageById(ctx, id)
  const fits = !!tpl && tpl.kind === 'row' && tpl.parent === database.id && tpl.template && tpl.status === 'active'
  if (!fits && given) throw notFound('Template')
  return fits ? tpl : null
}

async function templateValues(ctx: Ctx, schema: DatabaseSchema, tpl: PageState): Promise<Record<string, unknown>> {
  const [[cell], [rel]] = await Promise.all([ctx.db.collection('cells').list({ where: { page: tpl.id }, limit: 1 }), ctx.db.collection('relationCells').list({ where: { page: tpl.id }, limit: 1 })])
  const values = valuesOf(schema, cell ?? null, rel ?? null)
  const out: Record<string, unknown> = {}
  for (const p of schema.properties) {
    const v = values[p.id]
    if (v === null || v === undefined || v === false || isCellError(v) || isComputed(p) || unslotted(p) || (Array.isArray(v) && !v.length)) continue
    if (p.type === 'date' && typeof v === 'object' && !Array.isArray(v) && 'start' in v) {
      out[p.id] = v.start
      if (v.end) out[`${p.id}:end`] = v.end
    } else if (p.type === 'relation' && Array.isArray(v)) {
      const readable = (await Promise.all((v as string[]).map(async (r) => ((await pageById(ctx, r))?.status === 'active' ? r : null)))).filter((r): r is string => !!r)
      if (readable.length) out[p.id] = readable
    } else out[p.id] = v
  }
  return out
}

export async function addRow(ctx: Ctx, input: { database: string; title: string; values?: Record<string, unknown> | null; before?: string | null; template?: string | null; blank?: boolean; vars?: Variables | Promise<Variables> }): Promise<{ id: string }> {
  const { page, schema, policies } = await databaseById(ctx, input.database)
  if (page.status !== 'active') throw refused('page_archived', 'The database is deleted')
  const [writable, last] = await Promise.allSettled([canWrite(ctx, page.id), input.before ? null : rowPosition(ctx, page.id, null)])
  if (writable.status === 'rejected') throw writable.reason
  const adder = !writable.value && (await addsRows(ctx, page.id))
  if (!writable.value && !adder) throw forbidden('You may not add rows to this database')
  requireUnlocked(page)
  const tpl = input.blank ? null : await rowTemplate(ctx, page, input.template ?? schema.defaultTemplate ?? null, !!input.template)
  const vars = await input.vars
  const levels = await levelsOf(ctx, policies)
  const locked = new Set(schema.properties.filter((p) => !atLeast(levels(p), 'write')).map((p) => p.id))
  const fromTemplate = Object.fromEntries(Object.entries(tpl ? await templateValues(ctx, schema, tpl) : {}).filter(([id]) => !locked.has(id.replace(/:end$/, ''))))
  const given = { ...Object.fromEntries(Object.entries(fromTemplate).filter(([id]) => !isConverting(schema, id.replace(/:end$/, '')))), ...(input.values ?? {}) }
  const values = { ...Object.fromEntries(Object.entries(defaultValues(schema, given)).filter(([id]) => !locked.has(id))), ...given }
  await requireSoundLinks(ctx, schema, page.id, null, values)
  const written = Object.keys(values).length ? await valuesPatch(ctx, schema, values) : emptyWrite()
  const pairs = await pairPlan(ctx, page.id, schema, {}, written.relations)
  const position = last.status === 'fulfilled' && last.value !== null ? last.value : await rowPosition(ctx, page.id, input.before ?? null)
  const title = input.title || (tpl ? (vars ? fillTitle(tpl.title, vars) : tpl.title) : '')
  const row = await insertNew(ctx, title, { parent: page.id, kind: 'row', position, ...(adder ? { contributors: [ctx.user.id] } : {}) })
  try {
    await ctx.db.collection('cells').insert({ page: row.id, database: page.id, title: row.title, status: 'active', position, ...written.cells } as never)
    if (Object.keys(written.relations).length) await ctx.db.collection('relationCells').insert({ page: row.id, database: page.id, ...written.relations } as never)
  } catch (err) {
    await archivePage(ctx, row).catch(() => null)
    throw err
  }
  if (written.owners.size) await keepOwned(ctx, page.id, row.id, written.owners)
  await keepPairs(ctx, row.id, pairs)
  if (tpl) await copyInto(ctx, tpl, row, vars ? { blocks: (blocks) => fillBlocks(blocks, vars), text: (text) => fillPlain(text, vars) } : undefined)
  if (Object.keys(values).length) await afterValues(ctx, schema, { id: row.id, title }, null, valuesOf(schema, { ...written.cells } as CellRecord))
  return { id: row.id }
}

const DESCRIPTION_MAX = 2_000

export async function describeDatabase(ctx: Ctx, input: { database: string; description: string }): Promise<{ description: string | null }> {
  const description = input.description.trim().slice(0, DESCRIPTION_MAX)
  return withSchema(ctx, input.database, ({ schema }) => {
    const { description: _was, ...rest } = schema
    return { schema: description ? { ...rest, description } : rest, result: { description: description || null } }
  })
}

export async function setDefaultTemplate(ctx: Ctx, input: { database: string; template: string | null }): Promise<{ defaultTemplate: string | null }> {
  if (input.template) {
    const tpl = await pageById(ctx, input.template)
    if (!tpl || tpl.kind !== 'row' || tpl.parent !== input.database || !tpl.template || tpl.status !== 'active') throw notFound('Template')
  }
  return withSchema(ctx, input.database, ({ schema }) => ({ schema: { ...schema, defaultTemplate: input.template }, result: { defaultTemplate: input.template } }))
}

async function cellOf(ctx: Ctx, row: PageState): Promise<CellRecord> {
  const find = async () => (await ctx.db.collection('cells').list({ where: { page: row.id }, limit: 1 }))[0] ?? null
  const found = await find()
  if (found) return found
  const r = await ctx.db.collection('pages').get(row.id)
  try {
    return await ctx.db.collection('cells').insert({ page: row.id, database: row.parent!, title: row.title, icon: row.icon, status: row.status, position: r?.position ?? 0 })
  } catch (err) {
    const raced = isConflict(err) ? await find() : null
    if (!raced) throw err
    return raced
  }
}

export async function relationsOf(ctx: Ctx, row: PageState): Promise<RelationRecord> {
  const find = async () => (await ctx.db.collection('relationCells').list({ where: { page: row.id }, limit: 1 }))[0] ?? null
  const found = await find()
  if (found) return found
  try {
    return await ctx.db.collection('relationCells').insert({ page: row.id, database: row.parent! })
  } catch (err) {
    const raced = isConflict(err) ? await find() : null
    if (!raced) throw err
    return raced
  }
}

type Written = { cells: Record<string, unknown>; relations: Record<string, unknown>; owners: Map<string, string> }

const emptyWrite = (): Written => ({ cells: {}, relations: {}, owners: new Map() })

function sortWrite(into: Written, prop: DatabaseProperty, patch: Record<string, unknown>): void {
  for (const [slot, value] of Object.entries(patch)) {
    if (collectionOf(slot) === 'relationCells') into.relations[slot] = value
    else into.cells[slot] = value
    into.owners.set(slot, prop.id)
  }
}

async function keepOwned(ctx: Ctx, database: string, row: string, owners: Map<string, string>): Promise<DatabaseSchema> {
  const { schema } = await databaseById(ctx, database)
  const stray: Record<RowCollection, Record<string, null>> = { cells: {}, relationCells: {} }
  for (const [slot, owner] of owners) {
    const base = slot.replace(/^(dateEnd|time)/, 'date')
    const prop = schema.properties.find((p) => p.id === owner)
    if (!prop || prop.slot !== base || (schema.clearing ?? []).includes(base)) stray[collectionOf(slot)][slot] = null
  }
  for (const collection of ['cells', 'relationCells'] as const) {
    if (!Object.keys(stray[collection]).length) continue
    const [r] = await ctx.db.collection(collection).list({ where: { page: row }, limit: 1 })
    if (r) await ctx.db.collection(collection).update(r.id, stray[collection] as never)
  }
  return schema
}

export async function rowById(ctx: Ctx, id: string): Promise<PageState> {
  const row = await pageById(ctx, id)
  if (!row || row.kind !== 'row' || !row.parent) throw notFound('Row')
  return row
}

async function valueFor(ctx: Ctx, prop: DatabaseProperty, value: unknown, end: unknown): Promise<Record<string, unknown>> {
  if (isComputed(prop) || prop.type === 'uniqueId') throw invalid(`${prop.name} is worked out, not written`, [prop.id])
  if (prop.type === 'files') throw invalid(`${prop.name} takes files one at a time`, [prop.id])
  if (prop.type === 'button' || prop.type === 'verification') throw invalid(`${prop.name} is pressed or verified, not written`, [prop.id])
  const set = (v: unknown) => ({ [prop.slot]: v })
  if (value === null || value === undefined || value === '') return prop.type === 'date' ? Object.fromEntries(dateSlots(prop.slot).map((s) => [s, null])) : set(prop.type === 'checkbox' ? false : null)
  switch (prop.type) {
    case 'text': {
      if (typeof value !== 'string') throw invalid(`${prop.name} takes text`, [prop.id])
      return set(value.slice(0, 2_000))
    }
    case 'url': {
      if (typeof value !== 'string' || !/^https?:\/\/[^\s]+$/i.test(value.trim())) throw invalid(`${prop.name} takes a web address starting with http:// or https://`, [prop.id])
      return set(value.trim().slice(0, 2_000))
    }
    case 'email': {
      if (typeof value !== 'string' || value.trim().length > 254 || !EMAIL.test(value.trim())) throw invalid(`${prop.name} takes an email address`, [prop.id])
      return set(value.trim())
    }
    case 'phone': {
      if (typeof value !== 'string' || !PHONE.test(value.trim()) || value.replace(/\D/g, '').length < 3) throw invalid(`${prop.name} takes a phone number`, [prop.id])
      return set(value.trim())
    }
    case 'place': {
      const text = placeText(value)
      if (text === null) throw invalid(`${prop.name} takes an address, with or without its coordinates`, [prop.id])
      return set(text)
    }
    case 'number': {
      const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
      if (!Number.isFinite(n)) throw invalid(`${prop.name} takes a number`, [prop.id])
      return set(n)
    }
    case 'checkbox': {
      if (typeof value !== 'boolean') throw invalid(`${prop.name} is checked or not`, [prop.id])
      return set(value)
    }
    case 'date': {
      const start = dateTime(value)
      if (!start) throw invalid(`${prop.name} takes a date`, [prop.id])
      const until = end === undefined || end === null || end === '' ? null : dateTime(end)
      if (until === undefined || (until && `${until.day}T${until.time ?? ''}` < `${start.day}T${start.time ?? ''}`)) throw invalid(`${prop.name} ends on or after it starts`, [prop.id])
      const timed = prop.settings?.includeTime === true
      return { [prop.slot]: start.day, [endSlot(prop.slot)]: until?.day ?? null, [timeSlot(prop.slot)]: timed && (start.time || until?.time) ? `${start.time ?? ''}|${until?.time ?? ''}` : null }
    }
    case 'select':
    case 'status': {
      if (typeof value !== 'string' || !(prop.options ?? []).some((o) => o.id === value)) throw invalid(`${prop.name} has no such option`, [prop.id])
      return set(value)
    }
    case 'multi': {
      const ids = Array.isArray(value) ? [...new Set(value)] : null
      if (!ids || ids.some((v) => typeof v !== 'string' || !(prop.options ?? []).some((o) => o.id === v))) throw invalid(`${prop.name} has no such option`, [prop.id])
      return set(ids.length ? `|${ids.join('|')}|` : null)
    }
    case 'person': {
      const ids = Array.isArray(value) ? [...new Set(value.map((v) => (v === ME ? ctx.user.id : v)))] : null
      if (!ids || ids.length > PEOPLE_MAX || ids.some((v) => typeof v !== 'string')) throw invalid(`${prop.name} takes up to ${PEOPLE_MAX} people`, [prop.id])
      limitedPeople(prop, ids)
      for (const id of ids as string[]) if (!(await ctx.people.get(id))) throw invalid(`${prop.name}: someone is not a member of the workspace`, [prop.id])
      return set(ids.length ? ids : null)
    }
    case 'relation': {
      const ids = Array.isArray(value) ? [...new Set(value)] : null
      if (!ids || ids.length > RELATIONS_MAX || ids.some((v) => typeof v !== 'string')) throw invalid(`${prop.name} takes up to ${RELATIONS_MAX} pages`, [prop.id])
      limitedPeople(prop, ids)
      for (const id of ids as string[]) {
        const target = await pageById(ctx, id)
        if (!target || target.status !== 'active') throw invalid(`${prop.name}: a row is not there or not yours to read`, [prop.id])
        if (target.kind !== 'row' || target.parent !== prop.relation) throw invalid(`${prop.name} links rows of its database only`, [prop.id])
      }
      return set(ids.length ? ids : null)
    }
  }
  throw invalid(`${prop.name} is worked out, not written`, [prop.id])
}

async function valuesPatch(ctx: Ctx, schema: DatabaseSchema, values: Record<string, unknown>): Promise<Written> {
  const written = emptyWrite()
  for (const [id, value] of Object.entries(values)) {
    if (id.endsWith(':end')) continue
    const prop = property(schema, id)
    requireSettled(schema, prop)
    sortWrite(written, prop, await valueFor(ctx, prop, value, values[`${id}:end`]))
  }
  return written
}

export async function checkValues(ctx: Ctx, schema: DatabaseSchema, values: Record<string, unknown>): Promise<void> {
  await valuesPatch(ctx, schema, values)
}

export async function setCell(ctx: Ctx, input: { row: string; property: string; value: unknown; end?: unknown }): Promise<RowValues> {
  const row = await rowById(ctx, input.row)
  if (row.status !== 'active') throw refused('page_archived', 'The row is deleted')
  await requireChange(ctx, row)
  requireUnlocked(row)
  const { page: db, schema } = await databaseById(ctx, row.parent!)
  if (db.status !== 'active') throw refused('page_archived', 'The database is deleted')
  requireUnlocked(db)
  const prop = property(schema, input.property)
  requireSettled(schema, prop)
  await requireSoundLinks(ctx, schema, db.id, row.id, { [prop.id]: input.value })
  const written = emptyWrite()
  sortWrite(written, prop, await valueFor(ctx, prop, input.value, input.end))
  const held = Object.keys(written.relations).length ? await relationsOf(ctx, row) : null
  const pairs = held ? await pairPlan(ctx, db.id, schema, held as unknown as Record<string, unknown>, written.relations) : []
  const editor = editorOf(ctx)
  const was = await cellOf(ctx, row)
  if (Object.keys(written.cells).length || editor) await ctx.db.collection('cells').update(was.id, { ...written.cells, ...(editor ? { editedBy: editor } : {}) } as never)
  if (held) await ctx.db.collection('relationCells').update(held.id, written.relations as never)
  await keepPairs(ctx, row.id, pairs)
  const now = await keepOwned(ctx, db.id, row.id, written.owners)
  const [cell] = await ctx.db.collection('cells').list({ where: { page: row.id }, limit: 1 })
  const [rel] = await ctx.db.collection('relationCells').list({ where: { page: row.id }, limit: 1 })
  const after = valuesOf(now, cell ?? null, rel ?? null)
  await afterValues(ctx, now, row, valuesOf(now, was), after)
  return (await withComputed(ctx, now, [{ id: row.id, title: row.title, values: after }]))[0]!.values
}

export async function setCells(ctx: Ctx, input: { row: string; values: Record<string, unknown> }, computed = true): Promise<RowValues> {
  const row = await rowById(ctx, input.row)
  if (row.status !== 'active') throw refused('page_archived', 'The row is deleted')
  await requireChange(ctx, row)
  requireUnlocked(row)
  const { page: db, schema } = await databaseById(ctx, row.parent!)
  if (db.status !== 'active') throw refused('page_archived', 'The database is deleted')
  requireUnlocked(db)
  await requireSoundLinks(ctx, schema, db.id, row.id, input.values)
  const written = await valuesPatch(ctx, schema, input.values)
  const held = Object.keys(written.relations).length ? await relationsOf(ctx, row) : null
  const pairs = held ? await pairPlan(ctx, db.id, schema, held as unknown as Record<string, unknown>, written.relations) : []
  const editor = editorOf(ctx)
  const was = await cellOf(ctx, row)
  if (Object.keys(written.cells).length || editor) await ctx.db.collection('cells').update(was.id, { ...written.cells, ...(editor ? { editedBy: editor } : {}) } as never)
  if (held) await ctx.db.collection('relationCells').update(held.id, written.relations as never)
  await keepPairs(ctx, row.id, pairs)
  const now = await keepOwned(ctx, db.id, row.id, written.owners)
  const [cell] = await ctx.db.collection('cells').list({ where: { page: row.id }, limit: 1 })
  const [rel] = await ctx.db.collection('relationCells').list({ where: { page: row.id }, limit: 1 })
  const after = valuesOf(now, cell ?? null, rel ?? null)
  await afterValues(ctx, now, row, valuesOf(now, was), after)
  if (!computed) return after
  return (await withComputed(ctx, now, [{ id: row.id, title: row.title, values: after }]))[0]!.values
}

const LINK_SEEN_MAX = 500
const SHIFT_MAX = 100

function linking(schema: DatabaseSchema, database: string, setting: { on: boolean; property: string } | undefined): DatabaseProperty | null {
  if (!setting?.on) return null
  const prop = schema.properties.find((p) => p.id === setting.property)
  return prop?.type === 'relation' && prop.relation === database ? prop : null
}

async function linkProperty(ctx: Ctx, database: string, schema: DatabaseSchema, kept: string | undefined, name: string): Promise<string> {
  const known = kept ? schema.properties.find((p) => p.id === kept && p.type === 'relation' && p.relation === database) : undefined
  if (known) return known.id
  const base = name.trim().slice(0, 90)
  const taken = new Set(schema.properties.map((p) => p.name.toLowerCase()))
  let free = base
  for (let i = 2; taken.has(free.toLowerCase()) || free.toLowerCase() === 'title'; i++) free = `${base} ${i}`
  return (await addProperty(ctx, { database, name: free, type: 'relation', relation: database })).id
}

export async function setSubItems(ctx: Ctx, input: { database: string; on: boolean; display?: SubItems['display'] | null; name?: string | null }): Promise<SubItems | null> {
  const { page, schema } = await changeableDatabase(ctx, input.database)
  const made = input.on ? await linkProperty(ctx, page.id, schema, schema.subItems?.property, input.name || 'Parent item') : null
  return withSchema(ctx, page.id, ({ schema }) => {
    const property = made ?? schema.subItems?.property
    if (!property) return { schema, result: null }
    const next: SubItems = { on: input.on, property, display: input.display ?? schema.subItems?.display ?? 'nested' }
    return { schema: { ...schema, subItems: next }, result: next }
  })
}

export async function setDependencies(ctx: Ctx, input: { database: string; on: boolean; shift?: Dependencies['shift'] | null; name?: string | null; weekends?: boolean | null }): Promise<Dependencies | null> {
  const { page, schema } = await changeableDatabase(ctx, input.database)
  const made = input.on ? await linkProperty(ctx, page.id, schema, schema.dependencies?.property, input.name || 'Blocked by') : null
  return withSchema(ctx, page.id, ({ schema }) => {
    const property = made ?? schema.dependencies?.property
    if (!property) return { schema, result: null }
    const weekends = input.weekends ?? schema.dependencies?.weekends ?? false
    const next: Dependencies = { on: input.on, property, shift: input.shift ?? schema.dependencies?.shift ?? 'overlap', ...(weekends ? { weekends } : {}) }
    return { schema: { ...schema, dependencies: next }, result: next }
  })
}

const linkIds = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

async function reaches(ctx: Ctx, database: string, slot: string, from: string[], target: string): Promise<boolean> {
  const seen = new Set(from)
  let wave = [...seen]
  while (wave.length && seen.size <= LINK_SEEN_MAX) {
    const next: string[] = []
    for (let i = 0; i < wave.length; i += IN_MAX) {
      for (const r of await ctx.db.collection('relationCells').list({ where: { database, page: { in: wave.slice(i, i + IN_MAX) } } as never, limit: IN_MAX })) {
        for (const id of linkIds((r as Record<string, unknown>)[slot])) {
          if (id === target) return true
          if (!seen.has(id)) {
            seen.add(id)
            next.push(id)
          }
        }
      }
    }
    wave = next
  }
  return false
}

async function requireSoundLinks(ctx: Ctx, schema: DatabaseSchema, database: string, row: string | null, values: Record<string, unknown>): Promise<void> {
  const parent = linking(schema, database, schema.subItems)
  const blockedBy = linking(schema, database, schema.dependencies)
  for (const prop of [parent, blockedBy]) {
    if (!prop || !(prop.id in values)) continue
    const ids = [...new Set(linkIds(values[prop.id]))]
    if (prop === parent && ids.length > 1) throw invalid(`${prop.name} takes one row`, [prop.id])
    if (!row || !ids.length) continue
    if (ids.includes(row)) throw invalid(`${prop.name} cannot name the row itself`, [prop.id])
    if (await reaches(ctx, database, prop.slot, ids, row)) throw invalid(`${prop.name} would go round in a circle`, [prop.id])
  }
}

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

type Span = { start: string; end: string }

function spanOf(values: RowValues, start: DatabaseProperty, end: DatabaseProperty | null): Span | null {
  const s = values[start.id] as { start: string; end: string | null } | null
  if (!s || typeof s !== 'object' || typeof s.start !== 'string') return null
  const e = end ? ((values[end.id] as { start: string } | null)?.start ?? null) : s.end
  return { start: s.start, end: e && e >= s.start ? e : s.start }
}

async function storedValues(ctx: Ctx, schema: DatabaseSchema, page: string): Promise<RowValues> {
  const [cell] = await ctx.db.collection('cells').list({ where: { page }, limit: 1 })
  return valuesOf(schema, cell ?? null)
}

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()

export function offWeekend(date: string, days: number): number {
  let n = days
  for (let i = 0; i < 2 && (weekday(addDays(date, n)) === 0 || weekday(addDays(date, n)) === 6); i++) n += days < 0 ? -1 : 1
  return n
}

type Timed = { db: PageState; schema: DatabaseSchema; start: DatabaseProperty; end: DatabaseProperty | null; blockedBy: DatabaseProperty }

async function timedRow(ctx: Ctx, rowId: string, viewId: string): Promise<Timed | null> {
  const row = await rowById(ctx, rowId)
  const { page: db, schema } = await databaseById(ctx, row.parent!)
  const blockedBy = linking(schema, db.id, schema.dependencies)
  if (!blockedBy || !schema.dependencies || schema.dependencies.shift === 'none') return null
  const view = await viewById(ctx, viewId)
  if (view.database !== db.id || view.type !== 'timeline') return null
  const start = schema.properties.find((p) => p.id === view.dateBy && p.type === 'date')
  if (!start) return null
  return { db, schema, start, end: schema.properties.find((p) => p.id === view.endBy && p.type === 'date') ?? null, blockedBy }
}

export async function spanBefore(ctx: Ctx, input: { row: string; view: string }): Promise<Span | null> {
  const timed = await timedRow(ctx, input.row, input.view)
  return timed ? spanOf(await storedValues(ctx, timed.schema, input.row), timed.start, timed.end) : null
}

export async function shiftDependents(ctx: Ctx, input: { row: string; view: string; before?: Span | null }): Promise<string[]> {
  const row = await rowById(ctx, input.row)
  const timed = await timedRow(ctx, input.row, input.view)
  if (!timed) return []
  const { db, schema, start, end, blockedBy } = timed
  const keep = schema.dependencies?.shift === 'keep'
  const weekends = schema.dependencies?.weekends === true
  const moved = input.before ? spanOf(await storedValues(ctx, schema, row.id), start, end) : null
  const delta = keep && input.before && moved ? dayDiff(input.before.start, moved.start) : 0
  if (keep && !delta) return []
  const shifted: string[] = []
  const queue = [row.id]
  const seen = new Set(queue)
  while (queue.length && shifted.length < SHIFT_MAX) {
    const id = queue.shift()!
    const blocker = spanOf(await storedValues(ctx, schema, id), start, end)
    if (!blocker) continue
    const dependents = await ctx.db.collection('relationCells').list({ where: { database: db.id, [blockedBy.slot]: id } as never, limit: RELATIONS_MAX })
    for (const d of dependents) {
      if (seen.has(d.page) || shifted.length >= SHIFT_MAX) continue
      seen.add(d.page)
      const values = await storedValues(ctx, schema, d.page)
      const span = spanOf(values, start, end)
      if (!span || (!keep && span.start > blocker.end)) continue
      const wanted = keep ? delta : dayDiff(span.start, blocker.end) + 1
      const days = weekends ? offWeekend(span.start, wanted) : wanted
      const endDays = weekends ? offWeekend(span.end, days) : days
      const patch: Record<string, unknown> = {}
      for (const p of end ? [start, end] : [start]) {
        const v = values[p.id] as { start: string; end: string | null } | null
        if (!v) continue
        patch[p.id] = addDays(v.start, p === end ? endDays : days)
        patch[`${p.id}:end`] = v.end ? addDays(v.end, endDays) : null
      }
      try {
        await setCells(ctx, { row: d.page, values: patch }, false)
      } catch (err) {
        if (err instanceof OpenBaseError && err.status < 500) continue
        throw err
      }
      shifted.push(d.page)
      queue.push(d.page)
    }
  }
  return shifted
}

export type CellFile = { id: string; file: FileRef | null; link: CellLink | null }
export type CellValue = string | number | boolean | string[] | CellFile[] | Verification | { start: string; end: string | null; time?: string; endTime?: string } | CellError | null
export type RowValues = Record<string, CellValue>

function lastEdit(cell: CellRecord | null, relations: RelationRecord | null): string | null {
  const times = [cell?.updatedAt, relations?.updatedAt].filter((t): t is string => typeof t === 'string')
  return times.length ? times.reduce((a, b) => (a > b ? a : b)) : null
}

export function valuesOf(schema: DatabaseSchema, cell: CellRecord | null, relations: RelationRecord | null = null): RowValues {
  const raw = { ...(cell ?? {}), ...(relations ?? {}) } as Record<string, unknown>
  const out: RowValues = {}
  for (const p of schema.properties) {
    if (isComputed(p)) {
      out[p.id] = p.type === 'created' ? (cell?.createdAt ?? null) : p.type === 'createdBy' ? (cell?.createdBy ?? null) : p.type === 'edited' ? lastEdit(cell, relations) : p.type === 'editedBy' ? (cell?.editedBy ?? cell?.createdBy ?? null) : null
      continue
    }
    if (p.type === 'uniqueId') {
      out[p.id] = typeof cell?.seq === 'string' && /^\d+$/.test(cell.seq) ? Number(cell.seq) : null
      continue
    }
    if (p.type === 'button' || p.type === 'verification') {
      out[p.id] = null
      continue
    }
    if (p.type === 'files') {
      out[p.id] = []
      continue
    }
    const v = raw[p.slot]
    const known = (id: unknown) => (p.options ?? []).some((o) => o.id === id)
    if (p.type === 'multi') out[p.id] = typeof v === 'string' ? v.split('|').filter((id) => id && known(id)) : []
    else if (singleChoice(p.type)) out[p.id] = known(v) ? (v as string) : null
    else if (p.type === 'person' || p.type === 'relation') out[p.id] = Array.isArray(v) ? (v as string[]) : []
    else if (p.type === 'checkbox') out[p.id] = v === true
    else if (p.type === 'date') out[p.id] = typeof v === 'string' ? dateValue(v, raw[endSlot(p.slot)], p.settings?.includeTime ? raw[timeSlot(p.slot)] : null) : null
    else out[p.id] = (v as CellValue) ?? null
  }
  return out
}

type Targets = Map<string, Promise<RecordOf<typeof pages> | null>>

function targetOf(ctx: Ctx, targets: Targets, id: string): Promise<RecordOf<typeof pages> | null> {
  const known = targets.get(id)
  if (known) return known
  const read = ctx.db.collection('pages').get(id)
  targets.set(id, read)
  return read
}

async function loadLinked(ctx: Ctx, schema: DatabaseSchema, rows: { values: Record<string, unknown> }[], targets: Targets): Promise<Map<string, Linked>> {
  const reads = formulaReads(schema)
  const relations = [...new Set([...schema.properties.filter((p) => p.type === 'rollup' && p.rollup).map((p) => p.rollup!.relation), ...schema.properties.filter((p) => p.type === 'relation' && reads.has(p.id)).map((p) => p.id)])]
  const loaded = await Promise.all(
    relations.map(async (id): Promise<[string, Linked] | null> => {
      const rel = schema.properties.find((p) => p.id === id && p.type === 'relation')
      if (!rel?.relation) return null
      const target = await targetOf(ctx, targets, rel.relation)
      if (!target || target.kind !== 'database' || target.status !== 'active') return [id, null]
      const targetSchema = schemaOf(target)
      const every = [...new Set(rows.flatMap((r) => (Array.isArray(r.values[id]) ? (r.values[id] as string[]) : [])))]
      const ids = every.slice(0, ROLLUP_LINKS)
      const batches: string[][] = []
      for (let i = 0; i < ids.length; i += IN_MAX) batches.push(ids.slice(i, i + IN_MAX))
      const found: CellRecord[] = []
      for (let i = 0; i < batches.length; i += 10) {
        const parts = await Promise.all(batches.slice(i, i + 10).map((batch) => ctx.db.collection('cells').list({ where: { page: { in: batch }, database: target.id, status: 'active', template: null } as never, limit: IN_MAX })))
        found.push(...parts.flat())
      }
      return [id, { schema: targetSchema, rows: new Map(found.map((c) => [c.page, { title: c.title, values: valuesOf(targetSchema, c) }])), unread: new Set(every.slice(ROLLUP_LINKS)) }]
    }),
  )
  return new Map(loaded.filter((l): l is [string, Linked] => l !== null))
}

async function withFiles(ctx: Ctx, schema: DatabaseSchema, rows: { id: string; values: RowValues }[]): Promise<void> {
  const props = schema.properties.filter((p) => p.type === 'files').map((p) => p.id)
  if (!props.length || !rows.length) return
  const byRow = new Map(rows.map((r) => [r.id, r]))
  const ids = [...byRow.keys()]
  const batches: string[][] = []
  for (let i = 0; i < ids.length; i += IN_MAX) batches.push(ids.slice(i, i + IN_MAX))
  const readBatch = async (batch: string[]) => {
    const found: RecordOf<typeof cellFiles>[] = []
    for (let offset = 0; ; offset += ROWS_PAGE) {
      const part = await ctx.db.collection('cellFiles').list({ where: { page: { in: batch }, property: { in: props } } as never, orderBy: { field: 'createdAt', direction: 'asc' }, limit: ROWS_PAGE, offset })
      found.push(...part)
      if (part.length < ROWS_PAGE) return found
    }
  }
  for (let i = 0; i < batches.length; i += 10) {
    for (const f of (await Promise.all(batches.slice(i, i + 10).map(readBatch))).flat().sort(byPlace)) {
      const row = byRow.get(f.page)
      const now = row?.values[f.property]
      if (row && Array.isArray(now)) row.values[f.property] = [...(now as CellFile[]), { id: f.id, file: f.file ?? null, link: f.link ?? null }]
    }
  }
}

async function withVerified(ctx: Ctx, schema: DatabaseSchema, rows: { id: string; values: RowValues }[]): Promise<void> {
  const prop = schema.properties.find((p) => p.type === 'verification')
  if (!prop || !rows.length) return
  const byRow = new Map(rows.map((r) => [r.id, r]))
  const ids = [...byRow.keys()]
  const batches: string[][] = []
  for (let i = 0; i < ids.length; i += IN_MAX) batches.push(ids.slice(i, i + IN_MAX))
  const now = Date.now()
  for (let i = 0; i < batches.length; i += 10) {
    const found = await Promise.all(batches.slice(i, i + 10).map((batch) => ctx.db.collection('verifications').list({ where: { page: { in: batch }, property: prop.id } as never, limit: IN_MAX })))
    for (const v of found.flat()) {
      const row = byRow.get(v.page)
      if (row) row.values[prop.id] = { by: v.by, at: v.at, until: v.until ?? null, expired: v.expired === true || (!!v.until && Date.parse(v.until) <= now) }
    }
  }
}

export async function withComputed<T extends { id: string; title: string; values: RowValues }>(ctx: Ctx, schema: DatabaseSchema, rows: T[], targets: Targets = new Map()): Promise<T[]> {
  const computing = schema.properties.some(isComputed)
  const [, , linked] = await Promise.all([withFiles(ctx, schema, rows), withVerified(ctx, schema, rows), computing ? loadLinked(ctx, schema, rows, targets) : null])
  if (!linked) return rows
  computeRows(schema, rows as unknown as { id: string; title: string; values: Record<string, unknown> }[], linked, new Date(), await formulaNames(ctx, schema, rows, linked))
  return rows
}

async function formulaNames(ctx: Ctx, schema: DatabaseSchema, rows: { values: Record<string, unknown> }[], linked: Map<string, Linked>): Promise<Map<string, string>> {
  const reads = formulaReads(schema)
  const wanted = new Set<string>()
  for (const p of schema.properties) {
    if (!reads.has(p.id)) continue
    if (p.type === 'person') for (const r of rows) for (const id of personIds(r.values[p.id])) wanted.add(id)
    const l = p.type === 'relation' ? linked.get(p.id) : null
    if (l) for (const q of l.schema.properties) if (q.type === 'person') for (const r of l.rows.values()) for (const id of personIds(r.values[q.id])) wanted.add(id)
  }
  const ids = [...wanted]
  const names = new Map<string, string>()
  for (let i = 0; i < ids.length; i += IN_MAX) for (const p of await ctx.people.list({ ids: ids.slice(i, i + IN_MAX) })) names.set(p.id, p.name)
  return names
}

export type LinkingRows = { property: string; rows: { id: string; title: string; icon: string | null }[] }

async function linkingRows(ctx: Ctx, database: string, prop: DatabaseProperty | null, row: string): Promise<LinkingRows | null> {
  if (!prop) return null
  const rels = await ctx.db.collection('relationCells').list({ where: { database, [prop.slot]: row } as never, limit: RELATIONS_MAX })
  const found = rels.length ? await ctx.db.collection('cells').list({ where: { page: { in: rels.map((r) => r.page) }, status: 'active' } as never, orderBy: { field: 'position', direction: 'asc' }, limit: RELATIONS_MAX }) : []
  return { property: prop.id, rows: found.map((c) => ({ id: c.page, title: c.title, icon: c.icon ?? null })) }
}

const CARD_VIEWS: ViewType[] = ['board', 'gallery', 'calendar']
const CARD_SUBS_MAX = 20

async function subRowsOf(ctx: Ctx, database: string, prop: DatabaseProperty, parents: string[]): Promise<Record<string, LinkingRows['rows']>> {
  const out: Record<string, LinkingRows['rows']> = {}
  for (let i = 0; i < parents.length; i += IN_MAX) {
    const chunk = parents.slice(i, i + IN_MAX)
    const rels = await ctx.db.collection('relationCells').list({ where: { database, [prop.slot]: { in: chunk } } as never, limit: IN_MAX * 4 })
    const parentOf = new Map(rels.map((r) => [r.page, linkIds((r as Record<string, unknown>)[prop.slot])[0] ?? '']))
    const children = [...parentOf.keys()]
    for (let j = 0; j < children.length; j += IN_MAX) {
      const found = await ctx.db.collection('cells').list({ where: { page: { in: children.slice(j, j + IN_MAX) }, status: 'active', template: null } as never, orderBy: { field: 'position', direction: 'asc' }, limit: IN_MAX })
      for (const c of found) {
        const parent = parentOf.get(c.page)
        if (!parent || !chunk.includes(parent)) continue
        const list = (out[parent] ??= [])
        if (list.length < CARD_SUBS_MAX) list.push({ id: c.page, title: c.title, icon: c.icon ?? null })
      }
    }
  }
  return out
}

export async function rowOf(ctx: Ctx, id: string): Promise<{ database: { id: string; title: string }; properties: DatabaseProperty[]; layout: PageLayout | null; values: RowValues; subItems: LinkingRows | null; blocking: LinkingRows | null; writable: boolean; myAccess: Record<string, FieldAccessLevel>; empty: boolean; template: boolean; favorite: boolean } | null> {
  const row = await pageById(ctx, id)
  if (!row || row.kind !== 'row' || !row.parent) return null
  const db = await ctx.db.collection('pages').get(row.parent)
  if (!db) return null
  const schema = schemaOf(db)
  const open = row.status === 'active' && db.status === 'active' && !row.locked && !db.locked
  const [may, levels] = await Promise.all([open ? canWrite(ctx, row.id) : false, levelsOf(ctx, policiesOf(db.fieldAccess))])
  const writable = open && may
  const readable = (p: DatabaseProperty | null) => (p && atLeast(levels(p), 'read') ? p : null)
  const [subItems, blocking, values, [cell], favorite] = await Promise.all([
    linkingRows(ctx, db.id, readable(linking(schema, db.id, schema.subItems)), row.id),
    linkingRows(ctx, db.id, readable(linking(schema, db.id, schema.dependencies)), row.id),
    rowValues(ctx, schema, row),
    ctx.db.collection('cells').list({ where: { page: row.id }, limit: 1 }),
    isFavorite(ctx, row.id),
  ])
  const myAccess = Object.fromEntries(schema.properties.map((p) => [p.id, levels(p, (cell ?? {}) as Record<string, unknown>)]))
  return { database: { id: db.id, title: db.title }, properties: schema.properties, layout: schema.pageLayout ?? null, values, subItems, blocking, writable, myAccess, empty: !row.body.trim(), template: row.template === true, favorite }
}

export async function rowValues(ctx: Ctx, schema: DatabaseSchema, row: PageState): Promise<RowValues> {
  const [[cell], [rel]] = await Promise.all([ctx.db.collection('cells').list({ where: { page: row.id }, limit: 1 }), ctx.db.collection('relationCells').list({ where: { page: row.id }, limit: 1 })])
  return (await withComputed(ctx, schema, [{ id: row.id, title: row.title, values: valuesOf(schema, cell ?? null, rel ?? null) }]))[0]!.values
}

async function changeableRow(ctx: Ctx, id: string): Promise<{ row: PageState; db: PageState; schema: DatabaseSchema }> {
  const row = await rowById(ctx, id)
  if (row.status !== 'active') throw refused('page_archived', 'The row is deleted')
  await requireChange(ctx, row)
  requireUnlocked(row)
  const { page: db, schema } = await databaseById(ctx, row.parent!)
  if (db.status !== 'active') throw refused('page_archived', 'The database is deleted')
  requireUnlocked(db)
  return { row, db, schema }
}

async function touchRow(ctx: Ctx, row: PageState): Promise<void> {
  const editor = editorOf(ctx)
  await ctx.db.collection('cells').update((await cellOf(ctx, row)).id, editor ? { editedBy: editor } : {})
}

export async function attachCellFile(ctx: Ctx, input: { row: string; property: string; file: FileRef }): Promise<RowValues> {
  const { row, db, schema } = await changeableRow(ctx, input.row)
  const prop = property(schema, input.property)
  if (prop.type !== 'files') throw invalid(`${prop.name} holds no files`, [prop.id])
  if ((await ctx.db.collection('cellFiles').count({ page: row.id, property: prop.id })) >= FILES_MAX) throw refused('too_many_files', `${prop.name} holds at most ${FILES_MAX} files`)
  await ctx.db.collection('cellFiles').insert({ page: row.id, database: db.id, property: prop.id, file: input.file })
  await touchRow(ctx, row)
  return rowValues(ctx, schema, row)
}

export async function attachCellLink(ctx: Ctx, input: { row: string; property: string; link: CellLink }): Promise<RowValues> {
  const { row, db, schema } = await changeableRow(ctx, input.row)
  const prop = property(schema, input.property)
  if (prop.type !== 'files') throw invalid(`${prop.name} holds no files`, [prop.id])
  if ((await ctx.db.collection('cellFiles').count({ page: row.id, property: prop.id })) >= FILES_MAX) throw refused('too_many_files', `${prop.name} holds at most ${FILES_MAX} files`)
  await ctx.db.collection('cellFiles').insert({ page: row.id, database: db.id, property: prop.id, link: input.link })
  await touchRow(ctx, row)
  return rowValues(ctx, schema, row)
}

export async function removeCellFile(ctx: Ctx, input: { id: string }): Promise<RowValues> {
  const held = await ctx.db.collection('cellFiles').get(input.id)
  if (!held) throw notFound('File')
  const { row, schema } = await changeableRow(ctx, held.page)
  await ctx.db.collection('cellFiles').delete(held.id)
  await touchRow(ctx, row)
  return rowValues(ctx, schema, row)
}

const filePlace = (f: { position?: number | null; createdAt: string }) => [typeof f.position === 'number' ? f.position : Number.MAX_SAFE_INTEGER, f.createdAt] as const
const byPlace = (a: { position?: number | null; createdAt: string; id: string }, b: { position?: number | null; createdAt: string; id: string }) => {
  const [pa, ca] = filePlace(a)
  const [pb, cb] = filePlace(b)
  return pa - pb || ca.localeCompare(cb) || a.id.localeCompare(b.id)
}

export async function moveCellFile(ctx: Ctx, input: { id: string; before?: string | null }): Promise<RowValues> {
  const held = await ctx.db.collection('cellFiles').get(input.id)
  if (!held) throw notFound('File')
  const { row, schema } = await changeableRow(ctx, held.page)
  const all = (await ctx.db.collection('cellFiles').list({ where: { page: row.id, property: held.property }, limit: FILES_MAX * 2 })).sort(byPlace)
  if (input.before && !all.some((f) => f.id === input.before)) throw invalid('The file to move before is not in the same property of the row', ['before'])
  const rest = all.filter((f) => f.id !== held.id)
  const at = input.before ? rest.findIndex((f) => f.id === input.before) : rest.length
  const order = [...rest.slice(0, at), held, ...rest.slice(at)]
  await Promise.all(order.map((f, i) => (f.position === i ? null : ctx.db.collection('cellFiles').update(f.id, { position: i }))))
  await touchRow(ctx, row)
  return rowValues(ctx, schema, row)
}

const verifyKey = (row: string, property: string) => `verify:${row}:${property}`

function verificationProperty(schema: DatabaseSchema, id: string): DatabaseProperty {
  const prop = property(schema, id)
  if (prop.type !== 'verification') throw invalid(`${prop.name} is not a verification`, [prop.id])
  return prop
}

export async function verifyRow(ctx: Ctx, input: { row: string; property: string; until?: string | null }): Promise<RowValues> {
  const { row, db, schema } = await changeableRow(ctx, input.row)
  const prop = verificationProperty(schema, input.property)
  const by = editorOf(ctx)
  if (!by) throw forbidden('Only a person verifies a row')
  const until = input.until ? Date.parse(input.until) : null
  if (until !== null && (!Number.isFinite(until) || until <= Date.now() || until > Date.now() + VERIFIED_DAYS_MAX * DAY_MS)) throw invalid(`A row is verified until a time within the next ${VERIFIED_DAYS_MAX} days`, ['until'])
  const fields = { by, at: new Date().toISOString(), until: until === null ? null : new Date(until).toISOString(), expired: false }
  const col = ctx.db.collection('verifications')
  const find = async () => (await col.list({ where: { page: row.id, property: prop.id }, limit: 1 }))[0] ?? null
  const held = await find()
  let saved = held ? await col.update(held.id, fields) : null
  if (!saved) {
    try {
      saved = await col.insert({ page: row.id, database: db.id, property: prop.id, ...fields })
    } catch (err) {
      const raced = isConflict(err) ? await find() : null
      if (!raced) throw err
      saved = await col.update(raced.id, fields)
    }
  }
  if (fields.until) await ctx.timers.set({ trigger: 'expireVerification', key: verifyKey(row.id, prop.id), at: fields.until, data: { verification: saved.id, until: fields.until } })
  else await ctx.timers.cancel({ trigger: 'expireVerification', key: verifyKey(row.id, prop.id) })
  await touchRow(ctx, row)
  return rowValues(ctx, schema, row)
}

export async function unverifyRow(ctx: Ctx, input: { row: string; property: string }): Promise<RowValues> {
  const { row, schema } = await changeableRow(ctx, input.row)
  const prop = verificationProperty(schema, input.property)
  const col = ctx.db.collection('verifications')
  for (const v of await col.list({ where: { page: row.id, property: prop.id }, limit: 5 })) await col.delete(v.id)
  await ctx.timers.cancel({ trigger: 'expireVerification', key: verifyKey(row.id, prop.id) })
  await touchRow(ctx, row)
  return rowValues(ctx, schema, row)
}

export async function expireVerification(ctx: Ctx, work: { verification: string; until: string }): Promise<boolean> {
  const col = ctx.db.collection('verifications')
  const held = await col.get(work.verification)
  if (!held || held.expired || !held.until || Date.parse(held.until) !== Date.parse(work.until)) return false
  await col.update(held.id, { expired: true })
  const row = await pageById(ctx, held.page)
  if (!row || row.status !== 'active') return true
  const title = row.title || 'Untitled'
  await ctx.notify({
    to: [held.by],
    record: { collection: 'pages', id: row.id },
    title: `Verification expired: ${title}`.slice(0, 200),
    path: `/pages/${row.id}`,
    key: `verified:${held.id}:${work.until}`,
    group: `page:${row.id}`,
    translations: {
      de: { title: `Verifizierung abgelaufen: ${title}`.slice(0, 200) },
      nb: { title: `Verifiseringen er utløpt: ${title}`.slice(0, 200) },
      pl: { title: `Weryfikacja wygasła: ${title}`.slice(0, 200) },
    },
  })
  return true
}

const COMPUTED_OPS: FilterOp[] = ['is', 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith', 'empty', 'filled', 'gt', 'gte', 'lt', 'lte', 'before', 'after', 'between']
const WORDS: FilterOp[] = ['contains', 'notContains', 'startsWith', 'endsWith']
const SEARCHED: PropertyType[] = ['text', 'url', 'email', 'phone', 'place', 'select', 'status', 'multi', 'number']
const LOAD_LIMITS = [10, 25, 50, 100]
const LIMITED: ViewType[] = ['table', 'list', 'gallery']
const IN_MEMORY: FilterOp[] = ['isNot', 'notContains', 'startsWith', 'endsWith', 'hasNot']

const isDay = (v: unknown): v is string => typeof v === 'string' && DATE.test(v)
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d))?$/

function dateTime(raw: unknown): { day: string; time: string | null } | undefined {
  const m = typeof raw === 'string' ? DATE_TIME.exec(raw.trim()) : null
  return m && !Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`)) ? { day: m[1]!, time: m[2] ?? null } : undefined
}

function dateValue(start: string, end: unknown, times: unknown): CellValue {
  const [time, endTime] = typeof times === 'string' ? times.split('|') : []
  const at = time && TIME.test(time) ? time : null
  const endAt = endTime && TIME.test(endTime) ? endTime : null
  return { start, end: typeof end === 'string' ? end : null, ...(at ? { time: at } : {}), ...(endAt && typeof end === 'string' ? { endTime: endAt } : {}) }
}
const isSpan = (v: unknown): v is [string, string] => Array.isArray(v) && v.length === 2 && isDay(v[0]) && isDay(v[1]) && v[0] <= v[1]

function checkComputedFilter(prop: DatabaseProperty, f: ViewFilter): void {
  const v = f.value
  const fits = COMPUTED_OPS.includes(f.op) && (f.op === 'empty' || f.op === 'filled' || (f.op === 'between' ? isSpan(v) : WORDS.includes(f.op) ? typeof v === 'string' && !!v : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'))
  if (!fits) throw invalid(`The filter on ${prop.name} does not fit its type`, [prop.id])
}

export type Scope = { zone: string | null; me: string | null; today: string; page?: string | null }
export const THIS_PAGE = '@thisPage'
export const DATE_TOKENS = ['@today', '@tomorrow', '@yesterday', '@weekAgo', '@weekAhead', '@monthAgo', '@monthAhead'] as const
const WITHIN = /^(?:(past|next):(\d{1,3}):(day|week|month|year)|this:(week|month|year))$/
const CHECK: Scope = { zone: null, me: 'me', today: '2000-01-01', page: 'page' }

const addMonths = (date: string, months: number) => {
  const d = new Date(`${date}T00:00:00Z`)
  const day = d.getUTCDate()
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, last))).toISOString().slice(0, 10)
}

function tokenDay(token: string, today: string): string | null {
  switch (token) {
    case '@today':
      return today
    case '@tomorrow':
      return addDays(today, 1)
    case '@yesterday':
      return addDays(today, -1)
    case '@weekAgo':
      return addDays(today, -7)
    case '@weekAhead':
      return addDays(today, 7)
    case '@monthAgo':
      return addMonths(today, -1)
    case '@monthAhead':
      return addMonths(today, 1)
  }
  return null
}

function withinSpan(spec: string, today: string): [string, string] | null {
  const m = WITHIN.exec(spec)
  if (!m) return null
  if (m[4]) {
    if (m[4] === 'week') {
      const from = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7))
      return [from, addDays(from, 6)]
    }
    if (m[4] === 'month') {
      const from = `${today.slice(0, 7)}-01`
      return [from, addDays(addMonths(from, 1), -1)]
    }
    return [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`]
  }
  const n = Number(m[2])
  if (n < 1 || n > 365) return null
  const sign = m[1] === 'past' ? -1 : 1
  const unit = m[3]
  const other = unit === 'day' ? addDays(today, sign * n) : unit === 'week' ? addDays(today, sign * n * 7) : addMonths(today, sign * n * (unit === 'year' ? 12 : 1))
  return sign < 0 ? [other, today] : [today, other]
}

function resolveValue(v: ViewFilter['value'], scope: Scope): ViewFilter['value'] {
  if (v === ME) return scope.me ?? ME
  if (v === THIS_PAGE) return scope.page ?? THIS_PAGE
  if (Array.isArray(v) && v.includes(THIS_PAGE)) return resolveValue(v.map((x) => (x === THIS_PAGE ? (scope.page ?? THIS_PAGE) : x)), { ...scope, page: null })
  if (typeof v === 'string') return v.startsWith('@') ? (tokenDay(v, scope.today) ?? v) : v
  if (Array.isArray(v)) return v.map((x) => (x === ME ? (scope.me ?? ME) : x.startsWith('@') ? (tokenDay(x, scope.today) ?? x) : x))
  return v ?? null
}

export function resolveFilter(f: ViewFilter, scope: Scope): ViewFilter {
  if (f.op === 'within') {
    const span = typeof f.value === 'string' ? withinSpan(f.value, scope.today) : null
    return span ? { property: f.property, op: 'between', value: span } : f
  }
  return { property: f.property, op: f.op, value: resolveValue(f.value ?? null, scope), ...(f.each ? { each: f.each } : {}) }
}

export function scopeOf(zone: string | null, me: string | null, today?: string | null): Scope {
  return { zone, me, today: isDay(today) ? today : dayIn(new Date().toISOString(), zone) }
}

function groupIds(prop: DatabaseProperty, group: StatusGroup): string[] {
  const ids = (prop.options ?? []).filter((o) => (o.group ?? 'todo') === group).map((o) => o.id)
  return ids.length ? ids : [NO_VALUE]
}

function conditionFor(prop: DatabaseProperty, f: ViewFilter): Where {
  const slot = fieldOf(prop)
  const v = f.value
  const bad = () => invalid(`The filter on ${prop.name} does not fit its type`, [prop.id])
  if (prop.type === 'files') {
    if (f.op === 'empty' || f.op === 'filled') return {}
    throw bad()
  }
  if (prop.type === 'verification') {
    if (f.op === 'is' && VERIFIED_STATES.includes(v as VerifiedState)) return {}
    throw bad()
  }
  if (prop.type === 'button') throw bad()
  if (f.op === 'empty') return prop.type === 'checkbox' ? { [slot]: { in: [false, null] } } : { [slot]: { empty: true } }
  if (f.op === 'filled') return prop.type === 'checkbox' ? { [slot]: true } : { [slot]: { empty: false } }
  const list = (vals: unknown[]) => {
    if (!vals.length || vals.length > 50 || vals.some((x) => typeof x !== 'string' || !x)) throw bad()
    return vals as string[]
  }
  switch (prop.type) {
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
    case 'place':
      if (typeof v !== 'string' || !v) break
      if (f.op === 'is') return { [slot]: v }
      if (f.op === 'contains') return { [slot]: { contains: v } }
      if (f.op === 'isNot' || f.op === 'notContains' || f.op === 'startsWith' || f.op === 'endsWith') return {}
      break
    case 'uniqueId':
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) break
      if (f.op === 'is') return { [slot]: seqOf(v) }
      if (f.op === 'isNot') return {}
      if (f.op === 'gt' || f.op === 'gte' || f.op === 'lt' || f.op === 'lte') return { [slot]: { [f.op]: seqOf(v) } }
      break
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v)) break
      if (f.op === 'is') return { [slot]: v }
      if (f.op === 'isNot') return {}
      if (f.op === 'gt' || f.op === 'gte' || f.op === 'lt' || f.op === 'lte') return { [slot]: { [f.op]: v } }
      break
    case 'date':
      if (f.op === 'between' && isSpan(v)) return { [slot]: { gte: v[0], lte: v[1] } }
      if (typeof v !== 'string' || !DATE.test(v)) break
      if (f.op === 'is') return { [slot]: v }
      if (f.op === 'before') return { [slot]: { lt: v } }
      if (f.op === 'after') return { [slot]: { gt: v } }
      if (f.op === 'gte' || f.op === 'lte') return { [slot]: { [f.op]: v } }
      break
    case 'checkbox':
      if (f.op !== 'is' || typeof v !== 'boolean') break
      return v ? { [slot]: true } : { [slot]: { in: [false, null] } }
    case 'select':
    case 'status':
      if (f.op === 'group' && prop.type === 'status' && isGroup(v)) return { [slot]: { in: groupIds(prop, v) } }
      if (f.op === 'isNot' && (Array.isArray(v) ? list(v) : typeof v === 'string' && v)) return {}
      if (f.op !== 'is') break
      if (Array.isArray(v)) return { [slot]: { in: list(v) } }
      if (typeof v === 'string' && v) return { [slot]: v }
      break
    case 'multi': {
      if (f.op !== 'has' && f.op !== 'hasNot') break
      const ids = typeof v === 'string' ? list([v]) : Array.isArray(v) ? list(v) : null
      if (!ids || ids.length > OR_MAX) break
      if (f.op === 'hasNot') return {}
      return ids.length === 1 ? { [slot]: { contains: `|${ids[0]}|` } } : { or: ids.map((o) => ({ [slot]: { contains: `|${o}|` } })) }
    }
    case 'formula':
    case 'rollup':
    case 'created':
    case 'edited':
    case 'createdBy':
    case 'editedBy':
      checkComputedFilter(prop, f)
      return {}
    case 'person':
    case 'relation':
      if (f.op === 'hasNot' && ((typeof v === 'string' && v) || (Array.isArray(v) && list(v)))) return {}
      if (f.op !== 'is' && f.op !== 'has') break
      if (typeof v === 'string' && v) return { [slot]: v }
      if (Array.isArray(v)) return { [slot]: { in: list(v) } }
      break
  }
  throw bad()
}

const isPlainCondition = (c: unknown): c is Record<string, unknown> => !!c && typeof c === 'object' && !Array.isArray(c)

function mergeInto(where: Where, cond: Where): boolean {
  if ('or' in cond) {
    if ('or' in where) return false
    where.or = cond.or
    return true
  }
  const [slot, c] = Object.entries(cond)[0]!
  if (!(slot in where)) {
    where[slot] = c
    return true
  }
  const before = where[slot]
  if (isPlainCondition(before) && isPlainCondition(c) && Object.keys(c).every((k) => !(k in before) && k !== 'in' && k !== 'contains') && !('in' in before) && !('contains' in before)) {
    where[slot] = { ...before, ...c }
    return true
  }
  return false
}

const conditionsIn = (where: Where) =>
  Object.entries(where).reduce((n, [k, v]) => n + (k === 'or' ? (v as Where[]).reduce((m, g) => m + Object.keys(g).length, 0) : 1), 0)

type Test = (row: ViewRow) => boolean
type Compiled = { where: Where; tests: Test[] }
export type Filtering = { filters: ViewFilter[]; match: FilterMatch; groups: FilterGroup[] }

const filteringOf = (q: Partial<ViewQuery> | null | undefined): Filtering => ({ filters: q?.filters ?? [], match: q?.match === 'or' ? 'or' : 'and', groups: q?.groups ?? [] })
const groupRules = (groups: FilterGroup[] | undefined): number => (groups ?? []).reduce((n, g) => n + g.filters.length + groupRules(g.groups), 0)
const ruleCount = (q: Partial<ViewQuery> | null | undefined) => (q?.filters ?? []).length + groupRules(q?.groups)
export const groupFilters = (groups: FilterGroup[] | undefined): ViewFilter[] => (groups ?? []).flatMap((g) => [...g.filters, ...groupFilters(g.groups)])

function keptGroups(groups: FilterGroup[] | undefined, fits: (f: ViewFilter) => boolean): FilterGroup[] {
  return (groups ?? []).map((g) => {
    const inner = keptGroups(g.groups, fits)
    return { match: g.match, filters: g.filters.filter(fits), ...(inner.length ? { groups: inner } : {}) }
  }).filter((g) => g.filters.length || g.groups?.length)
}

function withoutFilterOn(q: Partial<ViewQuery> | null | undefined, property: string): ViewQuery {
  const kept = (f: ViewFilter) => f.property !== property
  return { filters: (q?.filters ?? []).filter(kept), sorts: q?.sorts ?? [], match: q?.match ?? 'and', groups: keptGroups(q?.groups, kept) }
}

function propertyFor(schema: DatabaseSchema, id: string): DatabaseProperty {
  return id === 'title' ? TITLE : property(schema, id)
}

function idSearch(schema: DatabaseSchema, search: string): string | null {
  const prop = schema.properties.find((p) => p.type === 'uniqueId')
  if (!prop) return null
  const found = new RegExp(`^(?:${prop.prefix ?? ''}-?)?(\\d{1,${SEQ_PAD}})$`, 'i').exec(search.trim())
  return found ? seqOf(Number(found[1])) : null
}

function compile(schema: DatabaseSchema, database: string, filtering: Filtering, search: string, scope: Scope, queryable: (p: DatabaseProperty) => boolean = () => true): Compiled {
  const where: Where = { database, status: 'active', template: null }
  const tests: Test[] = []
  const known = (f: ViewFilter) => schema.properties.find((p) => p.id === f.property) ?? (f.property === 'title' ? TITLE : null)
  const single = (f: ViewFilter): Test[] => {
    const prop = known(f)
    if (!prop) return []
    const resolved = resolveFilter(f, scope)
    return [(r) => matches(prop, resolved, r, scope.zone)]
  }
  const together = (g: FilterGroup): Test[] => {
    const parts = [...g.filters.flatMap(single), ...(g.groups ?? []).flatMap(together)]
    if (!parts.length) return []
    return [(r) => (g.match === 'or' ? parts.some((t) => t(r)) : parts.every((t) => t(r)))]
  }
  if (filtering.match === 'or') {
    const items = [...filtering.filters.flatMap(single), ...filtering.groups.flatMap(together)]
    if (items.length) tests.push((r) => items.some((t) => t(r)))
  } else {
    for (const filter of filtering.filters) {
      const prop = known(filter)
      if (!prop) continue
      const resolved = resolveFilter(filter, scope)
      const cond = conditionFor(prop, resolved)
      if (prop.type === 'relation' || prop.type === 'files' || prop.type === 'verification' || isComputed(prop) || IN_MEMORY.includes(resolved.op) || !queryable(prop) || !mergeInto(where, cond)) tests.push((r) => matches(prop, resolved, r, scope.zone))
    }
    for (const g of filtering.groups) tests.push(...together(g))
  }
  const searchable = schema.properties.filter((p) => SEARCHED.includes(p.type))
  if (search && searchable.length) {
    const id = idSearch(schema, search)
    const uid = schema.properties.find((p) => p.type === 'uniqueId')
    const needle = search.toLowerCase()
    tests.push((r) => r.title.toLowerCase().includes(needle) || (!!id && !!uid && r.values[uid.id] === Number(id)) || searchable.some((p) => previewText(p, r.values[p.id] ?? null, {}, new Map()).toLowerCase().includes(needle)))
  } else if (search) {
    const filter: ViewFilter = { property: 'title', op: 'contains', value: search }
    const id = idSearch(schema, search)
    if (!(id && mergeInto(where, { or: [{ title: { contains: search } }, { seq: id }] })) && !mergeInto(where, { title: { contains: search } })) tests.push((r) => matches(TITLE, filter, r, scope.zone))
  }
  return { where, tests }
}

export function cleanFilters(schema: DatabaseSchema, raw: unknown): ViewFilter[] {
  if (!Array.isArray(raw)) throw invalid('Filters are a list')
  if (raw.length > FILTERS_MAX) throw invalid(`A view has at most ${FILTERS_MAX} filters`)
  const out: ViewFilter[] = []
  for (const f of raw) {
    if (!f || typeof f !== 'object' || typeof f.property !== 'string' || !(FILTER_OPS as readonly string[]).includes(f.op)) throw invalid('A filter names a property and an operator')
    const filter: ViewFilter = { property: f.property, op: f.op, value: f.value ?? null }
    const prop = propertyFor(schema, f.property)
    if (f.each !== undefined && f.each !== null) {
      if (!(FILTER_EACH as readonly string[]).includes(f.each) || prop.type !== 'rollup' || prop.rollup?.aggregate !== 'original') throw invalid('Any, every and none filter the values a rollup shows as they are', [prop.id])
      filter.each = f.each
    }
    conditionFor(prop, resolveFilter(filter, CHECK))
    out.push(filter)
  }
  const { where } = compile(schema, 'x', { filters: out, match: 'and', groups: [] }, '', CHECK)
  if (conditionsIn(where) > CONDITIONS_MAX) throw invalid(`A view's filters make more than ${CONDITIONS_MAX} conditions`)
  return out
}

const cleanMatch = (raw: unknown): FilterMatch => {
  if (raw === undefined || raw === null) return 'and'
  if (typeof raw !== 'string' || !(FILTER_MATCHES as readonly string[]).includes(raw)) throw invalid('Filters match with and or or')
  return raw as FilterMatch
}

export function cleanGroups(schema: DatabaseSchema, raw: unknown, depth = 1): FilterGroup[] {
  if (!Array.isArray(raw)) throw invalid('Filter groups are a list')
  if (raw.length > GROUPS_MAX) throw invalid(`A view has at most ${GROUPS_MAX} filter groups`)
  return raw.map((g) => {
    if (!g || typeof g !== 'object') throw invalid('A filter group has filters and how they match')
    const group = g as { match?: unknown; filters?: unknown; groups?: unknown }
    const given = Array.isArray(group.groups) && group.groups.length ? group.groups : null
    if (given && depth >= GROUP_DEPTH) throw invalid(`Filter groups nest at most ${GROUP_DEPTH} deep`)
    const inner = given ? cleanGroups(schema, given, depth + 1) : []
    return { match: cleanMatch(group.match), filters: cleanFilters(schema, group.filters ?? []), ...(inner.length ? { groups: inner } : {}) }
  })
}

function requireFewRules(q: Partial<ViewQuery>): void {
  if (ruleCount(q) > RULES_MAX) throw invalid(`A view has at most ${RULES_MAX} filter rules`)
}

export function cleanSorts(schema: DatabaseSchema, raw: unknown): ViewSort[] {
  if (!Array.isArray(raw)) throw invalid('Sorts are a list')
  if (raw.length > SORTS_MAX) throw invalid(`A view has at most ${SORTS_MAX} sorts`)
  const seen = new Set<string>()
  return raw.flatMap((s) => {
    if (!s || typeof s !== 'object' || typeof s.property !== 'string' || (s.direction !== 'asc' && s.direction !== 'desc')) throw invalid('A sort names a property and a direction')
    if (s.property !== 'title' && s.property !== 'created') {
      const prop = property(schema, s.property)
      if (prop.type === 'multi' || prop.type === 'person' || prop.type === 'relation' || prop.type === 'files' || prop.type === 'button' || prop.type === 'verification') throw invalid(`${prop.name} cannot be sorted`, [prop.id])
    }
    if (seen.has(s.property)) return []
    seen.add(s.property)
    return [{ property: s.property, direction: s.direction }]
  })
}

function keptQuery(schema: DatabaseSchema, q: Partial<ViewQuery> | null | undefined): ViewQuery {
  const fits = (f: ViewFilter) => {
    try {
      cleanFilters(schema, [f])
      return true
    } catch {
      return false
    }
  }
  const sorts = (q?.sorts ?? []).filter((s) => {
    try {
      return cleanSorts(schema, [s]).length > 0
    } catch {
      return false
    }
  })
  return { filters: (q?.filters ?? []).filter(fits), sorts, match: q?.match === 'or' ? 'or' : 'and', groups: keptGroups(q?.groups, fits) }
}

export type ViewState = {
  id: string
  name: string
  type: ViewType
  position: number
  filters: ViewFilter[]
  sorts: ViewSort[]
  match: FilterMatch
  groups: FilterGroup[]
  personal: boolean
  groupBy: string | null
  shown: string[]
  layout: ViewLayout
  dateBy: string | null
  endBy: string | null
  coverBy: 'page' | 'none'
  chart: ChartSpec | null
  subGroupBy: string | null
  display: ViewDisplay
  openIn: OpenIn
  limit: number | null
  description: string | null
  tiles: DashboardTile[]
}

/** The calculations of a view without the one on `property` when its new type (`null`: deleted) has no such calculation; `null` when nothing changes. */
function fittingCalculations(display: ViewDisplay | null | undefined, property: string, type: PropertyType | null): Record<string, Calculation> | null {
  const now = display?.calculations?.[property]
  if (!now || (type && calculationsFor(type).includes(now))) return null
  return Object.fromEntries(Object.entries(display?.calculations ?? {}).filter(([k]) => k !== property))
}

const FROZEN_MAX = 5
const DISPLAY_IDS = 200

function cleanDisplay(schema: DatabaseSchema, raw: unknown, before: ViewDisplay | null | undefined): ViewDisplay {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('Display settings are an object')
  const given = raw as Record<string, unknown>
  const next: ViewDisplay = { ...(before ?? {}) }
  const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 300))].slice(0, DISPLAY_IDS) : [])
  const flag = (key: 'hideEmpty' | 'wrap' | 'fitImage' | 'showTable' | 'weekends' | 'showTitle' | 'showIcons' | 'verticalLines' | 'mixed') => {
    if (key in given) next[key] = given[key] === true
  }
  const pick = <T extends string>(key: keyof ViewDisplay, values: readonly T[]): T | undefined => {
    if (!(key in given)) return undefined
    if (!values.includes(given[key] as T)) throw invalid(`${key} is one of ${values.join(', ')}`)
    return given[key] as T
  }
  if ('collapsed' in given) next.collapsed = ids(given.collapsed)
  if ('hidden' in given) next.hidden = ids(given.hidden)
  flag('hideEmpty')
  flag('wrap')
  flag('fitImage')
  flag('showTable')
  flag('weekends')
  flag('showTitle')
  flag('showIcons')
  flag('verticalLines')
  flag('mixed')
  if ('colors' in given) next.colors = cleanColors(schema, given.colors)
  if ('wrapColumns' in given) {
    const wraps = given.wrapColumns
    if (!wraps || typeof wraps !== 'object' || Array.isArray(wraps)) throw invalid('wrapColumns is an object of property and true or false')
    const known = new Set(['title', ...schema.properties.map((p) => p.id)])
    next.wrapColumns = Object.fromEntries(Object.entries(wraps).filter(([k, v]) => known.has(k) && typeof v === 'boolean').slice(0, DISPLAY_IDS))
  }
  if ('frozen' in given) {
    const n = given.frozen
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > FROZEN_MAX) throw invalid(`frozen is a whole number from 0 to ${FROZEN_MAX}`)
    next.frozen = n
  }
  const size = pick('cardSize', CARD_SIZES)
  if (size) next.cardSize = size
  const preview = pick('cardPreview', CARD_PREVIEWS)
  if (preview) next.cardPreview = preview
  if ('cardFiles' in given) {
    const files = given.cardFiles
    if (files !== null && !schema.properties.some((p) => p.id === files && p.type === 'files')) throw invalid('cardFiles is a Files & media property of the database')
    if (files) next.cardFiles = files as string
    else delete next.cardFiles
  }
  const zoom = pick('zoom', TIMELINE_ZOOMS)
  if (zoom) next.zoom = zoom
  const tabs = pick('tabs', TAB_DISPLAYS)
  if (tabs) next.tabs = tabs
  const calendarView = pick('calendarView', ['month', 'week'] as const)
  if (calendarView) next.calendarView = calendarView
  const groupDate = pick('groupDate', GROUP_DATES)
  if (groupDate) next.groupDate = groupDate
  const groupSort = pick('groupSort', GROUP_SORTS)
  if (groupSort) next.groupSort = groupSort
  const subItemFilter = pick('subItemFilter', SUB_ITEM_FILTERS)
  if (subItemFilter) next.subItemFilter = subItemFilter
  if ('groupOrder' in given) next.groupOrder = ids(given.groupOrder)
  if ('icon' in given) {
    const icon = typeof given.icon === 'string' ? given.icon.trim() : ''
    if (icon.length > 16) throw invalid('A view icon is one emoji')
    if (icon) next.icon = icon
    else delete next.icon
  }
  if ('defaultTemplate' in given) {
    const tpl = given.defaultTemplate
    if (tpl !== null && (typeof tpl !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(tpl))) throw invalid('defaultTemplate is the id of a template row of the database')
    if (tpl) next.defaultTemplate = tpl
    else delete next.defaultTemplate
  }
  if ('groupStep' in given) {
    const n = given.groupStep
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > 1e12) throw invalid('groupStep is a number above 0')
    next.groupStep = n
  }
  if ('calculations' in given) {
    const patch = given.calculations
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw invalid('Calculations are an object of property and calculation')
    const out: Record<string, Calculation> = { ...(before?.calculations ?? {}) }
    for (const [key, calc] of Object.entries(patch)) {
      const prop = key === 'title' ? null : schema.properties.find((p) => p.id === key)
      if (key !== 'title' && !prop) throw invalid('No such property', [key])
      if (calc === null || calc === 'none') {
        delete out[key]
        continue
      }
      if (!CALCULATIONS.includes(calc as Calculation) || !calculationsFor(prop ? prop.type : 'title').includes(calc as Calculation)) throw invalid(`${prop?.name ?? 'Title'} cannot be calculated as ${String(calc)}`, [key])
      out[key] = calc as Calculation
    }
    next.calculations = out
  }
  return next
}

const COLOR_RULES_MAX = 10

export function colorsWithout(display: ViewDisplay | null | undefined, property: string): ColorRule[] | null {
  const rules = display?.colors ?? []
  if (!rules.some((r) => [...r.filters, ...groupFilters(r.groups)].some((f) => f.property === property))) return null
  return rules.map((r) => {
    const kept = withoutFilterOn(r, property)
    return { color: r.color, match: r.match, filters: kept.filters, groups: kept.groups ?? [] }
  })
}

export function cleanColors(schema: DatabaseSchema, raw: unknown): ColorRule[] {
  if (!Array.isArray(raw)) throw invalid('Colour rules are a list', ['colors'])
  if (raw.length > COLOR_RULES_MAX) throw invalid(`A view has at most ${COLOR_RULES_MAX} colour rules`, ['colors'])
  return raw.map((r) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) throw invalid('A colour rule has a colour and filters', ['colors'])
    const rule = r as { color?: unknown; match?: unknown; filters?: unknown; groups?: unknown }
    if (typeof rule.color !== 'string' || !(ROW_COLORS as readonly string[]).includes(rule.color)) throw invalid(`A colour rule's colour is one of ${ROW_COLORS.join(', ')}`, ['colors'])
    const cleaned: ColorRule = { color: rule.color as ColorRule['color'], match: cleanMatch(rule.match), filters: cleanFilters(schema, rule.filters ?? []), groups: cleanGroups(schema, rule.groups ?? []) }
    requireFewRules(cleaned)
    return cleaned
  })
}

export function colorsOf(schema: DatabaseSchema, rules: ColorRule[] | undefined, rows: ViewRow[], scope: Scope): Record<string, string> {
  if (!rules?.length || !rows.length) return {}
  const tests = rules.map((rule) => ({ color: rule.color, test: memoryTest(schema, rule, scope) }))
  const out: Record<string, string> = {}
  for (const r of rows) {
    const hit = tests.find((t) => t.test?.(r))
    if (hit) out[r.id] = hit.color
  }
  return out
}

function memoryTest(schema: DatabaseSchema, filtering: Filtering, scope: Scope): Test | null {
  const single = (f: ViewFilter): Test[] => {
    const prop = schema.properties.find((p) => p.id === f.property) ?? (f.property === 'title' ? TITLE : null)
    if (!prop) return []
    const resolved = resolveFilter(f, scope)
    return [(r) => matches(prop, resolved, r, scope.zone)]
  }
  const together = (g: FilterGroup): Test[] => {
    const parts = [...g.filters.flatMap(single), ...(g.groups ?? []).flatMap(together)]
    return parts.length ? [(r) => (g.match === 'or' ? parts.some((t) => t(r)) : parts.every((t) => t(r)))] : []
  }
  const items = [...filtering.filters.flatMap(single), ...filtering.groups.flatMap(together)]
  if (!items.length) return null
  return filtering.match === 'or' ? (r) => items.some((t) => t(r)) : (r) => items.every((t) => t(r))
}

const viewState = (v: ViewRecord): ViewState => ({
  id: v.id,
  name: v.name,
  type: v.type,
  position: v.position ?? 0,
  filters: v.query?.filters ?? [],
  sorts: v.query?.sorts ?? [],
  match: v.query?.match === 'or' ? 'or' : 'and',
  groups: v.query?.groups ?? [],
  personal: false,
  groupBy: v.groupBy ?? null,
  shown: v.shown ?? [],
  layout: { order: v.layout?.order ?? [], sizes: v.layout?.sizes ?? {} },
  dateBy: v.dateBy ?? null,
  endBy: v.endBy ?? null,
  coverBy: v.coverBy ?? 'page',
  chart: v.chart ?? null,
  subGroupBy: v.subGroupBy ?? null,
  display: v.display ?? {},
  openIn: v.openIn ?? 'side',
  limit: v.limit ?? null,
  description: v.description ?? null,
  tiles: v.tiles?.list ?? [],
})

export async function copyHeldViews(ctx: Ctx, from: string, to: string, blocks: string[]): Promise<number> {
  let copied = 0
  for (const block of blocks.slice(0, HELD_MAX)) {
    const held = await ctx.db.collection('views').list({ where: { holder: `${from}:${block}` }, orderBy: { field: 'position', direction: 'asc' }, limit: 20 })
    for (const v of held) {
      const fields = Object.fromEntries(VIEW_FIELDS.filter((k) => k !== 'holder' && k in v).map((k) => [k, (v as Record<string, unknown>)[k]]))
      await ctx.db.collection('views').insert({ ...fields, database: v.database, holder: `${to}:${block}` } as never)
      copied++
    }
  }
  return copied
}

export async function viewsOf(ctx: Ctx, database: string, holder: string | null = null): Promise<ViewState[]> {
  return (await ctx.db.collection('views').list({ where: { database, holder }, orderBy: { field: 'position', direction: 'asc' }, limit: 100 })).map(viewState)
}

const HOLDER = /^[0-9A-Za-z-]{1,64}:[0-9A-Za-z_-]{1,64}$/

function holderOf(raw: string | null | undefined): string | null {
  if (!raw) return null
  if (!HOLDER.test(raw)) throw invalid('A linked view belongs to a page and a block, as <page>:<block>', ['holder'])
  return raw
}

async function viewById(ctx: Ctx, id: string): Promise<ViewRecord> {
  const v = await ctx.db.collection('views').get(id)
  if (!v) throw notFound('View')
  return v
}

type ViewInput = {
  name?: string | null
  type?: ViewType | null
  filters?: unknown
  sorts?: unknown
  match?: FilterMatch | null
  groups?: unknown
  groupBy?: string | null
  shown?: unknown
  layout?: unknown
  dateBy?: string | null
  endBy?: string | null
  coverBy?: 'page' | 'none' | null
  chart?: unknown
  subGroupBy?: string | null
  display?: unknown
  openIn?: OpenIn | null
  limit?: number | null
  description?: string | null
}
const COLUMN_MIN = 40
const COLUMN_MAX = 1_200

function cleanLayout(schema: DatabaseSchema, raw: unknown): ViewLayout {
  const given = (raw && typeof raw === 'object' ? raw : {}) as { order?: unknown; sizes?: unknown }
  const known = new Set(['title', ...schema.properties.map((p) => p.id)])
  const order = Array.isArray(given.order) ? [...new Set(given.order.filter((k): k is string => typeof k === 'string' && known.has(k)))] : []
  const sizes: Record<string, number> = {}
  if (given.sizes && typeof given.sizes === 'object') {
    for (const [k, v] of Object.entries(given.sizes)) if (known.has(k) && typeof v === 'number' && Number.isFinite(v)) sizes[k] = Math.round(Math.min(COLUMN_MAX, Math.max(COLUMN_MIN, v)))
  }
  return { order, sizes }
}

type ViewPatch = Partial<Omit<ViewRecord, 'groupBy' | 'dateBy' | 'endBy' | 'subGroupBy' | 'limit' | 'description'>> & { groupBy?: string | null; dateBy?: string | null; endBy?: string | null; subGroupBy?: string | null; limit?: number | null; description?: string | null }

const DATED: ViewType[] = ['calendar', 'timeline']

function dateProperty(schema: DatabaseSchema, id: string): DatabaseProperty {
  const prop = property(schema, id)
  if (prop.type !== 'date') throw invalid(`A calendar or timeline places rows by a date property`, [prop.id])
  return prop
}

function viewPatch(schema: DatabaseSchema, input: ViewInput, type: ViewType, before: ViewRecord | null = null): ViewPatch {
  const patch: ViewPatch = {}
  const filters = input.filters !== undefined && input.filters !== null ? cleanFilters(schema, input.filters) : null
  const sorts = input.sorts !== undefined && input.sorts !== null ? cleanSorts(schema, input.sorts) : null
  const groups = input.groups !== undefined && input.groups !== null ? cleanGroups(schema, input.groups) : null
  const match = input.match ? cleanMatch(input.match) : null
  if (filters || sorts || groups || match || !before) {
    patch.query = { filters: filters ?? before?.query?.filters ?? [], sorts: sorts ?? before?.query?.sorts ?? [], match: match ?? before?.query?.match ?? 'and', groups: groups ?? before?.query?.groups ?? [] }
    requireFewRules(patch.query)
  }
  if (input.name) patch.name = input.name
  if (input.type) patch.type = input.type
  if (input.shown !== undefined && input.shown !== null) {
    if (!Array.isArray(input.shown)) throw invalid('Shown properties are a list')
    patch.shown = [...new Set(input.shown.filter((s): s is string => typeof s === 'string' && schema.properties.some((p) => p.id === s)))]
  }
  if (input.layout !== undefined && input.layout !== null) patch.layout = cleanLayout(schema, input.layout)
  if (input.groupBy !== undefined) {
    if (input.groupBy) {
      const prop = property(schema, input.groupBy)
      if (!GROUPABLE.includes(prop.type)) throw invalid(`A view groups by a select, multi-select, status, checkbox, person, relation, date, text or number property`, [prop.id])
    }
    patch.groupBy = input.groupBy ?? null
    if (!patch.groupBy) patch.subGroupBy = null
  }
  if (input.subGroupBy !== undefined) {
    const group = patch.groupBy !== undefined ? patch.groupBy : (before?.groupBy ?? null)
    if (input.subGroupBy) {
      const prop = property(schema, input.subGroupBy)
      if (!GROUPABLE.includes(prop.type)) throw invalid(`A view groups by a select, multi-select, status, checkbox, person, relation, date, text or number property`, [prop.id])
      if (!group) throw invalid('Sub-groups need a group first', [prop.id])
      if (prop.id === group) throw invalid('Sub-groups go by another property than the groups', [prop.id])
    }
    patch.subGroupBy = input.subGroupBy ?? null
  }
  if (input.display !== undefined && input.display !== null) patch.display = cleanDisplay(schema, input.display, before?.display)
  if (type === 'board' && input.groupBy === undefined && !patch.groupBy && !before?.groupBy) {
    const first = schema.properties.find((p) => p.type === 'status') ?? schema.properties.find((p) => BOARD_FIRST.includes(p.type))
    if (first) patch.groupBy = first.id
  }
  if (input.dateBy !== undefined) patch.dateBy = input.dateBy ? dateProperty(schema, input.dateBy).id : null
  if (input.endBy !== undefined) patch.endBy = input.endBy ? dateProperty(schema, input.endBy).id : null
  if (DATED.includes(type) && input.dateBy === undefined && !before?.dateBy) {
    const first = schema.properties.find((p) => p.type === 'date' && p.id !== (patch.endBy ?? before?.endBy))
    if (first) patch.dateBy = first.id
  }
  const start = patch.dateBy !== undefined ? patch.dateBy : (before?.dateBy ?? null)
  const end = patch.endBy !== undefined ? patch.endBy : (before?.endBy ?? null)
  if (end && end === start) {
    if (input.endBy) throw invalid('A timeline ends by another date property than it starts by', [end])
    patch.endBy = null
  }
  if (type !== 'timeline' && end) patch.endBy = null
  if (!DATED.includes(type) && start) patch.dateBy = null
  if (input.coverBy) patch.coverBy = input.coverBy
  if (input.chart !== undefined && input.chart !== null) patch.chart = cleanChart(schema, input.chart, before?.chart ?? null)
  else if (type === 'chart' && !before?.chart) patch.chart = fitChart(schema, null)
  if (input.openIn) patch.openIn = input.openIn
  if (input.description !== undefined && input.description !== null) patch.description = input.description.trim().slice(0, 500) || null
  if (input.limit !== undefined && input.limit !== null) {
    if (input.limit !== 0 && !LOAD_LIMITS.includes(input.limit)) throw invalid('A load limit is 10, 25, 50 or 100 rows, or 0 for every row', ['limit'])
    patch.limit = input.limit || null
  }
  return patch
}

export async function createView(ctx: Ctx, input: ViewInput & { database: string; name: string; type: ViewType; holder?: string | null }): Promise<ViewState> {
  const holder = holderOf(input.holder)
  const [{ page, schema }, existing] = await Promise.all([changeableDatabase(ctx, input.database), viewsOf(ctx, input.database, holder)])
  if (existing.length >= 50) throw refused('too_many_views', 'A database has at most 50 views')
  const position = (existing.at(-1)?.position ?? 0) + 1
  const tiles = input.type === 'dashboard' ? { tiles: { list: startingTiles(schema, existing.length ? existing : await viewsOf(ctx, page.id)) } } : {}
  return viewState(await ctx.db.collection('views').insert({ database: page.id, name: input.name, type: input.type, position, ...(holder ? { holder } : {}), ...tiles, ...viewPatch(schema, input, input.type) } as never))
}

function startingTiles(schema: DatabaseSchema, sources: ViewState[]): DashboardTile[] {
  const source = sources.find((v) => TILE_SOURCES.includes(v.type))
  if (!source) return []
  return [
    { id: crypto.randomUUID().slice(0, 8), view: source.id, chart: { ...defaultChart(schema), kind: 'number' }, width: 1, height: 1 },
    { id: crypto.randomUUID().slice(0, 8), view: source.id, chart: defaultChart(schema), width: 3, height: 2 },
  ]
}

export async function updateView(ctx: Ctx, input: ViewInput & { view: string; position?: number | null }): Promise<ViewState> {
  const view = await viewById(ctx, input.view)
  const { schema } = await changeableDatabase(ctx, view.database)
  if (input.position !== undefined && input.position !== null && !Number.isFinite(input.position)) throw invalid('A view position is a number', ['position'])
  return viewState(await ctx.db.collection('views').update(view.id, { ...viewPatch(schema, input, input.type ?? view.type, view), ...(typeof input.position === 'number' ? { position: input.position } : {}) } as never))
}

export async function duplicateView(ctx: Ctx, input: { view: string; name: string }): Promise<ViewState> {
  const view = await viewById(ctx, input.view)
  await changeableDatabase(ctx, view.database)
  const all = await viewsOf(ctx, view.database, view.holder ?? null)
  if (all.length >= 50) throw refused('too_many_views', 'A database has at most 50 views')
  const at = all.findIndex((v) => v.id === view.id)
  const next = all[at + 1]
  const position = next ? ((view.position ?? 0) + next.position) / 2 : (view.position ?? 0) + 1
  const fields = Object.fromEntries(Object.entries(view).filter(([k, v]) => VIEW_FIELDS.includes(k) && v !== null && v !== undefined))
  return viewState(await ctx.db.collection('views').insert({ ...fields, database: view.database, name: input.name, position } as never))
}

export async function deleteView(ctx: Ctx, input: { view: string }, before?: (view: string) => Promise<void>): Promise<{ deleted: string }> {
  const view = await viewById(ctx, input.view)
  await changeableDatabase(ctx, view.database)
  if (!view.holder && (await viewsOf(ctx, view.database)).length <= 1) throw refused('last_view', 'A database keeps at least one view')
  if (before) await before(view.id)
  await ctx.db.collection('views').delete(view.id)
  return { deleted: view.id }
}

type PrefRecord = RecordOf<typeof viewPrefs>

async function prefOf(ctx: Ctx, view: string): Promise<PrefRecord | null> {
  if (!ctx.user.id) return null
  const [found] = await ctx.db.collection('viewPrefs').list({ where: { view, person: ctx.user.id }, limit: 1 }).catch(() => [])
  return found ?? null
}

export type ViewChange = { view: string; filters?: unknown; sorts?: unknown; match?: FilterMatch | null; groups?: unknown }

export async function setMyView(ctx: Ctx, input: ViewChange): Promise<ViewState> {
  const view = await viewById(ctx, input.view)
  const { page, schema } = await databaseById(ctx, view.database)
  if (page.status !== 'active') throw refused('page_archived', 'The database is deleted')
  const held = await prefOf(ctx, view.id)
  const base = keptQuery(schema, held?.query ?? view.query)
  const query: ViewQuery = {
    filters: input.filters !== undefined && input.filters !== null ? cleanFilters(schema, input.filters) : base.filters,
    sorts: input.sorts !== undefined && input.sorts !== null ? cleanSorts(schema, input.sorts) : base.sorts,
    match: input.match ? cleanMatch(input.match) : (base.match ?? 'and'),
    groups: input.groups !== undefined && input.groups !== null ? cleanGroups(schema, input.groups) : (base.groups ?? []),
  }
  requireFewRules(query)
  const col = ctx.db.collection('viewPrefs')
  if (held) await col.update(held.id, { query })
  else {
    try {
      await col.insert({ view: view.id, database: page.id, person: ctx.user.id, query })
    } catch (err) {
      const raced = isConflict(err) ? await prefOf(ctx, view.id) : null
      if (!raced) throw err
      await col.update(raced.id, { query })
    }
  }
  return { ...viewState(view), ...query, match: query.match ?? 'and', groups: query.groups ?? [], personal: true }
}

export async function resetMyView(ctx: Ctx, input: { view: string }): Promise<ViewState> {
  const view = await viewById(ctx, input.view)
  const held = await prefOf(ctx, view.id)
  if (held) await ctx.db.collection('viewPrefs').delete(held.id)
  return viewState(view)
}

export async function saveViewForEveryone(ctx: Ctx, input: { view: string }): Promise<ViewState> {
  const view = await viewById(ctx, input.view)
  const { schema } = await changeableDatabase(ctx, view.database)
  const held = await prefOf(ctx, view.id)
  if (!held) return viewState(view)
  const saved = viewState(await ctx.db.collection('views').update(view.id, { query: keptQuery(schema, held.query) }))
  await ctx.db.collection('viewPrefs').delete(held.id)
  return saved
}

export type ViewRow = { id: string; title: string; icon: string | null; values: RowValues; source?: string }
export type PostComment = { id: string; by: string | null; text: string; at: string }
export type Post = { preview: string; by: string | null; at: string; more: boolean; comments?: PostComment[]; commentCount?: number }
export type ViewGroup = { id: string; label: string; color: string | null; rows: ViewRow[] }
export type ViewLane = { id: string; label: string; color: string | null; rows: string[] }
/** A group of a view as the client draws it: `value` is the group's value (`__none` for none), `rows` the ids, `calculations` over its rows. */
export type ViewSection = { id: string; value: string; label: string; color: string | null; count: number; rows: string[]; calculations: Record<string, CalcValue>; sections?: ViewSection[] }
export type QueriedView = {
  database: { id: string; title: string; description: string | null; writable: boolean; adds: boolean }
  properties: DatabaseProperty[]
  /** Who may see or edit each property that has access of its own, as people set it. */
  propertyAccess: Record<string, PropertyAccess>
  /** What the reader may do with each property on every row: none (hidden), read or write. */
  myAccess: Record<string, FieldAccessLevel>
  views: ViewState[]
  view: ViewState
  rows: ViewRow[]
  groups: ViewGroup[] | null
  linked: Record<string, { title: string; icon: string | null }>
  covers: Record<string, FileRef>
  coverYs: Record<string, number>
  excerpts: Record<string, string>
  sections: ViewSection[] | null
  lanes: ViewLane[] | null
  calculations: Record<string, CalcValue>
  chart: ChartData | null
  posts: Record<string, Post>
  colors: Record<string, string>
  pageLayout: PageLayout | null
  truncated: boolean
  total: number
  from: number
  more: boolean
  matching: number
  subItems: SubItems | null
  subRows: Record<string, LinkingRows['rows']>
  dependencies: Dependencies | null
  tiles: DashboardTileData[] | null
  rowAccess: RowAccessRule[]
  mixable: boolean
}

export type DashboardTileData = { id: string; name: string; view: string; viewName: string | null; width: number; height: number; chart: ChartSpec; data: ChartData | null; rows: number; titles: Record<string, { title: string; icon: string | null }>; database?: string; properties?: DatabaseProperty[] }
export const TILE_SOURCES: ViewType[] = ['table', 'board', 'list', 'gallery', 'calendar', 'timeline', 'chart', 'feed']

const sameProperty = (from: DatabaseProperty, to: DatabaseSchema): DatabaseProperty | null => to.properties.find((p) => p.type === from.type && p.name.trim().toLowerCase() === from.name.trim().toLowerCase()) ?? null

function carriedValue(from: DatabaseProperty, to: DatabaseProperty, value: ViewFilter['value']): ViewFilter['value'] | undefined {
  if (!choosing(from.type)) return value
  const label = (id: unknown) => (from.options ?? []).find((o) => o.id === id)?.label.toLowerCase()
  const carry = (id: unknown) => (to.options ?? []).find((o) => o.label.toLowerCase() === label(id))?.id
  if (Array.isArray(value)) {
    const ids = value.map(carry).filter((id): id is string => !!id)
    return ids.length ? ids : undefined
  }
  return typeof value === 'string' && (from.options ?? []).some((o) => o.id === value) ? carry(value) : value
}

function carriedFilter(from: DatabaseSchema, to: DatabaseSchema, f: ViewFilter): ViewFilter | null {
  if (f.property === 'title') return f
  const source = from.properties.find((p) => p.id === f.property)
  const target = source ? sameProperty(source, to) : null
  if (!source || !target) return null
  const value = carriedValue(source, target, f.value ?? null)
  return value === undefined ? null : { ...f, property: target.id, value }
}

function carriedGroups(from: DatabaseSchema, to: DatabaseSchema, groups: FilterGroup[]): FilterGroup[] {
  return groups.flatMap((g) => {
    const filters = g.filters.flatMap((f) => carriedFilter(from, to, f) ?? [])
    const inner = carriedGroups(from, to, g.groups ?? [])
    return filters.length || inner.length ? [{ match: g.match, filters, groups: inner }] : []
  })
}

export function carriedFiltering(from: DatabaseSchema, to: DatabaseSchema, filtering: Filtering): Filtering {
  return { match: filtering.match, filters: filtering.filters.flatMap((f) => carriedFilter(from, to, f) ?? []), groups: carriedGroups(from, to, filtering.groups) }
}

type TileSource = { rows: ViewRow[]; schema: DatabaseSchema; viewName: string | null; foreign: boolean }

function carriedRow(main: DatabaseSchema, pairs: [DatabaseProperty, DatabaseProperty][], row: ViewRow, source: string): ViewRow {
  const values: RowValues = Object.fromEntries(main.properties.map((p) => [p.id, p.type === 'multi' || p.type === 'person' || p.type === 'relation' || p.type === 'files' ? [] : p.type === 'checkbox' ? false : null]))
  for (const [p, q] of pairs) {
    const v = row.values[q.id] ?? null
    if (!choosing(p.type)) values[p.id] = v
    else {
      const carry = (id: unknown) => (p.options ?? []).find((o) => o.label.toLowerCase() === (q.options ?? []).find((x) => x.id === id)?.label.toLowerCase())?.id ?? null
      values[p.id] = Array.isArray(v) ? v.map(carry).filter((id): id is string => !!id) : carry(v)
    }
  }
  return { ...row, values, source }
}

async function mixedRows(ctx: Ctx, main: DatabaseSchema, sources: string[], test: Test | null, search: string, created: Map<string, string>): Promise<{ rows: ViewRow[]; truncated: boolean }> {
  const rows: ViewRow[] = []
  let truncated = false
  for (const id of sources.slice(0, MIXED_SOURCES)) {
    const db = await databaseById(ctx, id).catch(() => null)
    if (!db || db.page.status !== 'active') continue
    const pairs = main.properties.flatMap((p): [DatabaseProperty, DatabaseProperty][] => {
      if (isComputed(p) && p.type !== 'created' && p.type !== 'edited') return []
      const q = sameProperty(p, db.schema)
      return q && (p.type !== 'relation' || q.relation === p.relation) ? [[p, q]] : []
    })
    const where: Where = { database: id, status: 'active', template: null, ...(search ? { title: { contains: search } } : {}) }
    for (let offset = 0; ; offset += ROWS_PAGE) {
      const batch = await ctx.db.collection('cells').list({ where: where as never, orderBy: [{ field: 'position', direction: 'asc' }] as never, limit: ROWS_PAGE, offset })
      const relations = new Map<string, RelationRecord>()
      if (db.schema.properties.some((p) => p.type === 'relation')) {
        const ids = batch.map((c) => c.page)
        for (let i = 0; i < ids.length; i += IN_MAX) for (const r of await ctx.db.collection('relationCells').list({ where: { database: id, page: { in: ids.slice(i, i + IN_MAX) } }, limit: IN_MAX })) relations.set(r.page, r)
      }
      for (const c of batch) created.set(c.page, c.createdAt)
      const computed = await withComputed(ctx, db.schema, batch.map((c) => ({ id: c.page, title: c.title, icon: c.icon ?? null, values: valuesOf(db.schema, c, relations.get(c.page) ?? null) })))
      rows.push(...computed.map((r) => carriedRow(main, pairs, r, id)).filter((r) => !test || test(r)))
      if (batch.length < ROWS_PAGE) break
      if (offset + ROWS_PAGE >= ROWS_MAX) {
        truncated = true
        break
      }
    }
  }
  return { rows, truncated }
}

async function tilesOf(ctx: Ctx, input: { database: string; timeZone?: string | null; today?: string | null; holder?: string | null; search?: string | null }, schema: DatabaseSchema, view: ViewState, all: ViewState[], zone: string | null, keep: Set<string> | null): Promise<DashboardTileData[]> {
  const sources = new Map<string, TileSource>()
  const key = (t: DashboardTile) => `${t.database && t.database !== input.database ? t.database : ''}:${t.view}`
  const scope = scopeOf(zone, ctx.user.id, input.today)
  const search = input.search?.trim().slice(0, 200) ?? ''
  for (const t of view.tiles) {
    if (sources.has(key(t))) continue
    const foreign = !!t.database && t.database !== input.database
    if (!foreign) {
      const source = all.find((v) => v.id === t.view)
      if (!source || !TILE_SOURCES.includes(source.type)) continue
      const queried = await queryView(ctx, { database: input.database, view: t.view, timeZone: input.timeZone, today: input.today, holder: input.holder, shown: ROWS_MAX })
      sources.set(key(t), { rows: keep ? queried.rows.filter((r) => keep.has(r.id)) : queried.rows, schema, viewName: source.name, foreign: false })
      continue
    }
    const queried = await queryView(ctx, { database: t.database!, view: t.view, timeZone: input.timeZone, today: input.today, shown: ROWS_MAX }).catch(() => null)
    if (!queried || queried.view.id !== t.view || !TILE_SOURCES.includes(queried.view.type)) continue
    const other: DatabaseSchema = { properties: queried.properties }
    const carried = carriedFiltering(schema, other, filteringOf(view))
    const test = memoryTest(other, search ? { ...carried, filters: [...carried.filters, { property: 'title', op: 'contains', value: search }] } : carried, scope)
    sources.set(key(t), { rows: test ? queried.rows.filter(test) : queried.rows, schema: other, viewName: queried.view.name, foreign: true })
  }
  return view.tiles.map((t) => {
    const source = sources.get(key(t))
    const rows = source?.rows
    const chart = fitChart(source?.schema ?? schema, t.chart)
    const data = rows ? chartOf(source!.schema, chart, rows, (iso) => dayIn(iso, zone)) : null
    const ids = new Set((data?.groups ?? []).flatMap((g) => g.ids))
    const titles = Object.fromEntries((rows ?? []).filter((r) => ids.has(r.id)).map((r) => [r.id, { title: r.title, icon: r.icon }]))
    return { id: t.id, name: t.name ?? '', view: t.view, viewName: source?.viewName ?? all.find((v) => v.id === t.view)?.name ?? null, width: t.width, height: t.height, chart, data, rows: rows?.length ?? 0, titles, ...(source?.foreign ? { database: t.database!, properties: source.schema.properties } : {}) }
  })
}

const LINKED_MAX = 300
const COVERS_MAX = 200
const COVER_PAGES_IN = 50
const COVER_ASSETS_READ = 500

async function linkedTitles(ctx: Ctx, schema: DatabaseSchema, rows: { values: RowValues }[]): Promise<QueriedView['linked']> {
  const relations = schema.properties.filter((p) => p.type === 'relation')
  const ids = [...new Set(rows.flatMap((r) => relations.flatMap((p) => (Array.isArray(r.values[p.id]) ? (r.values[p.id] as string[]) : []))))].slice(0, LINKED_MAX)
  const batches = []
  for (let i = 0; i < ids.length; i += IN_MAX) batches.push(ids.slice(i, i + IN_MAX))
  const found = await Promise.all(batches.map((batch) => ctx.db.collection('cells').list({ where: { page: { in: batch }, status: 'active' }, limit: IN_MAX })))
  return Object.fromEntries(found.flat().map((c) => [c.page, { title: c.title, icon: c.icon ?? null }]))
}

const EXCERPT = 240

/** The start of a page's text without its markdown marks, for a card. */
export function excerptOf(body: string | null | undefined): string {
  return (body ?? '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, EXCERPT)
}

async function cardsOf(ctx: Ctx, rows: ViewRow[], want: { covers: boolean; excerpts: boolean }): Promise<Pick<QueriedView, 'covers' | 'coverYs' | 'excerpts'>> {
  if (!want.covers && !want.excerpts) return { covers: {}, coverYs: {}, excerpts: {} }
  const records = await recordsByIds(ctx, rows.slice(0, COVERS_MAX).map((r) => r.id))
  const pages = rows.slice(0, COVERS_MAX).map((r) => records.get(r.id) ?? null)
  const covered = want.covers ? pages.filter((p): p is NonNullable<typeof p> => !!p?.cover) : []
  const parts = Array.from({ length: Math.ceil(covered.length / COVER_PAGES_IN) }, (_, i) => covered.slice(i * COVER_PAGES_IN, (i + 1) * COVER_PAGES_IN))
  const listed = await Promise.all(parts.map((part) => ctx.db.collection('assets').list({ where: { page: { in: part.map((p) => p.id) } }, limit: COVER_ASSETS_READ })))
  const cover = new Map(covered.map((p) => [p.cover, p.id]))
  const held = new Map(listed.flat().flatMap((a) => (cover.get(a.id) === a.page ? [[a.page, a.file] as const] : [])))
  const found = await Promise.all(
    covered.map(async (p) => {
      if (held.has(p.id)) return [p.id, held.get(p.id)!] as const
      const asset = await ctx.db.collection('assets').get(p.cover!)
      return asset?.page === p.id ? ([p.id, asset.file] as const) : null
    }),
  )
  const covers = Object.fromEntries(found.filter((f): f is readonly [string, FileRef] => f !== null))
  return {
    covers,
    coverYs: Object.fromEntries(pages.flatMap((p) => (p && covers[p.id] && typeof p.coverY === 'number' ? [[p.id, p.coverY] as const] : []))),
    excerpts: want.excerpts ? Object.fromEntries(pages.flatMap((p) => (p ? [[p.id, excerptOf(p.body)] as const] : [])).filter(([, text]) => text)) : {},
  }
}

function calculator(schema: DatabaseSchema, display: ViewDisplay): (rows: ViewRow[]) => Record<string, CalcValue> {
  const chosen = Object.entries(display.calculations ?? {}).flatMap(([key, calc]) => {
    const prop = key === 'title' ? null : schema.properties.find((p) => p.id === key)
    return key === 'title' || prop ? [{ key, calc, prop: prop ?? null }] : []
  })
  return (rows) =>
    Object.fromEntries(
      chosen.flatMap(({ key, calc, prop }) => {
        const value = calculate(calc, rows.map((r) => calcInput(prop, key === 'title' ? r.title : r.values[key])))
        return value ? [[key, value] as const] : []
      }),
    )
}

const GROUPED_VIEWS: ViewType[] = ['table', 'board', 'list', 'gallery', 'timeline']

function sectionsOf(prop: DatabaseProperty, sub: DatabaseProperty | null, rows: ViewRow[], calc: (rows: ViewRow[]) => Record<string, CalcValue>, by: GroupBy, prefix = ''): ViewSection[] {
  return groupsOf(prop, rows, by).map((g) => ({
    id: `${prefix}${g.id}`,
    value: g.id,
    label: g.label,
    color: g.color,
    count: g.rows.length,
    rows: g.rows.map((r) => r.id),
    calculations: calc(g.rows),
    ...(sub ? { sections: sectionsOf(sub, null, g.rows, calc, { ...by, display: { ...by.display, groupOrder: [], groupSort: undefined } }, `${g.id}/`) } : {}),
  }))
}

const POSTS_MAX = 300
const PREVIEW_CHARS = 600

function excerpt(body: string): { preview: string; more: boolean } {
  const text = body.replace(/<!--[\s\S]*?-->/g, '').replace(/\n{3,}/g, '\n\n').trim()
  if (text.length <= PREVIEW_CHARS) return { preview: text, more: false }
  const cut = text.lastIndexOf('\n\n', PREVIEW_CHARS)
  return { preview: (cut > PREVIEW_CHARS / 3 ? text.slice(0, cut) : `${text.slice(0, PREVIEW_CHARS).replace(/\s+\S*$/, '')} …`).trim(), more: true }
}

const POST_COMMENTS = 3
const POST_COMMENTS_READ = 300

async function postsOf(ctx: Ctx, rows: ViewRow[], cells: Map<string, CellRecord>, size: number): Promise<QueriedView['posts']> {
  const shown = rows.slice(0, size)
  const records = await recordsByIds(ctx, shown.map((r) => r.id))
  const pages = shown.map((r) => records.get(r.id) ?? null)
  const said = new Map<string, PostComment[]>()
  for (let i = 0; i < shown.length; i += IN_MAX) {
    const found = await ctx.db.collection('comments').list({ where: { page: { in: shown.slice(i, i + IN_MAX).map((r) => r.id) }, block: null, property: null, onWords: null } as never, orderBy: { field: 'createdAt', direction: 'desc' }, limit: POST_COMMENTS_READ })
    for (const c of found) said.set(c.page, [...(said.get(c.page) ?? []), { id: c.id, by: c.author ?? null, text: c.text, at: c.createdAt }])
  }
  return Object.fromEntries(
    pages.flatMap((p) => {
      const cell = p ? cells.get(p.id) : undefined
      const comments = said.get(p?.id ?? '') ?? []
      return p && cell ? [[p.id, { ...excerpt(p.body ?? ''), by: cell.createdBy ?? null, at: cell.createdAt, comments: comments.slice(0, POST_COMMENTS).reverse(), commentCount: comments.length }] as const] : []
    }),
  )
}

const blank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)

function sortKey(prop: DatabaseProperty | null, row: ViewRow, created: string): unknown {
  if (!prop) return created
  if (prop === TITLE) return row.title.toLowerCase()
  const v = row.values[prop.id] ?? null
  if (isComputed(prop)) return isCellError(v) ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v
  if (singleChoice(prop.type)) {
    const at = (prop.options ?? []).findIndex((o) => o.id === v)
    return at < 0 ? null : at
  }
  if (prop.type === 'checkbox') return v === true ? 1 : 0
  if (v && typeof v === 'object' && !Array.isArray(v)) return isCellError(v) || !('start' in v) ? null : v.start
  return v
}

function compare(a: unknown, b: unknown): number {
  if (blank(a)) return blank(b) ? 0 : 1
  if (blank(b)) return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'number') return -1
  if (typeof b === 'number') return 1
  return String(a).localeCompare(String(b))
}

const DAYS = new Map<string, Intl.DateTimeFormat>()

export function zoneOf(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return null
  try {
    if (!DAYS.has(raw)) DAYS.set(raw, new Intl.DateTimeFormat('en-CA', { timeZone: raw, year: 'numeric', month: '2-digit', day: '2-digit' }))
    return raw
  } catch {
    return null
  }
}

const dayIn = (iso: string, zone: string | null) => (zone && zoneOf(zone) && !Number.isNaN(Date.parse(iso)) ? DAYS.get(zone)!.format(new Date(iso)) : iso.slice(0, 10))

function matches(prop: DatabaseProperty, f: ViewFilter, row: ViewRow, zone: string | null = null): boolean {
  if (f.each && prop.type === 'rollup') {
    const items = rolledUp(row.values, prop.id)
    const one = { ...f, each: undefined }
    const hit = (item: string) => matches(prop, one, { ...row, values: { ...row.values, [prop.id]: item } }, zone)
    if (f.each === 'every') return items.length > 0 && items.every(hit)
    return f.each === 'any' ? items.some(hit) : !items.some(hit)
  }
  const raw = prop === TITLE ? row.title : (row.values[prop.id] ?? null)
  const v = isCellError(raw) ? null : raw
  if (prop.type === 'verification') return f.op === 'is' && verifiedState(v) === f.value
  if (f.op === 'empty') return prop.type === 'checkbox' ? v !== true : blank(v)
  if (f.op === 'filled') return prop.type === 'checkbox' ? v === true : !blank(v)
  const want = f.value
  const at = v && typeof v === 'object' && !Array.isArray(v) ? ('start' in v ? v.start : null) : v
  const daily = isDay(want) || (Array.isArray(want) && want.every(isDay))
  const start = (prop.type === 'created' || prop.type === 'edited') && typeof at === 'string' && daily ? dayIn(at, zone) : at
  const text = typeof start === 'string' || typeof start === 'number' ? String(start).toLowerCase() : null
  const word = typeof want === 'string' ? want.toLowerCase() : null
  const any = (w: ViewFilter['value']) => Array.isArray(v) && (Array.isArray(w) ? w.some((x) => (v as string[]).includes(x)) : (v as string[]).includes(w as string))
  switch (f.op) {
    case 'isNot':
      if (Array.isArray(v)) return !any(want)
      return blank(start) || (Array.isArray(want) ? !want.includes(start as string) : start !== want)
    case 'hasNot':
      return !any(want)
    case 'notContains':
      return text === null || word === null || !text.includes(word)
    case 'startsWith':
      return text !== null && word !== null && text.startsWith(word)
    case 'endsWith':
      return text !== null && word !== null && text.endsWith(word)
    case 'between':
      return !blank(start) && Array.isArray(want) && (start as string) >= want[0]! && (start as string) <= want[1]!
    case 'group':
      return prop.type === 'status' && isGroup(want) && groupIds(prop, want).includes(start as string)
    case 'is':
      if (prop.type === 'checkbox') return (v === true) === want
      if (isComputed(prop) && typeof v === 'number' && typeof want === 'string' && want.trim() && Number.isFinite(Number(want))) return v === Number(want)
      if (isComputed(prop) && typeof v === 'string' && typeof want === 'string') return v.toLowerCase() === want.toLowerCase()
      if (Array.isArray(v)) return Array.isArray(want) ? want.some((w) => (v as string[]).includes(w as string)) : (v as string[]).includes(want as string)
      if (Array.isArray(want)) return want.includes(start as string)
      return start === want
    case 'has':
      return Array.isArray(v) && (Array.isArray(want) ? want.some((w) => (v as string[]).includes(w as string)) : (v as string[]).includes(want as string))
    case 'contains':
      return (typeof start === 'string' || typeof start === 'number') && typeof want === 'string' && String(start).toLowerCase().includes(want.toLowerCase())
    case 'gt':
    case 'after':
      return !blank(start) && (start as number | string) > (want as number | string)
    case 'gte':
      return !blank(start) && (start as number | string) >= (want as number | string)
    case 'lt':
    case 'before':
      return !blank(start) && (start as number | string) < (want as number | string)
    case 'lte':
      return !blank(start) && (start as number | string) <= (want as number | string)
  }
  return false
}

export function rowMatches(schema: DatabaseSchema, filters: ViewFilter[], row: ViewRow, zone: string | null, me: string | null = null): boolean {
  const scope = scopeOf(zone, me)
  return filters.every((f) => {
    const prop = schema.properties.find((p) => p.id === f.property) ?? (f.property === 'title' ? TITLE : null)
    return !prop || matches(prop, resolveFilter(f, scope), row, zone)
  })
}

export async function matchingRows(ctx: Ctx, database: string, filters: ViewFilter[], zone: string | null, max: number): Promise<ViewRow[]> {
  const { page, schema, policies } = await databaseById(ctx, database)
  const { where, tests } = compile(schema, page.id, { filters, match: 'and', groups: [] }, '', scopeOf(zone, ctx.user.id), queryableBy(await levelsOf(ctx, policies)))
  const fetched: CellRecord[] = []
  for (let offset = 0; offset < ROWS_MAX; offset += ROWS_PAGE) {
    const batch = await ctx.db.collection('cells').list({ where: where as never, orderBy: { field: 'position', direction: 'asc' }, limit: ROWS_PAGE, offset })
    fetched.push(...batch)
    if (batch.length < ROWS_PAGE || (!tests.length && fetched.length >= max)) break
  }
  const relations = new Map<string, RelationRecord>()
  if (schema.properties.some((p) => p.type === 'relation')) {
    const ids = fetched.map((c) => c.page)
    for (let i = 0; i < ids.length; i += IN_MAX) {
      for (const r of await ctx.db.collection('relationCells').list({ where: { database: page.id, page: { in: ids.slice(i, i + IN_MAX) } }, limit: IN_MAX })) relations.set(r.page, r)
    }
  }
  const rows: ViewRow[] = await withComputed(ctx, schema, fetched.map((c) => ({ id: c.page, title: c.title, icon: c.icon ?? null, values: valuesOf(schema, c, relations.get(c.page) ?? null) })))
  return rows.filter((r) => tests.every((t) => t(r))).slice(0, max)
}

export type GroupBy = { display: ViewDisplay; today: string; linked: Record<string, { title: string }> }

const RELATIVE = ['earlier', 'last30', 'last7', 'yesterday', 'today', 'tomorrow', 'next7', 'next30', 'later'] as const

export function dateGroup(day: string, by: ViewDisplay['groupDate'], today: string): string {
  switch (by) {
    case 'day':
      return day
    case 'week': {
      const at = Date.parse(`${day}T00:00:00Z`)
      return new Date(at - ((new Date(at).getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10)
    }
    case 'month':
      return day.slice(0, 7)
    case 'year':
      return day.slice(0, 4)
    default: {
      const days = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS)
      if (days === 0) return 'today'
      if (days === 1) return 'tomorrow'
      if (days === -1) return 'yesterday'
      if (days > 0) return days <= 7 ? 'next7' : days <= 30 ? 'next30' : 'later'
      return days >= -7 ? 'last7' : days >= -30 ? 'last30' : 'earlier'
    }
  }
}

export function numberGroup(n: number, step: number): string {
  return String(Number((Math.floor(n / step) * step).toPrecision(12)))
}

const textOfValue = (v: CellValue): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null)

function groupsOf(prop: DatabaseProperty, rows: ViewRow[], by: GroupBy = { display: {}, today: new Date().toISOString().slice(0, 10), linked: {} }): ViewGroup[] {
  const groups: ViewGroup[] = []
  const add = (id: string, label: string, color: string | null, test: (v: CellValue) => boolean) => groups.push({ id, label, color, rows: rows.filter((r) => test(r.values[prop.id] ?? null)) })
  const keyed = (keyOf: (v: CellValue) => string[], labelOf: (key: string) => string, order: (a: string, b: string) => number) => {
    add(NO_VALUE, '', null, (v) => !keyOf(v).length)
    const keys = [...new Set(rows.flatMap((r) => keyOf(r.values[prop.id] ?? null)))].sort(order)
    for (const k of keys) add(k, labelOf(k), null, (v) => keyOf(v).includes(k))
  }
  if (singleChoice(prop.type) || prop.type === 'multi') {
    add(NO_VALUE, '', null, (v) => (Array.isArray(v) ? v.length === 0 : !v))
    for (const o of prop.options ?? []) add(o.id, o.label, o.color, (v) => (Array.isArray(v) ? (v as string[]).includes(o.id) : v === o.id))
  } else if (prop.type === 'checkbox') {
    add('false', '', null, (v) => v !== true)
    add('true', '', null, (v) => v === true)
  } else if (prop.type === 'date') {
    const keyOf = (v: CellValue) => (v && typeof v === 'object' && !Array.isArray(v) && 'start' in v ? [dateGroup(v.start, by.display.groupDate, by.today)] : [])
    const relative = !by.display.groupDate || by.display.groupDate === 'relative'
    const rank = (k: string) => (RELATIVE as readonly string[]).indexOf(k)
    keyed(keyOf, (k) => k, (a, b) => (relative ? rank(a) - rank(b) : a.localeCompare(b)))
  } else if (prop.type === 'number') {
    const step = by.display.groupStep ?? 10
    keyed((v) => (typeof v === 'number' ? [numberGroup(v, step)] : []), (k) => k, (a, b) => Number(a) - Number(b))
  } else if (prop.type === 'relation') {
    const title = (k: string) => by.linked[k]?.title ?? k
    keyed((v) => (Array.isArray(v) ? (v as string[]) : []), title, (a, b) => title(a).localeCompare(title(b)))
  } else if (prop.type === 'person') {
    add(NO_VALUE, '', null, (v) => !Array.isArray(v) || v.length === 0)
    const people = [...new Set(rows.flatMap((r) => (Array.isArray(r.values[prop.id]) ? (r.values[prop.id] as string[]) : [])))]
    for (const p of people) add(p, p, null, (v) => Array.isArray(v) && (v as string[]).includes(p))
  } else {
    keyed((v) => {
      const text = textOfValue(v)
      return text ? [text] : []
    }, (k) => k, (a, b) => a.localeCompare(b))
  }
  return sortGroups(groups, by.display)
}

export function sortGroups<T extends { id: string; label: string }>(groups: T[], display: ViewDisplay): T[] {
  const none = groups.filter((g) => g.id === NO_VALUE)
  const rest = groups.filter((g) => g.id !== NO_VALUE)
  if (display.groupSort === 'asc' || display.groupSort === 'desc') {
    const sorted = [...rest].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
    return [...none, ...(display.groupSort === 'desc' ? sorted.reverse() : sorted)]
  }
  const order = display.groupOrder ?? []
  if (!order.length) return groups
  const rank = (id: string) => {
    const at = order.indexOf(id)
    return at < 0 ? order.length : at
  }
  return groups.map((g, i) => ({ g, i })).sort((a, b) => rank(a.g.id) - rank(b.g.id) || a.i - b.i).map(({ g }) => g)
}

function ordering(schema: DatabaseSchema, sorts: ViewSort[], queryable: (p: DatabaseProperty) => boolean = () => true) {
  const sorted = sorts.map((s) => ({ ...s, prop: s.property === 'created' ? null : s.property === 'title' ? TITLE : (schema.properties.find((p) => p.id === s.property) ?? undefined) })).filter((s) => s.prop !== undefined)
  const inSql = sorted.length <= 2 && sorted.every((s) => s.prop === null || s.prop === TITLE || (SQL_SORTED.includes(s.prop!.type) && queryable(s.prop!)))
  const orderBy = inSql
    ? [...sorted.map((s) => ({ field: s.prop === null ? 'createdAt' : fieldOf(s.prop!), direction: s.direction })), { field: 'position', direction: 'asc' as const }].slice(0, 3)
    : [{ field: 'position', direction: 'asc' as const }]
  return { sorted, inSql, orderBy }
}

type QueryInput = { database: string; view?: string | null; search?: string | null; timeZone?: string | null; today?: string | null; mine?: boolean; posts?: number | null; shown?: number | null; holder?: string | null; from?: number | null }
export type LoadedDatabase = { page: PageState; schema: DatabaseSchema; policies: FieldPolicies; levels: Levels; all: ViewState[]; may: boolean }

export async function loadDatabase(ctx: Ctx, database: string, holder: string | null, write: boolean): Promise<LoadedDatabase> {
  const [db, own, shared, may] = await Promise.all([
    databaseById(ctx, database).then(async (db) => ({ ...db, levels: await levelsOf(ctx, db.policies) })),
    holder ? viewsOf(ctx, database, holder) : [],
    viewsOf(ctx, database),
    write ? canWrite(ctx, database) : false,
  ])
  return { ...db, all: own.length ? own : shared, may }
}

export async function queryView(ctx: Ctx, input: QueryInput): Promise<QueriedView> {
  const holder = holderOf(input.holder)
  const [loaded, pref] = await Promise.all([loadDatabase(ctx, input.database, holder, true), input.view && input.mine ? prefOf(ctx, input.view) : null])
  return viewOf(ctx, input, loaded, pref, false)
}

export async function leanView(ctx: Ctx, loading: Promise<LoadedDatabase>, view: string): Promise<QueriedView> {
  const [loaded, pref] = await Promise.all([loading, prefOf(ctx, view)])
  return viewOf(ctx, { database: loaded.page.id, view, mine: true }, loaded, pref, true)
}

async function viewOf(ctx: Ctx, input: QueryInput, loaded: LoadedDatabase, pref: PrefRecord | null, lean: boolean): Promise<QueriedView> {
  const zone = zoneOf(input.timeZone)
  const holder = holderOf(input.holder)
  const { page, schema, policies, levels, all, may } = loaded
  const asked = input.view && !all.some((v) => v.id === input.view) ? await ctx.db.collection('views').get(input.view) : null
  const picked = input.view ? (all.find((v) => v.id === input.view) ?? (asked?.database === page.id ? viewState(asked) : undefined)) : undefined
  const saved = picked ?? all[0] ?? { id: '', name: 'Table', type: 'table' as const, position: 0, filters: [], sorts: [], match: 'and' as const, groups: [], personal: false, groupBy: null, shown: [], layout: { order: [], sizes: {} }, dateBy: null, endBy: null, coverBy: 'page' as const, chart: null, subGroupBy: null, display: {}, openIn: 'side' as const, limit: null, description: null, tiles: [] }
  const mine = saved.id && input.mine ? (saved.id === input.view ? pref : await prefOf(ctx, saved.id)) : null
  const view = mine?.query ? { ...saved, ...keptQuery(schema, mine.query), personal: true } : saved
  const { where, tests } = compile(schema, page.id, filteringOf(view), input.search?.trim().slice(0, 200) ?? '', { ...scopeOf(zone, ctx.user.id, input.today), page: holder ? holder.split(':')[0]! : null }, queryableBy(levels))
  const { sorted, inSql, orderBy } = ordering(schema, view.sorts, queryableBy(levels))
  const subLink = linking(schema, page.id, schema.subItems)
  const carded = !!subLink && CARD_VIEWS.includes(view.type) && schema.subItems?.display === 'nested' && atLeast(levels(subLink), 'read')
  const include = view.display.subItemFilter ?? (carded ? 'parents' : 'both')
  const parentOf = include !== 'both' ? subLink : null
  const fetched: CellRecord[] = []
  const created = new Map<string, string>()
  const seen = new Set<string>()
  const from = Math.max(0, Math.floor(input.from ?? 0))
  const mixing = view.display.mixed === true && (schema.sources ?? []).length > 0 && page.status === 'active'
  const inMemory = mixing || tests.length > 0 || !inSql || !!parentOf
  const bare = lean && !inMemory
  const targets: Targets = new Map()
  const readRows = async (offset: number, limit: number) => {
    if (page.status !== 'active') return { read: 0, kept: [] }
    const batch = await ctx.db.collection('cells').list({ where: where as never, orderBy: orderBy as never, limit, offset })
    const fresh = batch.filter((c) => !seen.has(c.id))
    for (const c of fresh) seen.add(c.id), created.set(c.page, c.createdAt)
    if (bare) {
      fetched.push(...fresh)
      return { read: batch.length, kept: fresh.map((c): ViewRow => ({ id: c.page, title: c.title, icon: c.icon ?? null, values: {} })) }
    }
    const relations = new Map<string, RelationRecord>()
    if (schema.properties.some((p) => p.type === 'relation')) {
      const ids = fresh.map((c) => c.page)
      const chunks: string[][] = []
      for (let i = 0; i < ids.length; i += IN_MAX) chunks.push(ids.slice(i, i + IN_MAX))
      for (const r of (await Promise.all(chunks.map((chunk) => ctx.db.collection('relationCells').list({ where: { database: page.id, page: { in: chunk } }, limit: IN_MAX })))).flat()) relations.set(r.page, r)
    }
    const computed: ViewRow[] = await withComputed(ctx, schema, fresh.map((c) => ({ id: c.page, title: c.title, icon: c.icon ?? null, values: valuesOf(schema, c, relations.get(c.page) ?? null) })), targets)
    const kept = computed.filter((r) => tests.every((t) => t(r)) && (!parentOf || linkIds(r.values[parentOf.id]).length > 0 === (include === 'subs')))
    const passed = new Set(kept.map((r) => r.id))
    fetched.push(...fresh.filter((c) => passed.has(c.page)))
    return { read: batch.length, kept }
  }
  const sorting = (a: ViewRow, b: ViewRow) => {
    for (const s of sorted) {
      const d = compare(sortKey(s.prop!, a, created.get(a.id) ?? ''), sortKey(s.prop!, b, created.get(b.id) ?? ''))
      if (d) return s.direction === 'asc' ? d : -d
    }
    return 0
  }
  const scanned = await scanRows({ from: mixing ? 0 : from, window: mixing ? SCAN_MAX : ROWS_MAX, step: ROWS_PAGE, scanMax: SCAN_MAX, inMemory, order: inSql ? null : sorting, read: readRows, count: lean ? async () => 0 : () => ctx.db.collection('cells').count(where as never) })
  const mixed = mixing ? await mixedRows(ctx, schema, schema.sources ?? [], memoryTest(schema, filteringOf(view), { ...scopeOf(zone, ctx.user.id, input.today), page: null }), input.search?.trim().slice(0, 200) ?? '', created) : null
  const merged = mixed ? (sorted.length ? [...scanned.all, ...mixed.rows].sort(sorting) : [...scanned.all, ...mixed.rows]) : null
  const matching = merged ? merged.length : scanned.matching
  const truncated = scanned.truncated || !!mixed?.truncated
  let rows: ViewRow[] = merged ? merged.slice(from, from + ROWS_MAX) : scanned.rows
  const more = merged ? from + rows.length < merged.length : scanned.more
  const everyRow = merged ?? scanned.all
  const grouping = view.groupBy && GROUPED_VIEWS.includes(view.type) ? (schema.properties.find((p) => p.id === view.groupBy) ?? null) : null
  const groupProp = view.type === 'board' ? grouping : null
  const subProp = grouping && view.subGroupBy && view.type !== 'board' ? (schema.properties.find((p) => p.id === view.subGroupBy) ?? null) : null
  const calc = calculator(schema, view.display)
  const calculations = lean ? {} : calc(everyRow)
  const total = rows.length
  const allRows = rows
  if (view.limit && LIMITED.includes(view.type) && !grouping) rows = rows.slice(0, Math.max(view.limit, Math.min(input.shown ?? 0, ROWS_MAX)))
  const preview = view.display.cardPreview ?? (view.type === 'gallery' ? (view.coverBy === 'none' ? 'none' : 'cover') : 'none')
  const noCards = { covers: {}, coverYs: {}, excerpts: {} }
  const [linked, cards, tiles, posts, subRows] = lean
    ? [{}, noCards, null, {}, {}]
    : await Promise.all([
        linkedTitles(ctx, schema, rows),
        view.type === 'gallery' || view.type === 'board' ? cardsOf(ctx, rows, { covers: preview === 'cover', excerpts: preview === 'content' }) : noCards,
        view.type === 'dashboard' ? tilesOf(ctx, input, schema, view, all, zone, view.filters.length || view.groups.length || input.search?.trim() ? new Set(everyRow.map((r) => r.id)) : null) : null,
        view.type === 'feed' ? postsOf(ctx, rows, new Map(fetched.map((c) => [c.page, c])), Math.min(POSTS_MAX, Math.max(1, Math.floor(input.posts ?? 30)))) : {},
        carded && include === 'parents' ? subRowsOf(ctx, page.id, subLink!, rows.map((r) => r.id)) : {},
      ])
  const groupBy: GroupBy = { display: view.display, today: scopeOf(zone, ctx.user.id, input.today).today, linked }
  const laneProp = groupProp && view.subGroupBy && view.subGroupBy !== groupProp.id ? (schema.properties.find((p) => p.id === view.subGroupBy) ?? null) : null
  const chart = view.type === 'chart' && !lean ? chartOf(schema, fitChart(schema, view.chart), everyRow, (iso) => dayIn(iso, zone)) : null
  const colors = lean ? {} : colorsOf(schema, view.display.colors, rows, scopeOf(zone, ctx.user.id, input.today))
  return {
    database: { id: page.id, title: page.title, description: schema.description ?? null, writable: page.status === 'active' && !page.locked && may, adds: page.status === 'active' && !page.locked && (may || (await addsRows(ctx, page.id))) },
    properties: schema.properties,
    propertyAccess: propertyAccessOf(schema, policies),
    myAccess: Object.fromEntries(schema.properties.map((p) => [p.id, levels(p)])),
    views: all,
    view,
    rows,
    groups: groupProp && !lean ? groupsOf(groupProp, rows, groupBy) : null,
    sections: grouping && !lean ? sectionsOf(grouping, subProp, allRows, calc, groupBy) : null,
    lanes: laneProp && !lean ? groupsOf(laneProp, rows, { ...groupBy, display: { ...groupBy.display, groupOrder: [], groupSort: undefined } }).map((g) => ({ id: g.id, label: g.label, color: g.color, rows: g.rows.map((r) => r.id) })) : null,
    calculations,
    linked,
    ...cards,
    chart,
    posts,
    colors,
    pageLayout: schema.pageLayout ?? null,
    truncated,
    total,
    from,
    more,
    matching,
    subItems: linking(schema, page.id, schema.subItems) ? schema.subItems! : null,
    subRows,
    dependencies: linking(schema, page.id, schema.dependencies) ? schema.dependencies! : null,
    tiles,
    rowAccess: schema.rowAccess ?? [],
    mixable: (schema.sources ?? []).length > 0,
  }
}

const CHOICES = 50
const PICKED_MAX = RELATIONS_MAX

const SHOWN_MAX = 5

async function shownCells(ctx: Ctx, schema: DatabaseSchema, database: string, cells: CellRecord[], ids: string[]): Promise<Map<string, string[]>> {
  const props = ids.map((id) => schema.properties.find((p) => p.id === id)).filter((p): p is DatabaseProperty => !!p)
  if (!props.length || !cells.length) return new Map()
  const relations = new Map<string, RelationRecord>()
  if (props.some((p) => p.type === 'relation')) for (const r of await ctx.db.collection('relationCells').list({ where: { database, page: { in: cells.map((c) => c.page) } }, limit: IN_MAX })) relations.set(r.page, r)
  const rows = await withComputed(ctx, schema, cells.map((c) => ({ id: c.page, title: c.title, values: valuesOf(schema, c, relations.get(c.page) ?? null) })))
  const people = [...new Set(rows.flatMap((r) => props.filter((p) => p.type === 'person' || p.type === 'createdBy' || p.type === 'editedBy').flatMap((p) => personIds(r.values[p.id]))))]
  const names = new Map((people.length ? await ctx.people.list({ ids: people }) : []).map((p) => [p.id, p.name]))
  const linked = props.some((p) => p.type === 'relation') ? await linkedTitles(ctx, { properties: props }, rows) : {}
  return new Map(rows.map((r) => [r.id, props.map((p) => previewText(p, r.values[p.id] ?? null, linked, names))]))
}

export async function relationChoices(ctx: Ctx, input: { database: string; search?: string | null; ids?: unknown; browse: boolean; properties?: unknown }, choices = CHOICES): Promise<{ rows: { id: string; title: string; icon: string | null; cells?: string[] }[]; more: boolean }> {
  const { page, schema } = await databaseById(ctx, input.database)
  const base = { database: page.id, status: 'active', template: null }
  const ids = Array.isArray(input.ids) ? [...new Set(input.ids.filter((x): x is string => typeof x === 'string' && !!x))].slice(0, PICKED_MAX) : []
  const search = input.search?.trim().slice(0, 200) ?? ''
  const [listed, picked] = await Promise.all([
    input.browse ? ctx.db.collection('cells').list({ where: { ...base, ...(search ? { title: { contains: search } } : {}) } as never, orderBy: { field: 'position', direction: 'asc' }, limit: choices + 1 }) : [],
    ids.length ? ctx.db.collection('cells').list({ where: { ...base, page: { in: ids } } as never, limit: PICKED_MAX }) : [],
  ])
  const shown = listed.slice(0, choices)
  const all = [...shown, ...picked.filter((c) => !shown.some((s) => s.page === c.page))]
  const wanted = Array.isArray(input.properties) ? input.properties.filter((x): x is string => typeof x === 'string').slice(0, SHOWN_MAX) : []
  const cells = wanted.length ? await shownCells(ctx, schema, page.id, picked, wanted) : new Map<string, string[]>()
  const rows = all.map((c) => ({ id: c.page, title: c.title, icon: c.icon ?? null, ...(cells.has(c.page) ? { cells: cells.get(c.page)! } : {}) }))
  return { rows, more: listed.length > choices }
}

export type DatabasePreview = { id: string; title: string; icon: string | null; columns: string[]; rows: { id: string; title: string; icon: string | null; cells: string[] }[]; total: number; truncated: boolean }

const PREVIEW_DATABASES = 50
const PREVIEW_CHILDREN = 20
const PREVIEW_COLUMNS = 4
const PREVIEW_ROWS = 8
const NAMED_DATABASE = /\(\/pages\/([0-9A-Za-z-]{1,64}) "database"\)/g
const NAMED_LINKED = /\(\/pages\/([0-9A-Za-z-]{1,64}) "linked"\)/g

const personIds = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : typeof v === 'string' ? [v] : [])

export function previewText(prop: DatabaseProperty, value: CellValue, linked: QueriedView['linked'], names: Map<string, string>): string {
  if (value === null || value === undefined || value === '') return ''
  if (isCellError(value)) return `⚠ ${value.error}`
  if (prop.type === 'createdBy' || prop.type === 'editedBy') return typeof value === 'string' ? (names.get(value) ?? '') : ''
  if (prop.type === 'uniqueId') return typeof value === 'number' ? idText(prop, value) : ''
  if (prop.type === 'files') return Array.isArray(value) ? (value as CellFile[]).map((f) => f.file?.name ?? f.link?.name ?? '').join(', ') : ''
  if (prop.type === 'verification') return verifiedState(value) === 'verified' ? '✓' : ''
  if (prop.type === 'button') return ''
  if (isComputed(prop)) return value === true ? '✓' : value === false ? '' : String(value)
  if (singleChoice(prop.type)) return (prop.options ?? []).find((o) => o.id === value)?.label ?? ''
  if (prop.type === 'multi') return (value as string[]).map((id) => (prop.options ?? []).find((o) => o.id === id)?.label).filter(Boolean).join(', ')
  if (prop.type === 'checkbox') return value === true ? '✓' : ''
  if (prop.type === 'date') {
    const d = value as { start: string; end: string | null }
    return d.end ? `${d.start} → ${d.end}` : d.start
  }
  if (prop.type === 'person') return (value as string[]).map((id) => names.get(id)).filter(Boolean).join(', ')
  if (prop.type === 'relation') return (value as string[]).map((id) => linked[id]?.title).filter(Boolean).join(', ')
  if (prop.type === 'number' && typeof value === 'number') return prop.format === 'percent' ? `${value} %` : prop.format === 'euro' ? `€ ${value}` : prop.format === 'dollar' ? `$ ${value}` : String(value)
  return String(value)
}

async function firstRows(ctx: Ctx, db: PageState, schema: DatabaseSchema, view: ViewState | undefined, levels: Levels): Promise<{ rows: ViewRow[]; total: number; truncated: boolean }> {
  const queryable = queryableBy(levels)
  const { where, tests } = compile(schema, db.id, filteringOf(view), '', scopeOf(null, ctx.user.id), queryable)
  const { inSql, orderBy } = ordering(schema, view?.sorts ?? [], queryable)
  if (tests.length || !inSql) {
    const queried = await queryView(ctx, { database: db.id, view: view?.id ?? null })
    return { rows: queried.rows.slice(0, PREVIEW_ROWS), total: queried.rows.length, truncated: queried.truncated }
  }
  const [cells, total] = await Promise.all([ctx.db.collection('cells').list({ where: where as never, orderBy: orderBy as never, limit: PREVIEW_ROWS }), ctx.db.collection('cells').count(where as never)])
  const relations = new Map<string, RelationRecord>()
  if (cells.length && schema.properties.some((p) => p.type === 'relation')) {
    for (const r of await ctx.db.collection('relationCells').list({ where: { database: db.id, page: { in: cells.map((c) => c.page) } }, limit: PREVIEW_ROWS })) relations.set(r.page, r)
  }
  return { rows: await withComputed(ctx, schema, cells.map((c) => ({ id: c.page, title: c.title, icon: c.icon ?? null, values: valuesOf(schema, c, relations.get(c.page) ?? null) }))), total, truncated: false }
}

export async function previewsOf(ctx: Ctx, page: PageState): Promise<DatabasePreview[]> {
  const [{ body }, children] = await Promise.all([hydrate(ctx, page), ctx.db.collection('pages').list({ where: { parent: page.id, kind: 'database', status: 'active' }, orderBy: { field: 'position', direction: 'desc' }, limit: PREVIEW_CHILDREN })])
  const named = [...new Set([...body.matchAll(NAMED_DATABASE)].map((m) => m[1]!))]
  const linkedIds = new Set([...body.matchAll(NAMED_LINKED)].map((m) => m[1]!))
  const ids = [...new Set([...named, ...children.map((c) => c.id), ...linkedIds])].slice(0, PREVIEW_DATABASES)
  const listed = new Map(children.map((c) => [c.id, c]))
  const found = await Promise.all(
    ids.map(async (id) => {
      const record = listed.get(id) ?? (await ctx.db.collection('pages').get(id))
      if (!record || record.kind !== 'database' || (record.parent !== page.id && !linkedIds.has(record.id)) || record.status !== 'active') return null
      const db = pageState(record)
      const schema = schemaOf(record)
      const [levels, [view]] = await Promise.all([levelsOf(ctx, policiesOf(record.fieldAccess)), viewsOf(ctx, db.id)])
      const shown = (view?.shown.length ? view.shown.map((sid) => schema.properties.find((p) => p.id === sid)).filter((p): p is DatabaseProperty => !!p) : schema.properties).slice(0, PREVIEW_COLUMNS)
      return { db, shown, ...(await firstRows(ctx, db, schema, view, levels)) }
    }),
  )
  const read = found.filter((f): f is NonNullable<typeof f> => f !== null)
  const people = [...new Set(read.flatMap((f) => f.rows.flatMap((r) => f.shown.filter((p) => p.type === 'person' || p.type === 'createdBy' || p.type === 'editedBy').flatMap((p) => personIds(r.values[p.id])))))]
  const names = new Map((people.length ? await ctx.people.list({ ids: people }) : []).map((p) => [p.id, p.name]))
  const linked = await linkedTitles(ctx, { properties: read.flatMap((f) => f.shown) }, read.flatMap((f) => f.rows))
  return read.map(({ db, shown, rows, total, truncated }) => ({
    id: db.id,
    title: db.title,
    icon: db.icon ?? null,
    columns: shown.map((p) => p.name),
    rows: rows.map((r) => ({ id: r.id, title: r.title, icon: r.icon, cells: shown.map((p) => previewText(p, r.values[p.id] ?? null, linked, names)) })),
    total,
    truncated,
  }))
}

const csvCell = (raw: string) => {
  const v = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

export async function databaseCsv(ctx: Ctx, id: string): Promise<string> {
  const { page, schema } = await databaseById(ctx, id)
  const fetched: CellRecord[] = []
  for (let offset = 0; offset < ROWS_MAX; offset += ROWS_PAGE) {
    const batch = await ctx.db.collection('cells').list({ where: { database: page.id, status: 'active', template: null } as never, orderBy: { field: 'position', direction: 'asc' }, limit: ROWS_PAGE, offset })
    fetched.push(...batch)
    if (batch.length < ROWS_PAGE) break
  }
  const relations = new Map<string, RelationRecord>()
  if (schema.properties.some((p) => p.type === 'relation')) {
    const ids = fetched.map((c) => c.page)
    for (let i = 0; i < ids.length; i += IN_MAX) {
      for (const r of await ctx.db.collection('relationCells').list({ where: { database: page.id, page: { in: ids.slice(i, i + IN_MAX) } }, limit: IN_MAX })) relations.set(r.page, r)
    }
  }
  const rows: ViewRow[] = await withComputed(ctx, schema, fetched.map((c) => ({ id: c.page, title: c.title, icon: c.icon ?? null, values: valuesOf(schema, c, relations.get(c.page) ?? null) })))
  const people = [...new Set(rows.flatMap((r) => schema.properties.filter((p) => p.type === 'person' || p.type === 'createdBy' || p.type === 'editedBy').flatMap((p) => personIds(r.values[p.id]))))]
  const names = new Map((people.length ? await ctx.people.list({ ids: people }) : []).map((p) => [p.id, p.name]))
  const linked = await linkedTitles(ctx, schema, rows)
  const lines = [['Title', ...schema.properties.map((p) => p.name)], ...rows.map((r) => [r.title, ...schema.properties.map((p) => previewText(p, r.values[p.id] ?? null, linked, names))])]
  return lines.map((l) => l.map(csvCell).join(',')).join('\r\n')
}
