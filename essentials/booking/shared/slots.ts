import type { DayOfWeek, SlotDay, TimeWindow, WeeklyHours } from './types'
import { addCalendarDays, diffCalendarDays, instantOf, localDateOf, parseIsoDate, weekdayOfDate } from './tz'

export const CELL_MINUTES = 5
export const CELL_MS = CELL_MINUTES * 60_000
export const MAX_RANGE_DAYS = 45

export type BusyInterval = {
  startMs: number
  endMs: number
}

export type CalendarBusyEvent = {
  uid?: string
  start: string
  end: string
  allDay?: boolean
  transparent?: boolean
  status?: string | null
}

export type SlotEngineConfig = {
  timeZone: string
  hours: WeeklyHours
  duration: number
  step: number
  bufferBefore: number
  bufferAfter: number
  notice: number
  horizon: number
}

export type ComputeSlotsInput = {
  config: SlotEngineConfig
  from: string
  to: string
  now: Date
  busyEvents: CalendarBusyEvent[]
  heldCells: Iterable<string>
  excludeUid?: string | null
}

const HHMM = /^(\d{2}):(\d{2})$/

/** Parses `HH:MM` (`00:00`..`24:00`) into total minutes from midnight, or null if invalid. */
export function parseTimeMinutes(value: string): number | null {
  const m = HHMM.exec(value)
  if (!m) return null
  const hour = Number(m[1])
  const minute = Number(m[2])
  if (hour === 24 && minute === 0) return 24 * 60
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return hour * 60 + minute
}

/**
 * Every 5-minute UTC cell overlapping `[startMs, endMs)`.
 * Returns normalized UTC ISO strings (`YYYY-MM-DDTHH:MM:00.000Z`).
 */
export function cellsForInterval(startMs: number, endMs: number): string[] {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return []
  const first = Math.floor(startMs / CELL_MS) * CELL_MS
  const last = Math.ceil(endMs / CELL_MS) * CELL_MS
  const cells: string[] = []
  for (let t = first; t < last; t += CELL_MS) {
    cells.push(new Date(t).toISOString())
  }
  return cells
}

/** Every 5-minute UTC cell a booking holds, including buffers. */
export function holdCellsForBooking(startIso: string, durationMinutes: number, bufferBefore: number, bufferAfter: number): string[] {
  const startMs = new Date(startIso).getTime()
  if (Number.isNaN(startMs)) return []
  const endMs = startMs + durationMinutes * 60_000
  return cellsForInterval(startMs - bufferBefore * 60_000, endMs + bufferAfter * 60_000)
}

/** Normalizes any ISO timestamp string to its canonical 5-minute UTC cell ISO key. */
export function normalizeCellKey(iso: string): string | null {
  const ms = new Date(iso).getTime()
  if (Number.isNaN(ms)) return null
  return new Date(Math.floor(ms / CELL_MS) * CELL_MS).toISOString()
}

function wallMinuteInstant(dateStr: string, minutes: number, timeZone: string): number {
  if (minutes === 24 * 60) {
    const next = parseIsoDate(addCalendarDays(dateStr, 1))!
    return instantOf({ year: next.year, month: next.month, day: next.day, hour: 0, minute: 0, second: 0 }, timeZone).getTime()
  }
  const p = parseIsoDate(dateStr)!
  const hour = Math.floor(minutes / 60)
  const minute = minutes % 60
  return instantOf({ year: p.year, month: p.month, day: p.day, hour, minute, second: 0 }, timeZone).getTime()
}

/**
 * Converts calendar events into UTC busy intervals in `hostTimeZone`.
 * Transparent and cancelled events are ignored; non-transparent all-day events
 * block their full calendar day(s) in the host's time zone.
 */
export function busyIntervalsFromEvents(events: CalendarBusyEvent[], hostTimeZone: string, excludeUid?: string | null): BusyInterval[] {
  const out: BusyInterval[] = []
  for (const ev of events) {
    if (excludeUid && ev.uid && ev.uid === excludeUid) continue
    if (ev.transparent) continue
    if (ev.status && ev.status.toUpperCase() === 'CANCELLED') continue
    if (ev.allDay) {
      const startDate = ev.start.slice(0, 10)
      const parsedStart = parseIsoDate(startDate)
      if (!parsedStart) continue
      const rawEnd = ev.end ? ev.end.slice(0, 10) : ''
      const parsedEnd = parseIsoDate(rawEnd)
      const endDate = parsedEnd && rawEnd > startDate ? rawEnd : addCalendarDays(startDate, 1)
      const startMs = wallMinuteInstant(startDate, 0, hostTimeZone)
      const endMs = wallMinuteInstant(endDate, 0, hostTimeZone)
      if (endMs > startMs) out.push({ startMs, endMs })
      continue
    }
    const startMs = new Date(ev.start).getTime()
    const endMs = new Date(ev.end).getTime()
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      out.push({ startMs, endMs })
    }
  }
  out.sort((a, b) => a.startMs - b.startMs)
  return mergeIntervals(out)
}

