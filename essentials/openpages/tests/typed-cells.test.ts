// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useDebounced } from '../src/debounced'

vi.mock('../openbase.app', async (original) => ({ ...(await original<Record<string, unknown>>()), default: {} }))

const { withTyped } = await import('../src/pages/database-view')

describe('a cell edit shows at once', () => {
  it('lays the typed values over the rows until the server answers', () => {
    const rows = [
      { id: 'r1', values: { name: 'Old', n: 1 } },
      { id: 'r2', values: { name: 'Other' } },
    ]
    const shown = withTyped(rows, { 'r1\u0000name': 'New', 'r1\u0000n': 2 })
    expect(shown[0]!.values).toEqual({ name: 'New', n: 2 })
    expect(shown[1]).toBe(rows[1])
    expect(withTyped(rows, {})).toBe(rows)
  })
})

describe('a search waits for typing to pause', () => {
  let root: Root | null = null
  afterEach(() => {
    act(() => root?.unmount())
    root = null
    vi.useRealTimers()
  })

  it('asks once for the last words, a quarter second after the last key', () => {
    vi.useFakeTimers()
    const seen: string[] = []
    const Probe = ({ text }: { text: string }) => {
      seen.push(useDebounced(text))
      return null
    }
    const host = document.createElement('div')
    root = createRoot(host)
    act(() => root!.render(createElement(Probe, { text: '' })))
    for (const text of ['m', 'me', 'men']) act(() => root!.render(createElement(Probe, { text })))
    act(() => void vi.advanceTimersByTime(249))
    expect(seen.at(-1)).toBe('')
    act(() => void vi.advanceTimersByTime(1))
    expect(seen.at(-1)).toBe('men')
    expect(new Set(seen)).toEqual(new Set(['', 'men']))
  })
})
