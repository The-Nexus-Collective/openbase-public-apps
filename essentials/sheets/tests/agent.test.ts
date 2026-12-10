import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { initWasm, openWorkbook, type WorkbookHandle } from '@betteroffice/xlsx'
import type { CanvasTool } from '@openbase/app-sdk/canvas'
import { emptyWorkbook } from '../server/write-xlsx'
import { writeCells } from '../server/xlsx'
import { SheetHistory, type EditorHistory } from '../src/canvas/agent/history'
import { asyncOf, SharedReplica } from '../src/canvas/agent/replica'
import { resultText, SheetAgent, type SheetAgentHost } from '../src/canvas/agent/tools'

let bytes: Uint8Array

beforeAll(async () => {
  // The app's own packages, or OpenBase.one's repository's where they are hoisted.
  const wasm = ['../node_modules/', '../../../node_modules/']
    .map((at) => new URL(`${at}@betteroffice/xlsx/dist/generated/xlsx_wasm_bg.wasm`, import.meta.url))
    .find((url) => existsSync(url))
  await initWasm(await readFile(wasm!))
  // The browser's OffscreenCanvas and FontFace, which Donna's previews paint with, from a Node canvas.
  const { createCanvas, GlobalFonts } = await import('@napi-rs/canvas')
  class NodeOffscreenCanvas {
    private readonly canvas
    constructor(width: number, height: number) {
      this.canvas = createCanvas(width, height)
    }
    getContext(kind: '2d') {
      return this.canvas.getContext(kind)
    }
    async convertToBlob() {
      return new Blob([new Uint8Array(await this.canvas.encode('png'))], { type: 'image/png' })
    }
  }
  class NodeFontFace {
    constructor(readonly family: string, private readonly data: ArrayBuffer) {}
    async load() {
      GlobalFonts.register(Buffer.from(this.data), this.family)
      return this
    }
  }
  vi.stubGlobal('OffscreenCanvas', NodeOffscreenCanvas)
  vi.stubGlobal('FontFace', NodeFontFace)
  vi.stubGlobal('fonts', new Set())
  bytes = (await writeCells(emptyWorkbook({ sheet: 'Plan' }), { rows: [['Monat', 'Betrag'], ['Januar', '1200']], boldFirstRow: true })).bytes
})

const idle = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  vi.useRealTimers()
})

const host = (over: Partial<SheetAgentHost> = {}): SheetAgentHost => ({
  bytes,
  shared: () => null,
  changed: () => {},
  content: async () => null,
  replace: async () => false,
  ...over,
})

/** The editor's replica, another person's in the room, and Donna beside the editor. */
function together(opts: { replace?: boolean } = {}) {
  const editor = openWorkbook(bytes, { collaborative: true })
  const peer = openWorkbook(bytes, { collaborative: true })
  peer.applyUpdate(editor.encodeStateAsUpdate())
  const own: EditorHistory = {
    can: (kind) => (kind === 'undo' ? editor.historyState().canUndo : editor.historyState().canRedo),
    run: async (kind) => (kind === 'undo' ? editor.undo() : editor.redo()).applied,
  }
  let history: SheetHistory | null = null
  const shared = new SharedReplica(asyncOf(editor), () => history?.personChanged())
  const sent: string[] = []
  shared.replica.onUpdate((update, origin) => {
    sent.push(origin)
    peer.applyUpdate(update)
  })
  let changed = 0
  const replaced: Uint8Array[] = []
  const agent = new SheetAgent(host({
    shared: () => shared,
    changed: () => changed++,
    content: async () => editor.save(),
    replace: async (b) => {
      replaced.push(b)
      return opts.replace ?? true
    },
    undoable: (handle, steps) => history?.agentChanged(handle, steps),
  }))
  history = new SheetHistory(() => own, agent)
  const tools = new Map(agent.tools(true).map((t) => [t.name, t]))
  const run = async (name: string, args: Record<string, unknown>) => resultText(await (tools.get(name) as CanvasTool).run(args))
  const json = async (name: string, args: Record<string, unknown>) => JSON.parse(await run(name, args)) as Record<string, unknown>
  /** What the person types into the editor. */
  const type = (a1: string, input: string) => {
    const sheetId = (editor.readCells({ ranges: [] }) as { sheets: { sheetId: string }[] }).sheets[0]!.sheetId
    editor.applyEdits({ expectVersion: editor.version(), source: 'host', steps: [{ op: 'setCellInputs', target: { sheetId, range: { kind: 'a1', a1 } }, inputs: [[input]] }] })
  }
  return { editor, peer, shared, sent, run, json, changes: () => changed, tools, replaced, history, type }
}

