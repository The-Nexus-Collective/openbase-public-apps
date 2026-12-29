import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type WheelEvent } from 'react'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import type { FileRef } from '@openbase/app-sdk'
import { AREA_LIMITS, ELEMENT_LIMITS, FORMATS, PHOTO_LIMITS, printPixels, type EdgeId } from '../../shared/catalog'
import { canvasOf, cover, drawBack, drawFront, edgeRadius, frameBoxes, loadPicture, sized, toBlob, type BackScene, type Box, type FrameBox, type FrontPictures, type FrontScene, type Picture } from './draw'
import { loadFonts } from './fonts'
import { jpegPdf } from './pdf'

export type DownloadKind = 'front' | 'back' | 'print' | 'pdf'
export type AreaBounds = { left: number; top: number; right: number; bottom: number }

export type Job =
  | { n: number; what: 'share' }
  | { n: number; what: 'download'; kind: DownloadKind; message?: string; address?: string | null; name?: string }
  | { n: number; what: 'mask' }
  | { n: number; what: 'guide' }
  | { n: number; what: 'surroundings' }
  | { n: number; what: 'compose'; base: FileRef; raw: FileRef; mask: FileRef }

export type CardMode = 'front' | 'back' | 'flip' | 'area' | 'both'

export type CardCanvasProps = {
  mode: CardMode
  front: FrontScene
  back: BackScene
  edges: EdgeId
  artwork: FileRef | null
  photos: { slot: number; file: FileRef }[]
  logo: FileRef | null
  status: 'empty' | 'working' | 'failed' | 'ready'
  startedAt: string | null
  selected: string | null
  brush: number
  /** Raised to clear the painted area or take back its last stroke. */
  clear: number
  undo: number
  labels: { empty: string; working: string; seconds: string; almost: string; emptyFrame: string; turn: string; front: string; back: string; area: string }
  job: Job | null
}

export type CardCanvasMessage =
  | { type: 'saved'; n: number; what: Job['what']; file: FileRef; area?: AreaBounds }
  | { type: 'failed'; n: number; what: Job['what'] }
  | { type: 'base'; url: string }
  | { type: 'select'; id: string | null }
  | { type: 'layer'; id: string; patch: { x?: number; y?: number; size?: number } }
  | { type: 'photo'; slot: number; patch: { zoom?: number; offsetX?: number; offsetY?: number } }
  | { type: 'frame'; slot: number }
  | { type: 'strokes'; count: number }

/** Largest edge of the front a link shows: sharp on any screen, small to load. */
const SHARE_EDGE = 1800
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function usePictures(refs: FileRef[], files: FileRef[], readFile: (f: FileRef) => Promise<Blob>): { pictures: Map<string, Picture>; ready: boolean } {
  const [pictures, setPictures] = useState<Map<string, Picture>>(new Map())
  const allowed = refs.filter((r) => files.some((f) => f.id === r.id))
  const key = allowed.map((r) => r.id).join(',')
  useEffect(() => {
    let alive = true
    const missing = allowed.filter((r) => !pictures.has(r.id))
    if (!missing.length) return
    Promise.all(missing.map((r) => readFile(r).then(loadPicture).then((p) => [r.id, p] as const).catch(() => null))).then((loaded) => {
      if (!alive) return
      setPictures((prev) => {
        const next = new Map(prev)
        for (const l of loaded) if (l) next.set(l[0], l[1])
        return next
      })
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return { pictures, ready: allowed.every((r) => pictures.has(r.id)) }
}

function useWidth(): [RefObject<HTMLDivElement | null>, number, number] {
  const ref = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState<[number, number]>([0, 0])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setSize([el.clientWidth, el.clientHeight])
    const observer = new ResizeObserver(update)
    observer.observe(el)
    update()
    return () => observer.disconnect()
  }, [])
  return [ref, size[0], size[1]]
}

function frontPictures(props: CardCanvasProps, pictures: Map<string, Picture>): FrontPictures {
  const photos = new Map<number, Picture>()
  for (const p of props.photos) {
    const pic = pictures.get(p.file.id)
    if (pic) photos.set(p.slot, pic)
  }
  return { artwork: props.artwork ? (pictures.get(props.artwork.id) ?? null) : null, photos, logo: props.logo ? (pictures.get(props.logo.id) ?? null) : null }
}

/** One side drawn at the size it takes on screen. */
function Sheet({ width, height, radius, draw, children, shadow = true }: { width: number; height: number; radius: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; children?: ReactNode; shadow?: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !width || !height) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    draw(ctx, canvas.width, canvas.height)
  })
  return (
    <div style={{ position: 'relative', width, height, borderRadius: radius, overflow: 'hidden', boxShadow: shadow ? '0 18px 40px rgba(40,30,20,0.20), 0 2px 6px rgba(40,30,20,0.12)' : 'none', touchAction: 'none' }}>
      <canvas ref={ref} style={{ width: '100%', height: '100%', display: 'block' }} />
      {children}
    </div>
  )
}

