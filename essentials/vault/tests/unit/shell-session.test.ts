import { afterEach, expect, it } from 'vitest'
import type { ShellContext } from '@openbase/app-sdk/ui'
import { VaultKey } from '../../src/crypto/vault'
import { VaultSession } from '../../src/crypto/session'
import { currentSession, installSession, lockReason, lockSession, sessionGeneration, shellChanged, subscribeSession, trustedKeys } from '../../src/session-state'
import { testIdentity } from '../identity'
const context = { locale: 'en', theme: 'light', user: { id: 'alice', role: 'member' }, env: 'live', secureInput: true, foreground: true } as ShellContext
afterEach(lockSession)
async function unlocked() {
  shellChanged(context)
  const identity = testIdentity('alice')
  const key = await VaultKey.create('shared')
  const session = new VaultSession(identity, 1000, undefined, lockSession)
  session.attach(key); installSession(session)
  return { session, identity, key }
}
it.each([
  { ...context, foreground: false },
  { ...context, secureInput: undefined },
  { ...context, env: 'preview' },
  { ...context, user: null },
  { ...context, user: { id: 'bob', role: 'member' } },
] as ShellContext[])('destroys all keys when shell capability or identity changes: %j', async (next) => {
  const { session, identity, key } = await unlocked()
  const before = sessionGeneration()
  let notices = 0
  const unsubscribe = subscribeSession(() => notices++)
  shellChanged(next)
  unsubscribe()
  expect(currentSession()).toBeNull()
  expect(session.locked && identity.locked && key.locked).toBe(true)
  expect(sessionGeneration()).toBeGreaterThan(before)
  expect(notices).toBe(1)
})
it('invalidates an in-progress setup generation on tab switch even with no unlocked keys', () => {
  shellChanged(context)
  expect(currentSession()).toBeNull()
  const setupGeneration = sessionGeneration()
  shellChanged({ ...context, foreground: false })
  expect(sessionGeneration()).toBeGreaterThan(setupGeneration)
  shellChanged(context)
  expect(sessionGeneration()).not.toBe(setupGeneration)
  expect(currentSession()).toBeNull()
})
it('keeps an unlocked session for foreground updates of the same user', async () => {
  const { session } = await unlocked()
  shellChanged(context)
  expect(currentSession()).toBe(session)
})
it('remembers why it locked until the next unlock, and a manual lock gives no reason', async () => {
  const { session } = await unlocked()
  lockSession()
  expect(lockReason()).toBeNull()
  await unlocked()
  shellChanged({ ...context, foreground: false })
  expect(lockReason()).toBe('away')
  shellChanged({ ...context, foreground: false })
  lockSession()
  expect(lockReason()).toBe('away')
  const identity = testIdentity('alice')
  const idle = new VaultSession(identity, 1000, undefined, () => lockSession('idle'))
  installSession(idle)
  expect(lockReason()).toBeNull()
  idle.lock()
  expect(currentSession()).toBeNull()
  expect(lockReason()).toBe('idle')
  expect(session.locked).toBe(true)
})
it('shows no lock notice to the next person after the signed-in person changes', async () => {
  await unlocked()
  shellChanged({ ...context, user: { id: 'bob', role: 'member' } } as ShellContext)
  expect(currentSession()).toBeNull()
  expect(lockReason()).toBeNull()
  shellChanged(context)
})
it('clears in-memory owner keys on lock or a fresh session without saved pins', async () => {
  await unlocked()
  trustedKeys().set('bob', 'key')
  lockSession()
  expect(trustedKeys().size).toBe(0)
  await unlocked()
  trustedKeys().set('bob', 'key')
  await unlocked()
  expect(trustedKeys().has('bob')).toBe(false)
})
