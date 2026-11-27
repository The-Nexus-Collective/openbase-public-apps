import { useComponentsContext } from '@blocknote/react'
import type { EditorState, Transaction } from 'prosemirror-state'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { onlySuggests, sameInline } from '../../shared/blocks/suggestions'
import type { Block, Inline } from '../../shared/blocks/types'
import { colourOf, RAW, resolveAll, resolveSuggestions, suggestionsIn, suggestMode, type Suggestion } from './suggest'
import { moreWordsFor, type MoreWords } from './words-more'
import type { BlockChange } from '../../openbase.app'

export type Pending = { id: string; block: string; by: string; base: Inline[]; content: Inline[]; mine?: boolean; after?: string | null; change?: BlockChange }
export type SuggestProps = { me?: string; mayComment?: boolean; suggest?: { on: boolean; at: number } | null; pending?: Pending[] }
export type SuggestedBlock = { id: string; content: Inline[]; after?: string }
export type SuggestMessage = { type: 'suggesting'; on: boolean } | { type: 'suggested'; blocks: SuggestedBlock[] } | { type: 'merged'; ids: string[] } | { type: 'blockSuggested'; block: string; change: BlockChange }

export type Talk = { comment: string; react: string; reactions: readonly string[]; onComment: (s: Suggestion) => void; onReact: (s: Suggestion, emoji: string) => void }
type Unsubscribe = () => void
type AnyBlock = { id: string; type: string; content?: unknown; children: AnyBlock[] }
type Loose = {
  prosemirrorState: EditorState
  prosemirrorView: { coordsAtPos: (pos: number) => { top: number; left: number; bottom: number }; posAtDOM: (node: Node, offset: number) => number } | undefined
  document: AnyBlock[]
  isEditable: boolean
  getBlock: (id: string) => AnyBlock | undefined
  updateBlock: (id: string, update: object) => unknown
  insertBlocks: (blocks: object[], at: string, placement: 'after' | 'before') => unknown
  removeBlocks: (ids: string[]) => unknown
  transact: <T>(run: (tr: Transaction) => T) => T
  onChange: (run: () => void) => Unsubscribe
  onSelectionChange: (run: () => void) => Unsubscribe
  focus: () => void
}

const SEND_AFTER_MS = 1_500

export function suggestionAtDom(editor: unknown, target: EventTarget | null): Suggestion | undefined {
  const e = editor as Loose
  const mark = target instanceof Element ? target.closest('.suggest') : null
  if (!mark || !e.prosemirrorView) return undefined
  let at: number
  try {
    at = e.prosemirrorView.posAtDOM(mark, 0)
  } catch {
    return undefined
  }
  return suggestionsIn(e.prosemirrorState.doc).find((n) => n.from <= at && at < n.to)
}

function walk(blocks: AnyBlock[], visit: (b: AnyBlock) => void): void {
  for (const b of blocks) {
    visit(b)
    walk(b.children, visit)
  }
}

export function contentOf(blocks: Block[]): Map<string, Inline[]> {
  const out = new Map<string, Inline[]>()
  walk(blocks as unknown as AnyBlock[], (b) => {
    if (Array.isArray(b.content)) out.set(b.id, b.content as Inline[])
  })
  return out
}

function siblings(blocks: AnyBlock[], visit: (b: AnyBlock, prev: AnyBlock | null) => void): void {
  blocks.forEach((b, i) => {
    visit(b, blocks[i - 1] ?? null)
    siblings(b.children, visit)
  })
}

export function changedBlocks(editor: unknown, original: Map<string, Inline[]>): SuggestedBlock[] {
  const out: SuggestedBlock[] = []
  siblings((editor as Loose).document, (b, prev) => {
    const was = original.get(b.id)
    if (!Array.isArray(b.content)) return
    const content = b.content as Inline[]
    if (was && !sameInline(was, content)) out.push({ id: b.id, content })
    else if (!was && content.length && prev && original.has(prev.id) && b.type === 'paragraph') out.push({ id: b.id, content, after: prev.id })
  })
  return out
}

