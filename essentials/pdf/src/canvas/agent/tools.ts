import type { CanvasTool, CanvasToolResult } from '@openbase/app-sdk/canvas'
import { fill, info, load, PdfError, remove, reorder, rotate } from '../../../server/pdf'
import { TextEditor, type Align, type TextEdit } from './edit'
import type { PageText } from './layout'

/** What a step may return to the assistant stays below the shell's limit. */
const CHARS = 18_000
const CONTEXT = 40
const MAX_PICTURE_BYTES = 2 * 1024 * 1024

/** What Donna's steps need of the editor around them. */
export type PdfAgentHost = {
  name: string
  bytes: Uint8Array
  writable: boolean
  /** Why a change has to wait (unsaved work in the editor), or null. */
  blocked(): string | null
  /** Stores the PDF as a new version; the editor opens it once the step answered. */
  replace(bytes: Uint8Array): Promise<boolean>
  /** A page as PNG. */
  preview(bytes: Uint8Array, page: number): Promise<Uint8Array>
}

/** A short fingerprint of the bytes: a match found in one version is refused in another. */
export function versionOf(bytes: Uint8Array): string {
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i]!, 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

class Refused extends Error {}

type Args = Record<string, unknown>

const object = (v: unknown): Args => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Args) : {})
const integer = (v: unknown, what: string, { min, max }: { min: number; max: number }): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new Refused(`${what} is a whole number from ${min} to ${max}`)
  return v
}
const optionalInteger = (v: unknown, what: string, range: { min: number; max: number }, fallback: number) =>
  v === undefined || v === null ? fallback : integer(v, what, range)
const text = (v: unknown, what: string, max: number, { empty = false } = {}): string => {
  if (typeof v !== 'string' || (!empty && !v.trim()) || v.length > max) throw new Refused(`${what} is ${empty ? 'a text' : 'a non-empty text'} of at most ${max} characters`)
  return v
}
const numbers = (v: unknown, what: string): number[] => {
  if (!Array.isArray(v) || !v.length || !v.every((n) => typeof n === 'number' && Number.isInteger(n))) throw new Refused(`${what} is a list of page numbers, e.g. [1, 3]`)
  return v as number[]
}

function color(v: unknown): [number, number, number] {
  if (v === undefined || v === null) return [0, 0, 0]
  const m = typeof v === 'string' ? /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(v.trim()) : null
  if (!m) throw new Refused('color is a hex colour like #1F2937')
  return [parseInt(m[1]!, 16) / 255, parseInt(m[2]!, 16) / 255, parseInt(m[3]!, 16) / 255]
}

const json = (value: unknown): string => {
  const s = JSON.stringify(value)
  return s.length > CHARS ? `${s.slice(0, CHARS)}… (cut off; read less at once)` : s
}

type Match = { page: number; start: number; end: number }

function matchId(version: string, m: Match) {
  return `${version}-${m.page}-${m.start}-${m.end}`
}

