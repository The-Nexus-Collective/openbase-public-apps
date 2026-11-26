import { useEffect, useRef, useState } from 'react'
import { useWords } from './words'
import { useEditorWords } from './words-editor'

export const HTML_MAX = 20_000
const LOWEST = 60
const HIGHEST = 1_600

type Props = {
  block: { id: string; props: { html: string; height: number } }
  editor: { isEditable: boolean; updateBlock(block: { id: string }, update: { props: Record<string, string | number> }): void }
}

export const frameHeight = (raw: unknown) => Math.min(HIGHEST, Math.max(LOWEST, Math.round(Number(raw) || 240)))

export function HtmlEmbedBlock({ block, editor }: Props) {
  const words = useWords()
  const more = useEditorWords()
  const html = block.props.html
  const [editing, setEditing] = useState(!html && editor.isEditable)
  const height = frameHeight(block.props.height)
  const source = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const field = source.current
    const view = field?.ownerDocument.defaultView
    if (!field || !view) return
    const keep = (event: KeyboardEvent) => {
      if (event.target === field) event.stopPropagation()
    }
    view.addEventListener('keydown', keep, true)
    return () => view.removeEventListener('keydown', keep, true)
  }, [editing])
  return (
    <div className="html-embed" contentEditable={false}>
      {html ? <iframe className="embed-frame" title={more.htmlEmbed} sandbox="" srcDoc={html} style={{ height }} referrerPolicy="no-referrer" /> : <div className="bookmark bookmark-empty">{more.htmlEmbedEmpty}</div>}
      {editor.isEditable ? (
        <div className="html-embed-edit">
          <button type="button" className="head-button" onClick={() => setEditing((now) => !now)}>
            {editing ? words.buttonDone : more.htmlEmbedEdit}
          </button>
          {editing ? (
            <>
              <textarea
                ref={source}
                className="html-embed-source"
                value={html}
                maxLength={HTML_MAX}
                aria-label={more.htmlEmbed}
                placeholder="<p>…</p>"
                spellCheck={false}
                onChange={(e) => editor.updateBlock(block, { props: { html: e.target.value.slice(0, HTML_MAX) } })}
              />
              <label className="action-button-row">
                <span>{more.htmlEmbedHeight}</span>
                <input type="number" min={LOWEST} max={HIGHEST} step={20} value={height} onChange={(e) => editor.updateBlock(block, { props: { height: frameHeight(e.target.value) } })} />
              </label>
              <span className="template-button-hint">{more.htmlEmbedHint}</span>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
