import {
  beginText,
  concatTransformationMatrix,
  endText,
  PDFArray,
  PDFName,
  PDFRawStream,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setCharacterSpacing,
  setCharacterSqueeze,
  setFillingRgbColor,
  setFontAndSize,
  setTextRise,
  setWordSpacing,
  showText,
  StandardFonts,
  type PDFDocument,
  type PDFFont,
  type PDFOperator,
  type PDFPage,
} from 'pdf-lib'
import { PdfError } from '../../../server/pdf'
import { formatNumber, hex, splice } from './content'
import { lookup } from './fonts'
import { FontCache, multiply, pageText, readPage, type Glyph, type Matrix, type Show, type Stream, type Unit } from './layout'

export type Align = 'start' | 'end' | 'center'
export type TextEdit = { page: number; start: number; end: number; text: string; align: Align }
export type EditOutcome = { page: number; was: string; now: string; font: string }

/** Codes each font shows anywhere in the file: the glyphs a subset font holds. */
function usedCodes(doc: PDFDocument, fonts: FontCache): Map<string, Set<number>> {
  const used = new Map<string, Set<number>>()
  for (let i = 0; i < doc.getPageCount(); i++) {
    for (const g of readPage(doc, i, fonts).glyphs) {
      const u = g.show.units[g.unit]
      if (u?.kind !== 'glyph') continue
      let set = used.get(g.show.font.key)
      if (!set) used.set(g.show.font.key, (set = new Set()))
      set.add(u.code)
    }
  }
  return used
}

const adjust = (show: Show, advance: number): Unit | null => {
  const scale = show.size * show.hscale
  if (!scale || Math.abs(advance) < 1e-6) return null
  return { kind: 'adjust', value: (-advance * 1000) / scale, advance }
}

/** The text as glyphs of the show's font, or null when the font cannot write it. */
function inFont(show: Show, text: string, used: Map<string, Set<number>>): Unit[] | null {
  const font = show.font
  if (!font.writable) return null
  const units: Unit[] = []
  for (const ch of text) {
    let code = font.codeFor(ch)
    if (code !== null && font.subset && !used.get(font.key)?.has(code)) code = null
    if (code === null) {
      if (/\s/.test(ch)) {
        const gap = adjust(show, (0.25 * show.size + show.charSpacing) * show.hscale)
        if (gap) units.push(gap)
        continue
      }
      return null
    }
    const bytes = font.bytesPerCode === 2 ? Uint8Array.of(code >> 8, code & 0xff) : Uint8Array.of(code)
    const space = font.bytesPerCode === 1 && code === 32 ? show.wordSpacing : 0
    units.push({ kind: 'glyph', code, bytes, text: ch, advance: ((font.width(code) / 1000) * show.size + show.charSpacing + space) * show.hscale })
  }
  return units
}

function opText(show: Show, units: Unit[]): string {
  const items: string[] = []
  let run: number[] = []
  const flush = () => {
    if (run.length) items.push(hex(Uint8Array.from(run)))
    run = []
  }
  for (const u of units) {
    if (u.kind === 'glyph') run.push(...u.bytes)
    else {
      flush()
      items.push(formatNumber(u.value))
    }
  }
  flush()
  const body = `[${items.join(' ')}] TJ`
  if (show.op.op === "'") return `T* ${body}`
  if (show.op.op === '"') return `${formatNumber(show.wordSpacing)} Tw ${formatNumber(show.charSpacing)} Tc T* ${body}`
  return body
}

const sum = (units: Unit[]) => units.reduce((n, u) => n + u.advance, 0)

function writeStream(doc: PDFDocument, stream: Stream, bytes: Uint8Array) {
  if ('page' in stream.owner) {
    stream.owner.page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(bytes)))
    return
  }
  const old = lookup(doc.context, stream.owner.form)
  if (!(old instanceof PDFRawStream)) return
  const entries: Record<string, ReturnType<typeof old.dict.get>> = {}
  for (const [key, value] of old.dict.entries()) {
    const k = key.decodeText().replace(/^\//, '')
    if (k !== 'Filter' && k !== 'DecodeParms' && k !== 'Length') entries[k] = value
  }
  doc.context.assign(stream.owner.form, doc.context.flateStream(bytes, entries as never))
}

