import { OWNER } from '../fixtures/platform'
import { fakeMac } from './fake-mac'
import { expect, test } from './fixtures'

test('authorized Mac unlock opens Chrome Vault without its password form', async ({ openPopup, worker }) => {
  await fakeMac(worker, 'approved')
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByRole('button', { name: 'Unlock with Vault for Mac', exact: true }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
  await expect(popup.getByLabel('Master password')).toHaveCount(0)
})

for (const outcome of ['cancelled', 'not_running'] as const) {
  test(`Mac unlock ${outcome} leaves the extension locked and offers its password fallback`, async ({ openPopup, worker }) => {
    await fakeMac(worker, outcome)
    const popup = await openPopup()
    await popup.getByRole('button', { name: 'Connect', exact: true }).click()
    await popup.getByRole('button', { name: 'Unlock with Vault for Mac', exact: true }).click()
    await expect(popup.getByText(outcome === 'cancelled' ? 'The Mac unlock request was cancelled. Vault is still locked.' : /Can’t connect to Vault for Mac/)).toBeVisible()
    await expect(popup.getByRole('searchbox')).toHaveCount(0)
    await popup.getByLabel('Master password').fill(OWNER.password)
    await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
    await expect(popup.getByRole('searchbox')).toBeVisible()
  })
}

for (const outcome of ['no_match', 'different_identity'] as const) {
  test(`an earlier screen lock and ${outcome} can display both messages without a fresh lock`, async ({ openPopup, worker }) => {
    await fakeMac(worker, outcome)
    const setup = await openPopup()
    await setup.getByRole('button', { name: 'Connect', exact: true }).click()
    await expect(setup.getByLabel('Master password')).toBeVisible()
    await setup.close()
    await worker.evaluate(() => chrome.storage.session.set({ lockReason: 'screen' }))
    const popup = await openPopup()
    await popup.getByRole('button', { name: 'Unlock with Vault for Mac', exact: true }).click()
    await expect(popup.getByText('Vault locked itself when your screen locked.')).toBeVisible()
    await expect(popup.getByText(/Vault for Mac couldn’t open these workspaces/)).toBeVisible()
    await expect(popup.getByRole('searchbox')).toHaveCount(0)
  })
}
