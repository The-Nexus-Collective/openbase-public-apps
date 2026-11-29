import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { mountCanvas, type CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { addDays, bars, DAY_MS, dayString, endOf, layoutDay, parseDay, segments, snap, spansDays, startOf, type GridEvent } from './grid-model'

export type GridView = 'day' | '3day' | 'week' | 'month'

export type GridProps = {
  view: GridView
  /** The days drawn: the columns of a time grid, or every day of the month grid (whole weeks). */
  days: string[]
  /** Month view: the month shown, `YYYY-MM`; days of other months are dimmed. */
  month?: string
  today: string
  events: GridEvent[]
  selected: string | null
  /** The event being created, drawn as a placeholder while its dialog is open. */
  draft: { start: string; end: string; allDay: boolean; color: string } | null
  /** Minutes a click creates. */
  duration: number
  /** Changes when the screen asks to scroll to the current time again. */
  scrollKey: string
  /** -1 or 1: the direction the person moved, for the slide. */
  direction: number
  labels: { noTitle: string; more: string; allDay: string; busy: string; declined: string; tentative: string; pending: string }
}

export type GridMessage =
  | { type: 'create'; start: string; end: string; allDay: boolean }
  | { type: 'open'; key: string }
  | { type: 'change'; key: string; start: string; end: string; allDay: boolean }
  | { type: 'navigate'; step: number }
  | { type: 'showDay'; date: string }
  | { type: 'key'; key: string; shift: boolean; mod: boolean }

const CSS = `
* { box-sizing: border-box; }
html, body, #root { margin: 0; height: 100%; }
body { font: 12.5px/1.35 var(--ob-font, 'Inter', 'Google Sans', Roboto, system-ui, -apple-system, 'Segoe UI', sans-serif); color: var(--ob-foreground, #1f1f1f); background: var(--ob-background, #fff); overflow: hidden; -webkit-font-smoothing: antialiased; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; }
.root { display: flex; flex-direction: column; height: 100vh; position: relative; outline: none; border-radius: 10px; border: 1px solid var(--line); overflow: hidden; background: var(--ob-background, #fff); }
.head { display: flex; flex: none; border-bottom: 1px solid var(--line); position: relative; z-index: 2; background: var(--ob-background, #fff); }
.head.shadow { box-shadow: 0 3px 8px -4px rgba(0,0,0,.18); }
.gutter { flex: none; width: var(--gutter); }
.cols { flex: 1; display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); min-width: 0; }
.dayhead { display: flex; align-items: center; justify-content: center; gap: 6px; padding: 8px 4px; cursor: pointer; border-left: 1px solid var(--line); }
.dayhead .wd { font-size: 11px; font-weight: 600; letter-spacing: .5px; text-transform: uppercase; color: var(--muted); }
.dayhead .num { font-size: 14px; font-weight: 600; line-height: 26px; min-width: 26px; height: 26px; padding: 0 5px; border-radius: 999px; text-align: center; color: var(--ob-foreground, #3c4043); font-variant-numeric: tabular-nums; transition: background .15s; }
.dayhead:hover .num { background: var(--hover); }
.dayhead.today .wd { color: var(--accent); }
.dayhead.today .num { background: var(--accent); color: var(--on-accent); }
.compact .dayhead { flex-direction: column; gap: 2px; padding: 5px 0; }
.compact .dayhead .num { font-size: 13px; min-width: 24px; height: 24px; line-height: 24px; }
.compact .dayhead .wd { font-size: 10px; letter-spacing: .3px; }
.allday { display: flex; position: relative; border-bottom: 1px solid var(--line); flex: none; z-index: 1; background: var(--ob-background, #fff); }
.allday .gutter { font-size: 10px; font-weight: 500; color: var(--muted); display: flex; align-items: center; justify-content: flex-end; padding: 0 8px 0 0; }
.allday .lanes { flex: 1; position: relative; min-width: 0; }
.allday .cell { position: absolute; top: 0; bottom: 0; border-left: 1px solid var(--line); }
.allday .toggle { position: absolute; left: 0; right: 0; bottom: 2px; font-size: 11px; font-weight: 500; color: var(--muted); text-align: center; cursor: pointer; }
.scroll { flex: 1; overflow-y: auto; overflow-x: hidden; position: relative; overscroll-behavior: contain; touch-action: pan-y; scrollbar-width: thin; }
.grid { position: relative; display: flex; }
.hours { flex: none; width: var(--gutter); position: relative; }
.hours span { position: absolute; right: 8px; transform: translateY(-50%); font-size: 10.5px; font-variant-numeric: tabular-nums; color: var(--muted); white-space: nowrap; }
.hours .now-pill { position: absolute; right: 4px; transform: translateY(-50%); font-size: 10px; font-weight: 600; font-variant-numeric: tabular-nums; padding: 1px 5px; border-radius: 999px; background: #ea4335; color: #fff; z-index: 5; white-space: nowrap; }
.days { flex: 1; position: relative; display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); min-width: 0; }
.line { position: absolute; left: 0; right: 0; border-top: 1px solid var(--line); pointer-events: none; }
.half-line { position: absolute; left: 0; right: 0; border-top: 1px dashed var(--half-line); pointer-events: none; }
.col { position: relative; border-left: 1px solid var(--line); }
.col.weekend { background: var(--weekend); }
.ev { position: absolute; border-radius: 6px; padding: 3px 6px 3px 9px; overflow: hidden; cursor: pointer; font-size: 11.5px; line-height: 15px; color: var(--ink); background: var(--csurf); border-left: 3.5px solid var(--c); box-shadow: 0 0 0 1px var(--ob-background, #fff); transition: box-shadow .12s, opacity .12s, transform .12s; touch-action: pan-y; }
.ev:hover { z-index: 5; box-shadow: 0 2px 8px rgba(0,0,0,.14), 0 0 0 1px var(--ob-background, #fff); }
.ev .row1 { display: flex; align-items: center; gap: 4px; min-width: 0; }
.ev .t { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
.ev.tall .t { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.ev .vid { flex: none; width: 11px; height: 11px; opacity: .85; }
.ev .s { opacity: .82; font-size: 11px; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ev.pending { background: var(--ob-background, #fff); color: var(--c); border: 1.5px dashed var(--c); border-left-width: 3.5px; }
.ev.tentative { background: repeating-linear-gradient(-45deg, var(--csurf), var(--csurf) 6px, var(--csurf2) 6px, var(--csurf2) 12px); }
.ev.declined { background: var(--ob-background, #fff); color: var(--muted); border: 1px solid var(--line); border-left: 3px solid var(--line); }
.ev.declined .t, .ev.cancelled .t { text-decoration: line-through; }
.ev.past:not(.declined):not(.pending):not(.selected) { opacity: .58; }
.ev.selected { background: var(--c); color: var(--on); border-left-color: var(--on); box-shadow: 0 0 0 2px var(--ob-background, #fff), 0 6px 16px rgba(0,0,0,.26); z-index: 6; opacity: 1; }
.ev.ghost { background: var(--c); color: var(--on); opacity: .92; box-shadow: 0 8px 20px rgba(0,0,0,.3); z-index: 8; pointer-events: none; }
.ev.lifted { opacity: .3; }
.ev.draft { background: var(--c); color: var(--on); box-shadow: 0 6px 14px rgba(0,0,0,.26); z-index: 7; pointer-events: none; }
.ev .grip-top { position: absolute; left: 0; right: 0; top: 0; height: 7px; cursor: ns-resize; z-index: 2; }
.ev .grip-bottom { position: absolute; left: 0; right: 0; bottom: 0; height: 7px; cursor: ns-resize; z-index: 2; }
.ev .grip-top::after, .ev .grip-bottom::after { content: ''; position: absolute; left: 50%; width: 16px; margin-left: -8px; height: 2px; border-radius: 1px; background: currentColor; opacity: 0; transition: opacity .12s; }
.ev .grip-top::after { top: 2px; }
.ev .grip-bottom::after { bottom: 2px; }
.ev:hover .grip-top::after, .ev:hover .grip-bottom::after { opacity: .65; }
.drag-pill { position: absolute; left: 4px; z-index: 12; pointer-events: none; font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; padding: 2px 7px; border-radius: 6px; background: #1f2328; color: #fff; box-shadow: 0 4px 12px rgba(0,0,0,.3); white-space: nowrap; }
.bar { position: absolute; height: 20px; border-radius: 5px; padding: 0 6px 0 8px; font-size: 11.5px; line-height: 20px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--ink); background: var(--csurf); border-left: 3px solid var(--c); cursor: pointer; font-weight: 600; touch-action: pan-y; }
.bar.cont-l { border-top-left-radius: 0; border-bottom-left-radius: 0; border-left-width: 0; }
.bar.cont-r { border-top-right-radius: 0; border-bottom-right-radius: 0; }
.bar.pending { background: var(--ob-background, #fff); color: var(--c); border: 1.5px dashed var(--c); }
.bar.declined { background: transparent; color: var(--muted); text-decoration: line-through; border: 1px solid var(--line); }
.bar.past:not(.declined):not(.pending):not(.selected) { opacity: .62; }
.bar.info { background: var(--csurf); }
.bar.selected, .bar.ghost { background: var(--c); color: var(--on); box-shadow: 0 4px 12px rgba(0,0,0,.26); opacity: 1; }
.bar.ghost { z-index: 8; pointer-events: none; }
.dot { display: flex; align-items: center; gap: 4px; position: absolute; height: 20px; padding: 0 4px; border-radius: 4px; font-size: 11.5px; line-height: 20px; white-space: nowrap; overflow: hidden; cursor: pointer; color: var(--ob-foreground, #3c4043); touch-action: pan-y; }
.dot:hover { background: var(--hover); }
.dot i { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--c); }
.dot.pending { border: 1px dashed var(--c); }
.dot.pending i { background: transparent; box-shadow: inset 0 0 0 1.5px var(--c); }
.dot.past:not(.declined):not(.selected) { opacity: .6; }
.dot.declined { color: var(--muted); text-decoration: line-through; }
.dot b { font-weight: 500; font-variant-numeric: tabular-nums; color: var(--muted); }
.dot span { overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
.dot.selected { background: var(--hover); opacity: 1; }
.now { position: absolute; left: -1px; right: 0; height: 2px; background: #ea4335; z-index: 4; pointer-events: none; }
.now::before { content: ''; position: absolute; left: -5px; top: -4px; width: 10px; height: 10px; border-radius: 50%; background: #ea4335; }
.month { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.mhead { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); flex: none; border-bottom: 1px solid var(--line); }
.mhead div { text-align: center; font-size: 11px; font-weight: 600; letter-spacing: .6px; text-transform: uppercase; color: var(--muted); padding: 6px 0; border-left: 1px solid var(--line); }
.mhead div:first-child { border-left: 0; }
.mweeks { flex: 1; display: grid; grid-template-rows: repeat(var(--rows), minmax(0, 1fr)); min-height: 0; touch-action: pan-y; }
.mweek { position: relative; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); border-bottom: 1px solid var(--line); min-height: 0; }
.mweek:last-child { border-bottom: 0; }
.mcell { border-left: 1px solid var(--line); padding: 4px 6px 0; display: flex; justify-content: flex-end; align-items: flex-start; }
.mcell:first-child { border-left: 0; }
.mcell.other .mnum { color: var(--muted); opacity: .65; }
.mcell.weekend { background: var(--weekend); }
.mnum { font-size: 12px; font-weight: 500; font-variant-numeric: tabular-nums; min-width: 24px; height: 24px; line-height: 24px; padding: 0 5px; box-sizing: border-box; white-space: nowrap; text-align: center; border-radius: 999px; cursor: pointer; color: var(--ob-foreground, #3c4043); }
.mnum:hover { background: var(--hover); }
.mcell.today .mnum { background: var(--accent); color: var(--on-accent); font-weight: 600; }
.more { position: absolute; height: 18px; font-size: 11px; font-weight: 600; line-height: 18px; padding: 0 6px; color: var(--muted); border-radius: 4px; cursor: pointer; white-space: nowrap; overflow: hidden; }
.more:hover { background: var(--hover); color: var(--ob-foreground, #3c4043); }
.compact .bar, .compact .dot { font-size: 11px; height: 17px; line-height: 17px; }
.compact .mnum { font-size: 11px; min-width: 20px; height: 20px; line-height: 20px; padding: 0 3px; border-radius: 10px; }
.compact .more { font-size: 10px; height: 15px; line-height: 15px; padding: 0 2px; }
.slide-1 { animation: slideL .2s ease-out; }
.slide1 { animation: slideR .2s ease-out; }
@keyframes slideR { from { transform: translateX(18px); opacity: .4; } to { transform: none; opacity: 1; } }
@keyframes slideL { from { transform: translateX(-18px); opacity: .4; } to { transform: none; opacity: 1; } }
`

type Theme = { dark: boolean }

function onColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return '#fff'
  const n = parseInt(m[1]!, 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return 0.299 * r + 0.587 * g + 0.114 * b > 186 ? '#202124' : '#fff'
}

function mix(hex: string, other: string, share: number): string {
  const a = /^#?([0-9a-f]{6})$/i.exec(hex)
  const b = /^#?([0-9a-f]{6})$/i.exec(other)
  if (!a || !b) return hex
  const x = parseInt(a[1]!, 16)
  const y = parseInt(b[1]!, 16)
  const ch = (s: number) => Math.round(((x >> s) & 255) * (1 - share) + ((y >> s) & 255) * share)
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`
}

function colorVars(color: string, theme: Theme): CSSProperties {
  const bg = theme.dark ? '#18181b' : '#ffffff'
  const inkTarget = theme.dark ? '#f4f4f5' : '#111827'
  return {
    ['--c' as string]: color,
    ['--csurf' as string]: mix(color, bg, theme.dark ? 0.72 : 0.84),
    ['--csurf2' as string]: mix(color, bg, theme.dark ? 0.82 : 0.91),
    ['--ink' as string]: mix(color, inkTarget, theme.dark ? 0.65 : 0.42),
    ['--on' as string]: onColor(color),
  } as CSSProperties
}

function useFormats(locale: string) {
  return useMemo(() => {
    const en = locale.toLowerCase().startsWith('en')
    return {
      hour: new Intl.DateTimeFormat(locale, en ? { hour: 'numeric' } : { hour: '2-digit', minute: '2-digit' }),
      time: new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }),
      weekday: new Intl.DateTimeFormat(locale, { weekday: 'short' }),
      weekdayNarrow: new Intl.DateTimeFormat(locale, { weekday: 'narrow' }),
      dayNum: new Intl.DateTimeFormat(locale, { day: 'numeric' }),
      monthDay: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }),
    }
  }, [locale])
}

function classes(e: GridEvent, now: number, extra: string[] = []): string {
  const c = [...extra]
  if (e.response === 'NEEDS-ACTION') c.push('pending')
  else if (e.response === 'TENTATIVE') c.push('tentative')
  else if (e.response === 'DECLINED') c.push('declined')
  if (e.cancelled) c.push('cancelled')
  if (endOf(e).getTime() < now) c.push('past')
  return c.join(' ')
}

type Drag =
  | { kind: 'create'; day: number; from: number; to: number; allDay: false }
  | { kind: 'createDays'; from: number; to: number }
  | { kind: 'move'; event: GridEvent; grabOffset: number; day: number; minute: number; moved: boolean; allDay: boolean; originDay: number }
  | { kind: 'resize'; event: GridEvent; day: number; end: number }
  | { kind: 'resizeStart'; event: GridEvent; day: number; start: number }
  | { kind: 'moveDays'; event: GridEvent; grabDay: number; day: number; moved: boolean }

const HOUR_DESKTOP = 44
const HOUR_PHONE = 48
const LONG_PRESS = 380
const SWIPE = 64

function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  return now
}

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 800, height: 600 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    update()
    const o = new ResizeObserver(update)
    o.observe(el)
    return () => o.disconnect()
  }, [ref])
  return size
}

function useKeys(emit: (m: GridMessage) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      emit({ type: 'key', key: e.key, shift: e.shiftKey, mod: e.metaKey || e.ctrlKey })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [emit])
}

function timeLabel(f: ReturnType<typeof useFormats>, start: Date, end: Date): string {
  return `${f.time.format(start)} – ${f.time.format(end)}`
}

function minutesToDate(day: string, minutes: number): Date {
  const d = parseDay(day)
  d.setMinutes(minutes)
  return d
}

function VideoGlyph() {
  return (
    <svg className="vid" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="1.5" y="3.5" width="9" height="9" rx="2" />
      <path d="m10.5 7 4-2.2v6.4l-4-2.2" />
    </svg>
  )
}

function Grid({ props, emit, context }: CanvasComponentProps<GridProps, GridMessage>) {
  useKeys(emit)
  if (!props) return <style>{CSS}</style>
  return props.view === 'month' ? <MonthGrid props={props} emit={emit} locale={context.locale} dark={context.theme === 'dark'} /> : <TimeGrid props={props} emit={emit} locale={context.locale} dark={context.theme === 'dark'} />
}

function rootVars(dark: boolean, n: number, gutter: number): CSSProperties {
  return {
    ['--n' as string]: n,
    ['--gutter' as string]: `${gutter}px`,
    ['--line' as string]: dark ? 'rgba(255,255,255,.09)' : 'rgba(15,23,42,.08)',
    ['--half-line' as string]: dark ? 'rgba(255,255,255,.04)' : 'rgba(15,23,42,.035)',
    ['--muted' as string]: dark ? '#9aa0a6' : '#64748b',
    ['--hover' as string]: dark ? 'rgba(255,255,255,.08)' : 'rgba(15,23,42,.06)',
    ['--accent' as string]: dark ? '#8ab4f8' : '#1a73e8',
    ['--on-accent' as string]: dark ? '#062e6f' : '#fff',
    ['--weekend' as string]: dark ? 'rgba(255,255,255,.018)' : 'rgba(15,23,42,.018)',
  } as CSSProperties
}

/* ---------------- Day, 3 days, week ---------------- */

function TimeGrid({ props, emit, locale, dark }: { props: GridProps; emit: (m: GridMessage) => void; locale: string; dark: boolean }) {
  const f = useFormats(locale)
  const now = useNow()
  const rootRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const daysRef = useRef<HTMLDivElement>(null)
  const alldayRef = useRef<HTMLDivElement>(null)
  const size = useSize(rootRef)
  const compact = size.width < 640
  const hour = compact ? HOUR_PHONE : HOUR_DESKTOP
  const gutter = compact ? 44 : 60
  const days = props.days
  const n = days.length
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const [scrolled, setScrolled] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const setD = (d: Drag | null) => {
    dragRef.current = d
    setDrag(d)
  }

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const todayIndex = days.indexOf(props.today)
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes()
    const first = props.events
      .filter((e) => !spansDays(e))
      .map((e) => startOf(e))
      .filter((d) => days.includes(dayString(d)))
      .map((d) => d.getHours() * 60 + d.getMinutes())
    const earliest = Math.min(...first, 7 * 60 + 30) - 15
    const visible = (el.clientHeight / hour) * 60
    const target = todayIndex >= 0 ? (nowMin - earliest < visible - 60 ? Math.min(earliest, nowMin - 90) : nowMin - visible / 3) : earliest
    el.scrollTop = Math.max(0, (target / 60) * hour)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.scrollKey, hour])

  const timed = useMemo(() => {
    const segs = segments(props.events, days)
    return days.map((_, i) => layoutDay(segs.filter((s) => s.day === i)))
  }, [props.events, days])

  const allDayBars = useMemo(() => bars(props.events, days, spansDays), [props.events, days])
  const lanes = allDayBars.reduce((m, b) => Math.max(m, b.lane + 1), 0)
  const maxLanes = compact ? 2 : 3
  const shownLanes = expanded ? lanes : lanes > maxLanes ? maxLanes - 1 : lanes
  const hiddenPerDay = days.map((_, i) => allDayBars.filter((b) => b.lane >= shownLanes && b.from <= i && b.to >= i).length)
  const draftAllDay = props.draft?.allDay
    ? bars(
        [
          {
            key: '__draft',
            title: props.labels.noTitle,
            start: props.draft.start,
            end: props.draft.end,
            allDay: true,
            color: props.draft.color,
            location: '',
            response: null,
            cancelled: false,
            editable: false,
            recurring: false,
            transparent: false,
            video: false,
          },
        ],
        days,
        () => true,
      )[0]
    : null
  const dragDays = drag?.kind === 'createDays' ? { from: Math.min(drag.from, drag.to), to: Math.max(drag.from, drag.to) } : null
  const alldayHeight = Math.max(26, (Math.max(shownLanes, draftAllDay || dragDays ? Math.max(1, shownLanes) : 0) + (lanes > shownLanes || expanded ? 1 : 0)) * 22 + 6)

  const pointToSlot = useCallback(
    (clientX: number, clientY: number) => {
      const box = daysRef.current!.getBoundingClientRect()
      const day = Math.max(0, Math.min(n - 1, Math.floor(((clientX - box.left) / box.width) * n)))
      const minute = Math.max(0, Math.min(1440, ((clientY - box.top) / hour) * 60))
      return { day, minute }
    },
    [n, hour],
  )

  const pointToDay = useCallback(
    (clientX: number) => {
      const box = alldayRef.current!.getBoundingClientRect()
      return Math.max(0, Math.min(n - 1, Math.floor(((clientX - box.left) / box.width) * n)))
    },
    [n],
  )

  const press = useRef<{ x: number; y: number; id: number; touch: boolean; timer: number | null; armed: boolean; start: () => void; tap: () => void } | null>(null)

  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const block = (e: TouchEvent) => {
      if (dragRef.current) e.preventDefault()
    }
    el.addEventListener('touchmove', block, { passive: false })
    return () => el.removeEventListener('touchmove', block)
  }, [])

  function begin(e: ReactPointerEvent, start: () => void, tap: () => void) {
    if (e.button !== 0) return
    const touch = e.pointerType !== 'mouse'
    const p = { x: e.clientX, y: e.clientY, id: e.pointerId, touch, timer: null as number | null, armed: !touch, start, tap }
    press.current = p
    if (touch) {
      p.timer = window.setTimeout(() => {
        if (press.current !== p) return
        p.armed = true
        try {
          navigator.vibrate?.(12)
        } catch {
          /* no vibration */
        }
        start()
      }, LONG_PRESS)
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  }

  function onMove(e: ReactPointerEvent) {
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    if (!p.armed) {
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
        if (p.timer) clearTimeout(p.timer)
        p.timer = null
      }
      return
    }
    const d = dragRef.current
    if (!d && !p.touch && Math.hypot(dx, dy) > 4) p.start()
    const cur = dragRef.current
    if (!cur) return
    if (cur.kind === 'create') {
      const { minute } = pointToSlot(e.clientX, e.clientY)
      setD({ ...cur, to: snap(minute, 15) })
    } else if (cur.kind === 'move') {
      const { day, minute } = pointToSlot(e.clientX, e.clientY)
      setD({ ...cur, day, minute: Math.max(0, snap(minute - cur.grabOffset, 15)), moved: true })
    } else if (cur.kind === 'resize') {
      const { minute } = pointToSlot(e.clientX, e.clientY)
      setD({ ...cur, end: snap(minute, 15) })
    } else if (cur.kind === 'resizeStart') {
      const { minute } = pointToSlot(e.clientX, e.clientY)
      setD({ ...cur, start: Math.max(0, snap(minute, 15)) })
    } else if (cur.kind === 'createDays') {
      setD({ ...cur, to: pointToDay(e.clientX) })
    } else if (cur.kind === 'moveDays') {
      setD({ ...cur, day: pointToDay(e.clientX), moved: true })
    }
  }

  function onUp(e: ReactPointerEvent) {
    const p = press.current
    press.current = null
    if (p?.timer) clearTimeout(p.timer)
    const d = dragRef.current
    setD(null)
    if (!p) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    if (!d) {
      if (p.touch && !p.armed && Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy) * 1.6) {
        emit({ type: 'navigate', step: dx < 0 ? 1 : -1 })
        return
      }
      if (Math.hypot(dx, dy) < 8) p.tap()
      return
    }
    finish(d)
  }

  function onCancel() {
    const p = press.current
    if (p?.timer) clearTimeout(p.timer)
    press.current = null
    setD(null)
  }

  function finish(d: Drag) {
    if (d.kind === 'create') {
      const a = Math.min(d.from, d.to)
      let b = Math.max(d.from, d.to)
      if (b - a < 15) b = a + props.duration
      emit({ type: 'create', start: minutesToDate(days[d.day]!, a).toISOString(), end: minutesToDate(days[d.day]!, Math.min(b, a + 24 * 60)).toISOString(), allDay: false })
    } else if (d.kind === 'createDays') {
      const a = Math.min(d.from, d.to)
      const b = Math.max(d.from, d.to)
      emit({ type: 'create', start: days[a]!, end: addDays(days[b]!, 1), allDay: true })
    } else if (d.kind === 'move') {
      if (!d.moved) return emit({ type: 'open', key: d.event.key })
      const length = endOf(d.event).getTime() - startOf(d.event).getTime()
      const start = minutesToDate(days[d.day]!, d.minute)
      if (start.getTime() === startOf(d.event).getTime()) return
      emit({ type: 'change', key: d.event.key, start: start.toISOString(), end: new Date(start.getTime() + length).toISOString(), allDay: false })
    } else if (d.kind === 'resize') {
      const start = startOf(d.event)
      const end = minutesToDate(days[d.day]!, Math.max(d.end, (start.getTime() - parseDay(days[d.day]!).getTime()) / 60_000 + 15))
      if (end.getTime() === endOf(d.event).getTime()) return
      emit({ type: 'change', key: d.event.key, start: start.toISOString(), end: end.toISOString(), allDay: false })
    } else if (d.kind === 'resizeStart') {
      const end = endOf(d.event)
      const endMin = (end.getTime() - parseDay(days[d.day]!).getTime()) / 60_000
      const start = minutesToDate(days[d.day]!, Math.min(d.start, endMin - 15))
      if (start.getTime() === startOf(d.event).getTime()) return
      emit({ type: 'change', key: d.event.key, start: start.toISOString(), end: end.toISOString(), allDay: false })
    } else if (d.kind === 'moveDays') {
      if (!d.moved || d.day === d.grabDay) {
        if (!d.moved) emit({ type: 'open', key: d.event.key })
        return
      }
      const shift = d.day - d.grabDay
      if (d.event.allDay) emit({ type: 'change', key: d.event.key, start: addDays(d.event.start.slice(0, 10), shift), end: addDays(d.event.end.slice(0, 10), shift), allDay: true })
      else emit({ type: 'change', key: d.event.key, start: new Date(startOf(d.event).getTime() + shift * DAY_MS).toISOString(), end: new Date(endOf(d.event).getTime() + shift * DAY_MS).toISOString(), allDay: false })
    }
  }

  const onGridDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('.ev')) return
    const { day, minute } = pointToSlot(e.clientX, e.clientY)
    const from = Math.floor(minute / (e.pointerType === 'mouse' ? 15 : 30)) * (e.pointerType === 'mouse' ? 15 : 30)
    begin(
      e,
      () => setD({ kind: 'create', day, from, to: from + 15, allDay: false }),
      () =>
        emit({
          type: 'create',
          start: minutesToDate(days[day]!, Math.floor(minute / 30) * 30).toISOString(),
          end: minutesToDate(days[day]!, Math.floor(minute / 30) * 30 + props.duration).toISOString(),
          allDay: false,
        }),
    )
  }

  const onEventDown = (e: ReactPointerEvent, ev: GridEvent, edge: 'move' | 'top' | 'bottom') => {
    e.stopPropagation()
    if (!ev.editable) {
      begin(e, () => undefined, () => emit({ type: 'open', key: ev.key }))
      return
    }
    const { day, minute } = pointToSlot(e.clientX, e.clientY)
    const evStartMin = (startOf(ev).getTime() - parseDay(days[day]!).getTime()) / 60_000
    const evEndMin = (endOf(ev).getTime() - parseDay(days[day]!).getTime()) / 60_000
    begin(
      e,
      () => {
        if (edge === 'bottom') setD({ kind: 'resize', event: ev, day, end: evEndMin })
        else if (edge === 'top') setD({ kind: 'resizeStart', event: ev, day, start: Math.max(0, evStartMin) })
        else setD({ kind: 'move', event: ev, grabOffset: minute - evStartMin, day, minute: evStartMin, moved: false, allDay: false, originDay: day })
      },
      () => emit({ type: 'open', key: ev.key }),
    )
  }

  const onAllDayDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('.bar, .toggle')) return
    const day = pointToDay(e.clientX)
    begin(
      e,
      () => setD({ kind: 'createDays', from: day, to: day }),
      () => emit({ type: 'create', start: days[day]!, end: addDays(days[day]!, 1), allDay: true }),
    )
  }

  const onBarDown = (e: ReactPointerEvent, ev: GridEvent) => {
    e.stopPropagation()
    if (!ev.editable || ev.info) {
      begin(e, () => undefined, () => (ev.info ? undefined : emit({ type: 'open', key: ev.key })))
      return
    }
    const day = pointToDay(e.clientX)
    begin(e, () => setD({ kind: 'moveDays', event: ev, grabDay: day, day, moved: false }), () => emit({ type: 'open', key: ev.key }))
  }

  const todayIndex = days.indexOf(props.today)
  const nowDate = new Date(now)
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes()
  const slide = props.direction ? `slide${props.direction}` : ''

  const ghost = (() => {
    if (!drag) return null
    if (drag.kind === 'create') {
      const a = Math.min(drag.from, drag.to)
      const b = Math.max(drag.from, drag.to, a + 15)
      return { day: drag.day, top: a, bottom: b, color: props.draft?.color ?? '#039be5', title: props.labels.noTitle, key: '__create' }
    }
    if (drag.kind === 'move' && drag.moved) {
      const length = (endOf(drag.event).getTime() - startOf(drag.event).getTime()) / 60_000
      return { day: drag.day, top: drag.minute, bottom: Math.min(1440, drag.minute + length), color: drag.event.color, title: drag.event.title || props.labels.noTitle, key: drag.event.key }
    }
    if (drag.kind === 'resize') {
      const top = Math.max(0, (startOf(drag.event).getTime() - parseDay(days[drag.day]!).getTime()) / 60_000)
      return { day: drag.day, top, bottom: Math.max(top + 15, drag.end), color: drag.event.color, title: drag.event.title || props.labels.noTitle, key: drag.event.key }
    }
    if (drag.kind === 'resizeStart') {
      const bottom = Math.min(1440, (endOf(drag.event).getTime() - parseDay(days[drag.day]!).getTime()) / 60_000)
      const top = Math.max(0, Math.min(bottom - 15, drag.start))
      return { day: drag.day, top, bottom, color: drag.event.color, title: drag.event.title || props.labels.noTitle, key: drag.event.key }
    }
    return null
  })()

  const liftedKey =
    drag &&
    (drag.kind === 'move'
      ? drag.moved
        ? drag.event.key
        : null
      : drag.kind === 'resize' || drag.kind === 'resizeStart'
      ? drag.event.key
      : drag.kind === 'moveDays' && drag.moved
      ? drag.event.key
      : null)

  const draftTimed =
    props.draft && !props.draft.allDay
      ? segments(
          [
            {
              key: '__draft',
              title: props.labels.noTitle,
              start: props.draft.start,
              end: props.draft.end,
              allDay: false,
              color: props.draft.color,
              location: '',
              response: null,
              cancelled: false,
              editable: false,
              recurring: false,
              transparent: false,
              video: false,
            },
          ],
          days,
        )
      : []

  return (
    <div ref={rootRef} className={`root ${compact ? 'compact' : ''}`} style={rootVars(dark, n, gutter)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel}>
      <style>{CSS}</style>
      <div className={`head ${scrolled ? 'shadow' : ''}`}>
        <div className="gutter" />
        <div className={`cols ${slide}`} key={`h${days[0]}`}>
          {days.map((d) => {
            const date = parseDay(d)
            return (
              <div
                key={d}
                className={`dayhead ${d === props.today ? 'today' : ''}`}
                onClick={() => emit({ type: 'showDay', date: d })}
                role="button"
                aria-label={date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}
              >
                <span className="wd">{(compact && n > 3 ? f.weekdayNarrow : f.weekday).format(date).replace('.', '')}</span>
                <span className="num">{f.dayNum.format(date)}</span>
              </div>
            )
          })}
        </div>
      </div>
      <div className="allday" style={{ height: alldayHeight }}>
        <div className="gutter">{compact ? '' : props.labels.allDay}</div>
        <div className="lanes" ref={alldayRef} onPointerDown={onAllDayDown}>
          {days.map((d, i) => (
            <div key={d} className="cell" style={{ left: `${(i / n) * 100}%`, width: `${100 / n}%` }} />
          ))}
          {allDayBars
            .filter((b) => b.lane < shownLanes)
            .map((b) => {
              const shift = drag?.kind === 'moveDays' && drag.moved && drag.event.key === b.event.key ? drag.day - drag.grabDay : 0
              return (
                <div
                  key={b.event.key}
                  className={`${classes(b.event, now, ['bar'])} ${b.startsBefore ? 'cont-l' : ''} ${b.endsAfter ? 'cont-r' : ''} ${b.event.info ? 'info' : ''} ${props.selected === b.event.key ? 'selected' : ''} ${shift ? 'ghost' : ''}`}
                  style={{ ...colorVars(b.event.color, { dark }), left: `calc(${((b.from + shift) / n) * 100}% + 2px)`, width: `calc(${((b.to - b.from + 1) / n) * 100}% - 5px)`, top: 3 + b.lane * 22 }}
                  onPointerDown={(e) => onBarDown(e, b.event)}
                  title={b.event.title}
                >
                  {b.event.title || props.labels.noTitle}
                </div>
              )
            })}
          {draftAllDay ? (
            <div className="bar ghost" style={{ ...colorVars(draftAllDay.event.color, { dark }), left: `calc(${(draftAllDay.from / n) * 100}% + 2px)`, width: `calc(${((draftAllDay.to - draftAllDay.from + 1) / n) * 100}% - 5px)`, top: 3 + shownLanes * 22 }}>
              {props.labels.noTitle}
            </div>
          ) : null}
          {dragDays ? (
            <div className="bar ghost" style={{ ...colorVars(props.draft?.color ?? '#039be5', { dark }), left: `calc(${(dragDays.from / n) * 100}% + 2px)`, width: `calc(${((dragDays.to - dragDays.from + 1) / n) * 100}% - 5px)`, top: 3 + shownLanes * 22 }}>
              {props.labels.noTitle}
            </div>
          ) : null}
          {lanes > shownLanes || expanded
            ? days.map((d, i) =>
                hiddenPerDay[i] || expanded ? (
                  <div key={`m${d}`} className="toggle" style={{ left: `${(i / n) * 100}%`, width: `${100 / n}%`, right: 'auto' }} onClick={() => setExpanded(!expanded)}>
                    {expanded ? '▴' : props.labels.more.replace('{n}', String(hiddenPerDay[i]))}
                  </div>
                ) : null,
              )
            : null}
        </div>
      </div>
      <div ref={scrollRef} className="scroll" onScroll={(e) => setScrolled((e.target as HTMLElement).scrollTop > 0)}>
        <div className="grid" style={{ height: 24 * hour }}>
          <div className="hours">
            {Array.from({ length: 23 }, (_, h) => (
              <span key={h} style={{ top: (h + 1) * hour }}>
                {f.hour.format(minutesToDate(props.today, (h + 1) * 60))}
              </span>
            ))}
            {todayIndex >= 0 && !compact ? (
              <div className="now-pill" style={{ top: (nowMinutes / 60) * hour }}>
                {f.time.format(nowDate)}
              </div>
            ) : null}
          </div>
          <div ref={daysRef} className={`days ${slide}`} key={`d${days[0]}`} onPointerDown={onGridDown}>
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="line" style={{ top: h * hour }} />
            ))}
            {Array.from({ length: 24 }, (_, h) => (
              <div key={`half-${h}`} className="half-line" style={{ top: (h + 0.5) * hour }} />
            ))}
            {days.map((d, i) => {
              const weekday = parseDay(d).getDay()
              return (
                <div key={d} className={`col ${weekday === 0 || weekday === 6 ? 'weekend' : ''}`}>
                  {timed[i]!.map((p) => {
                    const top = (p.top / 60) * hour
                    const height = Math.max(((p.bottom - p.top) / 60) * hour - 2, 18)
                    const width = (p.span / p.columns) * 100
                    const left = (p.column / p.columns) * 100
                    const short = p.bottom - p.top < 42
                    const ev = p.event
                    const s = startOf(ev)
                    const en = endOf(ev)
                    return (
                      <div
                        key={`${ev.key}:${i}`}
                        className={`${classes(ev, now, ['ev'])} ${height > 56 ? 'tall' : ''} ${props.selected === ev.key ? 'selected' : ''} ${liftedKey === ev.key ? 'lifted' : ''}`}
                        style={{
                          ...colorVars(ev.color, { dark }),
                          top,
                          height,
                          left: `calc(${left}% + 2px)`,
                          width: `calc(${p.columns > 1 && p.column + p.span < p.columns ? Math.min(width * 1.7, 100 - left) : width}% - ${p.columns > 1 ? 4 : 6}px)`,
                          zIndex: 1 + p.column,
                        }}
                        onPointerDown={(e) => onEventDown(e, ev, 'move')}
                        title={`${ev.title}\n${timeLabel(f, s, en)}${ev.location ? `\n${ev.location}` : ''}`}
                      >
                        {ev.editable && !p.startsBefore ? <div className="grip-top" onPointerDown={(e) => onEventDown(e, ev, 'top')} /> : null}
                        {short ? (
                          <div className="row1">
                            <div className="t">
                              {ev.title || props.labels.noTitle}
                              <span style={{ fontWeight: 400 }}>, {f.time.format(s)}</span>
                            </div>
                            {ev.video ? <VideoGlyph /> : null}
                          </div>
                        ) : (
                          <>
                            <div className="row1">
                              <div className="t">{ev.title || props.labels.noTitle}</div>
                              {ev.video ? <VideoGlyph /> : null}
                            </div>
                            <div className="s">{timeLabel(f, s, en)}</div>
                            {ev.location && height > 48 ? <div className="s">{ev.location}</div> : null}
                          </>
                        )}
                        {ev.editable && !p.endsAfter ? <div className="grip-bottom" onPointerDown={(e) => onEventDown(e, ev, 'bottom')} /> : null}
                      </div>
                    )
                  })}
                  {draftTimed
                    .filter((s) => s.day === i)
                    .map((s) => (
                      <div key="draft" className="ev draft" style={{ ...colorVars(s.event.color, { dark }), top: (s.top / 60) * hour, height: Math.max(((s.bottom - s.top) / 60) * hour - 2, 18), left: 2, width: 'calc(100% - 6px)' }}>
                        <div className="t">{props.labels.noTitle}</div>
                        <div className="s">{timeLabel(f, startOf(s.event), endOf(s.event))}</div>
                      </div>
                    ))}
                  {ghost && ghost.day === i ? (
                    <>
                      <div className="drag-pill" style={{ top: Math.max(2, (ghost.top / 60) * hour - 24) }}>
                        {timeLabel(f, minutesToDate(d, ghost.top), minutesToDate(d, ghost.bottom))}
                      </div>
                      <div className="ev ghost" style={{ ...colorVars(ghost.color, { dark }), top: (ghost.top / 60) * hour, height: Math.max(((ghost.bottom - ghost.top) / 60) * hour - 2, 18), left: 2, width: 'calc(100% - 6px)' }}>
                        <div className="t">{ghost.title}</div>
                        <div className="s">{timeLabel(f, minutesToDate(d, ghost.top), minutesToDate(d, ghost.bottom))}</div>
                      </div>
                    </>
                  ) : null}
                  {i === todayIndex ? <div className="now" style={{ top: (nowMinutes / 60) * hour }} /> : null}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

/* ---------------- Month ---------------- */

function MonthGrid({ props, emit, locale, dark }: { props: GridProps; emit: (m: GridMessage) => void; locale: string; dark: boolean }) {
  const f = useFormats(locale)
  const now = useNow()
  const rootRef = useRef<HTMLDivElement>(null)
  const weeksRef = useRef<HTMLDivElement>(null)
  const size = useSize(rootRef)
  const compact = size.width < 640
  const weeks = useMemo(() => Array.from({ length: Math.ceil(props.days.length / 7) }, (_, i) => props.days.slice(i * 7, i * 7 + 7)), [props.days])
  const headH = 28
  const rowH = (size.height - headH) / Math.max(1, weeks.length)
  const lane = compact ? 18 : 22
  const numH = compact ? 26 : 30
  const capacity = Math.max(1, Math.floor((rowH - numH - 4) / lane))
  const [drag, setDrag] = useState<{ event: GridEvent; from: string; to: string } | null>(null)
  const dragRef = useRef<typeof drag>(null)
  const press = useRef<{ x: number; y: number; touch: boolean; armed: boolean; timer: number | null; start: () => void; tap: () => void } | null>(null)

  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const block = (e: TouchEvent) => {
      if (dragRef.current) e.preventDefault()
    }
    el.addEventListener('touchmove', block, { passive: false })
    return () => el.removeEventListener('touchmove', block)
  }, [])

  const dayAt = (x: number, y: number): string | null => {
    const box = weeksRef.current?.getBoundingClientRect()
    if (!box) return null
    const col = Math.max(0, Math.min(6, Math.floor(((x - box.left) / box.width) * 7)))
    const row = Math.max(0, Math.min(weeks.length - 1, Math.floor(((y - box.top) / box.height) * weeks.length)))
    return weeks[row]?.[col] ?? null
  }

  const set = (d: typeof drag) => {
    dragRef.current = d
    setDrag(d)
  }

  function begin(e: ReactPointerEvent, start: () => void, tap: () => void) {
    if (e.button !== 0) return
    const touch = e.pointerType !== 'mouse'
    const p = { x: e.clientX, y: e.clientY, touch, armed: !touch, timer: null as number | null, start, tap }
    press.current = p
    if (touch)
      p.timer = window.setTimeout(() => {
        if (press.current !== p) return
        p.armed = true
        start()
      }, LONG_PRESS)
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  }

  const onMove = (e: ReactPointerEvent) => {
    const p = press.current
    if (!p) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    if (!p.armed) {
      if (Math.hypot(dx, dy) > 8 && p.timer) {
        clearTimeout(p.timer)
        p.timer = null
      }
      return
    }
    if (!dragRef.current && !p.touch && Math.hypot(dx, dy) > 4) p.start()
    const d = dragRef.current
    if (d) {
      const to = dayAt(e.clientX, e.clientY)
      if (to && to !== d.to) set({ ...d, to })
    }
  }

  const onUp = (e: ReactPointerEvent) => {
    const p = press.current
    press.current = null
    if (p?.timer) clearTimeout(p.timer)
    const d = dragRef.current
    set(null)
    if (!p) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    if (d) {
      if (d.to === d.from) return
      const shift = Math.round((parseDay(d.to).getTime() - parseDay(d.from).getTime()) / DAY_MS)
      const ev = d.event
      if (ev.allDay) emit({ type: 'change', key: ev.key, start: addDays(ev.start.slice(0, 10), shift), end: addDays(ev.end.slice(0, 10), shift), allDay: true })
      else {
        const s = startOf(ev)
        const en = endOf(ev)
        const ns = new Date(s)
        ns.setDate(ns.getDate() + shift)
        emit({ type: 'change', key: ev.key, start: ns.toISOString(), end: new Date(ns.getTime() + (en.getTime() - s.getTime())).toISOString(), allDay: false })
      }
      return
    }
    if (p.touch && !p.armed && Math.abs(dy) > SWIPE && Math.abs(dy) > Math.abs(dx) * 1.4) return emit({ type: 'navigate', step: dy < 0 ? 1 : -1 })
    if (p.touch && !p.armed && Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy) * 1.4) return emit({ type: 'navigate', step: dx < 0 ? 1 : -1 })
    if (Math.hypot(dx, dy) < 8) p.tap()
  }

  const onCellDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('.bar, .dot, .more, .mnum')) return
    const day = dayAt(e.clientX, e.clientY)
    if (!day) return
    begin(e, () => undefined, () => emit({ type: 'create', start: day, end: addDays(day, 1), allDay: true }))
  }

  const onItemDown = (e: ReactPointerEvent, ev: GridEvent) => {
    e.stopPropagation()
    const day = dayAt(e.clientX, e.clientY)
    if (!ev.editable || ev.info || !day) return begin(e, () => undefined, () => (ev.info ? undefined : emit({ type: 'open', key: ev.key })))
    begin(e, () => set({ event: ev, from: day, to: day }), () => emit({ type: 'open', key: ev.key }))
  }

  const weekdayNames = weeks[0]?.map((d) => (compact ? f.weekdayNarrow : f.weekday).format(parseDay(d)).replace('.', '')) ?? []
  const slide = props.direction ? `slide${props.direction}` : ''

  return (
    <div ref={rootRef} className={`root month ${compact ? 'compact' : ''}`} style={rootVars(dark, 7, 0)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { press.current = null; set(null) }}>
      <style>{CSS}</style>
      <div className="mhead" style={{ height: headH }}>
        {weekdayNames.map((w, i) => (
          <div key={i}>{w}</div>
        ))}
      </div>
      <div ref={weeksRef} className={`mweeks ${slide}`} key={props.month} style={{ ['--rows' as string]: weeks.length } as CSSProperties} onPointerDown={onCellDown}>
        {weeks.map((week) => {
          const shifted = drag
            ? props.events.map((ev) => {
                if (ev.key !== drag.event.key) return ev
                const shift = Math.round((parseDay(drag.to).getTime() - parseDay(drag.from).getTime()) / DAY_MS)
                if (ev.allDay) return { ...ev, start: addDays(ev.start.slice(0, 10), shift), end: addDays(ev.end.slice(0, 10), shift) }
                const s = startOf(ev)
                const ns = new Date(s)
                ns.setDate(ns.getDate() + shift)
                return { ...ev, start: ns.toISOString(), end: new Date(ns.getTime() + (endOf(ev).getTime() - s.getTime())).toISOString() }
              })
            : props.events
          const list = bars(shifted, week, () => true)
          const dayMax = week.map((_, i) => list.reduce((m, x) => (x.from <= i && x.to >= i ? Math.max(m, x.lane + 1) : m), 0))
          const fits = (b: (typeof list)[number]) => {
            for (let i = b.from; i <= b.to; i++) if (dayMax[i]! > capacity) return false
            return true
          }
          const visible = list.filter((b) => b.lane < capacity - 1 || (b.lane === capacity - 1 && fits(b)))
          const hidden = week.map((_, i) => list.filter((b) => b.from <= i && b.to >= i && !visible.includes(b)).length)
          return (
            <div key={week[0]} className="mweek">
              {week.map((d) => {
                const date = parseDay(d)
                const other = props.month ? !d.startsWith(props.month) : false
                return (
                  <div key={d} className={`mcell ${other ? 'other' : ''} ${d === props.today ? 'today' : ''} ${date.getDay() === 0 || date.getDay() === 6 ? 'weekend' : ''}`}>
                    <span className="mnum" onClick={() => emit({ type: 'showDay', date: d })} role="button">
                      {date.getDate() === 1 && !compact ? f.monthDay.format(date) : f.dayNum.format(date)}
                    </span>
                  </div>
                )
              })}
              {visible.map((b) => {
                const ev = b.event
                const multi = spansDays(ev)
                const style = { ...colorVars(ev.color, { dark }), left: `calc(${(b.from / 7) * 100}% + 2px)`, width: `calc(${((b.to - b.from + 1) / 7) * 100}% - 5px)`, top: numH + b.lane * lane } as CSSProperties
                const sel = props.selected === ev.key ? 'selected' : ''
                const lifted = drag?.event.key === ev.key ? 'ghost' : ''
                if (multi || ev.info)
                  return (
                    <div key={ev.key} className={`${classes(ev, now, ['bar'])} ${b.startsBefore ? 'cont-l' : ''} ${b.endsAfter ? 'cont-r' : ''} ${sel} ${lifted}`} style={style} onPointerDown={(e) => onItemDown(e, ev)} title={ev.title}>
                      {b.event.title || props.labels.noTitle}
                    </div>
                  )
                return (
                  <div key={ev.key} className={`${classes(ev, now, ['dot'])} ${sel} ${lifted}`} style={style} onPointerDown={(e) => onItemDown(e, ev)} title={`${f.time.format(startOf(ev))} ${ev.title}`}>
                    <i />
                    {compact ? null : <b>{f.time.format(startOf(ev))}</b>}
                    <span>{ev.title || props.labels.noTitle}</span>
                  </div>
                )
              })}
              {week.map((d, i) =>
                hidden[i] ? (
                  <div key={`more${d}`} className="more" style={{ left: `calc(${(i / 7) * 100}% + 2px)`, width: `calc(${100 / 7}% - 5px)`, top: numH + (capacity - 1) * lane + 1 }} onClick={() => emit({ type: 'showDay', date: d })} role="button">
                    {props.labels.more.replace('{n}', String(hidden[i]))}
                  </div>
                ) : null,
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

mountCanvas({ grid: Grid })
