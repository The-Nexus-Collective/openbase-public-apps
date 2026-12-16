import type { LockReason, Store } from './store'

export const IDLE_ALARM = 'idle-lock'

export type Alarms = {
  create(name: string, info: { when: number }): Promise<void> | void
  clear(name: string): Promise<boolean> | void
}

export class Locks {
  #changes: Promise<unknown> = Promise.resolve()
  #revision = 0
  #pendingLocks = 0

  constructor(
    private readonly store: Store,
    private readonly alarms: Alarms,
    private readonly onLock: () => void | Promise<void>,
    private readonly now: () => number = Date.now,
    private readonly screenLocked: () => Promise<boolean> = async () => false,
  ) {}

  #ordered<T>(change: () => Promise<T>): Promise<T> {
    const next = this.#changes.then(change)
    this.#changes = next.catch(() => undefined)
    return next
  }

  get revision(): number {
    return this.#revision
  }

  async #pairingPermitted(explicit: boolean): Promise<boolean> {
    return explicit || (await this.store.lockReason() !== 'manual' && !(await this.store.automaticPairingPaused()))
  }

  async #screenBlocked(): Promise<boolean> {
    return this.screenLocked().catch(() => true)
  }

  async allowsPairing(explicit: boolean): Promise<boolean> {
    return !(await this.#screenBlocked()) && await this.#pairingPermitted(explicit)
  }

  commitUnlock<T>(revision: number, apply: () => Promise<T>, permitted: () => Promise<boolean> = async () => true): Promise<T | null> {
    return this.#ordered(async () => {
      if (revision !== this.#revision || this.#pendingLocks > 0) return null
      if (!(await permitted()) || await this.#screenBlocked() || revision !== this.#revision) return null
      const result = await apply()
      if (revision !== this.#revision) return null // A newer lock is already queued.
      if (await this.#screenBlocked()) {
        // Queue the lock without waiting on the current commit.
        void this.lock('screen').catch(() => undefined)
        return null
      }
      return revision === this.#revision ? result : null
    })
  }

  // Draft work is ordered with lock/unlock commits. A queued lock
  // invalidates pending writes before any future session can read them.
  async withUnlocked<T>(apply: () => Promise<T>): Promise<T> {
    const revision = this.#revision
    const result = await this.commitUnlock(revision, async () => ({ value: await apply() }), async () => {
      const [deadline, unlocked] = await Promise.all([this.store.deadline(), this.store.unlocked()])
      return deadline !== null && this.now() < deadline && Object.keys(unlocked).length > 0
    })
    if (!result) throw new Error('locked')
    return result.value
  }

  removeWorkspace(slug: string): Promise<void> {
    this.#revision++
    return this.#ordered(() => this.store.removeWorkspace(slug))
  }

  replaceWorkspace(slug: string, persist: () => Promise<void>): Promise<void> {
    this.#revision++
    return this.#ordered(async () => {
      await this.store.clearWorkspaceSession(slug)
      await persist()
    })
  }

  commitPairing<T>(revision: number, explicit: boolean, apply: () => Promise<T>): Promise<T | null> {
    return this.commitUnlock(revision, apply, () => this.#pairingPermitted(explicit))
  }

  async #arm(): Promise<void> {
    const { idleMinutes } = await this.store.settings()
    const deadline = this.now() + idleMinutes * 60_000
    await this.store.saveDeadline(deadline)
    await this.alarms.create(IDLE_ALARM, { when: deadline })
  }

  async unlocked(): Promise<void> {
    await this.store.saveLockReason(null)
    await this.store.pauseAutomaticPairing(false)
    await this.#arm()
  }

  // A read enforces the deadline without moving it.
  async isUnlocked(): Promise<boolean> {
    if (this.#pendingLocks || await this.expired()) return false
    const unlocked = await this.store.unlocked()
    return !this.#pendingLocks && Object.keys(unlocked).length > 0
  }

  async touch(): Promise<boolean> {
    if (!(await this.isUnlocked())) return false
    await this.#arm()
    return true
  }

  async expired(): Promise<boolean> {
    const deadline = await this.store.deadline()
    if (deadline === null || this.now() < deadline) return false
    await this.lock('idle')
    return true
  }

  async alarm(name: string): Promise<void> {
    if (name !== IDLE_ALARM) return
    if (await this.expired()) return
    const deadline = await this.store.deadline()
    if (deadline !== null) await this.alarms.create(IDLE_ALARM, { when: deadline })
  }

  async idleState(state: string): Promise<void> {
    if (state === 'locked') await this.lock('screen')
  }

  lock(reason: LockReason): Promise<void> {
    this.#revision++
    this.#pendingLocks++
    return this.#ordered(async () => {
      const wasUnlocked = Object.keys(await this.store.unlocked()).length > 0
      if (reason === 'manual' || wasUnlocked || (reason === 'screen' && await this.store.lockReason() !== 'manual')) {
        await this.store.saveLockReason(reason)
      }
      await this.store.clearUnlocked()
      await this.alarms.clear(IDLE_ALARM)
      await this.onLock()
    }).finally(() => { this.#pendingLocks-- })
  }
}
