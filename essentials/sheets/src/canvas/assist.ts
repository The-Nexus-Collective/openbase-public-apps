import { defineXlsxPlugin, type XlsxAsyncEditorApi, type XlsxPluginContext, type XlsxPluginSelection } from '@betteroffice/xlsx-react'
import type { CanvasTool } from '@openbase/app-sdk/canvas'

const MAX_READ = 2000
const MAX_WRITE = 5000
/** What a step may return to the assistant stays below the shell's limit. */
const CHARS = 18_000

type Sheet = { sheetId: string; name: string; editable: boolean }

/** What the assistant needs of the open editor: its api and, through a plugin, the selection and navigation. */
export class SheetAssist {
  private context: XlsxPluginContext<null> | null = null
  private selection: XlsxPluginSelection = null
  private sheets: Sheet[] = []

  constructor(private readonly api: () => XlsxAsyncEditorApi | null) {}

  readonly plugin = defineXlsxPlugin<null>({
    id: 'openbase-assistant',
    createState: () => null,
    initialize: (context) => {
      this.context = context
      this.selection = context.snapshot.selection
      context.onCleanup(() => {
        if (this.context === context) this.context = null
      })
    },
    onEvent: (context, event) => {
      this.context = context
      if (event.type === 'selection-change') this.selection = event.selection
    },
  })

  state(): string {
    const names = this.sheets.map((s) => `"${s.name}"`).join(', ')
    const sheet = this.sheets.find((s) => s.sheetId === this.selection?.sheetId)
    const cells = this.selection?.cells
    const selected = cells
      ? cells.range
        ? rangeA1({ row: cells.range.top, col: cells.range.left }, { row: cells.range.bottom, col: cells.range.right })
        : rangeA1(cells.anchor, cells.focus)
      : null
    return [
      names && `Sheets: ${names}.`,
      sheet && `They are on "${sheet.name}"${selected ? `, ${selected} selected` : ''}.`,
    ]
      .filter(Boolean)
      .join(' ')
  }

  async refresh(): Promise<void> {
    const api = this.api()
    const read = api && (await api.readCells({ ranges: [] }))
    if (read?.ok) this.sheets = read.sheets
  }

