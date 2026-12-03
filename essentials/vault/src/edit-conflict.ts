import { OpenBaseError } from '@openbase/app-sdk'
import type { Contents } from './item'

// These fields are controlled outside the editor. Resolving a title or note
// conflict must not undo their latest state, such as a removed passkey.
export function keepCurrentMetadata(draft: Contents, current: Contents): Contents {
  const { title, kind, username, password, url, urlMatch, notes, favorite, type, urls, totp, tags, sections } = draft
  return { ...current, title, kind: current.passkey ? 'login' : kind, username, password, url, urlMatch, notes, favorite, type, urls, totp, tags, sections }
}

type Revision = { id: string; vault: string; keyId: string; version: number }
type VaultRevision = { version: number; keyVersion: number }
type Snapshot<T> = { record: T; damaged?: true }
export type SaveRevisionResult<T, R> =
  | { kind: 'saved'; record: T }
  | { kind: 'conflict'; current: R }
  | { kind: 'unavailable' | 'stale' | 'cancelled' }

export async function saveRevision<T extends Revision, V extends VaultRevision, R extends Snapshot<T>>({
  expected, vault, known, active, refresh, write,
}: {
  expected: T
  vault: V
  known: R | undefined
  active: () => boolean
  refresh: () => Promise<{ vault: V; current: R | undefined } | null>
  write: (expected: T, vault: V) => Promise<T | null>
}): Promise<SaveRevisionResult<T, R>> {
  function compare(current: R | undefined): SaveRevisionResult<T, R> | undefined {
    if (!current || current.damaged || current.record.id !== expected.id || current.record.vault !== expected.vault || current.record.keyId !== expected.keyId) return { kind: 'unavailable' }
    if (current.record.version > expected.version) return { kind: 'conflict', current }
    if (current.record.version < expected.version) return { kind: 'stale' }
    return undefined
  }
  async function attempt(target: V): Promise<SaveRevisionResult<T, R> | null> {
    if (!active()) return { kind: 'cancelled' }
    try {
      const record = await write(expected, target)
      return !active() ? { kind: 'cancelled' } : record ? { kind: 'saved', record } : { kind: 'unavailable' }
    } catch (error) {
      if (!active()) return { kind: 'cancelled' }
      if (!(error instanceof OpenBaseError) || error.status !== 409) throw error
      return null
    }
  }

  if (!active()) return { kind: 'cancelled' }
  const knownResult = compare(known)
  if (knownResult) return knownResult
  const initial = await attempt(vault)
  if (initial) return initial
  let fresh = await refresh()
  if (!active()) return { kind: 'cancelled' }
  if (!fresh) return { kind: 'stale' }
  const latest = compare(fresh.current)
  if (latest) return latest

  // A different item can advance the parent vault without changing this item's
  // revision. Retry once with the fresh vault, never with an unreviewed item.
  if (fresh.vault.version === vault.version && fresh.vault.keyVersion === vault.keyVersion) return { kind: 'stale' }
  const retried = await attempt(fresh.vault)
  if (retried) return retried
  fresh = await refresh()
  if (!active()) return { kind: 'cancelled' }
  return (fresh && compare(fresh.current)) || { kind: 'stale' }
}
