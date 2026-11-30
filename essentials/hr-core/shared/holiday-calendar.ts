/**
 * A location's public holiday calendar as HR Core stores it: a country of
 * the OS calendar (`DE`, the nationwide holidays) or a country and one of
 * its regions (`DE-BY`, `GB-SCT`). The OS keeps which days are holidays
 * there (ADR 0042); HR Core keeps only what a location makes of them: the
 * holidays it works on and its company days.
 */

/** Region codes are the OS catalog's; some are names, e.g. DE-Augsburg. */
export const HOLIDAY_CALENDAR_MAX = 40

export function placeOf(calendar: string): { country: string; region: string | null } {
  const at = calendar.indexOf('-')
  return at < 0 ? { country: calendar.toUpperCase(), region: null } : { country: calendar.slice(0, at).toUpperCase(), region: calendar.slice(at + 1) || null }
}

export function calendarOf(country: string, region: string | null): string {
  return region ? `${country}-${region}` : country
}

/** A holiday of a location's calendar. `key` is its English name, the same in every language, by which a location switches it off. */
export type PublicHoliday = { date: string; key: string; name: string; substitute?: true }

/** Easter Sunday of the Gregorian calendar (Meeus/Jones/Butcher), for company days that move with Easter. */
export function easterSunday(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}
