import { useEditorChange } from '@blocknote/react'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { EMOJI, useWords } from './words'

type Editor = {
  isEditable: boolean
  document: unknown[]
  updateBlock(block: { id: string }, update: { props: Record<string, string> }): void
  setTextCursorPosition(block: string, placement?: 'start' | 'end'): void
  focus(): void
}

type RenderProps = {
  block: { id: string; type: string; props: Record<string, string> }
  editor: Editor
  contentRef?: (node: HTMLElement | null) => void
}

export function EmojiGrid({ onPick, extra }: { onPick: (emoji: string) => void; extra?: ReactNode }) {
  return (
    <div className="emoji-grid" role="listbox" onMouseDown={(e) => e.preventDefault()}>
      {extra}
      <div className="emoji-cells">
        {EMOJI.map((emoji) => (
          <button key={emoji} type="button" role="option" aria-selected={false} className="emoji-cell" onClick={() => onPick(emoji)}>
            {emoji}
          </button>
        ))}
      </div>
    </div>
  )
}

export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) close()
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return ref
}

export function Callout({ block, editor, contentRef }: RenderProps) {
  const [picking, setPicking] = useState(false)
  const ref = useDismiss(picking, () => setPicking(false))
  return (
    <div className="callout" data-callout="">
      <div className="callout-icon" contentEditable={false} ref={ref}>
        <button type="button" className="callout-emoji" disabled={!editor.isEditable} onClick={() => setPicking((open) => !open)}>
          {block.props.emoji}
        </button>
        {picking ? (
          <div className="popover">
            <EmojiGrid
              onPick={(emoji) => {
                editor.updateBlock(block, { props: { emoji } })
                setPicking(false)
              }}
            />
          </div>
        ) : null}
      </div>
      <div className="callout-text" ref={contentRef} />
    </div>
  )
}

type Heading = { id: string; level: number; text: string }

function headingsOf(blocks: unknown[], out: Heading[] = []): Heading[] {
  for (const raw of blocks) {
    const b = raw as { id: string; type: string; props: { level?: number }; content?: unknown; children: unknown[] }
    if (b.type === 'heading' && Array.isArray(b.content)) {
      const text = (b.content as { type: string; text?: string; content?: { text: string }[] }[])
        .map((n) => (n.type === 'text' ? (n.text ?? '') : (n.content ?? []).map((c) => c.text).join('')))
        .join('')
        .trim()
      if (text) out.push({ id: b.id, level: Number(b.props.level) || 1, text })
    }
    headingsOf(b.children, out)
  }
  return out
}

export function Contents({ editor }: RenderProps) {
  const words = useWords()
  const [headings, setHeadings] = useState<Heading[]>(() => headingsOf(editor.document))
  useEditorChange(() => setHeadings(headingsOf(editor.document)), editor as never)
  const go = (id: string) => {
    document.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    if (editor.isEditable) editor.setTextCursorPosition(id, 'end')
  }
  return (
    <nav className="contents" contentEditable={false} aria-label={words.contents}>
      {headings.length ? (
        headings.map((h) => (
          <button key={h.id} type="button" className="contents-entry" style={{ paddingLeft: `${(Math.min(h.level, 3) - 1) * 16}px` }} onClick={() => go(h.id)}>
            {h.text}
          </button>
        ))
      ) : (
        <p className="contents-empty">{words.noHeadings}</p>
      )}
    </nav>
  )
}

const WEB = /^https?:\/\/[^\s]+$/i

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function Bookmark({ block, editor }: RenderProps) {
  const words = useWords()
  const [draft, setDraft] = useState('')
  const url = block.props.url
  if (!url) {
    if (!editor.isEditable) return <div className="bookmark bookmark-empty" contentEditable={false} />
    const keep = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      const value = draft.trim()
      if (!WEB.test(value)) return
      editor.updateBlock(block, { props: { url: value, title: hostOf(value) } })
    }
    return (
      <div className="bookmark bookmark-empty" contentEditable={false}>
        <input className="bookmark-input" type="url" value={draft} placeholder={words.pasteLink} aria-label={words.bookmark} onChange={(e) => setDraft(e.target.value)} onKeyDown={keep} />
      </div>
    )
  }
  return (
    <div className="bookmark" contentEditable={false}>
      {editor.isEditable ? (
        <input
          className="bookmark-title"
          value={block.props.title}
          aria-label={words.bookmarkTitle}
          onChange={(e) => editor.updateBlock(block, { props: { title: e.target.value } })}
        />
      ) : (
        <span className="bookmark-title">{block.props.title || hostOf(url)}</span>
      )}
      <a className="bookmark-url" href={WEB.test(url) ? url : undefined} target="_blank" rel="noopener noreferrer">
        {url}
      </a>
    </div>
  )
}
