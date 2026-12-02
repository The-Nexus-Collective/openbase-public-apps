import { employedOn, matches, teamAndBelow, valuesOn, type Book, type Filter } from './analytics'
import { dateOf, daysInMonth } from './dates'

/**
 * Birthdays HR Core shares (`birthday@1`, Q11): day and month of the people
 * who agreed, never the year. HR Analytics lists the next ones of the people
 * the reader may read at HR Core, so HR sees the company, a manager their
 * reports.
 */
export type Birthday = { person: string; monthDay: string }

/** How far ahead a birthday list looks, in days. */
export const AHEAD = [7, 30, 90, 365] as const
export type Ahead = (typeof AHEAD)[number]
export const DEFAULT_AHEAD: Ahead = 30

const MONTH_DAY = /^(\d{2})-(\d{2})$/

/** The next day on or after `today` that is the birthday; 29 February is kept on the 28th in other years. */
export function nextBirthday(monthDay: string, today: string): string | null {
  const m = MONTH_DAY.exec(monthDay)
  if (!m) return null
  const month = Number(m[1])
  const day = Number(m[2])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const year = Number(today.slice(0, 4))
  const on = (y: number) => dateOf(y, month, Math.min(day, daysInMonth(y, month)))
  const thisYear = on(year)
  return thisYear >= today ? thisYear : on(year + 1)
}

const daysFrom = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

export type BirthdayRow = { employee: string; name: string; monthDay: string; inDays: number; team: string | null; teamName: string | null; location: string | null; locationName: string | null }

/**
 * The birthdays from `today` to `ahead` days later of people who work here
 * today, match the filter and whom the reader may read: the shared birthday
 * names an account, the employee record of that account the person.
 */
export function upcomingBirthdays(book: Book, birthdays: readonly Birthday[], accounts: ReadonlyMap<string, string>, today: string, ahead: number, filter: Filter = {}) {
  const teams = filter.team ? teamAndBelow(book, filter.team) : null
  const rows: BirthdayRow[] = []
  const seen = new Set<string>()
  for (const b of birthdays) {
    const employee = accounts.get(b.person)
    if (!employee || seen.has(employee)) continue
    const next = nextBirthday(b.monthDay, today)
    if (!next) continue
    const inDays = daysFrom(today, next)
    if (inDays > ahead) continue
    const employment = (book.byPerson.get(employee) ?? []).find((e) => employedOn(e, today) && matches(book, valuesOn(book, e, today), filter, teams))
    if (!employment) continue
    seen.add(employee)
    const v = valuesOn(book, employment, today)
    rows.push({
      employee,
      name: book.names.get(employee) ?? '',
      monthDay: b.monthDay,
      inDays,
      team: v.team,
      teamName: v.team ? (book.names.get(v.team) ?? null) : null,
      location: v.location,
      locationName: v.location ? (book.names.get(v.location) ?? null) : null,
    })
  }
  rows.sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name) || a.employee.localeCompare(b.employee))
  return { date: today, ahead, birthdays: rows }
}
