import { f } from '@openbase/app-sdk'
import { createWorker, defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { create, fileName, open, refusing, settled, type Saved, type Source } from './files'
import { extract, fill, info, merge, remove, reorder, rotate, write } from './pdf'

const file = f.string({ maxLength: 100, label: 'File', description: 'Id of the PDF in the drive (from listPdfs, createPdf, the open dialog, or the open page /open/<id>)' })
const document = f.document({ formats: ['pdf'], label: 'Document', description: 'A grant for a PDF another app holds, as the shell or the assistant hands it over; instead of file' })
const version = f.number({ integer: true, min: 1, label: 'Version', description: 'The version of the drive file the change was decided on (from readPdf); refused when the file has another one now' })
const pages = f.json<number[]>({ required: true, label: 'Pages', description: 'Page numbers as people count them, from 1' })
const folder = f.string({ maxLength: 100, label: 'Folder', description: 'Id of a drive folder; without it the new file goes to the person’s own files' })

const source = (input: Source): Source => ({ file: input.file, document: input.document, version: input.version })
const numbers = (v: unknown, what: string): number[] => {
  if (!Array.isArray(v) || !v.every((n) => typeof n === 'number')) throw new OpenBaseError(400, 'invalid_input', `${what} is a list of page numbers, e.g. [1, 3]`)
  return v as number[]
}
const result = (saved: Saved) =>
  saved.status === 'saved' ? { status: 'saved' as const, file: saved.file, version: saved.version } : { status: 'approval_required' as const, approvalId: saved.approvalId, reason: saved.reason }

const listPdfs = defineAction(
  app,
  {
    description: 'Lists the PDFs in the drive the person may read, newest first, each with the name of its folder (place); with query only those whose name holds every word of it',
    effect: 'read',
    input: { query: f.string({ maxLength: 200, label: 'Search', description: 'Words the file name holds' }) },
  },
  async (input, ctx) => {
    const words = (input.query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const [entries, folders] = await Promise.all([ctx.drive.list('file', { format: 'pdf' }), ctx.drive.list('folder')])
    const files = entries
      .filter((e) => !e.attachedTo)
      .filter((e) => words.every((w) => String(e.name).toLowerCase().includes(w)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const places = new Map(folders.map((d) => [d.id, String(d.name)]))
    return {
      pdfs: files.map((e) => ({
        id: e.id,
        name: String(e.name),
        folder: typeof e.folder === 'string' ? e.folder : null,
        place: typeof e.folder === 'string' ? (places.get(e.folder) ?? null) : null,
        size: Number(e.size ?? 0),
        version: e.version,
        updatedAt: e.updatedAt,
        createdBy: e.createdBy,
      })),
    }
  },
)

const renamePdf = defineAction(
  app,
  {
    description: 'Renames a PDF in the drive; .pdf is added when the new name lacks it',
    effect: 'write',
    input: {
      file: f.string({ required: true, maxLength: 100, label: 'File', description: 'Id of the PDF in the drive' }),
      name: f.string({ required: true, maxLength: 200, label: 'New name' }),
    },
  },
  async (input, ctx) => {
    const entry = await ctx.drive.read(input.file)
    if (!entry || entry.type !== 'file' || entry.format !== 'pdf') throw new OpenBaseError(404, 'not_found', 'No such PDF in your drive, or you may not read it')
    const name = fileName(input.name)
    const outcome = settled(await ctx.drive.command('files.renameFile', { file: input.file, name }))
    return outcome.status === 'ok' ? { status: 'saved' as const, file: input.file, name } : { status: 'approval_required' as const, approvalId: outcome.approvalId, reason: outcome.reason }
  },
)

const createPdf = defineAction(
  app,
  {
    description:
      'Creates a new PDF (A4) in the drive from a title and plain text: blank lines separate paragraphs, lines starting with "# " or "## " are headings, a paragraph of "---" starts a new page. Letters the standard PDF fonts lack are written without their accents',
    effect: 'write',
    input: {
      title: f.string({ required: true, maxLength: 180, label: 'Title', description: 'Becomes the file name and the heading of the first page' }),
      content: f.text({ maxLength: 100_000, label: 'Text', description: 'The body; empty for a page with the title only' }),
      folder,
    },
  },
  async (input, ctx) => {
    const title = input.title.trim()
    if (!title) throw new OpenBaseError(400, 'invalid_input', 'title is empty')
    const name = fileName(title)
    return { ...result(await create(ctx, name, await write(title, input.content ?? ''), input.folder)), name }
  },
)

const readPdf = defineAction(
  app,
  {
    description:
      'Reads a PDF: its pages (number, size in points, rotation), title and author, its form fields with their values and options, the version a later change refers to, and for drive files a window of its text (from, maxChars; text.next continues)',
    effect: 'read',
    input: {
      file,
      document,
      from: f.number({ integer: true, min: 0, label: 'From', description: 'Where the text window starts, in characters' }),
      maxChars: f.number({ integer: true, min: 100, max: 50_000, label: 'Characters', description: 'How much text at most; 8000 unless set' }),
    },
  },
  async (input, ctx) =>
    refusing(async () => {
      const opened = await open(ctx, source(input))
      const text = opened.file ? await ctx.drive.readText(opened.file, { from: input.from ?? 0, maxChars: input.maxChars ?? 8000 }) : null
      return {
        name: opened.name,
        version: opened.version,
        writable: opened.writable,
        ...(await info(opened.bytes)),
        text: !text
          ? { status: 'unavailable' as const }
          : text.status === 'ready'
            ? { status: 'ready' as const, text: text.text, from: text.from, to: text.to, total: text.total, next: text.next ?? null }
            : { status: text.status },
      }
    }),
)

const rotatePages = defineAction(
  app,
  {
    description: 'Turns pages of a PDF by 90, 180, 270 or -90 degrees (clockwise) and saves it as a new version',
    effect: 'write',
    input: { file, document, version, pages, degrees: f.number({ required: true, integer: true, label: 'Degrees', description: '90, 180, 270 or -90' }) },
  },
  async (input, ctx) =>
    refusing(async () => {
      const opened = await open(ctx, source(input))
      return result(await opened.save(await rotate(opened.bytes, numbers(input.pages, 'pages'), input.degrees)))
    }),
)

const removePages = defineAction(
  app,
  {
    description: 'Removes pages from a PDF and saves it as a new version; earlier versions keep them. A PDF keeps at least one page',
    effect: 'write',
    input: { file, document, version, pages },
  },
  async (input, ctx) =>
    refusing(async () => {
      const opened = await open(ctx, source(input))
      const removed = numbers(input.pages, 'pages')
      return { ...result(await opened.save(await remove(opened.bytes, removed))), removed: [...new Set(removed)].length }
    }),
)

const movePages = defineAction(
  app,
  {
    description: 'Puts the pages of a PDF in a new order, given as every page number once in its new place (e.g. [3, 1, 2]), and saves it as a new version',
    effect: 'write',
    input: { file, document, version, order: f.json<number[]>({ required: true, label: 'Order', description: 'Every page number once, in the new order' }) },
  },
  async (input, ctx) =>
    refusing(async () => {
      const opened = await open(ctx, source(input))
      return result(await opened.save(await reorder(opened.bytes, numbers(input.order, 'order'))))
    }),
)

const fillForm = defineAction(
  app,
  {
    description:
      'Fills form fields of a PDF by their names (readPdf lists them): text for text fields, true or false for checkboxes, one of the options for dropdowns and radio buttons; saves it as a new version',
    effect: 'write',
    input: { file, document, version, values: f.json<Record<string, unknown>>({ required: true, label: 'Values', description: 'Field name → value' }) },
  },
  async (input, ctx) =>
    refusing(async () => {
      const values = input.values
      if (!values || typeof values !== 'object' || Array.isArray(values)) throw new OpenBaseError(400, 'invalid_input', 'values maps field names to values')
      const opened = await open(ctx, source(input))
      const filled = await fill(opened.bytes, values)
      return { ...result(await opened.save(filled.bytes)), filled: filled.filled }
    }),
)

const extractPages = defineAction(
  app,
  {
    description: 'Makes a new PDF in the drive from some pages of a PDF, in the order given; the PDF itself stays as it is',
    effect: 'write',
    input: { file, document, pages, title: f.string({ required: true, maxLength: 180, label: 'Name', description: 'Name of the new PDF' }), folder },
  },
  async (input, ctx) =>
    refusing(async () => {
      const opened = await open(ctx, source(input))
      const name = fileName(input.title)
      return { ...result(await create(ctx, name, await extract(opened.bytes, numbers(input.pages, 'pages')), input.folder)), name }
    }),
)

const mergePdfs = defineAction(
  app,
  {
    description: 'Makes a new PDF in the drive from several PDFs of the drive, one after the other in the order given; the PDFs themselves stay as they are',
    effect: 'write',
    input: {
      files: f.json<string[]>({ required: true, label: 'Files', description: 'Ids of the PDFs in the drive, at least two, in order' }),
      title: f.string({ required: true, maxLength: 180, label: 'Name', description: 'Name of the new PDF' }),
      folder,
    },
  },
  async (input, ctx) =>
    refusing(async () => {
      const ids = input.files
      if (!Array.isArray(ids) || ids.length < 2 || ids.length > 50 || !ids.every((id) => typeof id === 'string')) {
        throw new OpenBaseError(400, 'invalid_input', 'files lists 2 to 50 drive file ids')
      }
      const parts = []
      for (const id of ids) parts.push((await open(ctx, { file: id })).bytes)
      const name = fileName(input.title)
      return { ...result(await create(ctx, name, await merge(parts), input.folder)), name }
    }),
)

export default createWorker(app, { actions: { listPdfs, renamePdf, createPdf, readPdf, rotatePages, removePages, movePages, fillForm, extractPages, mergePdfs } })
