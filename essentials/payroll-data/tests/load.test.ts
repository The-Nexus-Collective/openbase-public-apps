import { describe, expect, it, vi } from 'vitest'
import { inPool, monthShows } from '../shared/close'

describe('loading a month (OPEN-237, 6.2)', () => {
  it('reads people a few at a time, keeping their order', async () => {
    let running = 0
    let most = 0
    vi.useFakeTimers()
    const answering = inPool([5, 1, 4, 2, 3, 0, 6, 7, 8, 9], 3, async (n) => {
      running++
      most = Math.max(most, running)
      await new Promise((r) => setTimeout(r, n * 3))
      running--
      return n * 10
    })
    await vi.runAllTimersAsync()
    const answers = await answering
    vi.useRealTimers()
    expect(answers).toEqual([50, 10, 40, 20, 30, 0, 60, 70, 80, 90])
    expect(most).toBe(3)
    expect(await inPool([], 4, async () => 1)).toEqual([])
  })

  it('shows a loading state while the month loads, and "nobody on payroll" only once it answered empty', () => {
    expect(monthShows(undefined, true)).toBe('loading')
    expect(monthShows({ people: [] }, false)).toBe('empty')
    expect(monthShows({ people: [{}] }, true)).toBe('people')
    expect(monthShows(undefined, false)).toBe('empty')
  })
})
