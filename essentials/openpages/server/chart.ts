import { OpenBaseError } from '@openbase/app-sdk/server'
import { CHART_HEIGHTS, CHART_KINDS, CHART_MEASURES, CHART_ORDERS, CHART_PALETTES, CHART_STEPS, type ChartSpec, type DatabaseProperty, type DatabaseSchema, type PropertyType } from '../openbase.app'
import { isCellError } from './computed'

export type ChartGroup = { id: string; label: string; color: string | null; value: number; rows: number; ids: string[]; parts?: number[] }
export type ChartStack = { id: string; label: string; color: string | null }
export type ChartData = { by: PropertyType | null; groups: ChartGroup[]; total: number; more: boolean; stackedBy?: PropertyType; stacks?: ChartStack[] }
type Row = { id?: string; values: Record<string, unknown> }
const IDS_MAX = 50
const NAME_MAX = 60

export const CHART_NONE = '__none'
const GROUPS_MAX = 200
const STACKS_MAX = 12
const CHOICES: PropertyType[] = ['select', 'status', 'multi']
const PEOPLE: PropertyType[] = ['person', 'createdBy', 'editedBy']
const DATES: PropertyType[] = ['date', 'created', 'edited']
const TEXTS: PropertyType[] = ['text', 'email', 'phone', 'place', 'url']
export const CHART_GROUPABLE: PropertyType[] = [...CHOICES, ...PEOPLE, ...DATES, 'checkbox', ...TEXTS]
export const CHART_MEASURABLE: PropertyType[] = ['number', 'formula', 'rollup']
const DAY_MS = 86_400_000

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v)

export function defaultChart(schema: DatabaseSchema): ChartSpec {
  const by = schema.properties.find((p) => p.type === 'status') ?? schema.properties.find((p) => p.type === 'select') ?? schema.properties.find((p) => CHART_GROUPABLE.includes(p.type))
  return { kind: 'column', groupBy: by?.id ?? null, step: 'month', measure: 'count', of: null, order: 'property', labels: false, legend: true, hideEmpty: false }
}

export function fitChart(schema: DatabaseSchema, spec: ChartSpec | null | undefined): ChartSpec {
  const base = { ...defaultChart(schema), ...(spec ?? {}) }
  const by = base.groupBy ? schema.properties.find((p) => p.id === base.groupBy) : null
  const of = base.of ? schema.properties.find((p) => p.id === base.of) : null
  const stack = base.stackBy ? schema.properties.find((p) => p.id === base.stackBy) : null
  return {
    ...base,
    groupBy: by && CHART_GROUPABLE.includes(by.type) ? by.id : null,
    stackBy: stack && CHART_GROUPABLE.includes(stack.type) && stack.id !== by?.id ? stack.id : null,
    ...(base.measure !== 'count' && !(of && CHART_MEASURABLE.includes(of.type)) ? { measure: 'count' as const, of: null } : {}),
  }
}

