import { expect, test } from './fixtures'

test('popup height follows its content, not the window', async ({ openPopup }) => {
  const popup = await openPopup()
  await expect(popup.locator('.popup')).toBeVisible()
  await popup.setViewportSize({ width: 380, height: 150 })
  const box = await popup.locator('.popup').evaluate((element) => ({ client: element.clientHeight, scroll: element.scrollHeight }))
  expect(box.scroll).toBeGreaterThan(150)
  expect(box.client).toBe(box.scroll)
})