function text(h: WorkbookHandle, a1: string): string {
  const sheetId = h.readCells({ ranges: [] })
  if (!sheetId.ok) throw new Error('unreadable')
  const read = h.readCells({ ranges: [{ sheetId: sheetId.sheets[0]!.sheetId, range: { kind: 'a1', a1 } }] })
  if (!read.ok) throw new Error(read.failure.message)
  return read.ranges[0]!.cells[0]![0]!.displayText
}

describe("Donna's tools in the open spreadsheet", () => {
  it('[A1] offers the tools a collaborative workbook carries out, without the document id', () => {
    const { tools } = together()
    expect([...tools.keys()].sort()).toEqual([
      'xlsx_edit_charts', 'xlsx_edit_conditional_formats', 'xlsx_edit_defined_names', 'xlsx_edit_grid', 'xlsx_edit_sheets',
      'xlsx_find_replace', 'xlsx_format', 'xlsx_list_charts', 'xlsx_list_conditional_formats', 'xlsx_list_defined_names',
      'xlsx_outline', 'xlsx_preview', 'xlsx_read_chart_text', 'xlsx_read_conditional_format_formula', 'xlsx_read_range',
      'xlsx_set_auto_filter', 'xlsx_sort', 'xlsx_write_range',
    ])
    for (const tool of tools.values()) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]{0,47}$/)
      expect(tool.description.length).toBeLessThanOrEqual(1_000)
      expect(JSON.stringify(tool.parameters).length).toBeLessThanOrEqual(8_000)
      expect(Object.keys((tool.parameters as { properties: object }).properties)).not.toContain('document')
    }
    const readOnly = new SheetAgent(host()).tools(false).map((t) => t.name)
    expect(readOnly).not.toContain('xlsx_write_range')
    expect(readOnly).not.toContain('xlsx_edit_grid')
    expect(readOnly).toContain('xlsx_read_range')
  })

  it('[A2] writes and formats in her copy, and the editor and the room get every change', async () => {
    const { editor, peer, shared, sent, json, changes } = together()
    const outline = await json('xlsx_outline', {})
    const written = await json('xlsx_write_range', {
      version: outline.version,
      sheet: 'Plan',
      edits: [{ range: 'A3:A4', values: [['Februar'], ['Summe']] }, { range: 'B3', values: [[800.5]] }, { range: 'B4', formulas: [['=SUM(B2:B3)']] }],
    })
    await json('xlsx_format', { version: written.version, edits: [{ sheet: 'Plan', range: 'A1:B1', fontSize: 14, fontColor: '#1a73e8', fill: '#e8f0fe', columnWidth: 24 }] })
    await shared.settled()
    for (const h of [editor, peer]) {
      expect(text(h, 'A3')).toBe('Februar')
      expect(text(h, 'B4')).toBe('2000.5')
      expect(h.selectionFormatting(0, 'A1')).toMatchObject({ fontSize: 14, textColor: '#1a73e8', fillColor: '#e8f0fe' })
    }
    const narrow = openWorkbook(bytes).cellRect(0, 0, 0).w
    expect(editor.cellRect(0, 0, 0).w).toBeGreaterThan(narrow)
    expect(peer.cellRect(0, 0, 0).w).toBe(editor.cellRect(0, 0, 0).w)
    expect(new Set(sent)).toEqual(new Set(['local']))
    expect(changes()).toBe(2)
  })

  it("[A3] reads what the person and the room changed, and refuses a write on what she has not read", async () => {
    const { editor, peer, shared, run, json } = together()
    const before = await json('xlsx_outline', {})
    const sheetId = (editor.readCells({ ranges: [] }) as { sheets: { sheetId: string }[] }).sheets[0]!.sheetId
    editor.applyEdits({ expectVersion: editor.version(), source: 'host', steps: [{ op: 'setCellInputs', target: { sheetId, range: { kind: 'a1', a1: 'A6' } }, inputs: [['Notiz']] }] })
    const peerSheet = (peer.readCells({ ranges: [] }) as { sheets: { sheetId: string }[] }).sheets[0]!.sheetId
    let update: Uint8Array | null = null
    const off = peer.onUpdate((u, origin) => {
      if (origin === 'local') update = u
    })
    peer.applyEdits({ expectVersion: peer.version(), source: 'host', steps: [{ op: 'setCellInputs', target: { sheetId: peerSheet, range: { kind: 'a1', a1: 'A7' } }, inputs: [['Von Kim']] }] })
    off()
    await shared.replica.async.applyUpdate(update!)
    const read = await run('xlsx_read_range', { sheet: 'Plan', range: 'A6:A7' })
    expect(read).toContain('Notiz')
    expect(read).toContain('Von Kim')
    const stale = await run('xlsx_write_range', { version: before.version, sheet: 'Plan', edits: [{ range: 'A8', values: [['x']] }] })
    expect(stale).toMatch(/^Refused \(/)
    expect(text(editor, 'A8')).toBe('')
  })

  it('[A4] sorts rows in the collaborative workbook, for the room too', async () => {
    const { editor, peer, shared, json } = together()
    const outline = await json('xlsx_outline', {})
    const written = await json('xlsx_write_range', { version: outline.version, sheet: 'Plan', edits: [{ range: 'A3:B4', values: [['März', 50], ['April', 3000]] }] })
    const sorted = await json('xlsx_sort', { version: written.version, sheet: 'Plan', range: 'A1:B4', header: true, keys: [{ column: 'B', order: 'desc' }] })
    expect(sorted.applied).not.toBe(false)
    await shared.settled()
    for (const h of [editor, peer]) expect(['A2', 'A3', 'A4'].map((a1) => text(h, a1))).toEqual(['April', 'Januar', 'März'])
  })

  it('[A5] says what is wrong with the arguments instead of guessing', async () => {
    const { run } = together()
    expect(await run('xlsx_format', { version: 'v', edits: [{ sheet: 'Plan', range: 'A1', fill: 'blue' }] })).toMatch(/^Refused \(INVALID_ARGUMENT\): edits\.0\.fill/)
  })

  it('[A6] shows a range as a picture', async () => {
    const { tools } = together()
    const out = await (tools.get('xlsx_preview') as CanvasTool).run({ sheet: 'Plan', range: 'A1:B2' })
    expect(typeof out).toBe('object')
    const { text: said, images } = out as { text: string; images: Array<{ mediaType: string; data: Uint8Array }> }
    expect(said).toContain('A1:B2')
    expect(images).toHaveLength(1)
    expect(images[0]!.mediaType).toBe('image/png')
    expect([...images[0]!.data.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
  })

  it('[A7] makes a structural change on a copy of what the editor holds and stores it as a new version', async () => {
    const { editor, json, run, replaced, type } = together()
    type('A5', 'vom Menschen')
    const outline = await json('xlsx_outline', {})
    const said = await run('xlsx_edit_grid', { version: outline.version, edits: [{ sheet: 'Plan', axis: 'rows', action: 'insert', at: 2, count: 1 }] })
    expect(said).toContain('new version')
    expect(replaced).toHaveLength(1)
    const stored = openWorkbook(replaced[0]!)
    expect(['A1', 'A2', 'A3', 'A6'].map((a1) => text(stored, a1))).toEqual(['Monat', '', 'Januar', 'vom Menschen'])
    expect(text(editor, 'A2')).toBe('Januar')
    expect(await run('xlsx_edit_grid', { version: 'old', edits: [{ sheet: 'Plan', axis: 'rows', action: 'insert', at: 2, count: 1 }] })).toMatch(/^Refused \(STALE_VERSION\)/)
    expect(replaced).toHaveLength(1)
  })

  it('[A8] says so when the new version could not be stored', async () => {
    const { json, run } = together({ replace: false })
    const outline = await json('xlsx_outline', {})
    expect(await run('xlsx_edit_sheets', { version: outline.version, edits: [{ action: 'add', name: 'Neu' }] })).toMatch(/^Refused \(NOT_SAVED\)/)
  })

  it("[A9] Undo takes back the latest change, the person's or Donna's, and keeps the other's", async () => {
    const { editor, peer, shared, json, history, type } = together()
    const outline = await json('xlsx_outline', {})
    await json('xlsx_write_range', { version: outline.version, sheet: 'Plan', edits: [{ range: 'A3', values: [['von Donna']] }] })
    await shared.settled()
    await idle(150)
    type('A4', 'vom Menschen')
    expect(history.canUndo()).toBe(true)
    expect(await history.undo()).toBe(true)
    await shared.settled()
    expect([text(editor, 'A3'), text(editor, 'A4')]).toEqual(['von Donna', ''])
    expect(await history.undo()).toBe(true)
    await shared.settled()
    for (const h of [editor, peer]) expect(text(h, 'A3')).toBe('')
    expect(await history.redo()).toBe(true)
    await shared.settled()
    for (const h of [editor, peer]) expect(text(h, 'A3')).toBe('von Donna')
    await idle(300)
    type('B6', 'neu')
    expect(history.canRedo()).toBe(false)
    expect(await history.undo()).toBe(true)
    expect(text(editor, 'B6')).toBe('')
    expect(text(editor, 'A3')).toBe('von Donna')
  })
})
