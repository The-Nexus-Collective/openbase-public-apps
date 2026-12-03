import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, isDay, rulesState } from '../rules/core'
import type { CountedDay } from '../shared/counting'
import { typesOf } from './absences'
import { accountLines, stateOf } from './account'
import { employmentOn, employmentsOf } from './hr'
import { forbidden, invalid, isHr, listAll, manages, today, type Ctx } from './model'

/** An app calling absence@1 as itself must be allowed under Connected apps. */
async function checkCaller(ctx: Ctx): Promise<void> {
  const caller = ctx.user.app
  if (!caller) return
  const rows = await listAll(ctx, 'connections', {})
  if (!rows.some((r) => (r.apps ?? []).includes(caller.id))) throw forbidden(`${caller.name} may not ask who is absent: HR for leave allows it under Connected apps`)
}

/** Whether the caller may see `person`'s account: the person, their manager, or HR for leave. */
async function mayRead(ctx: Ctx, person: string): Promise<boolean> {
  return person === ctx.user.id || (await isHr(ctx)) || (await manages(ctx, person))
}

export const account = defineAction(
  app,
  {
    description:
      'The leave account of a person (the caller when left out; the manager reads their reports’, HR everyone’s): per leave year and part (statutory, contractual, company) what is granted, taken and left, when it expires, what open requests hold and what is available today, in the account’s unit (days or hours, by the country pack). Also the country rules that apply and the types the person may ask for.',
    effect: 'read',
    api: true,
    input: {
      person: f.person({ label: 'Person' }),
      employment: f.string({ maxLength: 300, label: 'Employment', description: 'The employment@1 ref; the running one when left out.' }),
    },
    output: {
      employment: f.string(),
      unit: f.string(),
      rules: f.string(),
      country: f.string(),
      lines: f.json(),
      pending: f.number(),
      available: f.number(),
      types: f.json(),
    },
  },
  async (input, ctx) => {
    const person = input.person ?? ctx.user.id
    if (!(await mayRead(ctx, person))) throw forbidden('Only the person, their manager and HR for leave read a leave account')
    const list = await employmentsOf(ctx, person)
    const employment = input.employment ? list.find((e) => e.ref === input.employment) : (employmentOn(list, today()) ?? list[list.length - 1])
    if (!employment) return { employment: null, unit: null, rules: 'no-employment', country: null, lines: [], pending: 0, available: 0, types: [] }
    const state = await stateOf(ctx, employment)
    const { lines, pending, available } = accountLines(state)
    const types = (await typesOf(ctx, state.facts.country)).filter((t) => t.active).map((t) => ({ key: t.key, name: t.name, counts: t.counts, approval: t.approval, away: t.away, halfDays: t.halfDays, health: t.health, source: t.source, ...(t.bookedBy ? { bookedBy: t.bookedBy } : {}), ...(t.limit?.per === 'child' ? { perChild: true } : {}), ...(t.limit?.choose ? { inHours: true } : {}) }))
    return {
      employment: employment.ref,
      unit: state.unit.unit,
      rules: rulesState(state.pack, state.facts.country),
      country: state.facts.country,
      lines,
      pending,
      available,
      types,
    }
  },
)

/** absence@1 `absentOn`: absent or not on a day, no type, no reason (ADR 0007 §5). */
export const absentOn = defineAction(
  app,
  {
    description: 'Whether a person is absent on a day (absence@1 absentOn): an approved absence that takes them away; a half day counts with share 0.5. Work elsewhere is not absent. No type, no reason. Apps allowed under Connected apps call it as themselves.',
    effect: 'read',
    api: true,
    input: { person: f.person({ required: true, label: 'Person' }), date: f.date({ required: true, label: 'Day' }) },
    output: { absent: f.boolean({ required: true }), share: f.number() },
  },
  async (input, ctx) => {
    await checkCaller(ctx)
    if (!isDay(input.date)) throw invalid('Not a day', ['date: YYYY-MM-DD'])
    const hits = (await listAll(ctx, 'absences', { person: input.person, state: 'approved', away: 'yes', startDate: { lte: input.date } })).filter((a) => a.endDate >= input.date)
    if (!hits.length) return { absent: false, share: 0 }
    const share = Math.min(1, hits.reduce((s, a) => s + (a.startDate === input.date && (a.half === 'start' || a.half === 'both') ? 0.5 : a.endDate === input.date && (a.half === 'end' || a.half === 'both') ? 0.5 : 1), 0))
    return { absent: true, share }
  },
)

/** absence@1 `days`: the absent share and hours of each day for Time and planning (L12). */
export const absentDays = defineAction(
  app,
  {
    description: 'The approved absences of one employment for each day from `from` to `to` (absence@1 days, at most 366 days): the absent share of the day, the planned hours it covers and whether it takes the person away. Days without one are left out. No type, no reason.',
    effect: 'read',
    api: true,
    input: { employment: f.string({ required: true, maxLength: 300, label: 'Employment' }), from: f.date({ required: true, label: 'From' }), to: f.date({ required: true, label: 'To' }) },
    output: { days: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await checkCaller(ctx)
    if (!isDay(input.from) || !isDay(input.to) || input.to < input.from) throw invalid('Not a period', ['from, to: days, to on or after from'])
    if (addDays(input.from, 365) < input.to) throw invalid('At most 366 days at a time', ['to: within a year of from'])
    const rows = (await listAll(ctx, 'absences', { employment: input.employment, state: 'approved', startDate: { lte: input.to } })).filter((a) => a.endDate >= input.from)
    const out = new Map<string, { date: string; share: number; hours: number; away: boolean }>()
    for (const a of rows) {
      for (const d of (Array.isArray(a.days) ? a.days : []) as CountedDay[]) {
        if (d.date < input.from || d.date > input.to) continue
        const prev = out.get(d.date)
        out.set(d.date, { date: d.date, share: Math.min(1, (prev?.share ?? 0) + d.share), hours: (prev?.hours ?? 0) + d.hours, away: (prev?.away ?? false) || a.away === 'yes' })
      }
    }
    return { days: [...out.values()].sort((a, b) => a.date.localeCompare(b.date)) }
  },
)
