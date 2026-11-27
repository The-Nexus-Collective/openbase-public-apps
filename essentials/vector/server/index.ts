import { f } from '@openbase/app-sdk'
import { createWorker, defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { fileName, opens, settled } from './files'

const listFiles = defineAction(
  app,
  {
    description: 'Lists the files in the drive the person may read that OpenVector opens (vector, image, .vectorcraft, .drawcraft, .afdesign), newest first, each with the name of its folder (place); with query only those whose name holds every word of it',
    effect: 'read',
    input: { query: f.string({ maxLength: 200, label: 'Search', description: 'Words the file name holds' }) },
  },
  async (input, ctx) => {
    const words = (input.query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const [entries, folders] = await Promise.all([ctx.drive.list('file'), ctx.drive.list('folder')])
    const files = entries
      .filter((e) => !e.attachedTo && opens(e.format, String(e.name)))
      .filter((e) => words.every((w) => String(e.name).toLowerCase().includes(w)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const places = new Map(folders.map((d) => [d.id, String(d.name)]))
    return {
      files: files.map((e) => ({
        id: e.id,
        name: String(e.name),
        format: String(e.format ?? 'other'),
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

const renameFile = defineAction(
  app,
  {
    description: 'Renames a file OpenVector opens in the drive; it keeps its extension when the new name has none',
    effect: 'write',
    input: {
      file: f.string({ required: true, maxLength: 100, label: 'File', description: 'Id of the file in the drive (from listFiles)' }),
      name: f.string({ required: true, maxLength: 200, label: 'New name' }),
    },
  },
  async (input, ctx) => {
    const entry = await ctx.drive.read(input.file)
    if (!entry || entry.type !== 'file' || !opens(entry.format, String(entry.name))) {
      throw new OpenBaseError(404, 'not_found', 'No such file of OpenVector in your drive, or you may not read it')
    }
    const name = fileName(input.name, String(entry.name))
    const outcome = settled(await ctx.drive.command('files.renameFile', { file: input.file, name }))
    return outcome.status === 'ok' ? { status: 'saved' as const, file: input.file, name } : { status: 'approval_required' as const, approvalId: outcome.approvalId, reason: outcome.reason }
  },
)

export default createWorker(app, { actions: { listFiles, renameFile } })
