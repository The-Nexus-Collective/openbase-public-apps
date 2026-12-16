import { expect, it, vi } from 'vitest'
import { InlineUnlock, INLINE_UNLOCK_MS } from '../src/inline-unlock'
import { inlineUnlockHash, inlineUnlockId } from '../src/frames/location'
import { memoryArea } from './harness'

const frame = { tabId: 7, frameId: 2, documentId: 'original-frame', url: 'https://example.test/sign-in' }
const menu = 'fixture-original-menu'
const id = 'fixture-popup-return'
function fixture() {
  const storage = memoryArea()
  let now = 100
  let unlocked = false
  let active = { id: 7, windowId: 5 }
  const prepare = vi.fn(async () => true)
  const returnToField = vi.fn(async () => true)
  const popup = vi.fn(async () => {})
  const open = vi.fn(async () => {})
  const deps = { storage, now: () => now, id: () => id, unlocked: async () => unlocked, active: async () => active, prepare, returnToField, popup, open }
  return {
    deps, router: new InlineUnlock(deps), unlocked: () => { unlocked = true },
    switchTab: () => { active = { ...active, id: 8 } }, expire: () => { now += INLINE_UNLOCK_MS },
  }
}

it('opens a scoped popup once, restores the normal toolbar route, and returns only once after unlock', async () => {
  const f = fixture()
  expect(inlineUnlockId(inlineUnlockHash(id))).toBe(id)
  expect(inlineUnlockId('')).toBeNull()
  expect(await f.router.open(frame, menu)).toBe(true)
  expect(f.deps.popup.mock.calls).toEqual([[7, 'popup.html#inline-unlock=fixture-popup-return'], [7, 'popup.html']])
  expect(f.deps.open).toHaveBeenCalledWith(5)
  f.unlocked()
  const restarted = new InlineUnlock(f.deps)
  expect(await Promise.all([restarted.resume(id), restarted.resume(id)])).toEqual([true, false])
  expect(f.deps.returnToField).toHaveBeenCalledExactlyOnceWith(frame, menu)
})

it('does not continue on a different tab, after expiration, or without a successful unlock', async () => {
  for (const change of ['tab', 'time', 'locked'] as const) {
    const f = fixture()
    expect(await f.router.open(frame, menu)).toBe(true)
    if (change !== 'locked') f.unlocked()
    if (change === 'tab') f.switchTab()
    if (change === 'time') f.expire()
    expect(await f.router.resume(id)).toBe(false)
    expect(f.deps.returnToField).not.toHaveBeenCalled()
  }
})

it('does not leave an armed return after the popup fails to open', async () => {
  const f = fixture()
  f.deps.open.mockRejectedValueOnce(new Error('not available'))
  expect(await f.router.open(frame, menu)).toBe(false)
  expect(f.deps.popup).toHaveBeenLastCalledWith(7, 'popup.html')
  f.unlocked()
  expect(await f.router.resume(id)).toBe(false)
  expect(f.deps.returnToField).not.toHaveBeenCalled()
})
