import { afterEach, expect, it, vi } from 'vitest'
import { groupedCode, remainingText, secondsRemaining, watchCode } from '../src/popup/code-clock'

afterEach(() => vi.useRealTimers())

it('counts down to the actual rollover and requests a new code once', () => {
  vi.useFakeTimers()
  vi.setSystemTime(57_250)
  const ticks: number[] = []
  const reload = vi.fn()
  const cancel = watchCode(60_000, (expired) => {
    ticks.push(secondsRemaining(60_000))
    if (expired) reload()
  })
  expect(secondsRemaining(60_000)).toBe(3)
  vi.advanceTimersByTime(750)
  expect(ticks).toEqual([2])
  vi.advanceTimersByTime(1000)
  expect(ticks).toEqual([2, 1])
  expect(reload).not.toHaveBeenCalled()
  vi.advanceTimersByTime(30_000)
  expect(ticks).toEqual([2, 1, 0])
  expect(reload).toHaveBeenCalledTimes(1)
  cancel()
})

it('stops ticking when the item view is closed', () => {
  vi.useFakeTimers()
  vi.setSystemTime(57_250)
  const tick = vi.fn()
  const stop = watchCode(60_000, tick)
  stop()
  vi.advanceTimersByTime(10_000)
  expect(tick).not.toHaveBeenCalled()
})

it.each([['001234', '001 234'], ['00123456', '0012 3456']])('groups %s without losing digits', (code, shown) => {
  expect(groupedCode(code)).toBe(shown)
})

it.each(['en', 'de', 'pl', 'nb'] as const)('uses the %s seconds unit', (locale) => {
  expect(remainingText(5, locale)).toBe(new Intl.NumberFormat(locale, { style: 'unit', unit: 'second', unitDisplay: 'short' }).format(5))
})
