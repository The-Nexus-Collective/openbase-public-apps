import { f } from '@openbase/app-sdk'
import { createWorker, defineAction, OpenBaseError, type BrandClient } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { create, fileName, open, settled, type Saved, type Source } from './files'
import { readSlides, replaceText, setNotes } from './pptx'
import { writePptx, type DeckBrand } from './write-pptx'

const file = f.string({ maxLength: 100, label: 'File', description: 'Id of the presentation in the drive (from listPresentations, createPresentation, the open dialog, or the open editor page /edit/<id>)' })
const document = f.document({ formats: ['pptx'], label: 'Document', description: 'A grant for a presentation another app holds, as the shell or the assistant hands it over; instead of file' })
const source = (input: Source): Source => ({ file: input.file, document: input.document })
const version = f.number({ integer: true, min: 1, label: 'Version', description: 'The drive version read before; the change is refused if the file moved on' })

function writable(opened: { writable: boolean; name: string }) {
  if (!opened.writable) throw new OpenBaseError(403, 'forbidden', `You may only read ${opened.name}`)
}

function current(opened: { version: number | null; name: string }, expected: number | null | undefined) {
  if (expected != null && opened.version !== null && expected !== opened.version) {
    throw new OpenBaseError(409, 'conflict', `${opened.name} is at version ${opened.version} now, not ${expected}; read it again`)
  }
}

/** Where the shell opens a presentation of the drive, for the person to follow from the chat. */
const linkTo = (file: string) => `/files/open?drive=${encodeURIComponent(file)}`

const result = (saved: Saved) =>
  saved.status === 'saved'
    ? { status: 'saved' as const, file: saved.file, version: saved.version, link: linkTo(saved.file) }
    : { status: 'approval_required' as const, approvalId: saved.approvalId, reason: saved.reason }

/** The workspace brand for a new deck; a deck in the house style when the brand cannot be read. */
async function deckBrand(ctx: { brand: BrandClient }): Promise<DeckBrand | null> {
  const [brand, logo] = await Promise.all([ctx.brand.get().catch(() => null), ctx.brand.logo().catch(() => null)])
  if (!brand && !logo) return null
  return { colors: brand?.colors ?? null, fonts: brand?.fonts ?? null, logo }
}

