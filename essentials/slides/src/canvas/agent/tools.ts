import { z } from 'zod/v4'
import { initWasm, openPresentation, type PptxFontFace, type PresentationHandle } from '@betteroffice/pptx'
import type { CanvasTool, CanvasToolResult } from '@openbase/app-sdk/canvas'
import { PptxAgentPresentation } from './betteroffice/pptx'
import { registerPptxTools, type PptxToolRegistrar } from './betteroffice/pptx-tools'
import { clampingNotes, toolInputIssues } from './betteroffice/tool-input'
import { DocumentToolError } from './betteroffice/types'
import type { CallToolResult } from './browser'
import type { SharedReplica } from './replica'

/** What a step may return to the assistant stays below the shell's limit. */
const CHARS = 18_000
const MAX_PICTURE_BYTES = 2 * 1024 * 1024
const DOCUMENT = 'open'
/** A collaborative presentation refuses these; a batch with one runs on a standalone copy stored as a new version. */
const STRUCTURAL = new Set(['insert_table_row', 'delete_table_row', 'insert_table_column', 'delete_table_column'])

const REPLACED =
  'Kept as a new version of the file, which the editor shows now. Carry on with pptx_outline for its current version. Undo in the editor does not take this back; the previous version stays in the file history.'

type Entry = { name: string; description: string; schema: z.ZodObject<z.ZodRawShape>; readOnly: boolean; run: (args: never) => CallToolResult | Promise<CallToolResult> }

/** What Donna's tools need of the editor around them. */
export type SlideAgentHost = {
  /** The file as the editor opened it. */
  bytes: Uint8Array
  /** The faces the editor lays slides out with. */
  fonts(): Promise<readonly PptxFontFace[]>
  shared(): SharedReplica | null
  /** Donna changed the presentation. */
  changed(): void
  /** The editor's content now, for a change on a standalone copy. */
  content(): Promise<Uint8Array | null>
  /** Stores a standalone copy as a new version; the editor opens again on it. */
  replace(bytes: Uint8Array): Promise<boolean>
  /** A change of hers that her copy's undo takes back in one step. */
  undoable?(handle: PresentationHandle): void
}

/**
 * Donna's hands in the open presentation: BetterOffice's agent tools on her
 * own copy of it, which edits together with the editor as a second
 * collaborator. The person sees every change as it happens.
 */
