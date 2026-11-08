import { defineXlsxPlugin, type XlsxAsyncEditorApi, type XlsxPluginContext, type XlsxPluginSelection } from '@betteroffice/xlsx-react'
import type { CanvasTool } from '@openbase/app-sdk/canvas'
import { resultText, type SheetAgent } from './agent/tools'
import type { SharedReplica } from './agent/replica'

type Sheet = { sheetId: string; name: string; editable: boolean }
type Target = { sheet?: unknown; range?: unknown }

/** Tools after which the person's selection moves to what Donna changed. */
const SHOWN = new Set(['xlsx_write_range', 'xlsx_format', 'xlsx_sort'])

/**
 * What the assistant needs of the open editor beside Donna's tools: through a
 * plugin, the selection to describe and to move to what she changed.
 */
export class SheetAssist {
  private context: XlsxPluginContext<null> | null = null
  private selection: XlsxPluginSelection = null
  private sheets: Sheet[] = []

  constructor(
    private readonly api: () => XlsxAsyncEditorApi | null,
    private readonly agent: SheetAgent,
    private readonly shared: () => SharedReplica | null,
  ) {}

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
    return this.agent.tools(writable).map((tool) =>
      SHOWN.has(tool.name)
        ? {
            ...tool,
            run: async (args) => {
              const result = await tool.run(args)
              if (!resultText(result).startsWith('Refused')) void this.show(args as Target & { edits?: Target[] })
              return result
            },
          }
        : tool,
    )
  }

  /** Selects the first range Donna changed, once her change is in the editor. */
  private async show(args: Target & { edits?: Target[] }): Promise<void> {
    const first = args.edits?.[0]
    const name = first?.sheet ?? args.sheet
    const range = typeof first?.range === 'string' ? first.range : args.range
    const box = typeof range === 'string' ? parseRange(range) : null
    const api = this.api()
    if (!box || typeof name !== 'string' || !api || !this.context) return
    await this.shared()?.settled()
    await this.refresh()
    const sheet = this.sheets.find((s) => s.name === name) ?? this.sheets[Number(/^sheet:(\d+)$/.exec(name)?.[1] ?? -1)]
    if (!sheet) return
    const version = await api.version()
    await this.context.run((context) =>
      context.navigation.selectCells({ sheetId: sheet.sheetId, selection: { anchor: box.start, focus: box.end } }, { expectVersion: version }).then(() => undefined),
    )
  }
}

type Cell = { row: number; col: number }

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

function parseRange(text: string): { start: Cell; end: Cell } | null {
  const [a, b = a] = text.split(':')
  const start = parseCell(a ?? '')
  const end = parseCell(b ?? '')
  return start && end ? { start, end } : null
}
