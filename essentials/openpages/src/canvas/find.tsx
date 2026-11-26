import { createExtension } from '@blocknote/core'
import type { Node } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { PageEditor } from './schema'
import type { EditorWords } from './words-editor'

export type Match = { from: number; to: number }
type Asked = { query: string; matchCase: boolean; current: number }

const MOST_MATCHES = 1_000
export const findKey = new PluginKey<Asked>('findInPage')

export function matchesIn(doc: Node, query: string, matchCase: boolean): Match[] {
  if (!query) return []
  const wanted = matchCase ? query : query.toLowerCase()
  const out: Match[] = []
  doc.descendants((node, pos) => {
    if (out.length >= MOST_MATCHES) return false
    if (!node.isTextblock) return true
    let text = ''
    node.forEach((child) => {
      text += child.isText ? child.text! : '￼'.repeat(child.nodeSize)
    })
    const hay = matchCase ? text : text.toLowerCase()
    for (let at = hay.indexOf(wanted); at >= 0 && out.length < MOST_MATCHES; at = hay.indexOf(wanted, at + wanted.length)) out.push({ from: pos + 1 + at, to: pos + 1 + at + wanted.length })
    return false
  })
  return out
}

const askedOf = (state: EditorState): Asked => findKey.getState(state) ?? { query: '', matchCase: false, current: 0 }

export const findInPage = createExtension({
  key: 'findInPage',
  prosemirrorPlugins: [
    new Plugin<Asked>({
      key: findKey,
      state: {
        init: () => ({ query: '', matchCase: false, current: 0 }),
        apply: (tr, value) => (tr.getMeta(findKey) as Asked | undefined) ?? value,
      },
      props: {
        decorations: (state) => {
          const asked = askedOf(state)
          const found = matchesIn(state.doc, asked.query, asked.matchCase)
          if (!found.length) return null
          return DecorationSet.create(state.doc, found.map((m, i) => Decoration.inline(m.from, m.to, { class: i === asked.current % found.length ? 'find-match find-current' : 'find-match' })))
        },
      },
    }),
  ],
})

function ask(editor: PageEditor, asked: Asked) {
  editor.prosemirrorView?.dispatch(editor.prosemirrorState.tr.setMeta(findKey, asked).setMeta('addToHistory', false))
}

function show(editor: PageEditor, match: Match | undefined) {
  if (!match) return
  try {
    const { node } = editor.prosemirrorView!.domAtPos(match.from)
    const shown = node instanceof Element ? node : node.parentElement
    shown?.scrollIntoView?.({ block: 'center' })
  } catch {
    return
  }
}

export function replaceMatches(editor: PageEditor, query: string, matchCase: boolean, by: string, only?: number): number {
  const found = matchesIn(editor.prosemirrorState.doc, query, matchCase)
  const chosen = only === undefined ? found : found.slice(only, only + 1)
  if (!chosen.length) return 0
  editor.transact((tr) => {
    for (const m of [...chosen].reverse()) {
      if (by) tr.insertText(by, m.from, m.to)
      else tr.delete(m.from, m.to)
    }
  })
  return chosen.length
}

export function useFindKey(frame: RefObject<HTMLElement | null>, open: () => void) {
  const live = useRef(open)
  live.current = open
  useEffect(() => {
    const doc = frame.current?.ownerDocument
    if (!doc) return
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing || event.key.toLowerCase() !== 'f') return
      event.preventDefault()
      event.stopPropagation()
      live.current()
    }
    doc.addEventListener('keydown', onKey, true)
    return () => doc.removeEventListener('keydown', onKey, true)
  }, [frame])
}

export function FindBar({ editor, words, editable, asked, onClose }: { editor: PageEditor; words: EditorWords; editable: boolean; asked: number; onClose: () => void }) {
  const [query, setQuery] = useState(() => editor.getSelectedText().slice(0, 200))
  const [by, setBy] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [current, setCurrent] = useState(0)
  const [, setVersion] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [asked])
  useEffect(() => editor.onChange(() => setVersion((v) => v + 1)), [editor])
  const found = matchesIn(editor.prosemirrorState.doc, query, matchCase)
  const at = found.length ? ((current % found.length) + found.length) % found.length : 0
  useEffect(() => {
    ask(editor, { query, matchCase, current: at })
    show(editor, found[at])
  }, [editor, query, matchCase, at, found.length])
  useEffect(() => () => ask(editor, { query: '', matchCase: false, current: 0 }), [editor])
  const move = (by1: number) => setCurrent(at + by1)
  return (
    <div
      className="find-bar"
      role="search"
      aria-label={words.find}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onClose()
      }}
    >
      <input
        ref={field}
        className="find-input"
        value={query}
        placeholder={words.find}
        aria-label={words.find}
        onChange={(e) => {
          setQuery(e.target.value)
          setCurrent(0)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          move(e.shiftKey ? -1 : 1)
        }}
      />
      <span className="find-count" aria-live="polite">
        {query ? (found.length ? words.findCount.replace('{i}', String(at + 1)).replace('{n}', String(found.length)) : words.noMatches) : ''}
      </span>
      <button type="button" aria-label={words.findPrevious} title={words.findPrevious} disabled={!found.length} onClick={() => move(-1)}>
        ↑
      </button>
      <button type="button" aria-label={words.findNext} title={words.findNext} disabled={!found.length} onClick={() => move(1)}>
        ↓
      </button>
      <button type="button" aria-label={words.matchCase} title={words.matchCase} aria-pressed={matchCase} onClick={() => setMatchCase((m) => !m)}>
        Aa
      </button>
      {editable ? (
        <>
          <input className="find-input" value={by} placeholder={words.replaceWith} aria-label={words.replaceWith} onChange={(e) => setBy(e.target.value)} />
          <button type="button" disabled={!found.length} onClick={() => replaceMatches(editor, query, matchCase, by, at)}>
            {words.replace}
          </button>
          <button
            type="button"
            disabled={!found.length}
            onClick={() => {
              replaceMatches(editor, query, matchCase, by)
              setCurrent(0)
            }}
          >
            {words.replaceAll}
          </button>
        </>
      ) : null}
      <button type="button" aria-label={words.closeFind} title={words.closeFind} onClick={onClose}>
        ✕
      </button>
    </div>
  )
}
