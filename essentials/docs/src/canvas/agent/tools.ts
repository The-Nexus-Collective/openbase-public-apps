import { z } from 'zod/v4'
import { createYrsSession, type YrsSession } from '@betteroffice/docx/yrs'
import type { CanvasTool, CanvasToolResult } from '@openbase/app-sdk/canvas'
import { attachDocx, type DocxAgentDocument } from './betteroffice/document'
import { docxEditSchema, docxVersionSchema } from './betteroffice/docx-schema'
import { clampingNotes, readLimit, toolInputIssues } from './betteroffice/tool-input'
import { DocumentToolError } from './betteroffice/types'
import { renderDocxPage } from './render'
import type { SharedReplica } from './replica'

/** What a step may return to the assistant stays below the shell's limit. */
const CHARS = 18_000
const MAX_PICTURE_BYTES = 2 * 1024 * 1024

const identifier = z.string().min(1).max(128)
const story = z.string().min(1).max(4096)
const offset = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional()
const limit = readLimit(100)

type Output = { text: string; png?: Uint8Array }
type Tool = { name: string; description: string; schema: z.ZodObject<z.ZodRawShape>; writes: boolean; run: (doc: DocxAgentDocument, args: never) => Output | Promise<Output> }

const json = (value: unknown): Output => ({ text: JSON.stringify(value) })

/**
 * BetterOffice's DOCX tools (its MCP server's office_outline, office_grep,
 * office_read, office_render, docx_edit and office_propose with
 * office_accept) on the open document, whose every change is in the editor
 * at once.
 */
function docxTools(author: () => string): Tool[] {
  const read: Tool[] = [
    {
      name: 'docx_outline',
      description:
        "DOCX: list paragraphs with refs, story, style, heading level and their first characters, and the version docx_edit needs. story 'comments' lists comment IDs, parentId, author, date, done and anchor refs instead. Table cell paragraphs include table {story,index,row,column,rows,columns}, one-based, plus rowSpan/colSpan for merged cells; list paragraphs include list {level}, zero-based. sections lists one-based numbers, first/last paragraph refs, orientation, size and margins in twips; paginate them with sectionOffset, sectionLimit and sections.nextOffset. Filter story; headingsOnly lists headings only. Paginate paragraphs with nextOffset.",
      schema: z.object({ story: story.optional(), headingsOnly: z.boolean().optional(), offset, limit, sectionOffset: offset, sectionLimit: limit }).strict(),
      writes: false,
      run: (doc, args: { story?: string; headingsOnly?: boolean; offset?: number; limit?: number; sectionOffset?: number; sectionLimit?: number }) => json(doc.list(args)),
    },
    {
      name: 'docx_grep',
      description:
        'DOCX: find literal text with bounded context. Returns match IDs for docx_replace and for format_text and add_comment in docx_edit, and the version. Case-insensitive unless caseSensitive; story filters one story. Follow nextCursor; if truncated remains true, narrow query or story.',
      schema: z.object({ query: z.string().min(1).max(1000), caseSensitive: z.boolean().optional(), story: story.optional(), limit, cursor: identifier.optional() }).strict(),
      writes: false,
      run: (doc, args: { query: string; caseSensitive?: boolean; story?: string; limit?: number; cursor?: string }) => json(doc.grep(args)),
    },
    {
      name: 'docx_read',
      description:
        'DOCX: read a paragraph ref from docx_outline or docx_grep, with its formatting in points and the table position of a cell paragraph. Default 4000 UTF-16 units; follow nextStart.',
      schema: z.object({ ref: identifier, start: offset, length: readLimit(16000) }).strict(),
      writes: false,
      run: (doc, args: { ref: string; start?: number; length?: number }) => json(doc.read(args.ref, args)),
    },
    {
      name: 'docx_preview',
      description: 'DOCX: view a page as PNG, laid out as the editor lays it out, to see how it looks after editing. page is one-based. Returns pageCount and render warnings.',
      schema: z.object({ page: z.number().int().min(1).max(100000).default(1) }).strict(),
      writes: false,
      run: async (doc, args: { page: number }) => {
        const { png, ...metadata } = await doc.render(args.page)
        return { text: JSON.stringify(metadata), png }
      },
    },
  ]
  const write: Tool[] = [
    {
      name: 'docx_edit',
      description:
        "DOCX: apply 1-32 edits atomically to the open document using version from docx_outline or docx_grep. set_paragraph_style takes a style ID or name defined in the document, such as Title, Heading1 or Heading2. format_text sets (true) or clears (false) bold/italic/underline on exactly one grep match. add_comment anchors a Word comment on exactly one grep match in the body or a table; each text line becomes a comment paragraph; date defaults to now. List comments via docx_outline story 'comments', then reply_comment or resolve_comment by comment ID; both target the thread root; resolve_comment defaults done to true, false reopens. insert_paragraphs adds plain paragraphs after a ref, in the body default style unless style is given; runFormat: anchor copies the first plain run instead of style formatting (default), incompatible with list. With list set to continue after a list item (outline list) they join its list at its level, with its formatting. delete_paragraph keeps at least one paragraph per cell or story. insert_table_row and delete_table_row take the ref of any paragraph in the row; cells has one text per column and copies the row and cell formatting. merge_cells merges the rectangle between the cells holding from and to (refs of any paragraph in two corner cells of one table) into its top-left cell, keeping every paragraph in reading order. insert_section_break requires exactly one before or after body paragraph ref and kind nextPage, continuous, evenPage or oddPage; before the first paragraph is refused. set_section uses one-based section numbers from the outline and optional orientation, pageWidth, pageHeight and margins in twips. Refresh the outline to address new sections. Returns new refs, comment IDs and the version. Use docx_replace for text replacements.",
      schema: z.object({ version: docxVersionSchema, edits: z.array(docxEditSchema).min(1).max(32) }).strict(),
      writes: true,
      run: async (doc, args: { version: number; edits: z.infer<typeof docxEditSchema>[] }) => json(await doc.edit(args)),
    },
    {
      name: 'docx_replace',
      description:
        'DOCX: replace 1–32 pieces of text in the open document. First docx_grep for the exact text, then copy the match ID of the occurrence: edits [{match, newText}]; an empty newText deletes. To change part of a sentence, grep that part; do not reuse a match for the whole sentence. New text inherits the formatting at its start. No paragraph, embedded-content or tracked-change crossings: for new paragraphs use insert_paragraphs in docx_edit. tracked: true keeps it as tracked changes by you that they accept or reject, when they ask for suggestions.',
      schema: z
        .object({
          edits: z.array(z.object({ match: identifier, newText: z.string().max(16000) }).strict()).min(1).max(32),
          tracked: z.boolean().optional(),
        })
        .strict(),
      writes: true,
      run: async (doc, args: { edits: Array<{ match: string; newText: string }>; tracked?: boolean }) => {
        const proposal = doc.propose({ author: author(), edits: args.edits })
        try {
          const accepted = await doc.accept(proposal.id, args.tracked ? { tracked: true, date: new Date().toISOString() } : {})
          return json({ ...accepted, version: doc.overview({ limit: 1 }).version })
        } catch (error) {
          doc.discard(proposal.id)
          throw error
        }
      },
    },
  ]
  return [...read, ...write]
}

