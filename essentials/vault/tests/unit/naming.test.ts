import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { Identity, VaultKey, type LockedProfile } from '../../src/crypto/vault'
import { VaultSession } from '../../src/crypto/session'
import { nameVaults, type NamePage, type Naming } from '../../src/naming'
import { nameContext, sealLabel, type VaultLabel } from '../../src/sealing'

const password = new TextEncoder().encode('naming test master password')
let profile: LockedProfile, bob: Identity, mallory: Identity
const sessions: VaultSession[] = []
beforeAll(async () => {
  const created = await Identity.create('alice', password)
  profile = created.profile
  created.identity.lock()
  bob = (await Identity.create('bob', password)).identity
  mallory = (await Identity.create('mallory', password)).identity
}, 60_000)
afterEach(() => { vi.useRealTimers(); sessions.splice(0).forEach((session) => session.lock()) })

const label = (name: string): VaultLabel => ({ name, avatar: { color: 'teal', icon: 'code' } })
async function page(id: string, owner: Identity, reader: Identity, name: string, keyVersion = 1): Promise<NamePage> {
  const key = await VaultKey.create(`key-${id}`, keyVersion)
  const grant = owner.grant(key, reader.publicKey, { vaultId: key.vaultId, keyVersion, recipientId: reader.personId })
  const sealed = { vault: { id, owner: owner.personId, keyId: key.vaultId, keyVersion, encryptedName: sealLabel(key, label(name), nameContext({ keyId: key.vaultId, keyVersion })) }, grants: [{ wrappedKey: JSON.stringify(grant), keyVersion, sender: owner.personId }], senderPublicKey: owner.publicKey }
  key.lock()
  return sealed
}
async function setup(pages: (alice: Identity) => Promise<NamePage[]>, change: Partial<Naming> = {}) {
  const alice = await Identity.unlock(profile, 'alice', password)
  const session = new VaultSession(alice)
  sessions.push(session)
  const served = new Map((await pages(alice)).map((p) => [p.vault.id, p]))
  const names: Record<string, VaultLabel> = {}
  const asked: string[] = []
  const told: string[][] = []
  const naming: Naming = {
    session, asked: new Set(), trusted: new Map(), labels: () => names, current: () => true,
    fetch: async (vault) => { asked.push(vault); return served.get(vault)! },
    remember: (found) => { told.push(Object.keys(found)); Object.assign(names, found) },
    ...change,
  }
  const listed = [...served.values()].map((p) => ({ id: p.vault.id, owner: p.vault.owner }))
  return { session, naming, names, asked, told, listed, served }
}

it('names the member\'s own vaults and those of a verified owner, and never asks about an unverified owner\'s vault until that owner is verified', async () => {
  const { naming, names, asked, told, listed } = await setup(async (alice) => [await page('own', alice, alice, 'Employee'), await page('theirs', bob, alice, 'aws')])
  await nameVaults(listed, naming)
  expect(names).toEqual({ own: label('Employee') })
  expect(asked).toEqual(['own'])
  naming.trusted.set('bob', bob.publicKey)
  await nameVaults(listed, naming)
  expect(names).toEqual({ own: label('Employee'), theirs: label('aws') })
  expect(asked).toEqual(['own', 'theirs'])
  await nameVaults(listed, naming)
  expect(asked).toEqual(['own', 'theirs'])
  expect(told).toEqual([['own'], ['theirs']])
}, 60_000)

it('stores no name when the session was replaced or locked while the answer was on its way', async () => {
  const replaced = await setup(async (alice) => [await page('own', alice, alice, 'Employee')], { current: () => false })
  await nameVaults(replaced.listed, replaced.naming)
  expect(replaced.names).toEqual({})
  const locked = await setup(async (alice) => [await page('own', alice, alice, 'Employee')])
  const answer = locked.naming.fetch
  locked.naming.fetch = async (vault) => { const served = await answer(vault); locked.session.lock(); return served }
  await nameVaults(locked.listed, locked.naming)
  expect(locked.names).toEqual({})

  let alive = true
  const left = await setup(async (alice) => Promise.all(Array.from({ length: 9 }, (_, i) => page(`v${i}`, alice, alice, `n${i}`))), { current: () => alive })
  const serve = left.naming.fetch
  left.naming.fetch = async (vault) => { if (vault === 'v8') alive = false; return serve(vault) }
  await nameVaults(left.listed, left.naming)
  expect(left.asked).toHaveLength(9)
  expect(left.told).toEqual([])
  expect(left.names).toEqual({})
}, 60_000)

