import type { CalendarCountries } from '@openbase/app-sdk'
import { calendarOf, placeOf, type PublicHoliday } from '../shared/holiday-calendar'
import type { Ctx } from './model'

/**
 * Public holidays come from the OS calendar (ADR 0042). A book loads each
 * calendar and year once for the call it serves, so a range of days asks
 * the OS once per year, not once per day.
 */
export function holidayBook(ctx: Ctx) {
  let catalog: Promise<CalendarCountries> | null = null
  const countries = () => (catalog ??= ctx.calendar.countries())
  const years = new Map<string, Promise<PublicHoliday[]>>()

  /** The calendar as the OS knows it, with the region spelled as the catalog does; null when the OS knows no such country or region. */
  async function known(calendar: string): Promise<string | null> {
    const { country, region } = placeOf(calendar.trim())
    const entry = (await countries())[country]
    if (!entry) return null
    if (!region) return country
    const code = Object.keys(entry.regions).find((r) => r.toLowerCase() === region.toLowerCase())
    return code ? calendarOf(country, code) : null
  }

  /** The public holidays of a calendar in a year, in the caller's language. A country the OS does not know has none; a year outside its catalog is refused. */
  function list(calendar: string, year: number): Promise<PublicHoliday[]> {
    const id = `${calendar}:${year}`
    let got = years.get(id)
    if (!got) {
      got = (async () => {
        const code = await known(calendar)
        if (!code) return []
        const place = placeOf(code)
        const [en, own] = await Promise.all([ctx.calendar.holidays(year, { ...place, language: 'en' }), ctx.calendar.holidays(year, place)])
        return en.map((h, i) => {
          const mine = own[i]?.date === h.date ? own[i] : undefined
          return { date: h.date, key: h.name, name: mine?.name ?? h.name, ...(h.substitute ? { substitute: true as const } : {}) }
        })
      })()
      years.set(id, got)
    }
    return got
  }

  async function on(calendar: string, date: string, except: readonly string[] = []): Promise<PublicHoliday | null> {
    const h = (await list(calendar, Number(date.slice(0, 4)))).find((x) => x.date === date) ?? null
    return h && !except.includes(h.key) ? h : null
  }

  /** The keys a location may switch off: the calendar's holidays from two years back to five ahead, as far as the OS covers them. */
  async function keys(calendar: string): Promise<string[]> {
    const code = await known(calendar)
    if (!code) return []
    const place = placeOf(code)
    const span = (await countries())[place.country]?.years ?? [0, 0]
    const now = new Date().getUTCFullYear()
    const out = new Set<string>()
    for (let y = Math.max(now - 2, span[0]); y <= Math.min(now + 5, span[1]); y++) for (const h of await ctx.calendar.holidays(y, { ...place, language: 'en' })) out.add(h.name)
    return [...out]
  }

  return { known, list, on, keys, countries }
}
