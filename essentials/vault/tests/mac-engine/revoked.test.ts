import { it } from 'vitest'
import { describeEngine, macEngine } from './engine'

describeEngine('Vault for Mac engine against the Vault actions', () => {
  const mac = macEngine()
  it('loses a revoked vault on every Mac and keeps the others', async () => {
    const [personal, shared] = await Promise.all([mac.personal(0), mac.shared(1)])
    await mac.run('loses_a_revoked_vault_on_every_mac', { personal, shared })
  })
})
