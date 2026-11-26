// @vitest-environment jsdom
import { BlockNoteEditor, filterSuggestionItems } from '@blocknote/core'
import { afterEach, describe, expect, it } from 'vitest'
import { insertFromButton, parseActions } from '../src/canvas/action-button'
import { slashItems } from '../src/canvas/editor'
import { newerInBlocks } from '../src/canvas/newer'
import { schema, type PageEditor } from '../src/canvas/schema'
import { wordsFor } from '../src/canvas/words'

const editors: PageEditor[] = []

afterEach(() => {
  for (const editor of editors.splice(0)) editor.unmount()
})

const pageWith = (place: string) => {
  const editor = BlockNoteEditor.create({
    schema,
    initialContent: [
      { id: 'first', type: 'paragraph', content: 'First' },
      { id: 'press', type: 'actionButton', props: { label: 'Add note', place }, children: [{ id: 'note', type: 'paragraph', content: 'Note' }] },
      { id: 'last', type: 'paragraph', content: 'Last' },
    ] as never,
  }) as unknown as PageEditor
  editors.push(editor)
  return editor
}

const texts = (editor: PageEditor) =>
  (editor.document as unknown as { type: string; content?: { text?: string }[] }[]).map((b) => (b.type === 'actionButton' ? 'button' : (b.content ?? []).map((c) => c.text ?? '').join('')))

describe('button block', () => {
  it('inserts the blocks under it below, above, at the top or at the bottom of the page', () => {
    const shown: Record<string, string[]> = {}
    for (const place of ['below', 'above', 'top', 'bottom']) {
      const editor = pageWith(place)
      expect(insertFromButton(editor as never, 'press')).toBe(true)
      shown[place] = texts(editor)
    }
    expect(shown).toEqual({
      below: ['First', 'button', 'Note', 'Last'],
      above: ['First', 'Note', 'button', 'Last'],
      top: ['Note', 'First', 'button', 'Last'],
      bottom: ['First', 'button', 'Last', 'Note'],
    })
  })

  it('is what /button places', () => {
    const editor = BlockNoteEditor.create({ schema, initialContent: [{ type: 'paragraph' }] as never }) as unknown as PageEditor
    editors.push(editor)
    editor.setTextCursorPosition(editor.document[0]!.id, 'end')
    const hooks = { createDatabase: () => {}, createSubpage: () => {}, ai: () => {}, templates: [], fromTemplate: () => {}, actions: () => {}, move: () => {} }
    filterSuggestionItems(slashItems(editor, wordsFor('en'), hooks), 'button')[0]!.onItemClick()
    expect(editor.document[0]).toMatchObject({ type: 'actionButton', props: { label: 'Button', place: 'below' } })
  })

  it('reads its saved actions, and this editor knows every setting it keeps', () => {
    expect(parseActions('{"confirm":"Sure?","steps":[{"kind":"notify"}]}')).toEqual({ confirm: 'Sure?', steps: [{ kind: 'notify' }] })
    expect(parseActions('not json')).toEqual({})
    expect(newerInBlocks([{ id: 'b', type: 'actionButton', props: { label: 'Go', emoji: '🚀', color: 'blue', place: 'top' }, content: undefined, children: [] } as never])).toBe(false)
  })
})
