/** Pure layout for the calendar grid, kept apart from drawing so it can be tested. */

export type GridEvent = {
  key: string
  title: string
  start: string
  end: string
  allDay: boolean
  color: string
  location: string
  response: 'ACCEPTED' | 'DECLINED' | 'TENTATIVE' | 'NEEDS-ACTION' | null
  cancelled: boolean
  editable: boolean
  recurring: boolean
  transparent: boolean
  video: boolean
  /** Holidays and other entries that only inform. */
  info?: boolean
}

export const DAY_MS = 86_400_000

export function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y!, m! - 1, d!)
}

export function dayString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function addDays(day: string, n: number): string {
  const d = parseDay(day)
  d.setDate(d.getDate() + n)
  return dayString(d)
}

/** Local start of the event; all-day events start at local midnight of their date. */
export function startOf(e: Pick<GridEvent, 'start' | 'allDay'>): Date {
  return e.allDay ? parseDay(e.start.slice(0, 10)) : new Date(e.start)
}

export function endOf(e: Pick<GridEvent, 'end' | 'allDay' | 'start'>): Date {
  if (e.allDay) {
    const end = parseDay(e.end.slice(0, 10))
    return end.getTime() > parseDay(e.start.slice(0, 10)).getTime() ? end : new Date(parseDay(e.start.slice(0, 10)).getTime() + DAY_MS)
  }
  const end = new Date(e.end)
  return end.getTime() > new Date(e.start).getTime() ? end : new Date(new Date(e.start).getTime() + 15 * 60_000)
}

/** Events drawn in the all-day row: all-day ones and timed ones of a day or longer. */
export function spansDays(e: GridEvent): boolean {
  return e.allDay || endOf(e).getTime() - startOf(e).getTime() >= DAY_MS
}

export type Segment = { event: GridEvent; day: number; top: number; bottom: number; startsBefore: boolean; endsAfter: boolean }
export type Placed = Segment & { column: number; columns: number; span: number }

/** Timed events cut into one piece per visible day, in minutes from midnight. */
export function segments(events: GridEvent[], days: string[]): Segment[] {
  const out: Segment[] = []
  days.forEach((day, i) => {
    const dayStart = parseDay(day).getTime()
    const dayEnd = parseDay(addDays(day, 1)).getTime()
    for (const e of events) {
      if (spansDays(e)) continue
      const s = startOf(e).getTime()
      const en = endOf(e).getTime()
      if (en <= dayStart || s >= dayEnd) continue
      const top = Math.max(0, (s - dayStart) / 60_000)
      const bottom = Math.min(1440, (Math.min(en, dayEnd) - dayStart) / 60_000)
      out.push({ event: e, day: i, top, bottom: Math.max(bottom, top + 15), startsBefore: s < dayStart, endsAfter: en > dayEnd })
    }
  })
  return out
}

/** Side by side columns for overlapping events of one day; an event widens into free columns to its right. */
export function layoutDay(list: Segment[]): Placed[] {
  const sorted = [...list].sort((a, b) => a.top - b.top || b.bottom - b.top - (a.bottom - a.top) || a.event.title.localeCompare(b.event.title))
  const placed: Placed[] = []
  let cluster: Placed[] = []
  let columnsEnd: number[] = []
  let clusterEnd = -1
  const close = () => {
    const n = columnsEnd.length
    for (const p of cluster) {
      p.columns = n
      let span = 1
      for (let c = p.column + 1; c < n; c++) {
        if (cluster.some((o) => o.column === c && o.top < p.bottom && o.bottom > p.top)) break
        span++
      }
      p.span = span
    }
    placed.push(...cluster)
    cluster = []
    columnsEnd = []
  }
  for (const s of sorted) {
    if (s.top >= clusterEnd && cluster.length) close()
    let column = columnsEnd.findIndex((end) => end <= s.top)
    if (column === -1) {
      column = columnsEnd.length
      columnsEnd.push(s.bottom)
    } else columnsEnd[column] = s.bottom
    const p: Placed = { ...s, column, columns: 1, span: 1 }
    cluster.push(p)
    clusterEnd = Math.max(clusterEnd, s.bottom)
  }
  if (cluster.length) close()
  return placed
}

export type Bar = { event: GridEvent; from: number; to: number; lane: number; startsBefore: boolean; endsAfter: boolean }

/** Bars over a row of days (the all-day row, or one week of the month), stacked into lanes. */
export function bars(events: GridEvent[], days: string[], include: (e: GridEvent) => boolean): Bar[] {
  if (!days.length) return []
  const first = parseDay(days[0]!).getTime()
  const last = parseDay(addDays(days[days.length - 1]!, 1)).getTime()
  const items: Omit<Bar, 'lane'>[] = []
  for (const e of events) {
    if (!include(e)) continue
    const s = startOf(e).getTime()
    const en = endOf(e).getTime()
    if (en <= first || s >= last) continue
    const from = Math.max(0, Math.floor((Math.max(s, first) - first) / DAY_MS + 1e-9))
    const endDay = en - 1
    const to = Math.min(days.length - 1, Math.floor((Math.min(endDay, last - 1) - first) / DAY_MS + 1e-9))
    items.push({ event: e, from: indexOfDay(days, Math.max(s, first)) ?? from, to: indexOfDay(days, Math.min(endDay, last - 1)) ?? to, startsBefore: s < first, endsAfter: en > last })
  }
  items.sort((a, b) => a.from - b.from || b.to - b.from - (a.to - a.from) || Number(b.event.allDay) - Number(a.event.allDay) || startOf(a.event).getTime() - startOf(b.event).getTime() || a.event.title.localeCompare(b.event.title))
  const lanes: number[][] = []
  return items.map((it) => {
    let lane = lanes.findIndex((used) => used.every((d) => d < it.from || d > it.to))
    if (lane === -1) {
      lane = lanes.length
      lanes.push([])
    }
    for (let d = it.from; d <= it.to; d++) lanes[lane]!.push(d)
    return { ...it, lane }
  })
}

function indexOfDay(days: string[], t: number): number | null {
  const i = days.indexOf(dayString(new Date(t)))
  return i === -1 ? null : i
}

export function snap(minutes: number, step: number): number {
  return Math.round(minutes / step) * step
}
