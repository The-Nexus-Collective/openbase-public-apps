import { useEffect, useState, type RefObject } from 'react'
import type { PageEditor } from './schema'
import type { EditorWords } from './words-editor'

export type SyncedOriginal = { block: string; pages: number }

type Placed = SyncedOriginal & { top: number }

export const editingIn = (words: EditorWords, n: number) => (n === 1 ? words.editingInOne : words.editingIn.replace('{n}', String(n)))

export function SyncedOriginals({ frame, editor, originals, words, onUnsyncAll }: { frame: RefObject<HTMLDivElement | null>; editor: PageEditor; originals: SyncedOriginal[]; words: EditorWords; onUnsyncAll: ((block: string) => void) | null }) {
  const [placed, setPlaced] = useState<Placed[]>([])
  useEffect(() => {
    const marked: HTMLElement[] = []
    const place = () => {
      const root = frame.current
      if (!root) return
      for (const node of marked.splice(0)) node.classList.remove('synced-original')
      const base = root.getBoundingClientRect().top
      setPlaced(
        originals.flatMap((o) => {
          const node = root.querySelector<HTMLElement>(`[data-node-type="blockContainer"][data-id="${CSS.escape(o.block)}"]`)
          if (!node || o.pages < 1) return []
          node.classList.add('synced-original')
          marked.push(node)
          return [{ ...o, top: node.getBoundingClientRect().top - base }]
        }),
      )
    }
    place()
    const stop = editor.onChange(place)
    return () => {
      stop?.()
      for (const node of marked.splice(0)) node.classList.remove('synced-original')
    }
  }, [frame, editor, originals])
  return (
    <>
      {placed.map((p) => (
        <span key={p.block} className="synced-original-label" style={{ top: p.top }} role="note">
          <strong>{words.syncedOriginal}</strong> {editingIn(words, p.pages)}
          {onUnsyncAll ? (
            <button
              type="button"
              className="head-button"
              onClick={(e) => {
                e.stopPropagation()
                onUnsyncAll(p.block)
              }}
            >
              {words.unsyncAll}
            </button>
          ) : null}
        </span>
      ))}
    </>
  )
}
