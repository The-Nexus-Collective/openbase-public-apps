import { useSyncExternalStore } from 'react'
import { useCollection, usePeople } from '@openbase/app-sdk/react'
import { useShellContext, type AppNavigation, type NavItem } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { VaultLabel } from './sealing'
import { subscribeSession, vaultLabels } from './session-state'
import { useT, type T } from './i18n'

type VaultEntry = Pick<RecordOf<typeof app.collections.vaults>, 'id' | 'kind' | 'owner' | 'editors' | 'viewers'>
export const PERSONAL_NAME = 'Personal'
export const shownName = (v: Pick<VaultEntry, 'kind'>, name: string, t: T) => (v.kind === 'personal' && name === PERSONAL_NAME ? t('personal') : name)
export const vaultTitle = (v: Pick<VaultEntry, 'id' | 'kind' | 'owner'>, labels: Record<string, VaultLabel>, ownerName: (person: string) => string, t: T) => {
  const label = labels[v.id]
  return label ? shownName(v, label.name, t) : v.kind === 'personal' ? t('personalVault') : t('sharedVault', { owner: ownerName(v.owner) })
}
export const isShared = (v: VaultEntry) => !!(v.editors?.length || v.viewers?.length)

export function sortedVaults<V extends Pick<VaultEntry, 'id' | 'kind' | 'owner'>>(vaults: V[], labels: Record<string, VaultLabel>, ownerName: (person: string) => string, me: string | null, t: T, locale: string): V[] {
  const personal = (v: V) => v.kind === 'personal' && v.owner === me
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  return [...vaults].sort((a, b) => Number(personal(b)) - Number(personal(a)) || collator.compare(vaultTitle(a, labels, ownerName, t), vaultTitle(b, labels, ownerName, t)))
}

export function vaultNavigation(vaults: VaultEntry[], labels: Record<string, VaultLabel>, ownerName: (person: string) => string, me: string | null, t: T, locale = 'en'): AppNavigation {
  const entry = (v: VaultEntry): NavItem => {
    const label = labels[v.id]
    return {
      title: vaultTitle(v, labels, ownerName, t),
      path: `/vaults/${v.id}`,
      ...(label ? { avatar: label.avatar, private: true as const } : { icon: 'lock' }),
      ...(isShared(v) ? { marker: 'users', markerLabel: t('shared') } : {}),
    }
  }
  return { page: '/', items: sortedVaults(vaults, labels, ownerName, me, t, locale).map(entry) }
}

export function useVaultNavigation(): AppNavigation {
  const vaults = useCollection(app, 'vaults', { limit: 500 })
  const { name } = usePeople(app)
  const labels = useSyncExternalStore(subscribeSession, vaultLabels)
  const me = useShellContext().user?.id ?? null
  const { t, locale } = useT()
  return vaultNavigation(vaults.items, labels, name, me, t, locale)
}
