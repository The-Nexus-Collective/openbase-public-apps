// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { afterEach, describe, expect, it } from 'vitest'
import { actionItems } from '../src/canvas/actions'
import { SYNCED_KEY } from '../src/canvas/blocks'
import { schema, type PageEditor } from '../src/canvas/schema'
import { columnNames, tableRows, toColumns, toEquation, turnMore, type TurnBlock } from '../src/canvas/turn-more'
import { wordsFor } from '../src/canvas/words'
import { editorWordsFor } from '../src/canvas/words-editor'

const words = wordsFor('en')
const more = editorWordsFor('en')
const editors: PageEditor[] = []

afterEach(() => {
  for (const editor of editors.splice(0)) editor.unmount()
})

const editorWith = (blocks: unknown[]) => {
  const editor = BlockNoteEditor.create({ schema, initialContent: blocks as never }) as unknown as PageEditor
  editors.push(editor)
  return editor
}

const block = (editor: PageEditor, id: string) => editor.getBlock(id) as unknown as TurnBlock

const TABLE = {
  id: 'grid',
  type: 'table',
  content: { type: 'tableContent', headerRows: 1, rows: [{ cells: ['Depot', 'City', 'City'] }, { cells: ['North', 'Oslo', ''] }, { cells: ['South', 'Bergen', 'x'] }] },
}

describe('turning blocks into more kinds', () => {
  it('turns text, and a text holding an inline equation, into a block equation', () => {
    const editor = editorWith([
      { id: 'a', type: 'paragraph', content: 'x^2 + 1' },
      { id: 'b', type: 'paragraph', content: [{ type: 'inlineEquation', content: 'E = mc^2' }] },
    ])
    expect(toEquation(editor, [block(editor, 'a'), block(editor, 'b')])).toBe(true)
    expect(editor.document.map((b) => [b.type, b.content])).toEqual([
      ['equation', [{ type: 'text', text: 'x^2 + 1', styles: {} }]],
      ['equation', [{ type: 'text', text: 'E = mc^2', styles: {} }]],
    ])
  })

  it('puts the chosen blocks into the first of two to five columns, keeping them', () => {
    const editor = editorWith([{ id: 'a', type: 'paragraph', content: 'Left' }, { id: 'b', type: 'paragraph', content: 'Too' }])
    expect(toColumns(editor, [block(editor, 'a'), block(editor, 'b')], 3)).toBe(true)
    const [list] = editor.document as unknown as TurnBlock[]
    expect(list!.type).toBe('columnList')
    expect(list!.children.map((c) => c.children.map((b) => b.id))).toEqual([['a', 'b'], [expect.any(String)], [expect.any(String)]])
    expect(toColumns(editor, [block(editor, 'a')], 2)).toBe(false)
  })

  it('makes a block ready to sync into other pages and says so', () => {
    const kept = new Map<string, string>()
    Object.defineProperty(window, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } })
    const editor = editorWith([{ id: 'a', type: 'paragraph', content: 'Rota' }])
    let told = 0
    const items = turnMore(more, words, { page: 'p1', tableToDatabase: () => {}, syncedCopied: () => told++ })
    items.find((i) => i.key === 'synced')!.run(editor, [block(editor, 'a')])
    expect(JSON.parse(window.localStorage.getItem(SYNCED_KEY)!)).toEqual({ page: 'p1', block: 'a' })
    expect(told).toBe(1)
    expect(turnMore(more, words, { page: null, tableToDatabase: () => {}, syncedCopied: () => {} }).some((i) => i.key === 'synced')).toBe(false)
  })

  it('turns a simple table into a database block and hands over its columns and rows', () => {
    const editor = editorWith([TABLE])
    const asked: unknown[] = []
    const items = turnMore(more, words, { page: 'p1', tableToDatabase: (b, columns, rows, table) => asked.push({ b, columns, rows, table: table.id }), syncedCopied: () => {} })
    const database = items.find((i) => i.key === 'database')!
    expect(database.applies(editor, block(editor, 'grid'))).toBe(true)
    database.run(editor, [block(editor, 'grid')])
    const placed = editor.document[0]!
    expect(placed.type).toBe('database')
    expect(asked).toEqual([{ b: placed.id, columns: ['Depot', 'City', 'City 2'], rows: [['North', 'Oslo', ''], ['South', 'Bergen', 'x']], table: 'grid' }])
  })

  it('names the columns of a table without a header row', () => {
    const editor = editorWith([{ ...TABLE, content: { ...TABLE.content, headerRows: undefined } }])
    expect(tableRows(block(editor, 'grid')).header).toBeNull()
    expect(columnNames(null, 3, more)).toEqual([more.nameColumn, `${more.columnName} 2`, `${more.columnName} 3`])
  })

  it('lists the new kinds in the block actions only where they fit', () => {
    const editor = editorWith([{ id: 'a', type: 'paragraph', content: 'Text' }, TABLE])
    const extra = turnMore(more, words, { page: 'p1', tableToDatabase: () => {}, syncedCopied: () => {} })
    const hooks = { comment: () => {}, ai: () => {}, blockLink: () => {}, move: () => {}, toPage: () => {} }
    const titles = (id: string) => actionItems(editor, words, hooks, [id], extra).filter((i) => i.group === words.turnInto).map((i) => i.title)
    expect(titles('a')).toEqual(expect.arrayContaining([more.blockEquation, more.syncedBlock, ...words.columns.slice(0, 4)]))
    expect(titles('a')).not.toContain(more.database)
    expect(titles('grid')).toContain(more.database)
  })
})
