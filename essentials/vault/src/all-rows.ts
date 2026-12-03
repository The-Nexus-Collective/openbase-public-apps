import { VaultNotice, vaultMessage } from './vault-message'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { useCollection } from '@openbase/app-sdk/react'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { Ciphertext, VaultKey } from './crypto/vault'
import { currentSession, rememberVaultName, sessionGeneration, trustedKeys, vaultLabels } from './session-state'
import { vaultKey } from './recover'
import { nameContext, readLabel } from './sealing'
import { EMPTY, readContents, type Contents } from './item'
import type { T } from './i18n'
import { vaultActions } from './vault-api'
import { VaultSnapshots } from './vault-snapshots'

export type Vault = RecordOf<typeof app.collections.vaults>
export type Item = RecordOf<typeof app.collections.items>
export type Row = { vault: Vault; record: Item; content: Contents; damaged?: true }
const PAGE = 200
const GROUP = 8
const DAMAGED: Contents = { ...EMPTY, kind: 'note', title: '' }
const api = createClient(app)
const vaultAction = vaultActions(api)

export function useAllRows(generation: number, t: T) {
  const session = currentSession()
  const vaults = useCollection(app, 'vaults', { limit: 500 })
  const cache = useMemo(() => new VaultSnapshots<Vault, Row[]>(), [session, generation])
  const [published, setPublished] = useState<ReturnType<typeof cache.snapshot> | null>(null)
  const [actionError, setError] = useState('')
  const serial = useRef(0)
  useEffect(() => () => cache.clear(), [cache])
  const alive = () => generation === sessionGeneration()

  async function readVault(v: Vault, current: () => boolean): Promise<Row[] | null> {
    const valid = () => alive() && current() && !session?.locked
    if (!session || !valid()) return null
    const me = session.identity()
    let page = await vaultAction('listItems', { vault: v.id, limit: PAGE })
    if (!valid()) return null
    const first = page
    if (first.vault.id !== v.id || first.vault.version < v.version) throw new VaultNotice('vaultChanged')
    const ownerKey = first.vault.owner === me.personId ? me.publicKey : trustedKeys().get(first.vault.owner)
    if (ownerKey && ownerKey !== first.senderPublicKey) {
      session.revoke(first.vault.keyId)
      throw new VaultNotice('ownerKeyChanged')
    }
    const key = vaultKey(session, first, ownerKey)
    if (!key) return null
    if (!vaultLabels()[v.id]) rememberVaultName(v.id, readLabel(key.decrypt(JSON.parse(first.vault.encryptedName) as Ciphertext, nameContext(first.vault)), first.vault.keyId))
    const items = [...page.items]
    while (page.next) {
      page = await vaultAction('listItems', { vault: v.id, limit: PAGE, after: page.next })
      if (!valid()) return null
      if (page.vault.id !== v.id || page.vault.version !== first.vault.version) throw new VaultNotice('vaultChanged')
      items.push(...page.items)
    }
    const keys = new Map<number, VaultKey | null>([[first.vault.keyVersion, key]])
    const keyFor = (version: number) => {
      if (!keys.has(version)) keys.set(version, vaultKey(session, first, ownerKey, version))
      return keys.get(version) ?? null
    }
    return items.map((record) => {
      const held = keyFor(record.keyVersion)
      const content = held ? readContents(() => held.decrypt(JSON.parse(record.payload) as Ciphertext, { vaultId: first.vault.keyId, itemId: record.keyId, keyVersion: record.keyVersion, revision: record.version })) : null
      return content ? { vault: first.vault, record, content } : { vault: first.vault, record, content: DAMAGED, damaged: true as const }
    })
  }

  async function load() {
    if (!session) return
    const request = ++serial.current
    const listed = vaults.items
    for (const removed of cache.select(listed)) session.revoke(removed.keyId)
    for (let i = 0; i < listed.length; i += GROUP) {
      await Promise.all(listed.slice(i, i + GROUP).map((v) => cache.load(v, (current) => readVault(v, current))))
      if (!alive() || request !== serial.current) return
    }
    setPublished(cache.snapshot())
  }
  const listed = vaults.items.map((v) => `${v.id}:${v.version}`).join()
  useEffect(() => { if (session && !vaults.loading) void load().catch((e: Error) => alive() && setError(vaultMessage(e, t))) }, [session, cache, vaults.loading, listed])

  // Changed or removed vaults are not rendered from a previous snapshot while
  // fetching. Unchanged rows stay available, including in Watchtower.
  const current = (v: Vault) => {
    const entry = published?.get(v.id)
    return entry?.version === v.version ? entry.result : undefined
  }
  const showRows = published && (!vaults.items.length || vaults.items.some(current))
  const rows = showRows ? vaults.items.flatMap((v) => {
    const result = current(v)
    return result?.kind === 'ready' ? result.value ?? [] : []
  }) : null
  const unchecked = vaults.items.filter((v) => {
    const result = current(v)
    return result?.kind === 'ready' && result.value === null
  })
  const loadError = vaults.items.map(current).find((result) => result?.kind === 'error')
  const error = actionError || (loadError?.kind === 'error' ? (vaultMessage(loadError.error, t)) : '')

  function savedRow(base: Vault, row: Row) {
    if (!alive() || row.vault.id !== base.id) return
    cache.patch(base.id, base.version, (old) => old.map((r) => {
      if (r.record.id === row.record.id && r.record.version < row.record.version) return row
      return r.vault.version < row.vault.version ? { ...r, vault: row.vault } : r
    }))
    setPublished(cache.snapshot())
  }

  return { session, vaults, rows, savedRow, unchecked, error, setError, alive }
}