export function placeSuggestion(editor: unknown, pending: Pending): 'placed' | 'there' | 'stale' {
  const e = editor as Loose
  const block = e.getBlock(pending.block)
  if (!block && pending.after) {
    if (!e.getBlock(pending.after) || !onlySuggests([], pending.content, pending.by)) return 'stale'
    e.transact((tr) => {
      tr.setMeta(RAW, true)
      e.insertBlocks([{ id: pending.block, type: 'paragraph', content: pending.content }], pending.after!, 'after')
    })
    return 'placed'
  }
  const now = Array.isArray(block?.content) ? (block.content as Inline[]) : null
  if (!now) return 'stale'
  if (sameInline(now, pending.content)) return 'there'
  if (!sameInline(now, pending.base) || !onlySuggests(pending.base, pending.content, pending.by)) return 'stale'
  e.transact((tr) => {
    tr.setMeta(RAW, true)
    e.updateBlock(pending.block, { content: pending.content })
  })
  return 'placed'
}

export const CHANGE_PREFIX = 'b-'

const changedBlock = (p: Pending) => (p.block.startsWith(CHANGE_PREFIX) ? p.block.slice(CHANGE_PREFIX.length) : p.block)

export function applyBlockChange(editor: unknown, p: Pending): 'placed' | 'stale' {
  try {
    return takeBlockChange(editor, p)
  } catch {
    return 'stale'
  }
}

function takeBlockChange(editor: unknown, p: Pending): 'placed' | 'stale' {
  const e = editor as Loose
  const change = p.change
  if (!change) return 'stale'
  const id = changedBlock(p)
  const block = e.getBlock(id)
  if (change.kind === 'add') {
    if (e.getBlock(change.block.id) || !e.getBlock(change.after)) return 'stale'
    e.transact((tr) => {
      tr.setMeta(RAW, true)
      e.insertBlocks([change.block], change.after, 'after')
    })
    return 'placed'
  }
  if (!block) return 'stale'
  if (change.kind === 'remove') {
    e.transact((tr) => {
      tr.setMeta(RAW, true)
      e.removeBlocks([id])
    })
    return 'placed'
  }
  if (change.kind === 'turn') {
    e.transact((tr) => {
      tr.setMeta(RAW, true)
      e.updateBlock(id, { type: change.type, props: change.props })
    })
    return 'placed'
  }
  const near = change.after && change.after !== id ? e.getBlock(change.after) : change.before && change.before !== id ? e.getBlock(change.before) : undefined
  if (!near) {
    const parent = change.parent ? e.getBlock(change.parent) : undefined
    if (!parent) return 'stale'
    e.transact((tr) => {
      tr.setMeta(RAW, true)
      e.removeBlocks([id])
      e.updateBlock(parent.id, { children: [block, ...parent.children.filter((c) => c.id !== id)] })
    })
    return 'placed'
  }
  e.transact((tr) => {
    tr.setMeta(RAW, true)
    e.removeBlocks([id])
    e.insertBlocks([block], near.id, change.after && near.id === change.after ? 'after' : 'before')
  })
  return 'placed'
}

export function useSuggestMode(asked: SuggestProps['suggest'], emit: (message: SuggestMessage) => void, me: string | undefined) {
  const [on, setOn] = useState(false)
  const live = useRef({ on, me, emit })
  live.current = { on, me, emit }
  const [extension] = useState(() => suggestMode({ on: () => live.current.on && Boolean(live.current.me), me: () => live.current.me ?? '', blocked: (s) => live.current.emit({ type: 'blockSuggested', ...s }) }))
  useEffect(() => {
    if (asked) setOn(asked.on)
  }, [asked?.at])
  const set = (next: boolean) => {
    setOn(next)
    live.current.on = next
    emit({ type: 'suggesting', on: next })
  }
  return { on: on && Boolean(me), extension, set, toggle: () => set(!live.current.on) }
}

export function useSuggestKeys(frame: RefObject<HTMLElement | null>, toggle: () => void, allowed: boolean) {
  const run = useRef(toggle)
  run.current = toggle
  useEffect(() => {
    const root = frame.current
    if (!root || !allowed) return
    const doc = root.ownerDocument
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'KeyX' || !event.shiftKey || !event.altKey || !(event.metaKey || event.ctrlKey)) return
      event.preventDefault()
      run.current()
    }
    doc.addEventListener('keydown', onKey, true)
    return () => doc.removeEventListener('keydown', onKey, true)
  }, [frame, allowed])
}

