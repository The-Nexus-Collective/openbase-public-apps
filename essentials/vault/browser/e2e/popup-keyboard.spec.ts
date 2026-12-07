import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'

test('Vault search supports keyboard navigation and keeps its query on Back, but not after locking', async ({ openPopup }) => {
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  // The Mac handoff button can appear beside the password form after locking.
  const unlock = async () => {
    await popup.getByLabel('Master password').fill(OWNER.password)
    await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  }
  await unlock()
  const search = popup.getByRole('searchbox', { name: 'Search all vaults' })
  const bank = popup.getByRole('button', { name: /Bank/ })
  const example = popup.getByRole('button', { name: /Example login/ }).first()
  await search.fill('ana')
  await expect(bank).toBeVisible()
  await expect(example).toBeVisible()
  await search.press('ArrowDown')
  await expect(bank).toBeFocused()
  await popup.keyboard.press('ArrowDown')
  await expect(example).toBeFocused()
  await popup.keyboard.press('ArrowUp')
  await expect(bank).toBeFocused()
  await popup.keyboard.press('ArrowUp')
  await expect(search).toBeFocused()
  await popup.keyboard.press('Enter')
  await expect(popup.getByRole('heading', { name: 'Bank', exact: true })).toBeVisible()
  await popup.getByRole('button', { name: 'Back' }).click()
  await expect(search).toHaveValue('ana')
  await expect(search).toBeFocused()
  await expect(popup.getByRole('button', { name: /Travel card/ })).toHaveCount(0)
  await expect(example).toBeVisible()
  await search.press('ArrowUp')
  await expect(example).toBeFocused()
  await popup.keyboard.press('Enter')
  await expect(popup.getByRole('heading', { name: 'Example login', exact: true })).toBeVisible()
  await popup.getByRole('button', { name: 'Back' }).click()
  await popup.getByRole('button', { name: 'Lock', exact: true }).click()
  await unlock()
  await expect(search).toHaveValue('')
})

test('Vault search stays visible while the list scrolls', async ({ openPopup }) => {
  const popup = await openPopup()
  await popup.setViewportSize({ width: 360, height: 190 })
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  const search = popup.getByRole('searchbox', { name: 'Search all vaults' })
  await expect(popup.getByRole('button', { name: /Travel card/ })).toBeVisible()
  const scrollTop = await popup.evaluate(() => {
    const page = document.scrollingElement!
    page.scrollTop = page.scrollHeight
    return page.scrollTop
  })
  expect(scrollTop).toBeGreaterThan(0)
  await expect(search).toBeInViewport({ ratio: 1 })
})
