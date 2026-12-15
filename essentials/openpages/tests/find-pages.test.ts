// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { usePageFinder, type FindPagesMessage, type FoundPages, type PageFinder } from '../src/canvas/find-pages'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const BETA = { id: 'B', slug: 'beta', title: 'Beta', icon: null }

function mount() {
  const sent: FindPagesMessage[] = []
  const seen: { finder: PageFinder | null } = { finder: null }
  const Probe = ({ found }: { found: FoundPages | null }) => {
    seen.finder = usePageFinder(found, (m) => sent.push(m))
    return null
  }
  const root = createRoot(document.createElement('div'))
  const render = (found: FoundPages | null) => act(() => root.render(createElement(Probe, { found })))
  return { sent, seen, render, unmount: () => act(() => root.unmount()) }
}

describe('the editor asking for pages', () => {
  afterEach(() => vi.useRealTimers())

  it('[S914] asks the page for pages as the person types, takes the answer to its own question and keeps the pages it saw for drawing links', async () => {
    vi.useFakeTimers()
    const { sent, seen, render, unmount } = mount()
    render(null)
    const asked = seen.finder!.find({ query: 'Be' })
    const lost = seen.finder!.find({ ids: ['X'] })
    expect(sent.map((m) => ({ query: m.query, ids: m.ids }))).toEqual([{ query: 'Be', ids: undefined }, { query: undefined, ids: ['X'] }])
    render({ key: sent[0]!.key, pages: [BETA] })
    await expect(asked).resolves.toEqual([BETA])
    expect(seen.finder!.seen).toEqual([BETA])
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    await expect(lost).resolves.toEqual([])
    unmount()
  })
})
