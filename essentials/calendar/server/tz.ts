/**
 * Time zones for iCalendar written by the app. Series keep their wall-clock
 * time across daylight saving only with a TZID and its VTIMEZONE; the rules
 * are derived from the runtime's Intl data, so any IANA zone works.
 */

export type Wall = { year: number; month: number; day: number; hour: number; minute: number; second: number }

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    formatters.set(timeZone, f)
  }
  return f
}

export function validZone(timeZone: string): boolean {
  try {
    formatter(timeZone)
    return true
  } catch {
    return false
  }
}

export function wallOf(instant: Date, timeZone: string): Wall {
  const parts: Record<string, number> = {}
  for (const p of formatter(timeZone).formatToParts(instant)) if (p.type !== 'literal') parts[p.type] = Number(p.value)
  return { year: parts.year!, month: parts.month!, day: parts.day!, hour: parts.hour! % 24, minute: parts.minute!, second: parts.second! }
}

/** Minutes the zone is ahead of UTC at the instant. */
export function offsetAt(instant: Date, timeZone: string): number {
  const w = wallOf(instant, timeZone)
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000)
}

/** The instant a wall-clock time stands for in the zone; a time skipped by a change moves forward. */
export function instantOf(w: Wall, timeZone: string): Date {
  const guess = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
  const first = guess - offsetAt(new Date(guess), timeZone) * 60_000
  const second = guess - offsetAt(new Date(first), timeZone) * 60_000
  return new Date(second)
}

const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0')
const offsetText = (minutes: number) => `${minutes < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(minutes) / 60))}${pad(Math.abs(minutes) % 60)}`
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

type Transition = { at: Date; from: number; to: number }

function transitions(year: number, timeZone: string): Transition[] {
  const out: Transition[] = []
  let t = Date.UTC(year, 0, 1)
  const end = Date.UTC(year + 1, 0, 1)
  let before = offsetAt(new Date(t), timeZone)
  while (t < end) {
    const next = t + 86_400_000
    const after = offsetAt(new Date(next), timeZone)
    if (after !== before) {
      let lo = t
      let hi = next
      while (hi - lo > 60_000) {
        const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000
        if (offsetAt(new Date(mid), timeZone) === before) lo = mid
        else hi = mid
      }
      out.push({ at: new Date(hi), from: before, to: after })
      before = after
    }
    t = next
  }
  return out
}

function nthWeekday(year: number, month: number, weekday: number, n: number): number {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
    return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7
  }
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const last = new Date(Date.UTC(year, month - 1, days)).getUTCDay()
  return days - ((last - weekday + 7) % 7)
}

function zoneName(timeZone: string, instant: Date): string {
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' }).formatToParts(instant).find((x) => x.type === 'timeZoneName')
    const name = p?.value.replace(/[^A-Za-z0-9+-]/g, '') ?? ''
    return /^(GMT|UTC)/.test(name) ? '' : name
  } catch {
    return ''
  }
}

/** A VTIMEZONE for the zone with yearly rules as they hold in `year`. */
export function vtimezone(timeZone: string, year = new Date().getUTCFullYear()): string {
  const lines = ['BEGIN:VTIMEZONE', `TZID:${timeZone}`]
  const list = transitions(year, timeZone)
  if (!list.length) {
    const off = offsetAt(new Date(Date.UTC(year, 0, 1)), timeZone)
    const name = zoneName(timeZone, new Date(Date.UTC(year, 0, 1)))
    lines.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${offsetText(off)}`, `TZOFFSETTO:${offsetText(off)}`, ...(name ? [`TZNAME:${name}`] : []), 'END:STANDARD')
  }
  for (const tr of list) {
    const local = new Date(tr.at.getTime() + tr.from * 60_000)
    const month = local.getUTCMonth() + 1
    const weekday = local.getUTCDay()
    const day = local.getUTCDate()
    const days = new Date(Date.UTC(local.getUTCFullYear(), month, 0)).getUTCDate()
    const n = day + 7 > days ? -1 : Math.ceil(day / 7)
    const kind = tr.to > tr.from ? 'DAYLIGHT' : 'STANDARD'
    const startDay = nthWeekday(1970, month, weekday, n)
    const name = zoneName(timeZone, new Date(tr.at.getTime() + 3_600_000))
    lines.push(
      `BEGIN:${kind}`,
      `DTSTART:1970${pad(month)}${pad(startDay)}T${pad(local.getUTCHours())}${pad(local.getUTCMinutes())}00`,
      `RRULE:FREQ=YEARLY;BYMONTH=${month};BYDAY=${n}${DAYS[weekday]}`,
      `TZOFFSETFROM:${offsetText(tr.from)}`,
      `TZOFFSETTO:${offsetText(tr.to)}`,
      ...(name ? [`TZNAME:${name}`] : []),
      `END:${kind}`,
    )
  }
  lines.push('END:VTIMEZONE')
  return lines.join('\r\n')
}