function Painting({ label, startedAt, labels }: { label: string; startedAt: string | null; labels: CardCanvasProps['labels'] }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const left = startedAt ? Math.round(60 - (now - Date.parse(startedAt)) / 1000) : 60
  return (
    <div role="status" aria-live="polite" style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, background: 'rgba(250,246,238,0.86)', backdropFilter: 'blur(2px)' }}>
      <style>{`@keyframes kd{to{stroke-dashoffset:0}}@keyframes kp{0%,100%{transform:translate(0,0) rotate(-8deg)}50%{transform:translate(18px,-6px) rotate(4deg)}}@media (prefers-reduced-motion: reduce){.kd,.kp{animation:none!important}}`}</style>
      <svg width="132" height="96" viewBox="0 0 132 96" aria-hidden="true">
        <path className="kd" d="M8 70 C 28 30, 44 30, 56 58 S 86 84, 100 40 S 120 18, 126 30" fill="none" stroke="#b85338" strokeWidth="3" strokeLinecap="round" strokeDasharray="220" strokeDashoffset="220" style={{ animation: 'kd 2.4s ease-in-out infinite alternate' }} />
        <path className="kd" d="M14 84 C 40 76, 70 90, 118 78" fill="none" stroke="#2f5d50" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="120" strokeDashoffset="120" style={{ animation: 'kd 3.1s ease-in-out infinite alternate' }} />
        <g className="kp" style={{ animation: 'kp 2.4s ease-in-out infinite', transformOrigin: '90px 40px' }}>
          <rect x="84" y="8" width="10" height="40" rx="2" fill="#e7b24a" transform="rotate(35 89 28)" />
          <path d="M100 41 l-8 9 l2 -11 z" fill="#3b2f25" transform="rotate(0)" />
        </g>
      </svg>
      <div style={{ font: '600 16px system-ui, sans-serif', color: '#4b3d2f' }}>{label}</div>
      <div style={{ font: '500 13px system-ui, sans-serif', color: '#7a6a58' }}>{left > 3 ? labels.seconds.replace('{n}', String(left)) : labels.almost}</div>
    </div>
  )
}

type Drag =
  | { kind: 'move'; id: string; sx: number; sy: number; x: number; y: number }
  | { kind: 'size'; id: string; sx: number; sy: number; size: number; cx: number; cy: number; d0: number }
  | { kind: 'pan'; slot: number; sx: number; sy: number; ox: number; oy: number; box: FrameBox }