export function useCommenterSuggestions(options: { editor: unknown; original: Map<string, Inline[]> | null; active: boolean; on: boolean; me: string | undefined; pending: Pending[]; emit: (message: SuggestMessage) => void }) {
  const { editor, original, active, on, me, pending, emit } = options
  const sent = useRef('')
  const placed = useRef(new Set<string>())
  const send = useRef(() => {})
  send.current = () => {
    if (!original || !active) return
    const blocks = changedBlocks(editor, original)
    const said = JSON.stringify(blocks)
    if (said === sent.current) return
    sent.current = said
    emit({ type: 'suggested', blocks })
  }
  useEffect(() => {
    if (!active || !me) return
    for (const p of pending) {
      if (p.change || p.by !== me || placed.current.has(p.id)) continue
      placed.current.add(p.id)
      placeSuggestion(editor, p)
    }
    if (!sent.current && original) sent.current = JSON.stringify(changedBlocks(editor, original))
  }, [editor, active, me, pending])
  useEffect(() => {
    if (!active) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = (editor as Loose).onChange(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => send.current(), SEND_AFTER_MS)
    })
    return () => {
      off()
      if (timer) clearTimeout(timer)
      send.current()
    }
  }, [editor, active])
  useEffect(() => {
    if (!on) send.current()
  }, [on])
}

export function useMergeSuggestions(options: { editor: unknown; active: boolean; leads: () => boolean; pending: Pending[]; emit: (message: SuggestMessage) => void }): Set<string> {
  const { editor, active, leads, pending, emit } = options
  const handled = useRef(new Set<string>())
  const [stale, setStale] = useState<Set<string>>(new Set())
  const merge = useRef(() => {})
  const busy = useRef(false)
  merge.current = () => {
    if (!active || busy.current || !leads()) return
    busy.current = true
    const done: string[] = []
    const off = new Set<string>()
    for (const p of pending) {
      if (p.change || handled.current.has(p.id)) continue
      handled.current.add(p.id)
      if (placeSuggestion(editor, p) !== 'stale') done.push(p.id)
      else {
        handled.current.delete(p.id)
        off.add(p.id)
      }
    }
    busy.current = false
    setStale((now) => (now.size === off.size && [...off].every((id) => now.has(id)) ? now : off))
    if (done.length) emit({ type: 'merged', ids: done })
  }
  useEffect(() => merge.current(), [editor, active, pending])
  useEffect(() => (active ? (editor as Loose).onChange(() => merge.current()) : undefined), [editor, active])
  return stale
}

function nameOf(people: { id: string; name: string }[], id: string, words: MoreWords): string {
  return people.find((p) => p.id === id)?.name ?? words.someone
}

const kindWord = (s: Suggestion, words: MoreWords) => (s.kind === 'add' ? words.added : s.kind === 'del' ? words.deleted : words.formatted)

const changeWord = (c: BlockChange, words: MoreWords) => (c.kind === 'move' ? words.blockMoved : c.kind === 'turn' ? words.blockTurned : c.kind === 'add' ? words.blockAdded : words.blockRemoved)

const excerpt = (text: string) => (text.length > 60 ? `${text.slice(0, 57)}…` : text)

