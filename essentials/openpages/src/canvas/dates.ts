import { isDay } from '../../shared/blocks/dates'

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

export function timeShown(time: string, locale: string): string {
  const [h, m] = time.split(':').map(Number)
  if (h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m)) return time
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, h, m))).replace(/[\u202f\u00a0]/g, ' ')
}

export function dateLabel(date: string, time: string, today: string, locale: string, words: { today: string; tomorrow: string; yesterday: string }): string {
  const apart = between(today, date)
  const day =
    apart === 0
      ? words.today
      : apart === 1
        ? words.tomorrow
        : apart === -1
          ? words.yesterday
          : new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(date.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }), timeZone: 'UTC' }).format(utc(date))
  return time ? `${day} ${timeShown(time, locale)}` : day
}

const NUMERIC: Record<string, [string, string, string]> = { mdy: ['m', 'd', 'y'], dmy: ['d', 'm', 'y'], ymd: ['y', 'm', 'd'] }

export function dateShown(date: string, time: string, format: string, today: string, locale: string, words: { today: string; tomorrow: string; yesterday: string }): string {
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
  if (day === null) return dateLabel(date, time, today, locale, words)
  return time ? `${day} ${timeShown(time, locale)}` : day
}

export function rangeShown(props: { date: string; time: string; end: string; format: string }, today: string, locale: string, words: { today: string; tomorrow: string; yesterday: string }): string {
  const start = dateShown(props.date, props.time, props.format, today, locale, words)
  return props.end ? `${start} → ${dateShown(props.end, '', props.format, today, locale, words)}` : start
}

function weekdays(locale: string): string[][] {
  const sunday = utc('2026-11-01')
  return Array.from({ length: 7 }, (_, i) => {
    const at = new Date(sunday.getTime() + i * 86_400_000)
    return [...new Set([locale, 'en'].map((l) => new Intl.DateTimeFormat(l, { weekday: 'long', timeZone: 'UTC' }).format(at).toLowerCase()))]
  })
}

export function datesFor(query: string, today: string, locale: string): string[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(q)
  if (iso) {
    const day = `${iso[1]}-${pad(+iso[2]!)}-${pad(+iso[3]!)}`
    return isDay(day) ? [day] : []
  }
  const dotted = /^(\d{1,2})[./](\d{1,2})\.?(?:[./](\d{2}|\d{4}))?$/.exec(q)
  if (dotted) {
    const year = dotted[3] ? (dotted[3].length === 2 ? `20${dotted[3]}` : dotted[3]) : today.slice(0, 4)
    const day = `${year}-${pad(+dotted[2]!)}-${pad(+dotted[1]!)}`
    if (!isDay(day)) return []
    return !dotted[3] && day < today ? [`${+year + 1}${day.slice(4)}`].filter(isDay) : [day]
  }
  if (q.length < 2 || /\d/.test(q)) return []
  const now = utc(today).getUTCDay()
  return weekdays(locale).flatMap((names, weekday) => (names.some((n) => n.startsWith(q)) ? [addDays(today, (weekday - now + 7) % 7)] : []))
}
