import {
  BACK_SIZE_MM,
  EDGE_RADIUS,
  FORMATS,
  INK_COLORS,
  layoutFrames,
  type Align,
  type EdgeId,
  type FontId,
  type FormatId,
  type Frame,
  type FrameShape,
  type PhotoBackground,
  type PhotoLayoutId,
} from '../../shared/catalog'
import type { BackFace } from '../../shared/face'
import { EMOJI_FONT, fontSpec } from './fonts'

export type Picture = CanvasImageSource & { width: number; height: number }

export type Layer = {
  id: string
  kind: 'text' | 'emoji' | 'logo'
  text: string
  font: FontId
  bold: boolean
  color: string
  size: number
  x: number
  y: number
  width: number
  align: Align
  outline: boolean
  shadow: boolean
  background: string | null
  opacity: number
  order: number
}

export type PhotoPlacement = { slot: number; zoom: number; offsetX: number; offsetY: number }

export type FrontScene = {
  format: FormatId
  kind: 'illustration' | 'photo'
  layout: PhotoLayoutId
  frameShape: FrameShape
  frameBorder: number
  paperColor: string
  paperBorder: number
  photoBackground: PhotoBackground
  photos: PhotoPlacement[]
  layers: Layer[]
}

export type FrontPictures = { artwork: Picture | null; photos: Map<number, Picture>; logo: Picture | null }

export type Box = { id: string; x: number; y: number; w: number; h: number }
export type FrameBox = { slot: number; x: number; y: number; w: number; h: number; rotation: number }

export type BackScene = {
  format: FormatId
  back: BackFace
  message: string
  signature: string
  address: string | null
}

export const MAGENTA = '#ff00ff'

export function isLandscape(format: FormatId): boolean {
  const f = FORMATS[format]
  return f.widthMm > f.heightMm
}

export function cover(ctx: CanvasRenderingContext2D, img: Picture, x: number, y: number, w: number, h: number, zoom = 1, ox = 0, oy = 0): void {
  const scale = Math.max(w / img.width, h / img.height) * zoom
  const dw = img.width * scale
  const dh = img.height * scale
  const left = x + (w - dw) / 2 - (ox * (dw - w)) / 2
  const top = y + (h - dh) / 2 - (oy * (dh - h)) / 2
  ctx.drawImage(img, left, top, dw, dh)
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function shapePath(ctx: CanvasRenderingContext2D, shape: FrameShape, x: number, y: number, w: number, h: number, radius: number): void {
  if (shape === 'circle') {
    ctx.beginPath()
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
    return
  }
  if (shape === 'heart') {
    const cx = x + w / 2
    ctx.beginPath()
    ctx.moveTo(cx, y + h * 0.3)
    ctx.bezierCurveTo(cx, y + h * 0.05, x, y, x, y + h * 0.32)
    ctx.bezierCurveTo(x, y + h * 0.6, cx - w * 0.1, y + h * 0.78, cx, y + h)
    ctx.bezierCurveTo(cx + w * 0.1, y + h * 0.78, x + w, y + h * 0.6, x + w, y + h * 0.32)
    ctx.bezierCurveTo(x + w, y, cx, y + h * 0.05, cx, y + h * 0.3)
    ctx.closePath()
    return
  }
  roundRect(ctx, x, y, w, h, radius * Math.min(w, h))
}

function luminance(hex: string): number {
  const n = parseInt(hex.replace('#', ''), 16)
  if (!Number.isFinite(n)) return 1
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

/** Lines of `text` no wider than `max`, keeping the writer's line breaks. */
export function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = []
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean)
    if (!words.length) {
      out.push('')
      continue
    }
    let line = ''
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (ctx.measureText(next).width <= max || !line) line = next
      else {
        out.push(line)
        line = word
      }
    }
    out.push(line)
  }
  return out
}

/** Where the frames of a photo card sit, in pixels of a canvas `w` × `h`. */
export function frameBoxes(scene: FrontScene, w: number, h: number): FrameBox[] {
  const inset = paperInset(scene, w)
  const iw = w - 2 * inset
  const ih = h - 2 * inset
  return layoutFrames(scene.layout, isLandscape(scene.format)).map((f: Frame, slot) => ({ slot, x: inset + f.x * iw, y: inset + f.y * ih, w: f.w * iw, h: f.h * ih, rotation: f.rotation }))
}

function paperInset(scene: FrontScene, w: number): number {
  return (scene.paperBorder || 0) * (w / FORMATS[scene.format].widthMm)
}

