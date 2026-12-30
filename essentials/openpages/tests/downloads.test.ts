// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { BlockNoteView } from '@blocknote/mantine'
import { FormattingToolbar } from '@blocknote/react'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cardFile, DownloadButton, followLink, isPageLink, linkedFile, pageFileOf, type PageFile } from '../src/canvas/downloads'
import { schema, type PageEditor } from '../src/canvas/schema'

const ID = '5f0c6a2e-1b7d-4c3e-9a8f-2d4e6b8c0a1f'
let root: Root | null = null

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never
  Element.prototype.scrollIntoView ??= () => {}
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

async function page(blocks: unknown[], download: (file: PageFile) => void = () => {}) {
  const editor = BlockNoteEditor.create({ schema, initialContent: blocks as never, links: { isValidLink: isPageLink, onClick: (event) => followLink(event, download) } }) as unknown as PageEditor
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const toolbar = createElement(FormattingToolbar, null, createElement(DownloadButton, { download }))
  await act(async () => root!.render(createElement(BlockNoteView, { editor: editor as never, formattingToolbar: false, sideMenu: false, slashMenu: false }, toolbar)))
  return { editor, host }
}

describe('downloading a file of the page', () => {
  it('names only files the page keeps', () => {
    expect(pageFileOf(`file:${ID}`, ' plan.pptx ')).toEqual({ id: ID, name: 'plan.pptx' })
    expect(pageFileOf(`file:${ID}`, '')).toEqual({ id: ID })
    expect(pageFileOf('https://example.org/plan.pptx', 'plan.pptx')).toBeNull()
    expect(pageFileOf('file:///etc/hosts')).toBeNull()
    expect(pageFileOf(undefined)).toBeNull()
    expect([`file:${ID}`, 'https://example.org/', 'file:///etc/hosts', 'javascript:alert(1)'].map(isPageLink)).toEqual([true, true, false, false])
  })

  it('asks for the file of the chosen card without reading it or opening a tab', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const download = vi.fn()
    const { editor, host } = await page([{ id: 'card', type: 'file', props: { url: `file:${ID}`, name: 'plan.pptx' } }, { type: 'paragraph' }], download)
    await act(async () => editor.setTextCursorPosition('card'))
    const button = host.querySelector<HTMLButtonElement>('.bn-formatting-toolbar button')!
    expect(button.getAttribute('aria-label')).toBe('Download file')
    await act(async () => button.click())
    expect(download).toHaveBeenCalledExactlyOnceWith({ id: ID, name: 'plan.pptx' })
    expect(open).not.toHaveBeenCalled()
  })

  it('finds the file of a card pressed on a page that is only read', async () => {
    const { editor, host } = await page([{ id: 'card', type: 'file', props: { url: `file:${ID}`, name: 'plan.pptx' } }, { type: 'paragraph', content: 'Text' }])
    expect(cardFile(host.querySelector('.bn-file-name-with-icon'), editor)).toEqual({ id: ID, name: 'plan.pptx' })
    expect(cardFile(host.querySelector('[data-content-type="paragraph"]'), editor)).toBeNull()
  })

  it('downloads a linked file and opens every other link', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const download = vi.fn()
    const link = (href: string) => ({ type: 'paragraph', content: [{ type: 'link', href, content: 'here' }] })
    const { host } = await page([link(`file:${ID}`), link('https://example.org/')])
    const [file, web] = [...host.querySelectorAll('a')]
    expect(linkedFile(file!)).toEqual({ id: ID })
    const press = (el: Element) => {
      let followed = false
      el.addEventListener('click', (event) => (followed = followLink(event as MouseEvent, download)), { once: true })
      el.dispatchEvent(new Event('click'))
      return followed
    }
    expect(press(file!)).toBe(true)
    expect(download).toHaveBeenCalledExactlyOnceWith({ id: ID })
    expect(open).not.toHaveBeenCalled()
    expect(press(web!)).toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith('https://example.org/', '_blank')
  })
})
