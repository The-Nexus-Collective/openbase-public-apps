import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, addMonths, firstOfMonth, type Finding, type PlannedDay } from '../rules/core'
import type { Entry, OvertimeLine } from '../rules/time'
import { legalEntities, quietly, text } from '../shared/hr'
import { creditedHours, perWeek } from '../shared/account'
import type { Settings } from '../shared/settings'
import { today } from '../shared/day'
import { DAY, localTime } from '../shared/time'
import { absentOf, contextOf, planOf, type Context } from './facts'
import { conflict, forbidden, hrTeamFor, invalid, isPayroll, isTimeAdmin, notFound, reader, requirePayroll, requireTimeAdmin, scopesOf, type Ctx, type Rec } from './model'
import { settingsFor } from './entries'
import { trustBased } from './weeks'
import { zoneOfEmployment, zoneOfPerson } from './zones'

type Booking = Rec<'account'>

const round = (n: number) => Math.round(n * 100) / 100

/** Bookings that still count: not reversed and not reversing. */
function standing(rows: readonly Booking[]): Booking[] {
  const reversed = new Set(rows.map((r) => (r as Booking & { reverses?: string | null }).reverses).filter((x): x is string => Boolean(x)))
  return rows.filter((r) => !reversed.has(r.id) && !(r as Booking & { reverses?: string | null }).reverses)
}

/**
 * The overtime of the open span from `from` to `to` by the country rules
 * (T11, T12): for a running account the daily difference to the target, for
 * Poland the overtime of each settlement period so far. Trust-based days
 * count nothing (T6). The company's settings apply per month: deficits
 * counted or not, and the hours covered by the salary.
 */
export async function openOvertime(ctx: Ctx, c: Context, person: string, employment: string, from: string, to: string, usedBefore = 0): Promise<Open> {
  if (from > to) return { hours: 0, lines: [], findings: [], cap: null }
  const start = from < addDays(to, -365) ? addDays(to, -365) : from
  const rows = (await ctx.db.collection('entries').list({ where: { person, workday: { gte: start, lte: to }, state: 'confirmed' }, orderBy: { field: 'start', direction: 'asc' }, limit: 500 })).filter((e) => e.employment === employment)
  const planned = await planOf(ctx, employment, start, to)
  // Without target hours from HR Core there is no overtime to count: nothing is invented.
  if (!planned) return { hours: 0, lines: [], findings: [], cap: null }
  const plan: PlannedDay[] = planned.filter((p) => !trustBased(c, p.date))
  const absent = await absentOf(ctx, employment, start, to)
  const entries: Entry[] = rows.map((e) => ({ id: e.id, start: localTime(e.start, e.timeZone), end: localTime(e.end, e.timeZone), breakMinutes: e.breakMinutes ?? 0 }))
  const days = c.pack.workdays({ facts: c.facts, entries, plan }).filter((d) => d.date >= start && d.date <= to && !trustBased(c, d.date))
  // A day that is not over yet owes only what was worked on it so far: its deficit counts once it is over, hours above its target at once.
  // Counted from the morning, today's whole target stood as a deficit on every running account before anyone could work (OPEN-290).
  const now = today(c.zone)
  const workedOn = new Map<string, number>()
  for (const d of days) workedOn.set(d.date, (workedOn.get(d.date) ?? 0) + d.workedMinutes / 60)
  const absentOn = new Map(absent.map((a) => [a.date, a.hours]))
  const owedSoFar = plan.map((p) => (p.date < now ? p : { ...p, hours: Math.min(p.hours, (workedOn.get(p.date) ?? 0) + (absentOn.get(p.date) ?? 0)) }))
  const lines: OvertimeLine[] = []
  const findings: Finding[] = []
  const used = new Map<number, number>([[Number(start.slice(0, 4)), usedBefore]])
  // The last span ends on `to`: its cap is the year of `to` so far.
  let cap: YearCap | null = null
  for (let at = start; at <= to; ) {
    const settlement = c.pack.period({ facts: c.facts, on: at })
    const period = settlement ?? { from: firstOfMonth(at), to: addDays(firstOfMonth(addDays(firstOfMonth(at), 32)), -1) }
    const span = { from: at, to: period.to < to ? period.to : to }
    const year = Number(span.to.slice(0, 4))
    // A settlement period (Poland) counts against the calendar's norm and no day's deficit: its plan stays as planned.
    const counted = settlement ? plan : owedSoFar
    const result = c.pack.overtime({ facts: c.facts, period: { from: period.from, to: span.to }, days: days.filter((d) => d.date >= span.from && d.date <= span.to), plan: counted.filter((p) => p.date >= span.from && p.date <= span.to), absent, usedThisYear: used.get(year) ?? 0 })
    const mine = result.lines.filter((l) => l.date >= span.from && l.date <= span.to)
    lines.push(...mine)
    used.set(year, (used.get(year) ?? 0) + mine.reduce((t, l) => t + Math.max(0, l.hours), 0))
    findings.push(...result.findings)
    cap = result.cap ? { used: result.cap.used, limit: result.cap.limit, year: result.cap.year } : null
    at = addDays(span.to, 1)
  }
  // Counting per week (T11): a running account's daily differences become one line per week, on its last day in the span.
  const weekly = !c.pack.period({ facts: c.facts, on: to }) && (await settingsFor(ctx, person, c.facts.legalEntity || null, to)).weekly
  if (weekly) lines.splice(0, lines.length, ...perWeek(lines, to))
  const months = [...new Set(lines.map((l) => l.date.slice(0, 7)))]
  const perMonth = new Map<string, Settings>()
  for (const m of months) perMonth.set(m, await settingsFor(ctx, person, c.facts.legalEntity || null, `${m}-01`))
  const hours = creditedHours(lines, (month) => perMonth.get(month)!)
  return { hours, lines, findings, cap }
}

