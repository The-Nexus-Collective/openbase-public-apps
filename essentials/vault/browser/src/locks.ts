import type { LockReason, Store } from './store'

export const IDLE_ALARM = 'idle-lock'

export type Alarms = {
  create(name: string, info: { when: number }): Promise<void> | void
  clear(name: string): Promise<boolean> | void
}

export class Locks {
  #changes: Promise<unknown> = Promise.resolve()
  #revision = 0

  constructor(
    private readonly store: Store,
    private readonly alarms: Alarms,
    private readonly onLock: () => void | Promise<void>,
    private readonly now: () => number = Date.now,
  ) {}

  #ordered<T>(change: () => Promise<T>): Promise<T> {
    const next = this.#changes.then(change)
    this.#changes = next.catch(() => undefined)
    return next
  }

  get revision(): number {
    return this.#revision
  }

  async allowsPairing(explicit: boolean): Promise<boolean> {
    return explicit || await this.store.lockReason() !== 'manual'
  }

  commitPairing<T>(revision: number, explicit: boolean, apply: () => Promise<T>): Promise<T | null> {
    return this.#ordered(async () => revision === this.#revision && await this.allowsPairing(explicit) ? apply() : null)
  }

  async #arm(): Promise<void> {
    const { idleMinutes } = await this.store.settings()
    const deadline = this.now() + idleMinutes * 60_000
    await this.store.saveDeadline(deadline)
    await this.alarms.create(IDLE_ALARM, { when: deadline })
  }

  async unlocked(): Promise<void> {
    await this.store.saveLockReason(null)
    await this.#arm()
  }

  // A read enforces the deadline without moving it.
  async isUnlocked(): Promise<boolean> {
    if (await this.expired()) return false
    return Object.keys(await this.store.unlocked()).length > 0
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
    return this.#ordered(async () => {
      const wasUnlocked = Object.keys(await this.store.unlocked()).length > 0
      if (reason === 'manual' || wasUnlocked) await this.store.saveLockReason(reason)
      await this.store.clearUnlocked()
      await this.alarms.clear(IDLE_ALARM)
      await this.onLock()
    })
  }
}
