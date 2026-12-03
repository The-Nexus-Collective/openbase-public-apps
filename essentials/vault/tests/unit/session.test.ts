import { afterEach, expect, it, vi } from 'vitest'
import { VaultKey } from '../../src/crypto/vault'
import { VaultSession } from '../../src/crypto/session'
import { testIdentity } from '../identity'
const sessions: VaultSession[] = []
afterEach(() => { sessions.forEach((session) => session.lock()); vi.useRealTimers() })
async function setup(fakeTimers = false) {
  const identity = testIdentity('alice')
  const key = await VaultKey.create('shared')
  if (fakeTimers) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const session = new VaultSession(identity, 1000)
  sessions.push(session)
  session.attach(key)
  return { session, identity, key }
}
it('expires the identity and all vault keys on the idle deadline', async () => {
  const { session, identity, key } = await setup(true)
  vi.advanceTimersByTime(1000)
  expect(session.locked).toBe(true)
  expect(identity.locked).toBe(true)
  expect(key.locked).toBe(true)
  expect(() => session.vault('shared', 1)).toThrow(/locked/)
})
it('extends the deadline only through explicit activity', async () => {
  const { session } = await setup(true)
  vi.advanceTimersByTime(800)
  session.touch()
  vi.advanceTimersByTime(800)
  expect(session.locked).toBe(false)
  vi.advanceTimersByTime(200)
  expect(session.locked).toBe(true)
  expect(() => session.touch()).toThrow(/locked/)
})
it('takes a new idle limit while unlocked and counts it from that moment', async () => {
  const { session } = await setup(true)
  vi.advanceTimersByTime(900)
  session.setIdle(4 * 60 * 60_000)
  vi.advanceTimersByTime(4 * 60 * 60_000 - 1)
  expect(session.locked).toBe(false)
  session.setIdle(1000)
  vi.advanceTimersByTime(1000)
  expect(session.locked).toBe(true)
})
it('allows idle limits from one second to four hours, as Vault for Mac offers', async () => {
  const { session, identity } = await setup()
  expect(() => session.setIdle(999)).toThrow(/Invalid session/)
  expect(() => session.setIdle(4 * 60 * 60_000 + 1)).toThrow(/Invalid session/)
  expect(() => session.setIdle(1.5)).toThrow(/Invalid session/)
  expect(() => new VaultSession(identity, 4 * 60 * 60_000 + 1)).toThrow(/Invalid session/)
  const longest = new VaultSession(identity, 4 * 60 * 60_000)
  sessions.push(longest)
  expect(longest.locked).toBe(false)
})
it('checks the deadline even when timers were suspended', async () => {
  const identity = testIdentity('alice')
  let now = 0
  const session = new VaultSession(identity, 1000, {
    now: () => now, setTimer: () => 0 as never, clearTimer: () => {},
  })
  sessions.push(session)
  now = 1500
  expect(() => session.identity()).toThrow(/locked/)
  expect(identity.locked).toBe(true)
})
it('holds the current and pending key of a vault during a rotation', async () => {
  const { session, key } = await setup()
  const pending = await VaultKey.create('shared', 2)
  session.attach(pending)
  expect(session.vault('shared', 1)).toBe(key)
  expect(session.vault('shared', 2)).toBe(pending)
  expect(() => session.vault('shared', 3)).toThrow(/locked/)
})
it('refuses a different key for a version it already holds', async () => {
  const { session, key } = await setup()
  const other = await VaultKey.create('shared')
  expect(() => session.attach(other)).toThrow(/inconsistent/)
  expect(other.locked).toBe(true)
  expect(session.vault('shared', 1)).toBe(key)
})
it('takes the same key again when a grant is reopened', async () => {
  const { session, identity, key } = await setup()
  const context = { vaultId: 'shared', keyVersion: 1, recipientId: 'alice' }
  const copy = identity.accept(identity.grant(key, identity.publicKey, context), identity.publicKey, context)
  session.attach(copy)
  expect(key.locked).toBe(true)
  expect(session.vault('shared', 1)).toBe(copy)
})
it('refuses a vault whose key version went back', async () => {
  const { session } = await setup()
  session.observe('shared', 2)
  session.observe('shared', 3)
  expect(() => session.observe('shared', 2)).toThrow(/inconsistent/)
  session.revoke('shared')
  expect(() => session.observe('shared', 1)).toThrow(/inconsistent/)
  session.observe('shared', 3)
})
it('refuses a pending key version that is not the next one', async () => {
  const { session } = await setup()
  session.observe('shared', 2, 3)
  expect(() => session.observe('shared', 2, 2)).toThrow(/inconsistent/)
  expect(() => session.observe('shared', 2, 1)).toThrow(/inconsistent/)
  expect(() => session.observe('shared', 2, 4)).toThrow(/inconsistent/)
})
it('retains only the listed versions after a rotation finishes', async () => {
  const { session, key } = await setup()
  const rotated = await VaultKey.create('shared', 2)
  session.attach(rotated)
  session.retain('shared', [2])
  expect(key.locked).toBe(true)
  expect(() => session.vault('shared', 1)).toThrow(/locked/)
  expect(session.vault('shared', 2)).toBe(rotated)
})
it('revokes every key version of one vault', async () => {
  const { session, key } = await setup()
  const rotated = await VaultKey.create('shared', 2)
  session.attach(rotated)
  session.revoke('shared')
  expect(key.locked && rotated.locked).toBe(true)
  expect(session.locked).toBe(false)
  expect(() => session.vault('shared', 2)).toThrow(/locked/)
})
it('lock wipes every key version', async () => {
  const { session, key } = await setup()
  const rotated = await VaultKey.create('shared', 2)
  session.attach(rotated)
  session.lock()
  expect(key.locked && rotated.locked).toBe(true)
})
it('locks incoming keys if the session has already ended', async () => {
  const { session } = await setup()
  session.lock()
  const key = await VaultKey.create('another')
  expect(() => session.attach(key)).toThrow(/locked/)
  expect(key.locked).toBe(true)
})

it('retires the old key as soon as a resumed rotation reports a newer current version', async () => {
  const identity = testIdentity('alice')
  const session = new VaultSession(identity)
  const old = await VaultKey.create('rotation-resume', 1)
  const pending = await VaultKey.create('rotation-resume', 2)
  const other = await VaultKey.create('unrelated', 1)
  try {
    session.observe('rotation-resume', 1, 2)
    session.attach(old); session.attach(pending); session.attach(other)
    expect(old.locked).toBe(false)
    expect(session.vault('rotation-resume', 2)).toBe(pending)

    session.observe('rotation-resume', 2)
    expect(old.locked).toBe(true)
    expect(session.vault('rotation-resume', 2)).toBe(pending)
    expect(session.vault('unrelated', 1)).toBe(other)
    expect(session.locked).toBe(false)
    expect(() => session.vault('rotation-resume', 1)).toThrow()
    expect(() => session.observe('rotation-resume', 1, 2)).toThrow(/inconsistent/)
    const stale = await VaultKey.create('rotation-resume', 1)
    expect(() => session.attach(stale)).toThrow(/inconsistent/)
    expect(stale.locked).toBe(true)
  } finally { session.lock() }
})
