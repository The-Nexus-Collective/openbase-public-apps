import { describe, expect, it } from 'vitest'
import { PDFDict, PDFDocument, PDFName, StandardFonts, rgb } from 'pdf-lib'
import type { CanvasTool, CanvasToolResult } from '@openbase/app-sdk/canvas'
import { write } from '../server/pdf'
import { FontCache, pageText } from '../src/canvas/agent/layout'
import { PdfAgent, REPLACES, versionOf, type PdfAgentHost } from '../src/canvas/agent/tools'

/** The text of each page as pdf.js reads it: a reader independent of the one under test. */
async function pdfjsText(bytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise
  const pages: string[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent()
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '))
  }
  await doc.destroy()
  return pages
}

/** An invoice as pdf-lib writes it: the standard Helvetica, amounts right-aligned in a column. */
async function invoice(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false })
  const page = doc.addPage([595, 842])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  page.drawText('RECHNUNG', { x: 72, y: 760, size: 14, font: bold })
  page.drawText('Rechnungsdatum: 27.10.2026', { x: 72, y: 730, size: 10, font })
  const amount = '900,00 €'
  page.drawText('Honorar/Session', { x: 72, y: 690, size: 10, font })
  page.drawText(amount, { x: 520 - font.widthOfTextAtSize(amount, 10), y: 690, size: 10, font, color: rgb(0.2, 0.2, 0.2) })
  page.drawText('Gesamt', { x: 72, y: 670, size: 10, font: bold })
  page.drawText(amount, { x: 520 - bold.widthOfTextAtSize(amount, 10), y: 670, size: 10, font: bold })
  return doc.save()
}

const CID_TEXT = 'Rechnung 12.10.2026 Betrag 900,00 € Summe'

/**
 * A PDF as office programs write it: a subset TrueType font (Type0,
 * Identity-H) with a ToUnicode map, kerning inside TJ, and words placed
 * one by one. The subset lacks 5 and 7.
 */
async function officePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false })
  const page = doc.addPage([595, 842])
  const ctx = doc.context
  const chars = [...new Set(CID_TEXT)]
  const code = (ch: string) => chars.indexOf(ch) + 1
  const hexOf = (s: string) => `<${[...s].map((ch) => code(ch).toString(16).padStart(4, '0')).join('')}>`
  const toUnicode = [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '1 begincodespacerange <0000> <FFFF> endcodespacerange',
    `${chars.length} beginbfchar`,
    ...chars.map((ch) => `<${code(ch).toString(16).padStart(4, '0')}> <${ch.charCodeAt(0).toString(16).padStart(4, '0')}>`),
    'endbfchar endcmap CMapName currentdict /CMap defineresource pop end end',
  ].join('\n')
  const descriptor = ctx.register(
    ctx.obj({ Type: 'FontDescriptor', FontName: 'ABCDEF+Calibri', Flags: 32, FontBBox: [0, -200, 1000, 800], ItalicAngle: 0, Ascent: 800, Descent: -200, CapHeight: 700, StemV: 80 }),
  )
  const cid = ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'CIDFontType2',
      BaseFont: 'ABCDEF+Calibri',
      CIDSystemInfo: { Registry: ctx.obj('Adobe' as never), Ordering: ctx.obj('Identity' as never), Supplement: 0 },
      FontDescriptor: descriptor,
      W: [1, chars.map((ch) => (ch === ' ' ? 226 : /\d/.test(ch) ? 507 : 520))],
      DW: 1000,
    }),
  )
  const font = ctx.register(
    ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'ABCDEF+Calibri', Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: ctx.register(ctx.flateStream(toUnicode)) }),
  )
  const content = [
    'BT /F1 11 Tf 1 0 0 1 72 760 Tm',
    `[${hexOf('Rech')} -12 ${hexOf('nung')}] TJ`,
    `0 -20 Td ${hexOf('12.10.2026')} Tj`,
    'ET',
    '0.1 0.2 0.3 rg',
    `BT /F1 11 Tf 1 0 0 1 72 700 Tm [${hexOf('Betrag')}] TJ 400 0 Td [${hexOf('900,00')} 20 ${hexOf(' €')}] TJ ET`,
    `BT /F1 11 Tf 1 0 0 1 72 680 Tm ${hexOf('Summe')} Tj ET`,
  ].join('\n')
  page.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(content)))
  page.node.set(PDFName.of('Resources'), ctx.obj({ Font: { F1: font } }))
  return doc.save()
}

async function textOf(bytes: Uint8Array, page = 0) {
  return pageText(await PDFDocument.load(bytes), page, new FontCache())
}

