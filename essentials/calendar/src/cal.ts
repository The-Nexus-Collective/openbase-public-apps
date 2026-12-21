import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { onMailAccountsChanged } from '@openbase/app-sdk/client'
import { useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { usePageOnTop, type NavAvatarColor } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { occurrenceKey, PALETTE, type CalendarSummary, type EventsPage, type Occurrence, type Repeat } from '../shared/calendar'
import { addDays, dayString, parseDay } from './canvas/grid-model'

export { addDays, dayString, parseDay }

export type View = 'day' | '3day' | 'week' | 'month' | 'schedule'
export const VIEWS: View[] = ['day', '3day', 'week', 'month', 'schedule']

export type Prefs = {
  view: View
  phoneView: View
  weekStart: 'monday' | 'sunday' | 'saturday'
  duration: number
  video: boolean
  weekends: boolean
  declined: boolean
  reminder: number
}

export const DEFAULT_PREFS: Prefs = { view: 'week', phoneView: 'day', weekStart: 'monday', duration: 60, video: true, weekends: true, declined: true, reminder: 10 }

export const timeZone = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
})()

export function usePrefs() {
  const { user } = useMe(app)
  const c = useCollection(app, 'prefs', user ? { where: { person: user.id }, limit: 1 } : { limit: 1 })
  const record = c.items[0] ?? null
  const prefs: Prefs = {
    view: (record?.view as View | undefined) ?? DEFAULT_PREFS.view,
    phoneView: (record?.phoneView as View | undefined) ?? DEFAULT_PREFS.phoneView,
    weekStart: record?.weekStart ?? DEFAULT_PREFS.weekStart,
    duration: record?.duration ?? DEFAULT_PREFS.duration,
    video: record?.video ?? DEFAULT_PREFS.video,
    weekends: record?.weekends ?? DEFAULT_PREFS.weekends,
    declined: record?.declined ?? DEFAULT_PREFS.declined,
    reminder: record?.reminder ?? DEFAULT_PREFS.reminder,
  }
  const save = useCallback(
    async (patch: Partial<Prefs>) => {
      if (record) await c.update(record.id, patch)
      else if (user) await c.insert({ person: user.id, ...patch })
    },
    [record, user, c],
  )
  const ready = Boolean(user) && !c.loading
  return { prefs, save, loading: c.loading, ready }
}

export type CalendarLook = { hidden: boolean; color: string }

export function useCalendarLooks(calendars: CalendarSummary[]) {
  const { user } = useMe(app)
  const c = useCollection(app, 'calendarPrefs', user ? { where: { person: user.id }, limit: 200 } : { limit: 200 })
  const looks = useMemo(() => {
    const out = new Map<string, CalendarLook>()
    calendars.forEach((cal, i) => {
      const own = c.items.find((x) => x.calendar === cal.id)
      out.set(cal.id, { hidden: own?.hidden ?? false, color: own?.color || cal.color || PALETTE[i % PALETTE.length]! })
    })
    return out
  }, [calendars, c.items])
  const set = useCallback(
    async (calendar: string, patch: { hidden?: boolean; color?: string }) => {
      const own = c.items.find((x) => x.calendar === calendar)
      if (own) await c.update(own.id, patch)
      else if (user) await c.insert({ person: user.id, calendar, ...patch })
    },
    [c, user],
  )
  return { looks, set }
}

export function useOverview() {
  const r = useReadAction<{ calendars: CalendarSummary[] }>(app, 'overview', {}, { collections: [] })
  useEffect(() => onMailAccountsChanged(() => { void r.refresh().catch(() => undefined) }), [r.refresh])
  const calendars = r.data?.calendars ?? []
  const primary = calendars.find((c) => c.own && c.isDefault) ?? calendars.find((c) => c.own && !c.readOnly) ?? calendars[0] ?? null
  return { ...r, calendars, primary }
}

/* ---------- Optimistic changes, shared by every open page ---------- */

type Change = { start: string; end: string; allDay: boolean; calendar?: string }
type Store = { changed: Map<string, Change>; hidden: Set<string>; version: number; refreshers: Set<() => Promise<void>> }
const store: Store = { changed: new Map(), hidden: new Set(), version: 0, refreshers: new Set() }
const listeners = new Set<() => void>()

function emit() {
  store.version++
  for (const l of listeners) l()
}

export function useStoreVersion() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => store.version,
  )
}

export const optimistic = {
  change(key: string, c: Change) {
    store.changed.set(key, c)
    emit()
  },
  hide(key: string) {
    store.hidden.add(key)
    emit()
  },
  forget(key: string) {
    store.changed.delete(key)
    store.hidden.delete(key)
    emit()
  },
}

