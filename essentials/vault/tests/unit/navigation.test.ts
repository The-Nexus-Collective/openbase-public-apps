import { afterEach, expect, it } from 'vitest'
import { vaultNavigation, vaultTitle } from '../../src/navigation'
import { lockSession, rememberVaultName, rememberVaultNames, subscribeSession, vaultLabels } from '../../src/session-state'
import type { VaultLabel } from '../../src/sealing'
import { textFor } from '../../src/i18n'

afterEach(lockSession)
const t = textFor('en')
const owner = (id: string) => id === 'bob' ? 'Bob' : 'Unknown'
const vaults = [
  { id: 'v3', kind: 'shared' as const, owner: 'alice', editors: [], viewers: [] },
  { id: 'v2', kind: 'shared' as const, owner: 'bob', editors: [], viewers: ['alice'] },
  { id: 'v1', kind: 'personal' as const, owner: 'alice', editors: [], viewers: [] },
]
const label = (name: string): VaultLabel => ({ name, avatar: { color: 'teal', icon: 'code' } })

it('shows locked vaults by kind and owner, with a lock, and a people marker on shared ones', () => {
  expect(vaultNavigation(vaults, {}, owner, 'alice', t).items).toEqual([
    { title: 'Personal vault', path: '/vaults/v1', icon: 'lock' },
    { title: 'Shared vault · Bob', path: '/vaults/v2', icon: 'lock', marker: 'users', markerLabel: 'Shared' },
    { title: 'Shared vault · Unknown', path: '/vaults/v3', icon: 'lock' },
  ])
})

it('shows unlocked vaults by name and picture, personal first, the rest by name, and keeps the names private', () => {
  const labels = { v1: label('Employee'), v2: label('aws'), v3: label('dataops') }
  expect(vaultNavigation(vaults, labels, owner, 'alice', t).items).toEqual([
    { title: 'Employee', path: '/vaults/v1', avatar: { color: 'teal', icon: 'code' }, private: true },
    { title: 'aws', path: '/vaults/v2', avatar: { color: 'teal', icon: 'code' }, private: true, marker: 'users', markerLabel: 'Shared' },
    { title: 'dataops', path: '/vaults/v3', avatar: { color: 'teal', icon: 'code' }, private: true },
  ])
})

it('forgets decrypted vault labels on lock', () => {
  let notices = 0
  const unsubscribe = subscribeSession(() => notices++)
  rememberVaultName('v2', label('Team logins'))
  expect(vaultTitle(vaults[1]!, vaultLabels(), owner, t)).toBe('Team logins')
  lockSession()
  unsubscribe()
  expect(vaultLabels()).toEqual({})
  expect(vaultTitle(vaults[1]!, vaultLabels(), owner, t)).toBe('Shared vault · Bob')
  expect(notices).toBe(2)
})

it('takes several vault names at once, keeps the names it already had, and tells its listeners once', () => {
  rememberVaultName('v2', label('aws'))
  const before = vaultLabels()
  let notices = 0
  const unsubscribe = subscribeSession(() => notices++)
  rememberVaultNames({ v1: label('Employee'), v3: label('dataops') })
  unsubscribe()
  expect(vaultLabels()).toEqual({ v1: label('Employee'), v2: label('aws'), v3: label('dataops') })
  expect(vaultLabels()).not.toBe(before)
  expect(notices).toBe(1)
})
