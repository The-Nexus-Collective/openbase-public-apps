import { Encodings, Font as StandardFont, FontNames } from '@pdf-lib/standard-fonts'
import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFNumber, PDFFlateStream, PDFRawStream, PDFRef, type PDFContext, type PDFObject } from 'pdf-lib'
import { latin1 } from './content'

/**
 * A font of a page as the text layer needs it: what each code says, how far
 * it advances, and which codes new text may use.
 */
export type PdfFont = {
  /** One per font dictionary in the file. */
  key: string
  /** `BaseFont`, without a subset tag. */
  name: string
  bytesPerCode: 1 | 2
  /** The codes of a string, each with its bytes. */
  codes(bytes: Uint8Array): number[]
  text(code: number): string
  /** Advance in glyph space (1/1000 of the font size). */
  width(code: number): number
  /** The code that writes this character, if the font holds it. */
  codeFor(char: string): number | null
  /** Only the glyphs the file uses are embedded: new text may use only codes it already shows. */
  subset: boolean
  /** New text may be written in this font at all (not Type 3, not an unknown CMap). */
  writable: boolean
}

export const nameOf = (o: PDFObject | undefined): string | null => (o instanceof PDFName ? o.decodeText().replace(/^\//, '') : null)

export function lookup(context: PDFContext, o: PDFObject | undefined): PDFObject | undefined {
  return o instanceof PDFRef ? context.lookup(o) : o
}

const numberOf = (context: PDFContext, o: PDFObject | undefined): number | null => {
  const v = lookup(context, o)
  return v instanceof PDFNumber ? v.asNumber() : null
}

export function streamBytes(stream: PDFObject | undefined): Uint8Array | null {
  try {
    if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode()
    if (stream instanceof PDFFlateStream) return stream.getUnencodedContents()
  } catch {
    return null
  }
  return null
}

const WIN_ANSI = new Map<number, string>()
const NAMES = new Map<string, string>()
for (const cp of Encodings.WinAnsi.supportedCodePoints) {
  const { code, name } = Encodings.WinAnsi.encodeUnicodeCodePoint(cp)
  if (!WIN_ANSI.has(code)) WIN_ANSI.set(code, String.fromCodePoint(cp))
  NAMES.set(name, String.fromCodePoint(cp))
}
const MAC_ROMAN_HIGH =
  'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\uF8FFÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ'

function glyphText(name: string): string {
  const known = NAMES.get(name)
  if (known) return known
  const uni = /^uni([0-9A-Fa-f]{4,})$/.exec(name) ?? /^u([0-9A-Fa-f]{4,6})$/.exec(name)
  if (uni) {
    const cps = uni[1]!.length > 6 ? uni[1]!.match(/.{4}/g)!.map((h) => parseInt(h, 16)) : [parseInt(uni[1]!, 16)]
    try {
      return String.fromCodePoint(...cps)
    } catch {
      return ''
    }
  }
  const dot = name.indexOf('.')
  if (dot > 0) return glyphText(name.slice(0, dot))
  if (name === 'f_i' || name === 'fi') return 'fi'
  if (name === 'f_l' || name === 'fl') return 'fl'
  return name.length === 1 ? name : ''
}

function baseEncoding(name: string | null): Map<number, string> {
  if (name === 'MacRomanEncoding') {
    const m = new Map<number, string>()
    for (let c = 32; c < 127; c++) m.set(c, String.fromCharCode(c))
    ;[...MAC_ROMAN_HIGH].forEach((ch, i) => m.set(128 + i, ch))
    return m
  }
  return new Map(WIN_ANSI)
}

/** `bfchar` and `bfrange` of a ToUnicode CMap. */
export function parseToUnicode(source: string): Map<number, string> {
  const map = new Map<number, string>()
  const utf16 = (h: string) => {
    const units = (h.match(/.{1,4}/g) ?? []).map((u) => parseInt(u.padEnd(4, '0'), 16))
    return String.fromCharCode(...units)
  }
  for (const block of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(parseInt(m[1]!, 16), utf16(m[2]!))
  }
  for (const block of source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1]!, 16)
      const hi = Math.min(parseInt(m[2]!, 16), lo + 0xffff)
      const dst = m[3]!
      if (dst.startsWith('[')) {
        const items = [...dst.matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => utf16(x[1]!))
        for (let c = lo; c <= hi && c - lo < items.length; c++) map.set(c, items[c - lo]!)
      } else {
        const base = utf16(dst.slice(1, -1))
        const last = base.charCodeAt(base.length - 1)
        for (let c = lo; c <= hi; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - lo)))
      }
    }
  }
  return map
}

