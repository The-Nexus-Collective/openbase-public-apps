import { base64urlnopad } from '@scure/base'
import type { SealedVaultKey } from '../dtos'
import { MAX_CLI_KEY_VAULTS } from '../cli-keys'
import { type Ciphertext, VaultKey } from './vault'

export type CliKeyGrant = { id: string; key: VaultKey }

export function sealCliKey(cliKeyId: string, accessKey: Uint8Array, vaults: CliKeyGrant[]): SealedVaultKey[] {
  if (!vaults.length || vaults.length > MAX_CLI_KEY_VAULTS) throw new Error(`An access key carries 1 to ${MAX_CLI_KEY_VAULTS} vaults`)
  return vaults.map(({ id, key }) => ({ id, keyId: key.vaultId, keyVersion: key.keyVersion, key: JSON.stringify(key.sealUnder(accessKey, cliKeyId)) }))
}

export function openCliKey(cliKeyId: string, accessKey: Uint8Array, vaults: SealedVaultKey[]): CliKeyGrant[] {
  return vaults.map((vault) => ({
    id: vault.id,
    key: VaultKey.openSealed(JSON.parse(vault.key) as Ciphertext, accessKey, cliKeyId, { vaultId: vault.keyId, keyVersion: vault.keyVersion }),
  }))
}

/** The one value a headless run is given: the access key and the id of the key it belongs to. */
export function cliToken(cliKeyId: string, accessKey: string): string {
  return `obv_${base64urlnopad.encode(new TextEncoder().encode(JSON.stringify({ v: 1, key: cliKeyId, secret: accessKey })))}`
}
