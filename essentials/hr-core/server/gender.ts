import { f } from '@openbase/app-sdk'
import { defineAction } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { inEffect } from '../shared/dates'
import {
  DEFAULT_MIN_GROUP,
  GENDER_KEYS,
  genderKeyOf,
  MIN_GROUP_CEILING,
  MIN_GROUP_FLOOR,
  payByGender,
  suppress,
  type Counts,
  type GenderDimension,
  type GenderKey,
  type GenderMeasure,
  type Row,
} from '../shared/gender-figures'
import { yearlyOf, type PayInterval } from '../shared/pay'
import { invalid, listAll, requireHr, type Ctx, type Rec } from './model'
import { companyDay } from './zones'

/** The minimum group size the workspace set, or the default. */
export async function minimumOf(ctx: Ctx): Promise<number> {
  const [settings] = await ctx.db.collection('figureSettings').list({ limit: 1 })
  const n = settings?.minGroupSize
  return typeof n === 'number' && n >= MIN_GROUP_FLOOR && n <= MIN_GROUP_CEILING ? n : DEFAULT_MIN_GROUP
}

type Counted = { employee: string; gender: GenderKey; pay: { currency: string; amount: number } | null; readers: Set<string>; payReaders: Set<string> | null }

type Group = { dimension: GenderDimension; group: string; ref: string | null; members: Counted[] }

const NONE = 'none'
const ALL = 'all'

function intersect(sets: readonly Set<string>[]): string[] {
  if (!sets.length) return []
  const [first, ...rest] = sets
  return [...first!].filter((id) => rest.every((s) => s.has(id))).sort()
}

const keyOf = (dimension: GenderDimension, group: string) => `${dimension}:${group}`

/**
 * Counts headcount and base pay by gender of every group on `day`, hides
 * what could name a person's gender and writes the rows of `genderFigures`,
 * replacing those of an earlier count. Runs as the app in the daily run, or
 * as HR of the workspace, who may read every gender and pay; never for
 * anyone else, whose reads would leave people out.
 */