const STANDARD: Array<[RegExp, FontNames]> = [
  [/^(Helvetica|Arial)(MT)?$/i, FontNames.Helvetica],
  [/^(Helvetica|Arial)(MT)?[-,]?Bold$/i, FontNames.HelveticaBold],
  [/^(Helvetica|Arial)(MT)?[-,]?(Oblique|Italic)$/i, FontNames.HelveticaOblique],
  [/^(Helvetica|Arial)(MT)?[-,]?Bold(Oblique|Italic)$/i, FontNames.HelveticaBoldOblique],
  [/^Times(-Roman|NewRoman(PSMT)?)?$/i, FontNames.TimesRoman],
  [/^Times(-|NewRoman(PS)?)?[-,]?Bold(MT)?$/i, FontNames.TimesRomanBold],
  [/^Times(-|NewRoman(PS)?)?[-,]?Italic(MT)?$/i, FontNames.TimesRomanItalic],
  [/^Times(-|NewRoman(PS)?)?[-,]?BoldItalic(MT)?$/i, FontNames.TimesRomanBoldItalic],
  [/^Courier(New)?(PSMT)?$/i, FontNames.Courier],
  [/^Courier(New)?(PS)?[-,]?Bold(MT)?$/i, FontNames.CourierBold],
  [/^Courier(New)?(PS)?[-,]?(Oblique|Italic)(MT)?$/i, FontNames.CourierOblique],
  [/^Courier(New)?(PS)?[-,]?Bold(Oblique|Italic)(MT)?$/i, FontNames.CourierBoldOblique],
  [/^Symbol$/i, FontNames.Symbol],
  [/^ZapfDingbats$/i, FontNames.ZapfDingbats],
]

export function standardFontFor(name: string): FontNames | null {
  return STANDARD.find(([re]) => re.test(name))?.[1] ?? null
}

const metrics = new Map<FontNames, StandardFont>()
function standardMetrics(name: FontNames): StandardFont {
  let m = metrics.get(name)
  if (!m) {
    m = StandardFont.load(name)
    metrics.set(name, m)
  }
  return m
}

/** Glyph-space widths of a CIDFont's `W` array. */
function cidWidths(context: PDFContext, w: PDFObject | undefined): Map<number, number> {
  const out = new Map<number, number>()
  const arr = lookup(context, w)
  if (!(arr instanceof PDFArray)) return out
  const items = arr.asArray().map((o) => lookup(context, o))
  for (let i = 0; i < items.length; ) {
    const first = items[i] instanceof PDFNumber ? (items[i] as PDFNumber).asNumber() : null
    const next = items[i + 1]
    if (first === null) break
    if (next instanceof PDFArray) {
      next.asArray().forEach((o, k) => {
        const v = numberOf(context, o)
        if (v !== null) out.set(first + k, v)
      })
      i += 2
    } else {
      const last = next instanceof PDFNumber ? next.asNumber() : null
      const v = numberOf(context, items[i + 2])
      if (last === null || v === null) break
      for (let c = first; c <= last && c - first < 65536; c++) out.set(c, v)
      i += 3
    }
  }
  return out
}

const subsetName = (name: string) => /^[A-Z]{6}\+/.test(name)