/** The overtime counted against a yearly cap the country sets (Poland 150 hours, art. 151 § 3 KP): used so far in `year`. */
export type YearCap = { used: number; limit: number; year: number }

export type Open = { hours: number; lines: OvertimeLine[]; findings: Finding[]; cap: YearCap | null }

export type Norms = { month: number; period: { from: string; to: string; norm: number; worked: number } }

/**
 * The working-time norms for payroll where the country rules count in
 * settlement periods (Poland, art. 130 KP; T15): the norm of the month, and
 * of the settlement period the month ends in with the hours worked in it up
 * to the month's end. Null without periods (Germany) or target hours.
 */
export async function normsOf(ctx: Ctx, c: Context, person: string, employment: string, month: { from: string; to: string }): Promise<Norms | null> {
  const period = c.pack.period({ facts: c.facts, on: month.to })
  if (!period) return null
  const plan = await planOf(ctx, employment, period.from, period.to)
  if (!plan) return null
  const absent = await absentOf(ctx, employment, period.from, period.to)
  const rows = (await ctx.db.collection('entries').list({ where: { person, workday: { gte: period.from, lte: month.to }, state: 'confirmed' }, orderBy: { field: 'start', direction: 'asc' }, limit: 500 })).filter((e) => e.employment === employment)
  const entries: Entry[] = rows.map((e) => ({ id: e.id, start: localTime(e.start, e.timeZone), end: localTime(e.end, e.timeZone), breakMinutes: e.breakMinutes ?? 0 }))
  const days = c.pack.workdays({ facts: c.facts, entries, plan }).filter((d) => d.date >= period.from && d.date <= month.to)
  const whole = c.pack.overtime({ facts: c.facts, period, days, plan, absent, usedThisYear: 0 })
  const inMonth = (d: { date: string }) => d.date >= month.from && d.date <= month.to
  const own = c.pack.overtime({ facts: c.facts, period: month, days: days.filter(inMonth), plan: plan.filter(inMonth), absent: absent.filter(inMonth), usedThisYear: 0 })
  return { month: round(own.norm), period: { from: period.from, to: period.to, norm: round(whole.norm), worked: round(whole.worked) } }
}

