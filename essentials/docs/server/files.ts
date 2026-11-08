import { OpenBaseError, type ActionContext, type CommandOutcome } from '@openbase/app-sdk/server'
import type app from '../openbase.app'

/**
 * A Word file an action works on: a drive file by its id, or a `document`
 * grant the shell or the assistant made for a file another app holds.
 */
export type Source = { file?: string | null | undefined; document?: string | null | undefined }

export type Opened = {
  name: string
  bytes: Uint8Array
  writable: boolean
  /** The drive version read; a save is refused once the file moved past it. */
  version: number | null
  save(bytes: Uint8Array): Promise<Saved>
}

export type Saved = { status: 'saved'; file: string; version: number | null } | { status: 'approval_required'; approvalId: string; reason: string }

type Ctx = ActionContext<typeof app.collections>

export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const FORMAT = 'docx'

/** A drive command that ran, or why not, as an error the caller can act on. */
export function settled(outcome: CommandOutcome): Extract<CommandOutcome, { status: 'ok' } | { status: 'approval_required' }> {
  if (outcome.status === 'ok' || outcome.status === 'approval_required') return outcome
  if (outcome.status === 'dry-run') throw new OpenBaseError(500, 'internal', 'The change was only tried, not made')
  const status = outcome.error === 'not_found' ? 404 : outcome.error === 'forbidden' ? 403 : outcome.error === 'conflict' ? 409 : 400
  throw new OpenBaseError(status, outcome.error, outcome.message)
}

/**
 * Opens a Word file through a document grant: one the caller handed over, or
 * one for the drive file named by id. The platform checks the person's rights
 * and refuses a save once the file moved past the version opened.
 */
export async function open(ctx: Ctx, source: Source): Promise<Opened> {
  if (!source.file === !source.document) throw new OpenBaseError(400, 'invalid_input', 'Name the document either by its drive file id (file) or by a document grant (document)')
  let version: number | null = null
  let grant = source.document ?? ''
  if (source.file) {
    const entry = await ctx.drive.read(source.file)
    if (!entry || entry.type !== 'file') throw new OpenBaseError(404, 'not_found', 'No such file in your drive, or you may not read it')
    if (entry.format !== FORMAT) throw new OpenBaseError(400, 'wrong_format', `${String(entry.name)} is not a Word document (.docx)`)
    if (entry.attachedTo) throw new OpenBaseError(400, 'held_by_app', `${String(entry.name)} belongs to a record of another app; open it from there to get a document grant`)
    version = entry.version
    grant = await ctx.files.grant({ file: source.file })
  }
  const opened = await ctx.files.openDocument(grant)
  return {
    name: opened.file.name,
    bytes: opened.bytes,
    writable: opened.writable,
    version,
    async save(bytes) {
      const saved = await ctx.files.saveDocument(grant, bytes)
      grant = saved.document
      if (version !== null) version = (await ctx.drive.read(saved.file.id))?.version ?? version + 1
      return { status: 'saved', file: saved.file.id, version }
    },
  }
}

/** Stores a new Word file in the person's own files or a folder. */
export async function create(ctx: Ctx, name: string, bytes: Uint8Array, folder?: string | null): Promise<Saved> {
  const upload = await ctx.drive.upload(bytes, { mediaType: DOCX })
  const outcome = settled(
    await ctx.drive.command('files.addFile', { name, format: FORMAT, mediaType: DOCX, content: upload.content, ...(folder ? { folder } : {}) }),
  )
  if (outcome.status === 'approval_required') return { status: 'approval_required', approvalId: outcome.approvalId, reason: outcome.reason }
  return { status: 'saved', file: String(outcome.result.id), version: 1 }
}

/** A file name with the extension, without characters drives and desktops refuse. */
export function fileName(title: string, ext = '.docx'): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180) || 'Untitled'
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`
}
