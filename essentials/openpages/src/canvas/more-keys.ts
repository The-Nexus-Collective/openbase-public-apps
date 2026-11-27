import { createExtension } from '@blocknote/core'
import type { ResolvedPos } from 'prosemirror-model'
import type { PageEditor } from './schema'

export type MoreKeyHooks = { newPage: () => void; upLevel: () => boolean; ai: () => boolean }

type Cell = { type?: string; content?: unknown; props?: Record<string, unknown> }
type Rows = { cells: Cell[] }[]

function cellIndex($pos: ResolvedPos): { row: number; col: number } | null {
  if ($pos.parent.type.name === 'tableRow') return { row: $pos.index($pos.depth - 1), col: $pos.index() }
  for (let d = $pos.depth; d > 1; d--) {
    const name = $pos.node(d).type.name
    if (name === 'tableCell' || name === 'tableHeader') return { row: $pos.index(d - 2), col: $pos.index(d - 1) }
  }
  return null
}

const copy = (cell: Cell | undefined): Cell => JSON.parse(JSON.stringify(cell ?? { type: 'tableCell', content: [], props: {} })) as Cell

export function fillTable(editor: PageEditor, way: 'down' | 'right'): boolean {
  const selection = editor.prosemirrorState.selection as typeof editor.prosemirrorState.selection & { $anchorCell?: ResolvedPos; $headCell?: ResolvedPos }
  const ends = selection.$anchorCell && selection.$headCell ? [cellIndex(selection.$anchorCell), cellIndex(selection.$headCell)] : [cellIndex(selection.$from), cellIndex(selection.$from)]
  const [a, b] = ends
  if (!a || !b) return false
  const block = editor.getTextCursorPosition().block as unknown as { id: string; type: string; content?: { rows: Rows } }
  if (block.type !== 'table' || !block.content) return false
  const top = Math.min(a.row, b.row)
  const bottom = Math.max(a.row, b.row)
  const left = Math.min(a.col, b.col)
  const right = Math.max(a.col, b.col)
  const rows: Rows = block.content.rows.map((r) => ({ ...r, cells: [...r.cells] }))
  if (way === 'down') {
    const from = top === bottom ? top - 1 : top
    if (from < 0) return true
    for (let r = from + 1; r <= bottom; r++) for (let c = left; c <= right; c++) if (rows[r]?.cells[c]) rows[r]!.cells[c] = copy(rows[from]!.cells[c])
  } else {
    const from = left === right ? left - 1 : left
    if (from < 0) return true
    for (let r = top; r <= bottom; r++) for (let c = from + 1; c <= right; c++) if (rows[r]?.cells[c]) rows[r]!.cells[c] = copy(rows[r]!.cells[from])
  }
  editor.updateBlock(block.id, { content: { ...block.content, rows } } as never)
  return true
}

export function moreKeys(hooks: () => MoreKeyHooks) {
  return createExtension({
    key: 'moreKeys',
    runsBefore: ['pageKeys', 'default'],
    keyboardShortcuts: {
      'Mod-d': ({ editor }) => fillTable(editor as unknown as PageEditor, 'down'),
      'Mod-r': ({ editor }) => fillTable(editor as unknown as PageEditor, 'right'),
      'Mod-n': () => {
        hooks().newPage()
        return true
      },
      'Mod-Alt-n': () => {
        hooks().newPage()
        return true
      },
      'Mod-Shift-u': () => hooks().upLevel(),
      'Mod-j': () => hooks().ai(),
    },
  })
}
