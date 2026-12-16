import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'

test('popup search matches websites, tags and notes without displaying them', async ({ context, openPopup }) => {
  await context.newPage()
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  const search = popup.getByRole('searchbox', { name: 'Search all vaults' })
  await expect(popup.getByRole('heading', { name: 'All items' })).toBeVisible()
  const entry = popup.getByRole('button', { name: /Bank/ })
  const verification = popup.getByRole('button', { name: /From Marta · check to open/ })
  await expect(verification).toBeVisible()

  for (const term of ['BANK.example.org', 'backup.example.net', 'family-finance', 'Quarterly statement']) {
    await search.fill(term)
    await expect(entry).toBeVisible()
    await expect(verification).toHaveCount(0)
    await expect(popup.getByRole('button', { name: /Example login/ })).toHaveCount(0)
  }
  await expect(popup.getByText('Quarterly statement', { exact: true })).toHaveCount(0)

  await search.fill('bank-password')
  await expect(popup.getByText(/Nothing matches/)).toBeVisible()
  await expect(entry).toHaveCount(0)
  await expect(verification).toHaveCount(0)

  await search.clear()
  await expect(verification).toBeVisible()
})