  tools(writable: boolean): CanvasTool[] {
    const sheetParam = { type: 'string', description: 'Name of the sheet; defaults to the one they are on' }
    const read: CanvasTool = {
      name: 'read_cells',
      description: `Reads a range of the open spreadsheet, e.g. A1:H40: each filled cell with its value and formula. At most ${MAX_READ} cells per call.`,
      parameters: {
        type: 'object',
        properties: { range: { type: 'string', description: 'A1 range like A1:H40 or one cell like C3' }, sheet: sheetParam },
        required: ['range'],
      },
      run: (args) => this.read(args),
    }
    if (!writable) return [read]
    const write: CanvasTool = {
      name: 'set_cells',
      description:
        'Writes cells of the open spreadsheet, row by row from a start cell, as the person would type them: numbers, text, dates, or formulas starting with =. "" empties a cell. They see the cells change and get selected. Keep labels short (columns keep their width) and format the result with format_cells.',
      parameters: {
        type: 'object',
        properties: {
          start: { type: 'string', description: 'Top-left cell, e.g. B2' },
          rows: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: 'Rows of cell inputs, e.g. [["Month","Revenue"],["Jan","1200"],["Total","=SUM(B2:B13)"]]' },
          sheet: sheetParam,
        },
        required: ['start', 'rows'],
      },
      run: (args) => this.write(args),
    }
    const format: CanvasTool = {
      name: 'format_cells',
      description:
        'Formats a range of the open spreadsheet as the person would with the toolbar: bold or italic text, font size, text and fill color, alignment, wrapping, borders and the number format (e.g. currency for amounts). Give only what should change. Use it after set_cells so tables read well: bold headers and totals, amounts as currency, a border under headers.',
      parameters: {
        type: 'object',
        properties: {
          range: { type: 'string', description: 'A1 range like A1:D1 or one cell like B12' },
          sheet: sheetParam,
          bold: { type: 'boolean' },
          italic: { type: 'boolean' },
          fontSize: { type: 'number', description: 'Points, e.g. 14 for a title' },
          textColor: { type: 'string', description: '#rrggbb' },
          fillColor: { type: 'string', description: '#rrggbb, e.g. a light #e8f0fe behind headers' },
          align: { type: 'string', enum: ['left', 'center', 'right'] },
          wrap: { type: 'boolean', description: 'Wrap long text inside the cell instead of running over the next one' },
          border: { type: 'string', enum: ['all', 'outer', 'top', 'bottom', 'none'], description: 'Where to draw thin lines' },
          numberFormat: {
            type: 'string',
            description: 'number, currency, percent, date, time, plainText or automatic; or an Excel pattern such as #,##0.00 €',
          },
        },
        required: ['range'],
      },
      run: (args) => this.format(args),
    }
    return [read, write, format]
  }

  private async sheet(name: unknown): Promise<Sheet | string> {
    await this.refresh()
    if (typeof name === 'string' && name.trim()) {
      const found = this.sheets.find((s) => s.name === name) ?? this.sheets.find((s) => s.name.toLowerCase() === name.trim().toLowerCase())
      return found ?? `There is no sheet "${name}". Sheets: ${this.sheets.map((s) => `"${s.name}"`).join(', ')}.`
    }
    return this.sheets.find((s) => s.sheetId === this.selection?.sheetId) ?? this.sheets[0] ?? 'The workbook has no sheets.'
  }

  private async read(args: unknown): Promise<string> {
    const { range, sheet: name } = (args ?? {}) as { range?: unknown; sheet?: unknown }
    const api = this.api()
    if (!api) return 'The spreadsheet is still opening.'
    const box = typeof range === 'string' ? parseRange(range) : null
    if (!box) return 'Give the range in A1 form, e.g. A1:H40.'
    if ((box.bottom - box.top + 1) * (box.right - box.left + 1) > MAX_READ) return `That range has more than ${MAX_READ} cells; read it in parts.`
    const sheet = await this.sheet(name)
    if (typeof sheet === 'string') return sheet
    const read = await api.readCells({ ranges: [{ sheetId: sheet.sheetId, range: { kind: 'a1', a1: rangeA1(box.start, box.end) } }] })
    if (!read.ok) return refusal(read)
    const lines = (read.ranges[0]?.cells ?? [])
      .flat()
      .filter((c) => c.value.kind !== 'empty' || c.formula)
      .map((c) => `${c.a1}: ${c.formula ? `=${c.formula} → ${c.displayText}` : JSON.stringify(c.displayText)}`)
    const out = [`Sheet "${sheet.name}", ${rangeA1(box.start, box.end)}:`]
    let size = out[0]!.length
    for (const line of lines) {
      if (size + line.length > CHARS) {
        out.push(`… stopped before ${line.split(':')[0]}; read the rest as a smaller range.`)
        break
      }
      out.push(line)
      size += line.length + 1
    }
    if (!lines.length) out.push('(all empty)')
    return out.join('\n')
  }

  private async write(args: unknown): Promise<string> {
    const { start, rows, sheet: name } = (args ?? {}) as { start?: unknown; rows?: unknown; sheet?: unknown }
    const api = this.api()
    if (!api) return 'The spreadsheet is still opening.'
    const at = typeof start === 'string' ? parseCell(start) : null
    if (!at) return 'Give the start cell in A1 form, e.g. B2.'
    if (!Array.isArray(rows) || !rows.length || !rows.every((r) => Array.isArray(r) && r.length && r.every((v) => typeof v === 'string' || typeof v === 'number'))) {
      return 'rows must be a list of rows, each a list of cell inputs as text.'
    }
    const inputs = (rows as unknown[][]).map((r) => r.map(String))
    if (inputs.reduce((n, r) => n + r.length, 0) > MAX_WRITE) return `Write at most ${MAX_WRITE} cells per call.`
    const sheet = await this.sheet(name)
    if (typeof sheet === 'string') return sheet
    if (!sheet.editable) return `"${sheet.name}" cannot be edited.`
    const width = Math.max(...inputs.map((r) => r.length))
    const end = { row: at.row + inputs.length - 1, col: at.col + width - 1 }
    const request = {
      expectVersion: await api.version(),
      source: 'agent' as const,
      steps: inputs.map((row, i) => ({
        op: 'setCellInputs' as const,
        target: { sheetId: sheet.sheetId, range: { kind: 'a1' as const, a1: rangeA1({ row: at.row + i, col: at.col }, { row: at.row + i, col: at.col + row.length - 1 }) } },
        inputs: [row],
      })),
    }
    // A refused batch stays in the editor's log and breaks its recovery; check first.
    const check = await api.validateEdits(request)
    if (!check.ok) return refusal(check)
    const result = await api.applyEdits(request)
    if (!result.ok) return refusal(result)
    void this.context?.run((context) =>
      context.navigation
        .selectCells({ sheetId: sheet.sheetId, selection: { anchor: at, focus: end } }, { expectVersion: result.version })
        .then(() => undefined),
    )
    const changed = result.receipts.reduce((n, r) => n + r.changedCells.length, 0)
    const moved = result.calculation.changed.length
    return `Wrote ${rangeA1(at, end)} on "${sheet.name}" (${changed} cells changed${moved ? `, ${moved} dependent cells recalculated` : ''}). Read it back to check formula results.`
  }

  private async format(args: unknown): Promise<string> {
    const a = (args ?? {}) as Format
    const api = this.api()
    if (!api) return 'The spreadsheet is still opening.'
    const box = typeof a.range === 'string' ? parseRange(a.range) : null
    if (!box) return 'Give the range in A1 form, e.g. A1:D1.'
    const patch: Record<string, unknown> = {}
    if (typeof a.bold === 'boolean') patch.bold = a.bold
    if (typeof a.italic === 'boolean') patch.italic = a.italic
    if (typeof a.fontSize === 'number' && a.fontSize >= 6 && a.fontSize <= 72) patch.fontSize = a.fontSize
    for (const key of ['textColor', 'fillColor'] as const) {
      if (a[key] === undefined) continue
      if (typeof a[key] !== 'string' || !COLOR.test(a[key])) return `${key} must be a color like #1a73e8.`
      patch[key] = a[key]
    }
    if (a.align !== undefined) {
      if (a.align !== 'left' && a.align !== 'center' && a.align !== 'right') return 'align is left, center or right.'
      patch.horizontalAlignment = a.align
    }
    if (typeof a.wrap === 'boolean') patch.textWrapping = a.wrap ? 'wrap' : 'overflow'
    if (a.border !== undefined) {
      if (!['all', 'outer', 'top', 'bottom', 'none'].includes(String(a.border))) return 'border is all, outer, top, bottom or none.'
      patch.border = { preset: a.border, style: 'solid' }
    }
    let format: (typeof FORMATS)[number] | { type: 'custom'; pattern: string } | null = null
    if (typeof a.numberFormat === 'string' && a.numberFormat.trim()) {
      const f = a.numberFormat.trim()
      format = (FORMATS as readonly string[]).includes(f) ? (f as (typeof FORMATS)[number]) : { type: 'custom', pattern: f.slice(0, 100) }
    }
    if (!Object.keys(patch).length && !format) return 'Say what to change, e.g. bold, fillColor or numberFormat.'
    const sheet = await this.sheet(a.sheet)
    if (typeof sheet === 'string') return sheet
    if (!sheet.editable) return `"${sheet.name}" cannot be edited.`
    const target = { sheetId: sheet.sheetId, range: { kind: 'a1' as const, a1: rangeA1(box.start, box.end) } }
    const request = {
      expectVersion: await api.version(),
      source: 'agent' as const,
      steps: [
        ...(Object.keys(patch).length ? [{ op: 'patchStyle' as const, target, patch }] : []),
        ...(format ? [{ op: 'setNumberFormat' as const, target, format }] : []),
      ],
    }
    const check = await api.validateEdits(request)
    if (!check.ok) return refusal(check)
    const result = await api.applyEdits(request)
    if (!result.ok) return refusal(result)
    return `Formatted ${rangeA1(box.start, box.end)} on "${sheet.name}".`
  }
}