export function cleanChart(schema: DatabaseSchema, raw: unknown, before: ChartSpec | null | undefined): ChartSpec {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('A chart is described by an object')
  const given = raw as Record<string, unknown>
  const next: ChartSpec = { ...defaultChart(schema), ...(before ?? {}) }
  if (given.kind !== undefined) {
    if (!oneOf(CHART_KINDS, given.kind)) throw invalid('A chart is a column, bar, line, donut or number chart', ['kind'])
    next.kind = given.kind
  }
  if (given.groupBy !== undefined) {
    if (given.groupBy === null) next.groupBy = null
    else {
      const p = schema.properties.find((x) => x.id === given.groupBy)
      if (!p || !CHART_GROUPABLE.includes(p.type)) throw invalid('A chart groups rows by a select, status, people, date, checkbox or text property', ['groupBy'])
      next.groupBy = p.id
    }
  }
  if (given.stackBy !== undefined) {
    if (given.stackBy === null || given.stackBy === '') next.stackBy = null
    else {
      const p = schema.properties.find((x) => x.id === given.stackBy)
      if (!p || !CHART_GROUPABLE.includes(p.type)) throw invalid('A chart stacks its bars by a select, status, people, date, checkbox or text property', ['stackBy'])
      next.stackBy = p.id
    }
  }
  if (next.stackBy && next.stackBy === next.groupBy) throw invalid('A chart stacks by another property than it groups by', ['stackBy'])
  if (given.palette !== undefined) {
    if (!oneOf(CHART_PALETTES, given.palette)) throw invalid('A chart is coloured automatically, colourfully or in one colour', ['palette'])
    next.palette = given.palette
  }
  if (given.step !== undefined) {
    if (!oneOf(CHART_STEPS, given.step)) throw invalid('Dates are grouped by day, week, month or year', ['step'])
    next.step = given.step
  }
  if (given.measure !== undefined) {
    if (!oneOf(CHART_MEASURES, given.measure)) throw invalid('A chart counts rows or takes the sum, average, minimum or maximum of a number', ['measure'])
    next.measure = given.measure
  }
  if (given.of !== undefined) {
    if (given.of === null) next.of = null
    else {
      const p = schema.properties.find((x) => x.id === given.of)
      if (!p || !CHART_MEASURABLE.includes(p.type)) throw invalid('A chart measures a number, formula or rollup property', ['of'])
      next.of = p.id
    }
  }
  if (next.measure !== 'count' && !next.of) throw invalid('Name the number property the chart measures', ['of'])
  if (next.measure === 'count') next.of = null
  if (given.order !== undefined) {
    if (!oneOf(CHART_ORDERS, given.order)) throw invalid('Groups are sorted as the property orders them, or by value', ['order'])
    next.order = given.order
  }
  if (given.height !== undefined) {
    if (!oneOf(CHART_HEIGHTS, given.height)) throw invalid('A chart is small, medium or large', ['height'])
    next.height = given.height
  }
  for (const name of ['xName', 'yName'] as const) {
    if (given[name] === undefined) continue
    if (given[name] !== null && typeof given[name] !== 'string') throw invalid(`${name} is text`, [name])
    const text = typeof given[name] === 'string' ? given[name].trim().slice(0, NAME_MAX) : ''
    if (text) next[name] = text
    else delete next[name]
  }
  for (const flag of ['labels', 'legend', 'hideEmpty', 'omitZero', 'cumulative', 'grid', 'smooth', 'gradient', 'byValue'] as const) {
    if (given[flag] === undefined) continue
    if (typeof given[flag] !== 'boolean') throw invalid(`${flag} is true or false`, [flag])
    next[flag] = given[flag]
  }
  return next
}

function bucket(day: string, step: ChartSpec['step']): string {
  if (step === 'year') return day.slice(0, 4)
  if (step === 'month') return day.slice(0, 7)
  if (step === 'day') return day
  const at = Date.parse(`${day}T00:00:00Z`)
  const back = (new Date(at).getUTCDay() + 6) % 7
  return new Date(at - back * DAY_MS).toISOString().slice(0, 10)
}

function nextBucket(key: string, step: ChartSpec['step']): string {
  if (step === 'year') return String(Number(key) + 1)
  if (step === 'month') {
    const [y, m] = key.split('-').map(Number) as [number, number]
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  }
  return new Date(Date.parse(`${key}T00:00:00Z`) + (step === 'week' ? 7 : 1) * DAY_MS).toISOString().slice(0, 10)
}

function keysOf(prop: DatabaseProperty, v: unknown, step: ChartSpec['step'], dayOf: (iso: string) => string): string[] {
  if (isCellError(v)) return [CHART_NONE]
  if (prop.type === 'checkbox') return [v === true ? 'true' : 'false']
  if (prop.type === 'multi' || prop.type === 'person') return Array.isArray(v) && v.length ? (v as string[]) : [CHART_NONE]
  if (typeof v === 'string' && v && (prop.type === 'created' || prop.type === 'edited')) return [bucket(dayOf(v), step)]
  if (prop.type === 'date') {
    const start = v && typeof v === 'object' && !Array.isArray(v) ? (v as { start?: unknown }).start : null
    return typeof start === 'string' && start ? [bucket(start.slice(0, 10), step)] : [CHART_NONE]
  }
  if (typeof v === 'string' && v.trim()) return [TEXTS.includes(prop.type) ? v.trim().slice(0, 100) : v]
  return [CHART_NONE]
}

function measureOf(spec: ChartSpec, rows: Row[]): number {
  if (spec.measure === 'count') return rows.length
  const nums = rows.map((r) => r.values[spec.of ?? '']).filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
  if (!nums.length) return 0
  const sum = nums.reduce((a, b) => a + b, 0)
  if (spec.measure === 'sum') return sum
  if (spec.measure === 'average') return sum / nums.length
  if (spec.measure === 'median') {
    const sorted = [...nums].sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
  }
  if (spec.measure === 'range') return Math.max(...nums) - Math.min(...nums)
  return spec.measure === 'min' ? Math.min(...nums) : Math.max(...nums)
}

