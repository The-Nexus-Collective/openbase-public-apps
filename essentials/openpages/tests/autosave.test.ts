import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAutosave, digestOf } from '../src/canvas/autosave'

function room(start = 'a') {
  const state = { text: start, leads: true, results: [] as boolean[], stores: [] as string[], announced: [] as string[], hold: null as (() => void) | null }
  const saver = createAutosave({
    snapshot: () => ({ digest: digestOf(state.text), bytes: new TextEncoder().encode(state.text) }),
    leads: () => state.leads,
    store: async (bytes) => {
      state.stores.push(new TextDecoder().decode(bytes))
      if (state.hold) await new Promise<void>((ok) => (state.hold = ok))
      return state.results.shift() ?? true
    },
    stored: (digest) => state.announced.push(digest),
    saved: digestOf(start),
  })
  const type = (text: string) => {
    state.text = text
    saver.touched()
  }
  return { state, saver, type }
}

describe('saving by itself', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('saves once, five seconds after the last change', async () => {
    const { state, type } = room()
    type('ab')
    await vi.advanceTimersByTimeAsync(4_000)
    type('abc')
    await vi.advanceTimersByTimeAsync(4_900)
    expect(state.stores).toEqual([])
    await vi.advanceTimersByTimeAsync(200)
    expect(state.stores).toEqual(['abc'])
    expect(state.announced).toEqual([digestOf('abc')])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(state.stores).toEqual(['abc'])
  })

  it('does not wait longer than thirty seconds while someone keeps typing', async () => {
    const { state, type } = room()
    for (let i = 0; i < 40; i++) {
      type(`a${i}`)
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(state.stores[0]).toBe('a29')
    expect(state.stores.length).toBe(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(state.stores.at(-1)).toBe('a39')
  })

  it('leaves saving to the one who leads, and takes over when they are gone', async () => {
    const { state, saver, type } = room()
    state.leads = false
    type('ab')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(state.stores).toEqual([])

    state.leads = true
    saver.recheck()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(state.stores).toEqual(['ab'])
  })

  it('skips a save when what it would store is what the leader already stored', async () => {
    const { state, saver, type } = room()
    state.leads = false
    type('ab')
    expect(saver.learned(digestOf('something older'))).toBe(false)
    expect(saver.learned(digestOf('ab'))).toBe(true)
    expect(saver.learned(digestOf('ab'))).toBe(true)
    state.leads = true
    saver.recheck()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(state.stores).toEqual([])
    type('a')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(state.stores).toEqual(['a'])
  })

  it('tries again, each time later, after a save that failed', async () => {
    const { state, type } = room()
    state.results = [false, false, true]
    type('ab')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(state.stores).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(state.stores).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(3_900)
    expect(state.stores).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(200)
    expect(state.stores).toEqual(['ab', 'ab', 'ab'])
    expect(state.announced).toEqual([digestOf('ab')])
    await vi.advanceTimersByTimeAsync(120_000)
    expect(state.stores).toHaveLength(3)
  })

  it('saves what was typed while a save was under way, and never runs two saves at once', async () => {
    const { state, saver, type } = room()
    state.hold = () => {}
    type('ab')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(state.stores).toEqual(['ab'])
    type('abc')
    await vi.advanceTimersByTimeAsync(30_000)
    void saver.flush()
    expect(state.stores).toEqual(['ab'])
    const release = state.hold
    state.hold = null
    release()
    await vi.advanceTimersByTimeAsync(5_100)
    expect(state.stores).toEqual(['ab', 'abc'])
  })

  it('saves at once when leaving, and stays quiet after it was stopped', async () => {
    const { state, saver, type } = room()
    type('ab')
    await saver.flush()
    expect(state.stores).toEqual(['ab'])
    await saver.flush()
    expect(state.stores).toEqual(['ab'])

    type('abc')
    saver.stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(state.stores).toEqual(['ab'])
  })

  it('saves what it holds when it only ever heard of something else being stored', async () => {
    const { state, saver, type } = room()
    type('ab')
    expect(saver.learned(digestOf('a'))).toBe(true)
    expect(saver.learned(digestOf('zz'))).toBe(false)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(state.stores).toEqual(['ab'])
  })

  it('tells texts apart by their digest', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 20_000; i++) seen.add(digestOf(`{"v":1,"blocks":[{"id":"${i}"}]}`))
    expect(seen.size).toBe(20_000)
    expect(digestOf('ab')).toBe(digestOf('ab'))
    expect(digestOf('ab')).not.toBe(digestOf('ba'))
  })
})
