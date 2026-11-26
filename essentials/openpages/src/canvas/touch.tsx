import { SuggestionMenu } from '@blocknote/core/extensions'
import type { PartialBlock } from '@blocknote/core'
import { useEffect, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { openInlineEquation } from './equations'
import type { PageEditor } from './schema'
import { duplicateBlocks } from './keys'
import type { Words } from './words'
import { useEditorWords } from './words-editor'

const COARSE = '(pointer: coarse)'
const DRAG_SLOP = 8
const EDGE = 64
const SCROLL_STEP = 14
const SKIPPED = new Set(['columnList', 'column'])

export function useTouch(): boolean {
  const [touch, setTouch] = useState(() => typeof matchMedia === 'function' && matchMedia(COARSE).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const query = matchMedia(COARSE)
    const change = () => setTouch(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return touch
}

export type Row = { id: string; top: number; bottom: number }
export type Drop = { id: string; placement: 'before' | 'after'; y: number }

export function dropTarget(rows: Row[], y: number, dragged: string, inside: ReadonlySet<string> = new Set()): Drop | null {
  const others = rows.filter((r) => r.id !== dragged && !inside.has(r.id)).sort((a, b) => a.top - b.top)
  const last = others.at(-1)
  if (!last) return null
  const before = others.find((r) => y < (r.top + r.bottom) / 2)
  return before ? { id: before.id, placement: 'before', y: before.top } : { id: last.id, placement: 'after', y: last.bottom }
}

function container(root: ParentNode, id: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"]`)
}

export function rowsOf(root: HTMLElement): Row[] {
  return [...root.querySelectorAll<HTMLElement>('.bn-editor [data-node-type="blockContainer"][data-id]')].flatMap((node) => {
    const content = node.querySelector<HTMLElement>(':scope > .bn-block-content')
    if (!content || SKIPPED.has(content.dataset.contentType ?? '')) return []
    const box = content.getBoundingClientRect()
    return box.height > 0 ? [{ id: node.dataset.id!, top: box.top, bottom: box.bottom }] : []
  })
}

function idsInside(root: HTMLElement, id: string): Set<string> {
  const node = container(root, id)
  return new Set([...(node?.querySelectorAll<HTMLElement>('[data-node-type="blockContainer"][data-id]') ?? [])].map((n) => n.dataset.id!))
}

export function moveBlock(editor: PageEditor, id: string, drop: Pick<Drop, 'id' | 'placement'>): boolean {
  if (drop.id === id) return false
  const block = editor.getBlock(id)
  if (!block || !editor.getBlock(drop.id)) return false
  editor.transact(() => {
    editor.removeBlocks([id])
    editor.insertBlocks([block as unknown as PartialBlock], drop.id, drop.placement)
  })
  return true
}

type Dragging = { block: string; line: number | null }

export function useBlockDrag(editor: PageEditor, frame: RefObject<HTMLDivElement | null>) {
  const [dragging, setDragging] = useState<Dragging | null>(null)
  const swallow = useRef(false)

  const follow = (target: Element, pointer: number, block: string, startY: number, armed: boolean) => {
    let started = armed
    let drop: Drop | null = null
    const root = frame.current
    if (!root) return
    const inside = idsInside(root, block)
    const begin = () => {
      started = true
      setDragging({ block, line: null })
    }
    if (armed) begin()
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return
      if (!started && Math.abs(e.clientY - startY) < DRAG_SLOP) return
      if (!started) begin()
      e.preventDefault()
      if (e.clientY < EDGE) window.scrollBy(0, -SCROLL_STEP)
      else if (e.clientY > window.innerHeight - EDGE) window.scrollBy(0, SCROLL_STEP)
      drop = dropTarget(rowsOf(root), e.clientY, block, inside)
      const base = root.getBoundingClientRect().top
      setDragging({ block, line: drop ? drop.y - base : null })
    }
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return
      target.removeEventListener('pointermove', move as EventListener)
      target.removeEventListener('pointerup', end as EventListener)
      target.removeEventListener('pointercancel', end as EventListener)
      if (started) swallow.current = true
      setDragging(null)
      if (started && drop && e.type === 'pointerup') moveBlock(editor, block, drop)
    }
    target.addEventListener('pointermove', move as EventListener, { passive: false })
    target.addEventListener('pointerup', end as EventListener)
    target.addEventListener('pointercancel', end as EventListener)
  }

  useEffect(() => {
    const root = frame.current
    if (!root) return
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return
      const handle = (e.target as Element).closest('.bn-side-menu [draggable="true"]')
      if (!handle) return
      const row = rowsOf(root).find((r) => e.clientY >= r.top - 12 && e.clientY <= r.bottom + 12)
      if (!row) return
      handle.setPointerCapture?.(e.pointerId)
      follow(handle, e.pointerId, row.id, e.clientY, false)
    }
    const click = (e: MouseEvent) => {
      if (!swallow.current) return
      swallow.current = false
      e.preventDefault()
      e.stopPropagation()
    }
    root.addEventListener('pointerdown', down, true)
    root.addEventListener('click', click, true)
    return () => {
      root.removeEventListener('pointerdown', down, true)
      root.removeEventListener('click', click, true)
    }
  }, [editor, frame])

  useEffect(() => {
    const root = frame.current
    if (!root || !dragging) return
    const node = container(root, dragging.block)
    node?.classList.add('block-dragging')
    return () => node?.classList.remove('block-dragging')
  }, [frame, dragging?.block])

  const startFromHandle = (e: ReactPointerEvent<HTMLElement>, block: string) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    follow(e.currentTarget, e.pointerId, block, e.clientY, true)
  }

  return { dragging, startFromHandle }
}

