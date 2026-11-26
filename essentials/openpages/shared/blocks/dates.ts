import type { DateMention, StyledText, Styles } from './types'

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const KEY = /^[A-Za-z0-9_-]{1,40}$/
const WRITTEN = /(?<![\p{L}\p{N}_@/.:-])@(\d{4}-\d{2}-\d{2})(?: ((?:[01]\d|2[0-3]):[0-5]\d))?(?: → (\d{4}-\d{2}-\d{2}))?(?![\p{L}\p{N}_:-])/gu
export const REMINDS = ['on', 'm5', 'm10', 'm15', 'm30', 'h1', 'h2', 'before', 'before2', 'before7'] as const
export const MINUTES_BEFORE: Record<string, number> = { m5: 5, m10: 10, m15: 15, m30: 30, h1: 60, h2: 120 }
export const DATE_FORMATS = ['full', 'short', 'mdy', 'dmy', 'ymd', 'relative'] as const
export const HOURS = ['12', '24'] as const
const ZONE = /^[A-Za-z0-9_+/-]{1,64}$/

export function isDay(date: string): boolean {
  const m = DAY.exec(date)
  return Boolean(m && new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).toISOString().slice(0, 10) === date)
}

export const isTime = (time: string) => TIME.test(time)

export function dateMention(props: Record<string, unknown>): DateMention | null {
  const said = (key: string) => (typeof props[key] === 'string' ? (props[key] as string) : '')
  const date = said('date')
  if (!isDay(date)) return null
  const time = said('time')
  const id = said('id')
  const end = said('end')
  const format = said('format')
  const hours = said('hours')
  const zone = said('zone')
  return {
    type: 'dateMention',
    props: { date, ...(isTime(time) ? { time } : {}), ...(KEY.test(id) ? { id } : {}), ...(isDay(end) && end > date ? { end } : {}), ...((DATE_FORMATS as readonly string[]).includes(format) ? { format } : {}), ...((HOURS as readonly string[]).includes(hours) ? { hours } : {}), ...(ZONE.test(zone) && isTime(time) ? { zone } : {}) },
  }
}

export const dateText = (props: DateMention['props']) => `@${props.date}${props.time ? ` ${props.time}` : ''}${props.end ? ` → ${props.end}` : ''}`

export function datesIn(text: string, styles: Styles): (StyledText | DateMention)[] {
  if (styles.code || !text.includes('@')) return [{ type: 'text', text, styles }]
  const out: (StyledText | DateMention)[] = []
  let at = 0
  for (const m of text.matchAll(WRITTEN)) {
    if (!isDay(m[1]!)) continue
    if (m.index > at) out.push({ type: 'text', text: text.slice(at, m.index), styles })
    out.push({ type: 'dateMention', props: { date: m[1]!, ...(m[2] ? { time: m[2] } : {}), ...(m[3] && isDay(m[3]) && m[3] > m[1]! ? { end: m[3] } : {}) } })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ type: 'text', text: text.slice(at), styles })
  return out
}
