import { OpenBaseError } from '@openbase/app-sdk/server'
import { addDays, type Day, type PlannedDay } from '../rules/core'
import { personDays, type Employment } from './hr'
import type { Ctx } from './model'
import { dayOf } from './zones'

/** How far ahead the person's page lists holidays and company days. */
export const HOLIDAYS_AHEAD_DAYS = 364
/** The kept days are read again once they reach less than this far ahead. */
const KEPT_AT_LEAST_DAYS = 330

export type HolidayDay = { date: Day; kind: 'holiday' | 'company-day'; name: string | null; half: boolean }

/** The public holidays and company days of a plan; a day with fewer hours than scheduled is half. */
export function holidaysOf(plan: readonly PlannedDay[]): HolidayDay[] {
  return plan
    .filter((d) => d.reason === 'holiday' || d.reason === 'company-day')
    .map((d) => ({ date: d.date, kind: d.reason as HolidayDay['kind'], name: d.holiday ?? null, half: d.scheduled > 0 && d.hours > 0 && d.hours < d.scheduled }))
}

/** The days the page lists: from the person's today for a year, not past the employment's end; null when that is over. */
export async function windowOf(ctx: Ctx, employment: Employment): Promise<{ from: Day; to: Day } | null> {
  const from = await dayOf(ctx, employment)
  const ahead = addDays(from, HOLIDAYS_AHEAD_DAYS)
  const to = employment.exit && employment.exit < ahead ? employment.exit : ahead
  return to < from ? null : { from, to }
}

const kept = (ctx: Ctx, employment: string) => ctx.db.collection('holidaysAhead').list({ where: { employment }, limit: 1 }).then((rows) => rows[0] ?? null)

/**
 * The days as the nightly run last read them from HR Core, from `from` on (OPEN-248): what `holidays` answers when
 * the request may only read data, where a call to HR Core counts as a write. Null when nothing was kept yet.
 */
export async function keptHolidays(ctx: Ctx, employment: string, from: Day, to: Day): Promise<{ days: HolidayDay[]; readOn: Day } | null> {
  const row = await kept(ctx, employment)
  if (!row) return null
  const days = (Array.isArray(row.days) ? (row.days as HolidayDay[]) : []).filter((d) => d.date >= from && d.date <= to)
  return { days, readOn: row.readOn }
}

/**
 * Keeps an employment's holidays and company days ahead, as the app, for `holidays` under a read-only request. Read
 * from HR Core's `personDays` every night; written only when a day changed or the kept days reach less than
 * KEPT_AT_LEAST_DAYS ahead, so the record's history stays short. Where HR Core does not offer `personDays` or refuses,
 * nothing is kept and nothing fails.
 */
export async function keepHolidays(ctx: Ctx, employment: Employment, person: string): Promise<boolean> {
  const window = await windowOf(ctx, employment)
  if (!window) {
    // The employment is over: nothing lies ahead, so nothing is kept.
    const row = await kept(ctx, employment.ref)
    if (row) await ctx.db.collection('holidaysAhead').delete(row.id)
    return false
  }
  let plan: PlannedDay[] | null
  try {
    plan = await personDays(ctx, employment.ref, window.from, window.to)
  } catch (err) {
    if (err instanceof OpenBaseError) return false
    throw err
  }
  if (!plan) return false
  const days = holidaysOf(plan)
  const row = await kept(ctx, employment.ref)
  const holdsTo = (r: { to: Day }) => r.to >= window.to || r.to >= addDays(window.from, KEPT_AT_LEAST_DAYS)
  if (row && holdsTo(row)) {
    const overlap = (list: readonly HolidayDay[]) => JSON.stringify(list.filter((d) => d.date >= window.from && d.date <= row.to))
    if (overlap(Array.isArray(row.days) ? (row.days as HolidayDay[]) : []) === overlap(days)) return false
  }
  const data = { person, employment: employment.ref, from: window.from, to: window.to, days, readOn: window.from }
  if (row) await ctx.db.collection('holidaysAhead').update(row.id, data)
  else await ctx.db.collection('holidaysAhead').insert(data)
  return true
}
