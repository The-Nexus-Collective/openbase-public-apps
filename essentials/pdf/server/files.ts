import { OpenBaseError, type ActionContext, type CommandOutcome } from '@openbase/app-sdk/server'
import type app from '../openbase.app'
import { PdfError } from './pdf'

type Ctx = ActionContext<typeof app.collections>

export const PDF = 'application/pdf'

/** A PDF an action works on: a drive file by its id, or a `document` grant for a PDF another app holds. */
export type Source = { file?: string | null | undefined; document?: string | null | undefined; version?: number | null | undefined }

export type Opened = {
  name: string
  bytes: Uint8Array
  /** The drive file, when the PDF is one. */
  file: string | null
  /** The drive version read. */
  version: number | null
  /** Known for grants; for drive files the save says it. */
  writable: boolean | null
  save(bytes: Uint8Array): Promise<Saved>
}

export type Saved = { status: 'saved'; file: string; version: number | null } | { status: 'approval_required'; approvalId: string; reason: string }

/** A drive command that ran, or why not, as an error the caller can act on. */
export function settled(outcome: CommandOutcome): Extract<CommandOutcome, { status: 'ok' } | { status: 'approval_required' }> {
  if (outcome.status === 'ok' || outcome.status === 'approval_required') return outcome
  if (outcome.status === 'dry-run') throw new OpenBaseError(500, 'internal', 'The change was only tried, not made')
  const status = outcome.error === 'not_found' ? 404 : outcome.error === 'forbidden' ? 403 : outcome.error === 'conflict' ? 409 : 400
  throw new OpenBaseError(status, outcome.error, outcome.message)
}

/** PDF errors as 400s the caller can read; everything else as it is. */
export async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (e) {
    if (e instanceof PdfError) throw new OpenBaseError(400, 'invalid_input', e.message)
    throw e
  }
}

async function driveEntry(ctx: Ctx, id: string) {
  const entry = await ctx.drive.read(id)
  if (!entry || entry.type !== 'file') throw new OpenBaseError(404, 'not_found', 'No such file in your drive, or you may not read it')
  if (entry.format !== 'pdf') throw new OpenBaseError(400, 'wrong_format', `${String(entry.name)} is not a PDF`)
  return entry
}

function current(entry: { version: number; name?: unknown }, expected: number | null | undefined) {
  if (expected && entry.version !== expected) {
    throw new OpenBaseError(409, 'conflict', `${String(entry.name)} is at version ${entry.version} now, not ${expected}; read it again and decide on the new version`)
  }
}

/**
 * Opens a PDF of the drive with the person's rights on it, or one another app holds through a
 * `document` grant. With `version`, a drive file that moved past it is refused, and so is its save.
 */
export async function open(ctx: Ctx, source: Source): Promise<Opened> {
  if (!source.file === !source.document) throw new OpenBaseError(400, 'invalid_input', 'Name the PDF either by its drive file id (file) or by a document grant (document)')
  if (source.document) {
    let grant = source.document
    const opened = await ctx.files.openDocument(grant)
    return {
      name: opened.file.name,
      bytes: opened.bytes,
      file: null,
      version: null,
      writable: opened.writable,
      async save(bytes) {
        if (!opened.writable) throw new OpenBaseError(403, 'forbidden', `You may only read ${opened.file.name}`)
        const saved = await ctx.files.saveDocument(grant, bytes)
        grant = saved.document
        return { status: 'saved', file: saved.file.id, version: null }
      },
    }
  }
  const id = source.file!
  const entry = await driveEntry(ctx, id)
  current(entry, source.version)
  const read = await ctx.drive.file(id)
  let version = read.version
  return {
    name: read.name,
    bytes: read.bytes,
    file: id,
    version,
    writable: null,
    async save(bytes) {
      current(await driveEntry(ctx, id), version)
      const upload = await ctx.drive.upload(bytes, { mediaType: PDF })
      const outcome = settled(await ctx.drive.command('files.saveVersion', { file: id, content: upload.content }))
      if (outcome.status === 'approval_required') return { status: 'approval_required', approvalId: outcome.approvalId, reason: outcome.reason }
      version = (await ctx.drive.read(id))?.version ?? version + 1
      return { status: 'saved', file: id, version }
    },
  }
}

/** Stores a new PDF in the person's own files or a folder. */
export async function create(ctx: Ctx, name: string, bytes: Uint8Array, folder?: string | null): Promise<Saved> {
  const upload = await ctx.drive.upload(bytes, { mediaType: PDF })
  const outcome = settled(await ctx.drive.command('files.addFile', { name, format: 'pdf', mediaType: PDF, content: upload.content, ...(folder ? { folder } : {}) }))
  if (outcome.status === 'approval_required') return { status: 'approval_required', approvalId: outcome.approvalId, reason: outcome.reason }
  return { status: 'saved', file: String(outcome.result.id), version: 1 }
}

/** A file name ending in .pdf, without characters drives and desktops refuse. */
export function fileName(title: string): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180) || 'Untitled'
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`
}
