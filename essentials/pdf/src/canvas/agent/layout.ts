import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, type PDFDocument, type PDFPage } from 'pdf-lib'
import { isName, isNumber, isString, parseContent, type Op, type Operand } from './content'
import { loadFont, lookup, nameOf, streamBytes, type PdfFont } from './fonts'

export type Matrix = [number, number, number, number, number, number]

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** `m` then `n`, in PDF's row-vector order. */
export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ]
}

export const apply = (m: Matrix, x: number, y: number): [number, number] => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]]

/** A content stream the text layer read: the page's own or a form it draws. */
export type Stream = { id: string; owner: { page: PDFPage } | { form: PDFRef }; bytes: Uint8Array; ops: Op[] }

export type Unit =
  | { kind: 'glyph'; code: number; bytes: Uint8Array; text: string; advance: number }
  | { kind: 'adjust'; value: number; advance: number }

/** One text-showing operation (`Tj`, `TJ`, `'`, `"`) with the state it ran in. */
export type Show = {
  stream: Stream
  op: Op
  font: PdfFont
  fontName: string
  size: number
  hscale: number
  charSpacing: number
  wordSpacing: number
  rise: number
  ctm: Matrix
  fill: [number, number, number]
  invisible: boolean
  units: Unit[]
}

export type Glyph = {
  show: Show
  unit: number
  text: string
  /** The text matrix at the glyph's origin. */
  tm: Matrix
  /** Origin, advance and the font's height in default user space. */
  x: number
  y: number
  dx: number
  dy: number
  height: number
}

export type PageText = {
  page: number
  text: string
  /** For each UTF-16 unit of `text`: its glyph, or -1 for a space or line break the layout implies. */
  glyphAt: number[]
  glyphs: Glyph[]
  /** The page's visible box in default user space. */
  box: { x: number; y: number; width: number; height: number }
}

type State = {
  ctm: Matrix
  fill: [number, number, number]
  font: PdfFont | null
  fontName: string
  size: number
  charSpacing: number
  wordSpacing: number
  hscale: number
  leading: number
  rise: number
  render: number
}

const MAX_FORM_DEPTH = 8

/** Fonts by dictionary, so one font is read once per document. */
export class FontCache {
  private readonly fonts = new Map<string, PdfFont>()
  private next = 0
  private readonly ids = new WeakMap<PDFDict, string>()

  get(doc: PDFDocument, resources: PDFDict | null, name: string): PdfFont | null {
    const fonts = resources ? lookup(doc.context, resources.get(PDFName.of('Font'))) : undefined
    if (!(fonts instanceof PDFDict)) return null
    const raw = fonts.get(PDFName.of(name))
    const dict = lookup(doc.context, raw)
    if (!(dict instanceof PDFDict)) return null
    const key = raw instanceof PDFRef ? raw.tag : (this.ids.get(dict) ?? `inline-${++this.next}`)
    if (!(raw instanceof PDFRef)) this.ids.set(dict, key)
    let font = this.fonts.get(key)
    if (!font) {
      font = loadFont(doc.context, dict, key)
      this.fonts.set(key, font)
    }
    return font
  }
}

export function pageStream(page: PDFPage, index: number): Stream {
  const contents = lookup(page.doc.context, page.node.get(PDFName.of('Contents')))
  const parts: Uint8Array[] = []
  const add = (o: unknown) => {
    const b = streamBytes(lookup(page.doc.context, o as never))
    if (b) parts.push(b)
  }
  if (contents instanceof PDFArray) contents.asArray().forEach(add)
  else add(contents)
  const total = parts.reduce((n, p) => n + p.length + 1, 0)
  const bytes = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    bytes.set(p, at)
    bytes[at + p.length] = 10
    at += p.length + 1
  }
  return { id: `page-${index}`, owner: { page }, bytes, ops: parseContent(bytes) }
}

function resourcesOf(page: PDFPage): PDFDict | null {
  let node: PDFDict | undefined = page.node
  while (node) {
    const r = lookup(page.doc.context, node.get(PDFName.of('Resources')))
    if (r instanceof PDFDict) return r
    const parent = lookup(page.doc.context, node.get(PDFName.of('Parent')))
    node = parent instanceof PDFDict ? parent : undefined
  }
  return null
}

const num = (o: Operand | undefined, fallback = 0) => (isNumber(o) ? o : fallback)

