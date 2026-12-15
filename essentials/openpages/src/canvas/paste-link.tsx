import { useEffect, useState, type RefObject } from 'react'
import { embedOf } from '../../shared/blocks/embeds'
import { cloudConnectorOf, cloudName } from '../../shared/cloud-files'
import type { PageEditor } from './schema'
import type { Words } from './words'

export type LinkedPage = { id: string; slug: string; title: string }
export type PastedLink = { block: string; url: string; page: LinkedPage | null; embed: boolean; cloud?: boolean }
export type PasteChoice = 'dismiss' | 'mention' | 'bookmark' | 'embed' | 'cloudFile'

type Item = { type: string; href?: string; text?: string; content?: unknown; props?: Record<string, unknown>; styles?: Record<string, unknown> }

const PAGE_PATH = /\/pages\/([0-9A-Za-z-]{1,64})(?:[/#?]|$)/

export function linkOf(text: string): string | null {
  const raw = text.trim()
  if (!raw || raw.length > 2_048 || /\s/.test(raw)) return null
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

export function pageIdOfLink(url: string): string | null {
  const parsed = new URL(url)
  return PAGE_PATH.exec(parsed.pathname + parsed.hash)?.[1] ?? null
}

export function pageOfLink(url: string, pages: LinkedPage[]): LinkedPage | null {
  const id = pageIdOfLink(url)
  return id ? (pages.find((p) => p.id === id) ?? null) : null
}

export function pasteLink(editor: PageEditor, text: string, pages: LinkedPage[]): PastedLink | 'linked' | null {
  const url = linkOf(text)
  if (!url) return null
  const { selection } = editor.prosemirrorState
  const { $from, $to } = selection
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return null
  if (!selection.empty) {
    if ($from.parent !== $to.parent) return null
    editor.createLink(url)
    return 'linked'
  }
  const block = editor.getTextCursorPosition().block
  if (!Array.isArray(block.content)) return null
  editor.insertInlineContent([{ type: 'link', href: url, content: url } as never])
  return { block: block.id, url, page: pageOfLink(url, pages), embed: embedOf(url) !== null, ...(cloudConnectorOf(url) ? { cloud: true } : {}) }
}

function withoutLink(content: Item[], url: string): { before: Item[]; after: Item[] } | null {
  const at = content.map((item) => item.type === 'link' && item.href === url).lastIndexOf(true)
  return at < 0 ? null : { before: content.slice(0, at), after: content.slice(at + 1) }
}

const blank = (items: Item[]) => items.every((item) => item.type === 'text' && !(item.text ?? '').trim())

export function choosePaste(editor: PageEditor, pasted: PastedLink, choice: PasteChoice): boolean {
  if (choice === 'dismiss') return true
  const block = editor.getBlock(pasted.block)
  if (!block || !Array.isArray(block.content)) return false
  const parts = withoutLink(block.content as Item[], pasted.url)
  if (!parts) return false
  if (choice === 'mention') {
    const mention: Item = pasted.page
      ? { type: 'pageMention', props: { slug: pasted.page.slug, label: pasted.page.title } }
      : { type: 'linkMention', props: { url: pasted.url, label: '', icon: '' } }
    editor.updateBlock(block.id, { content: [...parts.before, mention, ...parts.after] } as never)
    return true
  }
  if (choice === 'embed' && !pasted.embed) return false
  if (choice === 'cloudFile' && !pasted.cloud) return false
  const made =
    choice === 'embed'
      ? { type: 'embed', props: { url: pasted.url } }
      : choice === 'cloudFile'
        ? { type: 'cloudFile', props: { url: pasted.url, connector: cloudConnectorOf(pasted.url) ?? '', name: cloudName(pasted.url) } }
        : { type: 'bookmark', props: { url: pasted.url, title: '' } }
  const rest = [...parts.before, ...parts.after]
  if (block.type === 'paragraph' && blank(rest)) {
    editor.updateBlock(block.id, made as never)
    return true
  }
  editor.transact(() => {
    editor.updateBlock(block.id, { content: rest } as never)
    editor.insertBlocks([made] as never, block.id, 'after')
  })
  return true
}

export function pasteChoices(pasted: PastedLink): PasteChoice[] {
  return ['dismiss', ...(pasted.cloud ? (['cloudFile'] as const) : []), 'mention', 'bookmark', ...(pasted.embed ? (['embed'] as const) : [])]
}

const MOVES = new Set(['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab'])

export function PasteMenu({ pasted, editor, words, frame, onClose }: { pasted: PastedLink; editor: PageEditor; words: Words; frame: RefObject<HTMLDivElement | null>; onClose: () => void }) {
  const choices = pasteChoices(pasted)
  const [index, setIndex] = useState(0)
  const [place] = useState(() => {
    try {
      const at = editor.prosemirrorView.coordsAtPos(editor.prosemirrorState.selection.from)
      const base = frame.current?.getBoundingClientRect()
      return { top: at.bottom - (base?.top ?? 0) + 4, left: Math.max(0, at.left - (base?.left ?? 0)) }
    } catch {
      return { top: 0, left: 0 }
    }
  })
  const pick = (choice: PasteChoice) => {
    choosePaste(editor, pasted, choice)
    onClose()
  }
  useEffect(() => {
    const doc = frame.current?.ownerDocument
    if (!doc) return
    const key = (event: KeyboardEvent) => {
      if (!MOVES.has(event.key) || event.metaKey || event.ctrlKey || event.altKey) {
        onClose()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') onClose()
      else if (event.key === 'Enter') pick(choices[index]!)
      else setIndex((now) => (now + (event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey) ? choices.length - 1 : 1)) % choices.length)
    }
    const away = (event: MouseEvent) => {
      if (!(event.target instanceof Node) || !frame.current?.querySelector('.paste-menu')?.contains(event.target)) onClose()
    }
    doc.addEventListener('keydown', key, true)
    doc.addEventListener('mousedown', away, true)
    return () => {
      doc.removeEventListener('keydown', key, true)
      doc.removeEventListener('mousedown', away, true)
    }
  })
  const label: Record<PasteChoice, string> = { dismiss: words.pasteDismiss, mention: pasted.page ? words.pasteMentionPage : words.pasteMention, bookmark: words.bookmark, embed: words.embed, cloudFile: words.cloudFile }
  return (
    <div className="paste-menu" role="menu" aria-label={words.pasteAs} style={{ top: place.top, left: place.left }} onMouseDown={(e) => e.preventDefault()}>
      <div className="paste-menu-title">{words.pasteAs}</div>
      {choices.map((choice, i) => (
        <button key={choice} type="button" role="menuitem" data-choice={choice} aria-current={i === index} className={i === index ? 'active' : undefined} onMouseEnter={() => setIndex(i)} onClick={() => pick(choice)}>
          {label[choice]}
        </button>
      ))}
    </div>
  )
}
