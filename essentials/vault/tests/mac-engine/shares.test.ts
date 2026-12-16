import { expect, it } from 'vitest'
import { EMPTY } from '../../src/item'
import { encrypt } from '../../src/sealing'
import { describeEngine, macEngine, type Made } from './engine'

describeEngine('Vault for Mac engine against the Vault actions', () => {
  const mac = macEngine()
  it('creates and shares a vault the web opens, and keeps a viewer from writing to it', async () => {
    const { me, owner } = mac.people
    const made = await mac.run<Made>('the_mac_creates_and_shares_a_vault_the_web_opens')
    const key = await mac.opened(owner, made, 1)
    const vault = (await owner.api.collection('vaults').get(made.id))!
    expect({ owner: vault.owner, editors: vault.editors, viewers: vault.viewers }).toEqual({ owner: me.identity.personId, editors: [], viewers: [owner.identity.personId] })
    const keyId = crypto.randomUUID()
    const payload = encrypt(key, { ...EMPTY, title: 'Viewer write' }, { vaultId: key.vaultId, itemId: keyId, keyVersion: 1, revision: 1 })
    await expect(owner.api.action('saveItem', { vault: made.id, expectedVersion: vault.version, keyId, keyVersion: 1, payload })).rejects.toThrow(/permission/)
  })
})
