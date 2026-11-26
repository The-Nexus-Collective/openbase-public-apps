// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { afterEach, describe, expect, it } from 'vitest'
import { placeCopy, placeTable } from '../src/canvas/database-moves'
import { schema, type PageEditor } from '../src/canvas/schema'

const editors: PageEditor[] = []

afterEach(() => {
  for (const editor of editors.splice(0)) editor.unmount()
})

const pageWithDatabase = () => {
  const editor = BlockNoteEditor.create({ schema, initialContent: [{ id: 'db', type: 'database', props: { page: 'p1', title: 'Packing' } }] as never }) as unknown as PageEditor
  editors.push(editor)
  return editor
}

describe('inline database blocks in the editor', () => {
  it('puts the copy of a database right after it', () => {
    const editor = pageWithDatabase()
    expect(placeCopy(editor as never, { block: 'db', page: 'p2', title: 'Packing', at: 1 })).toBe(true)
    expect(editor.document.map((b) => [b.type, (b.props as { page?: string }).page])).toEqual([
      ['database', 'p1'],
      ['database', 'p2'],
    ])
  })

  it('replaces a database with a simple table of its rows', () => {
    const editor = pageWithDatabase()
    expect(placeTable(editor as never, { block: 'db', columns: ['Name', 'Note'], rows: [['Tent', 'two people']], at: 1 })).toBe(true)
    const [table] = editor.document as unknown as { type: string; content: { rows: { cells: { content: { text: string }[] }[] }[] } }[]
    expect(table!.type).toBe('table')
    expect(table!.content.rows.map((r) => r.cells.map((c) => c.content.map((t) => t.text).join('')))).toEqual([
      ['Name', 'Note'],
      ['Tent', 'two people'],
    ])
  })
})
