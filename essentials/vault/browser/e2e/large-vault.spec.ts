import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'

test.use({ extraItems: 4996 })

test('measures the visible Chrome Vault list with 5,000 synthetic items', async ({ context, openPopup }) => {
  await context.newPage()
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  const started = Date.now()
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('button', { name: /Synthetic entry 0001/ })).toBeVisible({ timeout: 15_000 })
  const rows = popup.locator('.item-row-line')
  await expect(rows).toHaveCount(50)
  const rendered = await rows.count()
  console.info(JSON.stringify({ items: 5000, popupRows: rendered, unlockToFirstRowsMs: Date.now() - started }))
  await popup.getByRole('button', { name: 'Show more items' }).click()
  await expect(rows).toHaveCount(100)
  await popup.getByRole('searchbox').fill('benchmark needle')
  await expect(popup.getByRole('button', { name: /Synthetic entry 4996/ })).toBeVisible()
  await expect(rows).toHaveCount(1)
})