function matrixOf(ops: Operand[]): Matrix {
  return [num(ops[0], 1), num(ops[1]), num(ops[2]), num(ops[3], 1), num(ops[4]), num(ops[5])]
}

function color(op: string, operands: Operand[]): [number, number, number] | null {
  const n = operands.filter(isNumber)
  if (op === 'g') return [n[0] ?? 0, n[0] ?? 0, n[0] ?? 0]
  if (op === 'rg') return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0]
  if (op === 'k') {
    const [c = 0, m = 0, y = 0, k = 0] = n
    return [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]
  }
  if (op === 'sc' || op === 'scn') {
    if (n.length === 1) return [n[0]!, n[0]!, n[0]!]
    if (n.length === 3) return [n[0]!, n[1]!, n[2]!]
    if (n.length === 4) return color('k', n)
  }
  return null
}

/** The glyphs a page draws, in the order its content draws them. */
export function readPage(doc: PDFDocument, index: number, fonts: FontCache): { glyphs: Glyph[]; streams: Stream[] } {
  const page = doc.getPage(index)
  const glyphs: Glyph[] = []
  const streams: Stream[] = []
  const run = (stream: Stream, resources: PDFDict | null, start: State, depth: number) => {
    streams.push(stream)
    const stack: State[] = []
    let s: State = { ...start }
    let tm: Matrix = IDENTITY
    let tlm: Matrix = IDENTITY
    const moveLine = (tx: number, ty: number) => {
      tlm = multiply([1, 0, 0, 1, tx, ty], tlm)
      tm = tlm
    }
    const show = (op: Op, items: Operand[]) => {
      const font = s.font
      if (!font) return
      const units: Unit[] = []
      for (const item of items) {
        if (isNumber(item)) {
          units.push({ kind: 'adjust', value: item, advance: (-item / 1000) * s.size * s.hscale })
          continue
        }
        if (!isString(item)) continue
        const codes = font.codes(item.bytes)
        codes.forEach((code, k) => {
          const bytes = item.bytes.subarray(k * font.bytesPerCode, (k + 1) * font.bytesPerCode)
          const space = font.bytesPerCode === 1 && code === 32 ? s.wordSpacing : 0
          const advance = ((font.width(code) / 1000) * s.size + s.charSpacing + space) * s.hscale
          units.push({ kind: 'glyph', code, bytes, text: font.text(code), advance })
        })
      }
      const record: Show = {
        stream,
        op,
        font,
        fontName: s.fontName,
        size: s.size,
        hscale: s.hscale,
        charSpacing: s.charSpacing,
        wordSpacing: s.wordSpacing,
        rise: s.rise,
        ctm: s.ctm,
        fill: s.fill,
        invisible: s.render === 3 || s.render === 7,
        units,
      }
      units.forEach((u, k) => {
        if (u.kind === 'glyph') {
          const m = multiply(tm, s.ctm)
          const trm = multiply([s.size * s.hscale, 0, 0, s.size, 0, s.rise], m)
          const [x, y] = apply(trm, 0, 0)
          glyphs.push({
            show: record,
            unit: k,
            text: u.text,
            tm,
            x,
            y,
            dx: u.advance * m[0],
            dy: u.advance * m[1],
            height: Math.hypot(trm[2], trm[3]),
          })
        }
        tm = multiply([1, 0, 0, 1, u.advance, 0], tm)
      })
    }
    for (const op of stream.ops) {
      const o = op.operands
      switch (op.op) {
        case 'q':
          stack.push({ ...s })
          break
        case 'Q':
          s = stack.pop() ?? s
          break
        case 'cm':
          s.ctm = multiply(matrixOf(o), s.ctm)
          break
        case 'BT':
          tm = IDENTITY
          tlm = IDENTITY
          break
        case 'Tf': {
          const name = isName(o[0]) ? o[0].name : ''
          s.fontName = name
          s.font = fonts.get(doc, resources, name)
          s.size = num(o[1], 0)
          break
        }
        case 'Tc':
          s.charSpacing = num(o[0])
          break
        case 'Tw':
          s.wordSpacing = num(o[0])
          break
        case 'Tz':
          s.hscale = num(o[0], 100) / 100
          break
        case 'TL':
          s.leading = num(o[0])
          break
        case 'Ts':
          s.rise = num(o[0])
          break
        case 'Tr':
          s.render = num(o[0])
          break
        case 'Td':
          moveLine(num(o[0]), num(o[1]))
          break
        case 'TD':
          s.leading = -num(o[1])
          moveLine(num(o[0]), num(o[1]))
          break
        case 'Tm':
          tlm = matrixOf(o)
          tm = tlm
          break
        case 'T*':
          moveLine(0, -s.leading)
          break
        case 'Tj':
          show(op, [o[0] ?? null])
          break
        case 'TJ':
          show(op, Array.isArray(o[0]) ? o[0] : [])
          break
        case "'":
          moveLine(0, -s.leading)
          show(op, [o[0] ?? null])
          break
        case '"':
          s.wordSpacing = num(o[0])
          s.charSpacing = num(o[1])
          moveLine(0, -s.leading)
          show(op, [o[2] ?? null])
          break
        case 'g':
        case 'rg':
        case 'k':
        case 'sc':
        case 'scn': {
          const c = color(op.op, o)
          if (c) s.fill = c
          break
        }
        case 'cs':
          s.fill = [0, 0, 0]
          break
        case 'Do': {
          if (depth >= MAX_FORM_DEPTH || !isName(o[0])) break
          const xobjects = resources ? lookup(doc.context, resources.get(PDFName.of('XObject'))) : undefined
          if (!(xobjects instanceof PDFDict)) break
          const ref = xobjects.get(PDFName.of(o[0].name))
          const form = lookup(doc.context, ref)
          if (!(ref instanceof PDFRef) || !(form instanceof PDFRawStream) || nameOf(form.dict.get(PDFName.of('Subtype'))) !== 'Form') break
          const bytes = streamBytes(form)
          if (!bytes) break
          const m = lookup(doc.context, form.dict.get(PDFName.of('Matrix')))
          const formMatrix: Matrix =
            m instanceof PDFArray && m.size() === 6
              ? (m.asArray().map((v) => {
                  const n = lookup(doc.context, v)
                  return n instanceof PDFNumber ? n.asNumber() : 0
                }) as Matrix)
              : IDENTITY
          const own = lookup(doc.context, form.dict.get(PDFName.of('Resources')))
          run(
            { id: `form-${ref.tag}`, owner: { form: ref }, bytes, ops: parseContent(bytes) },
            own instanceof PDFDict ? own : resources,
            { ...s, ctm: multiply(formMatrix, s.ctm) },
            depth + 1,
          )
          break
        }
      }
    }
  }
  const initial: State = {
    ctm: IDENTITY,
    fill: [0, 0, 0],
    font: null,
    fontName: '',
    size: 0,
    charSpacing: 0,
    wordSpacing: 0,
    hscale: 1,
    leading: 0,
    rise: 0,
    render: 0,
  }
  run(pageStream(page, index), resourcesOf(page), initial, 0)
  return { glyphs, streams }
}

