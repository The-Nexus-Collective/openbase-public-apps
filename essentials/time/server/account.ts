import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, firstOfMonth, type PlannedDay } from '../rules/core'
import type { Entry, OvertimeLine } from '../rules/time'
import { quietly, text } from '../shared/hr'
import { creditedHours } from '../shared/account'
import { settingsOn } from '../shared/settings'
import { DAY, localDay, localTime } from '../shared/time'
import { contextOf, planOf, type Context } from './facts'
import { conflict, forbidden, invalid, isTimeAdmin, notFound, reader, requireTimeAdmin, type Ctx, type Rec } from './model'
import { settingsRows } from './entries'
import { trustBased } from './weeks'

type Booking = Rec<'account'>

const round = (n: number) => Math.round(n * 100) / 100

/** Bookings that still count: not reversed and not reversing. */
function standing(rows: readonly Booking[]): Booking[] {
  const reversed = new Set(rows.map((r) => (r as Booking & { reverses?: string | null }).reverses).filter((x): x is string => Boolean(x)))
  return rows.filter((r) => !reversed.has(r.id) && !(r as Booking & { reverses?: string | null }).reverses)
}

/** Absent hours per day from Leave's `absence@1`, once a leave app holds it (T12); none before. */
async function absentOf(ctx: Ctx, employment: string, from: string, to: string): Promise<{ date: string; hours: number }[]> {
  const formats = ctx.formats as unknown as { call(format: string, action: string, input: unknown): Promise<{ status: string; result?: unknown }> }
  const res = await quietly(() => formats.call('absence@1', 'days', { employment, from, to }), { status: 'none' })
  const days = res.status === 'ok' ? (res.result as { days?: { date: string; hours?: number; away?: boolean }[] })?.days ?? [] : []
  return days.filter((d) => d.away !== false).map((d) => ({ date: d.date, hours: typeof d.hours === 'number' ? d.hours : 0 }))
}

/**
 * The overtime of the open span from `from` to `to` by the country rules
 * (T11, T12): for a running account the daily difference to the target, for
 * Poland the overtime of each settlement period so far. Trust-based days
 * count nothing (T6). The company's settings apply per month: deficits
 * counted or not, and the hours covered by the salary.
 */
export async function openOvertime(ctx: Ctx, c: Context, person: string, employment: string, from: string, to: string): Promise<{ hours: number; lines: OvertimeLine[] }> {
  if (from > to) return { hours: 0, lines: [] }
  const start = from < addDays(to, -365) ? addDays(to, -365) : from
  const rows = (await ctx.db.collection('entries').list({ where: { person, workday: { gte: start, lte: to }, state: 'confirmed' }, orderBy: { field: 'start', direction: 'asc' }, limit: 500 })).filter((e) => e.employment === employment)
  const planned = await planOf(ctx, employment, start, to)
  // Without target hours from HR Core there is no overtime to count: nothing is invented.
  if (!planned) return { hours: 0, lines: [] }
  const plan: PlannedDay[] = planned.filter((p) => !trustBased(c, p.date))
  const absent = await absentOf(ctx, employment, start, to)
  const entries: Entry[] = rows.map((e) => ({ id: e.id, start: localTime(e.start, e.timeZone), end: localTime(e.end, e.timeZone), breakMinutes: e.breakMinutes ?? 0 }))
  const days = c.pack.workdays({ facts: c.facts, entries, plan }).filter((d) => d.date >= start && d.date <= to && !trustBased(c, d.date))
  const lines: OvertimeLine[] = []
  for (let at = start; at <= to; ) {
    const period = c.pack.period({ facts: c.facts, on: at }) ?? { from: firstOfMonth(at), to: addDays(firstOfMonth(addDays(firstOfMonth(at), 32)), -1) }
    const span = { from: at, to: period.to < to ? period.to : to }
    const result = c.pack.overtime({ facts: c.facts, period: { from: period.from, to: span.to }, days: days.filter((d) => d.date >= span.from && d.date <= span.to), plan: plan.filter((p) => p.date >= span.from && p.date <= span.to), absent, usedThisYear: 0 })
    lines.push(...result.lines.filter((l) => l.date >= span.from && l.date <= span.to))
    at = addDays(span.to, 1)
  }
  const rows2 = await settingsRows(ctx, c.facts.legalEntity || null)
  const hours = creditedHours(lines, (month) => settingsOn(rows2, c.facts.legalEntity, `${month}-01`))
  return { hours, lines }
}