export async function refreshAll() {
  await Promise.all([...store.refreshers].map((r) => r().catch(() => undefined)))
  store.changed.clear()
  store.hidden.clear()
  emit()
}

/* ---------- Ranges ---------- */

const WEEKDAY_INDEX = { sunday: 0, monday: 1, saturday: 6 } as const

export function startOfWeek(day: string, weekStart: Prefs['weekStart']): string {
  const d = parseDay(day)
  const diff = (d.getDay() - WEEKDAY_INDEX[weekStart] + 7) % 7
  return addDays(day, -diff)
}

export function startOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`
}

export function addMonths(day: string, n: number): string {
  const d = parseDay(day)
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1)
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  return dayString(new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last)))
}

export function today(): string {
  return dayString(new Date())
}

/** The days a view draws around `anchor`. */
export function daysOf(view: View, anchor: string, prefs: Pick<Prefs, 'weekStart' | 'weekends'>): string[] {
  if (view === 'day') return [anchor]
  if (view === '3day') return [anchor, addDays(anchor, 1), addDays(anchor, 2)]
  if (view === 'week') {
    const first = startOfWeek(anchor, prefs.weekStart)
    const all = Array.from({ length: 7 }, (_, i) => addDays(first, i))
    return prefs.weekends ? all : all.filter((d) => ![0, 6].includes(parseDay(d).getDay()))
  }
  if (view === 'month') {
    const first = startOfWeek(startOfMonth(anchor), prefs.weekStart)
    const lastOfMonth = addDays(addMonths(startOfMonth(anchor), 1), -1)
    const out: string[] = []
    for (let d = first; out.length < 42 && (d <= lastOfMonth || out.length % 7 !== 0); d = addDays(d, 1)) out.push(d)
    return out
  }
  return Array.from({ length: 30 }, (_, i) => addDays(anchor, i))
}

export function step(view: View, anchor: string, n: number): string {
  if (view === 'day') return addDays(anchor, n)
  if (view === '3day') return addDays(anchor, 3 * n)
  if (view === 'week') return addDays(anchor, 7 * n)
  if (view === 'month') return addMonths(anchor, n)
  return addDays(anchor, 30 * n)
}

/** What to load: whole six-week blocks around the visible days, so moving a little stays instant. */
export function windowOf(days: string[]): { from: string; to: string } {
  const first = days[0]!
  const last = days[days.length - 1]!
  const blockStart = addDays(startOfMonth(first), -7)
  const lastMonthEnd = addDays(addMonths(startOfMonth(last), 1), 7)
  return { from: parseDay(blockStart).toISOString(), to: parseDay(lastMonthEnd).toISOString() }
}

/* ---------- Events ---------- */

export function useEvents(days: string[], calendar?: string) {
  const range = useMemo(() => windowOf(days), [days[0], days[days.length - 1]]) // eslint-disable-line react-hooks/exhaustive-deps
  const input = useMemo(() => ({ ...range, ...(calendar ? { calendar } : {}) }), [range, calendar])
  const r = useReadAction<EventsPage>(app, 'events', input, { collections: ['calls'] })
  const last = useRef<EventsPage | null>(null)
  if (r.data) last.current = r.data
  const refresh = r.refresh
  useEffect(() => {
    const unsubscribe = onMailAccountsChanged(() => { void refresh().catch(() => undefined) })
    store.refreshers.add(refresh)
    return () => {
      unsubscribe()
      store.refreshers.delete(refresh)
    }
  }, [refresh])
  const onTop = usePageOnTop()
  useEffect(() => {
    if (!onTop) return
    void refresh().catch(() => undefined)
    const t = setInterval(() => void refresh().catch(() => undefined), 60_000)
    return () => clearInterval(t)
  }, [refresh, onTop])
  useStoreVersion()
  const page = r.data ?? last.current
  const items = useMemo(() => {
    const list = (page?.items ?? []).filter((e) => !store.hidden.has(e.key))
    return list.map((e) => {
      const c = store.changed.get(e.key)
      return c ? { ...e, ...c, calendar: c.calendar ?? e.calendar } : e
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, store.version])
  return { ...r, items, holidays: page?.holidays ?? [], loadingFirst: !page && r.loading }
}

export function findOccurrence(items: Occurrence[], key: string | null): Occurrence | null {
  return key ? (items.find((e) => e.key === key) ?? null) : null
}

export { occurrenceKey }

/* ---------- Repetition ---------- */

export const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const

export function nthOfMonth(day: string): { n: number; last: boolean } {
  const d = parseDay(day)
  const n = Math.ceil(d.getDate() / 7)
  const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  return { n, last: d.getDate() + 7 > days }
}

export function rruleOf(r: Repeat): string {
  const parts = [`FREQ=${r.freq}`]
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`)
  if (r.freq === 'WEEKLY' && r.byDay.length) parts.push(`BYDAY=${r.byDay.join(',')}`)
  if (r.freq === 'MONTHLY' && r.setpos != null && r.byDay[0]) parts.push(`BYDAY=${r.setpos}${r.byDay[0]}`)
  if (r.freq === 'DAILY' && r.byDay.length) parts.push(`BYDAY=${r.byDay.join(',')}`)
  if (r.count) parts.push(`COUNT=${r.count}`)
  else if (r.until) parts.push(`UNTIL=${r.until.replace(/-/g, '').slice(0, 8)}T235959Z`)
  return parts.join(';')
}

