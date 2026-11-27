import { f } from '@openbase/app-sdk'
import { createWorker, defineAction, OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { insertParagraphs, readParagraphs, replaceText, type Suggestion } from './docx'
import { create, fileName, open, settled, type Saved, type Source } from './files'
import { blocksFromMarkdown, writeDocx } from './write-docx'

type Ctx = ActionContext<typeof app.collections>

const file = f.string({ maxLength: 100, label: 'File', description: 'Id of the Word file in the drive (from listDocuments, createDocument, the open dialog, or the open editor page /edit/<id>)' })
const document = f.document({ formats: ['docx'], label: 'Document', description: 'A grant for a Word file another app holds, as the shell or the assistant hands it over; instead of file' })
const source = (input: Source): Source => ({ file: input.file, document: input.document })

/** Who a tracked change is by: the person, or the assistant working for them. */
async function suggestion(ctx: Ctx): Promise<Suggestion> {
  const person = await ctx.people.get(ctx.user.id).catch(() => null)
  const name = person?.name ?? 'OpenBase.one'
  return { author: ctx.user.agent ? `${ctx.user.agent.name} (${name})` : name, date: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') }
}

function writable(opened: { writable: boolean; name: string }) {
  if (!opened.writable) throw new OpenBaseError(403, 'forbidden', `You may only read ${opened.name}`)
}

const result = (saved: Saved) =>
  saved.status === 'saved' ? { status: 'saved' as const, file: saved.file, version: saved.version } : { status: 'approval_required' as const, approvalId: saved.approvalId, reason: saved.reason }

const listDocuments = defineAction(
  app,
  {
    description: 'Lists the Word documents (.docx) in the drive the person may read, newest first, each with the name of its folder (place); with query only those whose name holds every word of it',
    effect: 'read',
    input: { query: f.string({ maxLength: 200, label: 'Search', description: 'Words the file name holds' }) },
  },
  async (input, ctx) => {
    const words = (input.query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const [listed, folders] = await Promise.all([ctx.drive.list('file', { format: 'docx' }), ctx.drive.list('folder')])
    const files = listed
      .filter((e) => !e.attachedTo)
      .filter((e) => words.every((w) => String(e.name).toLowerCase().includes(w)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const places = new Map(folders.map((d) => [d.id, String(d.name)]))
    return {
      documents: files.map((e) => ({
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

const createDocument = defineAction(
  app,
  {
    description:
      'Creates a new Word document in the drive from a title and text written as Markdown (# headings, - bullets, 1. numbered lists, **bold**, *italic*, blank lines between paragraphs)',
    effect: 'write',
    input: {
      title: f.string({ required: true, maxLength: 180, label: 'Title', description: 'Becomes the file name and the first line of the document' }),
      content: f.text({ maxLength: 100_000, label: 'Text', description: 'The body as Markdown; empty for a blank document' }),
      folder: f.string({ maxLength: 100, label: 'Folder', description: 'Id of a drive folder; without it the file goes to the person’s own files' }),
      titleLine: f.boolean({ label: 'Title as first line', description: 'Write the title as the first line of the document; on unless false' }),
    },
  },
  async (input, ctx) => {
    const title = input.title.trim()
    if (!title) throw new OpenBaseError(400, 'invalid_input', 'title is empty')
    const bytes = writeDocx({ ...(input.titleLine === false ? {} : { title }), blocks: blocksFromMarkdown(input.content ?? '') })
    const name = fileName(title)
    return { ...result(await create(ctx, name, bytes, input.folder)), name }
  },
)

const readDocument = defineAction(
  app,
  {
    description:
      'Reads a Word document paragraph by paragraph: each with its number (what insertIntoDocument names with after), text, style and heading level, plus the version a later change refers to; with original the text before pending tracked changes',
    effect: 'read',
    input: {
      file,
      document,
      from: f.number({ integer: true, min: 1, label: 'From paragraph', description: 'First paragraph to return (1 = the first); default 1' }),
      limit: f.number({ integer: true, min: 1, max: 2000, label: 'Paragraphs', description: 'How many paragraphs to return at most; default 500' }),
      original: f.boolean({ label: 'Without tracked changes', description: 'Read the text as it was before the tracked changes still waiting for review' }),
    },
  },
  async (input, ctx) => {
    const opened = await open(ctx, source(input))
    const all = await readParagraphs(opened.bytes, input.original ? 'original' : 'accepted')
    const from = (input.from ?? 1) - 1
    const paragraphs = all.slice(from, from + (input.limit ?? 500))
    return { name: opened.name, version: opened.version, writable: opened.writable, total: all.length, paragraphs }
  },
)

const replaceInDocument = defineAction(
  app,
  {
    description:
      'Replaces exact, case-sensitive text inside paragraphs of a Word document (the first occurrence, or all), as a tracked change unless tracked is false; refuses when the text does not occur',
    effect: 'write',
    input: {
      file,
      document,
      search: f.string({ required: true, maxLength: 2000, label: 'Find', description: 'The exact text to replace, within one paragraph' }),
      replace: f.text({ maxLength: 20_000, label: 'Replace with', description: 'The new text; empty deletes the found text' }),
      all: f.boolean({ label: 'All occurrences', description: 'Replace every occurrence instead of the first' }),
      tracked: f.boolean({ label: 'As tracked change', description: 'Mark the change for review (default); false changes the text directly' }),
      version: f.number({ integer: true, min: 1, label: 'Version', description: 'The drive version read before; the change is refused if the file moved on' }),
    },
  },
  async (input, ctx) => {
    const opened = await open(ctx, source(input))
    writable(opened)
    if (input.version != null && opened.version !== null && input.version !== opened.version) {
      throw new OpenBaseError(409, 'conflict', `${opened.name} is at version ${opened.version} now, not ${input.version}; read it again`)
    }
    const suggest = input.tracked === false ? undefined : await suggestion(ctx)
    const changed = await replaceText(opened.bytes, input.search, input.replace ?? '', { ...(input.all ? { all: true } : {}), ...(suggest ? { suggest } : {}) })
    return { ...result(await opened.save(changed.bytes)), replaced: changed.replaced }
  },
)

const insertIntoDocument = defineAction(
  app,
  {
    description:
      'Inserts paragraphs written as Markdown (# headings, - bullets, 1. numbered items, plain paragraphs) into a Word document after a paragraph number, at the start (after 0) or at the end, as a tracked change unless tracked is false',
    effect: 'write',
    input: {
      file,
      document,
      text: f.text({ required: true, maxLength: 100_000, label: 'Text', description: 'The paragraphs as Markdown' }),
      after: f.number({ integer: true, min: 0, label: 'After paragraph', description: 'Paragraph number from readDocument to insert after; 0 for the start; without it the end' }),
      tracked: f.boolean({ label: 'As tracked change', description: 'Mark the insertion for review (default); false inserts directly' }),
      version: f.number({ integer: true, min: 1, label: 'Version', description: 'The drive version read before; the change is refused if the file moved on' }),
    },
  },
  async (input, ctx) => {
    const opened = await open(ctx, source(input))
    writable(opened)
    if (input.version != null && opened.version !== null && input.version !== opened.version) {
      throw new OpenBaseError(409, 'conflict', `${opened.name} is at version ${opened.version} now, not ${input.version}; read it again`)
    }
    const suggest = input.tracked === false ? undefined : await suggestion(ctx)
    const changed = await insertParagraphs(opened.bytes, input.text, { ...(input.after != null ? { after: input.after } : {}), ...(suggest ? { suggest } : {}) })
    return { ...result(await opened.save(changed.bytes)), inserted: changed.inserted, first: changed.first }
  },
)

const renameDocument = defineAction(
  app,
  {
    description: 'Renames a Word file in the drive; .docx is added when the new name lacks it',
    effect: 'write',
    input: {
      file: f.string({ required: true, maxLength: 100, label: 'File', description: 'Id of the Word file in the drive' }),
      name: f.string({ required: true, maxLength: 200, label: 'New name' }),
    },
  },
  async (input, ctx) => {
    const entry = await ctx.drive.read(input.file)
    if (!entry || entry.type !== 'file' || entry.format !== 'docx') throw new OpenBaseError(404, 'not_found', 'No such Word file in your drive, or you may not read it')
    const name = fileName(input.name)
    const outcome = settled(await ctx.drive.command('files.renameFile', { file: input.file, name }))
    return outcome.status === 'ok' ? { status: 'saved' as const, file: input.file, name } : { status: 'approval_required' as const, approvalId: outcome.approvalId, reason: outcome.reason }
  },
)

export default createWorker(app, {
  actions: { listDocuments, createDocument, readDocument, replaceInDocument, insertIntoDocument, renameDocument },
})
