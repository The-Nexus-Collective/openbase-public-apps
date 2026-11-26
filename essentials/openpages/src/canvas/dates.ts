import { isDay } from '../../shared/blocks/dates'
import { wordsFor, type Words } from './words'

const pad = (n: number) => String(n).padStart(2, '0')
const utc = (day: string) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d))
}

export const localDay = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`

export function addDays(day: string, n: number): string {
  const at = utc(day)
  at.setUTCDate(at.getUTCDate() + n)
  return at.toISOString().slice(0, 10)
}

const between = (from: string, to: string) => Math.round((utc(to).getTime() - utc(from).getTime()) / 86_400_000)

export type Clock = { hours?: string; zone?: string }

export function zoneName(zone: string, date: string, time: string, locale: string): string {
  try {
    const [y, mo, d] = date.split('-').map(Number) as [number, number, number]
    const [h, mi] = time.split(':').map(Number) as [number, number]
    const parts = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: 'short' }).formatToParts(new Date(Date.UTC(y, mo - 1, d, h, mi)))
    return parts.find((p) => p.type === 'timeZoneName')?.value ?? zone
  } catch {
    return zone
  }
}

export function timeShown(time: string, locale: string, hours = ''): string {
  const [h, m] = time.split(':').map(Number)
  if (h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m)) return time
  const cycle = hours === '12' ? { hour12: true } : hours === '24' ? { hourCycle: 'h23' as const } : {}
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC', ...cycle }).format(new Date(Date.UTC(2000, 0, 1, h, m))).replace(/[\u202f\u00a0]/g, ' ')
}

const clockShown = (date: string, time: string, locale: string, clock: Clock) => `${timeShown(time, locale, clock.hours)}${clock.zone ? ` ${zoneName(clock.zone, date, time, locale)}` : ''}`

export function dateLabel(date: string, time: string, today: string, locale: string, words: { today: string; tomorrow: string; yesterday: string }, clock: Clock = {}): string {
  const apart = between(today, date)
  const day =
    apart === 0
      ? words.today
      : apart === 1
        ? words.tomorrow
        : apart === -1
          ? words.yesterday
          : new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(date.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }), timeZone: 'UTC' }).format(utc(date))
  return time ? `${day} ${clockShown(date, time, locale, clock)}` : day
}

const NUMERIC: Record<string, [string, string, string]> = { mdy: ['m', 'd', 'y'], dmy: ['d', 'm', 'y'], ymd: ['y', 'm', 'd'] }

export function dateShown(date: string, time: string, format: string, today: string, locale: string, words: { today: string; tomorrow: string; yesterday: string }, clock: Clock = {}): string {
  const order = NUMERIC[format]
  const at = utc(date)
  const apart = between(today, date)
  const day = order
    ? order.map((part) => ({ y: date.slice(0, 4), m: date.slice(5, 7), d: date.slice(8, 10) })[part]).join('/')
    : format === 'full'
      ? new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(at)
      : format === 'short'
        ? new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(at)
        : format === 'relative' && Math.abs(apart) > 1
          ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(apart, 'day')
          : null
  if (day === null) return dateLabel(date, time, today, locale, words, clock)
  return time ? `${day} ${clockShown(date, time, locale, clock)}` : day
}

export function rangeShown(props: { date: string; time: string; end: string; format: string; hours?: string; zone?: string }, today: string, locale: string, words: { today: string; tomorrow: string; yesterday: string }): string {
  const start = dateShown(props.date, props.time, props.format, today, locale, words, { hours: props.hours, zone: props.zone })
  return props.end ? `${start} → ${dateShown(props.end, '', props.format, today, locale, words)}` : start
}

function weekdays(locale: string): string[][] {
  const sunday = utc('2026-11-01')
  return Array.from({ length: 7 }, (_, i) => {
    const at = new Date(sunday.getTime() + i * 86_400_000)
    return [...new Set([locale, 'en'].map((l) => new Intl.DateTimeFormat(l, { weekday: 'long', timeZone: 'UTC' }).format(at).toLowerCase()))]
  })
}

const monthsKnown = new Map<string, string[][]>()

function months(locale: string): string[][] {
  const known = monthsKnown.get(locale)
  if (known) return known
  const found = Array.from({ length: 12 }, (_, i) => {
    const at = new Date(Date.UTC(2026, i, 15))
    const names = [locale, 'en'].flatMap((l) =>
      (['long', 'short'] as const).flatMap((month) => [
        new Intl.DateTimeFormat(l, { month, timeZone: 'UTC' }).format(at),
        new Intl.DateTimeFormat(l, { day: 'numeric', month, timeZone: 'UTC' }).formatToParts(at).find((p) => p.type === 'month')?.value ?? '',
      ]),
    )
    return [...new Set(names.map((n) => n.toLowerCase().replace(/\.$/, '')).filter(Boolean))]
  })
  monthsKnown.set(locale, found)
  return found
}

export type Typed = { date: string; time: string }
export type DateWords = Pick<Words, 'today' | 'tomorrow' | 'yesterday' | 'parseNext' | 'parseLast' | 'parseIn' | 'parseAgo' | 'parseDay' | 'parseWeek' | 'parseMonth' | 'parseAt' | 'parseOClock' | 'parseOn' | 'parseToday' | 'parseTomorrow' | 'parseYesterday'>

const listed = (said: string) => said.toLowerCase().split('|').map((w) => w.trim()).filter(Boolean)
const either = (said: string) => listed(said).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
const named = (word: string, names: string[]) => word.length >= 2 && names.some((n) => n.startsWith(word) || (word.length >= 4 && n.startsWith(word.slice(0, -1))))

function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10)
}

function monthFirst(locale: string): boolean {
  try {
    const parts = new Intl.DateTimeFormat(locale, { timeZone: 'UTC' }).formatToParts(utc('2026-11-24')).map((p) => p.type)
    return parts.indexOf('month') < parts.indexOf('day')
  } catch {
    return false
  }
}

function splitTime(q: string, w: DateWords): { rest: string; time: string } | null {
  const at = either(w.parseAt)
  const oclock = either(w.parseOClock)
  const m = new RegExp(`^(.*?)\\s*(?:(?:^|\\s)(${at})\\s*)?(\\d{1,2})(?::(\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?|a|p|${oclock})?$`, 'u').exec(q)
  if (!m || !(m[2] || m[4] || m[5])) return null
  const mark = (m[5] ?? '').replace(/\./g, '')
  let hour = +m[3]!
  const minute = m[4] ? +m[4] : 0
  if (mark.startsWith('p') && hour < 12) hour += 12
  else if (mark.startsWith('a') && hour === 12) hour = 0
  if ((mark === 'a' || mark === 'p' || mark === 'am' || mark === 'pm') && (+m[3]! < 1 || +m[3]! > 12)) return null
  if (hour > 23 || minute > 59) return null
  return { rest: m[1]!.trim(), time: `${pad(hour)}:${pad(minute)}` }
}

function dayOf(rest: string, today: string, locale: string, w: DateWords): string[] {
  const q = rest.replace(new RegExp(`^(?:${either(w.parseOn)})\\s+`, 'u'), '').trim()
  if (!q) return [today]
  const simple: [string, number][] = [
    [`${w.today}|${w.parseToday}`, 0],
    [`${w.tomorrow}|${w.parseTomorrow}`, 1],
    [`${w.yesterday}|${w.parseYesterday}`, -1],
  ]
  for (const [words, n] of simple) if (listed(words).includes(q)) return [addDays(today, n)]
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(q)
  if (iso) {
    const day = `${iso[1]}-${pad(+iso[2]!)}-${pad(+iso[3]!)}`
    return isDay(day) ? [day] : []
  }
  const upcoming = (day: string, yearGiven: boolean) => (!yearGiven && day < today ? [`${+day.slice(0, 4) + 1}${day.slice(4)}`].filter(isDay) : [day])
  const year = (y: string | undefined) => (y ? (y.length === 2 ? `20${y}` : y) : today.slice(0, 4))
  const numeric = /^(\d{1,2})([./])(\d{1,2})\.?(?:[./](\d{2}|\d{4}))?$/.exec(q)
  if (numeric) {
    const [a, b] = [+numeric[1]!, +numeric[3]!]
    const orders: [number, number][] = numeric[2] === '.' ? [[b, a]] : monthFirst(locale) ? [[a, b], [b, a]] : [[b, a], [a, b]]
    const days = orders.map(([month, day]) => `${year(numeric[4])}-${pad(month)}-${pad(day)}`).filter(isDay)
    return [...new Set(days.flatMap((d) => upcoming(d, Boolean(numeric[4]))))]
  }
  const monthNames = months(locale)
  const monthIndex = (word: string) => monthNames.findIndex((names) => word.length >= 3 && names.some((n) => n.startsWith(word.replace(/\.$/, '')) || (word.length >= 5 && n.startsWith(word.slice(0, -1)))))
  const dayMonth = /^(\d{1,2})\.?\s+(\p{L}+\.?)(?:,?\s+(\d{4}))?$/u.exec(q)
  const monthDay = /^(\p{L}+\.?)\s+(\d{1,2})(?:st|nd|rd|th)?\.?(?:,?\s+(\d{4}))?$/u.exec(q)
  const written = dayMonth ? { day: dayMonth[1]!, month: dayMonth[2]!, year: dayMonth[3] } : monthDay ? { day: monthDay[2]!, month: monthDay[1]!, year: monthDay[3] } : null
  if (written) {
    const month = monthIndex(written.month)
    if (month < 0) return []
    const day = `${year(written.year)}-${pad(month + 1)}-${pad(+written.day)}`
    return isDay(day) ? upcoming(day, Boolean(written.year)) : []
  }
  const next = either(w.parseNext)
  const last = either(w.parseLast)
  const unit = (word: string) => (listed(w.parseDay).includes(word) ? 'd' : listed(w.parseWeek).includes(word) ? 'w' : listed(w.parseMonth).includes(word) ? 'm' : '')
  const move = (u: string, n: number) => (u === 'm' ? addMonths(today, n) : addDays(today, u === 'w' ? n * 7 : n))
  const counted = new RegExp(`^(?:(${either(w.parseIn)}|${either(w.parseAgo)})\\s+)?(\\d{1,3})\\s*(\\p{L}+)(?:\\s+(${either(w.parseAgo)}))?$`, 'u').exec(q)
  if (counted && unit(counted[3]!) && (counted[1] || counted[4])) {
    const back = Boolean(counted[4]) || listed(w.parseAgo).includes(counted[1] ?? '')
    return [move(unit(counted[3]!), back ? -+counted[2]! : +counted[2]!)]
  }
  const relative = new RegExp(`^(?:(${next})|(${last}))?\\s*(\\p{L}+)$`, 'u').exec(q)
  if (!relative) return []
  const step = relative[1] ? 1 : relative[2] ? -1 : 0
  const word = relative[3]!
  if (step && unit(word)) return [move(unit(word), step)]
  const now = utc(today).getUTCDay()
  return weekdays(locale).flatMap((names, weekday) => {
    if (!named(word, names)) return []
    if (!step) return [addDays(today, (weekday - now + 7) % 7)]
    return [addDays(today, ((weekday + 6) % 7) - ((now + 6) % 7) + 7 * step)]
  })
}

export function typedDates(query: string, today: string, locale: string, w: DateWords = wordsFor(locale)): Typed[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!q || q.length > 60) return []
  const timed = splitTime(q, w)
  const found = [...(timed ? dayOf(timed.rest, today, locale, w).map((date) => ({ date, time: timed.time })) : []), ...(q && !/^\d{1,2}$/.test(q) ? dayOf(q, today, locale, w).map((date) => ({ date, time: '' })) : [])]
  return found.filter((f, i) => found.findIndex((g) => g.date === f.date && g.time === f.time) === i)
}

export function datesFor(query: string, today: string, locale: string): string[] {
  return [...new Set(typedDates(query, today, locale).map((t) => t.date))]
}
