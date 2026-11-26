import { createExtension } from '@blocknote/core'
import { SuggestionMenu } from '@blocknote/core/extensions'
import type { Node } from 'prosemirror-model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import type { PageEditor } from './schema'

type Picked = { anchor: number; head: number; apart?: number[] } | null
type Row = { id: string; pos: number; node: Node }

export const blockPick = new PluginKey<Picked>('blockPick')

function rowsOf(doc: Node): Row[] {
  const rows: Row[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'blockContainer') {
      const content = node.firstChild
      if (content && content.type.name !== 'column' && content.type.name !== 'columnList') rows.push({ id: String(node.attrs.id), pos, node })
    }
    return true
  })
  return rows
}

function rowAt(rows: Row[], pos: number): number {
  let found = -1
  rows.forEach((row, i) => {
    if (pos >= row.pos && pos <= row.pos + row.node.nodeSize) found = i
  })
  return found
}

function edges(row: Row, end: boolean): number {
  const content = row.node.firstChild!
  if (content.isTextblock) return end ? row.pos + 1 + content.nodeSize - 1 : row.pos + 2
  return end ? row.pos + 1 + content.nodeSize : row.pos + 1
}

function pick(state: EditorState, anchor: number, head: number): Transaction {
  const rows = rowsOf(state.doc)
  const first = rows[Math.min(anchor, head)]!
  const last = rows[Math.max(anchor, head)]!
  const tr = state.tr.setSelection(TextSelection.create(state.doc, edges(first, false), edges(last, true)))
  return tr.setMeta(blockPick, { anchor, head }).setMeta('addToHistory', false)
}

function pickApart(state: EditorState, apart: number[], head: number): Transaction {
  const rows = rowsOf(state.doc)
  const at = rows[head]!
  const tr = state.tr.setSelection(TextSelection.create(state.doc, edges(at, true)))
  return tr.setMeta(blockPick, apart.length ? { anchor: head, head, apart } : null).setMeta('addToHistory', false)
}

function pickedRows(rows: Row[], picked: NonNullable<Picked>): Row[] {
  if (picked.apart) return picked.apart.map((i) => rows[i]).filter((r): r is Row => r !== undefined)
  return rows.slice(Math.min(picked.anchor, picked.head), Math.max(picked.anchor, picked.head) + 1)
}

export function toggleApart(state: EditorState, picked: Picked, head: number): Transaction | null {
  const rows = rowsOf(state.doc)
  if (head < 0 || head >= rows.length) return null
  const from = rowAt(rows, state.selection.from)
  const base = picked ? (picked.apart ?? pickedRows(rows, picked).map((r) => rows.indexOf(r))) : from >= 0 ? [from] : []
  const apart = base.includes(head) ? base.filter((i) => i !== head) : [...base, head].sort((a, b) => a - b)
  return pickApart(state, apart, head)
}

const menuOpen = (editor: unknown) => (editor as PageEditor).getExtension(SuggestionMenu)?.shown() === true

export function pickedIds(state: EditorState): string[] {
  const picked = blockPick.getState(state)
  if (!picked) return []
  return pickedRows(rowsOf(state.doc), picked).map((r) => r.id)
}

export function blockSelection(editor: unknown) {
  const view = () => (editor as PageEditor).prosemirrorView as EditorView
  const run = (make: (state: EditorState, picked: Picked) => Transaction | null): boolean => {
    const v = view()
    const tr = make(v.state, blockPick.getState(v.state) ?? null)
    if (!tr) return false
    v.dispatch(tr.scrollIntoView())
    return true
  }
  const step = (by: number, extend: boolean) =>
    run((state, picked) => {
      if (!picked) return null
      const last = rowsOf(state.doc).length - 1
      const head = Math.min(last, Math.max(0, picked.head + by))
      return pick(state, extend ? picked.anchor : head, head)
    })
  return {
    escape: () =>
      run((state, picked) => {
        if (picked) {
          const rows = rowsOf(state.doc)
          return state.tr.setSelection(TextSelection.create(state.doc, edges(rows[picked.head]!, true))).setMeta(blockPick, null)
        }
        const at = rowAt(rowsOf(state.doc), state.selection.from)
        return at < 0 ? null : pick(state, at, at)
      }),
    up: (extend: boolean) => step(-1, extend),
    down: (extend: boolean) => step(1, extend),
    remove: () => {
      const ids = pickedIds(view().state)
      if (!ids.length) return false
      ;(editor as PageEditor).removeBlocks(ids)
      return true
    },
  }
}

export const blockSelect = createExtension(({ editor }) => {
  const keys = blockSelection(editor)
  const picking = () => blockPick.getState((editor as unknown as PageEditor).prosemirrorState) != null
  const when = (test: () => boolean, act: () => boolean) => () => (test() ? act() : false)
  return {
    key: 'blockSelect',
    runsBefore: ['default'],
    keyboardShortcuts: {
      Escape: () => (menuOpen(editor) ? false : keys.escape()),
      ArrowUp: when(picking, () => keys.up(false)),
      ArrowDown: when(picking, () => keys.down(false)),
      'Shift-ArrowUp': when(picking, () => keys.up(true)),
      'Shift-ArrowDown': when(picking, () => keys.down(true)),
      Backspace: when(picking, keys.remove),
      Delete: when(picking, keys.remove),
    },
    prosemirrorPlugins: [
      new Plugin<Picked>({
        key: blockPick,
        state: {
          init: () => null,
          apply: (tr, value) => {
            const meta = tr.getMeta(blockPick) as Picked | undefined
            if (meta !== undefined) return meta
            if (!value) return null
            return tr.docChanged || tr.selectionSet ? null : value
          },
        },
        props: {
          decorations: (state) => {
            const picked = blockPick.getState(state)
            if (!picked) return null
            const rows = pickedRows(rowsOf(state.doc), picked)
            return DecorationSet.create(state.doc, rows.map((r) => Decoration.node(r.pos, r.pos + r.node.nodeSize, { class: 'block-picked' })))
          },
          handleClick: (view, pos, event) => {
            if (!event.shiftKey) return false
            const rows = rowsOf(view.state.doc)
            const head = rowAt(rows, pos)
            if (event.metaKey || event.ctrlKey) {
              const tr = toggleApart(view.state, blockPick.getState(view.state) ?? null, head)
              if (tr) view.dispatch(tr)
              return tr !== null
            }
            if (head < 0) return false
            const picked = blockPick.getState(view.state)
            const anchor = picked ? picked.anchor : rowAt(rows, view.state.selection.from)
            if (anchor < 0 || (!picked && anchor === head)) return false
            view.dispatch(pick(view.state, anchor, head))
            return true
          },
          dragCopies: (event: DragEvent) => event.altKey,
        },
      }),
    ],
  }
})
