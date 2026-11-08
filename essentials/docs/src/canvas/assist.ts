import type { DocxEditorRef } from '@betteroffice/docx-react'
import type { CanvasTool } from '@openbase/app-sdk/canvas'

const STORY = 'body'
const PAGE = 300
/** What a step may return to the assistant stays below the shell's limit. */
const CHARS = 18_000

type Edits = Parameters<DocxEditorRef['applyEdits']>[0]['steps']
type Step = Edits[number]

/** Steps the assistant takes in the open Word file: each change is a tracked change by the assistant that the person accepts or rejects. */
export function docTools(editor: () => DocxEditorRef | null, author: string, writable: boolean): CanvasTool[] {
  const read: CanvasTool = {
    name: 'read_document',
    description: `Reads the open document's paragraphs with their ids and styles, ${PAGE} at a time. Read before changing it; the ids stay valid until the paragraph is removed.`,
    parameters: { type: 'object', properties: { from: { type: 'number', description: 'Index of the first paragraph; defaults to 0' } } },
    run: async (args) => {
      const ref = editor()
      if (!ref) return 'The document is still opening.'
      const result = await ref.readParagraphs({ story: STORY, view: 'accepted' })
      if (!result.ok) return refusal(result)
      const from = Math.max(0, Math.floor(Number((args as { from?: unknown } | null)?.from) || 0))
      const styles = [...new Set(result.paragraphs.map((p) => p.styleId).filter(Boolean))]
      const lines = [`${result.paragraphs.length} paragraphs. Styles in use: ${styles.join(', ') || 'none'}.`]
      let size = lines[0]!.length
      let next = from
      for (const p of result.paragraphs.slice(from, from + PAGE)) {
        const line = `${next}. [${p.paraId}]${p.styleId ? ` (${p.styleId})` : ''} ${p.text}`
        if (size + line.length > CHARS && next > from) break
        lines.push(line.slice(0, CHARS))
        size += line.length + 1
        next++
      }
      if (next < result.paragraphs.length) lines.push(`… ${result.paragraphs.length - next} more; read on with from=${next}.`)
      return lines.join('\n')
    },
  }
  if (!writable) return [read]

  /**
   * Text changes are tracked; the editor tracks no paragraph structure, so those apply directly and
   * undo like typing. Each batch is validated first: the editor keeps every applied batch, refused
   * ones included, to replay when its worker restarts, and a refused one there closes the document.
   */
  const edit = async (steps: Step[], tracked: boolean) => {
    const ref = editor()
    if (!ref) return 'The document is still opening.'
    const current = await ref.readParagraphs({ story: STORY, view: 'accepted', paraIds: [] })
    if (!current.ok) return refusal(current)
    const suggest = { author, date: new Date().toISOString() }
    const request = { expectVersion: current.version, source: 'agent' as const, steps: tracked ? steps.map((s) => ({ ...s, suggest }) as Step) : steps }
    const check = await ref.validateEdits(request)
    if (!check.ok) return refusal(check)
    const result = await ref.applyEdits(request)
    return result.ok ? result : refusal(result)
  }

  /** Takes an id as read_document lists it, without its story prefix, or the paragraph's number. */
  const resolve = async (id: unknown): Promise<{ story: string; paraId: string } | string> => {
    const ref = editor()
    if (!ref) return 'The document is still opening.'
    const all = await ref.readParagraphs({ story: STORY, view: 'accepted' })
    if (!all.ok) return refusal(all)
    const want = String(id ?? '').trim().replace(/^\[|\]$/g, '')
    if (!want) return 'Give the paragraph id from read_document.'
    const found =
      all.paragraphs.find((p) => p.paraId === want) ??
      (/^\d+$/.test(want) ? all.paragraphs[Number(want)] : undefined) ??
      all.paragraphs.find((p) => p.paraId.endsWith(`:${want}`))
    return found ? { story: STORY, paraId: found.paraId } : `There is no paragraph "${want}"; read_document lists them as "number. [id]".`
  }

  const show = (paraId: string | undefined) => {
    if (paraId) void editor()?.scrollToParagraph(paraId).catch(() => false)
  }

  const TRACKED = ` They see it as a tracked change by ${author} to accept or reject.`

  return [
    read,
    {
      name: 'replace_text',
      description:
        'Replaces text in one paragraph: `find` is an exact, case-sensitive piece of it (omit it to replace the whole paragraph). An empty `replace` deletes. Stays inside the paragraph, without line breaks; use insert_paragraphs for new paragraphs.',
      parameters: {
        type: 'object',
        properties: { paragraph: { type: 'string', description: 'Paragraph id or number from read_document' }, find: { type: 'string' }, replace: { type: 'string' } },
        required: ['paragraph', 'replace'],
      },
      run: async (args) => {
        const { paragraph: id, find, replace } = (args ?? {}) as { paragraph?: unknown; find?: unknown; replace?: unknown }
        if (typeof replace !== 'string') return 'Give the replacement text.'
        const at = await resolve(id)
        if (typeof at === 'string') return at
        const target =
          typeof find === 'string' && find
            ? ({ kind: 'search', text: find, within: { kind: 'paragraph', ...at }, view: 'accepted' } as const)
            : ({ kind: 'paragraph', ...at } as const)
        const result = await edit([replace ? { op: 'replaceText', target, text: replace } : { op: 'deleteText', target }], true)
        if (typeof result === 'string' && target.kind === 'search' && /missing-target|ambiguous-target/.test(result)) {
          return `"${target.text}" is not exactly once in that paragraph (the search is exact and case-sensitive); read_document shows its text.`
        }
        if (typeof result === 'string') return result
        show(at.paraId)
        return `Changed.${TRACKED}`
      },
    },
    {
      name: 'insert_paragraphs',
      description:
        'Adds paragraphs after (or before) a paragraph, or at the end of the document without either. Give headings a heading style such as Heading1 or Heading2 (see "Styles in use"); without a style a paragraph takes the style of the one it is next to.',
      parameters: {
        type: 'object',
        properties: {
          after: { type: 'string', description: 'Paragraph id or number' },
          before: { type: 'string', description: 'Paragraph id or number' },
          paragraphs: {
            type: 'array',
            items: { type: 'object', properties: { text: { type: 'string' }, style: { type: 'string' } }, required: ['text'] },
          },
        },
        required: ['paragraphs'],
      },
      run: async (args) => {
        const { after, before, paragraphs } = (args ?? {}) as { after?: unknown; before?: unknown; paragraphs?: unknown }
        if (!Array.isArray(paragraphs) || !paragraphs.length) return 'Give the paragraphs to add.'
        const input = paragraphs.map((p) => {
          const { text, style } = (p ?? {}) as { text?: unknown; style?: unknown }
          return { text: String(text ?? '').replace(/\s*[\r\n]+\s*/g, ' '), ...(typeof style === 'string' && style ? { styleId: style } : {}) }
        })
        const given = after ?? before
        const atStart = after === undefined && before !== undefined
        let anchor: { story: string; paraId: string }
        if (given !== undefined && given !== null && given !== '') {
          const found = await resolve(given)
          if (typeof found === 'string') return found
          anchor = found
        } else {
          const ref = editor()
          const all = ref && (await ref.readParagraphs({ story: STORY, view: 'accepted' }))
          if (!all) return 'The document is still opening.'
          if (!all.ok) return refusal(all)
          const last = all.paragraphs.at(-1)
          if (!last) return 'The document has no paragraph to add after.'
          anchor = { story: STORY, paraId: last.paraId }
        }
        const at = atStart ? 'start' : 'end'
        const added = await edit([{ op: 'insertParagraphs', target: anchor, at, paragraphs: input.map((p) => ({ ...p, text: '' })) }], false)
        if (typeof added === 'string') return added
        const fresh = added.receipts[0]?.newParagraphs ?? []
        show(fresh[0]?.paraId)
        const filled = fresh.flatMap((p, i) => (input[i]?.text ? [{ op: 'insertText' as const, target: { kind: 'paragraph' as const, ...p }, at: 'end' as const, text: input[i]!.text }] : []))
        const typed = filled.length ? await edit(filled, true) : null
        if (typeof typed === 'string') return `Added ${fresh.length} empty paragraphs, but their text was refused: ${typed}`
        return `Added ${fresh.length} paragraph${fresh.length === 1 ? '' : 's'} (ids ${fresh.map((p) => p.paraId).join(', ')}).${TRACKED}`
      },
    },
    {
      name: 'delete_paragraphs',
      description: 'Deletes a paragraph, or every paragraph from `first` to `last`. To strike text so they can reject it, use replace_text with an empty replacement instead.',
      parameters: { type: 'object', properties: { first: { type: 'string' }, last: { type: 'string' } }, required: ['first'] },
      run: async (args) => {
        const { first, last } = (args ?? {}) as { first?: unknown; last?: unknown }
        const from = await resolve(first)
        if (typeof from === 'string') return from
        const to = last === undefined || last === null || last === '' ? from : await resolve(last)
        if (typeof to === 'string') return to
        show(from.paraId)
        const result = await edit([{ op: 'deleteParagraphs', story: STORY, firstParaId: from.paraId, lastParaId: to.paraId }], false)
        return typeof result === 'string' ? result : 'Deleted; they can undo it.'
      },
    },
    {
      name: 'set_style',
      description: 'Gives a paragraph another paragraph style, e.g. Heading1, Heading2, Title or the body style (see "Styles in use").',
      parameters: { type: 'object', properties: { paragraph: { type: 'string' }, style: { type: 'string' } }, required: ['paragraph', 'style'] },
      run: async (args) => {
        const { paragraph: id, style } = (args ?? {}) as { paragraph?: unknown; style?: unknown }
        if (typeof style !== 'string' || !style) return 'Give the style.'
        const at = await resolve(id)
        if (typeof at === 'string') return at
        const result = await edit([{ op: 'setParagraphStyle', target: at, styleId: style }], false)
        if (typeof result === 'string') return result
        show(at.paraId)
        return 'Restyled.'
      },
    },
  ]
}

function refusal(result: { failure: { code: string; message: string } }): string {
  return `Refused (${result.failure.code}): ${result.failure.message}`
}
