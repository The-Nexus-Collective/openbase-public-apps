import { it } from 'vitest'
import { describeEngine, macEngine } from './engine'

describeEngine('Vault for Mac engine against the Vault actions', () => {
  const mac = macEngine()
  it('restores deleted items and older versions', async () => {
    await mac.run('restores_deleted_items_and_older_versions', { shared: await mac.shared(2) })
  })
})
