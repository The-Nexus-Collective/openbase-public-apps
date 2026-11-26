import { afterAll, beforeAll, expect, it } from 'vitest'
import { Identity, VaultKey, type Ciphertext } from '../../src/crypto/vault'
import { VaultSession } from '../../src/crypto/session'
import { EMPTY, readContents, type Contents } from '../../src/item'
import { blocked, duplicated, transfer, transferMenu, type NewItem, type TargetPage, type TransferDeps } from '../../src/transfer'
import { textFor } from '../../src/i18n'

const t = textFor('en')
const password = new TextEncoder().encode('transfer test master password')
let alice: Identity, bob: Identity, session: VaultSession
beforeAll(async () => {
  alice = (await Identity.create('alice', password)).identity
  bob = (await Identity.create('bob', password)).identity
  session = new VaultSession(alice)
}, 60_000)
afterAll(() => { session.lock(); bob.lock() })

const vault = (id: string, change: Partial<TargetPage['vault']> = {}) => ({ id, owner: 'alice', editors: [] as string[], rotationRequired: false, ...change })
const login: Contents = { ...EMPTY, title: 'Bank', username: 'ana', password: 'pw-1', tags: ['money'], favorite: true }

async function target(id: string, owner: Identity, change: Partial<TargetPage['vault']> = {}): Promise<{ page: TargetPage; key: VaultKey }> {
  const key = await VaultKey.create(`key-${id}`)
  const grant = owner.grant(key, alice.publicKey, { vaultId: key.vaultId, keyVersion: 1, recipientId: 'alice' })
  return { key, page: { vault: { ...vault(id), owner: owner.personId, keyId: key.vaultId, keyVersion: 1, encryptedName: '', version: 7, ...change }, grants: [{ wrappedKey: JSON.stringify(grant), keyVersion: 1, sender: owner.personId }], senderPublicKey: owner.publicKey } }
}

function deps(pages: Record<string, TargetPage>, change: Partial<TransferDeps> = {}) {
  const saved: NewItem[] = [], calls: string[] = []
  const d: TransferDeps = {
    session, me: 'alice', t,
    fetch: async (id) => { calls.push(`fetch:${id}`); return pages[id]! },
    save: async (item) => { calls.push(`save:${item.vault}`); saved.push(item) },
    remove: async () => { calls.push('remove') },
    ownerKey: (owner) => ({ alice: alice.publicKey })[owner],
    name: (id) => ({ personal: 'Personal', work: 'Work', theirs: 'Theirs' })[id] ?? id,
    ...change,
  }
  return { d, saved, calls }
}

it('says which vaults an item can go to, and why not, in the words of Vault for Mac', () => {
  const destinations = [{ ...vault('personal'), name: 'Personal' }, { ...vault('work'), name: 'Work' }, { ...vault('ro', { owner: 'bob' }), name: 'Read only' }, { ...vault('frozen', { rotationRequired: true }), name: 'Frozen' }]
  const menu = transferMenu(vault('personal'), destinations, 'alice', t)
  expect(menu.map((entry) => 'id' in entry && [entry.id, entry.label, !!entry.disabled, entry.items?.map((sub) => 'id' in sub && [sub.id, sub.label, !!sub.disabled])])).toEqual([
    ['duplicate', 'Duplicate', false, undefined],
    ['move', 'Move to', false, [['move:work', 'Work', false], ['move:ro', 'Read only (view only)', true], ['move:frozen', 'Frozen (paused for key rotation)', true]]],
    ['copy', 'Copy to', false, [['copy:work', 'Work', false], ['copy:ro', 'Read only (view only)', true], ['copy:frozen', 'Frozen (paused for key rotation)', true]]],
  ])
  const viewer = transferMenu(vault('ro', { owner: 'bob' }), [{ ...vault('ro', { owner: 'bob' }), name: 'Read only' }], 'alice', t)
  expect(viewer.map((entry) => 'id' in entry && [entry.label, !!entry.disabled, entry.items?.map((sub) => 'label' in sub && sub.label)])).toEqual([
    ['Duplicate (view only)', true, undefined], ['Move to', false, ['view only']], ['Copy to', false, ['No other vaults']],
  ])
  expect(blocked(vault('v', { owner: 'bob', editors: ['alice'], pendingKeyVersion: 2 }), 'alice')).toBe('rotating')
})

it('names a duplicate as Vault for Mac does and keeps everything else', () => {
  expect(duplicated(login, textFor('de'))).toEqual({ ...login, title: 'Bank Kopie' })
})

it('copies an item into another vault, encrypted for that vault\'s key as a new item, and keeps the original', async () => {
  const { page, key } = await target('work', alice)
  const { d, saved, calls } = deps({ work: page })
  expect(await transfer(d, vault('personal'), login, 'copy', 'work')).toEqual({ text: 'Copied to Work.' })
  expect(calls).toEqual(['fetch:work', 'save:work'])
  const [item] = saved
  expect(item && { ...item, keyId: typeof item.keyId, payload: typeof item.payload }).toEqual({ vault: 'work', expectedVersion: 7, keyId: 'string', keyVersion: 1, payload: 'string' })
  expect(readContents(() => key.decrypt(JSON.parse(item!.payload) as Ciphertext, { vaultId: key.vaultId, itemId: item!.keyId, keyVersion: 1, revision: 1 }))).toEqual(login)
  expect(item!.payload).not.toContain('pw-1')
})

it('moves by saving into the target first and deleting from the source second, and keeps both when the delete fails', async () => {
  const { page } = await target('work', alice)
  const moved = deps({ work: page })
  expect(await transfer(moved.d, vault('personal'), login, 'move', 'work')).toEqual({ text: 'Moved to Work.' })
  expect(moved.calls).toEqual(['fetch:work', 'save:work', 'remove'])
  const failed = deps({ work: page }, { remove: async () => { throw new Error('The vault changed') } })
  expect(await transfer(failed.d, vault('personal'), login, 'move', 'work')).toEqual({ text: 'Copied to Work, but it could not be removed from Personal, so both copies are kept: The vault changed', kept: true })
})

it('refuses to move out of a view-only vault, into a frozen one or into one whose owner is not verified, before anything is saved', async () => {
  const { page: frozen } = await target('work', alice, { rotationRequired: true })
  const { page: theirs } = await target('theirs', bob, { editors: ['alice'] })
  const run = async (source: ReturnType<typeof vault>, to: string, pages: Record<string, TargetPage>) => {
    const { d, saved } = deps(pages)
    const outcome = await transfer(d, source, login, 'move', to).then(() => 'done', (e: Error) => e.message)
    return [outcome, saved.length]
  }
  expect(await run(vault('personal', { owner: 'bob' }), 'work', { work: frozen })).toEqual(['Personal (view only)', 0])
  expect(await run(vault('personal'), 'work', { work: frozen })).toEqual(['Work (paused for key rotation)', 0])
  expect(await run(vault('personal'), 'theirs', { theirs })).toEqual([t('ownerKeyChanged'), 0])
})
