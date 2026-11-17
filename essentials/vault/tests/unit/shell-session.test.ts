import { afterEach, beforeAll, expect, it } from 'vitest'
import type { ShellContext } from '@openbase/app-sdk/ui'
import { Identity, VaultKey, type LockedProfile } from '../../src/crypto/vault'
import { VaultSession } from '../../src/crypto/session'
import { currentSession, installSession, lockSession, sessionGeneration, shellChanged, subscribeSession } from '../../src/session-state'
const password = new TextEncoder().encode('shell lifecycle test password')
let profile: LockedProfile
const context = { locale: 'en', theme: 'light', user: { id: 'alice', role: 'member' }, env: 'live', secureInput: true, foreground: true } as ShellContext
beforeAll(async () => { const created = await Identity.create('alice', password); profile = created.profile; created.identity.lock() })
afterEach(lockSession)
async function unlocked() {
  shellChanged(context)
  const identity = await Identity.unlock(profile, 'alice', password)
  const key = await VaultKey.create('shared')
  const session = new VaultSession(identity, 1000, undefined, lockSession)
  session.attach(key); installSession(session)
  return { session, identity, key }
}
it.each([
  { ...context, foreground: false },
  { ...context, secureInput: undefined },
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
it('keeps an unlocked session for foreground updates of the same user', async () => {
  const { session } = await unlocked()
  shellChanged(context)
  expect(currentSession()).toBe(session)
})
