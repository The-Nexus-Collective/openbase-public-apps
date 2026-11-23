import fontkit from '@pdf-lib/fontkit'
import { LineCapStyle, PDFDocument, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { fromBase64 } from '../shared/bytes'
import type { Drawing, FieldType, FieldValue } from '../shared/types'
import dancingScript from './fonts/dancing-script'
import notoSans from './fonts/noto-sans'
import notoSansBold from './fonts/noto-sans-bold'

export class PdfError extends Error {}

const INK = rgb(0.06, 0.12, 0.38)
const TEXT = rgb(0.08, 0.08, 0.1)

/** Loads a PDF the app may write into; encrypted or broken files are refused. */
export async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (e) {
    const name = e instanceof Error ? e.name : ''
    throw new PdfError(name === 'EncryptedPDFError' ? 'The PDF is password-protected; remove the protection first' : 'The file is not a readable PDF')
  }
}

export async function pageCount(bytes: Uint8Array): Promise<number> {
  return (await loadPdf(bytes)).getPageCount()
}

type Box = { x: number; y: number; w: number; h: number }

/**
 * Where a field shown at `box` (shares of the page as a viewer shows it,
 * from the top left) lies on the page: viewers turn pages by /Rotate, so
 * the corners are mapped back and the content is turned along.
 */
