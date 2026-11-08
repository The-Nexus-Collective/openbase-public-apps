import { initWasm, openPresentation, type PptxEditFailure, type PptxEditStep, type PresentationHandle } from '@betteroffice/pptx'
import { OpenBaseError } from '@openbase/app-sdk/server'

export type SlideRead = { number: number; title: string | null; hidden: boolean; texts: { shape: string; text: string }[]; notes: string }

async function withDeck<T>(bytes: Uint8Array, work: (h: PresentationHandle) => T | Promise<T>): Promise<T> {
  await initWasm()
  let h: PresentationHandle
  try {
    h = openPresentation(bytes)
  } catch {
    throw new OpenBaseError(400, 'unreadable', 'The file is not a readable PowerPoint presentation (.pptx)')
  }
  try {
    return await work(h)
  } finally {
    h.dispose()
  }
}

function refused(failure: PptxEditFailure, fallback: string): never {
  const code = failure.code
  if (code === 'read-only') throw new OpenBaseError(403, code, failure.message || 'The presentation may not be changed')
  if (code === 'missing-target') throw new OpenBaseError(404, code, failure.message || 'No such slide or text')
  if (code === 'limit-exceeded') throw new OpenBaseError(413, code, failure.message || 'Too much at once')
  throw new OpenBaseError(400, code, failure.message || fallback)
}

function content(h: PresentationHandle) {
  const read = h.readContent()
  if (!read.ok) refused(read.failure, 'The presentation could not be read')
  return read
}

/** The slide with this number (1 = the first). */
function slideAt(h: PresentationHandle, number: number) {
  const read = content(h)
  const slide = read.slides[number - 1]
  if (!slide) throw new OpenBaseError(404, 'no_such_slide', `There is no slide ${number}; the presentation has ${read.slides.length}`)
  return { read, slide }
}

/** Every slide with its title, the text of each shape, and its speaker notes; plus the deck as Markdown. */
export async function readSlides(bytes: Uint8Array, opts: { notes?: boolean } = {}): Promise<{ slides: SlideRead[]; markdown: string; truncated: boolean }> {
  return withDeck(bytes, (h) => {
    const read = content(h)
    const exported = h.exportMarkdown({ includeNotes: opts.notes !== false })
    if (!exported.ok) throw new OpenBaseError(400, exported.failure.code, exported.failure.message)
    const names = new Map(read.slides.flatMap((s) => s.shapes.map((sh) => [`${s.id}/${sh.id}`, sh.name] as const)))
    const slides = read.slides.map((s, i) => ({
      number: i + 1,
      title: s.title ?? null,
      hidden: Boolean(s.hidden),
      texts: read.stories
        .filter((st) => st.slideId === s.id && st.text.trim())
        .map((st) => ({ shape: names.get(`${s.id}/${st.shapeId}`) ?? st.shapeId, text: st.text })),
      notes: opts.notes === false ? '' : (s.notes ?? ''),
    }))
    return { slides, markdown: exported.content.markdown, truncated: exported.content.truncated }
  })
}

/**
 * Replaces exact, case-sensitive text within paragraphs on every slide or
 * on one; the first occurrence or all. Refuses when the text does not occur.
 */
export async function replaceText(
  bytes: Uint8Array,
  search: string,
  replace: string,
  opts: { all?: boolean; slide?: number | null } = {},
): Promise<{ bytes: Uint8Array; replaced: number }> {
  if (!search) throw new OpenBaseError(400, 'invalid_input', 'search is empty')
  return withDeck(bytes, (h) => {
    const within = opts.slide != null ? { slideId: slideAt(h, opts.slide).slide.id } : undefined
    const found = h.findText({ text: search, limit: opts.all ? 10_000 : 1, ...(within ? { within } : {}) })
    if (!found.ok) refused(found.failure, 'The text could not be searched')
    if (!found.matches.length) throw new OpenBaseError(400, 'not_found', `"${search}" does not occur${opts.slide != null ? ` on slide ${opts.slide}` : ''}`)
    const steps: PptxEditStep[] = found.matches.map((m) => ({ op: 'replaceText', target: { kind: 'range', ...m.range }, text: replace }))
    const result = h.applyEdits({ expectVersion: found.version, source: 'agent', steps })
    if (!result.ok) refused(result.failure, 'The text could not be replaced')
    return { bytes: h.save(), replaced: found.matches.length }
  })
}

/** Sets the speaker notes of each named slide; an empty text clears them. */
export async function setNotes(bytes: Uint8Array, notes: { slide: number; text: string }[]): Promise<Uint8Array> {
  return withDeck(bytes, (h) => {
    const read = content(h)
    const steps: PptxEditStep[] = notes.map((n) => {
      const slide = read.slides[n.slide - 1]
      if (!slide) throw new OpenBaseError(404, 'no_such_slide', `There is no slide ${n.slide}; the presentation has ${read.slides.length}`)
      return { op: 'setSlideNotes', target: { slideId: slide.id }, text: n.text }
    })
    if (!steps.length) return bytes
    const result = h.applyEdits({ expectVersion: read.version, source: 'agent', steps })
    if (!result.ok) refused(result.failure, 'The notes could not be set')
    return h.save()
  })
}
