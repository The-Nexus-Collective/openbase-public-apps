import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'

test('Vault item rows show a local monogram, actual type, vault, and favorite', async ({ openPopup }) => {
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()

  const card = popup.getByRole('button', { name: /Travel card/ })
  await expect(card).toContainText('Credit card · Personal')
  await expect(card).not.toContainText('Secure note')
  await expect(card.locator('.item-avatar')).toHaveText('T')
  await expect(card.getByRole('img', { name: 'Favorite' })).toBeVisible()

  const login = popup.getByRole('button', { name: /Example login/ }).first()
  await expect(login).toContainText('ana@example.com')
  await expect(login).toContainText('Login · Personal')
  await expect(login.getByRole('img', { name: 'Favorite' })).toHaveCount(0)

  const search = popup.getByRole('searchbox', { name: 'Search all vaults' })
  await search.fill('Travel card')
  await expect(card.getByRole('img', { name: 'Favorite' })).toBeVisible()
  await expect(login).toHaveCount(0)
})
