import { afterEach, expect, it } from 'vitest'
import { VaultSession } from '../../src/crypto/session'
import { Identity } from '../../src/crypto/vault'
import { confirmOwnerPin, readOwnerPins, type PinStore } from '../../src/owner-pins'
import { currentSession, installSession, lockSession, trustedKeys } from '../../src/session-state'
import { testIdentity } from '../identity'

const active = () => true
const memory = (initial: string | null = null) => {
  let blob = initial
  const store: PinStore = {
    get: async () => blob,
    set: async (_slot, value) => { blob = value; return true },
  }
  return { store, blob: () => blob }
}

afterEach(() => lockSession())

it('restores explicitly confirmed keys after unlocking without keeping active Vault keys while locked', async () => {
  const identity = testIdentity('reader')
  const owner = testIdentity('owner')
  const secret = identity.exportSecret()
  try {
    const { store, blob } = memory()
    installSession(new VaultSession(identity, 1000))
    expect(await confirmOwnerPin(identity, trustedKeys(), store, 'owner', owner.publicKey, active)).toBe('saved')
    expect(blob()).not.toContain(owner.publicKey)
    lockSession()
    expect(currentSession()).toBeNull()
    expect(trustedKeys().size).toBe(0)
    expect(identity.locked).toBe(true)

    const reopened = Identity.fromSecret('reader', secret, identity.publicKey)
    const saved = await readOwnerPins(reopened, store)
    installSession(new VaultSession(reopened, 1000), saved)
    expect(trustedKeys().get('owner')).toBe(owner.publicKey)
  } finally { secret.fill(0); identity.lock(); owner.lock() }
})

it('only reads confirmations with the original unlocked identity', async () => {
  const reader = testIdentity('reader'), other = testIdentity('other'), owner = testIdentity('owner')
  try {
    const { store } = memory()
    expect(await confirmOwnerPin(reader, new Map(), store, 'owner', owner.publicKey, active)).toBe('saved')
    await expect(readOwnerPins(other, store)).rejects.toThrow()
    reader.lock()
    await expect(readOwnerPins(reader, store)).rejects.toThrow()
  } finally { reader.lock(); other.lock(); owner.lock() }
})

it('retains the saved key when the verified owner key does not match it', async () => {
  const reader = testIdentity('reader'), owner = testIdentity('owner'), different = testIdentity('different')
  try {
    const { store, blob } = memory()
    expect(await confirmOwnerPin(reader, new Map(), store, 'owner', owner.publicKey, active)).toBe('saved')
    const before = blob()
    const keys = new Map<string, string>()
    expect(await confirmOwnerPin(reader, keys, store, 'owner', different.publicKey, active)).toBe('changed')
    expect(keys.size).toBe(0)
    expect(blob()).toBe(before)
  } finally { reader.lock(); owner.lock(); different.lock() }
})

it('does not save or expose an outstanding confirmation after locking', async () => {
  const reader = testIdentity('reader'), owner = testIdentity('owner')
  try {
    let finish!: (value: string | null) => void
    const { store, blob } = memory()
    const keys = new Map<string, string>()
    const result = confirmOwnerPin(reader, keys, { ...store, get: () => new Promise((resolve) => { finish = resolve }) }, 'owner', owner.publicKey, active)
    reader.lock()
    finish(null)
    expect(await result).toBe('stale')
    expect(keys.size).toBe(0)
    expect(blob()).toBeNull()
  } finally { reader.lock(); owner.lock() }
})

it('keeps confirmations for the active session only if local device writes are unavailable', async () => {
  const reader = testIdentity('reader'), owner = testIdentity('owner')
  try {
    const store: PinStore = { get: async () => null, set: async () => false }
    const pins = new Map<string, string>()
    expect(await confirmOwnerPin(reader, pins, store, 'owner', owner.publicKey, active)).toBe('session')
    expect(pins.get('owner')).toBe(owner.publicKey)
  } finally { reader.lock(); owner.lock() }
})

it('uses separate storage when the same person identifier has a different Vault profile', async () => {
  const first = testIdentity('reader'), second = testIdentity('reader'), owner = testIdentity('owner')
  const slots = new Map<string, string>()
  const store: PinStore = {
    get: async (key) => slots.get(key) ?? null,
    set: async (key, value) => { slots.set(key, value); return true },
  }
  try {
    expect(await confirmOwnerPin(first, new Map(), store, 'owner', owner.publicKey, active)).toBe('saved')
    expect((await readOwnerPins(first, store)).get('owner')).toBe(owner.publicKey)
    expect((await readOwnerPins(second, store)).size).toBe(0)
  } finally { first.lock(); second.lock(); owner.lock() }
})
