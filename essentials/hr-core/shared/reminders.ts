import { addDays, daysInMonth, dateOf } from './dates'

/**
 * Reminders HR sets up: on a date, or a number of days before or after a date
 * HR Core keeps about a person. Birthdays and work anniversaries come every
 * year; a fixed date or an added date field may too.
 */
export const REMINDER_DATES = ['date', 'birthday', 'anniversary', 'start', 'contractEnd', 'lastDay', 'probationEnd', 'workPermit', 'field'] as const
export type ReminderDate = (typeof REMINDER_DATES)[number]

/** Dates from the personal details: only HR with the personal-details right sets up reminders about them, and only they hear of them, the birthday aside once the person shares it. */
export const PRIVATE_DATES: readonly ReminderDate[] = ['birthday', 'workPermit']

/** Dates that come back every year by their nature. */
export const YEARLY_DATES: readonly ReminderDate[] = ['birthday', 'anniversary']

/** How long a reminder that came due is still sent, so a run that missed days catches up; never later than the date itself when it is sent before it. */
export const CATCH_UP_DAYS = 6

export type Occurrence = { date: string; sendOn: string; years: number | null }

/** The same day and month in another year; 29 February is the 28th in a year without it. */
export function sameDayIn(date: string, year: number): string {
  const month = Number(date.slice(5, 7))
  return dateOf(year, month, Math.min(Number(date.slice(8, 10)), daysInMonth(year, month)))
}

/**
 * The occurrence of a reminder due on `today`, or null. `base` is the date it
 * is about (the birthday, the start, a fixed date); `daysBefore` moves the day
 * it is sent, negative after the date. Yearly ones look at the occurrences
 * around today, from the year after `base` for anniversaries; `years` counts
 * them.
 */
export function dueOccurrence(input: { base: string | null | undefined; yearly: boolean; daysBefore: number; anniversary?: boolean }, today: string): Occurrence | null {
  const { base, yearly, daysBefore } = input
  if (!base) return null
  const year = Number(today.slice(0, 4))
  const baseYear = Number(base.slice(0, 4))
  const candidates = yearly ? [year - 1, year, year + 1].map((y) => ({ date: sameDayIn(base, y), years: y - baseYear })) : [{ date: base, years: null as number | null }]
  for (const c of candidates) {
    if (yearly && (c.years === null || c.years < (input.anniversary ? 1 : 0))) continue
    const sendOn = addDays(c.date, -daysBefore)
    const last = daysBefore > 0 ? (c.date < addDays(sendOn, CATCH_UP_DAYS) ? c.date : addDays(sendOn, CATCH_UP_DAYS)) : addDays(sendOn, CATCH_UP_DAYS)
    if (today >= sendOn && today <= last) return { date: c.date, sendOn, years: c.years }
  }
  return null
}

/** The next occurrence on or after `from`, for showing when a reminder comes next; null when it lies behind. */
export function nextOccurrence(input: { base: string | null | undefined; yearly: boolean; daysBefore: number; anniversary?: boolean }, from: string): Occurrence | null {
  const { base, yearly, daysBefore } = input
  if (!base) return null
  const baseYear = Number(base.slice(0, 4))
  if (!yearly) {
    const sendOn = addDays(base, -daysBefore)
    return sendOn >= from ? { date: base, sendOn, years: null } : null
  }
  const year = Number(from.slice(0, 4))
  for (let y = Math.max(year - 1, baseYear + (input.anniversary ? 1 : 0)); y <= year + 2; y++) {
    const date = sameDayIn(base, y)
    const sendOn = addDays(date, -daysBefore)
    if (sendOn >= from) return { date, sendOn, years: y - baseYear }
  }
  return null
}
