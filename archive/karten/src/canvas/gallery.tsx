import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { EDGE_RADIUS, FORMATS, layoutFrames, type EdgeId, type FormatId, type PhotoLayoutId } from '../../shared/catalog'

export type GalleryKind = 'style' | 'composition' | 'format' | 'layout' | 'edges'

export type GalleryProps = {
  kind: GalleryKind
  items: { id: string; label: string; hint?: string }[]
  value: string | null
  /** Layouts and compositions follow the card's orientation. */
  landscape?: boolean
  columns?: number
}

export type GalleryMessage = { type: 'pick'; id: string }

const images = import.meta.glob<string>('./assets/**/*.webp', { eager: true, query: '?url', import: 'default' })
const asset = (path: string) => images[`./assets/${path}.webp`] ?? null

const ACCENT = '#b85338'

function Thumb({ kind, id, landscape }: { kind: GalleryKind; id: string; landscape: boolean }) {
  if (kind === 'style' || kind === 'composition') {
    const src = kind === 'style' ? asset(`styles/${id}`) : asset(`compositions/${id}${landscape ? '-landscape' : ''}`)
    return src ? <img src={src} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} /> : null
  }
  if (kind === 'format') {
    const f = FORMATS[id as FormatId]
    const scale = 64 / Math.max(f.widthMm, f.heightMm)
    return (
      <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ width: f.widthMm * scale, height: f.heightMm * scale, background: '#fffdf6', border: '1.5px solid #cbbfae', borderRadius: 3, boxShadow: '0 4px 10px rgba(60,40,20,0.12)' }} />
      </div>
    )
  }
  if (kind === 'edges') {
    const r = EDGE_RADIUS[id as EdgeId] * 64
    return (
      <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ width: 52, height: 72, background: 'linear-gradient(160deg,#f2d7b5,#c9876a)', borderRadius: r, boxShadow: '0 4px 10px rgba(60,40,20,0.15)' }} />
      </div>
    )
  }
  const frames = layoutFrames(id as PhotoLayoutId, landscape)
  const w = landscape ? 92 : 64
  const h = landscape ? 64 : 92
  return (
    <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
        <rect x="0.5" y="0.5" width={w - 1} height={h - 1} rx="3" fill="#fffdf6" stroke="#cbbfae" />
        {frames.map((f, i) => (
          <rect key={i} x={f.x * w} y={f.y * h} width={f.w * w} height={f.h * h} rx={f.radius * Math.min(f.w * w, f.h * h)} fill="#d9c8b4" transform={`rotate(${f.rotation} ${(f.x + f.w / 2) * w} ${(f.y + f.h / 2) * h})`} />
        ))}
      </svg>
    </div>
  )
}

/** Choices shown as pictures: the styles and compositions as painted examples, formats and layouts to scale. */
export function GalleryCanvas({ props, emit }: CanvasComponentProps<GalleryProps, GalleryMessage>) {
  if (!props) return null
  const landscape = !!props.landscape
  const pictured = props.kind === 'style' || props.kind === 'composition'
  const min = pictured ? 132 : 112
  return (
    <div role="listbox" aria-label={props.kind} style={{ display: 'grid', gridTemplateColumns: `repeat(${props.columns ? props.columns : 'auto-fill'}, minmax(${min}px, 1fr))`, gap: 10, padding: 4, boxSizing: 'border-box' }}>
      {props.items.map((item) => {
        const on = item.id === props.value
        return (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={on}
            onClick={() => emit({ type: 'pick', id: item.id })}
            style={{
              all: 'unset',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              borderRadius: 12,
              overflow: 'hidden',
              background: on ? '#fff7ef' : '#ffffff',
              boxShadow: on ? `0 0 0 2px ${ACCENT}, 0 6px 16px rgba(184,83,56,0.18)` : '0 0 0 1px rgba(60,45,30,0.14)',
              transition: 'box-shadow 160ms ease, transform 160ms ease',
            }}
          >
            <div style={{ height: pictured ? (landscape && props.kind === 'composition' ? 84 : 112) : 96, background: pictured ? '#efe7da' : '#f7f2ea' }}>
              <Thumb kind={props.kind} id={item.id} landscape={landscape} />
            </div>
            <div style={{ padding: '8px 10px 10px' }}>
              <div style={{ font: '600 13px system-ui, sans-serif', color: '#2b2118' }}>{item.label}</div>
              {item.hint ? <div style={{ font: '400 11.5px system-ui, sans-serif', color: '#7a6a58', marginTop: 2 }}>{item.hint}</div> : null}
            </div>
          </button>
        )
      })}
    </div>
  )
}
