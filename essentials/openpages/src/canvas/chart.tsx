import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

export type ChartBar = { label: string; value: number; text: string; color: string | null }
export type ChartCanvasProps = {
  kind: 'column' | 'bar' | 'line' | 'donut'
  groups: ChartBar[]
  labels: boolean
  legend: boolean
  series: string
  total: string
  totalLabel: string
  empty: string
  grid?: boolean
  smooth?: boolean
  gradient?: boolean
  xName?: string
  yName?: string
}
export type ChartMessage = { open: number }

const PALETTE = ['#2563eb', '#16a34a', '#ea580c', '#9333ea', '#db2777', '#ca8a04', '#0891b2', '#dc2626', '#4f46e5', '#65a30d']
const FONT = 12
const CHAR = 6.6
const PAD = 12

const colorAt = (g: ChartBar, i: number, single: boolean) => g.color ?? (single ? 'var(--ob-primary, #2563eb)' : PALETTE[i % PALETTE.length]!)
const clip = (text: string, room: number) => (text.length * CHAR <= room ? text : `${text.slice(0, Math.max(1, Math.floor(room / CHAR) - 1))}…`)

function niceMax(max: number): number {
  if (max <= 0) return 1
  const step = 10 ** Math.floor(Math.log10(max))
  const scaled = max / step
  return (scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10) * step
}

function niceMin(min: number): number {
  return min >= 0 ? 0 : -niceMax(-min)
}

function useSize(): [RefObject<HTMLDivElement | null>, { width: number; height: number }] {
  const ref = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState({ width: 600, height: 320 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setSize({ width: Math.max(200, el.clientWidth), height: Math.max(160, el.clientHeight) })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, size]
}

const tick = (v: number) => (Math.abs(v) >= 1000 ? new Intl.NumberFormat(undefined, { notation: 'compact' }).format(v) : String(Math.round(v * 100) / 100))

function Names({ p, width, height }: { p: ChartCanvasProps; width: number; height: number }) {
  return (
    <g fontSize={FONT} fill="var(--ob-muted-foreground)">
      {p.xName ? (
        <text x={width / 2} y={height - 4} textAnchor="middle">
          {p.xName}
        </text>
      ) : null}
      {p.yName ? (
        <text x={12} y={height / 2} textAnchor="middle" transform={`rotate(-90 12 ${height / 2})`}>
          {p.yName}
        </text>
      ) : null}
    </g>
  )
}

function smoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length < 3) return pts.map((pt, i) => `${i ? 'L' : 'M'}${pt.x},${pt.y}`).join(' ')
  return pts
    .map((pt, i) => {
      if (!i) return `M${pt.x},${pt.y}`
      const a = pts[i - 2] ?? pts[i - 1]!
      const b = pts[i - 1]!
      const d = pts[i + 1] ?? pt
      const c1 = { x: b.x + (pt.x - a.x) / 6, y: b.y + (pt.y - a.y) / 6 }
      const c2 = { x: pt.x - (d.x - b.x) / 6, y: pt.y - (d.y - b.y) / 6 }
      return `C${c1.x},${c1.y} ${c2.x},${c2.y} ${pt.x},${pt.y}`
    })
    .join(' ')
}

function Axes({ x, y, width, height, lo, hi, vertical, grid = true }: { x: number; y: number; width: number; height: number; lo: number; hi: number; vertical: boolean; grid?: boolean }) {
  const steps = [0, 0.25, 0.5, 0.75, 1]
  return (
    <g fontSize={FONT} fill="var(--ob-muted-foreground)">
      {steps.map((s) => {
        const v = lo + (hi - lo) * s
        if (vertical) {
          const at = y + height - height * s
          return (
            <g key={s}>
              {grid || s === 0 ? <line x1={x} x2={x + width} y1={at} y2={at} stroke="var(--ob-border)" strokeDasharray={s === 0 ? undefined : '3 3'} /> : null}
              <text x={x - 6} y={at + 4} textAnchor="end">
                {tick(v)}
              </text>
            </g>
          )
        }
        const at = x + width * s
        return (
          <g key={s}>
            {grid || s === 0 ? <line x1={at} x2={at} y1={y} y2={y + height} stroke="var(--ob-border)" strokeDasharray={s === 0 ? undefined : '3 3'} /> : null}
            <text x={at} y={y + height + 16} textAnchor="middle">
              {tick(v)}
            </text>
          </g>
        )
      })}
    </g>
  )
}

