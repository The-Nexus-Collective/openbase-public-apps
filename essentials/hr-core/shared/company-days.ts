import { addDays, isDate } from './dates'
import { easterSunday } from './holiday-calendar'

/**
 * Company days on a date. A day is either for its one date or yearly: then it
 * repeats every year from the year of its date on, up to `lastYear` when set:
 * on the same day of the month (29 February only in leap years), on the nth
 * weekday of a month (`rule` weekday, -1 for the last) or a number of days
 * from Easter Sunday (`rule` easter).
 */

export type CompanyDayLike = {
  date: string
  workShare: number
  location?: string | null
  yearly?: boolean | null
  rule?: 'weekday' | 'easter' | null
  month?: number | null
  weekday?: number | null
  nth?: number | null
  easterOffset?: number | null
  lastYear?: number | null
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** The nth weekday (0 Sunday) of a month, -1 for the last; null when the month has no such day, e.g. a fifth Monday. */
export function nthWeekday(year: number, month: number, weekday: number, nth: number): string | null {
  if (nth === -1) {
    const last = new Date(Date.UTC(year, month, 0))
    const back = (last.getUTCDay() - weekday + 7) % 7
    return `${year}-${pad(month)}-${pad(last.getUTCDate() - back)}`
  }
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  const day = 1 + ((weekday - first + 7) % 7) + (nth - 1) * 7
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate() ? `${year}-${pad(month)}-${pad(day)}` : null
}

/** The date a repeating company day falls on in a year, or null when it does not that year. */
export function dateIn(day: CompanyDayLike, year: number): string | null {
  const from = Number(day.date.slice(0, 4))
  if (year < from || (day.lastYear && year > day.lastYear)) return null
  let date: string | null
  if (day.rule === 'weekday') date = day.month && day.weekday !== null && day.weekday !== undefined && day.nth ? nthWeekday(year, day.month, day.weekday, day.nth) : null
  else if (day.rule === 'easter') date = addDays(easterSunday(year), day.easterOffset ?? 0)
  else date = `${pad(year, 4)}${day.date.slice(4)}`
  // The first year starts on the day's own date: a rule never reaches back before it.
  return date && isDate(date) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date) && date >= day.date ? date : null
}

/** Whether a company day falls on `date`. */
export function fallsOn(day: CompanyDayLike, date: string): boolean {
  if (day.date === date && !day.rule) return true
  return Boolean(day.yearly) && dateIn(day, Number(date.slice(0, 4))) === date
}

/**
 * The company day that counts at a location on a date. One for the location
 * wins over one for all locations, so a local holiday stays; within each, a
 * day for that one date wins over a yearly one, so a single year can differ.
 */
export function companyDayOn<T extends CompanyDayLike>(days: readonly T[], date: string, location: string | null): T | null {
  const rank = (d: T) => (d.location ? 0 : 2) + (d.yearly ? 1 : 0)
  let best: T | null = null
  for (const d of days) {
    if (d.location && d.location !== location) continue
    if (!fallsOn(d, date)) continue
    if (!best || rank(d) < rank(best)) best = d
  }
  return best
}

/** The company days that count at a location in a year, one per date, by date. */
export function companyDaysIn<T extends CompanyDayLike>(days: readonly T[], year: number, location: string | null): { date: string; day: T }[] {
  const dates = new Set<string>()
  for (const d of days) {
    const date = d.yearly ? dateIn(d, year) : d.date
    if (date && date.startsWith(`${pad(year, 4)}-`)) dates.add(date)
  }
  return [...dates]
    .sort()
    .flatMap((date) => {
      const day = companyDayOn(days, date, location)
      return day ? [{ date, day }] : []
    })
}

/** Whether two company days would claim the same day: same locations, and both for one date or both yearly on the same day of the year. */
export function sameCompanyDay(a: CompanyDayLike, b: CompanyDayLike): boolean {
  if ((a.location ?? null) !== (b.location ?? null)) return false
  if (Boolean(a.yearly) !== Boolean(b.yearly)) return false
  if (!a.yearly) return a.date === b.date
  if ((a.rule ?? null) !== (b.rule ?? null)) return false
  if (a.rule === 'weekday') return a.month === b.month && a.weekday === b.weekday && a.nth === b.nth
  if (a.rule === 'easter') return (a.easterOffset ?? 0) === (b.easterOffset ?? 0)
  return a.date.slice(5) === b.date.slice(5)
}
