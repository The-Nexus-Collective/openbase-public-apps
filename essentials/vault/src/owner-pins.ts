import { base64urlnopad } from '@scure/base'
import type { Ciphertext, Identity } from './crypto/vault'
import { decode } from './sealing'

const slot = (identity: Identity) => `vault-pins-v1.${identity.publicKey}`
const PURPOSE = 'confirmed-owner-keys-v1'

export type PinStore = {
  get: (key: string) => Promise<string | null>
  set: (key: string, value: string) => Promise<boolean>
}

const publicKey = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length !== 43) return false
  try { return base64urlnopad.decode(value).length === 32 } catch { return false }
}

export async function readOwnerPins(identity: Identity, store: PinStore): Promise<Map<string, string>> {
  const blob = await store.get(slot(identity))
  if (blob === null) return new Map()
  const entries = decode<unknown>(identity.openOwn(JSON.parse(blob) as Ciphertext, PURPOSE))
  if (!Array.isArray(entries)) throw new Error('Invalid Vault owner pins')
  const pins = new Map<string, string>()
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) throw new Error('Invalid Vault owner pin')
    const [person, key] = entry
    if (typeof person !== 'string' || !person || person.length > 200 || !publicKey(key) || pins.has(person)) throw new Error('Invalid Vault owner pin')
    pins.set(person, key)
  }
  return pins
}

type Confirmation = 'saved' | 'session' | 'changed' | 'unavailable' | 'stale'

/** Called only after the person checks the fingerprint shown for this vault. */
export async function confirmOwnerPin(
  identity: Identity, pins: Map<string, string>, store: PinStore | null,
  person: string, key: string, current: () => boolean,
): Promise<Confirmation> {
  const valid = () => current() && !identity.locked
  if (!valid()) return 'stale'
  if (!person || person.length > 200 || !publicKey(key)) return 'unavailable'
  const inMemory = pins.get(person)
  if (inMemory && inMemory !== key) return 'changed'
  let saved = false
  if (store) {
    let stored: Map<string, string>
    try { stored = await readOwnerPins(identity, store) } catch { return valid() ? 'unavailable' : 'stale' }
    if (!valid()) return 'stale'
    const previous = stored.get(person)
    if (previous && previous !== key) return 'changed'
    if (previous) saved = true
    else {
      stored.set(person, key)
      const plaintext = new TextEncoder().encode(JSON.stringify([...stored]))
      let sealed: string
      try { sealed = JSON.stringify(identity.sealOwn(plaintext, PURPOSE)) }
      catch { return 'unavailable' }
      finally { plaintext.fill(0) }
      try { saved = await store.set(slot(identity), sealed) } catch { saved = false }
    }
  }
  if (!valid()) return 'stale'
  pins.set(person, key)
  return saved ? 'saved' : 'session'
}
