import { initWasm, openWorkbook, type WorkbookHandle, type XlsxEditFailure, type XlsxSheetEntry } from '@betteroffice/xlsx'
import { OpenBaseError } from '@openbase/app-sdk/server'

/** Excel's grid: 1,048,576 rows by 16,384 columns. */
const MAX_ROWS = 1_048_576
const MAX_COLS = 16_384
/** Cells one action writes at most. */
export const MAX_CELLS = 50_000

export type Sheet = { index: number; name: string; editable: boolean }
export type CellRead = { a1: string; text: string; formula: string | null }

async function withWorkbook<T>(bytes: Uint8Array, work: (h: WorkbookHandle) => T | Promise<T>): Promise<T> {
  await initWasm()
  let h: WorkbookHandle
  try {
    h = openWorkbook(bytes)
  } catch {
    throw new OpenBaseError(400, 'unreadable', 'The file is not a readable Excel workbook (.xlsx)')
  }
  try {
    return await work(h)
  } finally {
    h.dispose()
  }
}

function refused(failure: XlsxEditFailure, fallback: string): never {
  const code = failure.code
  if (code === 'locked-target' || code === 'read-only') throw new OpenBaseError(403, code, failure.message || 'Those cells are protected')
  if (code === 'missing-target') throw new OpenBaseError(404, code, failure.message || 'No such sheet or range')
  if (code === 'limit-exceeded') throw new OpenBaseError(413, code, failure.message || 'Too much at once')
  throw new OpenBaseError(400, code, failure.message || fallback)
}

function catalog(h: WorkbookHandle): { version: string; sheets: (XlsxSheetEntry & { index: number })[] } {
  const read = h.readCells({ ranges: [] })
  if (!read.ok) refused(read.failure, 'The workbook could not be read')
  return { version: read.version, sheets: read.sheets.map((s, index) => ({ ...s, index })) }
}

/** A sheet by name (any case), or the first sheet. */
function pick(h: WorkbookHandle, name: string | null | undefined) {
  const { version, sheets } = catalog(h)
  if (!sheets.length) throw new OpenBaseError(400, 'no_sheets', 'The workbook has no sheets')
  if (name == null || name === '') return { version, sheet: sheets[0]!, sheets }
  const wanted = name.trim().toLowerCase()
  const sheet = sheets.find((s) => s.name.toLowerCase() === wanted)
  if (!sheet) throw new OpenBaseError(404, 'no_such_sheet', `No sheet "${name}"; the sheets are ${sheets.map((s) => s.name).join(', ')}`)
  return { version, sheet, sheets }
}

const COLUMN = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/

/** Zero-based row and column of an A1 cell. */
export function cellAt(a1: string): { row: number; col: number } {
  const m = COLUMN.exec(a1.trim())
  if (!m) throw new OpenBaseError(400, 'invalid_cell', `"${a1}" is not a cell like A1`)
  let col = 0
  for (const ch of m[1]!.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64)
  const row = Number(m[2])
  if (row < 1 || row > MAX_ROWS || col > MAX_COLS) throw new OpenBaseError(400, 'invalid_cell', `${a1} lies outside the sheet`)
  return { row: row - 1, col: col - 1 }
}

export function columnName(col: number): string {
  let n = col + 1
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

const a1Of = (row: number, col: number) => `${columnName(col)}${row + 1}`

/**
 * Rows from pasted text: tab-separated when any line has a tab (what a
 * spreadsheet copies), otherwise CSV with `,` or `;` and quotes.
 */
export function parseRows(text: string): string[][] {
  const body = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  if (!body) return []
  if (body.includes('\t')) return body.split('\n').map((line) => line.split('\t'))
  const first = body.split('\n', 1)[0]!
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === sep) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  row.push(cell)
  rows.push(row)
  return rows
}

/** The sheets of a workbook. */
export async function sheetsOf(bytes: Uint8Array): Promise<Sheet[]> {
  return withWorkbook(bytes, (h) => catalog(h).sheets.map((s) => ({ index: s.index, name: s.name, editable: s.editable })))
}