/** Positive overtime hours by supplement percent, e.g. { "50": 3, "100": 2 }: what payroll pays at which rate (PL36). */
export function bySupplement(lines: readonly OvertimeLine[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const l of lines) if (l.hours > 0) out[String(l.supplement)] = round((out[String(l.supplement)] ?? 0) + l.hours)
  return out
}

export type ShownFinding = { rule: string; severity: 'info' | 'warning'; to: Finding['to']; on: string | null; data: Record<string, string | number> }

export type Balance = { hours: number; booked: number; open: number; floor: number; upperCap: number | null; since: string; findings: ShownFinding[]; account: boolean; upcoming: number; yearCap: YearCap | null }

/**
 * The oldest day of the hours above zero that are still on the account,
 * counting what was taken out against the oldest first: for the rule that
 * account hours are paid or given back within a time (MiLoG § 2 (2), G10).
 */
export function oldestOpenCredit(bookings: readonly { date: string; hours: number }[]): string | null {
  const plus = bookings.filter((b) => b.hours > 0).sort((a, b) => (a.date < b.date ? -1 : 1))
  let minus = -bookings.filter((b) => b.hours < 0).reduce((t, b) => t + b.hours, 0)
  for (const b of plus) {
    if (minus >= b.hours) {
      minus -= b.hours
      continue
    }
    return b.date
  }
  return null
}

/** The balance of an employment on a day: standing bookings up to it, and the open overtime after the last closed period. */
export async function balanceOf(ctx: Ctx, person: string, employment: string, on: string): Promise<Balance> {
  const rows = standing(await ctx.db.collection('account').list({ where: { employment }, limit: 500 }))
  // Time off already drawn for a later day is promised: it counts at once.
  const booked = rows.filter((r) => r.date <= on || r.kind === 'time-off').reduce((s, r) => s + r.hours, 0)
  const closedUntil = rows.filter((r) => r.kind === 'period' && r.until).map((r) => r.until!).sort().pop()
  const opening = rows.filter((r) => r.kind === 'opening').map((r) => r.date).sort().pop()
  const c = await contextOf(ctx, reader(ctx), person, employment, null)
  const since = closedUntil ? addDays(closedUntil, 1) : opening ?? (c.facts.start > c.pack.firstDay ? c.facts.start : c.pack.firstDay)
  // Overtime already booked for closed periods of the same year counts against a yearly cap (PL36).
  const usedBefore = rows.filter((r) => r.kind === 'period' && r.hours > 0 && r.date.slice(0, 4) === since.slice(0, 4) && (r.until ?? r.date) < since).reduce((t, r) => t + r.hours, 0)
  const open = await openOvertime(ctx, c, person, employment, since, on, usedBefore)
  const s = await settingsFor(ctx, person, c.facts.legalEntity || null, on)
  // Without an overtime account (the policy says so, e.g. for the hourly paid) nothing is counted or warned.
  if (!s.account) return { hours: 0, booked: 0, open: 0, floor: 0, upperCap: null, since, findings: [], account: false, upcoming: 0, yearCap: null }
  const hours = round(booked + open.hours)
  const findings: ShownFinding[] = open.findings.map((f) => ({ rule: f.rule, severity: f.severity, to: f.to, on: f.on ?? null, data: { ...f.data } }))
  if (s.upperCap !== null && hours > s.upperCap) findings.push({ rule: 'time.balance-above-cap', severity: 'warning', to: 'manager', on, data: { hours, limit: s.upperCap } })
  if (hours < s.lowerCap) findings.push({ rule: 'time.balance-below-floor', severity: 'warning', to: 'manager', on, data: { hours, limit: s.lowerCap } })
  // The pack names how long account hours may stay before they are paid or given back, for those it flags (G10).
  const settle = settleMonthsOf(c, on)
  if (settle) {
    const oldest = oldestOpenCredit(rows.filter((r) => r.date <= on))
    if (oldest && oldest < addMonths(on, -settle.months)) findings.push({ rule: 'time.account-age', severity: 'warning', to: 'hr', on, data: { since: oldest, months: settle.months } })
  }
  // Time off drawn for later days already counts in the balance; shown apart, the person sees what is promised (§11).
  const upcoming = round(rows.filter((r) => r.kind === 'time-off' && r.date > on).reduce((t, r) => t - r.hours, 0))
  // A yearly cap shows from the first hour, not only once it is passed (PL36).
  const yearCap = open.cap && open.cap.year === Number(on.slice(0, 4)) ? { ...open.cap, used: round(open.cap.used) } : null
  return { hours, booked: round(booked), open: open.hours, floor: s.lowerCap, upperCap: s.upperCap, since, findings, account: true, upcoming, yearCap }
}