/** Draws after everything the page draws, from its default coordinates. */
function appendContent(doc: PDFDocument, page: PDFPage, ...operators: PDFOperator[]) {
  const context = doc.context
  const contents = page.node.get(PDFName.of('Contents'))
  const resolved = lookup(context, contents)
  const existing = resolved instanceof PDFArray ? resolved.asArray() : contents ? [contents] : []
  const added = context.register(context.contentStream(operators))
  page.node.set(
    PDFName.of('Contents'),
    context.obj([context.getPushGraphicsStateContentStream(), ...existing, context.getPopGraphicsStateContentStream(), added]),
  )
}

function standardFor(name: string): StandardFonts {
  const bold = /bold|black|heavy|semibold|demi/i.test(name)
  const italic = /italic|oblique/i.test(name)
  if (/courier|mono|consol/i.test(name)) return bold ? (italic ? StandardFonts.CourierBoldOblique : StandardFonts.CourierBold) : italic ? StandardFonts.CourierOblique : StandardFonts.Courier
  if (/times|serif|roman|georgia|garamond|cambria|minion|book|palatino/i.test(name) && !/sans/i.test(name)) {
    return bold ? (italic ? StandardFonts.TimesRomanBoldItalic : StandardFonts.TimesRomanBold) : italic ? StandardFonts.TimesRomanItalic : StandardFonts.TimesRoman
  }
  return bold ? (italic ? StandardFonts.HelveticaBoldOblique : StandardFonts.HelveticaBold) : italic ? StandardFonts.HelveticaOblique : StandardFonts.Helvetica
}

/**
 * Changes text on its pages where it stands. The old glyphs leave their
 * operation, which keeps its advance so the rest of the line stays put; the
 * new text goes into the same font when the file holds its glyphs, otherwise
 * it is drawn in the closest standard font in the same place, size and colour.
 */
export class TextEditor {
  private readonly fonts = new FontCache()
  private used: Map<string, Set<number>> | null = null
  private readonly standard = new Map<StandardFonts, PDFFont>()

  constructor(private readonly doc: PDFDocument) {}

  private async standardFont(name: StandardFonts): Promise<PDFFont> {
    let f = this.standard.get(name)
    if (!f) {
      f = await this.doc.embedFont(name)
      this.standard.set(name, f)
    }
    return f
  }

  text(index: number) {
    return pageText(this.doc, index, this.fonts)
  }

  /** Edits later on a page first, so the offsets of earlier ones still hold. */
  async replace(edits: TextEdit[]): Promise<EditOutcome[]> {
    const ordered = [...edits].sort((a, b) => a.page - b.page || b.start - a.start)
    for (let i = 1; i < ordered.length; i++) {
      const a = ordered[i - 1]!
      const b = ordered[i]!
      if (a.page === b.page && b.end > a.start) throw new PdfError('Two edits overlap; find the text again and change it once')
    }
    const out: EditOutcome[] = []
    for (const e of ordered) out.push(await this.replaceOne(e))
    return out.reverse()
  }

