import { OpenBaseError } from '@openbase/app-sdk/server'
import { createYrsSession, saveYrsDocx, type DocxEditRequest, type DocxEditResult, type DocxParagraphText, type YrsSession } from '@betteroffice/docx/yrs'
import { blocksFromMarkdown, type Block } from './write-docx'

export type Paragraph = { index: number; text: string; style: string | null; heading: number | null; list: string | null }

/** A session of its own per call (the engine module is shared), destroyed afterwards. */
async function withSession<T>(bytes: Uint8Array, work: (s: YrsSession) => Promise<T>): Promise<T> {
  const s = await createYrsSession()
  try {
    try {
      await s.openDocx(bytes, true)
    } catch {
      throw new OpenBaseError(400, 'unreadable', 'The file is not a Word document this app can read')
    }
    return await work(s)
  } finally {
    s.destroy()
  }
}

const body = (s: YrsSession, view: 'accepted' | 'original' = 'accepted') => s.readParagraphs({ story: 'body', view })

function refused(failure: { code: string; message: string }, what: string): never {
  const status = failure.code === 'read-only' || failure.code === 'locked-target' ? 403 : failure.code === 'limit-exceeded' ? 413 : 400
  throw new OpenBaseError(status, failure.code, `${what}: ${failure.message}`)
}

function view(p: DocxParagraphText, i: number): Paragraph {
  return {
    index: i + 1,
    text: p.text.replace(/\uFFFC/g, ''),
    style: p.styleId ?? null,
    heading: typeof p.outlineLevel === 'number' ? p.outlineLevel + 1 : null,
    list: p.list?.marker ?? null,
  }
}

/** `original`: the text as it was before the tracked changes still waiting for review. */
export async function readParagraphs(bytes: Uint8Array, mode: 'accepted' | 'original' = 'accepted'): Promise<Paragraph[]> {
  return withSession(bytes, async (s) => {
    const read = await body(s, mode)
    if (!read.ok) refused(read.failure, 'The document could not be read')
    return read.paragraphs.map(view)
  })
}

async function edit(s: YrsSession, version: string, steps: DocxEditRequest['steps']): Promise<DocxEditResult> {
  return s.applyEdits({ expectVersion: version, source: 'agent', steps })
}

const saved = async (s: YrsSession) => (await saveYrsDocx(s)).bytes

export type Suggestion = { author: string; date: string }

/**
 * Replaces the exact, case-sensitive `search` (inside one paragraph) with
 * `replace`: the first occurrence, or every one with `all`. With `suggest`
 * the change is a tracked change by that author.
 */
export async function replaceText(bytes: Uint8Array, search: string, replace: string, opts: { all?: boolean; suggest?: Suggestion } = {}): Promise<{ bytes: Uint8Array; replaced: number }> {
  if (!search) throw new OpenBaseError(400, 'invalid_input', 'search is empty')
  if (/[\r\n]/.test(search)) throw new OpenBaseError(400, 'invalid_input', 'search finds text inside one paragraph; it may not contain line breaks')
  return withSession(bytes, async (s) => {
    const found = await s.findText({ text: search, within: { kind: 'story', story: 'body' }, view: 'accepted', limit: opts.all ? 10_000 : 1 })
    if (!found.ok) refused(found.failure, 'The text could not be searched')
    if (!found.matches.length) throw new OpenBaseError(400, 'not_found', `"${search}" does not occur in the document`)
    const matches = opts.all ? found.matches : found.matches.slice(0, 1)
    const result = await edit(
      s,
      found.version,
      matches.map((m) => ({ op: 'replaceText' as const, target: { kind: 'range' as const, ...m.range }, text: replace, ...(opts.suggest ? { suggest: opts.suggest } : {}) })),
    )
    if (!result.ok) refused(result.failure, 'The text could not be replaced')
    return { bytes: await saved(s), replaced: matches.length }
  })
}

function paragraphOf(b: Block, withStyles: boolean, number: number): { text: string; styleId?: string } {
  const text = b.runs.map((r) => r.text).join('')
  switch (b.kind) {
    case 'title':
      return withStyles ? { text, styleId: 'Title' } : { text }
    case 'heading':
      return withStyles ? { text, styleId: `Heading${b.level}` } : { text }
    case 'bullet':
      return { text: `• ${text}`, ...(withStyles ? { styleId: 'ListParagraph' } : {}) }
    case 'numbered':
      return { text: `${number}. ${text}`, ...(withStyles ? { styleId: 'ListParagraph' } : {}) }
    default:
      return withStyles ? { text, styleId: 'Normal' } : { text }
  }
}

/**
 * Inserts paragraphs written as Markdown lines after paragraph `after`
 * (1-based; 0 puts them first; without it they go to the end). Headings take
 * the document's Heading styles where it has them; list items become indented
 * paragraphs, numbered ones keep their number in the text.
 */
export async function insertParagraphs(bytes: Uint8Array, markdown: string, opts: { after?: number; suggest?: Suggestion } = {}): Promise<{ bytes: Uint8Array; inserted: number; first: number }> {
  const blocks = blocksFromMarkdown(markdown)
  if (!blocks.length) throw new OpenBaseError(400, 'invalid_input', 'text holds no paragraph')
  const numbers = blocks.map((b, i) => (b.kind === 'numbered' ? blocks.slice(0, i + 1).filter((o) => o.kind === 'numbered' && o.list === b.list).length : 0))
  return withSession(bytes, async (s) => {
    const read = await body(s)
    if (!read.ok) refused(read.failure, 'The document could not be read')
    const total = read.paragraphs.length
    const after = opts.after ?? total
    if (!Number.isInteger(after) || after < 0 || after > total) throw new OpenBaseError(400, 'invalid_input', `after must be between 0 and ${total}, the number of paragraphs`)
    const anchor = read.paragraphs[after === 0 ? 0 : after - 1]
    if (!anchor) throw new OpenBaseError(400, 'invalid_input', 'The document has no paragraph to insert next to')
    const step = (withStyles: boolean) => ({
      op: 'insertParagraphs' as const,
      target: { story: anchor.story, paraId: anchor.paraId },
      at: after === 0 ? ('start' as const) : ('end' as const),
      paragraphs: blocks.map((b, i) => paragraphOf(b, withStyles, numbers[i]!)),
      ...(opts.suggest ? { suggest: opts.suggest } : {}),
    })
    let result = await edit(s, read.version, [step(true)])
    if (!result.ok && (result.failure.code === 'invalid-step' || result.failure.code === 'unsupported')) result = await edit(s, read.version, [step(false)])
    if (!result.ok) refused(result.failure, 'The paragraphs could not be inserted')
    return { bytes: await saved(s), inserted: blocks.length, first: after + 1 }
  })
}