/** How many months account hours may stay for this employment, when its pack says so for a flag it carries. */
function settleMonthsOf(c: Context, on: string): { months: number } | null {
  const cc = (c.pack.country ?? '').toLowerCase()
  if (!cc) return null
  const key = `${cc}.time.accountSettleMonths`
  const row = c.pack.values.find((v) => v.key === key && v.validFrom <= on && (v.validUntil === null || on <= v.validUntil))
  const flag = c.pack.values.find((v) => v.key === `${cc}.time.accountSettleFlag` && v.validFrom <= on && (v.validUntil === null || on <= v.validUntil))
  if (!row || typeof row.value !== 'number') return null
  if (flag && typeof flag.value === 'string' && !c.facts.flags.some((f) => f.kind === flag.value && f.from <= on && (f.to === null || on <= f.to))) return null
  return { months: row.value }
}

/**
 * Hours off per overtime hour (T13): the country rules' ratio where the law
 * sets one (Poland: 1 at the person's request, 1.5 set by the employer),
 * else the legal entity's own factor (Germany: contractual, default 1).
 */
export async function timeOffFactor(ctx: Ctx, person: string, employment: string, on: string, by: 'person' | 'employer'): Promise<number> {
  const c = await contextOf(ctx, reader(ctx), person, employment, null)
  const law = c.pack.overtime({ facts: c.facts, period: { from: on, to: on }, days: [], plan: [], absent: [], usedThisYear: 0 }).timeOff
  if (law) return by === 'employer' ? law.byEmployer : law.onRequest
  return (await settingsFor(ctx, person, c.facts.legalEntity || null, on)).timeOffFactor
}

