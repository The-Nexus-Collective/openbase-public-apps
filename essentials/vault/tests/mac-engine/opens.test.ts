import { it } from 'vitest'
import { TEST_PAGE_SIZE } from '@openbase/app-sdk/testing'
import { describeEngine, macEngine } from './engine'

describeEngine('Vault for Mac engine against the Vault actions', () => {
  const mac = macEngine()
  it('opens a shared vault after verifying its owner and reads every page of it', async () => {
    const [personal, shared] = await Promise.all([mac.personal(1), mac.shared(TEST_PAGE_SIZE + 1)])
    await mac.run('opens_a_shared_vault_after_verifying_its_owner_and_reads_every_page', { personal, shared })
  })
})