function drawPhotos(ctx: CanvasRenderingContext2D, scene: FrontScene, pictures: FrontPictures, w: number, h: number, guide: boolean, empty: string | null): void {
  const mm = w / FORMATS[scene.format].widthMm
  const border = scene.frameBorder * mm
  const frames = layoutFrames(scene.layout, isLandscape(scene.format))
  frameBoxes(scene, w, h).forEach((b, i) => {
    const radius = frames[i]?.radius ?? 0
    ctx.save()
    ctx.translate(b.x + b.w / 2, b.y + b.h / 2)
    ctx.rotate((b.rotation * Math.PI) / 180)
    const x = -b.w / 2
    const y = -b.h / 2
    if (guide) {
      ctx.fillStyle = MAGENTA
      shapePath(ctx, scene.frameShape, x - border, y - border, b.w + 2 * border, b.h + 2 * border, radius)
      ctx.fill()
      ctx.restore()
      return
    }
    if (border > 0) {
      ctx.save()
      ctx.shadowColor = 'rgba(30,20,10,0.22)'
      ctx.shadowBlur = 2.4 * mm
      ctx.shadowOffsetY = 0.6 * mm
      ctx.fillStyle = '#ffffff'
      shapePath(ctx, scene.frameShape, x - border, y - border, b.w + 2 * border, b.h + 2 * border, radius)
      ctx.fill()
      ctx.restore()
    }
    shapePath(ctx, scene.frameShape, x, y, b.w, b.h, radius)
    ctx.save()
    ctx.clip()
    const picture = pictures.photos.get(b.slot)
    const placed = scene.photos.find((p) => p.slot === b.slot)
    if (picture) cover(ctx, picture, x, y, b.w, b.h, placed?.zoom ?? 1, placed?.offsetX ?? 0, placed?.offsetY ?? 0)
    else {
      ctx.fillStyle = 'rgba(120,100,80,0.14)'
      ctx.fillRect(x, y, b.w, b.h)
      if (empty) {
        ctx.fillStyle = 'rgba(90,75,60,0.65)'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.font = fontSpec('sans', Math.min(b.w, b.h) * 0.16)
        ctx.fillText('+', 0, -Math.min(b.w, b.h) * 0.06)
        ctx.font = fontSpec('sans', Math.max(10, 3.2 * mm))
        ctx.fillText(empty, 0, Math.min(b.w, b.h) * 0.12, b.w * 0.9)
      }
    }
    ctx.restore()
    ctx.restore()
  })
}

function drawLayer(ctx: CanvasRenderingContext2D, layer: Layer, w: number, h: number, logo: Picture | null): Box | null {
  const cx = layer.x * w
  const cy = layer.y * h
  const px = layer.size * h
  ctx.save()
  ctx.globalAlpha = Math.min(1, Math.max(0.1, layer.opacity))
  if (layer.kind === 'logo') {
    if (!logo) {
      ctx.restore()
      return null
    }
    const lh = px * 2.5
    const lw = (logo.width / logo.height) * lh
    ctx.drawImage(logo, cx - lw / 2, cy - lh / 2, lw, lh)
    ctx.restore()
    return { id: layer.id, x: cx - lw / 2, y: cy - lh / 2, w: lw, h: lh }
  }
  const text = layer.kind === 'emoji' ? layer.text || '❤️' : layer.text
  if (!text.trim()) {
    ctx.restore()
    return { id: layer.id, x: cx - px, y: cy - px / 2, w: px * 2, h: px }
  }
  ctx.font = layer.kind === 'emoji' ? `${px}px ${EMOJI_FONT}` : fontSpec(layer.font, px, layer.bold)
  ctx.textBaseline = 'middle'
  const lines = layer.kind === 'emoji' ? [text] : wrap(ctx, text, layer.width * w)
  const lh = px * 1.18
  const widths = lines.map((l) => ctx.measureText(l).width)
  const bw = Math.max(...widths, px * 0.5)
  const bh = lh * lines.length
  const left = cx - bw / 2
  const top = cy - bh / 2
  if (layer.background && layer.kind === 'text') {
    ctx.fillStyle = layer.background
    roundRect(ctx, left - px * 0.35, top - px * 0.15, bw + px * 0.7, bh + px * 0.3, px * 0.3)
    ctx.fill()
  }
  if (layer.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.38)'
    ctx.shadowBlur = px * 0.22
    ctx.shadowOffsetY = px * 0.05
  }
  ctx.fillStyle = layer.color
  ctx.textAlign = layer.kind === 'emoji' ? 'center' : layer.align
  const anchor = layer.kind === 'emoji' || layer.align === 'center' ? cx : layer.align === 'left' ? left : left + bw
  lines.forEach((line, i) => {
    const y = top + lh * (i + 0.5)
    if (layer.outline && layer.kind === 'text') {
      ctx.save()
      ctx.shadowColor = 'transparent'
      ctx.lineJoin = 'round'
      ctx.lineWidth = px * 0.1
      ctx.strokeStyle = luminance(layer.color) > 0.55 ? 'rgba(20,20,20,0.85)' : 'rgba(255,255,255,0.92)'
      ctx.strokeText(line, anchor, y)
      ctx.restore()
    }
    ctx.fillText(line, anchor, y)
  })
  ctx.restore()
  return { id: layer.id, x: left, y: top, w: bw, h: bh }
}