function FrontEditor({ props, pictures, width, height, emit }: { props: CardCanvasProps; pictures: FrontPictures; width: number; height: number; emit: (m: CardCanvasMessage) => void }) {
  const [override, setOverride] = useState<{ id: string; x?: number; y?: number; size?: number } | null>(null)
  const [pan, setPan] = useState<{ slot: number; offsetX: number; offsetY: number; zoom?: number } | null>(null)
  const boxes = useRef<Box[]>([])
  const drag = useRef<Drag | null>(null)
  const wheel = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scene: FrontScene = useMemo(() => {
    const layers = props.front.layers.map((l) => (override && l.id === override.id ? { ...l, ...override } : l))
    const photos = props.front.photos.map((p) => (pan && p.slot === pan.slot ? { ...p, ...pan } : p))
    if (pan && !photos.some((p) => p.slot === pan.slot)) photos.push({ slot: pan.slot, zoom: pan.zoom ?? 1, offsetX: pan.offsetX, offsetY: pan.offsetY })
    return { ...props.front, layers, photos }
  }, [props.front, override, pan])
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  const frames = props.front.kind === 'photo' ? frameBoxes(scene, width, height) : []
  const at = (e: ReactPointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const inFrame = (p: { x: number; y: number }) => [...frames].reverse().find((f) => p.x >= f.x && p.x <= f.x + f.w && p.y >= f.y && p.y <= f.y + f.h)
  const onDown = (e: ReactPointerEvent) => {
    const p = at(e)
    const hit = [...boxes.current].reverse().find((b) => p.x >= b.x / dpr - 6 && p.x <= (b.x + b.w) / dpr + 6 && p.y >= b.y / dpr - 6 && p.y <= (b.y + b.h) / dpr + 6)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    if (hit) {
      const layer = props.front.layers.find((l) => l.id === hit.id)
      if (!layer) return
      if (props.selected !== hit.id) emit({ type: 'select', id: hit.id })
      drag.current = { kind: 'move', id: hit.id, sx: p.x, sy: p.y, x: layer.x, y: layer.y }
      return
    }
    const frame = inFrame(p)
    if (frame) {
      const placed = props.front.photos.find((ph) => ph.slot === frame.slot)
      if (!pictures.photos.has(frame.slot)) {
        emit({ type: 'frame', slot: frame.slot })
        return
      }
      drag.current = { kind: 'pan', slot: frame.slot, sx: p.x, sy: p.y, ox: placed?.offsetX ?? 0, oy: placed?.offsetY ?? 0, box: frame }
    }
    if (props.selected) emit({ type: 'select', id: null })
  }
  const onHandle = (e: ReactPointerEvent, id: string) => {
    e.stopPropagation()
    const layer = props.front.layers.find((l) => l.id === id)
    if (!layer) return
    const host = (e.currentTarget as HTMLElement).parentElement!.parentElement!
    host.setPointerCapture(e.pointerId)
    const r = host.getBoundingClientRect()
    const p = { x: e.clientX - r.left, y: e.clientY - r.top }
    const cx = layer.x * width
    const cy = layer.y * height
    drag.current = { kind: 'size', id, sx: p.x, sy: p.y, size: layer.size, cx, cy, d0: Math.max(8, Math.hypot(p.x - cx, p.y - cy)) }
  }
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
    const p = at(e)
    if (d.kind === 'move') setOverride({ id: d.id, x: clamp(d.x + (p.x - d.sx) / width, 0, 1), y: clamp(d.y + (p.y - d.sy) / height, 0, 1) })
    else if (d.kind === 'size') setOverride({ id: d.id, size: clamp((d.size * Math.hypot(p.x - d.cx, p.y - d.cy)) / d.d0, ELEMENT_LIMITS.minSize, ELEMENT_LIMITS.maxSize) })
    else {
      const picture = pictures.photos.get(d.slot)
      const placed = props.front.photos.find((ph) => ph.slot === d.slot)
      if (!picture) return
      const zoom = placed?.zoom ?? 1
      const scale = Math.max(d.box.w / picture.width, d.box.h / picture.height) * zoom
      const spareX = picture.width * scale - d.box.w
      const spareY = picture.height * scale - d.box.h
      setPan({
        slot: d.slot,
        zoom,
        offsetX: spareX > 1 ? clamp(d.ox - (2 * (p.x - d.sx)) / spareX, -1, 1) : 0,
        offsetY: spareY > 1 ? clamp(d.oy - (2 * (p.y - d.sy)) / spareY, -1, 1) : 0,
      })
    }
  }
  const onUp = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.kind !== 'pan' && override) {
      const { id, ...patch } = override
      if (Object.keys(patch).length) emit({ type: 'layer', id, patch })
    }
    if (d.kind === 'pan' && pan) emit({ type: 'photo', slot: pan.slot, patch: { offsetX: pan.offsetX, offsetY: pan.offsetY } })
  }
  useEffect(() => setOverride(null), [props.front.layers])
  useEffect(() => setPan(null), [props.front.photos])
  const onWheel = (e: WheelEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const frame = inFrame({ x: e.clientX - r.left, y: e.clientY - r.top })
    if (!frame || !pictures.photos.has(frame.slot)) return
    const placed = props.front.photos.find((ph) => ph.slot === frame.slot)
    const current = pan?.slot === frame.slot ? (pan.zoom ?? 1) : (placed?.zoom ?? 1)
    const zoom = clamp(current * (e.deltaY < 0 ? 1.08 : 1 / 1.08), PHOTO_LIMITS.minZoom, PHOTO_LIMITS.maxZoom)
    const next = { slot: frame.slot, zoom, offsetX: placed?.offsetX ?? 0, offsetY: placed?.offsetY ?? 0 }
    setPan(next)
    if (wheel.current) clearTimeout(wheel.current)
    wheel.current = setTimeout(() => emit({ type: 'photo', slot: next.slot, patch: { zoom: Number(next.zoom.toFixed(3)) } }), 350)
  }
  const selected = boxes.current.find((b) => b.id === props.selected)
  const placeholder = props.status === 'working' ? '' : props.labels.empty
  return (
    <Sheet
      width={width}
      height={height}
      radius={edgeRadius(props.edges, width, height)}
      draw={(ctx, w, h) => {
        boxes.current = drawFront(ctx, w, h, scene, pictures, { placeholder, emptyFrame: props.labels.emptyFrame })
      }}
    >
      <div
        role="application"
        aria-label={props.labels.front}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onWheel={onWheel}
        style={{ position: 'absolute', inset: 0, cursor: drag.current ? 'grabbing' : 'default' }}
      >
        {selected ? (
          <div style={{ position: 'absolute', left: selected.x / dpr - 6, top: selected.y / dpr - 6, width: selected.w / dpr + 12, height: selected.h / dpr + 12, border: '1.5px dashed #b85338', borderRadius: 6, pointerEvents: 'none' }}>
            <div
              onPointerDown={(e) => onHandle(e, selected.id)}
              aria-label="resize"
              style={{ position: 'absolute', right: -9, bottom: -9, width: 16, height: 16, borderRadius: 999, background: '#fff', border: '2px solid #b85338', cursor: 'nwse-resize', pointerEvents: 'auto' }}
            />
          </div>
        ) : null}
      </div>
      {props.status === 'working' ? <Painting label={props.labels.working} startedAt={props.startedAt} labels={props.labels} /> : null}
    </Sheet>
  )
}

