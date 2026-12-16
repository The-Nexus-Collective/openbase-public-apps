import { expect, it } from 'vitest'
import { describeEngine, macEngine, type Made } from './engine'

describeEngine('Vault for Mac engine against the Vault actions', () => {
  const mac = macEngine()
  it('rotates a vault’s key after a revoke, resumes the rotation on another Mac, and the web opens it with the new key', async () => {
    const { owner } = mac.people
    const made = await mac.run<Made>('the_mac_rotates_a_vault_after_a_revoke_and_the_web_opens_it')
    await mac.opened(owner, made, 2)
    const vault = (await owner.api.collection('vaults').get(made.id))!
    expect({ editors: vault.editors, viewers: vault.viewers, rotationRequired: vault.rotationRequired }).toEqual({ editors: [], viewers: [owner.identity.personId], rotationRequired: false })
  })
})
