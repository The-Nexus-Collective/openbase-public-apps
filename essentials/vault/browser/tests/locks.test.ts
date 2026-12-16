import { freshDraft } from '../src/new-draft'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDLE_ALARM, Locks } from '../src/locks'
import { Store } from '../src/store'
import { fakeAlarms, memoryArea } from './harness'

async function setup(idleMinutes: 1 | 5 | 60 = 5, screenLocked?: () => Promise<boolean>) {
  const store = new Store(memoryArea(), memoryArea())
  await store.saveSettings({ idleMinutes })
  let locked = 0
  let locks: Locks | undefined
  const alarms = fakeAlarms((name) => locks!.alarm(name))
  locks = new Locks(store, alarms, () => { locked++ }, Date.now, screenLocked)
  await store.saveUnlocked('acme', { personId: 'p', publicKey: 'k', secret: 's' })
  await locks.unlocked()
  return { store, locks, alarms, locked: () => locked }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-25T10:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('locks', () => {
  it('requires an explicit pairing action after a manual lock', async () => {
    const { store, locks } = await setup()
    await locks.lock('manual')
    expect(await store.lockReason()).toBe('manual')
    expect(await locks.allowsPairing(false)).toBe(false)
    expect(await locks.allowsPairing(true)).toBe(true)
    const apply = vi.fn(async () => 'allowed')
    expect(await locks.commitPairing(locks.revision, true, apply)).toBe('allowed')
    expect(apply).toHaveBeenCalledOnce()
  })

  it('does not accept an unrelated Mac event after an explicit request, even after worker restart', async () => {
    const { store, alarms, locks } = await setup()
    await locks.lock('idle')
    expect(await locks.allowsPairing(false)).toBe(true)
    await store.pauseAutomaticPairing(true)
    const restarted = new Locks(store, alarms, () => undefined)
    const apply = vi.fn(async () => 'allowed')
    expect(await restarted.allowsPairing(false)).toBe(false)
    expect(await restarted.commitPairing(restarted.revision, false, apply)).toBeNull()
    expect(apply).not.toHaveBeenCalled()
    expect(await restarted.allowsPairing(true)).toBe(true)
    await restarted.unlocked()
    expect(await restarted.allowsPairing(false)).toBe(true)
  })

  it('locks after the idle limit without activity', async () => {
    const { store, locked } = await setup(5)
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1)
    expect(Object.keys(await store.unlocked())).toEqual(['acme'])
    await vi.advanceTimersByTimeAsync(1)
    expect(await store.unlocked()).toEqual({})
    expect(await store.lockReason()).toBe('idle')
    expect(locked()).toBe(1)
  })

  it('checks unlocked state without changing the existing deadline', async () => {
    const { store, locks } = await setup(1)
    const deadline = await store.deadline()
    await vi.advanceTimersByTimeAsync(40_000)
    expect(await locks.isUnlocked()).toBe(true)
    expect(await store.deadline()).toBe(deadline)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await locks.isUnlocked()).toBe(false)
    expect(await store.lockReason()).toBe('idle')
  })

  it('moves the deadline on activity', async () => {
    const { store, locks } = await setup(1)
    await vi.advanceTimersByTimeAsync(50_000)
    expect(await locks.touch()).toBe(true)
    await vi.advanceTimersByTimeAsync(50_000)
    expect(Object.keys(await store.unlocked())).toEqual(['acme'])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await store.unlocked()).toEqual({})
  })

  it('locks on a request after the deadline even when the alarm never ran', async () => {
    const { store, locks, alarms } = await setup(60)
    alarms.clear(IDLE_ALARM)
    vi.setSystemTime(Date.now() + 60 * 60_000)
    expect(await locks.touch()).toBe(false)
    expect(await store.unlocked()).toEqual({})
    expect(await store.lockReason()).toBe('idle')
  })

  it('locks when the screen locks, and only then', async () => {
    const { store, locks, alarms } = await setup()
    await locks.idleState('idle')
    expect(Object.keys(await store.unlocked())).toEqual(['acme'])
    await locks.idleState('locked')
    expect(await store.unlocked()).toEqual({})
    expect(await store.lockReason()).toBe('screen')
    expect(alarms.pending()).toEqual([])
  })

  it('commits only results from the current lock revision', async () => {
    const { locks } = await setup()
    const previous = locks.revision
    await locks.lock('manual')
    const write = vi.fn(async () => 'verified')
    expect(await locks.commitUnlock(previous, write)).toBeNull()
    expect(write).not.toHaveBeenCalled()
    expect(await locks.commitUnlock(locks.revision, write)).toBe('verified')
    expect(write).toHaveBeenCalledOnce()
  })

  it('does not authorize an unlock commit while the screen is locked', async () => {
    const { locks } = await setup(5, async () => true)
    const write = vi.fn(async () => 'verified')
    expect(await locks.commitUnlock(locks.revision, write)).toBeNull()
    expect(await locks.allowsPairing(true)).toBe(false)
    expect(write).not.toHaveBeenCalled()
  })

  it('records a manual lock after clearing the unlocked session', async () => {
    const { store, locks } = await setup()
    await locks.lock('manual')
    expect(await store.unlocked()).toEqual({})
    expect(await store.lockReason()).toBe('manual')
  })

  it('takes a new idle limit from Settings on the next activity', async () => {
    const { store, locks } = await setup(60)
    await store.saveSettings({ idleMinutes: 1 })
    await locks.touch()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await store.unlocked()).toEqual({})
  })
})

it('clears the popup draft on lock and refuses any pending write from that session', async () => {
  const { store, locks } = await setup()
  const draft = { id: 'a'.repeat(32), draft: { ...freshDraft(), title: 'Fixture draft', password: 'synthetic secret' } }
  await locks.withUnlocked(() => store.savePopupDraft(draft))
  expect(await store.popupDraft()).toEqual(draft)
  expect((await store.local.get('popupDraft')).popupDraft).toBeUndefined()
  // The fake secret lives only in the trusted session area, never in the persistent area.
  const locking = locks.lock('manual')
  const late = locks.withUnlocked(() => store.savePopupDraft(draft))
  await expect(late).rejects.toThrow('locked')
  await locking
  expect(await store.popupDraft()).toBeNull()
})

it('clears an unfinished draft when disconnecting a workspace', async () => {
  const { store, locks } = await setup()
  await locks.withUnlocked(() => store.savePopupDraft({ id: 'a'.repeat(32), draft: freshDraft() }))
  await locks.removeWorkspace('acme')
  expect(await store.popupDraft()).toBeNull()
})