type Stroke = { r: number; points: [number, number][] }

function AreaEditor({ props, artwork, width, height, strokes, setStrokes, emit }: { props: CardCanvasProps; artwork: Picture; width: number; height: number; strokes: Stroke[]; setStrokes: (s: Stroke[]) => void; emit: (m: CardCanvasMessage) => void }) {
  const current = useRef<Stroke | null>(null)
  const [, force] = useState(0)
  const at = (e: ReactPointerEvent): [number, number] => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)]
  }
  const all = current.current ? [...strokes, current.current] : strokes
  return (
    <Sheet
      width={width}
      height={height}
      radius={8}
      draw={(ctx, w, h) => {
        cover(ctx, artwork, 0, 0, w, h)
        paintStrokes(ctx, all, w, h, 'rgba(255,122,26,0.55)')
      }}
    >
      <div
        role="application"
        aria-label={props.labels.area}
        style={{ position: 'absolute', inset: 0, cursor: 'crosshair' }}
        onPointerDown={(e) => {
          ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
          current.current = { r: props.brush, points: [at(e)] }
          force((n) => n + 1)
        }}
        onPointerMove={(e) => {
          if (!current.current) return
          current.current.points.push(at(e))
          force((n) => n + 1)
        }}
        onPointerUp={() => {
          if (!current.current) return
          const next = [...strokes, current.current]
          current.current = null
          setStrokes(next)
          emit({ type: 'strokes', count: next.length })
        }}
      />
    </Sheet>
  )
}

function paintStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], w: number, h: number, color: string): void {
  const off = document.createElement('canvas')
  off.width = w
  off.height = h
  const o = off.getContext('2d')!
  o.strokeStyle = '#000'
  o.fillStyle = '#000'
  o.lineCap = 'round'
  o.lineJoin = 'round'
  for (const s of strokes) {
    const r = s.r * Math.max(w, h)
    o.lineWidth = r * 2
    o.beginPath()
    s.points.forEach(([x, y], i) => (i ? o.lineTo(x * w, y * h) : o.moveTo(x * w, y * h)))
    if (s.points.length === 1) {
      const [x, y] = s.points[0]!
      o.arc(x * w, y * h, r, 0, Math.PI * 2)
      o.fill()
    } else o.stroke()
  }
  o.globalCompositeOperation = 'source-in'
  o.fillStyle = color
  o.fillRect(0, 0, w, h)
  ctx.drawImage(off, 0, 0)
}

function boundsOf(strokes: Stroke[], aspect: number): AreaBounds {
  let left = 1
  let top = 1
  let right = 0
  let bottom = 0
  for (const s of strokes) {
    const rx = aspect >= 1 ? s.r : s.r / aspect
    const ry = aspect >= 1 ? s.r * aspect : s.r
    for (const [x, y] of s.points) {
      left = Math.min(left, x - rx)
      top = Math.min(top, y - ry)
      right = Math.max(right, x + rx)
      bottom = Math.max(bottom, y + ry)
    }
  }
  return { left: clamp(left, 0, 1), top: clamp(top, 0, 1), right: clamp(right, 0, 1), bottom: clamp(bottom, 0, 1) }
}

/** Sets the painted area of `raw` into `base`, with a soft edge so the seam does not show. */
async function compose(base: Picture, raw: Picture, mask: Picture): Promise<Blob> {
  const w = base.width
  const h = base.height
  const [out, ctx] = canvasOf(w, h)
  ctx.drawImage(base, 0, 0, w, h)
  const [m, mctx] = canvasOf(w, h)
  mctx.filter = `blur(${Math.max(2, Math.round(Math.max(w, h) * 0.006))}px)`
  mctx.drawImage(mask, 0, 0, w, h)
  const data = mctx.getImageData(0, 0, w, h)
  for (let i = 0; i < data.data.length; i += 4) {
    data.data[i + 3] = data.data[i]!
    data.data[i] = data.data[i + 1] = data.data[i + 2] = 255
  }
  mctx.filter = 'none'
  mctx.putImageData(data, 0, 0)
  const [r, rctx] = canvasOf(w, h)
  rctx.drawImage(raw, 0, 0, w, h)
  rctx.globalCompositeOperation = 'destination-in'
  rctx.drawImage(m, 0, 0)
  ctx.drawImage(r, 0, 0)
  return toBlob(out, 'image/png')
}

