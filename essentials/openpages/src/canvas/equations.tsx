import 'katex/dist/katex.min.css'
import { createExtension, type BlockNoteEditor } from '@blocknote/core'
import { SourceBlockWithPreview, SourceInlineContentWithPreview, useSourceBlockPreviewPopup, useSourceInlineContentPreviewPopup } from '@blocknote/react'
import katex from 'katex'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useWords } from './words'

const TYPED = /\$\$([^$\n￼]{1,2000})\$$/
let opening = false

export const openNextEquation = () => {
  opening = true
}

function rendered(tex: string, display: boolean): { html: string } | { error: string } {
  try {
    return { html: katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore', trust: false, maxSize: 50, maxExpand: 500 }) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

function usePreview(source: string, display: boolean): { preview?: ReactNode; error?: string } {
  const good = useRef<string | undefined>(undefined)
  const result = useMemo(() => (source.trim() ? rendered(source, display) : null), [source, display])
  if (result && 'html' in result) good.current = result.html
  const html = result && 'html' in result ? result.html : good.current
  return {
    preview: html ? <span className={display ? 'equation-preview equation-block' : 'equation-preview'} dangerouslySetInnerHTML={{ __html: html }} /> : undefined,
    error: result && 'error' in result ? result.error : undefined,
  }
}

function useOpening(source: string, editable: boolean, open: () => void) {
  useEffect(() => {
    if (!opening) return
    opening = false
    if (editable && !source) open()
  }, [])
}

type BlockProps = { block: { id: string; content?: unknown }; editor: BlockNoteEditor<any, any, any>; contentRef: (node: HTMLElement | null) => void }

const plainText = (content: unknown) => (Array.isArray(content) ? content.map((n: { text?: string }) => n.text ?? '').join('') : typeof content === 'string' ? content : '')

export function EquationBlock({ block, editor, contentRef }: BlockProps) {
  const words = useWords()
  const source = plainText(block.content)
  const popup = useSourceBlockPreviewPopup({ editor, block })
  useOpening(source, editor.isEditable, popup.open)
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
  const popup = useSourceInlineContentPreviewPopup({ editor, node, getPos })
  useOpening(source, editor.isEditable, popup.open)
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