const listPresentations = defineAction(
  app,
  {
    description: 'Lists the PowerPoint presentations (.pptx) in the drive the person may read, newest first, each with the name of its folder (place); with query only those whose name holds every word of it',
    effect: 'read',
    input: { query: f.string({ maxLength: 200, label: 'Search', description: 'Words the file name holds' }) },
  },
  async (input, ctx) => {
    const words = (input.query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const [entries, folders] = await Promise.all([ctx.drive.list('file', { format: 'pptx' }), ctx.drive.list('folder')])
    const files = entries
      .filter((e) => !e.attachedTo)
      .filter((e) => words.every((w) => String(e.name).toLowerCase().includes(w)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const places = new Map(folders.map((d) => [d.id, String(d.name)]))
    return {
      presentations: files.map((e) => ({
        id: e.id,
        name: String(e.name),
        folder: typeof e.folder === 'string' ? e.folder : null,
        place: typeof e.folder === 'string' ? (places.get(e.folder) ?? null) : null,
        size: Number(e.size ?? 0),
        version: e.version,
        link: e.href ?? linkTo(e.id),
        updatedAt: e.updatedAt,
        createdBy: e.createdBy,
      })),
    }
  },
)

const createPresentation = defineAction(
  app,
  {
    description:
      'Creates a new 16:9 PowerPoint presentation in the drive in the workspace brand (colours, fonts, logo of the brand kit): a title slide with title and subtitle, then one slide per outline heading (# Slide title, - points indented by two spaces per level, > speaker notes). A tag after a heading picks its layout: [section] a divider in the brand colour (also any heading without points), [columns] two columns split by a --- line, [statement] one big sentence (the first point) with a line under it, [quote] a quote (first point) and who said it; otherwise title and points. Mix layouts so the deck has rhythm. Returns link, the address that opens the deck',
    effect: 'write',
    input: {
      title: f.string({ required: true, maxLength: 180, label: 'Title', description: 'Title of the title slide; becomes the file name' }),
      subtitle: f.string({ maxLength: 500, label: 'Subtitle', description: 'Line under the title on the title slide' }),
      outline: f.text({ maxLength: 100_000, label: 'Outline', description: 'The slides after the title slide, as # headings (with an optional [section], [columns], [statement] or [quote] tag) with - points and > notes' }),
      folder: f.string({ maxLength: 100, label: 'Folder', description: 'Id of a drive folder; without it the file goes to the person’s own files' }),
    },
  },
  async (input, ctx) => {
    const title = input.title.trim()
    if (!title) throw new OpenBaseError(400, 'invalid_input', 'title is empty')
    const brand = await deckBrand(ctx)
    const made = writePptx({ title, ...(input.subtitle ? { subtitle: input.subtitle } : {}), outline: input.outline ?? '', brand })
    const notes = made.notes.flatMap((text, i) => (text ? [{ slide: i + 1, text }] : []))
    const bytes = notes.length ? await setNotes(made.bytes, notes) : made.bytes
    const name = fileName(title)
    return { ...result(await create(ctx, name, bytes, input.folder)), name, slides: made.notes.length }
  },
)

const readPresentation = defineAction(
  app,
  {
    description:
      'Reads a presentation slide by slide: number, title, the text of each shape and the speaker notes, plus the whole deck as Markdown and the version a later change refers to',
    effect: 'read',
    input: {
      file,
      document,
      notes: f.boolean({ label: 'Speaker notes', description: 'Include the speaker notes; on unless false' }),
    },
  },
  async (input, ctx) => {
    const opened = await open(ctx, source(input))
    const read = await readSlides(opened.bytes, { notes: input.notes !== false })
    return { name: opened.name, version: opened.version, writable: opened.writable, total: read.slides.length, ...read }
  },
)

const replaceInPresentation = defineAction(
  app,
  {
    description:
      'Replaces exact, case-sensitive text within paragraphs of a presentation, on every slide or one, the first occurrence or all, keeping its formatting; refuses when the text does not occur',
    effect: 'write',
    input: {
      file,
      document,
      search: f.string({ required: true, maxLength: 2000, label: 'Find', description: 'The exact text to replace, within one paragraph' }),
      replace: f.text({ maxLength: 20_000, label: 'Replace with', description: 'The new text; empty deletes the found text' }),
      all: f.boolean({ label: 'All occurrences', description: 'Replace every occurrence instead of the first' }),
      slide: f.number({ integer: true, min: 1, label: 'Slide', description: 'Only on this slide number (1 = the first)' }),
      version,
    },
  },
  async (input, ctx) => {
    const opened = await open(ctx, source(input))
    writable(opened)
    current(opened, input.version)
    const changed = await replaceText(opened.bytes, input.search, input.replace ?? '', { ...(input.all ? { all: true } : {}), slide: input.slide ?? null })
    return { ...result(await opened.save(changed.bytes)), replaced: changed.replaced }
  },
)

const setSpeakerNotes = defineAction(
  app,
  {
    description: 'Sets the speaker notes of one slide of a presentation, replacing the notes it had; empty text clears them',
    effect: 'write',
    input: {
      file,
      document,
      slide: f.number({ required: true, integer: true, min: 1, label: 'Slide', description: 'Slide number (1 = the first)' }),
      notes: f.text({ maxLength: 20_000, label: 'Notes', description: 'The speaker notes; lines become paragraphs' }),
      version,
    },
  },
  async (input, ctx) => {
    const opened = await open(ctx, source(input))
    writable(opened)
    current(opened, input.version)
    const bytes = await setNotes(opened.bytes, [{ slide: input.slide, text: input.notes ?? '' }])
    return { ...result(await opened.save(bytes)), slide: input.slide }
  },
)

const renamePresentation = defineAction(
  app,
  {
    description: 'Renames a presentation in the drive; .pptx is added when the new name lacks it',
    effect: 'write',
    input: {
      file: f.string({ required: true, maxLength: 100, label: 'File', description: 'Id of the presentation in the drive' }),
      name: f.string({ required: true, maxLength: 200, label: 'New name' }),
    },
  },
  async (input, ctx) => {
    const entry = await ctx.drive.read(input.file)
    if (!entry || entry.type !== 'file' || entry.format !== 'pptx') throw new OpenBaseError(404, 'not_found', 'No such presentation in your drive, or you may not read it')
    const name = fileName(input.name)
    const outcome = settled(await ctx.drive.command('files.renameFile', { file: input.file, name }))
    return outcome.status === 'ok' ? { status: 'saved' as const, file: input.file, name, link: linkTo(input.file) } : { status: 'approval_required' as const, approvalId: outcome.approvalId, reason: outcome.reason }
  },
)

export default createWorker(app, {
  actions: { listPresentations, createPresentation, readPresentation, replaceInPresentation, setSpeakerNotes, renamePresentation },
})
