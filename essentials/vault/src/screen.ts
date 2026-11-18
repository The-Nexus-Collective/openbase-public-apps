import type { MenuEntry } from '@openbase/app-sdk/ui'
import type { Contents } from './item'
import { MIN_MASTER_PASSWORD } from './strength'
import { VaultCryptoError } from './crypto/vault'

type Shared = { kind: string; owner: string; editors?: string[] | null; viewers?: string[] | null }
const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`
const members = (v: Shared) => (v.editors?.length ?? 0) + (v.viewers?.length ?? 0)

export const canCreate = (password: string, confirmation: string, understood: boolean) =>
  [...password].length >= MIN_MASTER_PASSWORD && confirmation === password && understood

export function vaultAccess(v: Shared, me: string, named: boolean, ownerName: (person: string) => string): string {
  if (v.kind === 'personal') return 'Only you'
  if (v.owner !== me) return `From ${ownerName(v.owner)}${named ? '' : ' · verify to open'}`
  return members(v) ? `Shared with ${people(members(v))}` : 'Not shared yet'
}

export function vaultSummary(v: Shared, me: string, ownerName: (person: string) => string): string {
  if (v.kind === 'personal') return 'Only you'
  const shared = members(v) ? `Shared with ${people(members(v))}` : 'Not shared yet'
  return `${shared} · ${v.owner === me ? 'You are the owner' : `Owner: ${ownerName(v.owner)}`}`
}

const UNREADABLE = new VaultCryptoError().message
export const unlockFailure = (existing: boolean, error: unknown): 'wrong' | 'error' =>
  existing && error instanceof VaultCryptoError && error.message === UNREADABLE ? 'wrong' : 'error'

export const itemSubtitle = (content: Pick<Contents, 'username' | 'kind'>) => content.username || (content.kind === 'note' ? 'Secure note' : 'Login')

export function moreEntries(inVault: boolean, canChangePicture: boolean, busy: boolean): MenuEntry[] {
  return [
    ...(inVault ? [{ id: 'vault', label: 'New vault', icon: 'add' }] : []),
    ...(inVault && canChangePicture ? [{ id: 'picture', label: 'Change picture', icon: 'image' }] : []),
    { id: 'fingerprint', label: 'My fingerprint', icon: 'lock', disabled: busy },
  ]
}