function Columns({ p, width, height, emit }: { p: ChartCanvasProps; width: number; height: number; emit: (m: ChartMessage) => void }) {
  const values = p.groups.map((g) => g.value)
  const hi = niceMax(Math.max(0, ...values))
  const lo = niceMin(Math.min(0, ...values))
  const left = 44
  const bottom = 40
  const top = p.labels ? 20 : 8
  const w = width - left - PAD
  const h = height - bottom - top
  const slot = w / p.groups.length
  const bar = Math.max(2, Math.min(56, slot * 0.7))
  const y = (v: number) => top + h - ((v - lo) / (hi - lo)) * h
  const single = p.groups.every((g) => !g.color)
  const every = Math.ceil((p.groups.length * 48) / Math.max(1, w))
  return (
    <svg width={width} height={height} role="img" aria-label={p.series}>
      <Axes x={left} y={top} width={w} height={h} lo={lo} hi={hi} vertical grid={p.grid !== false} />
      <Names p={p} width={width} height={height} />
      {p.groups.map((g, i) => {
        const cx = left + slot * i + slot / 2
        const y0 = y(Math.max(0, lo))
        const y1 = y(g.value)
        return (
          <g key={i} onClick={() => emit({ open: i })} style={{ cursor: 'pointer' }}>
            <title>{`${g.label}: ${g.text}`}</title>
            <rect x={cx - bar / 2} y={Math.min(y0, y1)} width={bar} height={Math.max(1, Math.abs(y0 - y1))} rx={3} fill={colorAt(g, i, single)} />
            {p.labels ? (
              <text x={cx} y={Math.min(y0, y1) - 5} textAnchor="middle" fontSize={FONT} fill="var(--ob-foreground)">
                {g.text}
              </text>
            ) : null}
            {i % every === 0 ? (
              <text x={cx} y={top + h + 18} textAnchor="middle" fontSize={FONT} fill="var(--ob-muted-foreground)">
                {clip(g.label, slot * every - 4)}
              </text>
            ) : null}
          </g>
        )
      })}
    </svg>
  )
}

function Bars({ p, width, emit }: { p: ChartCanvasProps; width: number; emit: (m: ChartMessage) => void }) {
  const values = p.groups.map((g) => g.value)
  const hi = niceMax(Math.max(0, ...values))
  const lo = niceMin(Math.min(0, ...values))
  const left = Math.min(width * 0.3, Math.max(48, Math.max(...p.groups.map((g) => g.label.length)) * CHAR + 12))
  const right = p.labels ? 56 : PAD
  const row = 28
  const top = 8
  const h = row * p.groups.length
  const w = width - left - right
  const x = (v: number) => left + ((v - lo) / (hi - lo)) * w
  const single = p.groups.every((g) => !g.color)
  return (
    <svg width={width} height={h + top + 28} role="img" aria-label={p.series}>
      <Axes x={left} y={top} width={w} height={h} lo={lo} hi={hi} vertical={false} grid={p.grid !== false} />
      {p.groups.map((g, i) => {
        const cy = top + row * i + row / 2
        const x0 = x(Math.max(0, lo))
        const x1 = x(g.value)
        return (
          <g key={i} onClick={() => emit({ open: i })} style={{ cursor: 'pointer' }}>
            <title>{`${g.label}: ${g.text}`}</title>
            <text x={left - 8} y={cy + 4} textAnchor="end" fontSize={FONT} fill="var(--ob-muted-foreground)">
              {clip(g.label, left - 12)}
            </text>
            <rect x={Math.min(x0, x1)} y={cy - 9} width={Math.max(1, Math.abs(x1 - x0))} height={18} rx={3} fill={colorAt(g, i, single)} />
            {p.labels ? (
              <text x={Math.max(x0, x1) + 6} y={cy + 4} fontSize={FONT} fill="var(--ob-foreground)">
                {g.text}
              </text>
            ) : null}
          </g>
        )
      })}
    </svg>
  )
}