function harness(bytes: Uint8Array, over: Partial<PdfAgentHost> = {}) {
  const stored: Uint8Array[] = []
  const host: PdfAgentHost = {
    name: 'Rechnung.pdf',
    bytes,
    writable: true,
    blocked: () => null,
    replace: async (b) => {
      stored.push(b)
      return true
    },
    preview: async () => Uint8Array.of(0x89, 0x50, 0x4e, 0x47),
    ...over,
  }
  const agent = new PdfAgent(host)
  const tools = new Map(agent.tools().map((t) => [t.name, t]))
  const call = async (name: string, args: unknown = {}): Promise<Record<string, unknown>> => {
    const tool = tools.get(name) as CanvasTool | undefined
    if (!tool) throw new Error(`no tool ${name}`)
    const out: CanvasToolResult = await tool.run(args)
    return JSON.parse(typeof out === 'string' ? out : out.text) as Record<string, unknown>
  }
  return { agent, tools, call, stored, last: () => stored[stored.length - 1]! }
}

type Found = { matches: Array<{ match: string; text: string; page: number; x: number; baseline: number; size: number; context: string }>; total: number }

describe('Donna in the open PDF', () => {
  it('[S9] reads the pages, the text and where it stands', async () => {
    const { call } = harness(await invoice())
    const overview = await call('pdf_overview')
    expect(overview.version).toBe(versionOf(await invoice()))
    expect((overview.pages as Array<{ characters: number }>)[0]!.characters).toBeGreaterThan(30)
    const read = await call('pdf_read_text')
    expect(read.text).toContain('--- Page 1 ---')
    expect(read.text).toContain('Rechnungsdatum: 27.10.2026')
    expect(read.text).toMatch(/Honorar\/Session 900,00 €/)
    const found = (await call('pdf_find_text', { query: '900,00 €' })) as unknown as Found
    expect(found.total).toBe(2)
    expect(found.matches[0]).toMatchObject({ page: 1, text: '900,00 €', baseline: 152, size: 10 })
    expect(found.matches[0]!.context).toContain('[[900,00 €]]')
  })

  it('[S10] changes an amount in the standard font, right-aligned in its column, as a new version', async () => {
    const original = await invoice()
    const { call, stored, last } = harness(original)
    const found = (await call('pdf_find_text', { query: '900,00 €' })) as unknown as Found
    const before = await textOf(original)
    const end = (t: Awaited<ReturnType<typeof textOf>>, at: number) => {
      const g = t.glyphs[t.glyphAt[at]!]!
      return g.x + g.dx
    }
    const out = await call('pdf_replace_text', { edits: found.matches.map((m) => ({ match: m.match, newText: '1.200,00 €', align: 'end' })) })
    expect(stored).toHaveLength(1)
    expect(out.version).toBe(versionOf(last()))
    expect(out.changed).toEqual([
      { page: 1, was: '900,00 €', now: '1.200,00 €', font: 'the same font' },
      { page: 1, was: '900,00 €', now: '1.200,00 €', font: 'the same font' },
    ])
    const [text] = await pdfjsText(last())
    expect(text).toContain('1.200,00 €')
    expect(text).not.toContain('900,00')
    const after = await textOf(last())
    expect(after.text).toContain('Honorar/Session 1.200,00 €')
    expect(end(after, after.text.indexOf('1.200,00 €') + 9)).toBeCloseTo(end(before, before.text.indexOf('900,00 €') + 7), 3)
  })

  it('[S11] changes text in an embedded subset font with its own glyphs, and the rest of the line stays in place', async () => {
    const original = await officePdf()
    const { call, last } = harness(original)
    const read = await call('pdf_read_text')
    expect(read.text).toContain('Rechnung\n12.10.2026')
    expect(read.text).toContain('Betrag 900,00 €')
    const before = await textOf(original)
    const euro = (t: Awaited<ReturnType<typeof textOf>>) => t.glyphs[t.glyphAt[t.text.indexOf('€')]!]!
    const [m] = ((await call('pdf_find_text', { query: '900' })) as unknown as Found).matches
    const out = await call('pdf_replace_text', { edits: [{ match: m!.match, newText: '600' }] })
    expect(out.changed).toEqual([{ page: 1, was: '900', now: '600', font: 'the same font' }])
    const after = await textOf(last())
    expect(after.text).toContain('Betrag 600,00 €')
    expect(euro(after).x).toBeCloseTo(euro(before).x, 3)
    expect(euro(after).show.fill).toEqual([0.1, 0.2, 0.3])
    const fonts = (await PDFDocument.load(last())).getPage(0).node.Resources()!.lookup(PDFName.of('Font'), PDFDict)
    expect(fonts.keys().map(String)).toEqual(['/F1'])
    expect((await pdfjsText(last()))[0]).toContain('600,00')
  })

  it('[S12] writes letters the subset lacks in the closest standard font, in place, size and colour', async () => {
    const { call, last } = harness(await officePdf())
    const [m] = ((await call('pdf_find_text', { query: '900,00' })) as unknown as Found).matches
    const out = await call('pdf_replace_text', { edits: [{ match: m!.match, newText: '750,00' }] })
    expect(out.changed).toEqual([{ page: 1, was: '900,00', now: '750,00', font: 'Helvetica' }])
    const [text] = await pdfjsText(last())
    expect(text).toContain('750,00')
    expect(text).not.toContain('900')
    const after = await textOf(last())
    const added = after.glyphs.find((g) => g.text === '7')!
    expect(added.x).toBeCloseTo(472, 3)
    expect(added.y).toBeCloseTo(700, 3)
    expect(added.height).toBeCloseTo(11, 3)
    expect(added.show.fill).toEqual([0.1, 0.2, 0.3])
  })

  it('[S13] deletes text, changes several pieces at once and words placed one by one', async () => {
    const { call, last } = harness(await officePdf())
    const date = ((await call('pdf_find_text', { query: '12.10.2026' })) as unknown as Found).matches[0]!
    const sum = ((await call('pdf_find_text', { query: 'Summe' })) as unknown as Found).matches[0]!
    const word = ((await call('pdf_find_text', { query: 'Rechnung' })) as unknown as Found).matches[0]!
    await call('pdf_replace_text', { edits: [{ match: date.match, newText: '' }, { match: sum.match, newText: 'Summe netto' }, { match: word.match, newText: 'Gutschrift' }] })
    const after = await textOf(last())
    expect(after.text).not.toContain('12.10.2026')
    expect(after.text).toContain('Summe netto')
    expect(after.text).toContain('Gutschrift')
  })

  it('[S14] refuses a match of another version, changes while the editor has unsaved work, and offers only reading on a PDF the person may only read', async () => {
    const bytes = await invoice()
    const first = harness(bytes)
    const [m] = ((await first.call('pdf_find_text', { query: 'Gesamt' })) as unknown as Found).matches
    await first.call('pdf_replace_text', { edits: [{ match: m!.match, newText: 'Summe' }] })
    await expect(first.call('pdf_replace_text', { edits: [{ match: m!.match, newText: 'Total' }] })).rejects.toThrow(/changed since/)

    const busy = harness(bytes, { blocked: () => 'It has unsaved changes in the editor; ask them to save first.' })
    const [b] = ((await busy.call('pdf_find_text', { query: 'Gesamt' })) as unknown as Found).matches
    await expect(busy.call('pdf_replace_text', { edits: [{ match: b!.match, newText: 'Summe' }] })).rejects.toThrow(/unsaved changes/)
    expect(busy.stored).toHaveLength(0)
    expect(busy.agent.state()).toContain('unsaved changes')

    const reader = harness(bytes, { writable: false })
    expect([...reader.tools.keys()]).toEqual(['pdf_overview', 'pdf_read_text', 'pdf_find_text', 'pdf_preview'])

    const failing = harness(bytes, { replace: async () => false })
    const [f] = ((await failing.call('pdf_find_text', { query: 'Gesamt' })) as unknown as Found).matches
    await expect(failing.call('pdf_replace_text', { edits: [{ match: f!.match, newText: 'Summe' }] })).rejects.toThrow(/could not be stored/)
  })

  it('[S15] adds text, turns and reorders pages, and takes the place of the server actions for the open file', async () => {
    const { call, last, stored } = harness(await write('Plan', 'Erste Seite\n\n---\n\nZweite Seite'))
    await call('pdf_add_text', { page: 1, x: 72, y: 100, text: 'Entwurf', size: 18, bold: true, color: '#B91C1C' })
    expect((await pdfjsText(last()))[0]).toContain('Entwurf')
    await call('pdf_rotate_pages', { pages: [2], degrees: 90 })
    await call('pdf_move_pages', { order: [2, 1] })
    const doc = await PDFDocument.load(last())
    expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([90, 0])
    expect(stored).toHaveLength(3)
    await expect(call('pdf_add_text', { page: 3, x: 0, y: 0, text: 'x' })).rejects.toThrow(/page is a whole number from 1 to 2/)
    expect(REPLACES).toEqual(['rotatePages', 'removePages', 'movePages', 'fillForm'])
  })

  it('[S16] leaves the invisible text of a scanned page alone', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([595, 842])
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const key = page.node.newFontDictionary('Helvetica', font.ref)
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(`BT 3 Tr ${key.asString()} 12 Tf 72 700 Td (Gescannt) Tj ET`)))
    const { call } = harness(await doc.save())
    const [m] = ((await call('pdf_find_text', { query: 'Gescannt' })) as unknown as Found).matches
    await expect(call('pdf_replace_text', { edits: [{ match: m!.match, newText: 'Neu' }] })).rejects.toThrow(/scanned page/)
  })
})
