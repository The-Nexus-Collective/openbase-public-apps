import { VaultNotice, vaultMessage } from './vault-message'
import type { MenuEntry } from '@openbase/app-sdk/ui'
import type { VaultSession } from './crypto/session'
import type { Contents } from './item'
import type { NamePage } from './naming'
import { vaultKey, writer } from './recover'
import { encrypt } from './sealing'
import type { T } from './i18n'

type Held = { id: string; owner: string; editors?: string[] | null; rotationRequired: boolean; pendingKeyVersion?: number | null }
export type Destination = Held & { name: string }
export type TargetPage = NamePage & { vault: NamePage['vault'] & Held & { version: number } }
export type NewItem = { vault: string; expectedVersion: number; keyId: string; keyVersion: number; payload: string }
export type TransferKind = 'move' | 'copy'
export type Transferred = { text: string; kept?: true }
export type TransferDeps = {
  session: VaultSession
  me: string
  t: T
  fetch: (vault: string) => Promise<TargetPage>
  save: (item: NewItem) => Promise<void>
  remove: () => Promise<void>
  ownerKey: (owner: string) => string | undefined
  name: (vault: string) => string
}

const REASON = { viewOnly: 'viewOnly', rotating: 'pausedForRotation' } as const
type Blocked = keyof typeof REASON

export function blocked(v: Held, me: string): Blocked | null {
  const rotating = v.rotationRequired || !!v.pendingKeyVersion
  if (writer(v, me) && !rotating) return null
  return rotating ? 'rotating' : 'viewOnly'
}

export function transferMenu(source: Held, destinations: Destination[], me: string, t: T): MenuEntry[] {
  const stopped = blocked(source, me)
  const others = destinations.filter((target) => target.id !== source.id)
  const choices = (kind: TransferKind): MenuEntry[] => others.length
    ? others.map((target) => {
      const reason = blocked(target, me)
      return { id: `${kind}:${target.id}`, label: reason ? t('vaultBlocked', { vault: target.name, reason: t(REASON[reason]) }) : target.name, disabled: !!reason }
    })
    : [{ id: `${kind}:`, label: t('noOtherVaults'), disabled: true }]
  return [
    { id: 'duplicate', label: stopped ? t('duplicateBlocked', { reason: t(REASON[stopped]) }) : t('duplicate'), icon: 'copy', disabled: !!stopped },
    { id: 'move', label: t('moveTo'), icon: 'move', items: stopped ? [{ id: 'move:', label: t(REASON[stopped]), disabled: true }] : choices('move') },
    { id: 'copy', label: t('copyTo'), icon: 'copy', items: choices('copy') },
  ]
}

export const duplicated = (content: Contents, t: T): Contents => ({ ...content, title: t('copyTitle', { title: content.title }) })

export function newItem(session: VaultSession, page: TargetPage, ownerKey: string | undefined, content: Contents): NewItem | null {
  const key = vaultKey(session, page, ownerKey)
  if (!key) return null
  const v = page.vault, keyId = crypto.randomUUID()
  return { vault: v.id, expectedVersion: v.version, keyId, keyVersion: v.keyVersion, payload: encrypt(key, content, { vaultId: v.keyId, itemId: keyId, keyVersion: v.keyVersion, revision: 1 }) }
}

export async function transfer(d: TransferDeps, source: Held, content: Contents, kind: TransferKind, to: string): Promise<Transferred> {
  const { t } = d
  const stopped = kind === 'move' ? blocked(source, d.me) : null
  if (stopped) throw new VaultNotice('vaultBlocked', { vault: d.name(source.id), reason: t(REASON[stopped]) })
  const page = await d.fetch(to)
  const reason = blocked(page.vault, d.me)
  if (reason) throw new VaultNotice('vaultBlocked', { vault: d.name(to), reason: t(REASON[reason]) })
  const item = newItem(d.session, page, d.ownerKey(page.vault.owner), content)
  if (!item) throw new VaultNotice('ownerKeyChanged')
  await d.save(item)
  if (kind === 'copy') return { text: t('copiedTo', { vault: d.name(to) }) }
  try { await d.remove() } catch (e) {
    return { text: t('copiedNotRemoved', { to: d.name(to), from: d.name(source.id), reason: vaultMessage(e, t) }), kept: true }
  }
  return { text: t('movedTo', { vault: d.name(to) }) }
}
