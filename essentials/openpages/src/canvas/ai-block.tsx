import { createContext, useContext, useEffect, useRef } from 'react'
import { useEditorWords } from './words-editor'

export const PROMPT_MAX = 2_000

type Props = {
  block: { id: string; props: { prompt: string } }
  editor: { isEditable: boolean; updateBlock(block: { id: string }, update: { props: Record<string, string> }): void }
}

export const AiBlockContext = createContext<{ generate: (block: string, prompt: string) => void } | null>(null)

export function AiBlock({ block, editor }: Props) {
  const words = useEditorWords()
  const host = useContext(AiBlockContext)
  const field = useRef<HTMLTextAreaElement>(null)
  const prompt = block.props.prompt
  useEffect(() => {
    const node = field.current
    const view = node?.ownerDocument.defaultView
    if (!node || !view) return
    const keep = (event: KeyboardEvent) => {
      if (event.target === node) event.stopPropagation()
    }
    view.addEventListener('keydown', keep, true)
    return () => view.removeEventListener('keydown', keep, true)
  }, [])
  return (
    <div className="ai-block" contentEditable={false}>
      <span className="ai-block-title">✨ {words.aiBlock}</span>
      <textarea
        ref={field}
        className="ai-block-prompt"
        value={prompt}
        maxLength={PROMPT_MAX}
        rows={2}
        readOnly={!editor.isEditable}
        aria-label={words.aiBlockPrompt}
        placeholder={words.aiBlockPrompt}
        onChange={(e) => editor.updateBlock(block, { props: { prompt: e.target.value.slice(0, PROMPT_MAX) } })}
      />
      {editor.isEditable && host ? (
        <button type="button" className="head-button ai-block-generate" disabled={!prompt.trim()} onClick={() => host.generate(block.id, prompt.trim())}>
          {words.aiBlockGenerate}
        </button>
      ) : null}
    </div>
  )
}