function parseMatch(id: unknown, version: string): Match {
  const m = typeof id === 'string' ? /^([0-9a-f]{8})-(\d+)-(\d+)-(\d+)$/.exec(id) : null
  if (!m) throw new Refused('match is an id from pdf_find_text')
  if (m[1] !== version) throw new Refused('The PDF changed since that match was found; run pdf_find_text again')
  const [page, start, end] = [Number(m[2]), Number(m[3]), Number(m[4])]
  if (end <= start) throw new Refused('match is an id from pdf_find_text')
  return { page, start, end }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The query as a pattern: any run of spaces in it stands for any spacing within a line, also none. */
function pattern(query: string, caseSensitive: boolean): RegExp {
  const parts = query.trim().split(/\s+/).map(escape)
  return new RegExp(parts.join('[^\\S\\n]*'), caseSensitive ? 'g' : 'gi')
}

function where(layout: PageText, start: number, end: number) {
  const glyphs = layout.glyphAt.slice(start, end).filter((g) => g >= 0).map((g) => layout.glyphs[g]!)
  if (!glyphs.length) return {}
  const left = Math.min(...glyphs.map((g) => Math.min(g.x, g.x + g.dx)))
  const right = Math.max(...glyphs.map((g) => Math.max(g.x, g.x + g.dx)))
  const baseline = glyphs[0]!.y
  const size = Math.max(...glyphs.map((g) => g.height))
  const r = (n: number) => Math.round(n * 10) / 10
  return {
    x: r(left - layout.box.x),
    baseline: r(layout.box.y + layout.box.height - baseline),
    width: r(right - left),
    size: r(size),
  }
}

/**
 * Donna's hands in the open PDF: she reads its pages and text, looks at a
 * page, and changes text, forms and pages. Every change is a new version of
 * the file that the editor opens at once; earlier versions stay.
 */
export class PdfAgent {
  private current: Uint8Array
  private version: string
  private summary: { pages: number; fields: number } | null = null

  constructor(private readonly host: PdfAgentHost) {
    this.current = host.bytes.slice()
    this.version = versionOf(this.current)
    info(this.current).then(
      (i) => (this.summary = { pages: i.pages.length, fields: i.fields.length }),
      () => {},
    )
  }

  state(): string {
    const parts = [`The PDF "${this.host.name}" is open`]
    if (this.summary) parts[0] += ` (${this.summary.pages} page${this.summary.pages === 1 ? '' : 's'}${this.summary.fields ? `, ${this.summary.fields} form fields` : ''})`
    parts[0] += `, version ${this.version}.`
    if (!this.host.writable) parts.push('The person may only read it.')
    const blocked = this.host.blocked()
    if (blocked) parts.push(blocked)
    return parts.join(' ')
  }

  tools(): CanvasTool[] {
    const all = [...this.readers(), ...(this.host.writable ? this.writers() : [])]
    return all.map((t) => ({ ...t, run: (args: unknown) => this.guard(() => t.run(object(args))) }))
  }

  private async guard(run: () => Promise<CanvasToolResult>): Promise<CanvasToolResult> {
    try {
      return await run()
    } catch (e) {
      if (e instanceof Refused || e instanceof PdfError) throw new Error(`Refused: ${e.message}`)
      throw e
    }
  }

  private async layouts(page?: number): Promise<PageText[]> {
    const doc = await load(this.current)
    const editor = new TextEditor(doc)
    const count = doc.getPageCount()
    if (page !== undefined && (page < 1 || page > count)) throw new Refused(`The PDF has pages 1 to ${count}`)
    const pages = page !== undefined ? [page] : Array.from({ length: count }, (_, i) => i + 1)
    return pages.map((p) => editor.text(p - 1))
  }

  /** Stores the new bytes as a version; the editor opens it after this step answered. */
  private async store(bytes: Uint8Array): Promise<string> {
    const blocked = this.host.blocked()
    if (blocked) throw new Refused(blocked)
    if (!(await this.host.replace(bytes))) throw new Error('The new version could not be stored (the file changed meanwhile or the connection failed); read the PDF again')
    this.current = bytes
    this.version = versionOf(bytes)
    info(bytes).then(
      (i) => (this.summary = { pages: i.pages.length, fields: i.fields.length }),
      () => {},
    )
    return this.version
  }

  private beforeChange() {
    const blocked = this.host.blocked()
    if (blocked) throw new Refused(blocked)
  }

  private readers(): Array<Omit<CanvasTool, 'run'> & { run(args: Args): Promise<CanvasToolResult> }> {
    return [
      {
        name: 'pdf_overview',
        description:
          'PDF: its pages (number, size in points, rotation, how many characters of text each holds; a page without text is a scan or a picture), title, author, form fields with values and options, and the version. Start here.',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        run: async () => {
          const i = await info(this.current)
          const layouts = await this.layouts()
          return json({
            name: this.host.name,
            version: this.version,
            writable: this.host.writable,
            ...i,
            pages: i.pages.map((p, k) => ({ ...p, characters: layouts[k]?.glyphs.length ?? 0 })),
          })
        },
      },
      {
        name: 'pdf_read_text',
        description:
          'PDF: the text of one page or of all, in reading order, with "--- Page n ---" before each page. Default 8000 characters from `from`; follow next. Text in pictures (scans) is not included.',
        parameters: {
          type: 'object',
          properties: {
            page: { type: 'integer', minimum: 1, description: 'One page; all pages when left out' },
            from: { type: 'integer', minimum: 0 },
            maxChars: { type: 'integer', minimum: 100, maximum: 16000 },
          },
          additionalProperties: false,
        },
        run: async (args) => {
          const page = args.page === undefined ? undefined : integer(args.page, 'page', { min: 1, max: 100_000 })
          const from = optionalInteger(args.from, 'from', { min: 0, max: Number.MAX_SAFE_INTEGER }, 0)
          const max = optionalInteger(args.maxChars, 'maxChars', { min: 100, max: 16000 }, 8000)
          const all = (await this.layouts(page)).map((l) => `--- Page ${l.page} ---\n${l.text}`).join('\n\n')
          const slice = all.slice(from, from + max)
          return json({ version: this.version, text: slice, from, total: all.length, next: from + slice.length < all.length ? from + slice.length : null })
        },
      },
      {
        name: 'pdf_find_text',
        description:
          'PDF: find text on the pages, within one line. Returns each match with its id for pdf_replace_text, the page, the text around it, and where it stands (x and baseline in points from the top left corner, width, font size). Spaces in the query match any spacing. Case-insensitive unless caseSensitive.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', minLength: 1, maxLength: 1000 },
            caseSensitive: { type: 'boolean' },
            page: { type: 'integer', minimum: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 100 },
          },
          required: ['query'],
          additionalProperties: false,
        },
        run: async (args) => {
          const query = text(args.query, 'query', 1000)
          const page = args.page === undefined ? undefined : integer(args.page, 'page', { min: 1, max: 100_000 })
          const limit = optionalInteger(args.limit, 'limit', { min: 1, max: 100 }, 20)
          const re = pattern(query, args.caseSensitive === true)
          const matches: unknown[] = []
          let total = 0
          for (const layout of await this.layouts(page)) {
            for (const m of layout.text.matchAll(re)) {
              const start = m.index
              const end = start + m[0].length
              if (end === start) continue
              total++
              if (matches.length >= limit) continue
              matches.push({
                match: matchId(this.version, { page: layout.page, start, end }),
                page: layout.page,
                text: m[0],
                context: `${layout.text.slice(Math.max(0, start - CONTEXT), start)}[[${m[0]}]]${layout.text.slice(end, end + CONTEXT)}`,
                ...where(layout, start, end),
              })
            }
          }
          return json({ version: this.version, matches, total, ...(total > matches.length ? { note: 'More matches than shown; narrow the query or name a page' } : {}) })
        },
      },
      {
        name: 'pdf_preview',
        description: 'PDF: see a page as a picture, to check how it looks, e.g. after a change. page is one-based.',
        parameters: { type: 'object', properties: { page: { type: 'integer', minimum: 1 } }, required: ['page'], additionalProperties: false },
        run: async (args) => {
          const doc = await load(this.current)
          const page = integer(args.page, 'page', { min: 1, max: doc.getPageCount() })
          const png = await this.host.preview(this.current, page)
          if (png.byteLength > MAX_PICTURE_BYTES) return json({ page, note: 'The picture is larger than 2 MB and is not shown' })
          return { text: json({ page, version: this.version }), images: [{ mediaType: 'image/png', data: png }] }
        },
      },
    ]
  }

  private writers(): Array<Omit<CanvasTool, 'run'> & { run(args: Args): Promise<CanvasToolResult> }> {
    const pages = { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, description: 'Page numbers as people count them, from 1' }
    return [
      {
        name: 'pdf_replace_text',
        description:
          'PDF: replace 1–32 pieces of text where they stand on the page, as a new version. First pdf_find_text for the exact text, then pass the match id of each occurrence with its newText; an empty newText deletes. To change part of a line, find only that part. The new text keeps the size and colour, and the font where the PDF holds its letters (otherwise the closest standard font). align says where it sits in the old text\'s place: start (default) for text read from the left, end for right-aligned text such as amounts in a column, center for centred text. Check the page with pdf_preview afterwards.',
        parameters: {
          type: 'object',
          properties: {
            edits: {
              type: 'array',
              minItems: 1,
              maxItems: 32,
              items: {
                type: 'object',
                properties: {
                  match: { type: 'string' },
                  newText: { type: 'string', maxLength: 2000 },
                  align: { type: 'string', enum: ['start', 'end', 'center'] },
                },
                required: ['match', 'newText'],
                additionalProperties: false,
              },
            },
          },
          required: ['edits'],
          additionalProperties: false,
        },
        run: async (args) => {
          this.beforeChange()
          const raw = Array.isArray(args.edits) ? args.edits : null
          if (!raw || raw.length < 1 || raw.length > 32) throw new Refused('edits lists 1 to 32 edits')
          const edits: TextEdit[] = raw.map((r) => {
            const e = object(r)
            const m = parseMatch(e.match, this.version)
            const align = e.align ?? 'start'
            if (align !== 'start' && align !== 'end' && align !== 'center') throw new Refused('align is start, end or center')
            return { ...m, text: text(e.newText, 'newText', 2000, { empty: true }).replace(/\s*\n\s*/g, ' '), align: align as Align }
          })
          const doc = await load(this.current)
          if (edits.some((e) => e.page > doc.getPageCount())) throw new Refused('match is an id from pdf_find_text')
          const changed = await new TextEditor(doc).replace(edits)
          const version = await this.store(await doc.save())
          return json({ version, changed })
        },
      },
      {
        name: 'pdf_add_text',
        description:
          'PDF: write new text on a page, as a new version. x and y are points from the top left corner of the page, y at the baseline of the first line (pdf_find_text tells where existing text stands); lines break at \\n. style picks the font: sans (default), serif or mono, with bold and italic.',
        parameters: {
          type: 'object',
          properties: {
            page: { type: 'integer', minimum: 1 },
            x: { type: 'number', minimum: 0 },
            y: { type: 'number', minimum: 0 },
            text: { type: 'string', minLength: 1, maxLength: 4000 },
            size: { type: 'number', minimum: 4, maximum: 96, description: 'Font size in points; 11 unless set' },
            style: { type: 'string', enum: ['sans', 'serif', 'mono'] },
            bold: { type: 'boolean' },
            italic: { type: 'boolean' },
            color: { type: 'string', description: 'Hex colour like #1F2937; black unless set' },
          },
          required: ['page', 'x', 'y', 'text'],
          additionalProperties: false,
        },
        run: async (args) => {
          this.beforeChange()
          const doc = await load(this.current)
          const page = integer(args.page, 'page', { min: 1, max: doc.getPageCount() })
          const { width, height } = doc.getPage(page - 1).getCropBox()
          const x = typeof args.x === 'number' && args.x >= 0 && args.x <= width ? args.x : null
          const y = typeof args.y === 'number' && args.y >= 0 && args.y <= height ? args.y : null
          if (x === null || y === null) throw new Refused(`x is 0 to ${Math.round(width)} and y 0 to ${Math.round(height)} points on this page`)
          const size = typeof args.size === 'number' && args.size >= 4 && args.size <= 96 ? args.size : args.size === undefined ? 11 : null
          if (size === null) throw new Refused('size is 4 to 96 points')
          const family = args.style === 'serif' ? 'Times' : args.style === 'mono' ? 'Courier' : 'Helvetica'
          const style = `${family}${args.bold === true ? ' Bold' : ''}${args.italic === true ? ' Italic' : ''}`
          const added = await new TextEditor(doc).add({ page, x, y, text: text(args.text, 'text', 4000), size, style, color: color(args.color) })
          const version = await this.store(await doc.save())
          return json({ version, added })
        },
      },
      {
        name: 'pdf_fill_form',
        description:
          'PDF: fill form fields by their names (pdf_overview lists them): text for text fields, true or false for checkboxes, one of the options for dropdowns and radio buttons; as a new version.',
        parameters: {
          type: 'object',
          properties: { values: { type: 'object', additionalProperties: true, description: 'Field name → value' } },
          required: ['values'],
          additionalProperties: false,
        },
        run: async (args) => {
          this.beforeChange()
          const values = args.values
          if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Refused('values maps field names to values')
          const filled = await fill(this.current, values as Record<string, unknown>)
          const version = await this.store(filled.bytes)
          return json({ version, filled: filled.filled })
        },
      },
      {
        name: 'pdf_rotate_pages',
        description: 'PDF: turn pages by 90, 180, 270 or -90 degrees clockwise, as a new version.',
        parameters: {
          type: 'object',
          properties: { pages, degrees: { type: 'integer', enum: [90, 180, 270, -90] } },
          required: ['pages', 'degrees'],
          additionalProperties: false,
        },
        run: async (args) => {
          this.beforeChange()
          const by = typeof args.degrees === 'number' ? args.degrees : NaN
          const version = await this.store(await rotate(this.current, numbers(args.pages, 'pages'), by))
          return json({ version })
        },
      },
      {
        name: 'pdf_remove_pages',
        description: 'PDF: remove pages, as a new version; earlier versions keep them. A PDF keeps at least one page.',
        parameters: { type: 'object', properties: { pages }, required: ['pages'], additionalProperties: false },
        run: async (args) => {
          this.beforeChange()
          const list = numbers(args.pages, 'pages')
          const version = await this.store(await remove(this.current, list))
          return json({ version, removed: new Set(list).size })
        },
      },
      {
        name: 'pdf_move_pages',
        description: 'PDF: put the pages in a new order, given as every page number once in its new place (e.g. [3, 1, 2]), as a new version.',
        parameters: {
          type: 'object',
          properties: { order: { ...pages, description: 'Every page number once, in the new order' } },
          required: ['order'],
          additionalProperties: false,
        },
        run: async (args) => {
          this.beforeChange()
          const version = await this.store(await reorder(this.current, numbers(args.order, 'order')))
          return json({ version })
        },
      },
    ]
  }
}

/** The app's actions these steps take the place of while a PDF is open beside the assistant. */
export const REPLACES = ['rotatePages', 'removePages', 'movePages', 'fillForm']
