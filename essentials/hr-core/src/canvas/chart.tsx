import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { pictureAccounts, type ChartCard } from '../../shared/org-tree'

/** What the org chart page sends: the cards to draw, what to highlight and the words in the person's language. */
export type ChartProps = {
  cards: ChartCard[]
  /** Cards that match the search or a filter; the others are dimmed while any match. */
  highlight: string[]
  /** The card shown in the spotlight. */
  focus: string | null
  show: { jobTitle: boolean; team: boolean; location: boolean }
  names: { teams: Record<string, string>; locations: Record<string, string> }
  labels: { open: string; placeholder: string; members: string; zoomIn: string; zoomOut: string; fit: string; relationship: Record<string, string> }
  /** Changes when the page asks for a picture of the chart. */
  exportRequest: number
}

export type ChartMessage = { type: 'select'; id: string } | { type: 'export'; png: string } | { type: 'exportFailed' }

const W = 232
const H = 76
const GAP_X = 24
const GAP_Y = 56
const STACK_GAP = 12
const INDENT = 28
const PAD = 40
/** More leaves than this under one card stand in a column instead of a row, so a team of twenty does not run off the page. */
const STACK_FROM = 4

type Box = { card: ChartCard; x: number; y: number; children: Box[]; stacked: boolean }

const stacks = (c: ChartCard) => c.children.length > STACK_FROM && c.children.every((x) => !x.children.length)

function widthOf(c: ChartCard, memo: Map<string, number>): number {
  const known = memo.get(c.id)
  if (known !== undefined) return known
  const w = !c.children.length ? W : stacks(c) ? W + INDENT : Math.max(W, c.children.reduce((sum, x) => sum + widthOf(x, memo), 0) + GAP_X * (c.children.length - 1))
  memo.set(c.id, w)
  return w
}

/** A tidy tree: each card centred over its children, leaves of a large team stacked in a column below it. */
function layout(cards: readonly ChartCard[]): { boxes: Box[]; width: number; height: number } {
  const memo = new Map<string, number>()
  let bottom = 0
  const place = (c: ChartCard, left: number, top: number): Box => {
    const width = widthOf(c, memo)
    const x = stacks(c) ? left : left + width / 2 - W / 2
    bottom = Math.max(bottom, top + H)
    if (stacks(c)) {
      const children = c.children.map((child, i) => {
        const y = top + H + GAP_Y / 2 + i * (H + STACK_GAP)
        bottom = Math.max(bottom, y + H)
        return { card: child, x: x + INDENT, y, children: [], stacked: false }
      })
      return { card: c, x, y: top, children, stacked: true }
    }
    const inner = c.children.reduce((sum, child) => sum + widthOf(child, memo), 0) + GAP_X * Math.max(0, c.children.length - 1)
    let at = left + (width - inner) / 2
    const children = c.children.map((child) => {
      const box = place(child, at, top + H + GAP_Y)
      at += widthOf(child, memo) + GAP_X
      return box
    })
    return { card: c, x, y: top, children, stacked: false }
  }
  let left = PAD
  const boxes = cards.map((c) => {
    const box = place(c, left, PAD)
    left += widthOf(c, memo) + GAP_X * 2
    return box
  })
  return { boxes, width: left - GAP_X * 2 + PAD, height: bottom + PAD }
}

const flat = (boxes: readonly Box[]): Box[] => boxes.flatMap((b) => [b, ...flat(b.children)])

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')).toUpperCase()
}

/** Each account's picture as a round PNG data URL, so it also shows in the exported picture of the chart; null without one. */
const pictures = new Map<string, Promise<string | null>>()
const PICTURE_PX = 96

async function roundPicture(blob: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = PICTURE_PX
  canvas.height = PICTURE_PX
  const g = canvas.getContext('2d')
  if (!g) return null
  g.beginPath()
  g.arc(PICTURE_PX / 2, PICTURE_PX / 2, PICTURE_PX / 2, 0, Math.PI * 2)
  g.clip()
  const side = Math.min(bitmap.width, bitmap.height)
  g.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, PICTURE_PX, PICTURE_PX)
  bitmap.close()
  return canvas.toDataURL('image/png')
}

/** Pictures of the accounts on the chart as they arrive; cards draw initials until then and for anyone without one. */
function usePictures(accounts: readonly string[], read: ((memberId: string) => Promise<Blob | null>) | undefined): Record<string, string> {
  const [shown, setShown] = useState<Record<string, string>>({})
  const key = [...accounts].sort().join(',')
  useEffect(() => {
    let live = true
    if (!read) return
    for (const account of key ? key.split(',') : []) {
      let picture = pictures.get(account)
      if (!picture) {
        picture = read(account).then((blob) => (blob ? roundPicture(blob) : null)).catch(() => null)
        pictures.set(account, picture)
      }
      void picture.then((url) => {
        if (live && url) setShown((now) => (now[account] === url ? now : { ...now, [account]: url }))
      })
    }
    return () => {
      live = false
    }
  }, [key])
  return shown
}