export type Balance = { hours: number; booked: number; open: number; floor: number; upperCap: number | null; since: string }

/** The balance of an employment on a day: standing bookings up to it, and the open overtime after the last closed period. */
export async function balanceOf(ctx: Ctx, person: string, employment: string, on: string): Promise<Balance> {
  const rows = standing(await ctx.db.collection('account').list({ where: { employment }, limit: 500 }))
  // Time off already drawn for a later day is promised: it counts at once.
  const booked = rows.filter((r) => r.date <= on || r.kind === 'time-off').reduce((s, r) => s + r.hours, 0)
  const closedUntil = rows.filter((r) => r.kind === 'period' && r.until).map((r) => r.until!).sort().pop()
  const opening = rows.filter((r) => r.kind === 'opening').map((r) => r.date).sort().pop()
  const c = await contextOf(ctx, reader(ctx), person, employment, null)
  const since = closedUntil ? addDays(closedUntil, 1) : opening ?? (c.facts.start > c.pack.firstDay ? c.facts.start : c.pack.firstDay)
  const open = await openOvertime(ctx, c, person, employment, since, on)
  const s = settingsOn(await settingsRows(ctx, c.facts.legalEntity || null), c.facts.legalEntity, on)
  return { hours: round(booked + open.hours), booked: round(booked), open: open.hours, floor: s.lowerCap, upperCap: s.upperCap, since }
}

const today = () => localDay(Date.now(), 'Europe/Berlin')

/** Whether an app calling as itself is one HR lets draw time off. */
async function requireCaller(ctx: Ctx): Promise<string> {
  const caller = ctx.user.app
  if (!caller) throw forbidden('Apps draw time off in lieu as themselves, from a trigger or schedule')
  const [row] = await ctx.db.collection('connections').list({ limit: 1 })
  if (!(row?.apps ?? []).includes(caller.id)) throw forbidden('HR has not let this app draw time off in lieu in Time')
  return caller.id
}

/** The person an employment belongs to, from the bookings or HR Core. */
async function personOf(ctx: Ctx, employment: string): Promise<string | null> {
  const [booked] = await ctx.db.collection('account').list({ where: { employment }, limit: 1 })
  if (booked) return booked.person
  const job = await quietly(() => reader(ctx).get(employment), null)
  const employee = text(job?.employee)
  const e = employee ? await quietly(() => reader(ctx).get(employee), null) : null
  return text(e?.account)
}

export const accountBalance = defineAction(
  app,
  {
    description:
      'The hours on the overtime account of an employment on a day (today when empty), with the lowest it may go (overtime-account@1 balance). The person, their manager, HR, and apps HR lets draw time off read it.',
    effect: 'read',
    input: { employment: f.string({ required: true, maxLength: 200, label: 'Employment' }), on: f.date({ label: 'Day' }) },
    output: { hours: f.number({ required: true }), floor: f.number({ required: true }) },
  },
  async (input, ctx) => {
    const person = await personOf(ctx, input.employment)
    if (!person) throw notFound('Employment')
    if (ctx.user.app) await requireCaller(ctx)
    else if (person !== ctx.user.id && !(await ctx.access.me()).reports.includes(person) && !(await isTimeAdmin(ctx))) throw forbidden('Only the person, their manager and HR read this account')
    const b = await balanceOf(ctx, person, input.employment, input.on ?? today())
    return { hours: b.hours, floor: b.floor }
  },
)