async function renderJob(job: Job, props: CardCanvasProps, pics: Map<string, Picture>, strokes: Stroke[]): Promise<{ blob: Blob; name: string; area?: AreaBounds }> {
  await loadFonts()
  const front = frontPictures(props, pics)
  const print = printPixels(props.front.format)
  const f = FORMATS[props.front.format]
  const side = (which: 'front' | 'back', width: number, height: number, back: BackScene = props.back) => {
    const [canvas, ctx] = canvasOf(width, height)
    if (which === 'front') drawFront(ctx, width, height, props.front, front)
    else drawBack(ctx, width, height, back, front.logo)
    return canvas
  }
  if (job.what === 'share') {
    const s = sized(props.front.format, SHARE_EDGE)
    return { blob: await toBlob(side('front', s.width, s.height), 'image/jpeg', 0.9), name: 'card-front.jpg' }
  }
  if (job.what === 'download') {
    const back: BackScene = { ...props.back, ...(job.message !== undefined ? { message: job.message } : {}), ...(job.address !== undefined ? { address: job.address } : {}) }
    const suffix = job.name ? `-${job.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase()}` : ''
    if (job.kind === 'front') return { blob: await toBlob(side('front', print.width, print.height), 'image/png'), name: `card-front${suffix}.png` }
    if (job.kind === 'back') return { blob: await toBlob(side('back', print.width, print.height, back), 'image/png'), name: `card-back${suffix}.png` }
    if (job.kind === 'pdf') {
      const pages = [
        { jpeg: await toBlob(side('front', print.width, print.height), 'image/jpeg', 0.95), width: print.width, height: print.height },
        ...(props.back.back.enabled ? [{ jpeg: await toBlob(side('back', print.width, print.height, back), 'image/jpeg', 0.95), width: print.width, height: print.height }] : []),
      ]
      return { blob: await jpegPdf(pages, f.widthMm, f.heightMm), name: `card${suffix}.pdf` }
    }
    const [sheet, ctx] = canvasOf(print.width * 2, print.height)
    ctx.drawImage(side('front', print.width, print.height), 0, 0)
    ctx.drawImage(side('back', print.width, print.height, back), print.width, 0)
    return { blob: await toBlob(sheet, 'image/png'), name: `card-print${suffix}-300dpi.png` }
  }
  if (job.what === 'surroundings') {
    const s = sized(props.front.format, 1536)
    const [canvas, ctx] = canvasOf(s.width, s.height)
    drawFront(ctx, s.width, s.height, { ...props.front, paperBorder: 0 }, front, { guide: true })
    return { blob: await toBlob(canvas, 'image/png'), name: 'frames.png' }
  }
  if (job.what === 'compose') {
    const base = pics.get(job.base.id)
    const raw = pics.get(job.raw.id)
    const mask = pics.get(job.mask.id)
    if (!base || !raw || !mask) throw new Error('missing picture')
    return { blob: await compose(base, raw, mask), name: 'artwork.png' }
  }
  const art = front.artwork
  if (!art || !strokes.length) throw new Error('no area')
  const [canvas, ctx] = canvasOf(art.width, art.height)
  if (job.what === 'mask') {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, art.width, art.height)
    paintStrokes(ctx, strokes, art.width, art.height, '#fff')
    return { blob: await toBlob(canvas, 'image/png'), name: 'area.png', area: boundsOf(strokes, art.width / art.height) }
  }
  ctx.drawImage(art, 0, 0)
  paintStrokes(ctx, strokes, art.width, art.height, 'rgba(255,122,26,0.5)')
  return { blob: await toBlob(canvas, 'image/png'), name: 'guide.png' }
}

function fit(format: CardCanvasProps['front']['format'], boxW: number, boxH: number, columns = 1): { width: number; height: number } {
  const f = FORMATS[format]
  const maxW = Math.max(120, (boxW - 48 - (columns - 1) * 24) / columns)
  const maxH = Math.max(120, boxH - 72)
  const scale = Math.min(maxW / f.widthMm, maxH / f.heightMm)
  return { width: Math.round(f.widthMm * scale), height: Math.round(f.heightMm * scale) }
}

