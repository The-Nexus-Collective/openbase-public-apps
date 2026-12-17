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
  const deps = { panel: vi.fn(async (): Promise<number> => { throw new Error('windows unavailable') }),
    focus: vi.fn(async () => true), present: vi.fn(async () => true), storage, now: () => now, id: () => id, unlocked: async () => unlocked, active: async () => active, prepare, returnToField, popup, open }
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

it('requires a newly opened target when a different workspace was already open', async () => {
  const { deps } = fixture()
  const open = new Set(['first'])
  const router = new InlineUnlock({ ...deps, unlocked: async (targets) => targets?.some((slug) => open.has(slug)) ?? true })
  expect(await router.open(frame, menu, ['other'])).toBe(true)
  expect(await router.resume(id)).toBe(false)
  expect(await router.open(frame, menu, ['other'])).toBe(true)
  open.add('other')
  expect(await router.resume(id)).toBe(true)
  expect(deps.returnToField).toHaveBeenCalledExactlyOnceWith(frame, menu)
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

it('keeps only one dedicated unlock window, even across a worker restart', async () => {
  const f = fixture()
  f.deps.panel.mockResolvedValue(17)
  await Promise.all([f.router.open(frame, menu), f.router.open(frame, menu)])
  const restarted = new InlineUnlock(f.deps)
  expect(await restarted.open(frame, menu)).toBe(true)
  expect(f.deps.panel).toHaveBeenCalledTimes(1)
  expect(f.deps.open).not.toHaveBeenCalled()
  expect(f.deps.popup).not.toHaveBeenCalled()
  await restarted.closed(17)
  f.unlocked()
  expect(await restarted.resume(id)).toBe(false)
  expect(f.deps.returnToField).not.toHaveBeenCalled()
})

it('does not resume a stale window or an invalid field after unlocking', async () => {
  for (const change of ['closed', 'time', 'field', 'other-menu']) {
    const f = fixture()
    f.deps.panel.mockResolvedValue(17)
    if (change === 'field') f.deps.prepare.mockResolvedValue(false)
    expect(await f.router.open(frame, menu)).toBe(true)
    if (change === 'closed') f.deps.present.mockResolvedValue(false)
    if (change === 'time') f.expire()
    if (change === 'other-menu') await f.router.open(frame, 'another-menu-token')
    f.unlocked()
    expect(await f.router.resume(id)).toBe(false)
    expect(f.deps.returnToField).not.toHaveBeenCalled()
  }
})
