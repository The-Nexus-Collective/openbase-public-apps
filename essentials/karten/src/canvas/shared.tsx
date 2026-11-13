import { useEffect, useRef, useState } from 'react'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { FORMATS, SCENE_COLORS } from '../../shared/catalog'
import type { CardFace } from '../../shared/face'
import { drawBack, edgeRadius, type Picture } from './draw'
import { loadFonts } from './fonts'

export type SharedCanvasProps = {
  front: string
  logo: string | null
  face: CardFace & { message: string }
  /** The recipient's name, on the envelope. */
  name: string | null
  labels: { eyebrow: string; title: string; open: string; openHint: string; loading: string; madeForYou: string; turn: string; front: string; back: string; rotate: string; from: string; to: string }
}

function useImage(src: string | null): Picture | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  useEffect(() => {
    if (!src) return
    const el = new Image()
    el.onload = () => setImg(el)
    el.src = src
  }, [src])
  return img
}

function Envelope({ seal }: { seal: string }) {
  return (
    <svg viewBox="0 0 340 235" fill="none" aria-hidden="true" style={{ width: '100%', display: 'block', filter: 'drop-shadow(0 18px 24px rgba(40,25,10,0.22))' }}>
      <rect x="10" y="12" width="320" height="210" rx="8" fill="#fffdf6" stroke="#dddccd" />
      <path d="M12 216 L143 107 Q170 88 197 107 L328 216" fill="#f1eee1" stroke="#dddccd" />
      <path d="M11 17 L153 130 Q170 144 187 130 L329 17" fill="#fbf8ed" stroke="#dddccd" />
      <circle cx="170" cy="132" r="25" fill={seal} />
      <path
        d="M170 142V121 M170 130Q157 115 162 113Q172 112 170 126 M170 130Q183 115 178 113Q168 112 170 126 M170 139Q155 134 160 130Q168 130 170 139 M170 139Q185 134 180 130Q172 130 170 139"
        stroke="#fff7e7"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  )
}

function BackSide({ face, logo, width, height }: { face: SharedCanvasProps['face']; logo: Picture | null; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const [fonts, setFonts] = useState(0)
  useEffect(() => {
    void loadFonts().then(() => setFonts(1))
  }, [])
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !width) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const ctx = canvas.getContext('2d')
    if (ctx) drawBack(ctx, canvas.width, canvas.height, { format: face.format, back: face.back, message: face.message, signature: face.signature ?? '', address: null }, logo)
  }, [face, logo, width, height, fonts])
  return <canvas ref={ref} role="img" aria-label={[face.message, face.signature].filter(Boolean).join('\n')} style={{ width: '100%', height: '100%', display: 'block' }} />
}