export function loadFont(context: PDFContext, dict: PDFDict, key: string): PdfFont {
  const subtype = nameOf(dict.get(PDFName.of('Subtype')))
  const rawName = nameOf(lookup(context, dict.get(PDFName.of('BaseFont')))) ?? ''
  const name = rawName.replace(/^[A-Z]{6}\+/, '')
  const toUnicodeBytes = streamBytes(lookup(context, dict.get(PDFName.of('ToUnicode'))))
  const toUnicode = toUnicodeBytes ? parseToUnicode(latin1(toUnicodeBytes)) : null

  if (subtype === 'Type0') {
    const encoding = nameOf(lookup(context, dict.get(PDFName.of('Encoding'))))
    const descendants = lookup(context, dict.get(PDFName.of('DescendantFonts')))
    const cid = descendants instanceof PDFArray ? lookup(context, descendants.get(0)) : undefined
    const cidDict = cid instanceof PDFDict ? cid : null
    const widths = cidWidths(context, cidDict?.get(PDFName.of('W')))
    const dw = numberOf(context, cidDict?.get(PDFName.of('DW'))) ?? 1000
    const identity = encoding === 'Identity-H' || encoding === 'Identity-V'
    const reverse = new Map<string, number>()
    for (const [code, text] of toUnicode ?? []) if (!reverse.has(text)) reverse.set(text, code)
    const descriptor = lookup(context, cidDict?.get(PDFName.of('FontDescriptor')))
    return {
      key,
      name,
      bytesPerCode: 2,
      codes: (bytes) => Array.from({ length: bytes.length >> 1 }, (_, i) => (bytes[i * 2]! << 8) | bytes[i * 2 + 1]!),
      text: (code) => toUnicode?.get(code) ?? '',
      width: (code) => widths.get(code) ?? dw,
      codeFor: (char) => reverse.get(char) ?? null,
      subset: subsetName(rawName) || !(descriptor instanceof PDFDict && embedded(descriptor)),
      writable: identity && !!toUnicode,
    }
  }

  const encodingObj = lookup(context, dict.get(PDFName.of('Encoding')))
  const table =
    encodingObj instanceof PDFDict ? baseEncoding(nameOf(encodingObj.get(PDFName.of('BaseEncoding')))) : baseEncoding(nameOf(encodingObj))
  if (encodingObj instanceof PDFDict) {
    const diffs = lookup(context, encodingObj.get(PDFName.of('Differences')))
    if (diffs instanceof PDFArray) {
      let code = 0
      for (const o of diffs.asArray()) {
        const v = lookup(context, o)
        if (v instanceof PDFNumber) code = v.asNumber()
        else if (v instanceof PDFName) table.set(code++, glyphText(nameOf(v) ?? ''))
      }
    }
  }
  const textOf = (code: number) => toUnicode?.get(code) ?? table.get(code) ?? ''
  const first = numberOf(context, dict.get(PDFName.of('FirstChar'))) ?? 0
  const widthsObj = lookup(context, dict.get(PDFName.of('Widths')))
  const widths = widthsObj instanceof PDFArray ? widthsObj.asArray().map((o) => numberOf(context, o) ?? 0) : null
  const descriptor = lookup(context, dict.get(PDFName.of('FontDescriptor')))
  const missing = descriptor instanceof PDFDict ? numberOf(context, descriptor.get(PDFName.of('MissingWidth'))) ?? 0 : 0
  const standard = standardFontFor(name)
  const type3 = subtype === 'Type3'
  const matrix = lookup(context, dict.get(PDFName.of('FontMatrix')))
  const type3Scale = type3 && matrix instanceof PDFArray ? (numberOf(context, matrix.get(0)) ?? 0.001) * 1000 : 1
  const width = (code: number): number => {
    const w = widths?.[code - first]
    if (w !== undefined && (code >= first)) return w * type3Scale
    if (standard) {
      const glyph = glyphNameFor(textOf(code))
      const m = glyph ? standardMetrics(standard).getWidthOfGlyph(glyph) : undefined
      if (m !== undefined) return m
    }
    return missing * type3Scale
  }
  const reverse = new Map<string, number>()
  for (let code = 0; code < 256; code++) {
    const t = textOf(code)
    if (t && !reverse.has(t)) reverse.set(t, code)
  }
  const isEmbedded = descriptor instanceof PDFDict && embedded(descriptor)
  return {
    key,
    name,
    bytesPerCode: 1,
    codes: (bytes) => Array.from(bytes),
    text: textOf,
    width,
    codeFor: (char) => {
      const code = reverse.get(char)
      if (code === undefined) return null
      return width(code) > 0 || char === ' ' ? code : null
    },
    subset: subsetName(rawName) || (isEmbedded && !widths),
    writable: !type3 && (isEmbedded || !!standard || !!widths),
  }
}

function embedded(descriptor: PDFDict): boolean {
  return ['FontFile', 'FontFile2', 'FontFile3'].some((k) => descriptor.has(PDFName.of(k)))
}

function glyphNameFor(text: string): string | null {
  if (!text) return null
  const cp = text.codePointAt(0)!
  return Encodings.WinAnsi.canEncodeUnicodeCodePoint(cp) ? Encodings.WinAnsi.encodeUnicodeCodePoint(cp).name : null
}
