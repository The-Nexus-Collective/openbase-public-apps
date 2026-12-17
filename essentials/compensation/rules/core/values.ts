// Shared by Leave, Time and Payroll data: this folder is identical in the three apps, checked by scripts/essentials/rules-core.mjs.
import { addDays, isDay } from './dates'
import { VALUE_UNITS, type DatedValue, type Day, type Money, type PackBase, type Room, type Span, type Value, type Values } from './types'

/**
 * Thrown when a calculation reads a value of a key the table has no row of, no row covers between two rows, or two
 * rows cover. A bug in the table, never a default.
 */
export class MissingValue extends Error {
  constructor(
    readonly key: string,
    readonly on: Day,
    readonly found: number,
  ) {
    super(found ? `${found} rows of ${key} apply on ${on}; exactly one must` : `no row of ${key} applies on ${on}`)
    this.name = 'MissingValue'
  }
}

const covers = (row: { validFrom: Day; validUntil: Day | null }, on: Day) => row.validFrom <= on && (row.validUntil === null || on <= row.validUntil)

/** The earliest `validFrom` of each key. */
function firstDays(rows: readonly { key: string; validFrom: Day }[]): Map<string, Day> {
  const out = new Map<string, Day>()
  for (const r of rows) if (!out.has(r.key) || r.validFrom < out.get(r.key)!) out.set(r.key, r.validFrom)
  return out
}

/**
 * The table of a pack, read by date. A day before a key's first row reads that row: a company that moves in brings
 * records from before the pack starts, and the pack's earliest law is the closest it knows. A rule whose value must
 * not reach back (a minimum wage) skips the days before its pack's first day itself.
 */
export function createValues(rows: readonly DatedValue[]): Values {
  const byKey = new Map<string, DatedValue[]>()
  for (const row of rows) byKey.set(row.key, [...(byKey.get(row.key) ?? []), row])
  const first = firstDays(rows)
  const from = (key: string, on: Day): Day => {
    const start = first.get(key)
    return start !== undefined && on < start ? start : on
  }
  return {
    get<T extends Value>(key: string, on: Day): T {
      const at = from(key, on)
      const hits = (byKey.get(key) ?? []).filter((r) => covers(r, at))
      if (hits.length !== 1) throw new MissingValue(key, on, hits.length)
      return hits[0]!.value as T
    },
    over(key: string, span: Span): readonly DatedValue[] {
      const to = from(key, span.to)
      return (byKey.get(key) ?? [])
        .filter((r) => r.validFrom <= to && (r.validUntil === null || span.from <= r.validUntil))
        .sort((a, b) => a.validFrom.localeCompare(b.validFrom))
    },
  }
}

/** The room of `key` valid on `on`, or null when a company may not move it. A day before the key's first room reads that room, as values do. */
export function roomOf(rooms: readonly Room[], key: string, on: Day): Room | null {
  const start = firstDays(rooms.filter((r) => r.key === key)).get(key)
  const at = start !== undefined && on < start ? start : on
  return rooms.find((r) => r.key === key && covers(r, at)) ?? null
}

/** The amount and currency of a money value, or null when it is not one. */
export function moneyOf(value: Value | undefined): Money | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { amount, currency } = value as { amount?: unknown; currency?: unknown }
  return typeof amount === 'number' && Number.isFinite(amount) && typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? { amount, currency } : null
}

/** What is wrong with the shape of a row's value for its unit; only the units whose shape the core fixes are checked. */
function shapeProblem(row: DatedValue): string | null {
  switch (row.unit) {
    case 'money':
    case 'money-per-hour':
      return moneyOf(row.value) ? null : 'not { amount, currency } with a number and an ISO 4217 code'
    case 'percentage-points':
      return typeof row.value === 'number' && Number.isFinite(row.value) ? null : 'not a number'
    case 'day-of-month':
      return Number.isInteger(row.value) && (row.value as number) >= 1 && (row.value as number) <= 31 ? null : 'not a day of the month from 1 to 31'
    default:
      return null
  }
}

const KEY = /^[a-z]{2}\.[a-z]+(\.[a-zA-Z0-9-]+)+$/

/**
 * What is wrong with a pack's table: the checks of the design (section 7). Every row has a source, a key of
 * the pack's country, a known unit and a span; rows of one key neither overlap nor leave a gap from `firstDay`
 * to the open end; the neutral pack has no values. Empty when it is fine.
 */
export function tableProblems(pack: Pick<PackBase, 'country' | 'firstDay' | 'values' | 'rooms'>): string[] {
  const out: string[] = []
  if (pack.country === null) {
    if (pack.values.length) out.push('the neutral pack has values')
    if (pack.rooms.length) out.push('the neutral pack has rooms')
    return out
  }
  const prefix = `${pack.country.toLowerCase()}.`
  const rows = new Map<string, DatedValue[]>()
  for (const r of pack.values) {
    const at = `${r.key} from ${r.validFrom}`
    if (!KEY.test(r.key)) out.push(`${at}: key is not <country>.<area>.<name>`)
    if (!r.key.startsWith(prefix)) out.push(`${at}: key is not of ${pack.country}`)
    if (r.country !== pack.country) out.push(`${at}: country ${r.country} is not ${pack.country}`)
    if (!r.source?.trim()) out.push(`${at}: no source`)
    if (!(VALUE_UNITS as readonly string[]).includes(r.unit)) out.push(`${at}: unknown unit ${r.unit}`)
    const shape = shapeProblem(r)
    if (shape) out.push(`${at}: value is ${shape}`)
    if (!isDay(r.validFrom)) out.push(`${at}: validFrom is not a day`)
    if (r.validUntil !== null && !isDay(r.validUntil)) out.push(`${at}: validUntil is not a day`)
    if (r.validUntil !== null && r.validUntil < r.validFrom) out.push(`${at}: ends before it starts`)
    rows.set(r.key, [...(rows.get(r.key) ?? []), r])
  }
  for (const [key, list] of rows) {
    const sorted = [...list].sort((a, b) => a.validFrom.localeCompare(b.validFrom))
    if (sorted[0]!.validFrom > pack.firstDay) out.push(`${key}: starts ${sorted[0]!.validFrom}, after the pack's first day ${pack.firstDay}`)
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]!
      const next = sorted[i]!
      if (prev.validUntil === null || prev.validUntil >= next.validFrom) out.push(`${key}: rows from ${prev.validFrom} and ${next.validFrom} overlap`)
      else if (addDays(prev.validUntil, 1) !== next.validFrom) out.push(`${key}: gap between ${prev.validUntil} and ${next.validFrom}`)
    }
    if (sorted[sorted.length - 1]!.validUntil !== null) out.push(`${key}: no row is in force today`)
  }
  for (const r of pack.rooms) {
    if (!r.key.startsWith(prefix)) out.push(`room ${r.key}: key is not of ${pack.country}`)
    if (!r.source?.trim()) out.push(`room ${r.key}: no source`)
    for (const bound of [r.company, r.agreement]) {
      if (!bound) continue
      const refs = bound.kind === 'atLeast' || bound.kind === 'atMost' ? [bound.value] : bound.kind === 'between' ? [bound.min, bound.max] : []
      for (const ref of refs) if (typeof ref === 'object' && !rows.has(ref.ref)) out.push(`room ${r.key}: names ${ref.ref}, which has no rows`)
    }
  }
  return out
}

/** Rows whose source was not checked against the primary text yet: the work list of a pack's next source check. */
export function unverified(pack: Pick<PackBase, 'values'>): DatedValue[] {
  return pack.values.filter((r) => r.checked === 'not-verified')
}
