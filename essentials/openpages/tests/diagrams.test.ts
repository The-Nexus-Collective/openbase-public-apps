// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import { diagramsIn, htmlOf, pack } from '../src/exporting'
import { newerInBlocks } from '../src/canvas/newer'
import { schema } from '../src/canvas/schema'
import { diagramView, knownLanguage } from '../src/canvas/code-block'

vi.mock('../src/canvas/mermaid', async (original) => ({
  ...(await original<typeof import('../src/canvas/mermaid')>()),
  renderDiagram: vi.fn(async (source: string) => {
    if (source.includes('broken')) throw new Error('Parse error')
    return `<svg data-lines="${source.split('\n').length}"></svg>`
  }),
}))

const FLOW = 'graph TD\n  Depot --> Gate'
const PAGE = `# Routes\n\n\`\`\`mermaid\n${FLOW}\n\`\`\`\n\n\`\`\`yaml\ngate: east\n\`\`\``

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as never
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never
  globalThis.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return []
    }
  } as never
  document.elementFromPoint ??= () => null
  Range.prototype.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as never
  Range.prototype.getBoundingClientRect ??= () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON() {} }) as never
  Element.prototype.scrollIntoView ??= () => {}
  await import('../src/canvas/editor')
})

const roots: Root[] = []

async function show(markdown: string, writable: boolean) {
  const { Editor } = await import('../src/canvas/editor')
  const el = window.document.createElement('div')
  window.document.body.append(el)
  const root = createRoot(el)
  roots.push(root)
  const document = {
    key: `k-${roots.length}`,
    name: 'Page.json',
    contentType: 'application/json',
    bytes: new TextEncoder().encode(serializeEnvelope({ v: 1, ...fromMarkdown(markdown) })),
    writable,
    author: 'Ada',
    changed: () => {},
    save: async () => true,
    replace: async () => true,
    provide: () => {},
    ownSave: () => {},
    assist: () => () => {},
  }
  await act(async () =>
    root.render(
      createElement(Editor as never, {
        props: { pages: [], restore: null },
        emit: () => {},
        context: { theme: 'light', locale: 'de', tokens: {} },
        files: [],
        readFile: async () => new Blob(['{}']),
        saveFile: async () => ({ id: 'up', name: 'up', size: 1, contentType: 'image/png' }),
        document,
      } as never),
    ),
  )
  expect(el.querySelector('.diagram-tabs')).not.toBeNull()
  return el
}

describe('Mermaid diagrams in code blocks', () => {
  afterEach(() => {
    act(() => {
      for (const r of roots.splice(0)) r.unmount()
    })
    window.document.body.innerHTML = ''
  })

  it('keeps a diagram an ordinary code block, so the text reads it the same', () => {
    const blocks = fromMarkdown(PAGE).blocks
    expect(Object.keys(schema.blockSchema.codeBlock.propSchema)).toEqual(['language', 'wrap', 'caption'])
    expect(blocks[1]).toMatchObject({ type: 'codeBlock', props: { language: 'mermaid' } })
    expect(newerInBlocks(blocks)).toBe(false)
    expect(toMarkdown(blocks)).toContain(`\`\`\`mermaid\n${FLOW}\n\`\`\``)
  })

  it('draws the diagram beside its code for whoever may write, and switches between code, preview and split', async () => {
    const el = await show(PAGE, true)
    const blocks = el.querySelectorAll('.bn-block-content[data-content-type="codeBlock"]')
    expect(blocks).toHaveLength(2)
    expect(blocks[1]!.querySelector('.diagram-tabs')).toBeNull()
    const tabs = el.querySelector<HTMLElement>('.diagram-tabs')!
    expect([...tabs.querySelectorAll('button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
      ['Code', 'false'],
      ['Vorschau', 'false'],
      ['Geteilt', 'true'],
    ])
    expect(el.querySelector('.diagram-figure svg')?.getAttribute('data-lines')).toBe('2')
    act(() => tabs.querySelector<HTMLButtonElement>('[data-view="preview"]')!.click())
    expect(tabs.dataset.view).toBe('preview')
    act(() => tabs.querySelector<HTMLButtonElement>('[data-view="code"]')!.click())
    expect(tabs.dataset.view).toBe('code')
  })

  it('shows readers the diagram alone, and says so when the code has an error', async () => {
    const el = await show(`\`\`\`mermaid\ngraph TD\n  broken -->\n\`\`\``, false)
    expect(el.querySelector<HTMLElement>('.diagram-tabs')!.dataset.view).toBe('preview')
    expect(el.querySelector('.diagram-note')?.textContent).toBe('Dieses Diagramm enthält einen Fehler')
    expect(diagramView('a-block-never-shown', false)).toBe('preview')
    expect(diagramView('a-block-never-shown', true)).toBe('split')
  })
})

describe('Mermaid diagrams in an HTML export', () => {
  it('finds the diagrams of a page and draws them in place of their code', async () => {
    expect(diagramsIn(PAGE)).toEqual([FLOW])
    expect(diagramsIn('`mermaid` and\n\n```js\nlet a\n```')).toEqual([])
    const html = htmlOf('Routes', PAGE, undefined, new Map([[FLOW, '<svg id="drawn"></svg>']]))
    expect(html).toContain('<figure class="diagram"><svg id="drawn"></svg></figure>')
    expect(html).not.toContain('Depot --&gt; Gate')
    expect(html).toContain('gate: east')
  })

  it('keeps the code of a diagram that could not be drawn', async () => {
    const draw = async (source: string) => (source.includes('broken') ? Promise.reject(new Error('Parse error')) : '<svg id="ok"></svg>')
    const exported = { pages: [{ title: 'Routes', path: 'Routes.md', markdown: `${PAGE}\n\n\`\`\`mermaid\nbroken -->\n\`\`\`` }], tables: [], files: [] }
    const packed = await pack(exported as never, 'html', async () => new Uint8Array(), draw)
    const html = new TextDecoder().decode(packed.bytes)
    expect(html).toContain('<svg id="ok"></svg>')
    expect(html).toContain('<code class="language-mermaid">broken --&gt;')
    const markdown = new TextDecoder().decode((await pack(exported as never, 'markdown', async () => new Uint8Array(), draw)).bytes)
    expect(markdown).toContain('```mermaid\nbroken -->')
  })
})

describe('code blocks in a language named by another name', () => {
  afterEach(() => {
    act(() => {
      for (const r of roots.splice(0)) r.unmount()
    })
    window.document.body.innerHTML = ''
  })

  it('finds the language by its other names, and shows plain text for one it does not know', () => {
    expect(knownLanguage('ts')).toBe('typescript')
    expect(knownLanguage(' TS ')).toBe('typescript')
    expect(knownLanguage('typescript')).toBe('typescript')
    expect(knownLanguage('mermaid')).toBe('mermaid')
    expect(knownLanguage('cobol-1960')).toBe('text')
    expect(knownLanguage(undefined)).toBe('text')
  })

  it('opens a page whose code block says ts, keeping what the page says', async () => {
    const page = `\`\`\`ts\nconst gate = 'east'\n\`\`\`\n\n\`\`\`mermaid\n${FLOW}\n\`\`\``
    expect(fromMarkdown(page).blocks[0]).toMatchObject({ type: 'codeBlock', props: { language: 'ts' } })
    const el = await show(page, true)
    const blocks = el.querySelectorAll('.bn-block-content[data-content-type="codeBlock"]')
    expect(blocks).toHaveLength(2)
    expect(blocks[0]!.textContent).toContain("const gate = 'east'")
    expect(blocks[0]!.querySelector('select')?.value).toBe('typescript')
  })
})
