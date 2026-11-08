import { z } from 'zod/v4'
import { initWasm, openWorkbook, type WorkbookHandle } from '@betteroffice/xlsx'
import type { CanvasTool, CanvasToolResult } from '@openbase/app-sdk/canvas'
import { XlsxAgentWorkbook } from './betteroffice/xlsx'
import { registerXlsxTools, type CallToolResult, type Register } from './betteroffice/xlsx-mcp'
import { clampingNotes, toolInputIssues } from './betteroffice/tool-input'
import { DocumentToolError } from './betteroffice/types'
import type { SharedReplica } from './replica'

/** What a step may return to the assistant stays below the shell's limit. */
const CHARS = 18_000
const MAX_PICTURE_BYTES = 2 * 1024 * 1024
const DOCUMENT = 'open'

/**
 * BetterOffice's tools a collaborative workbook carries out live, in front of
 * the person. The engine refuses the others there (rows and columns, sheets,
 * charts, conditional formats, defined names, filters); they run on a
 * standalone copy that is stored as a new version.
 */
const LIVE = new Set([
  'xlsx_outline',
  'xlsx_read_range',
  'xlsx_list_defined_names',
  'xlsx_list_charts',
  'xlsx_read_chart_text',
  'xlsx_list_conditional_formats',
  'xlsx_read_conditional_format_formula',
  'xlsx_preview',
  'xlsx_find_replace',
  'xlsx_write_range',
  'xlsx_format',
  'xlsx_sort',
])

const AS_NEW_VERSION =
  ' In the open spreadsheet this is saved as a new version right away, and the editor opens again with it for everyone in it; read again (xlsx_outline) before the next change.'
const REPLACED =
  'Saved as a new version: the spreadsheet opens again with this change for everyone in it. Read it again (xlsx_outline) for the current version before the next change. Undo in the editor does not take this back; the previous version stays in the file history.'

type Entry = { name: string; description: string; schema: z.ZodObject<z.ZodRawShape>; readOnly: boolean; live: boolean; run: (args: never) => CallToolResult | Promise<CallToolResult> }

/** What Donna's tools need of the editor around them. */
export type SheetAgentHost = {
  /** The file as the editor opened it. */
  bytes: Uint8Array
  shared(): SharedReplica | null
  /** Donna changed the spreadsheet. */
  changed(): void
  /** The editor's content now, for a change on a standalone copy. */
  content(): Promise<Uint8Array | null>
  /** Stores a standalone copy as a new version; the editor opens again on it. */
  replace(bytes: Uint8Array): Promise<boolean>
  /** A step of hers that her copy's undo takes back in `steps` steps. */
  undoable?(handle: WorkbookHandle, steps: number): void
}

/**
 * Donna's hands in the open spreadsheet: BetterOffice's agent tools on her
 * own copy of the workbook, which edits together with the editor as a second
 * collaborator. The person sees every change as it happens.
 */