const HUES = [210, 160, 30, 280, 340, 190, 100, 250]
function hueOf(id: string): number {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return HUES[h % HUES.length]!
}

/** Cuts text that would run past the card; SVG text does not wrap. */
function fit(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

function Connectors({ box }: { box: Box }) {
  if (!box.children.length) return null
  const fromX = box.stacked ? box.x + INDENT / 2 : box.x + W / 2
  const fromY = box.y + H
  if (box.stacked) {
    const last = box.children[box.children.length - 1]!
    return (
      <g>
        <path d={`M${fromX},${fromY} V${last.y + H / 2}`} />
        {box.children.map((c) => (
          <path key={c.card.id} d={`M${fromX},${c.y + H / 2} H${c.x}`} />
        ))}
      </g>
    )
  }
  const mid = fromY + GAP_Y / 2
  const xs = box.children.map((c) => c.x + W / 2)
  return (
    <g>
      <path d={`M${fromX},${fromY} V${mid}`} />
      {/* The bar spans the children and the parent, so a single child off its parent's centre is still joined. */}
      <path d={`M${Math.min(fromX, ...xs)},${mid} H${Math.max(fromX, ...xs)}`} />
      {box.children.map((c) => (
        <path key={c.card.id} d={`M${c.x + W / 2},${mid} V${c.y}`} />
      ))}
    </g>
  )
}

function Card({ box, props, picture, dim, lit, onSelect }: { box: Box; props: ChartProps; picture: string | null; dim: boolean; lit: boolean; onSelect: (id: string) => void }) {
  const c = box.card
  const { show, names, labels } = props
  const placeholder = c.kind === 'open' || c.kind === 'placeholder'
  const lines =
    c.kind === 'team'
      ? [c.jobTitle ?? '', labels.members.replace('{n}', String(c.members))]
      : placeholder
        ? [c.kind === 'open' ? labels.open : labels.placeholder, c.jobTitle ?? '']
        : [
            [show.jobTitle ? c.jobTitle : null, c.relationship && c.relationship !== 'employee' ? labels.relationship[c.relationship] : null].filter(Boolean).join(' · '),
            [show.team && c.team ? names.teams[c.team] : null, show.location && c.location ? names.locations[c.location] : null].filter(Boolean).join(' · '),
          ]
  const hue = hueOf(c.person ?? c.id)
  return (
    <g transform={`translate(${box.x},${box.y})`} opacity={dim ? 0.3 : 1} style={{ cursor: 'pointer' }} onClick={() => onSelect(c.id)} role="button" aria-label={c.title}>
      <rect
        width={W}
        height={H}
        rx={10}
        fill={placeholder ? 'var(--ob-muted)' : 'var(--ob-background)'}
        stroke={lit || props.focus === c.id ? 'var(--ob-primary)' : 'var(--ob-border)'}
        strokeWidth={lit || props.focus === c.id ? 2.5 : 1}
        strokeDasharray={placeholder ? '6 4' : undefined}
      />
      {c.kind === 'team' ? (
        <rect x={0} y={0} width={6} height={H} rx={3} fill={`hsl(${hue} 60% 50%)`} />
      ) : picture ? (
        <image href={picture} x={12} y={H / 2 - 18} width={36} height={36} />
      ) : (
        <g>
          <circle cx={30} cy={H / 2} r={18} fill={placeholder ? 'var(--ob-border)' : `hsl(${hue} 55% 88%)`} />
          <text x={30} y={H / 2 + 5} textAnchor="middle" fontSize={13} fontWeight={600} fill={placeholder ? 'var(--ob-muted-foreground)' : `hsl(${hue} 50% 30%)`}>
            {placeholder ? '+' : initials(c.title)}
          </text>
        </g>
      )}
      <text x={c.kind === 'team' ? 18 : 58} y={24} fontSize={14} fontWeight={600} fill="var(--ob-foreground)">
        {fit(c.title, c.kind === 'team' ? 28 : 24)}
      </text>
      {lines.map((l, i) =>
        l ? (
          <text key={i} x={c.kind === 'team' ? 18 : 58} y={44 + i * 18} fontSize={12} fill="var(--ob-muted-foreground)">
            {fit(l, c.kind === 'team' ? 32 : 28)}
          </text>
        ) : null,
      )}
    </g>
  )
}

/** Turns the chart's SVG into a PNG data URL, with the theme's colours written in so the picture stands on its own. */
async function pictureOf(svg: SVGSVGElement, width: number, height: number): Promise<string> {
  const style = getComputedStyle(document.documentElement)
  const text = new XMLSerializer().serializeToString(svg).replace(/var\((--ob-[a-z-]+)\)/g, (_m, name: string) => style.getPropertyValue(name).trim() || '#888')
  const font = style.getPropertyValue('--ob-font').trim() || 'system-ui, sans-serif'
  const standalone = text.replace('<svg ', `<svg style="font-family:${font.replace(/"/g, "'")}" `)
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(standalone)}`
  await img.decode()
  // Browsers refuse canvases past about 16,000 pixels a side; very large charts come out at a smaller scale.
  const scale = Math.min(2, 16000 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const g = canvas.getContext('2d')
  if (!g) throw new Error('no 2d context')
  g.fillStyle = style.getPropertyValue('--ob-background').trim() || '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}

/** The org chart: cards with connecting lines, dragged to move, zoomed with the wheel or the buttons. */
export function OrgChart({ props, emit, readMemberPicture }: CanvasComponentProps<ChartProps, ChartMessage>) {
  const cards = props?.cards ?? []
  const { boxes, width, height } = useMemo(() => layout(cards), [cards])
  const accounts = useMemo(() => pictureAccounts(cards), [cards])
  const faces = usePictures(accounts, readMemberPicture)
  const all = useMemo(() => flat(boxes), [boxes])
  const host = useRef<HTMLDivElement>(null)
  const full = useRef<SVGSVGElement>(null)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null)

  const fitAll = () => {
    const el = host.current
    if (!el || !width || !height) return
    const k = Math.min(1, el.clientWidth / width, el.clientHeight / height)
    setView({ k, x: (el.clientWidth - width * k) / 2, y: Math.max(0, (el.clientHeight - height * k) / 2) })
  }
  // A new set of cards (another view, a spotlight) fits the window again.
  useEffect(fitAll, [width, height])

  const exported = useRef(props?.exportRequest ?? 0)
  useEffect(() => {
    const n = props?.exportRequest ?? 0
    if (n === exported.current || !full.current) return
    exported.current = n
    pictureOf(full.current, width, height).then(
      (png) => emit({ type: 'export', png }),
      () => emit({ type: 'exportFailed' }),
    )
  }, [props?.exportRequest])

  if (!props) return null
  const lit = new Set(props.highlight)
  const zoom = (factor: number, cx?: number, cy?: number) =>
    setView((v) => {
      const k = Math.min(2.5, Math.max(0.15, v.k * factor))
      const el = host.current
      const px = cx ?? (el ? el.clientWidth / 2 : 0)
      const py = cy ?? (el ? el.clientHeight / 2 : 0)
      return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k }
    })
  const onWheel = (e: ReactWheelEvent) => {
    const r = host.current?.getBoundingClientRect()
    zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, r ? e.clientX - r.left : undefined, r ? e.clientY - r.top : undefined)
  }
  const onDown = (e: ReactPointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }
  }
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) d.moved = true
    if (d.moved) setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }))
  }
  const onUp = () => {
    setTimeout(() => (drag.current = null), 0)
  }
  const select = (id: string) => {
    if (!drag.current?.moved) emit({ type: 'select', id })
  }
  const button = { border: '1px solid var(--ob-border)', background: 'var(--ob-background)', color: 'var(--ob-foreground)', borderRadius: 8, width: 34, height: 34, fontSize: 16, cursor: 'pointer' } as const
  const drawing = (
    <>
      <g fill="none" stroke="var(--ob-border)" strokeWidth={1.5}>
        {all.map((b) => (
          <Connectors key={b.card.id} box={b} />
        ))}
      </g>
      {all.map((b) => (
        <Card key={b.card.id} box={b} props={props} picture={b.card.kind === 'person' && b.card.account ? (faces[b.card.account] ?? null) : null} dim={lit.size > 0 && !lit.has(b.card.id)} lit={lit.has(b.card.id)} onSelect={select} />
      ))}
    </>
  )
  return (
    <div
      ref={host}
      style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', touchAction: 'none', userSelect: 'none' }}
      onWheel={onWheel}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerLeave={onUp}
    >
      <svg width="100%" height="100%" style={{ display: 'block' }}>
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>{drawing}</g>
      </svg>
      {/* The whole chart at its own size, unseen, for the picture. */}
      <svg ref={full} xmlns="http://www.w3.org/2000/svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ position: 'absolute', left: -100000, top: 0 }} aria-hidden="true">
        {drawing}
      </svg>
      <div style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', gap: 6 }}>
        <button type="button" style={button} aria-label={props.labels.zoomOut} title={props.labels.zoomOut} onClick={() => zoom(1 / 1.25)}>
          −
        </button>
        <button type="button" style={button} aria-label={props.labels.fit} title={props.labels.fit} onClick={fitAll}>
          ⤢
        </button>
        <button type="button" style={button} aria-label={props.labels.zoomIn} title={props.labels.zoomIn} onClick={() => zoom(1.25)}>
          +
        </button>
      </div>
    </div>
  )
}