export const drawTimeOff = defineAction(
  app,
  {
    title: 'Draw time off in lieu',
    description:
      'Books time off in lieu from an employment’s overtime account for an absence of the calling app (overtime-account@1 draw): refused with conflict when it would go below the account’s floor; the same source answers the first booking. Only an app HR lets draw, calling as itself.',
    effect: 'write',
    input: {
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
      hours: f.number({ required: true, min: 0.01, max: 2000, label: 'Hours' }),
      date: f.date({ required: true, label: 'Day' }),
      source: f.string({ required: true, maxLength: 300, label: 'Absence' }),
    },
    output: { id: f.string({ required: true }), balance: f.number({ required: true }) },
  },
  async (input, ctx) => {
    const caller = await requireCaller(ctx)
    const person = await personOf(ctx, input.employment)
    if (!person) throw notFound('Employment')
    const rows = standing(await ctx.db.collection('account').list({ where: { employment: input.employment, source: input.source }, limit: 50 }))
    const drawn = rows.find((r) => r.kind === 'time-off')
    const before = await balanceOf(ctx, person, input.employment, today())
    if (drawn) return { id: drawn.id, balance: before.hours }
    if (before.hours - input.hours < before.floor) throw conflict(`The overtime account has ${before.hours} hours; ${input.hours} would take it below ${before.floor}`)
    const [made] = await ctx.db.collection('account').post([
      { person, employment: input.employment, hours: -round(input.hours), kind: 'time-off', date: input.date, source: input.source, callerApp: [caller], note: null },
    ])
    return { id: made!.id, balance: round(before.hours - input.hours) }
  },
)

