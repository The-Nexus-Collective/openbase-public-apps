const DAY = 86_400_000
/** Reminders go out at this hour (UTC), in the morning across Europe. */
const REMIND_HOUR_UTC = 7

function parseDay(day: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(day)
  if (!match) return null
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) }
}

function dayString(t: number): string {
  return new Date(t).toISOString().slice(0, 10)
}

function utcDay(y: number, m: number, d: number): number {
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Date.UTC(y, m - 1, Math.min(d, last))
}

/** The day the occasion next falls on, today included; a yearly one moves to its date this year or next (29 February to the 28th). */
export function nextOccurrence(occasion: { date: string; yearly?: boolean | null }, now: Date = new Date(), after?: string): string | null {
  const p = parseDay(occasion.date)
  if (!p) return null
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const last = after ? parseDay(after) : null
  const from = last ? Math.max(today, utcDay(last.y, last.m, last.d) + DAY) : today
  if (!occasion.yearly) {
    const t = utcDay(p.y, p.m, p.d)
    return t >= from ? dayString(t) : null
  }
  const y = new Date(from).getUTCFullYear()
  for (const year of [y, y + 1]) {
    const t = utcDay(year, p.m, p.d)
    if (t >= from) return dayString(t)
  }
  return null
}

/** When the reminder for an occurrence is due. */
export function reminderTime(occurrence: string, remindDays: number): Date {
  const p = parseDay(occurrence)!
  return new Date(utcDay(p.y, p.m, p.d) - remindDays * DAY + REMIND_HOUR_UTC * 3_600_000)
}

/** Whole days from today to a day (0 today). */
export function daysUntil(day: string, now: Date = new Date()): number {
  const p = parseDay(day)
  if (!p) return 0
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return Math.round((utcDay(p.y, p.m, p.d) - today) / DAY)
}

/** Years since the occasion's first date on its next occurrence, for birthdays and anniversaries. */
export function yearsOn(occasion: { date: string }, occurrence: string): number | null {
  const a = parseDay(occasion.date)
  const b = parseDay(occurrence)
  if (!a || !b || b.y <= a.y) return null
  return b.y - a.y
}

export const DEFAULT_REMIND_DAYS = 7
