// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { BlockNoteView } from '@blocknote/mantine'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { toMarkdown } from '../shared/blocks/markdown'
import { frameHeight } from '../src/canvas/html-embed'
import { boxBetween, clipFor, cropSize } from '../src/canvas/image-crop'
import { fileIdOf, PdfContext } from '../src/canvas/pdf-block'
import { schema, type PageEditor } from '../src/canvas/schema'

const editors: PageEditor[] = []
const roots: Root[] = []

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = ((media: string) => ({ matches: false, media, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia
})

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  for (const editor of editors.splice(0)) editor.unmount()
  document.body.replaceChildren()
})

async function shown(blocks: unknown[], editable: boolean, read: (url: string) => Promise<Blob | null> = async () => null): Promise<HTMLElement> {
  const editor = BlockNoteEditor.create({ schema, initialContent: blocks as never }) as unknown as PageEditor
  editors.push(editor)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => root.render(createElement(PdfContext.Provider, { value: { read } }, createElement(BlockNoteView, { editor: editor as never, editable }))))
  return host
}

describe('HTML embed block', () => {
  it('shows the HTML in a frame that runs no scripts and leaves it out of the text', async () => {
    const html = '<b>Opening hours</b><script>parent.alert(1)</script>'
    const host = await shown([{ id: 'h', type: 'htmlEmbed', props: { html, height: 99999 } }], false)
    const frame = host.querySelector('iframe')!
    expect(frame.getAttribute('sandbox')).toBe('')
    expect(frame.getAttribute('srcdoc')).toBe(html)
    expect(frame.style.height).toBe('1600px')
    expect(host.querySelector('textarea')).toBeNull()
    expect(frameHeight('x')).toBe(240)
    expect(toMarkdown([{ id: 'h', type: 'htmlEmbed', props: { html }, children: [] }])).toBe('')
  })
})

describe('PDF block', () => {
  it('reads its PDF from the stored file of the page and says so when it cannot be shown', async () => {
    const asked: string[] = []
    const host = await shown([{ id: 'p', type: 'pdf', props: { url: 'file:f1', name: 'Rota.pdf' } }], false, async (url) => {
      asked.push(url)
      return null
    })
    expect(asked).toEqual(['file:f1'])
    expect(host.querySelector('.pdf-note')?.textContent).toBe('This PDF could not be shown. Download it to read it.')
    expect(fileIdOf('file:f1')).toBe('f1')
    expect(fileIdOf('https://example.org/x.pdf')).toBeNull()
    expect(toMarkdown([{ id: 'p', type: 'pdf', props: { url: 'file:f1', name: 'Rota.pdf' }, children: [] }])).toBe('[Rota.pdf](file:f1)')
  })
})

describe('image crop and shape', () => {
  it('crops to the dragged box, squares a circle or square, and clips the shape', () => {
    const box = boxBetween({ x: 0.75, y: 0.9 }, { x: 0.25, y: -0.2 })
    expect(box).toEqual({ x: 0.25, y: 0, w: 0.5, h: 0.9 })
    expect(cropSize(box, 'none', { width: 400, height: 200 })).toEqual({ sx: 100, sy: 0, sw: 200, sh: 180 })
    expect(cropSize(box, 'circle', { width: 400, height: 200 })).toEqual({ sx: 110, sy: 0, sw: 180, sh: 180 })
    const drawn: string[] = []
    const context = { beginPath: () => drawn.push('path'), arc: (...a: number[]) => drawn.push(`arc ${a.slice(0, 3).join(' ')}`), roundRect: () => drawn.push('round'), clip: () => drawn.push('clip') }
    clipFor(context as unknown as CanvasRenderingContext2D, 'circle', 180, 180)
    clipFor(context as unknown as CanvasRenderingContext2D, 'none', 180, 180)
    expect(drawn).toEqual(['path', 'arc 90 90 90', 'clip'])
  })
})
