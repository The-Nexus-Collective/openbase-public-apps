import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { addDays, addMonths, lastOfMonth } from '../rules/core'
import { text } from '../shared/hr'
import { today } from '../shared/day'
import { openOvertime } from './account'
import { computeDays, reviewOwedDays } from './days'
import { absentOf, contextOf, planOf } from './facts'
import { reader, type Ctx, type Rec } from './model'
import type { Totals } from './months'
import { zoneOfEmployment, zonesOf } from './zones'

const round = (n: number) => Math.round(n * 100) / 100

/** How far back open time is computed again: the open months the close day can still reach. */
const OPEN_DAYS = 45

type Formats = { get(ref: string): Promise<Record<string, unknown> | null> }

/**
 * An absence approved, changed or cancelled in Leave changes the target of
 * its days and whether work on them is an exception (T12, T14): its days
 * are computed again, up to 62 days of it.
 */
async function onAbsence(ctx: Ctx, ref: string): Promise<void> {
  const absence = await (ctx.formats as unknown as Formats).get(ref)
  const person = text(absence?.person)
  const employment = text(absence?.employment)
  const start = text(absence?.startDate)
  const end = text(absence?.endDate)
  if (!absence || !person || !start || !end) return
  const to = end < addDays(start, 61) ? end : addDays(start, 61)
  const job = employment ? await reader(ctx).get(employment).catch(() => null) : null
  await computeDays(ctx, person, employment, text(job?.legalEntity), addDays(start, -1), addDays(to, 1))
}

export const absenceApproved = defineTrigger(app, { on: { contract: 'absence@1', event: 'approved' }, as: 'app', description: 'Computes the days of an approved absence again: its target falls and work on it becomes an exception (T12).' }, async (event, ctx) => {
  if (event.kind === 'contract') await onAbsence(ctx, event.ref)
})

export const absenceCancelled = defineTrigger(app, { on: { contract: 'absence@1', event: 'cancelled' }, as: 'app', description: 'Computes the days of a cancelled absence again (T12, T14).' }, async (event, ctx) => {
  if (event.kind === 'contract') await onAbsence(ctx, event.ref)
})

export const absenceChanged = defineTrigger(app, { on: { contract: 'absence@1', event: 'changed' }, as: 'app', description: 'Computes the days of a changed absence again (T12, T14).' }, async (event, ctx) => {
  if (event.kind === 'contract') await onAbsence(ctx, event.ref)
})

/** The last day a month counts so far: its last day, or `until` while the month runs (Till, OPEN-274). */
export function countedUntil(month: string, until?: string | null): string {
  const last = lastOfMonth(`${month}-01`)
  return until && until < last ? until : last
}

/**
 * What a month totals now: target, worked and overtime, without booking
 * anything. With `until` (today) a running month counts its target and
 * overtime only up to that day, so its first week is not set against the
 * whole month's target, and that day only what was worked on it so far; a
 * past month counts whole.
 */
export async function totalsNow(ctx: Ctx, m: Rec<'months'>, until?: string | null): Promise<{ target: number | null; worked: number; overtime: number }> {
  const from = `${m.month}-01`
  const to = countedUntil(m.month, until)
  if (to < from) return { target: null, worked: 0, overtime: 0 }
  const employment = m.employment ?? null
  const plan = (await planOf(ctx, employment, from, to))?.filter((p) => p.date >= from && p.date <= to) ?? null
  const absent = employment ? await absentOf(ctx, employment, from, to) : []
  const absentOn = new Map(absent.map((a) => [a.date, a.hours]))
  const days = (await ctx.db.collection('days').list({ where: { person: m.person, date: { gte: from, lte: to } }, limit: 50 })).filter((d) => (d.employment ?? null) === employment)
  let overtime = 0
  if (employment && plan) {
    const c = await contextOf(ctx, reader(ctx), m.person, employment, m.legalEntity ?? null)
    overtime = (await openOvertime(ctx, c, m.person, employment, from, to)).hours
  }
  // As for the balance, a day not over yet owes only what was worked on it so far (OPEN-290).
  const workedOn = new Map<string, number>()
  for (const d of days) workedOn.set(d.date, (workedOn.get(d.date) ?? 0) + (d.workedMinutes ?? 0) / 60)
  const owed = (p: { date: string; hours: number }) => {
    const target = Math.max(0, p.hours - (absentOn.get(p.date) ?? 0))
    return until && p.date >= until ? Math.min(target, workedOn.get(p.date) ?? 0) : target
  }
  return {
    target: plan ? round(plan.reduce((s, p) => s + owed(p), 0)) : null,
    worked: round(days.reduce((s, d) => s + (d.workedMinutes ?? 0), 0) / 60),
    overtime,
  }
}

