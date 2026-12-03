import { batches } from '../batches'
import type { VaultKey } from '../crypto/vault'
import type { Contents } from '../item'
import type { ParsedItem, ParsedVault } from './onepux'

type ImportApi = { action<O>(name: string, input?: unknown): Promise<O> }
type ImportResult = { results: Array<{ id: string; version: number }>; inTrash?: number }

export function defaultTargets(sources: Pick<ParsedVault, 'personal' | 'shared'>[], targets: Array<{ id: string; personal: boolean }>): string[] {
  const personal = targets.find((t) => t.personal)?.id
  const first = sources.findIndex((s) => s.personal && !s.shared)
  // Never infer an existing shared destination from the name of an export.
  return sources.map((_source, i) => i === first ? personal ?? '' : '')
}

export const canImportInto = (vault: { owner: string; editors?: string[] | null; rotationRequired: boolean }, person: string): boolean =>
  !vault.rotationRequired && (vault.owner === person || (vault.editors?.includes(person) ?? false))

/** Reuse the same encrypted creation request after an ambiguous response. */
export function retryDestination<Input>(
  prepare: () => Promise<Input>,
  create: (input: Input) => Promise<string>,
  active: () => boolean,
): () => Promise<string> {
  let request: Promise<Input> | undefined
  let destination: string | undefined
  return async () => {
    if (!active()) throw new Error('Vault is locked')
    request ??= prepare().catch((e) => { request = undefined; throw e })
    const input = await request
    if (!active()) throw new Error('Vault is locked')
    return destination ??= await create(input)
  }
}

export async function importVaultItems(options: {
  api: ImportApi
  vault: { id: string; version: number; keyVersion: number }
  key: () => VaultKey
  items: ParsedItem[]
  existing: Set<string>
  seal: (key: VaultKey, content: Contents, keyId: string) => string
  onProgress: (done: number, total: number) => void
}): Promise<{ imported: number; alreadyThere: number; inTrash: number; version: number }> {
  const { api, vault, key, seal, onProgress } = options
  const seen = new Set(options.existing)
  const todo = options.items.flatMap((item) => {
    const keyId = key().deriveId(item.source)
    if (seen.has(keyId)) return []
    seen.add(keyId)
    return [{ keyId, content: item.content }]
  })
  const sealed = function* () { for (const { keyId, content } of todo) yield { keyId, payload: seal(key(), content, keyId) } }
  let version = vault.version, imported = 0, inTrash = 0, processed = 0
  for (const chunk of batches(sealed())) {
    // Batching may have sealed the next row while the previous write was in
    // flight. Check the current session again before dispatching any batch.
    if (key().locked) throw new Error('Vault is locked')
    const { results, inTrash: skipped = 0 } = await api.action<ImportResult>('importItems', { vault: vault.id, expectedVersion: version, keyVersion: vault.keyVersion, items: chunk })
    version = results[0]!.version
    imported += results.length - 1
    inTrash += skipped
    processed += chunk.length
    onProgress(processed, todo.length)
  }
  return { imported, alreadyThere: options.items.length - imported - inTrash, inTrash, version }
}
