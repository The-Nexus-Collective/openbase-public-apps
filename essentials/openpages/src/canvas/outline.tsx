import { useEditorChange } from '@blocknote/react'
import { useEffect, useState, type RefObject } from 'react'
import { headingsOf, type Heading } from './blocks'
import { useFrameTask } from './frame'
import type { PageEditor } from './schema'

const READING_LINE = 120
const SHOWN_FROM = 2

export function currentHeading(tops: { id: string; top: number }[], line = READING_LINE): string | null {
  let current = tops[0]?.id ?? null
  for (const t of tops) if (t.top <= line) current = t.id
  return current
}

const sameHeadings = (a: Heading[], b: Heading[]) => a.length === b.length && a.every((h, i) => h.id === b[i]!.id && h.level === b[i]!.level && h.text === b[i]!.text)

const blockOf = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"]`)

export function FloatingOutline({ editor, frame, label }: { editor: PageEditor; frame: RefObject<HTMLDivElement | null>; label: string }) {
  const [headings, setHeadings] = useState<Heading[]>(() => headingsOf(editor.document))
  const [current, setCurrent] = useState<string | null>(null)
  const recount = useFrameTask(() => {
    const next = headingsOf(editor.document)
    setHeadings((now) => (sameHeadings(now, next) ? now : next))
  })
  useEditorChange(recount, editor as never)
  useEffect(() => {
    const root = frame.current
    if (!root) return
    const doc = root.ownerDocument
    const find = () => setCurrent(currentHeading(headings.flatMap((h) => {
      const el = blockOf(root, h.id)
      return el ? [{ id: h.id, top: el.getBoundingClientRect().top }] : []
    })))
    find()
    doc.addEventListener('scroll', find, { capture: true, passive: true })
    doc.defaultView?.addEventListener('resize', find)
    return () => {
      doc.removeEventListener('scroll', find, { capture: true })
      doc.defaultView?.removeEventListener('resize', find)
    }
  }, [frame, headings])
  if (headings.length < SHOWN_FROM) return null
  const go = (id: string) => {
    const root = frame.current
    if (root) blockOf(root, id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setCurrent(id)
  }
  return (
    <nav className="floating-outline" aria-label={label}>
      {headings.map((h) => (
        <button
          key={h.id}
          type="button"
          className={`floating-outline-entry${h.id === current ? ' current' : ''}`}
          data-level={Math.min(h.level, 4)}
          aria-current={h.id === current ? 'location' : undefined}
          title={h.text}
          onClick={() => go(h.id)}
        >
          <span className="floating-outline-bar" aria-hidden />
          <span className="floating-outline-text">{h.text}</span>
        </button>
      ))}
    </nav>
  )
}
