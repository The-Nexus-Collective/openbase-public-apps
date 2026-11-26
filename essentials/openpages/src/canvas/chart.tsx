import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

export type ChartBar = { label: string; value: number; text: string; color: string | null; parts?: number[]; partTexts?: string[] }
export type ChartSeries = { label: string; color: string | null }
export type ChartExportWords = { copy: string; png: string; svg: string; copied: string }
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
  colorful?: boolean
  byValue?: boolean
  stacks?: ChartSeries[]
  exporting?: ChartExportWords
}
export type ChartSave = { format: 'png' | 'svg'; data: string }
export type ChartMessage = { open?: number; save?: ChartSave }

const PALETTE = ['#2563eb', '#16a34a', '#ea580c', '#9333ea', '#db2777', '#ca8a04', '#0891b2', '#dc2626', '#4f46e5', '#65a30d']
const FONT = 12
const CHAR = 6.6
const PAD = 12

const PRIMARY = 'var(--ob-primary, #2563eb)'
const colorAt = (g: ChartBar, i: number, single: boolean, colorful = false) => (colorful ? PALETTE[i % PALETTE.length]! : (g.color ?? (single ? PRIMARY : PALETTE[i % PALETTE.length]!)))
const stackColor = (p: ChartCanvasProps, j: number) => (p.colorful ? PALETTE[j % PALETTE.length]! : (p.stacks?.[j]?.color ?? PALETTE[j % PALETTE.length]!))
const isSingle = (p: ChartCanvasProps) => !p.colorful && p.groups.every((g) => !g.color)
const stacked = (p: ChartCanvasProps) => !!p.stacks?.length && p.groups.some((g) => g.parts?.length)
const shadeOf = (p: ChartCanvasProps, v: number) => {
  if (!p.byValue) return 1
  const top = Math.max(...p.groups.map((g) => Math.abs(g.value)), 0)
  return top ? 0.3 + 0.7 * (Math.abs(v) / top) : 1
}
const partsOf = (g: ChartBar) => g.parts ?? []
const sumOf = (g: ChartBar) => partsOf(g).reduce((a, b) => a + Math.max(0, b), 0)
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
  const layered = stacked(p)
  const values = p.groups.map((g) => (layered ? sumOf(g) : g.value))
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
  const single = isSingle(p)
  const every = Math.ceil((p.groups.length * 48) / Math.max(1, w))
  return (
    <svg width={width} height={height} role="img" aria-label={p.series}>
      <Axes x={left} y={top} width={w} height={h} lo={lo} hi={hi} vertical grid={p.grid !== false} />
      <Names p={p} width={width} height={height} />
      {p.groups.map((g, i) => {
        const cx = left + slot * i + slot / 2
        const y0 = y(Math.max(0, lo))
        const y1 = y(layered ? sumOf(g) : g.value)
        let below = 0
        return (
          <g key={i} onClick={() => emit({ open: i })} style={{ cursor: 'pointer' }}>
            <title>{`${g.label}: ${g.text}`}</title>
            {layered ? (
              partsOf(g).map((v, j) => {
                const from = below
                below += Math.max(0, v)
                return v > 0 ? (
                  <rect key={j} x={cx - bar / 2} y={y(below)} width={bar} height={Math.max(1, y(from) - y(below))} fill={stackColor(p, j)}>
                    <title>{`${g.label} · ${p.stacks?.[j]?.label ?? ''}: ${g.partTexts?.[j] ?? v}`}</title>
                  </rect>
                ) : null
              })
            ) : (
              <rect x={cx - bar / 2} y={Math.min(y0, y1)} width={bar} height={Math.max(1, Math.abs(y0 - y1))} rx={3} fill={colorAt(g, i, single, p.colorful)} fillOpacity={shadeOf(p, g.value)} />
            )}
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
  const layered = stacked(p)
  const values = p.groups.map((g) => (layered ? sumOf(g) : g.value))
  const hi = niceMax(Math.max(0, ...values))
  const lo = niceMin(Math.min(0, ...values))
  const left = Math.min(width * 0.3, Math.max(48, Math.max(...p.groups.map((g) => g.label.length)) * CHAR + 12))
  const right = p.labels ? 56 : PAD
  const row = 28
  const top = 8
  const h = row * p.groups.length
  const w = width - left - right
  const x = (v: number) => left + ((v - lo) / (hi - lo)) * w
  const single = isSingle(p)
  return (
    <svg width={width} height={h + top + 28} role="img" aria-label={p.series}>
      <Axes x={left} y={top} width={w} height={h} lo={lo} hi={hi} vertical={false} grid={p.grid !== false} />
      {p.groups.map((g, i) => {
        const cy = top + row * i + row / 2
        const x0 = x(Math.max(0, lo))
        const x1 = x(layered ? sumOf(g) : g.value)
        let before = 0
        return (
          <g key={i} onClick={() => emit({ open: i })} style={{ cursor: 'pointer' }}>
            <title>{`${g.label}: ${g.text}`}</title>
            <text x={left - 8} y={cy + 4} textAnchor="end" fontSize={FONT} fill="var(--ob-muted-foreground)">
              {clip(g.label, left - 12)}
            </text>
            {layered ? (
              partsOf(g).map((v, j) => {
                const from = before
                before += Math.max(0, v)
                return v > 0 ? (
                  <rect key={j} x={x(from)} y={cy - 9} width={Math.max(1, x(before) - x(from))} height={18} fill={stackColor(p, j)}>
                    <title>{`${g.label} · ${p.stacks?.[j]?.label ?? ''}: ${g.partTexts?.[j] ?? v}`}</title>
                  </rect>
                ) : null
              })
            ) : (
              <rect x={Math.min(x0, x1)} y={cy - 9} width={Math.max(1, Math.abs(x1 - x0))} height={18} rx={3} fill={colorAt(g, i, single, p.colorful)} fillOpacity={shadeOf(p, g.value)} />
            )}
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
  const layered = stacked(p)
  const values = layered ? p.groups.flatMap(partsOf) : p.groups.map((g) => g.value)
  const hi = niceMax(Math.max(0, ...values))
  const lo = niceMin(Math.min(0, ...values))
  const left = 44
  const bottom = 40
  const top = p.labels ? 20 : 8
  const w = width - left - PAD * 2
  const h = height - bottom - top
  const step = p.groups.length > 1 ? w / (p.groups.length - 1) : 0
  const xAt = (i: number) => left + PAD + (p.groups.length > 1 ? step * i : w / 2)
  const yAt = (v: number) => top + h - ((v - lo) / (hi - lo)) * h
  const pts = p.groups.map((g, i) => ({ x: xAt(i), y: yAt(g.value) }))
  const draw = (list: { x: number; y: number }[]) => (p.smooth ? smoothPath(list) : list.map((pt, i) => `${i ? 'L' : 'M'}${pt.x},${pt.y}`).join(' '))
  const path = draw(pts)
  const series = layered ? (p.stacks ?? []).map((_, j) => p.groups.map((g, i) => ({ x: xAt(i), y: yAt(partsOf(g)[j] ?? 0) }))) : []
  const base = top + h - ((Math.max(0, lo) - lo) / (hi - lo)) * h
  const every = Math.ceil((p.groups.length * 56) / Math.max(1, w))
  const stroke = p.colorful ? PALETTE[0]! : PRIMARY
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
      {!layered && pts.length > 1 ? <path d={`${path} L${pts.at(-1)!.x},${base} L${pts[0]!.x},${base} Z`} fill={p.gradient ? 'url(#chart-area)' : stroke} opacity={p.gradient ? 1 : 0.08} /> : null}
      {layered ? series.map((list, j) => <path key={j} d={draw(list)} fill="none" stroke={stackColor(p, j)} strokeWidth={2} />) : <path d={path} fill="none" stroke={stroke} strokeWidth={2} />}
      {p.groups.map((g, i) => (
        <g key={i} onClick={() => emit({ open: i })} style={{ cursor: 'pointer' }}>
          <title>{`${g.label}: ${g.text}`}</title>
          {layered ? series.map((list, j) => <circle key={j} cx={list[i]!.x} cy={list[i]!.y} r={p.groups.length > 60 ? 2 : 3} fill={stackColor(p, j)} />) : <circle cx={pts[i]!.x} cy={pts[i]!.y} r={p.groups.length > 60 ? 2 : 4} fill={p.colorful ? stroke : (g.color ?? stroke)} fillOpacity={shadeOf(p, g.value)} />}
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
        <path d={`M${at(r, a0)} A${r},${r} 0 ${big} 1 ${at(r, a1)} L${at(inner, a1)} A${inner},${inner} 0 ${big} 0 ${at(inner, a0)} Z`} fill={colorAt(g, i, false, p.colorful)} fillOpacity={shadeOf(p, g.value)} stroke="var(--ob-background)" strokeWidth={1} />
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

function legendItems(p: ChartCanvasProps): { label: string; color: string; text: string }[] {
  if (p.kind !== 'donut' && stacked(p)) return (p.stacks ?? []).map((s, j) => ({ label: s.label, color: stackColor(p, j), text: '' }))
  if (p.kind === 'line' && (isSingle(p) || p.colorful)) return [{ label: p.series, color: p.colorful ? PALETTE[0]! : PRIMARY, text: '' }]
  if (p.kind !== 'donut' && isSingle(p)) return [{ label: p.series, color: colorAt(p.groups[0]!, 0, true), text: '' }]
  return p.groups.map((g, i) => ({ label: g.label, color: colorAt(g, i, p.kind !== 'donut', p.colorful), text: p.kind === 'donut' ? g.text : '' }))
}

function Legend({ p, column }: { p: ChartCanvasProps; column: boolean }) {
  const items = legendItems(p)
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

const SVG_NS = 'http://www.w3.org/2000/svg'
const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function resolved(svg: SVGSVGElement, color: string): string {
  if (!color.includes('var(')) return color
  const probe = document.createElementNS(SVG_NS, 'rect')
  probe.setAttribute('fill', color)
  svg.appendChild(probe)
  const v = getComputedStyle(probe).fill
  probe.remove()
  return v || '#2563eb'
}

export type FlatSvg = { text: string; width: number; height: number }

export function flatSvg(svg: SVGSVGElement, p: ChartCanvasProps, title?: string): FlatSvg {
  const copy = svg.cloneNode(true) as SVGSVGElement
  const from = [svg, ...svg.querySelectorAll('*')]
  const to = [copy, ...copy.querySelectorAll('*')]
  from.forEach((el, i) => {
    const style = getComputedStyle(el)
    for (const name of ['fill', 'stroke']) {
      if (el.getAttribute(name)?.includes('var(')) to[i]!.setAttribute(name, style.getPropertyValue(name))
    }
    if (el.tagName.toLowerCase() === 'text') to[i]!.setAttribute('font-family', style.fontFamily)
  })
  const width = Number(svg.getAttribute('width')) || svg.clientWidth
  const height = Number(svg.getAttribute('height')) || svg.clientHeight
  const muted = resolved(svg, 'var(--ob-muted-foreground)')
  const items = p.legend ? legendItems(p) : []
  const top = title ? 24 : 0
  const legend = items.map((it, i) => `<g transform="translate(${8 + (i % 4) * Math.floor(width / 4)},${top + 6 + Math.floor(i / 4) * 18})"><rect width="10" height="10" rx="3" fill="${resolved(svg, it.color)}"/><text x="16" y="9" font-size="${FONT}" font-family="system-ui, sans-serif" fill="${muted}">${escapeXml(it.label)}</text></g>`).join('')
  const shift = top + (items.length ? Math.ceil(items.length / 4) * 18 + 8 : 0)
  const heading = title ? `<text x="8" y="18" font-size="14" font-weight="600" font-family="system-ui, sans-serif" fill="${resolved(svg, 'var(--ob-foreground)')}">${escapeXml(title)}</text>` : ''
  const background = getComputedStyle(document.body).backgroundColor || '#ffffff'
  const inner = new XMLSerializer().serializeToString(copy).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
  const total = height + shift
  return { text: `<svg xmlns="${SVG_NS}" width="${width}" height="${total}" viewBox="0 0 ${width} ${total}"><rect width="100%" height="100%" fill="${background}"/>${heading}${legend}<g transform="translate(0,${shift})">${inner}</g></svg>`, width, height: total }
}

export async function pngOf(svg: FlatSvg): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg.text], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    await new Promise<void>((ok, fail) => {
      img.onload = () => ok()
      img.onerror = () => fail(new Error('image'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = svg.width * 2
    canvas.height = svg.height * 2
    const g = canvas.getContext('2d')
    if (!g) throw new Error('canvas')
    g.scale(2, 2)
    g.drawImage(img, 0, 0)
    return await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('png'))), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}

const base64Of = (bytes: Uint8Array) => {
  let out = ''
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(out)
}

export async function savedChart(svg: FlatSvg, format: 'png' | 'svg'): Promise<ChartSave> {
  const bytes = format === 'svg' ? new TextEncoder().encode(svg.text) : new Uint8Array(await (await pngOf(svg)).arrayBuffer())
  return { format, data: base64Of(bytes) }
}

export function copyChart(svg: FlatSvg): Promise<void> {
  if (typeof ClipboardItem === 'undefined') return Promise.reject(new Error('clipboard'))
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': pngOf(svg) })])
}

const TOOL = { border: '1px solid var(--ob-border)', background: 'var(--ob-background)', color: 'var(--ob-foreground)', borderRadius: 6, fontSize: FONT, padding: '2px 8px', cursor: 'pointer' } as const

export function ChartTools({ words, svgOf, onSave }: { words: ChartExportWords; svgOf: () => FlatSvg | null; onSave: (save: ChartSave) => void }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    const svg = svgOf()
    if (!svg) return
    void copyChart(svg)
      .then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      })
      .catch(() => null)
  }
  const save = (format: 'png' | 'svg') => {
    const svg = svgOf()
    if (svg) void savedChart(svg, format).then(onSave).catch(() => null)
  }
  return (
    <div style={{ position: 'absolute', top: 4, right: 4, display: 'flex', gap: 4, zIndex: 1 }}>
      <button type="button" style={TOOL} onClick={copy}>
        {copied ? words.copied : words.copy}
      </button>
      <button type="button" style={TOOL} onClick={() => save('png')}>
        {words.png}
      </button>
      <button type="button" style={TOOL} onClick={() => save('svg')}>
        {words.svg}
      </button>
    </div>
  )
}

export function ChartFigure({ p, emit, tools = true }: { p: ChartCanvasProps | undefined; emit: (m: ChartMessage) => void; tools?: boolean }) {
  const [ref, size] = useSize()
  const root = useRef<HTMLDivElement | null>(null)
  const [hover, setHover] = useState(false)
  const empty = !p || !p.groups.length || p.groups.every((g) => g.value === 0)
  const wide = size.width > 520
  const donutSide = p?.kind === 'donut' && p.legend && wide
  const svgOf = () => {
    const svg = root.current?.querySelector('svg')
    return svg && p ? flatSvg(svg, p) : null
  }
  return (
    <div ref={root} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={{ position: 'relative', height: '100%', display: 'flex', flexDirection: donutSide ? 'row' : 'column', alignItems: donutSide ? 'center' : 'stretch', fontFamily: 'var(--ob-font, system-ui, sans-serif)', boxSizing: 'border-box', padding: 8, gap: 12 }}>
      {tools && p?.exporting && !empty && hover ? <ChartTools words={p.exporting} svgOf={svgOf} onSave={(save) => emit({ save })} /> : null}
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

export function ChartView({ props, emit }: CanvasComponentProps<ChartCanvasProps, ChartMessage>) {
  return <ChartFigure p={props} emit={emit} />
}
