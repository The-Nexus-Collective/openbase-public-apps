// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { codeLanguages } from '../src/canvas/code-languages'
import { codeHighlighter } from '../src/canvas/highlighter'
import { schema } from '../src/canvas/schema'

const fake = { getLoadedLanguages: () => [], getLoadedThemes: () => [], loadLanguage: () => new Promise<void>(() => {}) }
const highlighter = vi.hoisted(() => vi.fn())
vi.mock('../src/canvas/shiki', () => ({ highlighter }))

const SHARED = Symbol.for('blocknote.shikiHighlighterPromise')
const shared = globalThis as Record<symbol, unknown>
const editors: { unmount(): void }[] = []

const settled = async () => {
  await vi.dynamicImportSettled()
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function open(blocks: { language: string; text: string }[]) {
  const editor = BlockNoteEditor.create({ schema, extensions: [codeHighlighter], initialContent: blocks.map(({ language, text }) => ({ type: 'codeBlock', props: { language }, content: text })) as never })
  editor.mount(document.body.appendChild(document.createElement('div')))
  editors.push(editor)
  return editor
}

afterEach(() => {
  for (const editor of editors.splice(0)) editor.unmount()
  delete shared[SHARED]
  highlighter.mockReset()
  vi.restoreAllMocks()
})

describe('loading the code highlighter', () => {
  it('loads once for every code block that asks at the same time', async () => {
    highlighter.mockResolvedValue(fake)
    open([{ language: 'javascript', text: 'const a = 1' }, { language: 'python', text: 'x = 1' }])
    open([{ language: 'css', text: 'a {}' }])
    await settled()
    expect(highlighter).toHaveBeenCalledTimes(1)
  })

  it('tries again on the next code block after a failed load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    highlighter.mockRejectedValueOnce(new Error('chunk failed')).mockResolvedValue(fake)
    open([{ language: 'javascript', text: 'const a = 1' }])
    await settled()
    expect(highlighter).toHaveBeenCalledTimes(1)
    expect(shared[SHARED]).toBeUndefined()
    open([{ language: 'javascript', text: 'const b = 2' }])
    await settled()
    expect(highlighter).toHaveBeenCalledTimes(2)
    await expect(shared[SHARED]).resolves.toBe(fake)
  })

  it('does not load for a page without code', async () => {
    const editor = BlockNoteEditor.create({ schema, extensions: [codeHighlighter] })
    editor.mount(document.body.appendChild(document.createElement('div')))
    editors.push(editor)
    await settled()
    expect(highlighter).not.toHaveBeenCalled()
  })

  it('keeps the same languages as the highlighter package', async () => {
    const actual = await vi.importActual<typeof import('@blocknote/code-block')>('@blocknote/code-block')
    expect(codeLanguages).toEqual(actual.codeBlockOptions)
  })
})
