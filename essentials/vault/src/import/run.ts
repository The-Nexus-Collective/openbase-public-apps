import { batches } from '../batches'
import type { VaultKey } from '../crypto/vault'
import type { Contents } from '../item'
import type { ParsedItem, ParsedVault } from './onepux'

type ImportApi = { action<O>(name: string, input?: unknown): Promise<O> }
type ImportResult = { results: Array<{ id: string; version: number }> }

export function defaultTargets(sources: Pick<ParsedVault, 'name' | 'personal'>[], targets: Array<{ id: string; name: string; personal: boolean }>): string[] {
  const personal = targets.find((t) => t.personal)?.id
  const first = sources.findIndex((s) => s.personal)
  return sources.map((s, i) => (i === first && personal) || targets.find((t) => t.name === s.name)?.id || 'new')
}

export async function importVaultItems(options: {
  api: ImportApi
  vault: { id: string; version: number; keyVersion: number }
  key: () => VaultKey
  items: ParsedItem[]
  existing: Set<string>
  seal: (key: VaultKey, content: Contents, keyId: string) => string
  onProgress: (done: number, total: number) => void
}): Promise<{ imported: number; alreadyThere: number; version: number }> {
  const { api, vault, key, seal, onProgress } = options
  const todo = options.items.map((item) => ({ keyId: key().deriveId(item.source), content: item.content })).filter(({ keyId }) => !options.existing.has(keyId))
  const sealed = function* () { for (const { keyId, content } of todo) yield { keyId, payload: seal(key(), content, keyId) } }
  let version = vault.version, imported = 0
  for (const chunk of batches(sealed())) {
    // Batching may have sealed the next row while the previous write was in
    // flight. Check the current session again before dispatching any batch.
    if (key().locked) throw new Error('Vault is locked')
    const { results } = await api.action<ImportResult>('importItems', { vault: vault.id, expectedVersion: version, keyVersion: vault.keyVersion, items: chunk })
    version = results[0]!.version
    imported += chunk.length
    onProgress(imported, todo.length)
  }
  return { imported, alreadyThere: options.items.length - todo.length, version }
}
