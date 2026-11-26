import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { ChartFigure, type ChartCanvasProps, type ChartExportWords, type ChartSave } from './chart'

export type DashboardTileProps = { id: string; name: string; width: number; height: number; chart?: ChartCanvasProps; figure?: { value: string; label: string; hint: string }; empty?: string }
export type DashboardWords = { edit: string; resize: string; move: string; exporting: ChartExportWords }
export type DashboardCanvasProps = { tiles: DashboardTileProps[]; editable: boolean; words: DashboardWords }
export type DashboardMessage = { open?: { tile: string; group: number }; edit?: string; resize?: { tile: string; width: number; height: number }; move?: { tile: string; to: number }; save?: { tile: string; save: ChartSave }; height?: number }

const COLUMNS = 4
const ROW = 150
const GAP = 12
const NARROW = 560
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

function Figure({ figure }: { figure: NonNullable<DashboardTileProps['figure']> }) {
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '0 16px', gap: 4 }}>
      <div style={{ fontSize: 13, color: 'var(--ob-muted-foreground)' }}>{figure.label}</div>
      <div style={{ fontSize: 34, fontWeight: 600, color: 'var(--ob-foreground)', lineHeight: 1.1 }}>{figure.value}</div>
      <div style={{ fontSize: 12, color: 'var(--ob-muted-foreground)' }}>{figure.hint}</div>
    </div>
  )
}

type Sizing = { tile: string; width: number; height: number }

function Tile({ tile, p, narrow, column, sizing, onSize, emit }: { tile: DashboardTileProps; p: DashboardCanvasProps; narrow: boolean; column: number; sizing: Sizing | null; onSize: (s: Sizing | null) => void; emit: (m: DashboardMessage) => void }) {
  const width = sizing?.tile === tile.id ? sizing.width : tile.width
  const height = sizing?.tile === tile.id ? sizing.height : tile.height
  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const x0 = e.clientX
    const y0 = e.clientY
    const target = e.currentTarget
    target.setPointerCapture(e.pointerId)
    let last: Sizing = { tile: tile.id, width: tile.width, height: tile.height }
    const move = (ev: PointerEvent) => {
      last = { tile: tile.id, width: clamp(Math.round(tile.width + (ev.clientX - x0) / (column + GAP)), 1, COLUMNS), height: clamp(Math.round(tile.height + (ev.clientY - y0) / (ROW + GAP)), 1, 4) }
      onSize(last)
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      onSize(null)
      if (last.width !== tile.width || last.height !== tile.height) emit({ resize: last })
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
  }
  const startMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!p.editable || (e.target as HTMLElement).closest('button')) return
    const target = e.currentTarget
    target.setPointerCapture(e.pointerId)
    const up = (ev: PointerEvent) => {
      target.removeEventListener('pointerup', up)
      const over = document.elementsFromPoint(ev.clientX, ev.clientY).map((el) => (el as HTMLElement).closest<HTMLElement>('[data-tile]')).find((el) => el && el.dataset.tile !== tile.id)
      const to = over ? p.tiles.findIndex((t) => t.id === over.dataset.tile) : -1
      if (to >= 0) emit({ move: { tile: tile.id, to } })
    }
    target.addEventListener('pointerup', up)
  }
  return (
    <div data-tile={tile.id} style={{ gridColumn: narrow ? 'auto' : `span ${width}`, gridRow: `span ${height}`, position: 'relative', display: 'flex', flexDirection: 'column', border: '1px solid var(--ob-border)', borderRadius: 10, background: 'var(--ob-background)', minWidth: 0, overflow: 'hidden', outline: sizing?.tile === tile.id ? '2px solid var(--ob-primary, #2563eb)' : undefined }}>
      <div onPointerDown={startMove} title={p.editable ? p.words.move : undefined} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px 0 12px', cursor: p.editable ? 'grab' : 'default', minHeight: 24 }}>
        <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: 'var(--ob-foreground)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{tile.name}</div>
        {p.editable ? (
          <button type="button" onClick={() => emit({ edit: tile.id })} style={{ border: 'none', background: 'transparent', color: 'var(--ob-muted-foreground)', cursor: 'pointer', fontSize: 12, padding: '2px 6px', borderRadius: 6 }}>
            {p.words.edit}
          </button>
        ) : null}
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        {tile.figure ? (
          <Figure figure={tile.figure} />
        ) : tile.chart ? (
          <ChartFigure
            p={{ ...tile.chart, exporting: p.words.exporting }}
            emit={(m) => {
              if (m.save) emit({ save: { tile: tile.id, save: m.save } })
              else if (typeof m.open === 'number') emit({ open: { tile: tile.id, group: m.open } })
            }}
          />
        ) : (
          <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ob-muted-foreground)', fontSize: 13, padding: 12, textAlign: 'center' }}>{tile.empty ?? ''}</div>
        )}
      </div>
      {p.editable && !narrow ? <div role="separator" aria-label={p.words.resize} title={p.words.resize} onPointerDown={startResize} style={{ position: 'absolute', right: 0, bottom: 0, width: 16, height: 16, cursor: 'nwse-resize', background: 'linear-gradient(135deg, transparent 50%, var(--ob-border) 50%)' }} /> : null}
    </div>
  )
}

export function DashboardView({ props, emit }: CanvasComponentProps<DashboardCanvasProps, DashboardMessage>) {
  const grid = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(800)
  const [sizing, setSizing] = useState<Sizing | null>(null)
  const sent = useRef(0)
  useEffect(() => {
    const el = grid.current
    if (!el) return
    const measure = () => {
      setWidth(el.clientWidth)
      const height = Math.ceil(el.scrollHeight)
      if (height !== sent.current) {
        sent.current = height
        emit({ height })
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [emit, props?.tiles.length])
  if (!props) return null
  const narrow = width < NARROW
  const column = (width - GAP * (COLUMNS - 1)) / COLUMNS
  return (
    <div ref={grid} style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : `repeat(${COLUMNS}, minmax(0, 1fr))`, gridAutoRows: ROW, gap: GAP, padding: 2, fontFamily: 'var(--ob-font, system-ui, sans-serif)' }}>
      {props.tiles.map((tile) => (
        <Tile key={tile.id} tile={tile} p={props} narrow={narrow} column={column} sizing={sizing} onSize={setSizing} emit={emit} />
      ))}
    </div>
  )
}