type Kind = { type: string; props?: Record<string, unknown>; label: string; glyph: string }

function Key({ label, onPress, pressed, disabled, children }: { label: string; onPress: () => void; pressed?: boolean; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      className="touch-button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
    >
      {children}
    </button>
  )
}

export function TouchToolbar({
  editor,
  words,
  onComment,
  onAi,
  onDrag,
  frame,
}: {
  editor: PageEditor
  words: Words
  onComment: () => void
  onAi: () => void
  onDrag: (e: ReactPointerEvent<HTMLElement>, block: string) => void
  frame: RefObject<HTMLDivElement | null>
}) {
  const dict = editor.dictionary
  const more = useEditorWords()
  const [focused, setFocused] = useState(() => editor.isFocused())
  const [kinds, setKinds] = useState(false)
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const root = frame.current
    if (!root) return
    const inEditor = (node: EventTarget | null) => node instanceof Element && node.closest('.bn-editor') !== null
    const into = (e: FocusEvent) => {
      if (inEditor(e.target)) setFocused(true)
    }
    const out = (e: FocusEvent) => {
      if (!inEditor(e.target) || inEditor(e.relatedTarget)) return
      setFocused(false)
      setKinds(false)
    }
    root.addEventListener('focusin', into)
    root.addEventListener('focusout', out)
    const offSelection = editor.onSelectionChange(refresh)
    return () => {
      root.removeEventListener('focusin', into)
      root.removeEventListener('focusout', out)
      offSelection()
    }
  }, [editor, frame])
  if (!focused || !editor.isEditable) return null

  const block = editor.getTextCursorPosition().block
  const styles = editor.getActiveStyles() as Record<string, unknown>
  const inline = Array.isArray(block.content)
  const style = (name: 'bold' | 'italic' | 'underline' | 'strike' | 'code') => () => editor.toggleStyles({ [name]: true } as never)
  const suggest = (trigger: string) => () => editor.getExtension(SuggestionMenu)?.openSuggestionMenu(trigger)
  const equation = () => {
    const tex = editor.getSelectedText().replace(/\s+/g, ' ').trim()
    editor.insertInlineContent([{ type: 'inlineEquation', content: tex } as never])
    if (!tex) openInlineEquation(editor)
  }
  const turn = (kind: Kind) => {
    editor.updateBlock(block, { type: kind.type, props: kind.props ?? {} } as PartialBlock)
    setKinds(false)
  }
  const isKind = (kind: Kind) => block.type === kind.type && Object.entries(kind.props ?? {}).every(([k, v]) => (block.props as Record<string, unknown>)[k] === v)
  const KINDS: Kind[] = [
    { type: 'paragraph', label: dict.slash_menu.paragraph.title, glyph: '¶' },
    { type: 'heading', props: { level: 1 }, label: dict.slash_menu.heading.title, glyph: 'H1' },
    { type: 'heading', props: { level: 2 }, label: dict.slash_menu.heading_2.title, glyph: 'H2' },
    { type: 'heading', props: { level: 3 }, label: dict.slash_menu.heading_3.title, glyph: 'H3' },
    { type: 'bulletListItem', label: dict.slash_menu.bullet_list.title, glyph: '•' },
    { type: 'numberedListItem', label: dict.slash_menu.numbered_list.title, glyph: '1.' },
    { type: 'checkListItem', label: dict.slash_menu.check_list.title, glyph: '☑' },
    { type: 'toggleListItem', label: dict.slash_menu.toggle_list.title, glyph: '▸' },
    { type: 'quote', label: dict.slash_menu.quote.title, glyph: '❝' },
    { type: 'callout', label: words.callout, glyph: '💡' },
    { type: 'codeBlock', label: dict.slash_menu.code_block.title, glyph: '{ }' },
  ]

  return (
    <div className="touch-toolbar" role="toolbar" aria-label={words.blockToolbar}>
      {kinds && inline ? (
        <div className="touch-row touch-kinds">
          {KINDS.map((kind) => (
            <Key key={`${kind.type}${JSON.stringify(kind.props ?? {})}`} label={kind.label} pressed={isKind(kind)} onPress={() => turn(kind)}>
              {kind.glyph}
            </Key>
          ))}
          <Key
            label={dict.slash_menu.image.title}
            onPress={() => {
              editor.insertBlocks([{ type: 'image' } as PartialBlock], block, 'after')
              setKinds(false)
            }}
          >
            🖼
          </Key>
        </div>
      ) : null}
      <div className="touch-row">
        <Key label={words.insertBlock} onPress={suggest('/')}>
          +
        </Key>
        {inline ? (
          <Key label={words.blockTypes} pressed={kinds} onPress={() => setKinds((k) => !k)}>
            Aa
          </Key>
        ) : null}
        <button type="button" className="touch-button touch-drag" aria-label={words.dragBlock} title={words.dragBlock} onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => onDrag(e, block.id)}>
          ⠿
        </button>
        {inline ? (
          <>
            <Key label={dict.formatting_toolbar.bold.tooltip} pressed={styles.bold === true} onPress={style('bold')}>
              <b>B</b>
            </Key>
            <Key label={dict.formatting_toolbar.italic.tooltip} pressed={styles.italic === true} onPress={style('italic')}>
              <i>I</i>
            </Key>
            <Key label={dict.formatting_toolbar.underline.tooltip} pressed={styles.underline === true} onPress={style('underline')}>
              <u>U</u>
            </Key>
            <Key label={dict.formatting_toolbar.strike.tooltip} pressed={styles.strike === true} onPress={style('strike')}>
              <s>S</s>
            </Key>
            <Key label={dict.formatting_toolbar.code.tooltip} pressed={styles.code === true} onPress={style('code')}>
              {'</>'}
            </Key>
            <Key label={words.mention} onPress={suggest('@')}>
              @
            </Key>
            <Key label={words.inlineEquation} onPress={equation}>
              √x
            </Key>
          </>
        ) : null}
        <Key label={more.addImage} onPress={() => editor.insertBlocks([{ type: 'image' } as PartialBlock], block, 'after')}>
          🖼
        </Key>
        <Key label={more.duplicateBlock} onPress={() => void duplicateBlocks(editor, [block as never])}>
          ⧉
        </Key>
        <Key label={more.deleteBlock} onPress={() => editor.removeBlocks([block.id])}>
          🗑
        </Key>
        <Key label={words.comment} onPress={onComment}>
          💬
        </Key>
        <Key label={words.ai} onPress={onAi}>
          ✨
        </Key>
        <Key label={dict.formatting_toolbar.nest.tooltip} disabled={!editor.canNestBlock()} onPress={() => editor.nestBlock()}>
          ⇥
        </Key>
        <Key label={dict.formatting_toolbar.unnest.tooltip} disabled={!editor.canUnnestBlock()} onPress={() => editor.unnestBlock()}>
          ⇤
        </Key>
        <Key label={words.moveUp} onPress={() => editor.moveBlocksUp()}>
          ↑
        </Key>
        <Key label={words.moveDown} onPress={() => editor.moveBlocksDown()}>
          ↓
        </Key>
        <Key label={words.undo} onPress={() => editor.undo()}>
          ↶
        </Key>
        <Key label={words.redo} onPress={() => editor.redo()}>
          ↷
        </Key>
        <Key label={words.doneEditing} onPress={() => editor.blur()}>
          ⌄
        </Key>
      </div>
    </div>
  )
}
