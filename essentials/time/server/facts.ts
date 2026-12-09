import { addDays, createSettings, type Facts, type Flag, type PlannedDay, type SettingRow, type Value, type WorkingTime } from '../rules/core'
import { timePackFor } from '../rules/registry'
import type { TimePack } from '../rules/time'
import { ageFlags, type AgeBand } from '../shared/age'
import { today } from '../shared/day'
import { quietly, text, type ContractItem, type ContractReader } from '../shared/hr'
import type { Ctx, Rec } from './model'
import { zonesOf } from './zones'

const KINDS = ['fixed', 'flexible', 'trust-based', 'shift'] as const
const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

/** The settings rows of a legal entity as the packs read them: the core's own keys and the values within the law. */
export function settingRows(rows: readonly Rec<'settings'>[]): SettingRow[] {
  const out: SettingRow[] = []
  for (const r of rows) {
    if (r.splitHours !== null && r.splitHours !== undefined) out.push({ key: 'time.splitHours', value: r.splitHours, validFrom: r.validFrom })
    const values = r.values && typeof r.values === 'object' && !Array.isArray(r.values) ? (r.values as Record<string, Value>) : {}
    for (const [key, value] of Object.entries(values)) out.push({ key, value, validFrom: r.validFrom })
  }
  return out
}

/** The working time entries HR Core holds for an employment, as the packs read them. */
async function workingTimes(reader: ContractReader, employment: string): Promise<WorkingTime[]> {
  const items = (await quietly(() => reader.list('working-time@1', { where: { employment }, limit: 50 }), { items: [] })).items
  return items.map((w) => {
    const kind = text(w.kind)
    return {
      from: text(w.validFrom) ?? '1900-01-01',
      to: text(w.validTo),
      kind: (KINDS as readonly string[]).includes(kind ?? '') ? (kind as WorkingTime['kind']) : 'fixed',
      weeklyHours: num(w.weeklyHours),
      daysPerWeek: num(w.daysPerWeek, 5),
      fte: num(w.fte, 1),
      contractualLeave: typeof w.leaveEntitlement === 'number' ? w.leaveEntitlement : null,
    }
  })
}

/** `zone` is the employment's: its location's, else its legal entity's, else the company's. */
export type Context = { facts: Facts; pack: TimePack; country: string | null; zone: string }

/**
 * What the pack needs about an employment: HR Core's facts, the flags HR set
 * and the legal entity's settings. Without HR Core the neutral pack applies.
 */
export async function contextOf(ctx: Ctx, reader: ContractReader, person: string, employment: string | null, legalEntity: string | null): Promise<Context> {
  // An employment HR Core deleted with the person: what Time kept of it, so its retention still applies (OPEN-263).
  const item = employment ? ((await quietly(() => reader.get(employment), null)) ?? (await savedEmployment(ctx, employment))) : null
  const entityRef = text(item?.legalEntity) ?? legalEntity
  const entity = entityRef ? await quietly(() => reader.get(entityRef), null) : null
  const country = text(entity?.country)?.toUpperCase() ?? null
  const zone = (await zonesOf(ctx)).ofEmployment({ location: text(item?.location), legalEntity: entityRef })
  const [rows, flagRows, times, ages] = await Promise.all([
    entityRef ? ctx.db.collection('settings').list({ where: { legalEntity: entityRef }, limit: 500 }) : Promise.resolve([]),
    ctx.db.collection('flags').list({ where: { person }, limit: 200 }),
    employment ? workingTimes(reader, employment) : Promise.resolve([]),
    employment ? ageBandsOf(ctx, employment, today(zone)) : Promise.resolve([]),
  ])
  // HR's own flags stay: HR Core gives no bands while it has no date of birth (G13).
  const flags: Flag[] = [...flagRows.filter((f) => !f.employment || f.employment === employment).map((f) => ({ kind: f.kind, from: f.from, to: f.to ?? null })), ...ageFlags(ages)]
  const facts: Facts = {
    employment: employment ?? '',
    legalEntity: entityRef ?? '',
    country,
    start: text(item?.startDate) ?? '1900-01-01',
    exit: text(item?.exitDate),
    lastWorkingDay: text(item?.lastWorkingDay),
    relationship: text(item?.relationship) ?? 'employee',
    collectiveAgreement: text(item?.collectiveAgreement),
    workingTime: times,
    leaveSeniority: null,
    flags,
    previous: {},
    settings: createSettings(settingRows(rows)),
  }
  return { facts, pack: timePackFor(country), country, zone }
}

/**
 * How long HR Core keeps a Polish employment's documentation (`employment@1` `polishRetention`, PL32, OP34): `years`
 * 10 or 50, null outside Poland; `deleteFrom` the first day it may go. Null where HR Core does not answer: Time then
 * keeps to its own ten years and HR's flag `records-50-years`.
 */