/**
 * The front at `w` × `h`: the artwork or the photos in their frames, the
 * paper border and the layers. `guide` draws only what the AI paints around:
 * paper with the frames in flat magenta.
 */
export function drawFront(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: FrontScene,
  pictures: FrontPictures,
  opts: { placeholder?: string; emptyFrame?: string | null; guide?: boolean; layers?: boolean } = {},
): Box[] {
  const inset = paperInset(scene, w)
  ctx.save()
  ctx.fillStyle = scene.kind === 'photo' || inset > 0 ? scene.paperColor : '#efe9df'
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  roundRect(ctx, inset, inset, w - 2 * inset, h - 2 * inset, 0)
  ctx.clip()
  if (scene.kind === 'illustration') {
    if (pictures.artwork) cover(ctx, pictures.artwork, inset, inset, w - 2 * inset, h - 2 * inset)
    else if (opts.placeholder) {
      ctx.fillStyle = '#9b8f7f'
      ctx.font = fontSpec('sans', Math.round(w * 0.04))
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(opts.placeholder, w / 2, h / 2, w * 0.8)
    }
  } else if (!opts.guide && scene.photoBackground === 'illustrated' && pictures.artwork) cover(ctx, pictures.artwork, inset, inset, w - 2 * inset, h - 2 * inset)
  ctx.restore()
  if (scene.kind === 'photo') drawPhotos(ctx, scene, pictures, w, h, !!opts.guide, opts.emptyFrame ?? null)
  const boxes: Box[] = []
  if (opts.layers !== false && !opts.guide) {
    for (const layer of [...scene.layers].sort((a, b) => a.order - b.order)) {
      const box = drawLayer(ctx, layer, w, h, pictures.logo)
      if (box) boxes.push(box)
    }
  }
  ctx.restore()
  return boxes
}

function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function fillLine(ctx: CanvasRenderingContext2D, line: string, x: number, y: number, align: Align, varied: (() => number) | null, px: number): void {
  if (!varied) {
    ctx.textAlign = align
    ctx.fillText(line, x, y)
    return
  }
  const width = ctx.measureText(line).width
  let left = align === 'left' ? x : align === 'center' ? x - width / 2 : x - width
  ctx.textAlign = 'left'
  const drift = (varied() - 0.5) * px * 0.08
  for (const ch of Array.from(line)) {
    const cw = ctx.measureText(ch).width
    ctx.save()
    ctx.translate(left, y + drift + (varied() - 0.5) * px * 0.06)
    ctx.rotate((varied() - 0.5) * 0.07)
    const s = 0.97 + varied() * 0.06
    ctx.scale(s, s)
    ctx.fillText(ch, 0, 0)
    ctx.restore()
    left += cw
  }
}

/**
 * The back at `w` × `h`: the message written in its ink and hand, signed,
 * on its paper; the postcard layout adds the stamp field and the address.
 */
