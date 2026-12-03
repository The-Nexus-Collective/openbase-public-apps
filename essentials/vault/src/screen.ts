import type { MenuEntry } from '@openbase/app-sdk/ui'
import type { Contents, ItemSection } from './item'
import { MIN_MASTER_PASSWORD } from './strength'
import { VaultCryptoError } from './crypto/vault'
import type { T } from './i18n'
import { categoryOf, summary, typeName } from './item-types'
import { IDLE_OPTIONS } from './preferences'

type Shared = { kind: string; owner: string; editors?: string[] | null; viewers?: string[] | null }
const members = (v: Shared) => (v.editors?.length ?? 0) + (v.viewers?.length ?? 0)

export const canCreate = (password: string, confirmation: string, understood: boolean) =>
  [...password].length >= MIN_MASTER_PASSWORD && confirmation === password && understood

const sharing = (v: Shared, t: T) => {
  const n = members(v)
  return !n ? t('notSharedYet') : n === 1 ? t('sharedWithOne') : t('sharedWithMany', { n })
}

export function vaultAccess(v: Shared, me: string, named: boolean, ownerName: (person: string) => string, t: T): string {
  if (v.kind === 'personal') return t('onlyYou')
  if (v.owner !== me) return `${t('fromOwner', { owner: ownerName(v.owner) })}${named ? '' : t('verifyToOpen')}`
  return sharing(v, t)
}

export function vaultSummary(v: Shared, me: string, ownerName: (person: string) => string, t: T): string {
  if (v.kind === 'personal') return t('onlyYou')
  return `${sharing(v, t)} · ${v.owner === me ? t('youAreOwner') : t('ownerIs', { owner: ownerName(v.owner) })}`
}

export function profileView(profile: { data: unknown; error?: unknown; loading: boolean; refreshing?: boolean }): 'loading' | 'error' | 'unlock' | 'setup' {
  if (profile.loading || profile.refreshing) return 'loading'
  if (profile.error || profile.data === undefined) return 'error'
  return profile.data === null ? 'setup' : 'unlock'
}

const UNREADABLE = new VaultCryptoError().message
export const unlockFailure = (existing: boolean, error: unknown): 'wrong' | 'error' =>
  existing && error instanceof VaultCryptoError && error.message === UNREADABLE ? 'wrong' : 'error'

export const itemSubtitle = (content: Pick<Contents, 'username' | 'kind'> & { type?: string; sections?: ItemSection[] }, t: T) =>
  content.username || summary({ type: content.type ?? '', sections: content.sections ?? [] }) || typeName(categoryOf({ type: content.type ?? '', kind: content.kind }), t)

export type Idle = { minutes: number; text: (minutes: number) => string }

export const canEditVaultLabel = (v: { owner: string; rotationRequired?: boolean | null; pendingKeyVersion?: number | null }, me: string) =>
  v.owner === me && !v.rotationRequired && !v.pendingKeyVersion

export function moreEntries(inVault: boolean, canRelabel: boolean, busy: boolean, t: T, idle: Idle): MenuEntry[] {
  return [
    ...(inVault ? [{ id: 'vault', label: t('newVault'), icon: 'add' }] : []),
    ...(inVault && canRelabel ? [{ id: 'vaultLabel', label: t('editVaultLabel'), icon: 'edit' }] : []),
    { id: 'fingerprint', label: t('myFingerprint'), icon: 'lock', disabled: busy },
    { id: 'idle', label: t('lockAfterIdle'), icon: 'clock', items: IDLE_OPTIONS.map((minutes) => ({ id: `idle:${minutes}`, label: idle.text(minutes), checked: minutes === idle.minutes })) },
  ]
}
