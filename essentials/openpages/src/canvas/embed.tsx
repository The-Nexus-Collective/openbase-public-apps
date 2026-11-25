import { useLayoutEffect, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { EMBED_PROVIDERS, embedOf } from '../../shared/blocks/embeds'
import { useWords } from './words'

const WEB = /^https?:\/\/[^\s]+$/i
const LOWEST = 120
const HIGHEST = 1_600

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
  const [draft, setDraft] = useState('')
  const [wrong, setWrong] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [drag, setDrag] = useState<{ from: number; at: number; height: number } | null>(null)
  const url = block.props.url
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
  if (!url) {
    if (!editor.isEditable) return <div className="bookmark bookmark-empty" contentEditable={false} />
    const keep = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      const value = draft.trim()
      if (embedOf(value)) editor.updateBlock(block, { props: { url: value } })
      else if (WEB.test(value)) editor.replaceBlocks([block], [{ type: 'bookmark', props: { url: value, title: hostOf(value) } }])
      else setWrong(true)
    }
    return (
      <div className="bookmark bookmark-empty" contentEditable={false}>
        <input className="bookmark-input" type="url" value={draft} placeholder={words.embedPaste} aria-label={words.embed} onChange={(e) => {
            setDraft(e.target.value)
            setWrong(false)
          }} onKeyDown={keep} />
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
        sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-forms"
      />
      <div className="embed-foot">
        <span>{embed.provider}</span>
        <a className="bookmark-url" href={link} target="_blank" rel="noopener noreferrer">
          {url}
        </a>
      </div>
      {editor.isEditable ? <div className="embed-resize" role="separator" aria-orientation="horizontal" aria-label={words.embedResize} onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} /> : null}
    </div>
  )
}
