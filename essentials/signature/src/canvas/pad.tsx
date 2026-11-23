import { useEffect, useRef, useState } from 'react'
import type { FieldValue } from '../../shared/types'
import type { PublicStrings } from '../../shared/strings'

const W = 600
const H = 200
export const HAND = '"Segoe Script", "Bradley Hand", "Snell Roundhand", "Brush Script MT", cursive'

const button = (primary: boolean): React.CSSProperties => ({
  font: '500 14px var(--ob-font, system-ui)',
  padding: '8px 14px',
  borderRadius: 8,
  border: primary ? '1px solid transparent' : '1px solid var(--ob-border, #ddd)',
  background: primary ? 'var(--ob-primary, #7c3aed)' : 'var(--ob-background, #fff)',
  color: primary ? 'var(--ob-primary-foreground, #fff)' : 'var(--ob-foreground, #111)',
  cursor: 'pointer',
})

/** Draw or type a signature; drawings are kept as an SVG path in a box of 600 × 200. */
export function SignaturePad({ kind, name, strings, onApply, onCancel }: { kind: 'signature' | 'initials'; name: string; strings: PublicStrings['pad']; onApply: (v: FieldValue) => void; onCancel: () => void }) {
  const [mode, setMode] = useState<'draw' | 'type'>('draw')
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0]!.toUpperCase())
    .join('')
  const [typed, setTyped] = useState(kind === 'initials' ? initials : name)
  const [strokes, setStrokes] = useState<Array<Array<[number, number]>>>([])
  const drawing = useRef<Array<[number, number]> | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    el.width = W * ratio
    el.height = H * ratio
    const c = el.getContext('2d')!
    c.setTransform(ratio, 0, 0, ratio, 0, 0)
    c.clearRect(0, 0, W, H)
    c.strokeStyle = '#1e3a8a'
    c.lineWidth = 2.5
    c.lineCap = 'round'
    c.lineJoin = 'round'
    for (const s of strokes) {
      c.beginPath()
      s.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
      if (s.length === 1) c.lineTo(s[0]![0] + 0.5, s[0]![1] + 0.5)
      c.stroke()
    }
  }, [strokes, mode])

  const point = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect()
    return [Math.round(((e.clientX - r.left) / r.width) * W * 10) / 10, Math.round(((e.clientY - r.top) / r.height) * H * 10) / 10]
  }

  const apply = () => {
    if (mode === 'type') {
      if (typed.trim()) onApply({ text: typed.trim().slice(0, 100) })
      return
    }
    const d = strokes
      .filter((s) => s.length)
      .map((s) => (s.length === 1 ? [s[0]!, [s[0]![0] + 0.5, s[0]![1] + 0.5] as [number, number]] : s))
      .map((s) => s.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' '))
      .join(' ')
    if (d) onApply({ drawing: { d: d.slice(0, 40_000), w: W, h: H } })
  }

  const empty = mode === 'draw' ? !strokes.length : !typed.trim()
  return (
    <div role="dialog" aria-modal="true" aria-label={kind === 'initials' ? strings.initials : strings.signature} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', display: 'grid', placeItems: 'center', zIndex: 10, padding: 12 }} onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div style={{ background: 'var(--ob-background, #fff)', color: 'var(--ob-foreground, #111)', borderRadius: 12, padding: 16, width: 'min(640px, 100%)', boxShadow: '0 12px 40px rgba(0,0,0,.25)', font: '14px var(--ob-font, system-ui)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <strong style={{ flex: 1, fontSize: 16 }}>{kind === 'initials' ? strings.initials : strings.signature}</strong>
          {(['draw', 'type'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)} aria-pressed={mode === m} style={{ ...button(false), background: mode === m ? 'var(--ob-muted, #f1f1f4)' : 'transparent' }}>
              {m === 'draw' ? strings.draw : strings.type}
            </button>
          ))}
        </div>
        {mode === 'draw' ? (
          <canvas
            ref={canvas}
            style={{ width: '100%', aspectRatio: `${W} / ${H}`, background: '#fff', border: '1px dashed var(--ob-border, #ccc)', borderRadius: 8, touchAction: 'none', cursor: 'crosshair', display: 'block' }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              const stroke = [point(e)]
              drawing.current = stroke
              setStrokes((s) => [...s, stroke])
            }}
            onPointerMove={(e) => {
              if (!drawing.current) return
              const p = point(e)
              const last = drawing.current[drawing.current.length - 1]!
              if (Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) < 1.5) return
              drawing.current.push(p)
              const stroke = [...drawing.current]
              setStrokes((s) => [...s.slice(0, -1), stroke])
            }}
            onPointerUp={() => (drawing.current = null)}
            onPointerCancel={() => (drawing.current = null)}
          />
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={strings.placeholder} maxLength={100} autoFocus style={{ font: '16px var(--ob-font, system-ui)', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--ob-border, #ccc)', background: 'var(--ob-background, #fff)', color: 'inherit' }} />
            <div style={{ height: 120, display: 'grid', placeItems: 'center', background: '#fff', border: '1px dashed var(--ob-border, #ccc)', borderRadius: 8, color: '#1e3a8a', font: `42px ${HAND}`, overflow: 'hidden', whiteSpace: 'nowrap' }}>{typed}</div>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          {mode === 'draw' ? (
            <button type="button" style={button(false)} onClick={() => setStrokes([])} disabled={!strokes.length}>
              {strings.clear}
            </button>
          ) : null}
          <span style={{ flex: 1 }} />
          <button type="button" style={button(false)} onClick={onCancel}>
            {strings.cancel}
          </button>
          <button type="button" style={{ ...button(true), opacity: empty ? 0.5 : 1 }} disabled={empty} onClick={apply}>
            {strings.apply}
          </button>
        </div>
      </div>
    </div>
  )
}

/** A drawn or typed signature as it will look on the page. */
export function SignaturePreview({ value }: { value: FieldValue }) {
  if (value.drawing) {
    return (
      <svg viewBox={`0 0 ${value.drawing.w} ${value.drawing.h}`} preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height: '100%' }}>
        <path d={value.drawing.d} fill="none" stroke="#1e3a8a" strokeWidth={Math.max(2, value.drawing.w / 200)} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 300 60" preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height: '100%' }}>
      <text x="150" y="42" textAnchor="middle" fill="#1e3a8a" style={{ font: `36px ${HAND}` }}>
        {value.text}
      </text>
    </svg>
  )
}