function place(page: PDFPage, box: Box) {
  const rotation = (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270
  const crop = page.getCropBox()
  const turned = rotation === 90 || rotation === 270
  const vw = turned ? crop.height : crop.width
  const vh = turned ? crop.width : crop.height
  const { x: left, y: bottom } = crop
  const map = (xv: number, yv: number) => {
    if (rotation === 90) return { x: left + yv, y: bottom + xv }
    if (rotation === 180) return { x: left + crop.width - xv, y: bottom + yv }
    if (rotation === 270) return { x: left + crop.width - yv, y: bottom + crop.height - xv }
    return { x: left + xv, y: bottom + crop.height - yv }
  }
  return { x: box.x * vw, y: box.y * vh, w: box.w * vw, h: box.h * vh, map, rotate: degrees(rotation) }
}

const FONT_FILES = { sans: notoSans, bold: notoSansBold, script: dancingScript }
type Fonts = Record<keyof typeof FONT_FILES, PDFFont>
const fontBytes: Partial<Record<keyof typeof FONT_FILES, Uint8Array>> = {}

/** Noto Sans (Latin, Greek, Cyrillic) and Dancing Script, embedded as subsets of what the PDF uses. */
async function embedFonts(pdf: PDFDocument): Promise<Fonts> {
  pdf.registerFontkit(fontkit)
  const out = {} as Fonts
  for (const name of Object.keys(FONT_FILES) as Array<keyof typeof FONT_FILES>) {
    const bytes = (fontBytes[name] ??= fromBase64(FONT_FILES[name]))
    out[name] = await pdf.embedFont(bytes, { subset: true })
  }
  return out
}

/** The handwriting font where it has every character, Noto Sans otherwise. */
function signatureFont(fonts: Fonts, text: string): PDFFont {
  const supported = new Set(fonts.script.getCharacterSet())
  return [...text.normalize('NFC')].every((ch) => ch === ' ' || supported.has(ch.codePointAt(0)!)) ? fonts.script : fonts.sans
}

/** Text a font can write: what it lacks is spelled without accents where that helps, the rest replaced. */
export function printable(font: PDFFont, text: string): string {
  const supported = new Set(font.getCharacterSet())
  let out = ''
  for (const ch of text.normalize('NFC')) {
    if (supported.has(ch.codePointAt(0)!)) out += ch
    else {
      const base = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split('')
      out += base.length && base.every((c) => supported.has(c.codePointAt(0)!)) ? base.join('') : '?'
    }
  }
  return out.replace(/[\r\n\t]+/g, ' ')
}

function drawText(page: PDFPage, font: PDFFont, box: Box, text: string, opts: { max?: number; color?: ReturnType<typeof rgb> } = {}) {
  const at = place(page, box)
  const clean = printable(font, text)
  if (!clean) return
  let size = Math.min(at.h * 0.68, opts.max ?? 14)
  while (size > 4 && font.widthOfTextAtSize(clean, size) > at.w * 0.96) size -= 0.5
  const baseline = at.y + at.h / 2 + size * 0.34
  page.drawText(clean, { ...at.map(at.x + at.w * 0.02, baseline), size, font, color: opts.color ?? TEXT, rotate: at.rotate })
}

function drawPath(page: PDFPage, box: Box, drawing: Drawing) {
  const at = place(page, box)
  const scale = Math.min(at.w / drawing.w, at.h / drawing.h)
  const dx = (at.w - drawing.w * scale) / 2
  const dy = (at.h - drawing.h * scale) / 2
  page.drawSvgPath(drawing.d, {
    ...at.map(at.x + dx, at.y + dy),
    scale,
    rotate: at.rotate,
    borderColor: INK,
    borderWidth: Math.min(1.6, Math.max(0.8, at.h / 40)) / scale,
    borderLineCap: LineCapStyle.Round,
  })
}

function drawCheck(page: PDFPage, box: Box) {
  const size = 24
  drawPath(page, box, { d: 'M4 13 L10 19 L20 5', w: size, h: size })
}

export type Embed = { type: FieldType; page: number; x: number; y: number; w: number; h: number; value: FieldValue }

/** Writes what signers entered onto the pages: drawings as vector paths, text with the embedded fonts. */
export async function embed(bytes: Uint8Array, items: Embed[], options: { flatten?: boolean } = {}): Promise<Uint8Array> {
  const pdf = await loadPdf(bytes)
  const pages = pdf.getPages()
  const fonts = items.some((i) => i.value.text && !i.value.drawing) ? await embedFonts(pdf) : null
  for (const item of items) {
    const page = pages[item.page - 1]
    if (!page) throw new PdfError(`The PDF has no page ${item.page}`)
    const box = { x: item.x, y: item.y, w: item.w, h: item.h }
    const v = item.value
    if (v.drawing) drawPath(page, box, v.drawing)
    else if (item.type === 'checkbox') {
      if (v.checked) drawCheck(page, box)
    } else if (v.text && fonts) {
      const signature = item.type === 'signature' || item.type === 'initials'
      drawText(page, signature ? signatureFont(fonts, v.text) : fonts.sans, box, v.text, { max: signature ? 40 : 14, color: signature ? INK : TEXT })
    }
  }
  if (options.flatten) {
    try {
      pdf.getForm().flatten()
    } catch {
      // Forms pdf-lib cannot flatten stay as they are; the signature still covers them.
    }
  }
  return pdf.save({ useObjectStreams: false })
}

// ---------------------------------------------------------------------------
// The completion certificate

export type CertificateSigner = { name: string; contact: string | null; via: string; signedAt: string | null; viewedAt: string | null; drawing: Drawing | null; typed: string | null }
export type CertificateInput = {
  labels: { title: string; rows: Array<[string, string]>; signers: string; signedAt: string; viewedAt: string; via: string; trail: string; certificate: string; certificateText: string; fingerprint: string; generated: string }
  signers: CertificateSigner[]
  trail: Array<{ at: string; text: string }>
  fingerprint: string
}

/** The completion certificate: the document, every signer with their signature, and the audit trail. A4. */
export async function certificatePdf(input: CertificateInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(input.labels.title)
  pdf.setProducer('OpenSignature')
  pdf.setCreator('OpenSignature')
  const fonts = await embedFonts(pdf)
  const { sans, bold } = fonts
  const W = 595.28
  const H = 841.89
  const M = 48
  let page = pdf.addPage([W, H])
  let y = H - M
  const room = (needed: number) => {
    if (y - needed >= M) return
    page = pdf.addPage([W, H])
    y = H - M
  }
  const line = (text: string, opts: { font?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; x?: number; width?: number } = {}) => {
    const font = opts.font ?? sans
    const size = opts.size ?? 10
    const width = opts.width ?? W - 2 * M - (opts.x ?? 0)
    const words = printable(font, text).split(' ')
    let current = ''
    const lines: string[] = []
    for (const w of words) {
      const next = current ? `${current} ${w}` : w
      if (font.widthOfTextAtSize(next, size) > width && current) {
        lines.push(current)
        current = w
      } else current = next
    }
    if (current) lines.push(current)
    for (const l of lines) {
      room(size * 1.4)
      page.drawText(l, { x: M + (opts.x ?? 0), y: y - size, size, font, color: opts.color ?? TEXT })
      y -= size * 1.45
    }
  }
  const muted = rgb(0.42, 0.42, 0.47)
  const rule = () => {
    room(14)
    page.drawLine({ start: { x: M, y: y - 4 }, end: { x: W - M, y: y - 4 }, thickness: 0.6, color: rgb(0.86, 0.86, 0.89) })
    y -= 14
  }

  line(input.labels.title, { font: bold, size: 20 })
  y -= 6
  for (const [k, v] of input.labels.rows) {
    room(16)
    const top = y
    line(k, { color: muted, width: 150 })
    const after = y
    y = top
    line(v, { x: 160 })
    y = Math.min(y, after)
  }
  rule()
  line(input.labels.signers, { font: bold, size: 13 })
  y -= 4
  for (const s of input.signers) {
    room(110)
    line(s.name, { font: bold, size: 11 })
    if (s.contact) line(s.contact, { color: muted })
    if (s.drawing || s.typed) {
      room(60)
      const box = { x: M, y: y - 52, w: 200, h: 48 }
      page.drawRectangle({ x: box.x, y: box.y, width: box.w, height: box.h, borderColor: rgb(0.86, 0.86, 0.89), borderWidth: 0.6 })
      if (s.drawing) {
        const scale = Math.min((box.w - 12) / s.drawing.w, (box.h - 8) / s.drawing.h)
        const at = { left: box.x + (box.w - s.drawing.w * scale) / 2, top: box.y + box.h - (box.h - s.drawing.h * scale) / 2 }
        page.drawSvgPath(s.drawing.d, { x: at.left, y: at.top, scale, borderColor: INK, borderWidth: 1.2 / scale, borderLineCap: LineCapStyle.Round })
      } else if (s.typed) {
        const font = signatureFont(fonts, s.typed)
        page.drawText(printable(font, s.typed), { x: M + 8, y: y - 36, size: 20, font, color: INK })
      }
      y -= 60
    }
    line(`${input.labels.signedAt}: ${s.signedAt ?? '—'}`)
    if (s.viewedAt) line(`${input.labels.viewedAt}: ${s.viewedAt}`)
    line(`${input.labels.via}: ${s.via}`)
    y -= 8
  }
  rule()
  line(input.labels.trail, { font: bold, size: 13 })
  y -= 4
  for (const t of input.trail) {
    const top = y
    line(t.at, { color: muted, size: 9, width: 130 })
    const after = y
    y = top
    line(t.text, { x: 140, size: 9 })
    y = Math.min(y, after)
  }
  rule()
  line(input.labels.certificate, { font: bold, size: 13 })
  line(input.labels.certificateText, { color: muted })
  line(`${input.labels.fingerprint}: ${input.fingerprint.replace(/(..)(?=.)/g, '$1:').toUpperCase()}`, { size: 8 })
  y -= 6
  line(input.labels.generated, { color: muted, size: 8 })
  return pdf.save({ useObjectStreams: false })
}

/** The working copy with the certificate pages behind it, for the digital signature to cover both. */
export async function appendPdf(bytes: Uint8Array, extra: Uint8Array): Promise<Uint8Array> {
  const pdf = await loadPdf(bytes)
  const more = await PDFDocument.load(extra)
  const pages = await pdf.copyPages(more, more.getPageIndices())
  for (const p of pages) pdf.addPage(p)
  return pdf.save({ useObjectStreams: false })
}
