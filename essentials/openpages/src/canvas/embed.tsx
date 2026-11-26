import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { EMBED_PROVIDERS, embedOf } from '../../shared/blocks/embeds'
import { useWords } from './words'
import { useEditorWords } from './words-editor'

const WEB = /^https?:\/\/[^\s]+$/i
const LOWEST = 120
const HIGHEST = 1_600
let focusing: string | null = null

export function focusEmbed(id: string) {
  const field = [...document.querySelectorAll<HTMLElement>('[data-id]')].find((node) => node.dataset.id === id)?.querySelector<HTMLInputElement>('.bookmark-input')
  if (field) field.focus()
  else focusing = id
}

type EmbedEditor = {
  isEditable: boolean
  updateBlock(block: { id: string }, update: { props: Record<string, string | number> }): void
  replaceBlocks(remove: { id: string }[], insert: { type: string; props: Record<string, string> }[]): void
}

type Props = { block: { id: string; props: { url: string; height: number } }; editor: EmbedEditor }

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function EmbedBlock({ block, editor }: Props) {
  const words = useWords()
  const more = useEditorWords()
  const [draft, setDraft] = useState('')
  const [wrong, setWrong] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [drag, setDrag] = useState<{ from: number; at: number; height: number } | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const submit = useRef(() => {})
  const url = block.props.url
  const asking = !url && editor.isEditable
  const embed = url ? embedOf(url) : null
  useLayoutEffect(() => {
    if (!embed) return
    const origin = new URL(embed.src).origin
    const seen = (event: SecurityPolicyViolationEvent) => {
      if (event.blockedURI.startsWith(origin)) setBlocked(true)
    }
    document.addEventListener('securitypolicyviolation', seen)
    return () => document.removeEventListener('securitypolicyviolation', seen)
  }, [embed?.src])
  useEffect(() => {
    const input = field.current
    const view = input?.ownerDocument.defaultView
    if (!input || !view) return
    if (focusing === block.id) {
      focusing = null
      input.focus()
    }
    const guard = (event: KeyboardEvent) => {
      if (event.target !== input) return
      event.stopPropagation()
      if (event.key !== 'Enter' || event.isComposing) return
      event.preventDefault()
      submit.current()
    }
    view.addEventListener('keydown', guard, true)
    return () => view.removeEventListener('keydown', guard, true)
  }, [asking, block.id])
  submit.current = () => {
    const value = draft.trim()
    if (embedOf(value)) editor.updateBlock(block, { props: { url: value } })
    else if (WEB.test(value)) editor.replaceBlocks([block], [{ type: 'bookmark', props: { url: value, title: hostOf(value) } }])
    else setWrong(true)
  }
  if (!url) {
    if (!editor.isEditable) return <div className="bookmark bookmark-empty" contentEditable={false} />
    return (
      <div className="bookmark bookmark-empty" contentEditable={false}>
        <input ref={field} className="bookmark-input" type="url" value={draft} placeholder={words.embedPaste} aria-label={words.embed} onChange={(e) => {
            setDraft(e.target.value)
            setWrong(false)
          }} />
        <span className="bookmark-url">{wrong ? words.embedWrong : EMBED_PROVIDERS.join(', ')}</span>
      </div>
    )
  }
  const link = WEB.test(url) ? url : undefined
  if (!embed || blocked) {
    return (
      <div className="bookmark" contentEditable={false}>
        <span className="bookmark-title">{embed && blocked ? words.embedBlocked.replace('{provider}', embed.provider) : hostOf(url)}</span>
        <a className="bookmark-url" href={link} target="_blank" rel="noopener noreferrer">
          {url}
        </a>
      </div>
    )
  }
  const height = drag?.height ?? (Number(block.props.height) || embed.height)
  const start = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ from: event.clientY, at: height, height })
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (drag) setDrag({ ...drag, height: Math.round(Math.min(HIGHEST, Math.max(LOWEST, drag.at + event.clientY - drag.from))) })
  }
  const stop = () => {
    if (drag && drag.height !== drag.at) editor.updateBlock(block, { props: { height: drag.height } })
    setDrag(null)
  }
  return (
    <div className={`embed${drag ? ' embed-dragging' : ''}`} contentEditable={false}>
      <iframe
        className="embed-frame"
        src={embed.src}
        title={embed.provider}
        style={{ height }}
        loading="lazy"
        allow="fullscreen; encrypted-media; picture-in-picture; clipboard-write"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-popups allow-presentation"
      />
      <div className="embed-foot">
        <span>{embed.provider}</span>
        <a className="bookmark-url" href={link} target="_blank" rel="noopener noreferrer">
          {url}
        </a>
        {link ? (
          <a className="embed-original" href={link} target="_blank" rel="noopener noreferrer">
            {more.viewOriginal} ↗
          </a>
        ) : null}
      </div>
      {editor.isEditable ? <div className="embed-resize" role="separator" aria-orientation="horizontal" aria-label={words.embedResize} onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} /> : null}
    </div>
  )
}