/** The card as it will look: edit the front, paint over an area, read the back, turn it over, and render the files it is published and printed with. */
export function CardCanvas({ props, emit, files, readFile, saveFile }: CanvasComponentProps<CardCanvasProps, CardCanvasMessage>) {
  const [box, boxW, boxH] = useWidth()
  const [fonts, setFonts] = useState(0)
  const [turned, setTurned] = useState(false)
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const handled = useRef(0)
  const refs = useMemo(() => {
    if (!props) return []
    const list = [...(props.artwork ? [props.artwork] : []), ...props.photos.map((p) => p.file), ...(props.logo ? [props.logo] : [])]
    if (props.job?.what === 'compose') list.push(props.job.base, props.job.raw, props.job.mask)
    return list
  }, [props])
  const { pictures, ready } = usePictures(refs, files, readFile)

  useEffect(() => {
    void loadFonts().then(() => setFonts((n) => n + 1))
    emit({ type: 'base', url: new URL('./', window.location.href).href })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!props?.clear) return
    setStrokes([])
    emit({ type: 'strokes', count: 0 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props?.clear])
  useEffect(() => {
    if (!props?.undo) return
    setStrokes((s) => {
      const next = s.slice(0, -1)
      emit({ type: 'strokes', count: next.length })
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props?.undo])

  const job = props?.job ?? null
  useEffect(() => {
    if (!props || !job || job.n <= handled.current || !ready) return
    handled.current = job.n
    renderJob(job, props, pictures, strokes)
      .then(async ({ blob, name, area }) => {
        const file = await saveFile(blob, name)
        emit({ type: 'saved', n: job.n, what: job.what, file, ...(area ? { area } : {}) })
      })
      .catch(() => emit({ type: 'failed', n: job.n, what: job.what }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.n, ready])

  if (!props) return <div ref={box} style={{ height: '100%' }} />
  const front = frontPictures(props, pictures)
  const both = props.mode === 'both'
  const size = fit(props.front.format, boxW, boxH, both && !(FORMATS[props.front.format].widthMm > FORMATS[props.front.format].heightMm) ? 2 : 1)
  const bothSize = both && FORMATS[props.front.format].widthMm > FORMATS[props.front.format].heightMm ? fit(props.front.format, boxW, (boxH - 24) / 2 + 36) : size
  const backSheet = (w: number, h: number) => <Sheet key={`b${fonts}`} width={w} height={h} radius={edgeRadius(props.edges, w, h)} draw={(ctx, cw, ch) => drawBack(ctx, cw, ch, props.back, front.logo)} />
  const frontSheet = (w: number, h: number) => <Sheet key={`f${fonts}`} width={w} height={h} radius={edgeRadius(props.edges, w, h)} draw={(ctx, cw, ch) => drawFront(ctx, cw, ch, props.front, front, { placeholder: props.labels.empty })} />

  let stage: ReactNode = null
  if (props.mode === 'front') stage = <FrontEditor key={fonts} props={props} pictures={front} width={size.width} height={size.height} emit={emit} />
  else if (props.mode === 'back') stage = backSheet(size.width, size.height)
  else if (props.mode === 'area' && front.artwork) {
    const aspect = front.artwork.width / front.artwork.height
    const maxW = Math.max(120, boxW - 48)
    const maxH = Math.max(120, boxH - 72)
    const w = Math.min(maxW, maxH * aspect)
    stage = <AreaEditor props={props} artwork={front.artwork} width={Math.round(w)} height={Math.round(w / aspect)} strokes={strokes} setStrokes={setStrokes} emit={emit} />
  } else if (both) {
    const landscape = FORMATS[props.front.format].widthMm > FORMATS[props.front.format].heightMm
    stage = (
      <div style={{ display: 'flex', flexDirection: landscape ? 'column' : 'row', gap: 24, alignItems: 'center' }}>
        {frontSheet(bothSize.width, bothSize.height)}
        {props.back.back.enabled ? backSheet(bothSize.width, bothSize.height) : null}
      </div>
    )
  } else {
    const canTurn = props.back.back.enabled
    stage = (
      <button
        type="button"
        onClick={() => canTurn && setTurned((t) => !t)}
        aria-label={canTurn ? props.labels.turn : props.labels.front}
        style={{ all: 'unset', cursor: canTurn ? 'pointer' : 'default', perspective: 1800, width: size.width, height: size.height }}
      >
        <div style={{ position: 'relative', width: '100%', height: '100%', transformStyle: 'preserve-3d', transition: 'transform 800ms cubic-bezier(.2,.7,.2,1)', transform: turned ? 'rotateY(180deg)' : 'none' }}>
          <div style={{ position: 'absolute', inset: 0, backfaceVisibility: 'hidden' }}>{frontSheet(size.width, size.height)}</div>
          {canTurn ? <div style={{ position: 'absolute', inset: 0, backfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}>{backSheet(size.width, size.height)}</div> : null}
        </div>
      </button>
    )
  }
  return (
    <div ref={box} style={{ height: '100%', minHeight: 320, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, background: 'radial-gradient(circle at 50% 28%, #f8f3ea, #ebe2d3)', userSelect: 'none' }}>
      {boxW ? stage : null}
      {props.mode === 'flip' && props.back.back.enabled ? (
        <button type="button" onClick={() => setTurned((t) => !t)} style={{ font: '500 14px system-ui, sans-serif', color: '#5b4f40', background: 'rgba(255,255,255,0.75)', border: '1px solid rgba(91,79,64,0.25)', borderRadius: 999, padding: '7px 16px', cursor: 'pointer' }}>
          ↻ {turned ? props.labels.front : props.labels.back}
        </button>
      ) : null}
    </div>
  )
}

export const DEFAULT_BRUSH = AREA_LIMITS.defaultBrush