export function mergeIntervals(sorted: BusyInterval[]): BusyInterval[] {
  if (!sorted.length) return []
  const merged: BusyInterval[] = [{ ...sorted[0]! }]
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!
    const last = merged[merged.length - 1]!
    if (cur.startMs <= last.endMs) {
      if (cur.endMs > last.endMs) last.endMs = cur.endMs
    } else {
      merged.push({ ...cur })
    }
  }
  return merged
}

function overlapsAny(startMs: number, endMs: number, intervals: BusyInterval[]): boolean {
  for (const b of intervals) {
    if (b.startMs >= endMs) break
    if (b.endMs > startMs) return true
  }
  return false
}

/**
 * Generates candidate slot start UTC timestamps for one host-local date from
 * weekly hours, honouring notice, horizon and DST transitions.
 */
export function candidateSlotsForDate(dateStr: string, config: SlotEngineConfig, now: Date): number[] {
  const weekday: DayOfWeek = weekdayOfDate(dateStr)
  const windows: TimeWindow[] = config.hours[weekday] ?? []
  if (!windows.length) return []

  const nowMs = now.getTime()
  const earliestMs = nowMs + config.notice * 60_000
  const latestMs = nowMs + config.horizon * 86_400_000
  const durationMs = config.duration * 60_000
  const stepMs = config.step * 60_000

  const seen = new Set<number>()
  const out: number[] = []

  for (const win of windows) {
    const startMin = parseTimeMinutes(win.start)
    const endMin = parseTimeMinutes(win.end)
    if (startMin === null || endMin === null || endMin <= startMin) continue
    const winStartMs = wallMinuteInstant(dateStr, startMin, config.timeZone)
    const winEndMs = wallMinuteInstant(dateStr, endMin, config.timeZone)
    if (winEndMs <= winStartMs) continue

    for (let t = winStartMs; t + durationMs <= winEndMs; t += stepMs) {
      if (t < earliestMs || t > latestMs) continue
      if (seen.has(t)) continue
      seen.add(t)
      out.push(t)
    }
  }

  out.sort((a, b) => a - b)
  return out
}

/**
 * Computes available booking slots grouped by host-local date (`YYYY-MM-DD`)
 * across `[from, to]` inclusive.
 */
export function computeSlots(input: ComputeSlotsInput): SlotDay[] {
  const { config, from, to, now, busyEvents, excludeUid } = input
  if (!parseIsoDate(from) || !parseIsoDate(to)) throw new Error('Invalid date range')
  const span = diffCalendarDays(from, to)
  if (span < 0 || span > MAX_RANGE_DAYS) throw new Error(`Date range must be at most ${MAX_RANGE_DAYS} days`)

  const busy = busyIntervalsFromEvents(busyEvents, config.timeZone, excludeUid)
  const held = new Set<string>()
  for (const c of input.heldCells) {
    const key = normalizeCellKey(c)
    if (key) held.add(key)
  }

  const durationMs = config.duration * 60_000
  const beforeMs = config.bufferBefore * 60_000
  const afterMs = config.bufferAfter * 60_000

  const days: SlotDay[] = []
  for (let offset = 0; offset <= span; offset++) {
    const date = addCalendarDays(from, offset)
    const candidates = candidateSlotsForDate(date, config, now)
    const free: string[] = []
    for (const startMs of candidates) {
      const bufferedStart = startMs - beforeMs
      const bufferedEnd = startMs + durationMs + afterMs
      if (overlapsAny(bufferedStart, bufferedEnd, busy)) continue
      if (held.size > 0) {
        const needed = cellsForInterval(bufferedStart, bufferedEnd)
        if (needed.some((c) => held.has(c))) continue
      }
      free.push(new Date(startMs).toISOString())
    }
    days.push({ date, slots: free })
  }
  return days
}

export type SlotCheckResult = 'available' | 'taken' | 'invalid'

/**
 * Checks whether a specific ISO UTC start instant is currently valid and free.
 * Distinguishes `'invalid'` (outside hours/step/notice/horizon) from `'taken'`
 * (overlaps a busy calendar event or an existing hold).
 */
export function checkSlotAvailability(input: {
  startIso: string
  config: SlotEngineConfig
  now: Date
  busyEvents: CalendarBusyEvent[]
  heldCells: Iterable<string>
  excludeUid?: string | null
}): SlotCheckResult {
  const startMs = new Date(input.startIso).getTime()
  if (Number.isNaN(startMs)) return 'invalid'
  const date = localDateOf(new Date(startMs), input.config.timeZone)
  const candidates = candidateSlotsForDate(date, input.config, input.now)
  if (!candidates.includes(startMs)) return 'invalid'

  const busy = busyIntervalsFromEvents(input.busyEvents, input.config.timeZone, input.excludeUid)
  const durationMs = input.config.duration * 60_000
  const bufferedStart = startMs - input.config.bufferBefore * 60_000
  const bufferedEnd = startMs + durationMs + input.config.bufferAfter * 60_000
  if (overlapsAny(bufferedStart, bufferedEnd, busy)) return 'taken'

  const held = new Set<string>()
  for (const c of input.heldCells) {
    const key = normalizeCellKey(c)
    if (key) held.add(key)
  }
  if (held.size > 0) {
    const needed = cellsForInterval(bufferedStart, bufferedEnd)
    if (needed.some((c) => held.has(c))) return 'taken'
  }
  return 'available'
}
