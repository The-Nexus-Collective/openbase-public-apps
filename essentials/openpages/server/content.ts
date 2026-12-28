import type { FileRef } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { carryOver, parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import { CONTENT_TYPE, type Envelope } from '../shared/blocks/types'
import { bodyFits, fitBody } from './wiki'

type Files = {
  readText(id: string): Promise<{ text: string }>
  upload(target: { collection: 'pages'; field: string; name: string; contentType?: string }, body: string): Promise<FileRef>
}

export async function readEnvelope(files: Files, id: string | null | undefined): Promise<Envelope | null> {
  if (!id) return null
  try {
    return parseEnvelope((await files.readText(id)).text)
  } catch {
    return null
  }
}

export const markdownOf = (envelope: Envelope) => toMarkdown(envelope.blocks, envelope.provenance)

export function laidOutMarkdown(envelope: Envelope | null, fallback: string): string {
  if (!envelope?.blocks.some((b) => b.type === 'columnList')) return fallback
  const markdown = toMarkdown(envelope.blocks, envelope.provenance, { columns: true })
  return bodyFits(markdown) ? markdown : fallback
}

export function bodyOf(envelope: Envelope, given?: string): { body: string; bodyTruncated: boolean } {
  if (given !== undefined && bodyFits(given)) return { body: given, bodyTruncated: false }
  const full = markdownOf(envelope)
  if (bodyFits(full)) return { body: full, bodyTruncated: false }
  let fit = 0
  let over = envelope.blocks.length
  while (over - fit > 1) {
    const mid = (fit + over) >> 1
    if (bodyFits(toMarkdown(envelope.blocks.slice(0, mid), envelope.provenance))) fit = mid
    else over = mid
  }
  const whole = toMarkdown(envelope.blocks.slice(0, fit), envelope.provenance)
  const start = fitBody(full)
  return { body: whole.length * 2 < start.length ? start : whole, bodyTruncated: true }
}

export type Stored = { content: FileRef; extractedFrom: string; body: string; bodyTruncated: boolean }

export async function storeContent(files: Files, title: string, old: Envelope | null, next: { body: string } | { envelope: Envelope }): Promise<Stored> {
  const envelope = 'envelope' in next ? next.envelope : carryOver(old, { v: 1, ...fromMarkdown(next.body) })
  const name = `${title.replace(/[\\/:*?"<>|\n\r]+/g, ' ').trim().slice(0, 120) || 'Page'}.json`
  const text = serializeEnvelope(envelope)
  if (!parseEnvelope(text)) throw new OpenBaseError(409, 'conflict', 'The page is too long for one page; move part of it to another page', ['page_too_long'])
  const content = await files.upload({ collection: 'pages', field: 'content', name, contentType: CONTENT_TYPE }, text)
  return { content, extractedFrom: content.id, ...bodyOf(envelope, 'body' in next ? next.body : undefined) }
}
