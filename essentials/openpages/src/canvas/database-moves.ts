import { useEffect } from 'react'

export type DatabaseMoveMessage = { type: 'duplicateDatabase'; block: string; page: string; title: string } | { type: 'databaseToTable'; block: string; page: string }
export type DatabaseMoveProps = {
  databaseCopy?: { block: string; page: string; title: string; at: number } | null
  databaseTable?: { block: string; columns: string[]; rows: string[][]; at: number } | null
}

type MovesEditor = {
  isEditable: boolean
  getBlock(id: string): { id: string; type: string; props: Record<string, unknown> } | undefined
  insertBlocks(blocks: unknown[], at: { id: string }, placement: 'before' | 'after'): void
  replaceBlocks(remove: { id: string }[], insert: unknown[]): unknown
}

export function tableOf(columns: string[], rows: string[][]) {
  return { type: 'table', content: { type: 'tableContent', headerRows: 1, rows: [columns, ...rows].map((cells) => ({ cells: columns.map((_, i) => cells[i] ?? '') })) } }
}

export function placeCopy(editor: MovesEditor, copy: NonNullable<DatabaseMoveProps['databaseCopy']>): boolean {
  const original = editor.getBlock(copy.block)
  if (!original || !editor.isEditable) return false
  editor.insertBlocks([{ type: 'database', props: { page: copy.page, title: copy.title } }], original, 'after')
  return true
}

export function placeTable(editor: MovesEditor, table: NonNullable<DatabaseMoveProps['databaseTable']>): boolean {
  const original = editor.getBlock(table.block)
  if (!original || original.type !== 'database' || !editor.isEditable) return false
  editor.replaceBlocks([original], [tableOf(table.columns, table.rows)])
  return true
}

export function useDatabaseMoves(editor: MovesEditor, props: DatabaseMoveProps | undefined) {
  const copy = props?.databaseCopy ?? null
  useEffect(() => {
    if (copy) placeCopy(editor, copy)
  }, [editor, copy?.at])
  const table = props?.databaseTable ?? null
  useEffect(() => {
    if (table) placeTable(editor, table)
  }, [editor, table?.at])
}