const FORMATS = ['automatic', 'plainText', 'number', 'percent', 'scientific', 'currency', 'date', 'time'] as const
const COLOR = /^#[0-9a-fA-F]{6}$/

type Cell = { row: number; col: number }
type Format = {
  range?: unknown; sheet?: unknown; bold?: unknown; italic?: unknown; fontSize?: unknown; textColor?: unknown; fillColor?: unknown
  align?: unknown; wrap?: unknown; border?: unknown; numberFormat?: unknown
}

function refusal(result: { failure: { code: string; message: string } }): string {
  return `Refused (${result.failure.code}): ${result.failure.message}`
}

function column(col: number): string {
  let s = ''
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

function cellA1(c: Cell): string {
  return `${column(c.col)}${c.row + 1}`
}

function rangeA1(a: Cell, b: Cell): string {
  const from = cellA1({ row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) })
  const to = cellA1({ row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) })
  return from === to ? from : `${from}:${to}`
}

function parseCell(text: string): Cell | null {
  const m = /^\s*\$?([A-Za-z]{1,3})\$?(\d{1,7})\s*$/.exec(text)
  if (!m) return null
  const col = [...m[1]!.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
  const row = Number(m[2]) - 1
  return row >= 0 ? { row, col } : null
}

function parseRange(text: string): { start: Cell; end: Cell; top: number; left: number; bottom: number; right: number } | null {
  const [a, b = a] = text.split(':')
  const start = parseCell(a ?? '')
  const end = parseCell(b ?? '')
  if (!start || !end) return null
  return {
    start,
    end,
    top: Math.min(start.row, end.row),
    left: Math.min(start.col, end.col),
    bottom: Math.max(start.row, end.row),
    right: Math.max(start.col, end.col),
  }
}