/** A card for whoever has the link: it arrives in an envelope, opens with a tap and turns over to show the back. */
export function SharedCanvas({ props }: CanvasComponentProps<SharedCanvasProps>) {
  const [opened, setOpened] = useState(false)
  const [turned, setTurned] = useState(false)
  const [tilt, setTilt] = useState<[number, number]>([0, 0])
  const [size, setSize] = useState<[number, number]>([0, 0])
  const box = useRef<HTMLDivElement | null>(null)
  const envelope = useRef<HTMLButtonElement | null>(null)
  const front = useImage(props?.front ?? null)
  const logo = useImage(props?.logo ?? null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const update = () => setSize([el.clientWidth, el.clientHeight])
    const observer = new ResizeObserver(update)
    observer.observe(el)
    update()
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (opened || !front || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const a = envelope.current?.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-6px)', offset: 0.35 }, { transform: 'translateY(0)', offset: 0.7 }, { transform: 'translateY(0)' }], { duration: 1800, iterations: 3, easing: 'ease-in-out' })
    return () => a?.cancel()
  }, [opened, front])
  if (!props) return <div ref={box} style={{ height: '100%' }} />
  const scene = SCENE_COLORS[props.face.page.scene] ?? SCENE_COLORS.paper
  const ink = scene.light ? '#fffaf2' : '#2b2118'
  const f = FORMATS[props.face.format]
  const landscape = f.widthMm > f.heightMm
  const maxW = Math.max(200, size[0] - 32)
  const maxH = Math.max(200, size[1] - 170)
  const scale = Math.min(maxW / f.widthMm, maxH / f.heightMm, (landscape ? 760 : 520) / f.widthMm)
  const w = Math.round(f.widthMm * scale)
  const h = Math.round(f.heightMm * scale)
  const radius = edgeRadius(props.face.edges, w, h)
  const seal = props.face.page.seal
  const shadow =
    props.face.page.shadow === 'glow'
      ? `0 0 46px ${seal}88, 0 10px 30px rgba(0,0,0,0.18)`
      : props.face.page.shadow === 'deep'
        ? '0 34px 70px rgba(20,10,0,0.42), 0 6px 14px rgba(20,10,0,0.25)'
        : '0 18px 48px rgba(40,30,20,0.22), 0 3px 8px rgba(40,30,20,0.12)'
  const canTurn = props.face.back.enabled
  const side = { position: 'absolute' as const, inset: 0, backfaceVisibility: 'hidden' as const, borderRadius: radius, overflow: 'hidden', boxShadow: shadow }
  const caption = { font: '600 10.5px system-ui, sans-serif', letterSpacing: '0.19em', textTransform: 'uppercase' as const, color: ink, opacity: 0.8 }
  return (
    <div ref={box} style={{ minHeight: '100%', height: '100%', boxSizing: 'border-box', padding: 16, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18, background: scene.background, color: ink }}>
      <style>{`@keyframes kr{from{opacity:0;transform:translateY(24px) scale(.96)}to{opacity:1;transform:none}}@media (prefers-reduced-motion: reduce){.kr{animation:none!important}}@media (orientation: portrait) and (pointer: coarse) and (max-width: 639px){.krh{display:flex!important}}`}</style>
      {!opened ? (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', maxWidth: 520, gap: 8 }}>
          <div style={caption}>{props.labels.eyebrow}</div>
          <div style={{ font: '500 clamp(30px, 6vw, 46px)/1.15 "Fraunces Variable", Georgia, serif', margin: '10px 0 6px' }}>{props.labels.title}</div>
          <button
            ref={envelope}
            type="button"
            disabled={!front}
            aria-label={props.labels.open}
            onClick={() => setOpened(true)}
            style={{ all: 'unset', cursor: front ? 'pointer' : 'wait', width: 'min(320px, 82vw)', margin: '18px 0', position: 'relative' }}
          >
            <Envelope seal={seal} />
            <div style={{ position: 'absolute', left: '12%', top: '62%', right: '12%', textAlign: 'left', font: '400 15px Caveat, cursive', color: '#5b4f40', pointerEvents: 'none' }}>
              {props.face.page.sender ? <div>{props.labels.from.replace('{name}', props.face.page.sender)}</div> : null}
            </div>
            {props.name ? <div style={{ position: 'absolute', right: '9%', bottom: '11%', font: '400 18px Caveat, cursive', color: '#3b3127', pointerEvents: 'none' }}>{props.labels.to.replace('{name}', props.name)}</div> : null}
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, border: `1px solid ${ink}33`, borderRadius: 999, padding: '8px 16px', font: '500 14px system-ui, sans-serif' }}>✉ {front ? props.labels.openHint : props.labels.loading}</div>
        </div>
      ) : (
        <div className="kr" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, animation: 'kr 700ms cubic-bezier(.2,.7,.2,1) both' }}>
          <div style={caption}>{props.labels.madeForYou}</div>
          {landscape ? (
            <div className="krh" style={{ display: 'none', alignItems: 'center', gap: 8, borderRadius: 999, background: '#f0ebff', color: '#5a3fc0', padding: '7px 12px', font: '500 12px system-ui, sans-serif' }}>
              📱 {props.labels.rotate}
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => canTurn && setTurned((t) => !t)}
            onPointerMove={(e) => {
              if (!props.face.page.tilt || e.pointerType !== 'mouse') return
              const r = e.currentTarget.getBoundingClientRect()
              setTilt([((e.clientY - r.top) / r.height - 0.5) * -8, ((e.clientX - r.left) / r.width - 0.5) * 8])
            }}
            onPointerLeave={() => setTilt([0, 0])}
            aria-label={canTurn ? props.labels.turn : props.labels.front}
            style={{ all: 'unset', cursor: canTurn ? 'pointer' : 'default', width: w, height: h, perspective: 1800 }}
          >
            <div style={{ position: 'relative', width: '100%', height: '100%', transformStyle: 'preserve-3d', transition: 'transform 800ms cubic-bezier(.2,.7,.2,1)', transform: `rotateX(${tilt[0]}deg) rotateY(${(turned ? 180 : 0) + tilt[1]}deg)` }}>
              <div style={side}>{front ? <img src={props.front} alt={props.labels.front} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} /> : null}</div>
              {canTurn ? (
                <div style={{ ...side, transform: 'rotateY(180deg)' }}>
                  <BackSide face={props.face} logo={logo} width={w} height={h} />
                </div>
              ) : null}
            </div>
          </button>
          {canTurn ? (
            <button type="button" onClick={() => setTurned((t) => !t)} style={{ font: '500 15px system-ui, sans-serif', color: ink, background: scene.light ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.7)', border: `1px solid ${ink}40`, borderRadius: 999, padding: '8px 18px', cursor: 'pointer' }}>
              ↻ {turned ? props.labels.front : props.labels.back}
            </button>
          ) : null}
        </div>
      )}
    </div>
  )
}
