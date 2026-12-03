import { batches } from './batches'
import type { ItemContext, VaultKey } from './crypto/vault'
import type { Contents } from './item'
import { removedTags, renamedTags, under } from './search'

type RetagApi = { action<O>(name: string, input?: unknown): Promise<O> }
type HeldVault = { id: string; version: number; keyId: string; keyVersion: number; owner: string; editors?: string[] | null; rotationRequired?: boolean | null; pendingKeyVersion?: number | null }
type HeldItem = { id: string; keyId: string; version: number; keyVersion: number }
export type RetagRow = { vault: HeldVault; record: HeldItem; content: Contents; damaged?: true }
export type TagChange = { kind: 'rename'; from: string; to: string } | { kind: 'delete'; tag: string }
export type RetagResult = { changed: number; skipped: string[]; failed: string }

const named = (change: TagChange) => (change.kind === 'rename' ? change.from : change.tag)
export const retagged = (tags: string[], change: TagChange) => (change.kind === 'rename' ? renamedTags(tags, change.from, change.to) : removedTags(tags, change.tag))
export const affected = <R extends RetagRow>(rows: Iterable<R>, change: TagChange): R[] => [...rows].filter((row) => !row.damaged && row.content.tags.some((tag) => under(tag, named(change))))

export async function retag(options: {
  api: RetagApi
  rows: Iterable<RetagRow>
  change: TagChange
  me: string
  key: (vault: HeldVault) => VaultKey
  seal: (key: VaultKey, content: Contents, context: ItemContext) => string
  message?: (error: unknown) => string
  onProgress: (done: number, total: number) => void
}): Promise<RetagResult> {
  const { api, change, me, key, seal, onProgress } = options
  const todo = affected(options.rows, change).filter((row) => JSON.stringify(retagged(row.content.tags, change)) !== JSON.stringify(row.content.tags))
  const result: RetagResult = { changed: 0, skipped: [], failed: '' }
  const byVault = new Map<string, RetagRow[]>()
  for (const row of todo) byVault.set(row.vault.id, [...(byVault.get(row.vault.id) ?? []), row])
  let done = 0
  for (const rows of byVault.values()) {
    const vault = rows[0]!.vault
    const editable = (vault.owner === me || !!vault.editors?.includes(me)) && !vault.rotationRequired && !vault.pendingKeyVersion
    if (!editable) {
      result.skipped.push(...rows.map((row) => row.content.title))
      done += rows.length
      onProgress(done, todo.length)
      continue
    }
    const sealed = function* () {
      for (const { record, content } of rows) {
        const next = { ...content, tags: retagged(content.tags, change) }
        yield { id: record.id, keyId: record.keyId, expectedItemVersion: record.version, payload: seal(key(vault), next, { vaultId: vault.keyId, itemId: record.keyId, keyVersion: vault.keyVersion, revision: record.version + 1 }) }
      }
    }
    let version = vault.version
    try {
      for (const chunk of batches(sealed())) {
        const { results } = await api.action<{ results: Array<{ id: string; version: number }> }>('updateItems', { vault: vault.id, expectedVersion: version, keyVersion: vault.keyVersion, items: chunk })
        version = results[0]!.version
        result.changed += chunk.length
        done += chunk.length
        onProgress(done, todo.length)
      }
    } catch (e) {
      result.failed = options.message ? options.message(e) : e instanceof Error ? e.message : String(e)
    }
  }
  return result
}
