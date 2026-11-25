import { createContext, useContext, useEffect, useState } from 'react'
import { useBlockNoteEditor } from '@blocknote/react'

export type LinkCard = { url: string; title: string; description: string; site: string; icon: string; image: string }

type DocBlock = { id: string; type: string; props?: Record<string, unknown>; content?: unknown; children?: DocBlock[] }
type Node = { type?: string; props?: Record<string, unknown> }
export type CardUpdate = { id: string; props: Record<string, string> } | { id: string; content: unknown[] }

export const WEB = /^https?:\/\/[^\s]+$/i

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function cardUpdates(blocks: DocBlock[], card: LinkCard): CardUpdate[] {
  const out: CardUpdate[] = []
  for (const block of blocks) {
    const props = block.props ?? {}
    if (block.type === 'bookmark' && props.url === card.url && !props.site) {
      const title = typeof props.title === 'string' && props.title && props.title !== hostOf(card.url) ? props.title : card.title
      out.push({ id: block.id, props: { title, description: card.description, site: card.site, icon: card.icon, image: card.image } })
    }
    if (Array.isArray(block.content)) {
      let changed = false
      const content = (block.content as Node[]).map((node) => {
        if (node.type !== 'linkMention' || node.props?.url !== card.url || node.props.label) return node
        changed = true
        return { ...node, props: { url: card.url, label: card.title, icon: card.icon } }
      })
      if (changed) out.push({ id: block.id, content })
    }
    out.push(...cardUpdates(block.children ?? [], card))
  }
  return out
}

export const LinkCardContext = createContext<{ ask: (url: string) => void }>({ ask: () => {} })

export function useAskedCard(url: string, wanted: boolean): void {
  const { ask } = useContext(LinkCardContext)
  const editor = useBlockNoteEditor()
  useEffect(() => {
    if (wanted && editor.isEditable && WEB.test(url)) ask(url)
  }, [url, wanted, editor.isEditable])
}

export function useFileSource(ref: string): string {
  const editor = useBlockNoteEditor()
  const [source, setSource] = useState('')
  useEffect(() => {
    setSource('')
    if (!ref.startsWith('file:') || !editor.resolveFileUrl) return
    let live = true
    void editor.resolveFileUrl(ref).then(
      (made) => live && setSource(made),
      () => {},
    )
    return () => {
      live = false
    }
  }, [ref])
  return source
}
