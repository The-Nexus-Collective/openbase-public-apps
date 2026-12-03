import { expect, it } from 'vitest'
import { canCreate, itemSubtitle, canEditVaultLabel, moreEntries, unlockFailure, vaultAccess, vaultSummary } from '../../src/screen'
import { VaultCryptoError } from '../../src/crypto/vault'
import { textFor } from '../../src/i18n'
import { idleText } from '../../src/preferences'

const name = (person: string) => ({ ann: 'Ann', bob: 'Bob' })[person] ?? person
const strong = 'correct horse battery staple'
const t = textFor('en')
const idle = { minutes: 5, text: (minutes: number) => idleText(minutes, 'en') }

it.each([
  [strong, strong, true, true],
  [strong, strong, false, false],
  [strong, `${strong}!`, true, false],
  [strong, '', true, false],
  ['thirteen char', 'thirteen char', true, false],
  ['😀'.repeat(13), '😀'.repeat(13), true, false],
  ['aaaaaaaaaaaaaa', 'aaaaaaaaaaaaaa', true, true],
  ['', '', true, false],
])('lets %j with confirmation %j and acknowledgement %j create a master password: %j', (password, confirmation, understood, allowed) => {
  expect(canCreate(password, confirmation, understood)).toBe(allowed)
})

it.each([
  [{ kind: 'personal', owner: 'ann' }, true, 'Only you'],
  [{ kind: 'shared', owner: 'ann' }, true, 'Not shared yet'],
  [{ kind: 'shared', owner: 'ann', editors: [], viewers: null }, true, 'Not shared yet'],
  [{ kind: 'shared', owner: 'ann', editors: ['bob'] }, true, 'Shared with 1 person'],
  [{ kind: 'shared', owner: 'ann', editors: ['bob'], viewers: ['cy', 'di'] }, true, 'Shared with 3 people'],
  [{ kind: 'shared', owner: 'bob', viewers: ['ann'] }, true, 'From Bob'],
  [{ kind: 'shared', owner: 'bob', viewers: ['ann'] }, false, 'From Bob · verify to open'],
])('describes who can see %j in the vault list (named %j) as %j', (vault, named, text) => {
  expect(vaultAccess(vault, 'ann', named, name, t)).toBe(text)
})

it.each([
  [{ kind: 'personal', owner: 'ann' }, 'Only you'],
  [{ kind: 'shared', owner: 'ann' }, 'Not shared yet · You are the owner'],
  [{ kind: 'shared', owner: 'ann', viewers: ['bob'] }, 'Shared with 1 person · You are the owner'],
  [{ kind: 'shared', owner: 'bob', editors: ['ann'], viewers: ['cy'] }, 'Shared with 2 people · Owner: Bob'],
])('summarises %j under the vault title as %j', (vault, text) => {
  expect(vaultSummary(vault, 'ann', name, t)).toBe(text)
})

