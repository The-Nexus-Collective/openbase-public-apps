// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { blocksToYDoc, withCollaboration } from '@blocknote/core/yjs'
import { expect, it, vi } from 'vitest'
import { codeHighlighter } from '../src/canvas/highlighter'
import { schema } from '../src/canvas/schema'

type Shiki = { loadLanguage(language: string): Promise<void> }

it('keeps the editor plugins and undo working once the highlighter has loaded', async () => {
  const blocks = [{ type: 'codeBlock', props: { language: 'javascript' }, content: 'const a = 1' }, { type: 'paragraph', content: 'Plan' }]
  const doc = blocksToYDoc(BlockNoteEditor.create({ schema }), blocks as never, 'document')
  const editor = BlockNoteEditor.create(withCollaboration({ schema, extensions: [codeHighlighter], collaboration: { fragment: doc.getXmlFragment('document'), user: { name: 'Ada', color: '#000' } } }))
  const root = document.body.appendChild(document.createElement('div'))
  editor.mount(root)
  const plugins = [...editor.prosemirrorState.plugins]

  const shiki = (await (globalThis as Record<symbol, unknown>)[Symbol.for('blocknote.shikiHighlighterPromise')]) as Shiki
  await shiki.loadLanguage('javascript')
  await vi.dynamicImportSettled()
  for (let i = 0; i < 10; i++) await Promise.resolve()
  expect(root.querySelector('pre span.shiki')).not.toBeNull()
  expect(editor.prosemirrorState.plugins).toEqual(plugins)

  const paragraph = editor.document[1]!
  editor.updateBlock(paragraph, { content: 'Plan for Monday' } as never)
  expect(editor.document[1]!.content).toMatchObject([{ text: 'Plan for Monday' }])
  editor.undo()
  expect(editor.document[1]!.content).toMatchObject([{ text: 'Plan' }])
  editor.unmount()
})