export async function refreshGenderFigures(ctx: Ctx, day: string): Promise<{ groups: number }> {
  const minimum = await minimumOf(ctx)
  const [employments, details, payEntries, workingTimes, existing] = await Promise.all([
    listAll(ctx, 'employments'),
    listAll(ctx, 'personalDetails'),
    listAll(ctx, 'payEntries'),
    listAll(ctx, 'workingTimes'),
    listAll(ctx, 'genderFigures'),
  ])
  const genderOf = new Map(details.map((d) => [d.employee, genderKeyOf(d.gender)]))
  const byEmployment = <T extends { employment?: string | null }>(rows: readonly T[]) => {
    const out = new Map<string, T[]>()
    for (const r of rows) if (r.employment) out.set(r.employment, [...(out.get(r.employment) ?? []), r])
    return out
  }
  const pays = byEmployment(payEntries)
  const times = byEmployment(workingTimes)

  const running = employments.filter((e) => e.startDate <= day && (!e.exitDate || e.exitDate >= day))
  const counted = new Map<string, Counted>()
  for (const e of running) {
    const entry = inEffect(pays.get(e.id) ?? [], day)
    const time = inEffect(times.get(e.id) ?? [], day)
    const yearly = entry ? yearlyOf({ amount: entry.amount, interval: entry.interval as PayInterval, paymentsPerYear: entry.paymentsPerYear ?? null }, time?.weeklyHours ?? null) : null
    const fte = time?.fte ?? null
    counted.set(e.id, {
      employee: e.employee,
      gender: genderOf.get(e.employee) ?? 'notStated',
      pay: yearly && fte !== null && fte > 0 ? { currency: yearly.currency, amount: Number(yearly.amount) / fte } : null,
      readers: new Set([...(e.teamHr ?? []), ...(e.viewers ?? [])]),
      payReaders: entry ? new Set([...(entry.payHr ?? []), ...(entry.payManagers ?? []), ...(entry.account ? [entry.account] : [])]) : null,
    })
  }

  const groups = new Map<string, Group>()
  const add = (dimension: GenderDimension, value: string | null, isRef: boolean, member: Counted) => {
    const group = value ?? (dimension === 'company' ? ALL : NONE)
    const key = keyOf(dimension, group)
    const g = groups.get(key) ?? { dimension, group, ref: isRef ? value : null, members: [] }
    g.members.push(member)
    groups.set(key, g)
  }
  for (const e of running) {
    const member = counted.get(e.id)!
    add('company', null, false, member)
    add('team', e.team ?? null, true, member)
    add('location', e.location ?? null, true, member)
    add('legalEntity', e.legalEntity ?? null, true, member)
    add('relationship', e.relationship ?? null, false, member)
  }

  // A person counts once per group, also with two employments in it; the pay of each employment counts.
  const countsOf = (g: Group): Counts => {
    const people = new Map<string, GenderKey>()
    for (const m of g.members) people.set(m.employee, m.gender)
    const out: Counts = { female: 0, male: 0, diverse: 0, notStated: 0 }
    for (const gender of people.values()) out[gender]++
    return out
  }
  const rows: Row[] = [...groups].map(([id, g]) => ({ id: g.dimension === 'company' ? 'company' : id, dimension: g.dimension, counts: countsOf(g) }))
  const shown = suppress(rows, minimum)

  const rowKey = (measure: string, dimension: string, group: string, currency: string | null) => `${measure}:${dimension}:${group}:${currency ?? ''}`
  const kept = new Map(existing.map((r) => [rowKey(r.measure, r.dimension, r.group, r.currency ?? null), r]))
  const write = async (values: { measure: GenderMeasure; dimension: GenderDimension; group: string; currency?: string } & Record<string, unknown>) => {
    const key = rowKey(values.measure, values.dimension, values.group, values.currency ?? null)
    const have = kept.get(key)
    kept.delete(key)
    if (!have) await ctx.db.collection('genderFigures').insert(values as never)
    else if (changed(have, values)) await ctx.db.collection('genderFigures').update(have.id, values as never)
  }
  const money = (amount: string | null, currency: string) => (amount === null ? null : { amount, currency })
  for (const [id, g] of groups) {
    const row = rows.find((r) => r.id === (g.dimension === 'company' ? 'company' : id))!
    const visible = shown.get(row.id)!
    const readers = intersect(g.members.map((m) => m.readers))
    const base = {
      dimension: g.dimension,
      group: g.group,
      team: g.dimension === 'team' ? g.ref : null,
      location: g.dimension === 'location' ? g.ref : null,
      legalEntity: g.dimension === 'legalEntity' ? g.ref : null,
      relationship: g.dimension === 'relationship' && g.group !== NONE ? (g.group as Rec<'genderFigures'>['relationship']) : null,
      day,
      minimum,
    }
    await write({ ...base, measure: 'headcount', headcount: GENDER_KEYS.reduce((n, k) => n + row.counts[k], 0), ...visible, readers })
    const paid = g.members.filter((m) => m.pay)
    for (const p of payByGender(
      paid.map((m) => ({ gender: m.gender, ...m.pay! })),
      visible,
      minimum,
    )) {
      const inCurrency = paid.filter((m) => m.pay!.currency === p.currency)
      // Pay rows are for whoever reads the group and every pay counted in it.
      const payReaders = inCurrency.every((m) => m.payReaders) ? intersect([new Set(readers), ...inCurrency.map((m) => m.payReaders!)]) : []
      await write({
        ...base,
        measure: 'pay',
        currency: p.currency,
        paidFemale: p.paidFemale,
        paidMale: p.paidMale,
        meanFemale: money(p.meanFemale, p.currency),
        medianFemale: money(p.medianFemale, p.currency),
        meanMale: money(p.meanMale, p.currency),
        medianMale: money(p.medianMale, p.currency),
        meanGap: p.meanGap,
        medianGap: p.medianGap,
        readers: payReaders,
      })
    }
  }
  for (const stale of kept.values()) await ctx.db.collection('genderFigures').delete(stale.id)
  return { groups: groups.size }
}

function changed(have: Rec<'genderFigures'>, next: Record<string, unknown>): boolean {
  const now = have as unknown as Record<string, unknown>
  return Object.entries(next).some(([k, v]) => JSON.stringify(now[k] ?? null) !== JSON.stringify(v ?? null))
}

export const saveFigureSettings = defineAction(
  app,
  {
    title: 'Set the minimum group size',
    description: `HR of the workspace sets the fewest people of one gender a count by gender may show (${MIN_GROUP_FLOOR} to ${MIN_GROUP_CEILING}, default ${DEFAULT_MIN_GROUP}); smaller counts, and the counts they could be worked out from, stay hidden. Counts again at once. Returns the minimum and how many groups were counted.`,
    effect: 'write',
    input: { minGroupSize: f.number({ required: true, min: MIN_GROUP_FLOOR, max: MIN_GROUP_CEILING, integer: true, label: 'Minimum group size' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!Number.isInteger(input.minGroupSize) || input.minGroupSize < MIN_GROUP_FLOOR || input.minGroupSize > MIN_GROUP_CEILING) {
      throw invalid('Invalid minimum group size', [`minGroupSize: a whole number from ${MIN_GROUP_FLOOR} to ${MIN_GROUP_CEILING}`])
    }
    const [settings] = await ctx.db.collection('figureSettings').list({ limit: 1 })
    if (settings) await ctx.db.collection('figureSettings').update(settings.id, { minGroupSize: input.minGroupSize })
    else await ctx.db.collection('figureSettings').insert({ minGroupSize: input.minGroupSize })
    const { groups } = await refreshGenderFigures(ctx, await companyDay(ctx))
    return { minGroupSize: input.minGroupSize, groups }
  },
)