it.each([
  [{ username: 'deploy-bot', kind: 'login' as const }, 'deploy-bot'],
  [{ username: '', kind: 'login' as const }, 'Login'],
  [{ username: '', kind: 'note' as const }, 'Secure note'],
  [{ username: '', kind: 'note' as const, type: 'Wireless Router' }, 'Wi-Fi'],
  [{ username: '', kind: 'login' as const, type: 'Password' }, 'Password'],
  [{ username: '', kind: 'note' as const, type: 'Boarding Pass' }, 'Boarding Pass'],
  [{ username: '', kind: 'note' as const, type: 'Credit Card', sections: [{ title: '', fields: [{ label: 'Number', value: '5555555555554444', concealed: true, kind: 'cardNumber', id: 'ccnum' }] }] }, 'Mastercard •••• 4444'],
  [{ username: '', kind: 'note' as const, type: 'Credit Card', sections: [] }, 'Credit card'],
  [{ username: '', kind: 'note' as const, type: 'Wireless Router', sections: [{ title: '', fields: [{ label: 'Network name', value: 'Office', concealed: false, id: 'network_name' }] }] }, 'Office'],
  [{ username: '', kind: 'note' as const, type: 'Server', sections: [{ title: '', fields: [{ label: 'URL', value: 'https://db.example', concealed: false, kind: 'url', id: 'url' }] }] }, 'https://db.example'],
  [{ username: '', kind: 'note' as const, type: 'Bank Account', sections: [{ title: '', fields: [{ label: 'Bank name', value: 'Northwind', concealed: false, id: 'bankName' }, { label: 'IBAN', value: 'DE89370400440532013000', concealed: false, kind: 'iban', id: 'iban' }] }] }, 'Northwind'],
  [{ username: '', kind: 'note' as const, type: 'Passport', sections: [{ title: '', fields: [{ label: 'Full name', value: 'Ada Lovelace', concealed: false, id: 'fullname' }] }] }, 'Ada Lovelace'],
  [{ username: '', kind: 'note' as const, type: 'SSH Key', sections: [{ title: '', fields: [{ label: 'Key type', value: 'ed25519', concealed: false, id: 'key_type' }] }] }, 'ed25519'],
])('labels item %j as %j', (content, text) => {
  expect(itemSubtitle(content, t)).toBe(text)
})

it.each([
  [false, false, ['fingerprint', 'idle']],
  [false, true, ['fingerprint', 'idle']],
  [true, false, ['vault', 'fingerprint', 'idle']],
  [true, true, ['vault', 'vaultLabel', 'fingerprint', 'idle']],
])('offers the right More entries (in a vault %j, may edit vault label %j)', (inVault, canRelabel, ids) => {
  expect(moreEntries(inVault, canRelabel, false, t, idle).map((entry) => 'id' in entry && entry.id)).toEqual(ids)
})

it('offers the idle limits of Vault for Mac in the person\'s language and ticks the one in use', () => {
  const [entry] = moreEntries(false, false, false, textFor('de'), { minutes: 30, text: (minutes) => idleText(minutes, 'de-DE') }).filter((e) => 'id' in e && e.id === 'idle')
  expect(entry && 'items' in entry && entry.items?.map((item) => 'id' in item && [item.label, !!item.checked])).toEqual([
    ['1 Minute', false], ['5 Minuten', false], ['10 Minuten', false], ['30 Minuten', true], ['1 Stunde', false], ['4 Stunden', false],
  ])
  expect(entry && 'label' in entry && entry.label).toBe('Sperren nach Inaktivität')
})

it.each([true, false])('disables My fingerprint while another operation runs: %j', (busy) => {
  expect(moreEntries(true, true, busy, t, idle).filter((entry) => 'disabled' in entry && entry.disabled).map((entry) => 'id' in entry && entry.id)).toEqual(busy ? ['fingerprint'] : [])
})

it.each([
  [true, new VaultCryptoError(), 'wrong'],
  [true, new VaultCryptoError('Invalid master password length'), 'error'],
  [true, new Error('offline'), 'error'],
  [false, new VaultCryptoError(), 'error'],
  [true, 'nope', 'error'],
])('reports an unlock failure (existing profile %j, %j) as %j', (existing, error, kind) => {
  expect(unlockFailure(existing, error)).toBe(kind)
})

it('only offers label editing to the owner of a vault whose key is not being rotated', () => {
  const personal = { owner: 'alice', kind: 'personal' }
  const shared = { owner: 'alice', kind: 'shared', editors: ['bob'] }
  expect(canEditVaultLabel(personal, 'alice')).toBe(true)
  expect(canEditVaultLabel(shared, 'alice')).toBe(true)
  expect(canEditVaultLabel(shared, 'bob')).toBe(false)
  expect(canEditVaultLabel({ ...shared, rotationRequired: true }, 'alice')).toBe(false)
  expect(canEditVaultLabel({ ...shared, pendingKeyVersion: 2 }, 'alice')).toBe(false)
})