export function SuggestBar({
  editor,
  frame,
  locale,
  people,
  me,
  on,
  mayResolve,
  maySuggest,
  pending,
  stale,
  onToggle,
  onDismiss,
  talk = null,
}: {
  editor: unknown
  frame: RefObject<HTMLElement | null>
  locale: string
  people: { id: string; name: string }[]
  me: string | undefined
  on: boolean
  mayResolve: boolean
  maySuggest: boolean
  pending: Pending[]
  stale: Set<string>
  onToggle: () => void
  onDismiss: (id: string) => void
  talk?: Talk | null
}) {
  const words = useMemo(() => moreWordsFor(locale), [locale])
  const e = editor as Loose
  const [list, setList] = useState<Suggestion[]>(() => suggestionsIn(e.prosemirrorState.doc))
  const [here, setHere] = useState<{ s: Suggestion; top: number; left: number } | null>(null)
  const [open, setOpen] = useState(false)
  const [hovered, setHovered] = useState<{ s: Suggestion; top: number; left: number } | null>(null)
  useEffect(() => {
    const read = () => setList(suggestionsIn(e.prosemirrorState.doc))
    read()
    return e.onChange(read)
  }, [editor])
  useEffect(() => {
    const look = () => {
      const { from, empty } = e.prosemirrorState.selection
      const s = empty ? suggestionsIn(e.prosemirrorState.doc).find((n) => n.from <= from && from <= n.to) : undefined
      if (!s || !frame.current) {
        setHere(null)
        return
      }
      let top = 0
      let left = 0
      try {
        const at = e.prosemirrorView?.coordsAtPos(s.from)
        const base = frame.current.getBoundingClientRect()
        if (at) {
          top = at.bottom - base.top + 4
          left = Math.max(0, at.left - base.left)
        }
      } catch {
        top = 0
      }
      setHere({ s, top, left })
    }
    return e.onSelectionChange(look)
  }, [editor, frame])
  useEffect(() => {
    const root = frame.current
    if (!root) return
    const over = (event: Event) => {
      const target = event.target as Element | null
      if (target?.closest?.('.suggest-pop')) return
      const s = suggestionAtDom(editor, target)
      if (!s) {
        setHovered(null)
        return
      }
      const mark = target!.closest('.suggest')!.getBoundingClientRect()
      const base = root.getBoundingClientRect()
      setHovered((now) => (now && now.s.from === s.from && now.s.kind === s.kind ? now : { s, top: mark.bottom - base.top + 4, left: Math.max(0, mark.left - base.left) }))
    }
    root.addEventListener('mouseover', over)
    return () => root.removeEventListener('mouseover', over)
  }, [editor, frame])
  const mayAct = (s: Suggestion) => ({ accept: mayResolve, reject: mayResolve || s.by === me })
  const resolve = (s: Suggestion, accept: boolean) => {
    resolveSuggestions(editor, [s], accept)
    setHere(null)
    setHovered(null)
  }
  const pop = here ?? hovered
  const out = pending.filter((p) => stale.has(p.id))
  const changes = pending.filter((p) => p.change)
  const [unplaced, setUnplaced] = useState<Set<string>>(new Set())
  const count = list.length + out.length + changes.length
  const settleChange = (p: Pending, accept: boolean) => {
    if (accept && applyBlockChange(editor, p) === 'stale') {
      setUnplaced((now) => new Set([...now, p.id]))
      return
    }
    onDismiss(p.id)
  }
  return (
    <>
      {on ? (
        <div className="suggest-banner" role="status">
          <strong>{words.suggesting}</strong>
          <span>{words.suggestingHint}</span>
          {maySuggest ? (
            <button type="button" onClick={onToggle}>
              {words.stopSuggesting}
            </button>
          ) : null}
        </div>
      ) : null}
      {count ? (
        <div className="suggest-count-wrap">
          <button type="button" className="suggest-count" aria-expanded={open} onClick={() => setOpen(!open)}>
            {count === 1 ? words.oneSuggestion : words.suggestions.replace('{n}', String(count))}
          </button>
          {open ? (
            <div className="suggest-list" role="dialog" aria-label={words.suggestions.replace('{n}', String(count))}>
              {mayResolve && list.length ? (
                <div className="suggest-list-all">
                  <button type="button" onClick={() => resolveAll(editor, true)}>
                    {words.acceptAll}
                  </button>
                  <button type="button" onClick={() => resolveAll(editor, false)}>
                    {words.rejectAll}
                  </button>
                </div>
              ) : null}
              {list.map((s) => (
                <div key={`${s.kind}:${s.from}`} className="suggest-row" style={{ ['--suggest' as string]: colourOf(s.by) }}>
                  <span className="suggest-dot" aria-hidden />
                  <span className="suggest-who">{nameOf(people, s.by, words)}</span>
                  <span className="suggest-kind">{kindWord(s, words)}</span>
                  <span className={`suggest-text suggest-${s.kind}`}>{excerpt(s.text)}</span>
                  {mayAct(s).accept ? (
                    <button type="button" aria-label={words.accept} title={words.accept} onClick={() => resolve(s, true)}>
                      ✓
                    </button>
                  ) : null}
                  {mayAct(s).reject ? (
                    <button type="button" aria-label={words.reject} title={words.reject} onClick={() => resolve(s, false)}>
                      ✕
                    </button>
                  ) : null}
                  {talk ? <SuggestTalk talk={talk} s={s} /> : null}
                </div>
              ))}
              {changes.map((p) => (
                <div key={p.id} className="suggest-row" style={{ ['--suggest' as string]: colourOf(p.by) }}>
                  <span className="suggest-dot" aria-hidden />
                  <span className="suggest-who">{nameOf(people, p.by, words)}</span>
                  <span className="suggest-kind">{unplaced.has(p.id) ? words.outOfDate : changeWord(p.change!, words)}</span>
                  {mayResolve && !unplaced.has(p.id) ? (
                    <button type="button" aria-label={words.accept} title={words.accept} onClick={() => settleChange(p, true)}>
                      ✓
                    </button>
                  ) : null}
                  {mayResolve || p.by === me ? (
                    <button type="button" aria-label={words.reject} title={words.reject} onClick={() => settleChange(p, false)}>
                      ✕
                    </button>
                  ) : null}
                </div>
              ))}
              {out.map((p) => (
                <div key={p.id} className="suggest-row" style={{ ['--suggest' as string]: colourOf(p.by) }}>
                  <span className="suggest-dot" aria-hidden />
                  <span className="suggest-who">{nameOf(people, p.by, words)}</span>
                  <span className="suggest-kind">{words.outOfDate}</span>
                  {mayResolve || p.by === me ? (
                    <button type="button" onClick={() => onDismiss(p.id)}>
                      {words.dismiss}
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {pop && (mayAct(pop.s).accept || mayAct(pop.s).reject || talk) ? (
        <div className="suggest-pop" role="toolbar" style={{ top: pop.top, left: pop.left, ['--suggest' as string]: colourOf(pop.s.by) }}>
          <span className="suggest-who">{nameOf(people, pop.s.by, words)}</span>
          <span className="suggest-kind">{kindWord(pop.s, words)}</span>
          {mayAct(pop.s).accept ? (
            <button type="button" aria-label={words.accept} title={words.accept} onMouseDown={(event) => event.preventDefault()} onClick={() => resolve(pop.s, true)}>
              ✓
            </button>
          ) : null}
          {mayAct(pop.s).reject ? (
            <button type="button" aria-label={words.reject} title={words.reject} onMouseDown={(event) => event.preventDefault()} onClick={() => resolve(pop.s, false)}>
              ✕
            </button>
          ) : null}
          {talk ? <SuggestTalk talk={talk} s={pop.s} /> : null}
        </div>
      ) : null}
    </>
  )
}

function SuggestTalk({ talk, s }: { talk: Talk; s: Suggestion }) {
  const [reacting, setReacting] = useState(false)
  const keep = (event: { preventDefault: () => void }) => event.preventDefault()
  return (
    <>
      <button type="button" aria-label={talk.comment} title={talk.comment} onMouseDown={keep} onClick={() => talk.onComment(s)}>
        💬
      </button>
      <button type="button" aria-label={talk.react} title={talk.react} aria-expanded={reacting} onMouseDown={keep} onClick={() => setReacting(!reacting)}>
        ☺+
      </button>
      {reacting ? (
        <span className="suggest-reactions" role="group" aria-label={talk.react}>
          {talk.reactions.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={emoji}
              onMouseDown={keep}
              onClick={() => {
                setReacting(false)
                talk.onReact(s, emoji)
              }}
            >
              {emoji}
            </button>
          ))}
        </span>
      ) : null}
    </>
  )
}

export function SuggestButton({ label, on, onToggle }: { label: string; on: boolean; onToggle: () => void }) {
  const Components = useComponentsContext()
  if (!Components) return null
  return <Components.FormattingToolbar.Button mainTooltip={label} label={label} isSelected={on} icon={<span aria-hidden>✎</span>} onClick={onToggle} />
}
