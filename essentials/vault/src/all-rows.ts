import { useEffect, useRef, useState } from 'react'
import { createClient } from '@openbase/app-sdk/client'
import { useCollection } from '@openbase/app-sdk/react'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { Ciphertext, VaultKey } from './crypto/vault'
import { currentSession, rememberVaultName, sessionGeneration, trustedKeys, vaultLabels } from './session-state'
import { vaultKey } from './recover'
import { nameContext, readLabel } from './sealing'
import type { NamePage } from './naming'
import { EMPTY, readContents, type Contents } from './item'
import type { T } from './i18n'

export type Vault = RecordOf<typeof app.collections.vaults>
export type Item = RecordOf<typeof app.collections.items>
type ItemsPage = NamePage & { vault: Vault; items: Item[]; next: string | null }
export type Row = { vault: Vault; record: Item; content: Contents; damaged?: true }
const PAGE = 200
const GROUP = 8
const DAMAGED: Contents = { ...EMPTY, kind: 'note', title: '' }
const api = createClient(app)

export function useAllRows(generation: number, t: T) {
  const session = currentSession()
  const vaults = useCollection(app, 'vaults', { limit: 500 })
  const [rows, setRows] = useState<Row[] | null>(null), [unchecked, setUnchecked] = useState<Vault[]>([]), [error, setError] = useState('')
  const serial = useRef(0)
  const alive = () => generation === sessionGeneration()

  async function readVault(v: Vault): Promise<Row[] | null> {
    if (!session) return null
    const me = session.identity()
    let page = await api.action<ItemsPage>('listItems', { vault: v.id, limit: PAGE })
    const first = page
    const ownerKey = first.vault.owner === me.personId ? me.publicKey : trustedKeys().get(first.vault.owner)
    const key = vaultKey(session, first, ownerKey)
    if (!key) return null
    if (!vaultLabels()[v.id]) rememberVaultName(v.id, readLabel(key.decrypt(JSON.parse(first.vault.encryptedName) as Ciphertext, nameContext(first.vault)), first.vault.keyId))
    const items = [...page.items]
    while (page.next) {
      page = await api.action<ItemsPage>('listItems', { vault: v.id, limit: PAGE, after: page.next })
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
    const read = new Map<string, Row[] | null>()
    let problem = ''
    for (let i = 0; i < listed.length; i += GROUP) {
      await Promise.all(listed.slice(i, i + GROUP).map(async (v) => {
        try { read.set(v.id, await readVault(v)) } catch (e) { problem = e instanceof Error ? e.message : t('somethingWrong') }
      }))
      if (!alive() || request !== serial.current) return
    }
    setRows(listed.flatMap((v) => read.get(v.id) ?? []))
    setUnchecked(listed.filter((v) => read.has(v.id) && read.get(v.id) === null))
    setError(problem)
  }
  const listed = vaults.items.map((v) => `${v.id}:${v.version}`).join()
  useEffect(() => { if (session && !vaults.loading) void load().catch((e: Error) => alive() && setError(e.message)) }, [session, vaults.loading, listed])

  return { session, vaults, rows, setRows, unchecked, error, setError, alive }
}
