import type { ReactElement } from 'react'
import { rememberSynced } from './blocks'
import { MOST_COLUMNS } from './columns'
import type { PageEditor } from './schema'
import type { Words } from './words'
import type { EditorWords } from './words-editor'

export type TurnBlock = { id: string; type: string; props: Record<string, unknown>; content?: unknown; children: TurnBlock[] }
export type TurnHooks = { page: string | null; tableToDatabase: (block: string, columns: string[], rows: string[][], table: TurnBlock) => void; syncedCopied: () => void }
export type TurnMore = { key: string; name: string; icon: ReactElement; applies: (editor: PageEditor, block: TurnBlock) => boolean; run: (editor: PageEditor, blocks: TurnBlock[]) => void }

type Inline = { type: string; text?: string; content?: unknown; props?: { label?: string } }

const MOST_TABLE_ROWS = 100
const MOST_TABLE_COLUMNS = 20
const LAYOUT = new Set(['columnList', 'column'])
const OWN_PAGE = new Set(['database', 'subpage', 'synced', 'linkedView'])

const isText = (block: TurnBlock) => Array.isArray(block.content)

export function plainOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as Inline[])
    .map((item) => (typeof item.text === 'string' ? item.text : item.type === 'inlineEquation' || item.type === 'link' ? plainOf(item.content) : (item.props?.label ?? '')))
    .join('')
}

export function toEquation(editor: PageEditor, blocks: TurnBlock[]): boolean {
  const text = blocks.filter(isText)
  if (!text.length) return false
  editor.transact(() => {
    for (const block of text) editor.updateBlock(block.id, { type: 'equation', props: {}, content: plainOf(block.content).trim() } as never)
  })
  return true
}

function insideColumn(editor: PageEditor, id: string): boolean {
  for (let up = editor.getParentBlock(id); up; up = editor.getParentBlock(up.id)) if (LAYOUT.has(up.type)) return true
  return false
}

export function toColumns(editor: PageEditor, blocks: TurnBlock[], count: number): boolean {
  const kept = blocks.filter((b) => !LAYOUT.has(b.type) && !insideColumn(editor, b.id))
  if (!kept.length || count < 2 || count > MOST_COLUMNS) return false
  const list = { type: 'columnList', children: [{ type: 'column', children: kept }, ...Array.from({ length: count - 1 }, () => ({ type: 'column', children: [{ type: 'paragraph' }] }))] }
  editor.replaceBlocks(kept.map((b) => b.id), [list as never])
  return true
}

type Cell = { content?: unknown } | unknown[]
type TableContent = { type: 'tableContent'; headerRows?: number; rows: { cells: Cell[] }[] }

export function tableRows(block: TurnBlock): { header: string[] | null; rows: string[][] } {
  const content = block.content as TableContent | undefined
  if (!content || content.type !== 'tableContent') return { header: null, rows: [] }
  const all = content.rows.map((row) => row.cells.slice(0, MOST_TABLE_COLUMNS).map((cell) => plainOf(Array.isArray(cell) ? cell : cell.content).replace(/\s+/g, ' ').trim()))
  const header = content.headerRows ? (all[0] ?? null) : null
  return { header, rows: all.slice(header ? 1 : 0, (header ? 1 : 0) + MOST_TABLE_ROWS) }
}

export function columnNames(header: string[] | null, width: number, words: EditorWords): string[] {
  const seen = new Set<string>()
  return Array.from({ length: width }, (_, i) => header?.[i] ?? '').map((name, i) => {
    const base = name || (i === 0 ? words.nameColumn : `${words.columnName} ${i + 1}`)
    let unique = base
    for (let n = 2; seen.has(unique.toLowerCase()); n++) unique = `${base} ${n}`
    seen.add(unique.toLowerCase())
    return unique
  })
}

export function turnMore(ed: EditorWords, words: Words, hooks: TurnHooks): TurnMore[] {
  const columns = Array.from({ length: MOST_COLUMNS - 1 }, (_, i): TurnMore => ({
    key: `columns-${i + 2}`,
    name: words.columns[i]!,
    icon: <span aria-hidden>▥</span>,
    applies: (editor, block) => !LAYOUT.has(block.type) && !insideColumn(editor, block.id),
    run: (editor, blocks) => void toColumns(editor, blocks, i + 2),
  }))
  return [
    { key: 'equation', name: ed.blockEquation, icon: <span aria-hidden>∑</span>, applies: (_e, block) => isText(block) && block.type !== 'codeBlock', run: (editor, blocks) => void toEquation(editor, blocks) },
    ...(hooks.page
      ? [
          {
            key: 'synced',
            name: ed.syncedBlock,
            icon: <span aria-hidden>⟳</span>,
            applies: (_e: PageEditor, block: TurnBlock) => !OWN_PAGE.has(block.type) && !LAYOUT.has(block.type),
            run: (_e: PageEditor, blocks: TurnBlock[]) => {
              const first = blocks[0]
              if (!first || !hooks.page) return
              rememberSynced({ page: hooks.page, block: first.id })
              void navigator.clipboard?.writeText(`/pages/${hooks.page}#${first.id}`).catch(() => null)
              hooks.syncedCopied()
            },
          },
        ]
      : []),
    ...columns,
    {
      key: 'database',
      name: ed.database,
      icon: <span aria-hidden>▦</span>,
      applies: (_e, block) => block.type === 'table',
      run: (editor, blocks) => {
        const table = blocks.find((b) => b.type === 'table')
        if (!table) return
        const { header, rows } = tableRows(table)
        const width = Math.max(header?.length ?? 0, ...rows.map((r) => r.length))
        if (!width) return
        const [placed] = editor.replaceBlocks([table.id], [{ type: 'database' } as never]).insertedBlocks
        if (placed) hooks.tableToDatabase(placed.id, columnNames(header, width, ed), rows, table)
      },
    },
  ]
}