/** Whether an app calling as itself is one HR lets draw time off. */
async function requireCaller(ctx: Ctx): Promise<string> {
  const caller = ctx.user.app
  if (!caller) throw forbidden('Apps draw time off in lieu as themselves, from a trigger or schedule')
  const [row] = await ctx.db.collection('connections').list({ limit: 1 })
  if (!(row?.apps ?? []).includes(caller.id)) throw forbidden('HR has not let this app draw time off in lieu in HR Time')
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
      'The hours on the overtime account of an employment on a day (today when empty), with the lowest it may go, and with hours given what drawing them would cost after the time-off factor (overtime-account@1 balance). The person, their manager, HR, and apps HR lets draw time off read it.',
    effect: 'read',
    input: {
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
      on: f.date({ label: 'Day' }),
      hours: f.number({ min: 0.01, max: 2000, label: 'Hours off', description: 'Time off to price: the answer adds what drawing it would cost.' }),
      by: f.enum(['person', 'employer'] as const, { label: 'Set by', description: 'As for draw: the person asked for it, or the employer set it.' }),
    },
    output: { hours: f.number({ required: true }), floor: f.number({ required: true }), cost: f.number() },
  },
  async (input, ctx) => {
    const person = await personOf(ctx, input.employment)
    if (!person) throw notFound('Employment')
    if (ctx.user.app) await requireCaller(ctx)
    else if (person !== ctx.user.id && !(await ctx.access.me()).reports.includes(person) && !(await isTimeAdmin(ctx)) && !(await isPayroll(ctx)) && !(await scopesOf(ctx)).size) throw forbidden('Only the person, their manager and HR read this account')
    const on = input.on ?? today(await zoneOfEmployment(ctx, input.employment, null))
    const b = await balanceOf(ctx, person, input.employment, on)
    if (input.hours === undefined || input.hours === null) return { hours: b.hours, floor: b.floor }
    // The same price draw would charge (T13, PL36), so a leave app checks what will be booked.
    const factor = await timeOffFactor(ctx, person, input.employment, on, input.by ?? 'person')
    return { hours: b.hours, floor: b.floor, cost: round(input.hours / factor) }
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
      by: f.enum(['person', 'employer'] as const, { label: 'Set by', description: 'Who set the time off: the person asked for it, or the employer set it; the country rules may give more hours off per overtime hour then (1.5 in Poland).' }),
    },
    output: { id: f.string({ required: true }), balance: f.number({ required: true }) },
  },
  async (input, ctx) => {
    const caller = await requireCaller(ctx)
    const person = await personOf(ctx, input.employment)
    if (!person) throw notFound('Employment')
    const rows = standing(await ctx.db.collection('account').list({ where: { employment: input.employment, source: input.source }, limit: 50 }))
    const drawn = rows.find((r) => r.kind === 'time-off')
    const before = await balanceOf(ctx, person, input.employment, today(await zoneOfEmployment(ctx, input.employment, null)))
    if (drawn) return { id: drawn.id, balance: before.hours }
    if (!before.account) throw conflict('This person has no overtime account')
    const factor = await timeOffFactor(ctx, person, input.employment, input.date, input.by ?? 'person')
    // Hours off per overtime hour: the account gives up hours off divided by the factor (T13, PL36).
    const cost = round(input.hours / factor)
    if (before.hours - cost < before.floor) throw conflict(`The overtime account has ${before.hours} hours; ${cost} would take it below ${before.floor}`)
    const [made] = await ctx.db.collection('account').post([
      { person, employment: input.employment, hours: -cost, kind: 'time-off', date: input.date, source: input.source, callerApp: [caller], factor, note: null, hrTeam: await hrTeamFor(ctx, text((await quietly(() => reader(ctx).get(input.employment), null))?.legalEntity)) },
    ])
    return { id: made!.id, balance: round(before.hours - cost) }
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
    await requirePayroll(ctx)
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
    const job = await quietly(() => reader(ctx).get(input.employment), null)
    const [made] = await ctx.db.collection('account').post([
      { person: input.person, employment: input.employment, kind: input.kind, hours: round(input.hours), date: input.date, factor: input.factor ?? null, note: input.note!.trim(), hrTeam: await hrTeamFor(ctx, text(job?.legalEntity)) },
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
    await requirePayroll(ctx)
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
    const hr = (await isTimeAdmin(ctx)) || (await isPayroll(ctx)) || (await scopesOf(ctx)).size > 0
    const items: (Balance & { person: string; employment: string; legalEntityName: string })[] = []
    // The legal entity's name tells HR which employment a booking goes to when a person has several.
    const entityNames = new Map((await quietly(() => legalEntities(reader(ctx)), [])).map((e) => [e.ref, e.name]))
    for (const person of wanted) {
      if (person !== ctx.user.id && !me.reports.includes(person) && !hr) continue
      const rows = await ctx.db.collection('entries').list({ where: { person, workday: { gte: addDays(today(await zoneOfPerson(ctx, person)), -62) } }, limit: 200 })
      const booked = await ctx.db.collection('account').list({ where: { person }, limit: 200 })
      const jobs = [...new Set([...rows.map((e) => e.employment), ...booked.map((b) => b.employment)].filter((e): e is string => Boolean(e)))]
      for (const employment of jobs) {
        const b = await balanceOf(ctx, person, employment, today(await zoneOfEmployment(ctx, employment, null)))
        if (!b.account) continue
        // Findings for HR (a flag's consequences, a legal cap) reach the person and HR, never the manager.
        const findings = person === ctx.user.id || hr ? b.findings : b.findings.filter((f) => f.to !== 'hr')
        const job = await quietly(() => reader(ctx).get(employment), null)
        items.push({ person, employment, legalEntityName: entityNames.get(text(job?.legalEntity) ?? '') ?? '', ...b, findings })
      }
    }
    return { items }
  },
)

export const allowApp = defineAction(
  app,
  {
    title: 'Let an app draw time off',
    description: 'HR lets an app of the workspace draw time off in lieu from overtime accounts (allowed: true), e.g. HR Leave, or stops it (false).',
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
