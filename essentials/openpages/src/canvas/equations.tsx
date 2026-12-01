import { createExtension, type BlockNoteEditor } from '@blocknote/core'
import { SourceBlockWithPreviewExtension } from '@blocknote/core/extensions'
import { SourceBlockWithPreview, SourceInlineContentWithPreview } from '@blocknote/react'
import { TextSelection } from 'prosemirror-state'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PageEditor } from './schema'
import { useWords } from './words'

const TYPED = /\$\$([^$\n￼]{1,2000})\$$/

export function openEquation(editor: PageEditor, id: string) {
  editor.getExtension(SourceBlockWithPreviewExtension)?.store.setState((state) => ({ ...state, popupOpen: id }))
  editor.setTextCursorPosition(id, 'end')
  editor.focus()
}

export function openInlineEquation(editor: PageEditor) {
  const view = editor.prosemirrorView
  if (!view) return
  const { $from } = view.state.selection
  if ($from.nodeBefore?.type.name !== 'inlineEquation') return
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, $from.pos - 1)))
  editor.focus()
}

type Katex = (typeof import('katex'))['default']

let katex: Katex | null = null
let loading: Promise<Katex> | null = null

function loadKatex(): Promise<Katex> {
  loading ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(
    ([module]) => (katex = module.default),
    (error: unknown) => {
      loading = null
      throw error
    },
  )
  return loading
}

function useKatex(source: string): Katex | null {
  const [ready, setReady] = useState(katex)
  useEffect(() => {
    if (!ready) void loadKatex().then(setReady, () => {})
  }, [ready, source])
  return ready
}

function rendered(katex: Katex, tex: string, display: boolean): { html: string } | { error: string } {
  try {
    return { html: katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore', trust: false, maxSize: 50, maxExpand: 500 }) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

function usePreview(source: string, display: boolean): { preview?: ReactNode; error?: string } {
  const good = useRef<string | undefined>(undefined)
  const katex = useKatex(source)
  const result = useMemo(() => (katex && source.trim() ? rendered(katex, source, display) : null), [katex, source, display])
  if (result && 'html' in result) good.current = result.html
  const html = result && 'html' in result ? result.html : good.current
  if (!katex && source.trim()) return { preview: <span className={display ? 'equation-preview equation-block' : 'equation-preview'}>{source}</span> }
  return {
    preview: html ? <span className={display ? 'equation-preview equation-block' : 'equation-preview'} dangerouslySetInnerHTML={{ __html: html }} /> : undefined,
    error: result && 'error' in result ? result.error : undefined,
  }
}

type BlockProps = { block: { id: string; content?: unknown }; editor: BlockNoteEditor<any, any, any>; contentRef: (node: HTMLElement | null) => void }

const plainText = (content: unknown) => (Array.isArray(content) ? content.map((n: { text?: string }) => n.text ?? '').join('') : typeof content === 'string' ? content : '')

export function EquationBlock({ block, editor, contentRef }: BlockProps) {
  const words = useWords()
  const source = plainText(block.content)
  const { preview, error } = usePreview(source, true)
  return (
    <SourceBlockWithPreview
      block={block as never}
      editor={editor}
      contentRef={contentRef}
      source={source.trim() ? source : ''}
      preview={preview}
      error={error}
      emptySourcePlaceholder={words.equationEmpty}
      errorPreview={words.equationError}
      sourcePlaceholder={words.equationPlaceholder}
    />
  )
}

type InlineProps = { inlineContent: { content?: unknown }; editor: BlockNoteEditor<any, any, any>; contentRef: (node: HTMLElement | null) => void; node: { nodeSize: number }; getPos: () => number | undefined }

export function InlineEquation({ inlineContent, editor, contentRef, node, getPos }: InlineProps) {
  const words = useWords()
  const source = plainText(inlineContent.content)
  const { preview, error } = usePreview(source, false)
  return (
    <SourceInlineContentWithPreview
      editor={editor}
      node={node as never}
      getPos={getPos}
      contentRef={contentRef}
      source={source.trim() ? source : ''}
      preview={preview}
      error={error}
      emptySourcePlaceholder={words.equationEmpty}
      errorPreview={words.equationError}
      sourcePlaceholder={words.equationPlaceholder}
    />
  )
}

export const typedEquation = createExtension({
  key: 'typedEquation',
  keyboardShortcuts: {
    $: ({ editor }) => {
      const { selection, schema } = editor.prosemirrorState
      const type = schema.nodes.inlineEquation
      const { $from } = selection
      if (!type || !selection.empty || !$from.parent.isTextblock || $from.parent.type.spec.code || $from.marks().some((m) => m.type.name === 'code')) return false
      const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '￼')
      const found = TYPED.exec(before)
      const tex = found?.[1]?.trim()
      if (!found || !tex) return false
      const from = $from.pos - found[0].length
      if (from < $from.start() || selection.$from.doc.textBetween(from, $from.pos, '\n', '￼') !== found[0]) return false
      editor.transact((tr) => {
        tr.replaceWith(from, $from.pos, type.create(null, schema.text(tex)))
      })
      return true
    },
  },
})
