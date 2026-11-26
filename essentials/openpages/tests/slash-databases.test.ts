// @vitest-environment jsdom
import { BlockNoteEditor, filterSuggestionItems } from '@blocknote/core'
import { afterEach, describe, expect, it } from 'vitest'
import { slashItems, type NewView } from '../src/canvas/editor'
import { schema, type PageEditor } from '../src/canvas/schema'
import { forgetSlash, withSuggested } from '../src/canvas/slash-more'
import { wordsFor } from '../src/canvas/words'
import { editorWordsFor } from '../src/canvas/words-editor'

const words = wordsFor('en')
const own = editorWordsFor('en')
const editors: PageEditor[] = []

afterEach(() => {
  for (const editor of editors.splice(0)) editor.unmount()
  forgetSlash()
})

function setup() {
  const editor = BlockNoteEditor.create({ schema, initialContent: [{ type: 'paragraph' }] as never }) as unknown as PageEditor
  editors.push(editor)
  editor.setTextCursorPosition(editor.document[0]!.id, 'end')
  const asked: { block: string; view?: NewView }[] = []
  const full: string[] = []
  const hooks = {
    createDatabase: (block: string, view?: NewView) => asked.push({ block, ...(view ? { view } : {}) }),
    fullDatabase: (block: string) => full.push(block),
    createSubpage: () => {},
    ai: () => {},
    templates: [],
    fromTemplate: () => {},
    actions: () => {},
    move: () => {},
    editorWords: own,
  }
  return { editor, asked, full, items: () => slashItems(editor, words, hooks) }
}

describe('the database items of the slash menu, as Notion has them', () => {
  it('lists the seven views, four charts, Form and Database – Full page under Database', () => {
    const { items } = setup()
    const titles = items().filter((item) => item.group === own.databaseGroup).map((item) => item.title)
    expect(titles).toEqual([
      'Table view', 'Board view', 'Gallery view', 'List view', 'Feed view', 'Calendar view', 'Timeline view',
      'Vertical bar chart', 'Horizontal bar chart', 'Line chart', 'Donut chart', 'Form', 'Database – Full page',
    ])
  })

  it('places an inline database and asks for one in the chosen view', () => {
    const { editor, asked, items } = setup()
    filterSuggestionItems(items(), 'board view')[0]!.onItemClick()
    expect(editor.document[0]!.type).toBe('database')
    expect(asked).toEqual([{ block: editor.document[0]!.id, view: { type: 'board' } }])
  })

  it('asks for a chart of the kind picked, and a form', () => {
    const { asked, items } = setup()
    filterSuggestionItems(items(), 'horizontal bar chart')[0]!.onItemClick()
    items().find((item) => item.title === own.newForm)!.onItemClick()
    expect(asked.map((a) => a.view)).toEqual([{ type: 'chart', chart: 'bar' }, { type: 'form' }])
  })

  it('places a page block for a full page database', () => {
    const { editor, full, items } = setup()
    filterSuggestionItems(items(), 'full page')[0]!.onItemClick()
    expect(editor.document[0]!.type).toBe('subpage')
    expect(full).toEqual([editor.document[0]!.id])
  })
})

describe('the Suggested section of the slash menu', () => {
  it('starts with headings, lists and a table before anything was used', () => {
    const { items } = setup()
    const shown = withSuggested(items(), '', own)
    const suggested = shown.filter((item) => item.group === own.suggested)
    expect(suggested.map((item) => (item as { key?: string }).key)).toEqual(['heading', 'check_list', 'bullet_list', 'table'])
    expect(shown.indexOf(suggested[0]!)).toBe(0)
  })

  it('puts what was used last first, and leaves it out while typing', () => {
    const { items } = setup()
    withSuggested(items(), 'calendar view', own)[0]!.onItemClick()
    const suggested = withSuggested(items(), '', own).filter((item) => item.group === own.suggested)
    expect(suggested[0]!.title.trim()).toBe('Calendar view​'.trim())
    expect(suggested).toHaveLength(5)
    expect(withSuggested(items(), 'cal', own).some((item) => item.group === own.suggested)).toBe(false)
  })
})
