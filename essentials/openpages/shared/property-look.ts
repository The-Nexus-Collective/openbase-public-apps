import type { DatabaseProperty, PropertySettings } from '../openbase.app'

const BAR = 10
const RINGS = ['○', '◔', '◑', '◕', '●'] as const
const LEGACY: Record<string, string> = { euro: 'EUR', dollar: 'USD' }
const DAY = 86_400_000

export type DateValue = { start: string; end: string | null; time?: string; endTime?: string }

export const currencyOf = (p: Pick<DatabaseProperty, 'format' | 'settings'>): string | null => p.settings?.currency ?? (p.format ? (LEGACY[p.format] ?? null) : null)

export function numberFormat(p: Pick<DatabaseProperty, 'format' | 'settings'>): Intl.NumberFormatOptions {
  const s: PropertySettings = p.settings ?? {}
  const currency = currencyOf(p)
  const digits = typeof s.decimals === 'number' ? { minimumFractionDigits: s.decimals, maximumFractionDigits: s.decimals } : {}
  return {
    ...(currency ? { style: 'currency' as const, currency } : p.format === 'percent' ? { style: 'percent' as const } : {}),
    ...digits,
    useGrouping: s.commas === true || !!currency,
  }
}

export function numberText(n: number, p: Pick<DatabaseProperty, 'format' | 'settings'>, locale?: string): string {
  const options = numberFormat(p)
  const value = p.format === 'percent' && !currencyOf(p) ? n / 100 : n
  try {
    return new Intl.NumberFormat(locale, options).format(value)
  } catch {
    return String(n)
  }
}

export function shapeText(n: number, p: Pick<DatabaseProperty, 'format' | 'settings'>, locale?: string): string {
  const show = p.settings?.show ?? 'number'
  const text = numberText(n, p, locale)
  if (show === 'number') return text
  const share = Math.max(0, Math.min(1, n / (p.settings?.divideBy ?? 100)))
  if (show === 'ring') return `${RINGS[Math.round(share * (RINGS.length - 1))]} ${text}`
  const filled = Math.round(share * BAR)
  return `${'▰'.repeat(filled)}${'▱'.repeat(BAR - filled)} ${text}`
}

const at = (day: string, time?: string) => new Date(`${day}T${time ?? '00:00'}:00`)

function dayText(day: string, s: PropertySettings, locale: string | undefined, today: string): string {
  const d = at(day)
  if (Number.isNaN(d.getTime())) return day
  const [y, m, dd] = day.split('-')
  switch (s.dateFormat) {
    case 'full':
      return d.toLocaleDateString(locale, { dateStyle: 'long' })
    case 'mdy':
      return `${m}/${dd}/${y}`
    case 'dmy':
      return `${dd}/${m}/${y}`
    case 'ymd':
      return `${y}/${m}/${dd}`
    case 'relative': {
      const days = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY)
      return Math.abs(days) <= 7 ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day') : d.toLocaleDateString(locale, { dateStyle: 'medium' })
    }
    default:
      return d.toLocaleDateString(locale, { dateStyle: 'medium' })
  }
}

export function timeText(time: string, s: PropertySettings, locale?: string): string {
  const d = at('2000-01-01', time)
  if (Number.isNaN(d.getTime())) return time
  return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', ...(s.hour12 === undefined ? {} : { hour12: s.hour12 }) })
}

export function hasDateLook(p: Pick<DatabaseProperty, 'settings'>): boolean {
  const s = p.settings ?? {}
  return !!(s.includeTime || s.dateFormat || s.hour12 !== undefined || s.timeZone)
}

export function dateText(v: DateValue, p: Pick<DatabaseProperty, 'settings'>, locale?: string, today = new Date().toISOString().slice(0, 10)): string {
  const s = p.settings ?? {}
  const one = (day: string, time?: string) => `${dayText(day, s, locale, today)}${s.includeTime && time ? ` ${timeText(time, s, locale)}` : ''}`
  const zone = s.includeTime && s.timeZone && (v.time || v.endTime) ? ` (${s.timeZone})` : ''
  return `${one(v.start, v.time)}${v.end ? ` → ${one(v.end, v.endTime)}` : ''}${zone}`
}

export function hasNumberLook(p: Pick<DatabaseProperty, 'settings'>): boolean {
  const s = p.settings ?? {}
  return s.decimals !== undefined || s.commas !== undefined || s.currency !== undefined || (s.show !== undefined && s.show !== 'number')
}

const PERCENT_ROLLUPS = ['percentEmpty', 'percentNotEmpty', 'percentChecked', 'percentUnchecked']

export function computedNumberText(p: Pick<DatabaseProperty, 'type' | 'format' | 'settings' | 'rollup'>, n: number, locale?: string): string | null {
  const aggregate = p.type === 'rollup' ? p.rollup?.aggregate : undefined
  if (aggregate && PERCENT_ROLLUPS.includes(aggregate)) return shapeText(n, { ...p, format: 'percent', settings: { ...p.settings, currency: undefined } }, locale)
  if (aggregate === 'dateRange') return new Intl.NumberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(n)
  return hasNumberLook(p) ? shapeText(n, p, locale) : null
}
