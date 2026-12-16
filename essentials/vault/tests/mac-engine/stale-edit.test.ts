import { it } from 'vitest'
import { describeEngine, macEngine } from './engine'

describeEngine('Vault for Mac engine against the Vault actions', () => {
  const mac = macEngine()
  it('refuses an edit against a stale vault and saves it after a reload', async () => {
    await mac.run('refuses_an_edit_against_a_stale_vault_and_saves_it_after_a_reload', { shared: await mac.shared(2) })
  })
})
