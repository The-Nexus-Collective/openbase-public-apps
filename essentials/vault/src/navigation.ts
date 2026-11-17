import { useSyncExternalStore } from 'react'
import { useCollection, usePeople } from '@openbase/app-sdk/react'
import { useShellContext, type AppNavigation, type NavItem } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { VaultLabel } from './sealing'
import { subscribeSession, vaultLabels } from './session-state'

type VaultEntry = Pick<RecordOf<typeof app.collections.vaults>, 'id' | 'kind' | 'owner' | 'editors' | 'viewers'>
export const vaultTitle = (v: Pick<VaultEntry, 'id' | 'kind' | 'owner'>, labels: Record<string, VaultLabel>, ownerName: (person: string) => string) =>
  labels[v.id]?.name ?? (v.kind === 'personal' ? 'Personal vault' : `Shared vault · ${ownerName(v.owner)}`)
export const isShared = (v: VaultEntry) => !!(v.editors?.length || v.viewers?.length)

export function vaultNavigation(vaults: VaultEntry[], labels: Record<string, VaultLabel>, ownerName: (person: string) => string, me: string | null): AppNavigation {
  const mine = (v: VaultEntry) => v.kind === 'personal' && v.owner === me
  const entry = (v: VaultEntry): NavItem => {
    const label = labels[v.id]
    return {
      title: vaultTitle(v, labels, ownerName),
      path: `/vaults/${v.id}`,
      ...(label ? { avatar: label.avatar, private: true as const } : { icon: 'lock' }),
      ...(isShared(v) ? { marker: 'users', markerLabel: 'Shared' } : {}),
    }
  }
  const sorted = [...vaults].sort((a, b) => Number(mine(b)) - Number(mine(a)) || vaultTitle(a, labels, ownerName).localeCompare(vaultTitle(b, labels, ownerName)))
  return { page: '/', items: sorted.map(entry) }
}

export function useVaultNavigation(): AppNavigation {
  const vaults = useCollection(app, 'vaults', { limit: 500 })
  const { name } = usePeople(app)
  const labels = useSyncExternalStore(subscribeSession, vaultLabels)
  const me = useShellContext().user?.id ?? null
  return vaultNavigation(vaults.items, labels, name, me)
}