  private async replaceOne(e: TextEdit): Promise<EditOutcome> {
    const layout = this.text(e.page - 1)
    const was = layout.text.slice(e.start, e.end)
    const picked = [...new Set(layout.glyphAt.slice(e.start, e.end).filter((g) => g >= 0))].sort((a, b) => a - b)
    if (!picked.length) throw new PdfError('The match holds no letters of the page; find the text again')
    const glyphs = picked.map((g) => layout.glyphs[g]!)
    if (glyphs.some((g) => g.show.invisible)) {
      throw new PdfError('That text is the invisible text layer of a scanned page; the letters people see are a picture, which this step cannot change')
    }
    this.used ??= usedCodes(this.doc, this.fonts)

    const groups = new Map<Show, Glyph[]>()
    for (const g of glyphs) {
      const list = groups.get(g.show)
      if (list) list.push(g)
      else groups.set(g.show, [g])
    }
    const shows = [...groups.keys()]
    const target = e.align === 'end' ? shows[shows.length - 1]! : shows[0]!
    const targetFirst = groups.get(target)![0]!
    const range = (show: Show) => {
      const list = groups.get(show)!
      return [list[0]!.unit, list[list.length - 1]!.unit] as const
    }
    const removed = (show: Show) => {
      const [a, b] = range(show)
      return sum(show.units.slice(a, b + 1))
    }

    const first = glyphs[0]!
    const last = glyphs[glyphs.length - 1]!
    const m = multiply(targetFirst.tm, target.ctm)
    const scale = Math.hypot(m[0], m[1]) || 1
    const len = Math.hypot(first.dx, first.dy)
    const [ux, uy] = len > 0 ? [first.dx / len, first.dy / len] : [1, 0]
    const span = ((last.x + last.dx - first.x) * ux + (last.y + last.dy - first.y) * uy) / scale

    const own = e.text ? inFont(target, e.text, this.used) : []
    let fallback: { font: PDFFont; width: number } | null = null
    if (!own) {
      const font = await this.standardFont(standardFor(target.font.name))
      try {
        font.encodeText(e.text)
      } catch {
        throw new PdfError(`"${e.text}" has letters neither the PDF's font nor the standard PDF fonts hold`)
      }
      fallback = { font, width: font.widthOfTextAtSize(e.text, target.size) * target.hscale }
    }
    const newWidth = own ? sum(own) : fallback!.width
    const offset = e.align === 'start' ? 0 : e.align === 'end' ? removed(target) - newWidth : (span - newWidth) / 2

    const byStream = new Map<Stream, Array<{ start: number; end: number; text: string }>>()
    for (const show of shows) {
      const [a, b] = range(show)
      const gone = removed(show)
      const middle: Array<Unit | null> =
        show === target && own ? [adjust(show, offset), ...own, adjust(show, gone - offset - newWidth)] : [adjust(show, gone)]
      const units = [...show.units.slice(0, a), ...middle.filter((u): u is Unit => u !== null), ...show.units.slice(b + 1)]
      const list = byStream.get(show.stream) ?? []
      list.push({ start: show.op.start, end: show.op.end, text: opText(show, units) })
      byStream.set(show.stream, list)
    }
    for (const [stream, list] of byStream) writeStream(this.doc, stream, splice(stream.bytes, list))

    if (fallback && e.text) {
      const page = this.doc.getPage(e.page - 1)
      const g: Matrix = multiply([1, 0, 0, 1, offset, 0], m)
      const key = page.node.newFontDictionary(fallback.font.name, fallback.font.ref)
      appendContent(
        this.doc,
        page,
        pushGraphicsState(),
        concatTransformationMatrix(...g),
        beginText(),
        setFontAndSize(key, target.size),
        setCharacterSqueeze(target.hscale * 100),
        setTextRise(target.rise),
        setCharacterSpacing(0),
        setWordSpacing(0),
        setFillingRgbColor(...target.fill),
        showText(fallback.font.encodeText(e.text)),
        endText(),
        popGraphicsState(),
      )
    }
    return { page: e.page, was, now: e.text, font: fallback ? fallback.font.name : 'the same font' }
  }

  /** Writes new text on a page; x and y in points from the page's top left corner, y at the baseline of the first line. */
  async add(input: { page: number; x: number; y: number; text: string; size: number; style: string; color: [number, number, number] }) {
    const page = this.doc.getPage(input.page - 1)
    const box = page.getCropBox()
    const font = await this.standardFont(standardFor(input.style))
    try {
      font.encodeText(input.text.replace(/\n/g, ''))
    } catch {
      throw new PdfError(`"${input.text}" has letters the standard PDF fonts do not hold`)
    }
    page.drawText(input.text, {
      x: box.x + input.x,
      y: box.y + box.height - input.y,
      size: input.size,
      font,
      color: rgb(...input.color),
      lineHeight: input.size * 1.2,
    })
    return { page: input.page, font: font.name }
  }
}