export const releaseTimeOff = defineAction(
  app,
  {
    title: 'Release time off in lieu',
    description: 'Gives back time off in lieu drawn for an absence of the calling app, e.g. when it is cancelled (overtime-account@1 release): the booking is reversed, never deleted.',
    effect: 'write',
    input: { source: f.string({ required: true, maxLength: 300, label: 'Absence' }) },
    output: { released: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireCaller(ctx)
    const rows = standing(await ctx.db.collection('account').list({ where: { source: input.source }, limit: 50 })).filter((r) => r.kind === 'time-off')
    for (const r of rows) await ctx.db.collection('account').reverse(r.id, { note: 'released' })
    return { released: rows.length > 0 }
  },
)

const BOOKABLE = ['opening', 'adjustment', 'payout'] as const

export const bookAccount = defineAction(
  app,
  {
    title: 'Book on the overtime account',
    description:
      'HR books on an employment’s overtime account (T11, T13): the opening balance at go-live, a correction, or hours paid out with their factor, each with a note. Bookings are never changed; a wrong one is reversed with reverseBooking.',
    effect: 'write',
    input: {
      person: f.person({ required: true, label: 'Person' }),
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
      kind: f.enum(BOOKABLE, { required: true, label: 'Kind' }),
      hours: f.number({ required: true, min: -2000, max: 2000, label: 'Hours' }),
      date: f.date({ required: true, label: 'Day' }),
      factor: f.number({ min: 0, max: 10, label: 'Factor' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireTimeAdmin(ctx)
    const issues: string[] = []
    if (!DAY.test(input.date)) issues.push('date: a day')
    if (!input.hours) issues.push('hours: not zero')
    if (input.kind === 'payout' && input.hours > 0) issues.push('hours: a payout takes hours from the account (minus)')
    if (input.kind === 'payout' && input.factor === undefined) issues.push('factor: the factor payroll pays the hours with, e.g. 1 or 1.25')
    if (!input.note?.trim()) issues.push('note: why')
    if (input.kind === 'opening') {
      const [had] = standing(await ctx.db.collection('account').list({ where: { employment: input.employment, kind: 'opening' }, limit: 5 }))
      if (had) issues.push('kind: the account has an opening balance; reverse it first')
    }
    if (issues.length) throw invalid('The booking is not complete', issues)
    const [made] = await ctx.db.collection('account').post([
      { person: input.person, employment: input.employment, kind: input.kind, hours: round(input.hours), date: input.date, factor: input.factor ?? null, note: input.note!.trim() },
    ])
    return { id: made!.id }
  },
)

export const reverseBooking = defineAction(
  app,
  {
    title: 'Reverse booking',
    description: 'HR reverses a wrong booking on the overtime account with a reason; the booking stays in the history.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 60, label: 'Booking' }), note: f.text({ required: true, maxLength: 1000, label: 'Reason' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireTimeAdmin(ctx)
    const row = await ctx.db.collection('account').get(input.id)
    if (!row) throw notFound('Booking')
    if (row.kind === 'time-off') throw conflict('Time off in lieu is given back by the app that drew it')
    const done = await ctx.db.collection('account').reverse(row.id, { note: input.note })
    return { id: done.id }
  },
)

export const myBalances = defineAction(
  app,
  {
    description:
      'Overtime balances of employments today: the caller’s own, or of the people named (their manager or HR only), each with booked and open hours and the caps. Trust-based time has no balance.',
    effect: 'read',
    input: { people: f.people({ label: 'People', description: 'Whose balances; the caller’s when empty. At most 50.' }) },
    output: { items: f.json({ required: true }) },
  },
  async (input, ctx) => {
    if (ctx.user.app) return { items: [] }
    const wanted = (input.people?.length ? input.people : [ctx.user.id]).slice(0, 50)
    const me = await ctx.access.me()
    const hr = await isTimeAdmin(ctx)
    const items: (Balance & { person: string; employment: string })[] = []
    for (const person of wanted) {
      if (person !== ctx.user.id && !me.reports.includes(person) && !hr) continue
      const rows = await ctx.db.collection('entries').list({ where: { person, workday: { gte: addDays(today(), -62) } }, limit: 200 })
      const booked = await ctx.db.collection('account').list({ where: { person }, limit: 200 })
      const jobs = [...new Set([...rows.map((e) => e.employment), ...booked.map((b) => b.employment)].filter((e): e is string => Boolean(e)))]
      for (const employment of jobs) items.push({ person, employment, ...(await balanceOf(ctx, person, employment, today())) })
    }
    return { items }
  },
)

export const allowApp = defineAction(
  app,
  {
    title: 'Let an app draw time off',
    description: 'HR lets an app of the workspace draw time off in lieu from overtime accounts (allowed: true), e.g. Leave, or stops it (false).',
    effect: 'write',
    input: { app: f.string({ required: true, maxLength: 60, label: 'App' }), allowed: f.boolean({ required: true, label: 'Allowed' }) },
    output: { apps: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireTimeAdmin(ctx)
    const known = await ctx.apps.list()
    if (input.allowed && !known.some((a) => a.id === input.app)) throw notFound('App')
    const rows = ctx.db.collection('connections')
    const [row] = await rows.list({ limit: 1 })
    const now = row?.apps ?? []
    const apps = input.allowed ? [...new Set([...now, input.app])] : now.filter((a) => a !== input.app)
    const saved = row ? await rows.update(row.id, { apps }) : await rows.insert({ apps })
    return { apps: saved.apps ?? [] }
  },
)

export const drawingApps = defineAction(
  app,
  {
    description: 'The apps of the workspace, those asking for overtime-account@1 first, with whether HR lets them draw time off in lieu.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireTimeAdmin(ctx)
    const [apps, rows] = await Promise.all([ctx.apps.list(), ctx.db.collection('connections').list({ limit: 1 })])
    const allowed = rows[0]?.apps ?? []
    return {
      items: apps
        .map((a) => ({ id: a.id, name: a.name, asks: a.asks.includes('overtime-account@1'), allowed: allowed.includes(a.id) }))
        .sort((a, b) => Number(b.asks) - Number(a.asks) || a.name.localeCompare(b.name)),
    }
  },
)
