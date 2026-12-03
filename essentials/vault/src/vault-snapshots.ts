type Revision = { id: string; version: number }
type Result<T> = { kind: 'ready'; value: T | null } | { kind: 'error'; error: unknown }
type Entry<V, T> = { vault: V; pending?: Promise<void>; result?: Result<T> }

// One instance belongs to one mounted, unlocked view. Never persist its rows.
export class VaultSnapshots<V extends Revision, T> {
  private entries = new Map<string, Entry<V, T>>()

  select(vaults: V[]): V[] {
    const next = new Map<string, Entry<V, T>>()
    for (const vault of vaults) {
      const was = this.entries.get(vault.id)
      next.set(vault.id, was?.vault.version === vault.version ? was : { vault })
    }
    const removed = [...this.entries.values()].filter(({ vault }) => !next.has(vault.id)).map(({ vault }) => vault)
    this.entries = next
    return removed
  }

  load(vault: V, read: (current: () => boolean) => Promise<T | null>): Promise<void> {
    const entry = this.entries.get(vault.id)
    if (!entry || entry.vault.version !== vault.version || entry.result?.kind === 'ready') return Promise.resolve()
    const current = () => this.entries.get(vault.id) === entry
    entry.pending ??= Promise.resolve().then(async () => {
      if (!current()) return
      try {
        const value = await read(current)
        if (current()) entry.result = { kind: 'ready', value }
      } catch (error) {
        if (current()) entry.result = { kind: 'error', error }
      } finally {
        entry.pending = undefined
      }
    })
    return entry.pending
  }

  snapshot(): Map<string, { version: number; result: Result<T> }> {
    const view = new Map<string, { version: number; result: Result<T> }>()
    for (const [id, { vault, result }] of this.entries) if (result) view.set(id, { version: vault.version, result })
    return view
  }

  patch(id: string, version: number, patch: (value: T) => T): void {
    const entry = this.entries.get(id)
    if (entry?.vault.version === version && entry.result?.kind === 'ready' && entry.result.value !== null) {
      entry.result = { kind: 'ready', value: patch(entry.result.value) }
    }
  }

  clear(): void { this.entries.clear() }
}