/**
 * A sheet (or a range of it) as Markdown tables, plus, for a range, every
 * cell with its formatted text and formula.
 */
export async function readSheet(
  bytes: Uint8Array,
  opts: { sheet?: string | null; range?: string | null; maxRows?: number },
): Promise<{ sheets: Sheet[]; sheet: string | null; markdown: string; truncated: boolean; cells?: CellRead[][] }> {
  return withWorkbook(bytes, (h) => {
    const { sheet, sheets } = pick(h, opts.sheet)
    const whole = opts.sheet == null && !opts.range
    const range = opts.range?.trim().toUpperCase() || undefined
    const exported = h.exportMarkdown(whole ? {} : { scope: [{ sheet: sheet.index, ...(range ? { range } : {}) }] }, { maxRows: opts.maxRows ?? 200 })
    if (!exported.ok) throw new OpenBaseError(400, exported.failure.code, exported.failure.message)
    let cells: CellRead[][] | undefined
    if (range) {
      const read = h.readCells({ ranges: [{ sheetId: sheet.sheetId, range: { kind: 'a1', a1: range } }] })
      if (!read.ok) refused(read.failure, `${range} could not be read`)
      cells = read.ranges[0]!.cells.map((row) => row.map((c) => ({ a1: c.a1, text: c.displayText, formula: c.formula })))
    }
    return {
      sheets: sheets.map((s) => ({ index: s.index, name: s.name, editable: s.editable })),
      sheet: whole ? null : sheet.name,
      markdown: exported.content.markdown,
      truncated: exported.content.truncated,
      ...(cells ? { cells } : {}),
    }
  })
}

/**
 * Writes rows into a sheet from a cell on, each value as a person would
 * type it: numbers, dates and percentages are parsed, `=` starts a formula,
 * an empty value clears the cell. Rows shorter than the longest are padded
 * with empty values, so the whole rectangle is written.
 */
export async function writeCells(
  bytes: Uint8Array,
  opts: { sheet?: string | null; at?: string | null; rows: string[][]; boldFirstRow?: boolean },
): Promise<{ bytes: Uint8Array; range: string; changed: number; sheet: string }> {
  const width = Math.max(0, ...opts.rows.map((r) => r.length))
  if (!opts.rows.length || !width) throw new OpenBaseError(400, 'invalid_input', 'There are no values to write')
  if (opts.rows.length * width > MAX_CELLS) throw new OpenBaseError(413, 'too_many_cells', `At most ${MAX_CELLS} cells at once`)
  const start = cellAt(opts.at || 'A1')
  if (start.row + opts.rows.length > MAX_ROWS || start.col + width > MAX_COLS) throw new OpenBaseError(400, 'invalid_cell', 'The values do not fit on the sheet from there')
  const range = `${a1Of(start.row, start.col)}:${a1Of(start.row + opts.rows.length - 1, start.col + width - 1)}`
  const inputs = opts.rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''))
  return withWorkbook(bytes, (h) => {
    const { version, sheet } = pick(h, opts.sheet)
    if (!sheet.editable) throw new OpenBaseError(403, 'locked-target', `The sheet ${sheet.name} is protected`)
    const target = { sheetId: sheet.sheetId, range: { kind: 'a1' as const, a1: range } }
    const header = { sheetId: sheet.sheetId, range: { kind: 'a1' as const, a1: `${a1Of(start.row, start.col)}:${a1Of(start.row, start.col + width - 1)}` } }
    const result = h.applyEdits({
      expectVersion: version,
      source: 'agent',
      steps: [{ op: 'setCellInputs', target, inputs }, ...(opts.boldFirstRow ? [{ op: 'patchStyle' as const, target: header, patch: { bold: true } }] : [])],
    })
    if (!result.ok) refused(result.failure, 'The values could not be written')
    const changed = result.receipts.reduce((n, r) => n + (r.stepIndex === 0 ? r.changedCells.length : 0), 0)
    return { bytes: h.save(), range, changed, sheet: sheet.name }
  })
}
