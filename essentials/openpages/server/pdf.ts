import type { FileRef } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { PDF_SIZES } from '../openbase.app'
import { notFound, type Ctx, type PageState } from './engine'
import { requireExport } from './space-rules'

export type PdfSize = (typeof PDF_SIZES)[number]
export type PdfExport = { id: string; status: 'rendering' | 'done' | 'failed'; file: FileRef | null; error: string | null }

const FILE_ID = /^[A-Za-z0-9_-]{1,100}$/
const MAX_FILES = 100

type ExportRecord = { id: string; person: string; page: string; status: PdfExport['status']; file?: FileRef | null; error?: string | null }

const exports = (ctx: Ctx) => ctx.db.collection('pdfExports')

const view = (r: ExportRecord): PdfExport => ({ id: r.id, status: r.status, file: r.file ?? null, error: r.error ?? null })

export function pdfFiles(files: unknown): string[] {
  if (files === undefined || files === null) return []
  if (!Array.isArray(files) || files.length > MAX_FILES || !files.every((f): f is string => typeof f === 'string' && FILE_ID.test(f))) {
    throw new OpenBaseError(400, 'invalid', `files: up to ${MAX_FILES} file ids`, ['files'])
  }
  return [...new Set(files)]
}

export async function startPdf(ctx: Ctx, page: PageState, input: { source: FileRef; files: string[]; size: PdfSize; scale: number }): Promise<PdfExport> {
  await requireExport(ctx, [page.id])
  const record = (await exports(ctx).insert({ person: ctx.user.id, page: page.id, source: input.source, status: 'rendering' })) as unknown as ExportRecord
  try {
    const { text: html } = await ctx.files.readText(input.source.id)
    const job = await ctx.files.renderPdf({
      html,
      files: input.files,
      page: { size: input.size, scale: input.scale / 100, margin: '18mm' },
      name: page.title || 'Untitled',
      into: { collection: 'pdfExports', field: 'file' },
      trigger: 'pdfRendered',
      data: { export: record.id },
    })
    await exports(ctx).update(record.id, { job: job.id })
  } catch (err) {
    await exports(ctx).update(record.id, { status: 'failed', error: (err instanceof Error ? err.message : String(err)).slice(0, 500) })
    throw err
  }
  return view((await exports(ctx).get(record.id)) as unknown as ExportRecord)
}

export async function pdfState(ctx: Ctx, id: string): Promise<PdfExport> {
  const record = (await exports(ctx).get(id)) as unknown as ExportRecord | null
  if (!record || record.person !== ctx.user.id) throw notFound('Export')
  return view(record)
}

export async function pdfRendered(ctx: Ctx, event: { status: 'done' | 'failed'; file: FileRef | null; error: string | null; data: unknown }): Promise<void> {
  const id = (event.data as { export?: unknown } | null)?.export
  if (typeof id !== 'string') return
  const record = (await exports(ctx).get(id)) as unknown as ExportRecord | null
  if (!record || record.status !== 'rendering') return
  if (event.status === 'done' && event.file) await exports(ctx).update(id, { status: 'done', file: event.file })
  else await exports(ctx).update(id, { status: 'failed', error: (event.error ?? 'The PDF could not be made').slice(0, 500) })
}