/* ---------- Formatting ---------- */

export function fmt(locale: string) {
  return {
    time: new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }),
    dayLong: new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }),
    dayLongYear: new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    dayShort: new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }),
    monthYear: new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }),
    month: new Intl.DateTimeFormat(locale, { month: 'long' }),
    monthShort: new Intl.DateTimeFormat(locale, { month: 'short' }),
    weekday: new Intl.DateTimeFormat(locale, { weekday: 'long' }),
    dateNum: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }),
    dateNumYear: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }),
  }
}

export function rangeTitle(view: View, days: string[], locale: string): string {
  const f = fmt(locale)
  const first = parseDay(days[0]!)
  const last = parseDay(days[days.length - 1]!)
  if (view === 'day') return f.dayLongYear.format(first)
  if (view === 'month') {
    const mid = parseDay(days[Math.min(days.length - 1, 14)]!)
    return f.monthYear.format(mid)
  }
  if (first.getMonth() === last.getMonth()) return f.monthYear.format(first)
  if (first.getFullYear() === last.getFullYear()) return `${f.monthShort.format(first)} – ${f.monthShort.format(last)} ${last.getFullYear()}`
  return `${f.monthShort.format(first)} ${first.getFullYear()} – ${f.monthShort.format(last)} ${last.getFullYear()}`
}

/** "Mittwoch, 4. November · 10:00 – 11:00" or the all-day range. */
export function whenText(e: { start: string; end: string; allDay: boolean }, locale: string): string {
  const f = fmt(locale)
  if (e.allDay) {
    const s = parseDay(e.start.slice(0, 10))
    const last = parseDay(addDays(e.end.slice(0, 10), -1))
    if (last.getTime() <= s.getTime()) return f.dayLong.format(s)
    return `${f.dayShort.format(s)} – ${f.dayShort.format(last)}`
  }
  const s = new Date(e.start)
  const en = new Date(e.end)
  if (dayString(s) === dayString(en) || en.getTime() - s.getTime() <= 0) return `${f.dayLong.format(s)} · ${f.time.format(s)} – ${f.time.format(en)}`
  return `${f.dayShort.format(s)}, ${f.time.format(s)} – ${f.dayShort.format(en)}, ${f.time.format(en)}`
}

export function errorText(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message)
  return String(err)
}

export function localInput(iso: string): { date: string; time: string } {
  const d = new Date(iso)
  return { date: dayString(d), time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
}

export function fromLocal(date: string, time: string): string {
  const [h, m] = time.split(':').map(Number)
  const d = parseDay(date)
  d.setHours(h ?? 0, m ?? 0, 0, 0)
  return d.toISOString()
}

const NAV_COLOR_REFS: readonly { name: NavAvatarColor; rgb: [number, number, number] }[] = [
  { name: 'blue', rgb: [3, 155, 229] },
  { name: 'indigo', rgb: [63, 81, 181] },
  { name: 'teal', rgb: [13, 148, 136] },
  { name: 'green', rgb: [11, 128, 67] },
  { name: 'amber', rgb: [246, 191, 38] },
  { name: 'orange', rgb: [244, 81, 30] },
  { name: 'red', rgb: [213, 0, 0] },
  { name: 'pink', rgb: [230, 124, 115] },
  { name: 'violet', rgb: [142, 36, 170] },
  { name: 'gray', rgb: [97, 97, 97] },
]

export function hexToNavColor(hex: string | null | undefined): NavAvatarColor {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '')
  if (!m) return 'blue'
  const n = Number.parseInt(m[1]!, 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  let best: NavAvatarColor = 'blue'
  let bestDist = Number.POSITIVE_INFINITY
  for (const ref of NAV_COLOR_REFS) {
    const dr = r - ref.rgb[0]
    const dg = g - ref.rgb[1]
    const db = b - ref.rgb[2]
    const dist = dr * dr + dg * dg + db * db
    if (dist < bestDist) {
      bestDist = dist
      best = ref.name
    }
  }
  return best
}
