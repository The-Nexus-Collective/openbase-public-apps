// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { act, createElement, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { fromMarkdown } from '../shared/blocks/markdown'
import { currentHeading, FloatingOutline } from '../src/canvas/outline'
import { schema, type PageEditor } from '../src/canvas/schema'

const mounted: Root[] = []

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.CSS ??= { escape: (value: string) => value.replace(/["\\]/g, '\\$&') } as never
})

afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount())
  document.body.replaceChildren()
})

describe('the floating table of contents', () => {
  it('marks the last heading above the reading line, or the first before any is reached', () => {
    const tops = [{ id: 'a', top: -400 }, { id: 'b', top: 40 }, { id: 'c', top: 600 }]
    expect(currentHeading(tops)).toBe('b')
    expect(currentHeading([{ id: 'a', top: 300 }, { id: 'b', top: 700 }])).toBe('a')
    expect(currentHeading([])).toBeNull()
  })

  it('lists the headings, follows the one being read as the page scrolls and scrolls to one pressed', async () => {
    const editor = BlockNoteEditor.create({ schema, initialContent: fromMarkdown('# Depot\n\nOpens at five.\n\n## Gates\n\nEast and west.\n\n### Night').blocks as never }) as unknown as PageEditor
    const frame = createRef<HTMLDivElement>()
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    mounted.push(root)
    await act(async () => root.render(createElement('div', { ref: frame }, createElement('div', { className: 'editor-host' }), createElement(FloatingOutline, { editor, frame, label: 'Contents' }))))
    editor.mount(host.querySelector('.editor-host')!)

    const headings = editor.document.filter((b) => b.type === 'heading')
    const tops = new Map(headings.map((h, i) => [h.id, 200 + i * 500]))
    const scrolled: string[] = []
    for (const el of host.querySelectorAll<HTMLElement>('[data-node-type="blockContainer"][data-id]')) {
      const id = el.dataset.id!
      el.getBoundingClientRect = () => ({ top: tops.get(id) ?? 0 }) as DOMRect
      el.scrollIntoView = () => void scrolled.push(id)
    }
    const entries = () => [...host.querySelectorAll<HTMLButtonElement>('.floating-outline-entry')]
    expect(entries().map((e) => [e.textContent, e.dataset.level])).toEqual([['Depot', '1'], ['Gates', '2'], ['Night', '3']])

    for (const [id, top] of tops) tops.set(id, top - 650)
    act(() => document.dispatchEvent(new Event('scroll')))
    expect(entries().map((e) => e.classList.contains('current'))).toEqual([false, true, false])

    act(() => entries()[2]!.click())
    expect(scrolled).toEqual([headings[2]!.id])
    expect(entries()[2]!.getAttribute('aria-current')).toBe('location')
  })

  it('stays away until the page has two headings, as in Notion, and counts them once per frame', async () => {
    const editor = BlockNoteEditor.create({ schema, initialContent: fromMarkdown('# Depot\n\nOpens at five.').blocks as never }) as unknown as PageEditor
    const frame = createRef<HTMLDivElement>()
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    mounted.push(root)
    await act(async () => root.render(createElement('div', { ref: frame }, createElement(FloatingOutline, { editor, frame, label: 'Contents' }))))
    expect(host.querySelector('.floating-outline')).toBeNull()
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    try {
      await act(async () => {
        editor.insertBlocks([{ type: 'heading', props: { level: 2 }, content: 'Gates' }] as never, editor.document.at(-1)!.id, 'after')
        editor.insertBlocks([{ type: 'paragraph', content: 'Closes at ten.' }] as never, editor.document.at(-1)!.id, 'after')
      })
      expect(host.querySelector('.floating-outline')).toBeNull()
      await act(async () => void vi.advanceTimersToNextFrame())
      expect([...host.querySelectorAll('.floating-outline-entry')].map((e) => e.textContent)).toEqual(['Depot', 'Gates'])
    } finally {
      vi.useRealTimers()
    }
  })
})