function Line({ p, width, height, emit }: { p: ChartCanvasProps; width: number; height: number; emit: (m: ChartMessage) => void }) {
  const values = p.groups.map((g) => g.value)
  const hi = niceMax(Math.max(0, ...values))
  const lo = niceMin(Math.min(0, ...values))
  const left = 44
  const bottom = 40
  const top = p.labels ? 20 : 8
  const w = width - left - PAD * 2
  const h = height - bottom - top
  const step = p.groups.length > 1 ? w / (p.groups.length - 1) : 0
  const pts = p.groups.map((g, i) => ({ x: left + PAD + (p.groups.length > 1 ? step * i : w / 2), y: top + h - ((g.value - lo) / (hi - lo)) * h }))
  const path = p.smooth ? smoothPath(pts) : pts.map((pt, i) => `${i ? 'L' : 'M'}${pt.x},${pt.y}`).join(' ')
  const base = top + h - ((Math.max(0, lo) - lo) / (hi - lo)) * h
  const every = Math.ceil((p.groups.length * 56) / Math.max(1, w))
  const stroke = 'var(--ob-primary, #2563eb)'
  return (
    <svg width={width} height={height} role="img" aria-label={p.series}>
      <defs>
        <linearGradient id="chart-area" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity={0.35} />
          <stop offset="100%" stopColor={stroke} stopOpacity={0} />
        </linearGradient>
      </defs>
      <Axes x={left} y={top} width={w + PAD * 2} height={h} lo={lo} hi={hi} vertical grid={p.grid !== false} />
      <Names p={p} width={width} height={height} />
      {pts.length > 1 ? <path d={`${path} L${pts.at(-1)!.x},${base} L${pts[0]!.x},${base} Z`} fill={p.gradient ? 'url(#chart-area)' : stroke} opacity={p.gradient ? 1 : 0.08} /> : null}
      <path d={path} fill="none" stroke={stroke} strokeWidth={2} />
      {p.groups.map((g, i) => (
        <g key={i} onClick={() => emit({ open: i })} style={{ cursor: 'pointer' }}>
          <title>{`${g.label}: ${g.text}`}</title>
          <circle cx={pts[i]!.x} cy={pts[i]!.y} r={p.groups.length > 60 ? 2 : 4} fill={g.color ?? stroke} />
          {p.labels ? (
            <text x={pts[i]!.x} y={pts[i]!.y - 8} textAnchor="middle" fontSize={FONT} fill="var(--ob-foreground)">
              {g.text}
            </text>
          ) : null}
          {i % every === 0 ? (
            <text x={pts[i]!.x} y={top + h + 18} textAnchor="middle" fontSize={FONT} fill="var(--ob-muted-foreground)">
              {clip(g.label, Math.max(step, 56) * every - 4)}
            </text>
          ) : null}
        </g>
      ))}
    </svg>
  )
}