const idsOf = (rows: Row[]) => rows.flatMap((r) => (r.id ? [r.id] : [])).slice(0, IDS_MAX)

type Key = { id: string; label: string; color: string | null }

function keysFor(prop: DatabaseProperty, members: Map<string, Row[]>, spec: ChartSpec): Key[] {
  const keys: Key[] = []
  if (CHOICES.includes(prop.type)) keys.push(...(prop.options ?? []).map((o) => ({ id: o.id, label: o.label, color: o.color })))
  else if (prop.type === 'checkbox') keys.push({ id: 'false', label: '', color: null }, { id: 'true', label: '', color: null })
  else if (DATES.includes(prop.type)) {
    const found = [...members.keys()].filter((k) => k !== CHART_NONE).sort()
    if (found.length && !spec.hideEmpty) {
      for (let k = found[0]!; k <= found.at(-1)! && keys.length <= GROUPS_MAX; k = nextBucket(k, spec.step)) keys.push({ id: k, label: k, color: null })
    } else keys.push(...found.map((k) => ({ id: k, label: k, color: null })))
  } else keys.push(...[...members.keys()].filter((k) => k !== CHART_NONE).sort((a, b) => a.localeCompare(b)).map((k) => ({ id: k, label: k, color: null })))
  if (members.has(CHART_NONE) && prop.type !== 'checkbox') keys.push({ id: CHART_NONE, label: '', color: null })
  return keys
}

function membersOf(prop: DatabaseProperty, rows: Row[], spec: ChartSpec, dayOf: (iso: string) => string): Map<string, Row[]> {
  const members = new Map<string, Row[]>()
  for (const r of rows) for (const key of new Set(keysOf(prop, r.values[prop.id], spec.step, dayOf))) members.set(key, [...(members.get(key) ?? []), r])
  return members
}

export function chartOf(schema: DatabaseSchema, spec: ChartSpec, rows: Row[], dayOf: (iso: string) => string): ChartData {
  const prop = spec.groupBy && spec.kind !== 'number' ? schema.properties.find((p) => p.id === spec.groupBy) : null
  const total = measureOf(spec, rows)
  if (!prop) return { by: null, groups: [{ id: 'all', label: '', color: null, value: total, rows: rows.length, ids: idsOf(rows) }], total, more: false }
  const members = membersOf(prop, rows, spec, dayOf)
  const keys = keysFor(prop, members, spec)
  const stackProp = spec.stackBy && spec.kind !== 'donut' ? schema.properties.find((p) => p.id === spec.stackBy && p.id !== prop.id) : null
  const stackMembers = stackProp ? membersOf(stackProp, rows, { ...spec, hideEmpty: true }, dayOf) : null
  const stacks = stackProp && stackMembers ? keysFor(stackProp, stackMembers, { ...spec, hideEmpty: true }).filter((k) => stackMembers.has(k.id)).slice(0, STACKS_MAX) : null
  let groups: ChartGroup[] = keys.map((k) => {
    const mine = members.get(k.id) ?? []
    const value = mine.length ? measureOf(spec, mine) : 0
    if (!stackProp || !stacks) return { ...k, value, rows: mine.length, ids: idsOf(mine) }
    const by = membersOf(stackProp, mine, spec, dayOf)
    const parts = stacks.map((s) => {
      const part = by.get(s.id) ?? []
      return part.length ? measureOf(spec, part) : 0
    })
    return { ...k, value, rows: mine.length, ids: idsOf(mine), parts }
  })
  if (spec.hideEmpty) groups = groups.filter((g) => g.rows > 0)
  if (spec.omitZero) groups = groups.filter((g) => g.value !== 0)
  if (spec.order !== 'property') groups = [...groups].sort((a, b) => (spec.order === 'asc' ? a.value - b.value : b.value - a.value))
  if (spec.cumulative) {
    let run = 0
    const runs = (stacks ?? []).map(() => 0)
    groups = groups.map((g) => ({ ...g, value: (run += g.value), ...(g.parts ? { parts: g.parts.map((v, i) => (runs[i] = runs[i]! + v)) } : {}) }))
  }
  return { by: prop.type, groups: groups.slice(0, GROUPS_MAX), total, more: groups.length > GROUPS_MAX, ...(stackProp && stacks ? { stackedBy: stackProp.type, stacks } : {}) }
}
