import { f } from '@openbase/app-sdk'
import { createWorker, defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { create, fileName, open, settled, type Saved, type Source } from './files'
import { emptyWorkbook, sheetName } from './write-xlsx'
import { parseRows, readSheet, writeCells } from './xlsx'

const file = f.string({ maxLength: 100, label: 'File', description: 'Id of the spreadsheet in the drive (from listSpreadsheets, createSpreadsheet, the open dialog, or the open editor page /edit/<id>)' })
const document = f.document({ formats: ['xlsx'], label: 'Document', description: 'A grant for a spreadsheet another app holds, as the shell or the assistant hands it over; instead of file' })
const source = (input: Source): Source => ({ file: input.file, document: input.document })
const sheet = f.string({ maxLength: 100, label: 'Sheet', description: 'Sheet name; without it the first sheet' })
const rowsText =
  'Rows as tab-separated text (as copied from a spreadsheet) or CSV with , or ; and "quotes"; each value as typed into a cell: numbers with a dot as decimal point, = starts a formula, an empty value clears the cell'

function writable(opened: { writable: boolean; name: string }) {
  if (!opened.writable) throw new OpenBaseError(403, 'forbidden', `You may only read ${opened.name}`)
}

const result = (saved: Saved) =>
  saved.status === 'saved' ? { status: 'saved' as const, file: saved.file, version: saved.version } : { status: 'approval_required' as const, approvalId: saved.approvalId, reason: saved.reason }

const listSpreadsheets = defineAction(
  app,
  {
    description: 'Lists the Excel spreadsheets (.xlsx) in the drive the person may read, newest first, each with the name of its folder (place); with query only those whose name holds every word of it',
    effect: 'read',
    input: { query: f.string({ maxLength: 200, label: 'Search', description: 'Words the file name holds' }) },
  },
  async (input, ctx) => {
    const words = (input.query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const [listed, folders] = await Promise.all([ctx.drive.list('file', { format: 'xlsx' }), ctx.drive.list('folder')])
    const files = listed
      .filter((e) => !e.attachedTo)
      .filter((e) => words.every((w) => String(e.name).toLowerCase().includes(w)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const places = new Map(folders.map((d) => [d.id, String(d.name)]))
    return {
      spreadsheets: files.map((e) => ({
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

const createSpreadsheet = defineAction(
  app,
  {
    description: `Creates a new Excel spreadsheet in the drive with one sheet, empty or filled from rows (${rowsText}); the first row is bold unless header is false`,
    effect: 'write',
    input: {
      title: f.string({ required: true, maxLength: 180, label: 'Title', description: 'Becomes the file name' }),
      rows: f.text({ maxLength: 100_000, label: 'Rows', description: rowsText }),
      sheet: f.string({ maxLength: 31, label: 'Sheet name', description: 'Name of the sheet; default Sheet1' }),
      header: f.boolean({ label: 'Header row', description: 'Make the first row bold; on unless false' }),
      folder: f.string({ maxLength: 100, label: 'Folder', description: 'Id of a drive folder; without it the file goes to the person’s own files' }),
    },
  },
  async (input, ctx) => {
    const title = input.title.trim()
    if (!title) throw new OpenBaseError(400, 'invalid_input', 'title is empty')
    let bytes = emptyWorkbook({ sheet: sheetName(input.sheet), title })
    const rows = parseRows(input.rows ?? '')
    if (rows.length) bytes = (await writeCells(bytes, { rows, boldFirstRow: input.header !== false })).bytes
    const name = fileName(title)
    return { ...result(await create(ctx, name, bytes, input.folder)), name }
  },
)

const readSpreadsheet = defineAction(
  app,
  {
    description:
      'Reads a spreadsheet as Markdown tables with row numbers and column letters (every sheet, or one sheet, or a range like A1:D20); for a range also every cell with its shown text and formula; plus the sheets and the version a later change refers to',
    effect: 'read',
    input: {
      file,
      document,
      sheet,
      range: f.string({ maxLength: 40, label: 'Range', description: 'Cells like A1:D20 on the sheet; without it the whole sheet or workbook' }),
      maxRows: f.number({ integer: true, min: 1, max: 2000, label: 'Rows', description: 'Rows per sheet in the Markdown at most; default 200' }),
    },
  },
  async (input, ctx) => {
    const opened = await open(ctx, source(input))
    const read = await readSheet(opened.bytes, { sheet: input.sheet, range: input.range, ...(input.maxRows != null ? { maxRows: input.maxRows } : {}) })
    return { name: opened.name, version: opened.version, writable: opened.writable, ...read }
  },
)

const setCells = defineAction(
  app,
  {
    description: `Writes values and formulas into a spreadsheet from a cell on (default A1), as one change that recalculates the workbook. ${rowsText}`,
    effect: 'write',
    input: {
      file,
      document,
      sheet,
      at: f.string({ maxLength: 12, label: 'From cell', description: 'Top-left cell like B2; default A1' }),
      rows: f.text({ required: true, maxLength: 100_000, label: 'Rows', description: rowsText }),
      version: f.number({ integer: true, min: 1, label: 'Version', description: 'The drive version read before; the change is refused if the file moved on' }),
    },
  },
  async (input, ctx) => {
    const opened = await open(ctx, source(input))
    writable(opened)
    if (input.version != null && opened.version !== null && input.version !== opened.version) {
      throw new OpenBaseError(409, 'conflict', `${opened.name} is at version ${opened.version} now, not ${input.version}; read it again`)
    }
    const written = await writeCells(opened.bytes, { sheet: input.sheet, at: input.at, rows: parseRows(input.rows) })
    return { ...result(await opened.save(written.bytes)), sheet: written.sheet, range: written.range, changed: written.changed }
  },
)

const renameSpreadsheet = defineAction(
  app,
  {
    description: 'Renames a spreadsheet in the drive; .xlsx is added when the new name lacks it',
    effect: 'write',
    input: {
      file: f.string({ required: true, maxLength: 100, label: 'File', description: 'Id of the spreadsheet in the drive' }),
      name: f.string({ required: true, maxLength: 200, label: 'New name' }),
    },
  },
  async (input, ctx) => {
    const entry = await ctx.drive.read(input.file)
    if (!entry || entry.type !== 'file' || entry.format !== 'xlsx') throw new OpenBaseError(404, 'not_found', 'No such spreadsheet in your drive, or you may not read it')
    const name = fileName(input.name)
    const outcome = settled(await ctx.drive.command('files.renameFile', { file: input.file, name }))
    return outcome.status === 'ok' ? { status: 'saved' as const, file: input.file, name } : { status: 'approval_required' as const, approvalId: outcome.approvalId, reason: outcome.reason }
  },
)

export default createWorker(app, {
  actions: { listSpreadsheets, createSpreadsheet, readSpreadsheet, setCells, renameSpreadsheet },
})
