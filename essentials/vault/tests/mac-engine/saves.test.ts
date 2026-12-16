import { it } from 'vitest'
import { describeEngine, macEngine } from './engine'

describeEngine('Vault for Mac engine against the Vault actions', () => {
  const mac = macEngine()
  it('saves, edits and deletes items another Mac reads', async () => {
    await mac.run('saves_edits_and_deletes_items_another_mac_reads', { shared: await mac.shared(1) })
  })
})
