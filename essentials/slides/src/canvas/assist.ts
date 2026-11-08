import type { PptxAsyncEditorApi } from '@betteroffice/pptx-react'
import type { CanvasTool } from '@openbase/app-sdk/canvas'

/** What a step may return to the assistant stays below the shell's limit. */
const CHARS = 18_000

type Read = Extract<Awaited<ReturnType<PptxAsyncEditorApi['readContent']>>, { ok: true }>
type Step = Parameters<PptxAsyncEditorApi['applyEdits']>[0]['steps'][number]

/** Steps the assistant takes in the open deck; the person sees each slide it changes. */
export function slideTools(editor: () => PptxAsyncEditorApi | null, writable: boolean): CanvasTool[] {
  const content = async (): Promise<Read | string> => {
    const api = editor()
    if (!api) return 'The presentation is still opening.'
    const read = await api.readContent()
    return read.ok ? read : refusal(read)
  }

  const slideAt = (read: Read, n: unknown) => {
    const index = Math.floor(Number(n)) - 1
    return read.slides[index] ? { index, slide: read.slides[index]! } : null
  }

  const edit = async (steps: Step[], expectVersion: string) => {
    const api = editor()
    if (!api) return 'The presentation is still opening.'
    const request = { expectVersion, source: 'agent' as const, steps }
    // A refused batch stays in the editor's log and breaks its recovery; check first.
    const check = await api.validateEdits(request)
    if (!check.ok) return refusal(check)
    const result = await api.applyEdits(request)
    return result.ok ? result : refusal(result)
  }

  const read: CanvasTool = {
    name: 'read_slides',
    description:
      'Reads the open presentation: each slide by number with its layout, its text boxes (id, placeholder kind) and their lines, and its speaker notes.',
    parameters: { type: 'object', properties: { from: { type: 'number', description: 'First slide to read; defaults to 1' } } },
    run: async (args) => {
      const read = await content()
      if (typeof read === 'string') return read
      const from = Math.max(1, Math.floor(Number((args as { from?: unknown } | null)?.from) || 1))
      const out: string[] = [`${read.slides.length} slides.`]
      let size = out[0]!.length
      for (let i = from - 1; i < read.slides.length; i++) {
        const slide = read.slides[i]!
        const lines: string[] = []
        lines.push(`Slide ${i + 1}${slide.layout?.name ? ` (layout "${slide.layout.name}")` : ''}${slide.hidden ? ', hidden' : ''}:`)
        for (const story of read.stories.filter((s) => s.slideId === slide.id)) {
          const shape = slide.shapes.find((s) => s.id === story.shapeId)
          const kind = placeholderType(shape?.placeholder)
          lines.push(`  box ${story.shapeId}${kind ? ` (${kind})` : shape?.name ? ` "${shape.name}"` : ''}:`)
          story.paragraphs.forEach((p) => lines.push(`    ${p.list ? '• ' : ''}${story.text.slice(p.start, p.end) || '(empty line)'}`))
        }
        if (slide.notes) lines.push(`  notes: ${slide.notes.replace(/\s+/g, ' ')}`)
        const text = lines.join('\n')
        if (size + text.length > CHARS && i > from - 1) {
          out.push(`… read on with from=${i + 1}.`)
          break
        }
        out.push(text.slice(0, CHARS))
        size += text.length + 1
      }
      return out.join('\n')
    },
  }
  if (!writable) return [read]

  return [
    read,
    {
      name: 'replace_text',
      description:
        'Replaces text on a slide while they watch: `find` is an exact, case-sensitive piece of one line on that slide; an empty `replace` deletes it. Stays within one line, without line breaks: it cannot add lines, boxes or slides.',
      parameters: {
        type: 'object',
        properties: { slide: { type: 'number', description: 'Slide number, from 1' }, find: { type: 'string' }, replace: { type: 'string' } },
        required: ['slide', 'find', 'replace'],
      },
      run: async (args) => {
        const { slide: n, find, replace } = (args ?? {}) as { slide?: unknown; find?: unknown; replace?: unknown }
        if (typeof find !== 'string' || !find || typeof replace !== 'string') return 'Give the text to find and its replacement.'
        if (/[\r\n]/.test(replace)) return 'The replacement must stay on one line.'
        const read = await content()
        if (typeof read === 'string') return read
        const at = slideAt(read, n)
        if (!at) return `There is no slide ${String(n)}; the deck has ${read.slides.length}.`
        const stories = read.stories.filter((s) => s.slideId === at.slide.id && s.text.includes(find))
        if (!stories.length) return `"${find}" is not on slide ${at.index + 1} (the search is exact and case-sensitive); read_slides shows its text.`
        if (stories.length > 1 || stories[0]!.text.indexOf(find) !== stories[0]!.text.lastIndexOf(find)) {
          return `"${find}" appears more than once on slide ${at.index + 1}; give a longer piece of the line.`
        }
        const story = stories[0]!
        const start = story.text.indexOf(find)
        const target = { kind: 'range' as const, slideId: story.slideId, shapeId: story.shapeId, storyId: story.storyId, start, end: start + find.length }
        const result = await edit([replace ? { op: 'replaceText', target, text: replace } : { op: 'deleteText', target }], read.version)
        if (typeof result === 'string') return result
        void editor()
          ?.selectText({ slide: at.index + 1, shapeId: story.shapeId, storyId: story.storyId, start, end: start + replace.length })
          .catch(() => false)
        return `Changed on slide ${at.index + 1}; they can undo it.`
      },
    },
    {
      name: 'set_notes',
      description: "Replaces a slide's speaker notes.",
      parameters: { type: 'object', properties: { slide: { type: 'number' }, notes: { type: 'string' } }, required: ['slide', 'notes'] },
      run: async (args) => {
        const { slide: n, notes } = (args ?? {}) as { slide?: unknown; notes?: unknown }
        if (typeof notes !== 'string') return 'Give the notes.'
        const read = await content()
        if (typeof read === 'string') return read
        const at = slideAt(read, n)
        if (!at) return `There is no slide ${String(n)}; the deck has ${read.slides.length}.`
        const result = await edit([{ op: 'setSlideNotes', target: { slideId: at.slide.id }, text: notes }], read.version)
        if (typeof result === 'string') return result
        void editor()?.goToSlide(at.index + 1).catch(() => false)
        return `Notes of slide ${at.index + 1} set.`
      },
    },
    {
      name: 'delete_slide',
      description: 'Deletes a slide.',
      parameters: { type: 'object', properties: { slide: { type: 'number' } }, required: ['slide'] },
      run: async (args) => {
        const api = editor()
        const read = await content()
        if (typeof read === 'string' || !api) return typeof read === 'string' ? read : 'The presentation is still opening.'
        const at = slideAt(read, (args as { slide?: unknown } | null)?.slide)
        if (!at) return `There is no such slide; the deck has ${read.slides.length}.`
        if (read.slides.length === 1) return 'That is the only slide.'
        await (await api.handleAsync()).deleteSlide(at.slide.id)
        void api.goToSlide(Math.min(at.index + 1, read.slides.length - 1)).catch(() => false)
        return `Deleted slide ${at.index + 1}; the slides after it moved up. They can undo it.`
      },
    },
    {
      name: 'move_slide',
      description: 'Moves a slide to another position.',
      parameters: {
        type: 'object',
        properties: { slide: { type: 'number' }, to: { type: 'number', description: 'Its new number, from 1' } },
        required: ['slide', 'to'],
      },
      run: async (args) => {
        const { slide: n, to } = (args ?? {}) as { slide?: unknown; to?: unknown }
        const api = editor()
        const read = await content()
        if (typeof read === 'string' || !api) return typeof read === 'string' ? read : 'The presentation is still opening.'
        const at = slideAt(read, n)
        const dest = Math.floor(Number(to))
        if (!at) return `There is no slide ${String(n)}; the deck has ${read.slides.length}.`
        if (!(dest >= 1 && dest <= read.slides.length)) return `Give a position from 1 to ${read.slides.length}.`
        await (await api.handleAsync()).moveSlide(at.slide.id, dest - 1)
        void api.goToSlide(dest).catch(() => false)
        return `Moved slide ${at.index + 1} to position ${dest}.`
      },
    },
  ]
}

function placeholderType(placeholder: unknown): string | null {
  const type = (placeholder as { placeholderType?: unknown } | null)?.placeholderType
  return typeof type === 'string' ? type : placeholder ? 'body' : null
}

function refusal(result: { failure: { code: string; message: string } }): string {
  return `Refused (${result.failure.code}): ${result.failure.message}`
}