export function drawBack(ctx: CanvasRenderingContext2D, w: number, h: number, scene: BackScene, logo: Picture | null, seed = 7): void {
  const f = FORMATS[scene.format]
  const mm = w / f.widthMm
  const b = scene.back
  const margin = 8 * mm
  const ink = INK_COLORS[b.ink]
  const rule = 'rgba(40,50,80,0.16)'
  ctx.save()
  ctx.fillStyle = b.paper
  ctx.fillRect(0, 0, w, h)
  const postcard = b.layout === 'postcard'
  const split = postcard ? w * 0.56 : w
  const logoH = logo && b.logo ? Math.min(10 * mm, h * 0.12) : 0
  const area = { x: margin, y: margin, w: split - 2 * margin, h: h - 2 * margin - (logoH ? logoH + 3 * mm : 0) }
  const font = b.font as FontId
  const handwriting = font === 'handwriting' || font === 'dancing_script'
  const factor = (handwriting ? 1.32 : 1.48) * b.spacing
  const message = scene.message.trim()
  const signature = scene.signature.trim()
  let px = BACK_SIZE_MM[b.size] * mm * (handwriting ? 1.25 : 1)
  let lines: string[] = []
  for (;;) {
    ctx.font = fontSpec(font, px)
    lines = message ? wrap(ctx, message, area.w) : []
    const total = (lines.length + (signature ? 1.6 : 0)) * px * factor
    if (total <= area.h || px <= 2.4 * mm) break
    px *= 0.94
  }
  const lh = px * factor
  const block = (lines.length + (signature ? 1.6 : 0)) * lh
  const top = b.placement === 'top' ? area.y : b.placement === 'center' ? area.y + Math.max(0, (area.h - block) / 2) : area.y + Math.max(0, area.h - block)
  if (b.layout === 'lined') {
    ctx.strokeStyle = rule
    ctx.lineWidth = Math.max(1, 0.22 * mm)
    for (let y = area.y + lh * 0.82; y <= area.y + area.h; y += lh) {
      ctx.beginPath()
      ctx.moveTo(area.x, y + px * 0.12)
      ctx.lineTo(area.x + area.w, y + px * 0.12)
      ctx.stroke()
    }
  }
  const varied = b.varied && handwriting ? seeded(seed) : null
  const x = b.align === 'left' ? area.x : b.align === 'center' ? area.x + area.w / 2 : area.x + area.w
  ctx.fillStyle = ink
  ctx.textBaseline = 'alphabetic'
  ctx.font = fontSpec(font, px)
  lines.forEach((line, i) => fillLine(ctx, line, x, top + lh * (i + 0.82), b.align, varied, px))
  if (signature) {
    ctx.font = fontSpec(font, px * 1.08, true)
    const sx = b.align === 'center' ? x : area.x + area.w
    fillLine(ctx, signature, sx, top + lh * (lines.length + 1.42), b.align === 'center' ? 'center' : 'right', varied, px)
  }
  if (logo && logoH) {
    const lw = Math.min((logo.width / logo.height) * logoH, area.w * 0.4)
    const lhh = (lw / logo.width) * logo.height
    ctx.drawImage(logo, margin, h - margin - lhh, lw, lhh)
  }
  if (postcard) {
    ctx.strokeStyle = 'rgba(40,40,40,0.22)'
    ctx.lineWidth = Math.max(1, 0.3 * mm)
    ctx.beginPath()
    ctx.moveTo(split, margin)
    ctx.lineTo(split, h - margin)
    ctx.stroke()
    const stamp = { w: 22 * mm, h: 26 * mm }
    ctx.setLineDash([1.6 * mm, 1.2 * mm])
    ctx.strokeRect(w - margin - stamp.w, margin, stamp.w, stamp.h)
    ctx.setLineDash([])
    const left = split + 6 * mm
    const right = w - margin
    const rows = 4
    const gap = 8.5 * mm
    const first = h - margin - (rows - 1) * gap
    ctx.strokeStyle = rule
    for (let i = 0; i < rows; i++) {
      ctx.beginPath()
      ctx.moveTo(left, first + i * gap)
      ctx.lineTo(right, first + i * gap)
      ctx.stroke()
    }
    if (scene.address) {
      ctx.fillStyle = ink
      ctx.textAlign = 'left'
      ctx.font = fontSpec(font, Math.min(px, 4.6 * mm * (handwriting ? 1.2 : 1)))
      scene.address
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, rows)
        .forEach((line, i) => ctx.fillText(line, left + 1 * mm, first + i * gap - 1.4 * mm, right - left - 2 * mm))
    }
  }
  ctx.restore()
}

/** Corner radius in pixels for a card `w` × `h` on screen. */
export function edgeRadius(edges: EdgeId, w: number, h: number): number {
  return EDGE_RADIUS[edges] * Math.min(w, h)
}

export function sized(format: FormatId, longEdge: number): { width: number; height: number } {
  const f = FORMATS[format]
  const scale = longEdge / Math.max(f.widthMm, f.heightMm)
  return { width: Math.round(f.widthMm * scale), height: Math.round(f.heightMm * scale) }
}

export function canvasOf(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return [canvas, canvas.getContext('2d')!]
}

export function toBlob(canvas: HTMLCanvasElement, type: 'image/png' | 'image/jpeg', quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('render failed'))), type, quality))
}

export async function loadPicture(blob: Blob): Promise<Picture> {
  try {
    return await createImageBitmap(blob)
  } catch {
    const url = URL.createObjectURL(blob)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      return img
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}
