import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, isDay, rulesState } from '../rules/core'
import { inCountry, offeredIn } from '../shared/catalog'
import type { CountedDay } from '../shared/counting'
import type { Team } from '../shared/teams'
import { typesOf } from './absences'
import { accountLines, isNoCountry, stateOf } from './account'
import { employmentsOf, formats, plannedDays } from './hr'
import { usesPlan } from './plan'
import { holidaysOf, keptHolidays, windowOf } from './holidays'
import { forbidden, invalid, isHr, isPerson, listAll, manages, notFound, peopleNames, type Absence, type Ctx } from './model'
import { runningEmployment, zonesOf } from './zones'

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
      'The leave account of a person (the caller when left out; the manager reads their reports’, HR everyone’s): per leave year and part (statutory, contractual, company) what is granted, taken, expired and left, when it expires and, as later, what of it only days from a later day on may use, what open requests hold and what is available today, in the account’s unit (days or hours, by the country pack). Also the country rules that apply, the types the person may ask for and whether their legal entity keeps a leave plan.',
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
      plan: f.boolean({ description: 'Whether the legal entity keeps a leave plan, so a request may be marked as part of it.' }),
      lines: f.json(),
      pending: f.number(),
      available: f.number(),
      types: f.json(),
      timeZone: f.string({ description: 'The time zone the person’s days count in: their work location’s, as HR Core names it.' }),
    },
  },
  async (input, ctx) => {
    const person = input.person ?? ctx.user.id
    if (!(await mayRead(ctx, person))) throw forbidden('Only the person, their manager and HR for leave read a leave account')
    const list = await employmentsOf(ctx, person)
    const employment = input.employment ? list.find((e) => e.ref === input.employment) : ((await runningEmployment(ctx, list)) ?? list[list.length - 1])
    if (!employment) return { employment: null, unit: null, rules: 'no-employment', country: null, plan: false, lines: [], pending: 0, available: 0, types: [], timeZone: (await zonesOf(ctx)).company }
    let state: Awaited<ReturnType<typeof stateOf>>
    try {
      state = await stateOf(ctx, employment)
    } catch (err) {
      // Without the legal entity's country nothing is counted: the screen says so instead of showing numbers.
      if (!isNoCountry(err)) throw err
      return { employment: employment.ref, unit: null, rules: 'no-country', country: null, plan: false, lines: [], pending: 0, available: 0, types: [], timeZone: (await zonesOf(ctx)).ofEmployment(employment) }
    }
    const { lines, pending, available } = accountLines(state)
    const types = (await typesOf(ctx, state.facts.country)).filter((t) => t.active && offeredIn(t, employment.legalEntity) && inCountry(t, state.facts.country)).map((t) => ({ key: t.key, name: t.name, counts: t.counts, approval: t.approval, away: t.away, halfDays: t.halfDays, health: t.health, source: t.source, ...(t.bookedBy ? { bookedBy: t.bookedBy } : {}), ...(t.limit?.per === 'child' ? { perChild: true } : {}), ...(t.limit?.choose ? { inHours: true } : {}) }))
    return {
      employment: employment.ref,
      unit: state.unit.unit,
      rules: rulesState(state.pack, state.facts.country),
      country: state.facts.country,
      plan: usesPlan(state.facts, state.today),
      lines,
      pending,
      available,
      types,
      timeZone: (await zonesOf(ctx)).ofEmployment(employment),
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

const STATES = ['requested', 'approved', 'rejected', 'withdrawn', 'cancelled'] as const

/**
 * The fields of an absence the API answers; the platform masks what the reader may not see (the kind of sickness,
 * comments). `personName` is the person's display name, as Leave's screens show it.
 */
const absenceOut = (a: Absence, names: ReadonlyMap<string, string>) => ({
  id: a.id,
  person: a.person,
  personName: names.get(a.person) ?? null,
  employment: a.employment,
  type: a.type ?? null,
  healthType: a.healthType ?? null,
  shownAs: a.shownAs ?? null,
  startDate: a.startDate,
  endDate: a.endDate,
  half: a.half ?? 'none',
  away: a.away === 'yes',
  amount: a.amount ?? null,
  unit: a.unit ?? null,
  state: a.state,
  comment: a.comment ?? null,
  bookedBy: a.bookedBy ?? null,
  decidedBy: a.decidedBy ?? null,
  decidedAt: a.decidedAt ?? null,
})

export const listAbsences = defineAction(
  app,
  {
    description:
      'Absences that touch a period, as the caller may read them (L12): everyone sees that someone is away and the types HR shows; the person, their manager and HR see the type, sickness only as sick; the kind of sickness and comments only the person and HR (leave, health). Each names the person (`person`, their account) with their display name (`personName`). Filter by person and state; at most 500, oldest first.',
    effect: 'read',
    api: true,
    input: {
      from: f.date({ required: true, label: 'From' }),
      to: f.date({ required: true, label: 'To' }),
      person: f.person({ label: 'Person' }),
      state: f.enum(STATES, { label: 'State' }),
    },
    output: { absences: f.json({ required: true }) },
  },
  async (input, ctx) => {
    if (!isDay(input.from) || !isDay(input.to) || input.to < input.from) throw invalid('Not a period', ['from, to: days, to on or after from'])
    if (addDays(input.from, 365) < input.to) throw invalid('At most 366 days at a time', ['to: within a year of from'])
    const where: Record<string, unknown> = { startDate: { lte: input.to }, endDate: { gte: input.from } }
    if (input.person) where.person = input.person
    if (input.state) where.state = input.state
    const rows = (await ctx.db.collection('absences').list({ where: where as never, orderBy: { field: 'startDate', direction: 'asc' }, limit: 500 })) as Absence[]
    const names = await peopleNames(ctx, rows.map((a) => a.person))
    return { absences: rows.map((a) => absenceOut(a, names)) }
  },
)

export const getAbsence = defineAction(
  app,
  {
    description: 'One absence by its id, as the caller may read it, with the person’s display name (see listAbsences).',
    effect: 'read',
    api: true,
    input: { id: f.string({ required: true, maxLength: 60, label: 'Absence' }) },
    output: { absence: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const a = await ctx.db.collection('absences').get(input.id)
    if (!a) throw notFound('Absence')
    return { absence: absenceOut(a, await peopleNames(ctx, [a.person])) }
  },
)

export const holidays = defineAction(
  app,
  {
    description:
      'The public holidays of the person’s location and the company days of their legal entity from today for a year, as HR Core plans their days (the caller when person is left out; the manager reads their reports’, HR everyone’s). A half day shows as half. Without HR Core’s personDays, at most the next 93 days. A request that may only read data (an agent, a key) gets them as the nightly run last read them from HR Core, with `readOn` that day; otherwise `readOn` is empty.',
    effect: 'read',
    api: true,
    input: { person: f.person({ label: 'Person' }) },
    output: { days: f.json({ required: true }), readOn: f.date({ description: 'The day the days were read from HR Core, when they are the nightly run’s; empty when read now.' }) },
  },
  async (input, ctx) => {
    const person = input.person ?? ctx.user.id
    if (!(await mayRead(ctx, person))) throw forbidden('Only the person, their manager and HR for leave read these days')
    const employment = await runningEmployment(ctx, await employmentsOf(ctx, person))
    if (!employment) return { days: [], readOn: null }
    const window = await windowOf(ctx, employment)
    if (!window) return { days: [], readOn: null }
    try {
      return { days: holidaysOf(await plannedDays(ctx, employment.ref, window.from, window.to)), readOn: null }
    } catch (err) {
      // A request that may only read data cannot ask HR Core: the platform counts a contract call as a write and
      // refuses it with 403 (OPEN-248). Leave already checked who may read, so it answers from what it keeps.
      if (!(err instanceof OpenBaseError) || err.status !== 403) throw err
      const own = await keptHolidays(ctx, employment.ref, window.from, window.to)
      return own ?? { days: [], readOn: null }
    }
  },
)

export const dayZones = defineAction(
  app,
  {
    description:
      'The time zones today counts in, so screens show the day the server counts: the company’s (its default legal entity’s, as HR Core names it) and the caller’s own (their running employment’s work location; the company’s without one). Every member reads them.',
    effect: 'read',
    input: {},
    output: { company: f.string({ required: true }), mine: f.string({ required: true }) },
  },
  async (_input, ctx) => {
    const zones = await zonesOf(ctx)
    // Only a hint for a screen's defaults: without an employment HR Core lets the caller read, the company's day stands in.
    const employment = isPerson(ctx) ? await runningEmployment(ctx, await employmentsOf(ctx, ctx.user.id).catch(() => [])) : null
    return { company: zones.company, mine: employment ? zones.ofEmployment(employment) : zones.company }
  },
)

/** Reads at most this many pages of 100 teams. */
const MAX_TEAM_PAGES = 10

export const teams = defineAction(
  app,
  {
    description: 'HR Core’s departments and teams (team@1) with the team each belongs to, for the team calendar’s filter. Every member reads them, as at HR Core; empty without HR Core.',
    effect: 'read',
    input: {},
    output: { teams: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    const out: Team[] = []
    let cursor: string | undefined
    for (let i = 0; i < MAX_TEAM_PAGES; i++) {
      const page = await formats(ctx).list('team@1', { limit: 100, ...(cursor ? { cursor } : {}) }).catch(() => ({ items: [], next: null }))
      for (const t of page.items) {
        const name = typeof t.name === 'string' ? t.name : ''
        if (name) out.push({ ref: t.ref, name, kind: typeof t.kind === 'string' ? t.kind : null, parent: typeof t.parent === 'string' && t.parent ? t.parent : null })
      }
      if (!page.next) break
      cursor = page.next
    }
    return { teams: out }
  },
)