export async function polishRetentionOf(ctx: Ctx, employment: string | null): Promise<{ years: number | null; deleteFrom: string | null } | null> {
  if (!employment) return null
  const formats = ctx.formats as unknown as { call(format: string, action: string, input: unknown): Promise<{ status: string; result?: unknown }> }
  const res = await quietly(() => formats.call('employment@1', 'polishRetention', { employment }), { status: 'none' })
  if (res.status !== 'ok') return savedPolishRetention(ctx, employment)
  const r = (res.result ?? {}) as { years?: unknown; deleteFrom?: unknown }
  return { years: typeof r.years === 'number' ? r.years : null, deleteFrom: typeof r.deleteFrom === 'string' ? r.deleteFrom : null }
}

/** The employment as HR Core gave it before deleting it, in the shape Time reads employment@1 in. */
async function savedEmployment(ctx: Ctx, employment: string): Promise<ContractItem | null> {
  const [row] = await ctx.db.collection('leavers').list({ where: { employment }, limit: 1 })
  if (!row) return null
  return { ref: employment, format: 'employment@1', state: 'left', employee: row.employee, legalEntity: row.legalEntity, location: row.location, startDate: row.startDate, exitDate: row.exitDate }
}

/** HR Core's Polish retention answer as it was before HR Core deleted the employment. */
async function savedPolishRetention(ctx: Ctx, employment: string): Promise<{ years: number | null; deleteFrom: string | null } | null> {
  const [row] = await ctx.db.collection('leavers').list({ where: { employment }, limit: 1 })
  return row && (row.polishYears !== null || row.deleteFrom !== null) ? { years: row.polishYears ?? null, deleteFrom: row.deleteFrom ?? null } : null
}

/**
 * Until which day a record is kept: the pack's retention, with HR Core's answer for a Polish employment (PL32,
 * OP34). Its 50 years count as HR's flag `records-50-years`, which still forces 50 where HR set it, and nothing
 * goes before HR Core's first day of destruction.
 */
export function retentionWith(pack: TimePack, facts: Facts, answer: { years: number | null; deleteFrom: string | null } | null): (record: string, date: string) => string | null {
  const withAnswer: Facts = answer?.years === 50 ? { ...facts, flags: [...facts.flags, { kind: 'records-50-years', from: facts.start, to: null }] } : facts
  const notBefore = answer?.deleteFrom ? addDays(answer.deleteFrom, -1) : null
  return (record, date) => {
    const until = pack.retention({ record, facts: withAnswer, date })
    return until && notBefore && until < notBefore ? notBefore : until
  }
}

/** HR Core's age bands of an employment around today: the year Time computes in, from 300 days back to 65 ahead (`employment@1.ageBands`). */
async function ageBandsOf(ctx: Ctx, employment: string, on: string): Promise<AgeBand[]> {
  const formats = ctx.formats as unknown as { call(format: string, action: string, input: unknown): Promise<{ status: string; result?: unknown }> }
  const shift = (days: number) => new Date(Date.parse(`${on}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
  const res = await quietly(() => formats.call('employment@1', 'ageBands', { employment, from: shift(-300), to: shift(65) }), { status: 'none' })
  const bands = res.status === 'ok' ? (res.result as { bands?: unknown })?.bands : null
  if (!Array.isArray(bands)) return []
  return bands
    .filter((b): b is Record<string, unknown> => typeof b === 'object' && b !== null && typeof b.from === 'string' && typeof b.to === 'string')
    .map((b) => ({ from: b.from as string, to: b.to as string, under: typeof b.under === 'number' ? b.under : null }))
}

const REASONS = ['working', 'day-off', 'holiday', 'company-day', 'released', 'not-employed', 'no-working-time'] as const

/** Target hours per day from HR Core (`personDays`); none when HR Core is missing or refuses. */
export async function planOf(ctx: Ctx, employment: string | null, from: string, to: string): Promise<PlannedDay[] | null> {
  if (!employment) return null
  const formats = ctx.formats as unknown as { call(format: string, action: string, input: unknown): Promise<{ status: string; result?: unknown }> }
  const res = await quietly(() => formats.call('working-time@1', 'personDays', { employment, from, to }), { status: 'none' })
  if (res.status !== 'ok') return null
  const days = (res.result as { days?: unknown })?.days
  if (!Array.isArray(days)) return null
  return days
    .filter((d): d is Record<string, unknown> => typeof d === 'object' && d !== null)
    .map((d) => ({
      date: String(d.date),
      hours: num(d.hours),
      scheduled: num(d.scheduled),
      reason: (REASONS as readonly string[]).includes(String(d.reason)) ? (d.reason as PlannedDay['reason']) : 'working',
      ...(typeof d.holiday === 'string' ? { holiday: d.holiday } : {}),
    }))
}

/** Absent hours per day from Leave's `absence@1`, once a leave app holds it (T12); none before. */
export async function absentOf(ctx: Ctx, employment: string, from: string, to: string): Promise<{ date: string; hours: number }[]> {
  const formats = ctx.formats as unknown as { call(format: string, action: string, input: unknown): Promise<{ status: string; result?: unknown }> }
  const res = await quietly(() => formats.call('absence@1', 'days', { employment, from, to }), { status: 'none' })
  const days = res.status === 'ok' ? (res.result as { days?: { date: string; hours?: number; away?: boolean }[] })?.days ?? [] : []
  return days.filter((d) => d.away !== false).map((d) => ({ date: d.date, hours: typeof d.hours === 'number' ? d.hours : 0 }))
}