export class SheetAgent {
  private book: XlsxAgentWorkbook | null = null
  /** A standalone copy while a step runs on it. */
  private copy: XlsxAgentWorkbook | null = null
  private opening: Promise<XlsxAgentWorkbook> | null = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly host: SheetAgentHost) {}

  tools(writable: boolean): CanvasTool[] {
    const entries: Entry[] = []
    const register: Register = (name, description, shape, readOnly, run) => {
      const live = LIVE.has(name)
      entries.push({ name, description: live ? description : description + AS_NEW_VERSION, schema: z.object(shape).strict(), readOnly, live, run: run as Entry['run'] })
    }
    registerXlsxTools(register, { get: (id) => (id === DOCUMENT ? this.copy ?? this.book : null) }, !writable)
    return entries.map((entry) => ({
      name: entry.name,
      description: entry.description,
      parameters: parameters(entry.schema),
      run: (args) => this.call(entry, args),
    }))
  }

  /** Takes back a step of hers, after the steps she is taking. */
  undo(handle: WorkbookHandle, steps: number): Promise<boolean> {
    return this.history(handle, steps, 'undo')
  }

  redo(handle: WorkbookHandle, steps: number): Promise<boolean> {
    return this.history(handle, steps, 'redo')
  }

  /** Her copy, while it is the one that edits with the editor. */
  get handle(): WorkbookHandle | null {
    return this.book && this.host.shared()?.adopted === this.book.handle ? this.book.handle : null
  }

  dispose(): void {
    this.book = null
    this.opening = null
  }

  private call(entry: Entry, args: unknown): Promise<CanvasToolResult> {
    return this.serial(async () => {
      const input = { ...(args && typeof args === 'object' ? args : {}), document: DOCUMENT }
      try {
        const book = await this.open()
        const parsed = entry.schema.parse(input)
        const notes = clampingNotes(input, parsed)
        if (!entry.live && !entry.readOnly) return await this.standalone(entry, book, parsed, notes)
        const before = depth(book.handle)
        const output = await entry.run(parsed as never)
        if (!entry.readOnly) {
          this.host.undoable?.(book.handle, depth(book.handle) - before)
          this.host.changed()
        }
        return result(output, notes)
      } catch (error) {
        return failure(error, entry.schema, input)
      }
    })
  }

  /**
   * A change the collaborative workbook refuses: made on a copy of what the
   * editor holds now and stored as a new version, which everyone opens.
   */
  private async standalone(entry: Entry, book: XlsxAgentWorkbook, parsed: Record<string, unknown>, notes: string[]): Promise<CanvasToolResult> {
    const version = typeof parsed.version === 'string' ? parsed.version : null
    if (version !== null) book.checkVersion(version)
    await this.host.shared()?.settled()
    const content = await this.host.content()
    if (!content) throw new DocumentToolError('NOT_READY', 'The spreadsheet is still opening; try again in a moment.')
    const handle = openWorkbook(content)
    try {
      this.copy = XlsxAgentWorkbook.attach(handle, { name: 'open.xlsx' })
      const output = await entry.run((version !== null ? { ...parsed, version: handle.version() } : parsed) as never)
      if (!(await this.host.replace(await this.copy.export()))) {
        throw new DocumentToolError('NOT_SAVED', 'The change could not be saved as a new version (someone saved a newer one, or the connection failed). The spreadsheet is unchanged.')
      }
      this.book = null
      return result(output, [...notes, REPLACED])
    } finally {
      this.copy = null
      handle.dispose()
    }
  }

  private history(handle: WorkbookHandle, steps: number, kind: 'undo' | 'redo'): Promise<boolean> {
    return this.serial(async () => {
      if (handle !== this.handle) return false
      for (let i = 0; i < steps; i++) {
        const state = handle.historyState()
        if (!(kind === 'undo' ? state.canUndo : state.canRedo)) return i > 0
        const done = kind === 'undo' ? handle.undo() : handle.redo()
        if (!done.applied) return i > 0
      }
      this.host.changed()
      return true
    })
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const task = this.queue.then(work)
    this.queue = task.catch(() => undefined)
    return task
  }

  /** Her copy, opened the first time she needs it and again when it lost the thread. */
  private async open(): Promise<XlsxAgentWorkbook> {
    const shared = this.host.shared()
    if (!shared) throw new DocumentToolError('NOT_READY', 'The spreadsheet is still opening; try again in a moment.')
    if (this.book && shared.adopted === this.book.handle) return this.book
    this.opening ??= (async () => {
      await initWasm()
      const handle = openWorkbook(this.host.bytes, { collaborative: true })
      await shared.adopt(handle)
      this.book = XlsxAgentWorkbook.attach(handle, { name: 'open.xlsx' })
      return this.book
    })().finally(() => {
      this.opening = null
    })
    return this.opening
  }
}

function depth(handle: WorkbookHandle): number {
  try {
    return handle.historyState().undoDepth
  } catch {
    return 0
  }
}

/** The text of a step's result, e.g. to tell a refusal. */
export function resultText(out: CanvasToolResult): string {
  return typeof out === 'string' ? out : out.text
}

function parameters(schema: z.ZodObject<z.ZodRawShape>): Record<string, unknown> {
  const { $schema: _, ...json } = z.toJSONSchema(schema.omit({ document: true }), { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>
  return json
}

function result(output: CallToolResult, notes: string[]): CanvasToolResult {
  const parts: string[] = []
  const images: Array<{ mediaType: 'image/png'; data: Uint8Array }> = []
  for (const block of output.content) {
    if (block.type === 'text') parts.push(block.text)
    else if (block.mimeType !== 'image/png') parts.push('(a picture, not shown here)')
    else {
      const data = Uint8Array.from(atob(block.data), (c) => c.charCodeAt(0))
      if (data.byteLength <= MAX_PICTURE_BYTES) images.push({ mediaType: 'image/png', data })
      else parts.push('(The picture is larger than 2 MB and is not shown: preview a smaller range or with a lower scale.)')
    }
  }
  if (notes.length) parts.push(notes.join(' '))
  const all = parts.join('\n')
  const text = all.length > CHARS ? `${all.slice(0, CHARS)}… (cut off; read a smaller range or follow the offsets)` : all
  return images.length ? { text, images: images.slice(0, 2) } : text
}

function failure(error: unknown, schema: z.ZodObject<z.ZodRawShape>, input: unknown): string {
  if (error instanceof z.ZodError) {
    const issues = toolInputIssues(error, z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }), input)
    const shown = issues.slice(0, 5).map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`)
    return `Refused (INVALID_ARGUMENT): ${[...shown, ...(issues.length > 5 ? [`+${issues.length - 5} more`] : [])].join('; ')}`
  }
  const code = error instanceof DocumentToolError ? error.code : 'ENGINE_ERROR'
  const message = error instanceof Error ? error.message : String(error)
  const details = error instanceof DocumentToolError && error.details ? ` ${JSON.stringify(error.details).slice(0, 2_000)}` : ''
  return `Refused (${code}): ${message}${details}`
}
