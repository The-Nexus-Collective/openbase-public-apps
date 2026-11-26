import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MAX_OPENED, SAVE_DELAY, forgetOpened, noteOpened, openedItems, readOpened, rememberOpened, sealOpened, startOpened, subscribeOpened } from '../../src/recent'
import { testIdentity } from '../identity'

const alice = testIdentity('alice')
const bob = testIdentity('bob')

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { forgetOpened(); vi.useRealTimers() })

it('keeps the last opened item first, once, and at most 100 items', () => {
  expect(rememberOpened(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
  const full = Array.from({ length: MAX_OPENED }, (_, i) => `id-${i}`)
  const next = rememberOpened(full, 'new')
  expect(next).toHaveLength(MAX_OPENED)
  expect(next[0]).toBe('new')
  expect(next).not.toContain(`id-${MAX_OPENED - 1}`)
})

it('seals the list under the person\'s own key: only the ids, readable by them alone', () => {
  const sealed = sealOpened(alice, ['item-1', 'item-2'])
  expect(sealed).not.toContain('item-1')
  expect(JSON.parse(sealed)).toMatchObject({ format: 'xchacha20poly1305-v1' })
  expect(readOpened(alice, sealed)).toEqual(['item-1', 'item-2'])
  expect(() => readOpened(bob, sealed)).toThrow()
  expect(readOpened(alice, null)).toEqual([])
  const full = sealOpened(alice, Array.from({ length: MAX_OPENED }, () => crypto.randomUUID()))
  expect(full.length).toBeLessThan(10000)
})

it('saves once after a pause with the newest list, never blocking the open', async () => {
  const send = vi.fn(async (_sealed: string) => {})
  const heard = vi.fn()
  const stop = subscribeOpened(heard)
  startOpened(['old'], send)
  noteOpened(alice, 'a')
  noteOpened(alice, 'b')
  noteOpened(alice, 'b')
  expect(openedItems()).toEqual(['b', 'a', 'old'])
  expect(heard).toHaveBeenCalledTimes(3)
  expect(send).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(SAVE_DELAY)
  expect(send).toHaveBeenCalledTimes(1)
  expect(readOpened(alice, send.mock.calls[0]![0])).toEqual(['b', 'a', 'old'])
  await vi.advanceTimersByTimeAsync(SAVE_DELAY * 5)
  expect(send).toHaveBeenCalledTimes(1)
  stop()
})

it('sends what is waiting when Vault locks, then forgets the list', () => {
  const send = vi.fn(async (_sealed: string) => {})
  startOpened([], send)
  noteOpened(alice, 'a')
  forgetOpened()
  expect(send).toHaveBeenCalledTimes(1)
  expect(openedItems()).toEqual([])
})

it('ignores a failed save, and never saves a list it could not load', async () => {
  const failing = vi.fn(async (_sealed: string) => { throw new Error('offline') })
  startOpened([], failing)
  noteOpened(alice, 'a')
  await vi.advanceTimersByTimeAsync(SAVE_DELAY)
  expect(failing).toHaveBeenCalledTimes(1)
  expect(openedItems()).toEqual(['a'])
  const send = vi.fn(async (_sealed: string) => {})
  startOpened(null, send)
  noteOpened(alice, 'b')
  await vi.advanceTimersByTimeAsync(SAVE_DELAY)
  expect(openedItems()).toEqual(['b'])
  expect(send).not.toHaveBeenCalled()
})