it('stores no name from an answer for another vault, from a key that is not the verified owner\'s, or from an older key than one already seen', async () => {
  const swapped = await setup(async (alice) => [await page('own', alice, alice, 'Employee'), await page('other', alice, alice, 'Decoy')])
  swapped.naming.fetch = async () => swapped.served.get('other')!
  await nameVaults([{ id: 'own', owner: 'alice' }], swapped.naming)
  expect(swapped.names).toEqual({})
  expect(swapped.told).toEqual([])

  const forged = await setup(async (alice) => {
    const served = await page('theirs', mallory, alice, 'aws')
    return [{ ...served, vault: { ...served.vault, owner: 'bob' }, grants: [{ ...served.grants[0]!, sender: 'bob' }] }]
  }, { trusted: new Map([['bob', bob.publicKey]]) })
  await nameVaults(forged.listed, forged.naming)
  expect(forged.asked).toEqual(['theirs'])
  expect(forged.names).toEqual({})

  const rolledBack = await setup(async (alice) => [await page('own', alice, alice, 'Old name')])
  rolledBack.session.observe('key-own', 2)
  await nameVaults(rolledBack.listed, rolledBack.naming)
  expect(rolledBack.names).toEqual({})
}, 60_000)

it('keeps a name that arrived meanwhile, and a failed or unreadable answer leaves that vault unnamed without stopping the others', async () => {
  const kept = await setup(async (alice) => [await page('own', alice, alice, 'Stale')])
  const answer = kept.naming.fetch
  kept.naming.fetch = async (vault) => { const served = await answer(vault); kept.names.own = label('Fresh'); return served }
  await nameVaults(kept.listed, kept.naming)
  expect(kept.names).toEqual({ own: label('Fresh') })

  const partial = await setup(async (alice) => [await page('down', alice, alice, 'a'), await page('broken', alice, alice, 'b'), await page('fine', alice, alice, 'c')])
  const serve = partial.naming.fetch
  partial.naming.fetch = async (vault) => {
    if (vault === 'down') throw new Error('offline')
    const served = await serve(vault)
    return vault === 'broken' ? { ...served, vault: { ...served.vault, encryptedName: 'not json' } } : served
  }
  await nameVaults(partial.listed, partial.naming)
  expect(partial.names).toEqual({ fine: label('c') })
}, 60_000)

it('asks about at most eight vaults at a time, skips vaults that already have a name, and hands over every name it found in one go', async () => {
  let open = 0, most = 0
  const many = await setup(async (alice) => Promise.all(Array.from({ length: 20 }, (_, i) => page(`v${i}`, alice, alice, `n${i}`))))
  const serve = many.naming.fetch
  many.naming.fetch = async (vault) => {
    most = Math.max(most, ++open)
    await new Promise((done) => setTimeout(done, 5))
    open--
    return serve(vault)
  }
  many.names.v0 = label('known')
  await nameVaults(many.listed, many.naming)
  expect(most).toBe(8)
  expect(many.asked).not.toContain('v0')
  expect(many.told).toHaveLength(1)
  expect(many.told[0]).toHaveLength(19)
  expect(Object.keys(many.names)).toHaveLength(20)
  expect(many.names.v7).toEqual(label('n7'))
}, 60_000)

it('gives up on a vault whose answer has not come after ten seconds and still hands over the others', async () => {
  const slow = await setup(async (alice) => [await page('fine', alice, alice, 'a'), await page('silent', alice, alice, 'b')])
  const serve = slow.naming.fetch
  slow.naming.fetch = (vault) => vault === 'silent' ? new Promise(() => {}) : serve(vault)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const run = nameVaults(slow.listed, slow.naming)
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
  await vi.advanceTimersByTimeAsync(9_999)
  expect(slow.told).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  await run
  expect(slow.told).toEqual([['fine']])
  expect(slow.names).toEqual({ fine: label('a') })
}, 60_000)