/** The figures of a closed month a change would alter, closed against now; null when none would. */
export function driftOf(closed: Pick<Totals, 'target' | 'worked' | 'overtime'>, now: { target: number | null; worked: number; overtime: number }): Record<string, { closed: number | null; now: number | null }> | null {
  const out: Record<string, { closed: number | null; now: number | null }> = {}
  for (const k of ['target', 'worked', 'overtime'] as const) {
    const a = closed[k] ?? null
    const b = now[k] ?? null
    if (a === null && b === null) continue
    if (a === null || b === null || Math.abs(a - b) > 0.01) out[k] = { closed: a, now: b }
  }
  return Object.keys(out).length ? out : null
}

/**
 * Every night (T14): the open days of the last weeks are computed again, so
 * changes of working time, holidays and company days in HR Core reach them
 * (HR Core raises no event for these); for months closed in the last three
 * months HR sees what a change would alter, and reopens them if needed.
 * Each employment's days are a run of their own (`continueRun`, `run: 'recompute'`): one run
 * for everyone would outgrow a run's time in a workspace of any size.
 */
export const recompute = defineTrigger(app, { on: { schedule: 'daily', at: '04:30' }, as: 'app', description: 'Computes open days again for changes of working time, holidays and company days, lists what a change would alter in closed months (T14), and marks days off owed as given or overdue (G5, PL38).' }, async (_event, ctx) => {
  const now = today((await zonesOf(ctx)).company)
  // One day of slack: a zone behind the company's may still be on the day before.
  const recent = await ctx.db.collection('days').list({ where: { date: { gte: addDays(now, -OPEN_DAYS - 1) } }, limit: 500 })
  const jobs = new Map<string, Job>()
  for (const d of recent) jobs.set(`${d.person}:${d.employment ?? '-'}`, { person: d.person, employment: d.employment ?? null, legalEntity: d.legalEntity ?? null })
  const at = new Date()
  // A timer key takes no `@`: the employment's record id stands for its ref.
  for (const job of jobs.values()) await ctx.timers.set({ trigger: 'continueRun', key: `recompute:${job.person}:${job.employment?.split(':').pop() ?? '-'}`, at, data: { run: 'recompute', ...job } })
  const closed = await ctx.db.collection('months').list({ where: { state: 'closed', month: { gte: addMonths(`${now.slice(0, 7)}-01`, -3).slice(0, 7) } }, limit: 200 })
  for (const m of closed) {
    const totals = (m.totals as Totals | null) ?? null
    if (!totals) continue
    const drift = driftOf(totals, await totalsNow(ctx, m))
    if (JSON.stringify(drift) !== JSON.stringify(m.drift ?? null)) await ctx.db.collection('months').update(m.id, { drift }, { expectedVersion: m.version })
  }
  await reviewOwedDays(ctx)
})

type Job = { person: string; employment: string | null; legalEntity: string | null }

const jobOf = (data: unknown): Job | null => {
  const d = (data ?? {}) as Record<string, unknown>
  return typeof d.person === 'string' ? { person: d.person, employment: text(d.employment), legalEntity: text(d.legalEntity) } : null
}

/**
 * One employment's open days of the last weeks, computed again for the nightly run; or one day, a Sunday after an
 * entered one (laterSundays). A branch of the timer `continueRun` (`run: 'recompute'`), as HR Time has the 30 triggers
 * an app may have; a timer set for the earlier trigger `recomputeOne` while it was replaced is lost, and the next
 * night's run computes those days again.
 */
export async function recomputeOne(ctx: Ctx, data: unknown): Promise<void> {
  const job = jobOf(data)
  if (!job) return
  const day = text((data as Record<string, unknown> | null)?.day)
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    await computeDays(ctx, job.person, job.employment, job.legalEntity, day, day)
    return
  }
  const theirs = today(await zoneOfEmployment(ctx, job.employment, job.legalEntity))
  await computeDays(ctx, job.person, job.employment, job.legalEntity, addDays(theirs, -OPEN_DAYS), addDays(theirs, -1))
}