function Donut({ p, size, emit }: { p: ChartCanvasProps; size: number; emit: (m: ChartMessage) => void }) {
  const parts = p.groups.map((g, i) => ({ g, i })).filter(({ g }) => g.value > 0)
  const sum = parts.reduce((a, { g }) => a + g.value, 0)
  const r = size / 2 - 8
  const inner = r * 0.62
  const c = size / 2
  let angle = -Math.PI / 2
  const arcs: ReactNode[] = parts.map(({ g, i }) => {
    const sweep = (g.value / sum) * Math.PI * 2
    const a0 = angle
    const a1 = angle + Math.min(sweep, Math.PI * 2 - 0.0001)
    angle += sweep
    const big = a1 - a0 > Math.PI ? 1 : 0
    const at = (rad: number, a: number) => `${c + rad * Math.cos(a)},${c + rad * Math.sin(a)}`
    const mid = (a0 + a1) / 2
    const lr = (r + inner) / 2
    return (
      <g key={i} onClick={() => emit({ open: i })} style={{ cursor: 'pointer' }}>
        <title>{`${g.label}: ${g.text}`}</title>
        <path d={`M${at(r, a0)} A${r},${r} 0 ${big} 1 ${at(r, a1)} L${at(inner, a1)} A${inner},${inner} 0 ${big} 0 ${at(inner, a0)} Z`} fill={colorAt(g, i, false)} stroke="var(--ob-background)" strokeWidth={1} />
        {p.labels && sweep > 0.25 ? (
          <text x={c + lr * Math.cos(mid)} y={c + lr * Math.sin(mid) + 4} textAnchor="middle" fontSize={FONT - 1} fill="#fff">
            {g.text}
          </text>
        ) : null}
      </g>
    )
  })
  return (
    <svg width={size} height={size} role="img" aria-label={p.series}>
      {arcs}
      <text x={c} y={c - 2} textAnchor="middle" fontSize={20} fontWeight={600} fill="var(--ob-foreground)">
        {p.total}
      </text>
      <text x={c} y={c + 16} textAnchor="middle" fontSize={FONT} fill="var(--ob-muted-foreground)">
        {p.totalLabel}
      </text>
    </svg>
  )
}

function Legend({ p, column }: { p: ChartCanvasProps; column: boolean }) {
  const single = p.kind !== 'donut' && p.groups.every((g) => !g.color)
  const items = single ? [{ label: p.series, color: p.kind === 'line' ? 'var(--ob-primary, #2563eb)' : colorAt(p.groups[0]!, 0, true), text: '' }] : p.groups.map((g, i) => ({ label: g.label, color: colorAt(g, i, p.kind !== 'donut'), text: p.kind === 'donut' ? g.text : '' }))
  return (
    <div style={{ display: 'flex', flexDirection: column ? 'column' : 'row', flexWrap: 'wrap', gap: column ? 6 : '4px 14px', fontSize: FONT, color: 'var(--ob-muted-foreground)', padding: column ? '8px 0' : '0 4px 8px', maxHeight: column ? '100%' : undefined, overflowY: column ? 'auto' : undefined }}>
      {items.map((it, i) => (
        <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
          <span style={{ width: 10, height: 10, borderRadius: 3, background: it.color, flex: 'none' }} />
          <span>{it.label}</span>
          {it.text ? <span style={{ color: 'var(--ob-foreground)' }}>{it.text}</span> : null}
        </span>
      ))}
    </div>
  )
}

export function ChartView({ props, emit }: CanvasComponentProps<ChartCanvasProps, ChartMessage>) {
  const [ref, size] = useSize()
  const p = props
  const empty = !p || !p.groups.length || p.groups.every((g) => g.value === 0)
  const wide = size.width > 520
  const donutSide = p?.kind === 'donut' && p.legend && wide
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: donutSide ? 'row' : 'column', alignItems: donutSide ? 'center' : 'stretch', fontFamily: 'var(--ob-font, system-ui, sans-serif)', boxSizing: 'border-box', padding: 8, gap: 12 }}>
      {p?.legend && !empty && !donutSide ? <Legend p={p} column={false} /> : null}
      <div ref={ref} style={{ flex: 1, minHeight: 0, minWidth: 0, overflowY: p?.kind === 'bar' ? 'auto' : 'hidden', display: 'flex', justifyContent: p?.kind === 'donut' ? 'center' : 'stretch' }}>
        {empty ? (
          <div style={{ margin: 'auto', color: 'var(--ob-muted-foreground)', fontSize: 14 }}>{p?.empty ?? ''}</div>
        ) : p.kind === 'bar' ? (
          <Bars p={p} width={size.width} emit={emit} />
        ) : p.kind === 'line' ? (
          <Line p={p} width={size.width} height={size.height} emit={emit} />
        ) : p.kind === 'donut' ? (
          <Donut p={p} size={Math.min(size.width, size.height)} emit={emit} />
        ) : (
          <Columns p={p} width={size.width} height={size.height} emit={emit} />
        )}
      </div>
      {donutSide && !empty ? (
        <div style={{ width: 188, maxHeight: '100%' }}>
          <Legend p={p} column />
        </div>
      ) : null}
    </div>
  )
}