const blank = (t: string) => /^\s*$/.test(t)

/** The page's text as people read it, with spaces and line breaks where the layout puts them. */
export function pageText(doc: PDFDocument, index: number, fonts: FontCache): PageText {
  const { glyphs } = readPage(doc, index, fonts)
  let text = ''
  const glyphAt: number[] = []
  const add = (t: string, glyph: number) => {
    text += t
    for (let k = 0; k < t.length; k++) glyphAt.push(glyph)
  }
  let prev: Glyph | null = null
  glyphs.forEach((g, i) => {
    if (prev) {
      const len = Math.hypot(prev.dx, prev.dy)
      const [ux, uy] = len > 0 ? [prev.dx / len, prev.dy / len] : [1, 0]
      const ex = g.x - (prev.x + prev.dx)
      const ey = g.y - (prev.y + prev.dy)
      const along = ex * ux + ey * uy
      const across = -ex * uy + ey * ux
      const size = Math.max(prev.height, g.height, 1)
      if (Math.abs(across) > size * 0.5) {
        if (!text.endsWith('\n')) add('\n', -1)
      } else if ((along > size * 0.15 || along < -size * 1.5) && !blank(prev.text) && !blank(g.text) && !text.endsWith(' ')) add(' ', -1)
    }
    add(g.text || '\uFFFD', i)
    prev = g
  })
  const { x, y, width, height } = doc.getPage(index).getCropBox()
  return { page: index + 1, text, glyphAt, glyphs, box: { x, y, width, height } }
}
