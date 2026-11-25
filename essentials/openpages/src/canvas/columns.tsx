import { createExtension, fragmentToBlocks } from '@blocknote/core'
import type { ComputeDropPositionContext } from '@blocknote/core/extensions'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { Node } from 'prosemirror-model'
import { Plugin, type Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { ySyncPluginKey } from 'y-prosemirror'
import { copyOf } from './block-menu'

export const MOST_COLUMNS = 5
const MIN_WIDTH = 48
const EDGE = 48

type AnyBlock = { id: string; type: string; props: Record<string, unknown>; content?: unknown; children: AnyBlock[] }
type Loose = object
type AnyEditor = {
  getBlock: (id: string) => AnyBlock | undefined
  getParentBlock: (id: string) => AnyBlock | undefined
  getTextCursorPosition: () => { block: AnyBlock }
  insertBlocks: (blocks: Loose[], at: string, place: 'before' | 'after') => AnyBlock[]
  replaceBlocks: (remove: string[], insert: Loose[]) => { insertedBlocks: AnyBlock[] }
  removeBlocks: (ids: string[]) => unknown
  updateBlock: (id: string, update: Loose) => unknown
  setTextCursorPosition: (id: string, place: 'start' | 'end') => void
  transact: <T>(run: () => T) => T
}
export type Side = 'left' | 'right'

const column = (children: Loose[]): Loose => ({ type: 'column', children })

function blank(block: AnyBlock): boolean {
  if (block.type !== 'paragraph' || block.children.length || !Array.isArray(block.content)) return false
  const text = block.content.map((c: { text?: string }) => c.text ?? '?').join('')
  return text === '' || text === '/'
}

function topOf(e: AnyEditor, block: AnyBlock): AnyBlock {
  let top = block
  for (let up = e.getParentBlock(top.id); up; up = e.getParentBlock(top.id)) top = up
  return top
}

export function insertColumns(editor: unknown, count: number): AnyBlock {
  const e = editor as AnyEditor
  const at = e.getTextCursorPosition().block
  const top = topOf(e, at)
  const list = { type: 'columnList', children: Array.from({ length: count }, () => column([{ type: 'paragraph' }])) }
  const [placed] = top.id === at.id && blank(at) ? e.replaceBlocks([at.id], [list]).insertedBlocks : e.insertBlocks([list], top.id, 'after')
  e.setTextCursorPosition(placed!.children[0]!.children[0]!.id, 'start')
  return placed!
}

function holds(blocks: AnyBlock[], test: (b: AnyBlock) => boolean): boolean {
  return blocks.some((b) => test(b) || holds(b.children, test))
}

export function mayPlaceBeside(editor: unknown, dragged: AnyBlock[], target: string): boolean {
  const e = editor as AnyEditor
  if (!dragged.length || holds(dragged, (b) => b.id === target || b.type === 'columnList' || b.type === 'column')) return false
  const parent = e.getParentBlock(target)
  if (!parent) return true
  return parent.type === 'column' && (e.getParentBlock(parent.id)?.children.length ?? MOST_COLUMNS) < MOST_COLUMNS
}

export function placeBeside(editor: unknown, ids: string[], target: string, side: Side, moved: boolean): boolean {
  const e = editor as AnyEditor
  const placed = e.transact(() => {
    const dragged = ids.map((id) => e.getBlock(id)).filter((b): b is AnyBlock => b !== undefined)
    if (!e.getBlock(target) || !mayPlaceBeside(e, dragged, target)) return null
    const blocks: Loose[] = moved ? dragged : dragged.map((b) => copyOf(b as never))
    if (moved) e.removeBlocks(dragged.map((b) => b.id))
    const kept = e.getBlock(target)!
    const parent = e.getParentBlock(target)
    if (parent?.type === 'column') e.insertBlocks([column(blocks)], parent.id, side === 'left' ? 'before' : 'after')
    else {
      const own = column([kept])
      e.replaceBlocks([target], [{ type: 'columnList', children: side === 'left' ? [column(blocks), own] : [own, column(blocks)] }])
    }
    return dragged
  })
  if (!placed) return false
  const last = moved ? e.getBlock(placed.at(-1)!.id) : undefined
  if (last && Array.isArray(last.content)) e.setTextCursorPosition(last.id, 'end')
  return true
}

function besideAt(editor: unknown, view: EditorView, event: DragEvent): { target: string; side: Side; pos: number; dragged: string[] } | null {
  const slice = view.dragging?.slice
  if (!slice || slice.openStart > 0) return null
  const found = view.posAtCoords({ left: event.clientX, top: event.clientY })
  if (!found || found.inside < 0) return null
  const $pos = view.state.doc.resolve(Math.min(found.inside + 1, view.state.doc.content.size))
  for (let depth = $pos.depth; depth > 1; depth--) {
    const node = $pos.node(depth)
    if (node.type.name !== 'blockContainer') continue
    const parent = $pos.node(depth - 1)
    if (parent.type.name !== 'column' && depth !== 2) continue
    const pos = $pos.before(depth)
    const dom = view.nodeDOM(pos)
    if (!(dom instanceof HTMLElement)) return null
    const box = dom.getBoundingClientRect()
    const edge = Math.min(EDGE, box.width / 4)
    const side: Side | null = event.clientX < box.left + edge ? 'left' : event.clientX > box.right - edge ? 'right' : null
    const dragged = fragmentToBlocks(slice.content) as unknown as AnyBlock[]
    const target = String(node.attrs.id)
    return side && mayPlaceBeside(editor, dragged, target) ? { target, side, pos, dragged: dragged.map((b) => b.id) } : null
  }
  return null
}

export function columnDrop() {
  let beside: ReturnType<typeof besideAt> = null
  const computeDropPosition = ({ editor, event, view, defaultPosition }: ComputeDropPositionContext) => {
    beside = besideAt(editor, view, event)
    return beside ? { pos: beside.pos, orientation: beside.side === 'left' ? ('block-vertical-left' as const) : ('block-vertical-right' as const) } : defaultPosition
  }
  const extension = createExtension(({ editor }) => ({
    key: 'columnDrop',
    prosemirrorPlugins: [
      new Plugin({
        props: {
          handleDOMEvents: {
            drop: (view, event) => {
              const now = beside
              beside = null
              const dragging = view.dragging
              if (!now || !dragging || !view.editable || !placeBeside(editor, now.dragged, now.target, now.side, dragging.move)) return false
              event.preventDefault()
              view.dragging = null
              return true
            },
          },
        },
      }),
    ],
  }))()
  return { dropCursor: { hooks: { computeDropPosition } }, extension }
}

export function startResize(event: ReactPointerEvent<HTMLElement>, editor: unknown, id: string) {
  const e = editor as AnyEditor
  const list = e.getParentBlock(id)
  const at = list?.children.findIndex((c) => c.id === id) ?? -1
  const next = list?.children[at + 1]
  const own = event.currentTarget.closest<HTMLElement>('.column')
  const other = next ? own?.closest('.column-list')?.querySelector<HTMLElement>(`.column[data-id="${CSS.escape(next.id)}"]`) : null
  if (!next || !own || !other) return
  event.preventDefault()
  const handle = event.currentTarget
  handle.setPointerCapture(event.pointerId)
  const a = own.getBoundingClientRect().width
  const b = other.getBoundingClientRect().width
  const total = (Number(list!.children[at]!.props.width) || 1) + (Number(next.props.width) || 1)
  const start = event.clientX
  let grow = 0
  const move = (m: PointerEvent) => {
    const width = Math.min(Math.max(a + m.clientX - start, MIN_WIDTH), a + b - MIN_WIDTH)
    grow = (total * width) / (a + b)
    own.style.flexGrow = String(grow)
    other.style.flexGrow = String(total - grow)
  }
  const stop = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', stop)
    handle.removeEventListener('pointercancel', stop)
    if (!grow) return
    const round = (n: number) => Math.round(n * 1000) / 1000
    e.transact(() => {
      e.updateBlock(id, { props: { width: round(grow) } })
      e.updateBlock(next.id, { props: { width: round(total - grow) } })
    })
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', stop)
  handle.addEventListener('pointercancel', stop)
}

export function liftNested(tr: Transaction): boolean {
  const nested: { pos: number; node: Node }[] = []
  tr.doc.descendants((node, pos) => {
    if (node.type.name !== 'columnList' || tr.doc.resolve(pos).depth <= 1) return true
    nested.push({ pos, node })
    return false
  })
  for (const { pos, node } of nested.reverse()) {
    const blocks: Node[] = []
    node.forEach((col) => col.forEach((child) => void blocks.push(child)))
    tr.replaceWith(pos, pos + node.nodeSize, blocks)
  }
  return nested.length > 0
}

export const columnsOnTop = createExtension(() => ({
  key: 'columnsOnTop',
  prosemirrorPlugins: [
    new Plugin({
      appendTransaction: (transactions, _before, state) => {
        if (!transactions.some((tr) => tr.docChanged && !tr.getMeta(ySyncPluginKey))) return null
        const tr = state.tr
        return liftNested(tr) ? tr : null
      },
    }),
  ],
}))()
