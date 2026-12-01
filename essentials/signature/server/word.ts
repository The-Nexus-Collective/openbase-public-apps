import { defineTrigger } from '@openbase/app-sdk/server'
import type { FileRef } from '@openbase/app-sdk'
import { PDFDocument } from 'pdf-lib'
import app from '../openbase.app'
import { DOCX } from '../shared/types'
import { docxKeys } from '../shared/word'
import { invalid } from './model'
import type { Ctx, DocumentRecord } from './model'

/**
 * Word templates (ADR 0015, decision 6): the OS turns a Word file into the
 * document's PDF (`ctx.files.convert`, ADR 0057). Until the job ends the
 * record holds a blank page, so it is a valid document; the trigger swaps in
 * the PDF and sends a request that waited for it.
 */

type ConvertJob = { id: string; status: 'running' | 'done' | 'failed' }
type Converter = { convert(input: { file: string; to: 'pdf'; name: string; into: { collection: 'documents'; field: 'file' }; trigger: string; data: Record<string, unknown> }): Promise<ConvertJob> }
/** `ctx.files.convert`, typed here until the SDK this app builds against carries it. */
const converter = (ctx: Ctx): Converter => ctx.files as unknown as Converter

export const WORD_TRIGGER = 'wordConverted'

/** The placeholders of an uploaded Word file; refuses what is not one. */
export async function wordKeysOf(ctx: Ctx, file: FileRef): Promise<string[]> {
  const { bytes } = await ctx.files.read(file.id)
  try {
    return docxKeys(new Uint8Array(bytes))
  } catch {
    throw invalid('That is not a Word file (.docx)')
  }
}

export const isWord = (file: { contentType?: string | null; name: string }) => file.contentType === DOCX || /\.docx$/i.test(file.name)

/** One blank A4 page: what a document from a Word file shows until its PDF is made. */
export async function blankPdf(ctx: Ctx, name: string): Promise<FileRef> {
  const pdf = await PDFDocument.create()
  pdf.addPage([595, 842])
  return ctx.files.upload({ collection: 'documents', field: 'file', name: `${name.replace(/\.docx$/i, '')}.pdf`, contentType: 'application/pdf' }, await pdf.save())
}

/** Starts turning the document's Word file into its PDF; with `send`, the request goes out once it is made. */
export async function convertWord(ctx: Ctx, doc: DocumentRecord, source: FileRef, send: { expiresAt: string | null } | null): Promise<void> {
  if (send) await ctx.db.collection('documents').update(doc.id, { sendWhenReady: send })
  const job = await converter(ctx).convert({ file: source.id, to: 'pdf', name: doc.title, into: { collection: 'documents', field: 'file' }, trigger: WORD_TRIGGER, data: { document: doc.id } })
  await ctx.db.collection('documents').update(doc.id, { converting: job.id })
}

type Ready = (ctx: Ctx, doc: DocumentRecord, expiresAt: string | null) => Promise<void>
type Failed = (ctx: Ctx, doc: DocumentRecord, error: string | null) => Promise<void>

/** The trigger that takes the PDF in; `ready` sends a waiting request, `failed` tells the owner. */
export function wordConverted(ready: Ready, failed: Failed) {
  return defineTrigger(app, { on: { files: true }, as: 'actor', description: 'Takes in the PDF made from a Word file, and sends a request that waited for it' }, async (event, ctx) => {
    if (event.kind !== 'files') return
    const id = (event.data as { document?: unknown } | null)?.document
    if (typeof id !== 'string') return
    const doc = await ctx.db.collection('documents').get(id)
    if (!doc || doc.converting !== event.job) return
    if (event.status !== 'done' || !event.file) {
      await ctx.db.collection('documents').update(doc.id, { converting: null, sendWhenReady: null })
      await failed(ctx, doc, event.error ?? null)
      return
    }
    const updated = await ctx.db.collection('documents').update(doc.id, { file: event.file as FileRef, converting: null, sendWhenReady: null })
    if (doc.sendWhenReady) await ready(ctx, updated, doc.sendWhenReady.expiresAt ?? null)
  })
}
