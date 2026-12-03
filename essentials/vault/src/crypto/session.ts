import { Identity, VaultCryptoError, VaultKey } from './vault'

interface TimerHost {
  now(): number
  setTimer(fn: () => void, milliseconds: number): ReturnType<typeof setTimeout>
  clearTimer(handle: ReturnType<typeof setTimeout>): void
}
const INCONSISTENT = 'Vault key metadata is inconsistent'
const MAX_IDLE = 4 * 60 * 60_000
const validIdle = (idleMs: number) => Number.isSafeInteger(idleMs) && idleMs >= 1000 && idleMs <= MAX_IDLE
const defaultHost: TimerHost = {
  now: () => performance.now(),
  setTimer: (fn, milliseconds) => setTimeout(fn, milliseconds),
  clearTimer: (handle) => clearTimeout(handle),
}

/**
 * Owns unlocked keys for one client session. UI integration must call lock() on
 * logout/backgrounding and touch() only on actual user interaction. All crypto
 * operations must acquire their handles via this session; do not cache them.
 * JavaScript strings, shell copies and clipboard contents cannot be wiped here.
 */
export class VaultSession {
  #identity: Identity | null
  #keys = new Map<string, Map<number, VaultKey>>()
  #highest = new Map<string, number>()
  #deadline: number
  #timer: ReturnType<typeof setTimeout> | undefined
  #host: TimerHost
  #idleMs: number
  #onLock?: () => void

  constructor(identity: Identity, idleMs = 5 * 60_000, host: TimerHost = defaultHost, onLock?: () => void) {
    if (identity.locked || !validIdle(idleMs)) {
      throw new VaultCryptoError('Invalid session')
    }
    this.#onLock = onLock
    this.#identity = identity
    this.#host = host
    this.#idleMs = idleMs
    this.#deadline = host.now() + idleMs
    this.#schedule()
  }
  #schedule(): void {
    if (this.#timer !== undefined) this.#host.clearTimer(this.#timer)
    this.#timer = this.#host.setTimer(() => {
      this.#timer = undefined
      if (this.#host.now() >= this.#deadline) this.lock()
      else this.#schedule()
    }, Math.max(1, this.#deadline - this.#host.now()))
  }
  #assertUnlocked(): Identity {
    if (this.#host.now() >= this.#deadline || this.#identity?.locked) this.lock()
    if (!this.#identity) throw new VaultCryptoError('Vault is locked')
    return this.#identity
  }
  get locked(): boolean {
    if (this.#host.now() >= this.#deadline || this.#identity?.locked) this.lock()
    return this.#identity === null
  }
  touch(): void {
    this.#assertUnlocked()
    this.#deadline = this.#host.now() + this.#idleMs
    this.#schedule()
  }
  setIdle(idleMs: number): void {
    if (!validIdle(idleMs)) throw new VaultCryptoError('Invalid session')
    this.#assertUnlocked()
    this.#idleMs = idleMs
    this.touch()
  }
  identity(): Identity { return this.#assertUnlocked() }
  observe(vaultId: string, keyVersion: number, pendingKeyVersion?: number | null): void {
    this.#assertUnlocked()
    if (keyVersion < (this.#highest.get(vaultId) ?? 0) || (pendingKeyVersion && pendingKeyVersion !== keyVersion + 1)) throw new VaultCryptoError(INCONSISTENT)
    this.#highest.set(vaultId, keyVersion)
    const versions = this.#keys.get(vaultId)
    if (!versions) return
    // A confirmed newer current version retires all earlier keys. Pending
    // keys may still be needed while rotating and are not retired here.
    for (const [version, key] of versions) {
      if (version < keyVersion) { key.lock(); versions.delete(version) }
    }
  }
  check(key: VaultKey): void {
    this.#assertUnlocked()
    if (key.keyVersion < (this.#highest.get(key.vaultId) ?? 0)) throw new VaultCryptoError(INCONSISTENT)
    const held = this.#keys.get(key.vaultId)?.get(key.keyVersion)
    if (held && held !== key && !held.locked && !held.equals(key)) throw new VaultCryptoError(INCONSISTENT)
  }
  attach(key: VaultKey): void {
    try {
      this.check(key)
      if (key.locked) throw new VaultCryptoError('Vault is locked')
      const versions = this.#keys.get(key.vaultId) ?? new Map<number, VaultKey>()
      const previous = versions.get(key.keyVersion)
      if (previous && previous !== key) previous.lock()
      versions.set(key.keyVersion, key)
      this.#keys.set(key.vaultId, versions)
    } catch (error) {
      key.lock()
      throw error
    }
  }
  vault(vaultId: string, keyVersion: number): VaultKey {
    this.#assertUnlocked()
    const key = this.#keys.get(vaultId)?.get(keyVersion)
    if (!key || key.locked) throw new VaultCryptoError('Vault is locked')
    return key
  }
  retain(vaultId: string, keyVersions: number[]): void {
    const versions = this.#keys.get(vaultId)
    if (!versions) return
    for (const [version, key] of versions) if (!keyVersions.includes(version)) { key.lock(); versions.delete(version) }
  }
  revoke(vaultId: string): void {
    this.#keys.get(vaultId)?.forEach((key) => key.lock())
    this.#keys.delete(vaultId)
  }
  lock(): void {
    const wasUnlocked = this.#identity !== null
    if (this.#timer !== undefined) this.#host.clearTimer(this.#timer)
    this.#timer = undefined
    for (const versions of this.#keys.values()) versions.forEach((key) => key.lock())
    this.#keys.clear()
    this.#identity?.lock()
    this.#identity = null
    if (wasUnlocked) this.#onLock?.()
  }
  toJSON(): never { throw new VaultCryptoError('An unlocked session cannot be serialized') }
}