/** What Donna's tools need of the editor around them. */
export type DocAgentHost = {
  /** The file as the editor opened it. */
  bytes: Uint8Array
  /** The assistant's name, as the author of tracked changes. */
  author(): string
  shared(): SharedReplica | null
  /** Donna changed the document. */
  changed(): void
  /** A change of hers that her copy's undo takes back in one step. */
  undoable?(session: YrsSession): void
}

/**
 * Donna's hands in the open document: BetterOffice's agent tools on her own
 * copy of it, which edits together with the editor as a second
 * collaborator. The person sees every change as it happens.
 */
export class DocAgent {
  private doc: DocxAgentDocument | null = null
  private session: YrsSession | null = null
  private opening: Promise<DocxAgentDocument> | null = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly host: DocAgentHost) {}

  tools(writable: boolean): CanvasTool[] {
    return docxTools(() => this.host.author())
      .filter((tool) => writable || !tool.writes)
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: parameters(tool.schema),
        run: (args) => this.call(tool, args),
      }))
  }

  /** Takes back a change of hers, after the steps she is taking. */
  undo(session: YrsSession): Promise<boolean> {
    return this.history(session, 'undo')
  }

  redo(session: YrsSession): Promise<boolean> {
    return this.history(session, 'redo')
  }

  /** Her copy, while it is the one that edits with the editor. */
  get handle(): YrsSession | null {
    return this.session && this.host.shared()?.adopted === this.session ? this.session : null
  }

  dispose(): void {
    this.doc?.close()
    this.doc = null
    this.session = null
    this.opening = null
  }

  private call(tool: Tool, args: unknown): Promise<CanvasToolResult> {
    return this.serial(async () => {
      const input = args && typeof args === 'object' ? args : {}
      try {
        const doc = await this.open()
        const parsed = tool.schema.parse(input)
        const notes = clampingNotes(input, parsed)
        const output = await tool.run(doc, parsed as never)
        if (tool.writes) {
          this.session!.addUndoBoundary()
          this.host.undoable?.(this.session!)
          this.host.changed()
        }
        return result(output, notes)
      } catch (error) {
        return failure(error, tool.schema, input)
      }
    })
  }

  private history(session: YrsSession, kind: 'undo' | 'redo'): Promise<boolean> {
    return this.serial(async () => {
      if (session !== this.handle) return false
      if (!(kind === 'undo' ? session.canUndo() : session.canRedo())) return false
      if (!(kind === 'undo' ? session.undo() : session.redo())) return false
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
  private async open(): Promise<DocxAgentDocument> {
    const shared = this.host.shared()
    if (!shared) throw new DocumentToolError('NOT_READY', 'The document is still opening; try again in a moment.')
    if (this.doc && this.session && shared.adopted === this.session) return this.doc
    this.opening ??= (async () => {
      this.doc?.close()
      const session = await shared.adopt(async (state) => {
        const session = await createYrsSession()
        try {
          // The file's parts (styles, numbering, media) without seeding its text, which comes with the state.
          session.openDocx(this.host.bytes, false)
          session.loadState(state)
          session.setUndoCaptureMode('manual')
          session.beginUndoCapture()
          return session
        } catch (error) {
          session.destroy()
          throw error
        }
      })
      this.session = session
      this.doc = attachDocx(session, { name: 'open.docx', renderer: renderDocxPage })
      return this.doc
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
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>
  return json
}

function result(output: Output, notes: string[]): CanvasToolResult {
  const parts = [output.text]
  if (output.png && output.png.byteLength > MAX_PICTURE_BYTES) parts.push('(The picture is larger than 2 MB and is not shown.)')
  if (notes.length) parts.push(notes.join(' '))
  const all = parts.join('\n')
  const text = all.length > CHARS ? `${all.slice(0, CHARS)}… (cut off; read less at once or follow the offsets)` : all
  return output.png && output.png.byteLength <= MAX_PICTURE_BYTES ? { text, images: [{ mediaType: 'image/png', data: output.png }] } : text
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