export class SlideAgent {
  private deck: PptxAgentPresentation | null = null
  private handleOf: PresentationHandle | null = null
  /** A standalone copy while a step runs on it. */
  private copy: PptxAgentPresentation | null = null
  private opening: Promise<PptxAgentPresentation> | null = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly host: SlideAgentHost) {}

  tools(writable: boolean): CanvasTool[] {
    const entries: Entry[] = []
    const register: PptxToolRegistrar = (name, description, shape, readOnly, run) => {
      entries.push({ name, description, schema: z.object(shape).strict(), readOnly, run: run as Entry['run'] })
    }
    registerPptxTools(register, { root: '', get: (id) => (id === DOCUMENT ? this.copy ?? this.deck : null) }, !writable)
    entries.push({
      name: 'pptx_comments',
      description:
        "PPTX: list the presentation's comments: IDs, parentId, author, initials, date, resolved state, slide and the start of their text, for reply_comment and resolve_comment in pptx_edit. Follow nextOffset.",
      schema: z.object({ document: z.string(), offset: z.number().int().nonnegative().optional(), limit: z.number().int().min(1).max(100).optional() }).strict(),
      readOnly: true,
      run: ((args: { offset?: number; limit?: number }) => {
        const value = (this.copy ?? this.deck)!.list({ story: 'comments', ...args })
        return { content: [{ type: 'text', text: JSON.stringify(value) }] }
      }) as Entry['run'],
    })
    return entries.map((entry) => ({
      name: entry.name,
      description: entry.description,
      parameters: parameters(entry.schema),
      run: (args) => this.call(entry, args),
    }))
  }

  /** Takes back a change of hers, after the steps she is taking. */
  undo(handle: PresentationHandle): Promise<boolean> {
    return this.history(handle, 'undo')
  }

  redo(handle: PresentationHandle): Promise<boolean> {
    return this.history(handle, 'redo')
  }

  /** Her copy, while it is the one that edits with the editor. */
  get handle(): PresentationHandle | null {
    return this.handleOf && this.host.shared()?.adopted === this.handleOf ? this.handleOf : null
  }

  dispose(): void {
    this.deck = null
    this.handleOf = null
    this.opening = null
  }

  private call(entry: Entry, args: unknown): Promise<CanvasToolResult> {
    return this.serial(async () => {
      const input = { ...(args && typeof args === 'object' ? args : {}), document: DOCUMENT }
      try {
        await this.open()
        const handle = this.handleOf!
        const parsed = entry.schema.parse(input)
        const notes = clampingNotes(input, parsed)
        const edits = Array.isArray(parsed.edits) ? (parsed.edits as Array<{ op?: unknown }>) : []
        if (!entry.readOnly && edits.some((edit) => STRUCTURAL.has(String(edit.op)))) return await this.standalone(entry, handle, parsed, notes)
        const before = handle.version()
        const output = await entry.run(parsed as never)
        if (!entry.readOnly && handle.version() !== before) {
          this.host.undoable?.(handle)
          this.host.changed()
        }
        return result(output, notes)
      } catch (error) {
        return failure(error, entry.schema, input)
      }
    })
  }

  /**
   * A change the collaborative presentation refuses: made on a copy of what
   * the editor holds now and stored as a new version, which everyone opens.
   */
  private async standalone(entry: Entry, handle: PresentationHandle, parsed: Record<string, unknown>, notes: string[]): Promise<CanvasToolResult> {
    if (parsed.version !== handle.version()) throw new DocumentToolError('STALE_TARGET', 'Deck changed. Read pptx_outline or pptx_read_slide again and copy its version.')
    await this.host.shared()?.settled()
    const content = await this.host.content()
    if (!content) throw new DocumentToolError('NOT_READY', 'The presentation is still opening; try again in a moment.')
    const standalone = openPresentation(content, { fonts: await this.host.fonts() })
    try {
      this.copy = PptxAgentPresentation.attach(standalone, { name: 'open.pptx' })
      const output = await entry.run({ ...parsed, version: standalone.version() } as never)
      if (!(await this.host.replace(await this.copy.export()))) {
        throw new DocumentToolError('NOT_SAVED', 'The change could not be saved as a new version (someone saved a newer one, or the connection failed). The presentation is unchanged.')
      }
      this.deck = null
      this.handleOf = null
      return result(output, [...notes, REPLACED])
    } finally {
      this.copy = null
      standalone.dispose()
    }
  }

  private history(handle: PresentationHandle, kind: 'undo' | 'redo'): Promise<boolean> {
    return this.serial(async () => {
      if (handle !== this.handle) return false
      if (!(kind === 'undo' ? handle.canUndo() : handle.canRedo())) return false
      const done = kind === 'undo' ? handle.undo() : handle.redo()
      if (!done.applied) return false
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
  private async open(): Promise<PptxAgentPresentation> {
    const shared = this.host.shared()
    if (!shared) throw new DocumentToolError('NOT_READY', 'The presentation is still opening; try again in a moment.')
    if (this.deck && this.handleOf && shared.adopted === this.handleOf) return this.deck
    this.opening ??= (async () => {
      await initWasm()
      const fonts = await this.host.fonts()
      const handle = await shared.adopt((initialUpdate) => openPresentation(this.host.bytes, { initialUpdate, fonts }))
      // One step of hers is one batch, which pptx_edit bounds.
      handle.setUndoCaptureMode('manual')
      this.handleOf = handle
      this.deck = PptxAgentPresentation.attach(handle, { name: 'open.pptx' })
      return this.deck
    })().finally(() => {
      this.opening = null
    })
    return this.opening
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
      else parts.push('(The picture is larger than 2 MB and is not shown: preview with a lower scale.)')
    }
  }
  if (notes.length) parts.push(notes.join(' '))
  const all = parts.join('\n')
  const text = all.length > CHARS ? `${all.slice(0, CHARS)}… (cut off; read less at once or follow the offsets)` : all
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
