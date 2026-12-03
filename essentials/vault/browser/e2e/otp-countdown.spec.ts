import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'

test('the fixture item counts down without reopening the popup', async ({ openPopup }) => {
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await popup.getByRole('button', { name: /Example login/ }).first().click()
  const display = popup.getByRole('group', { name: 'One-time code' }).locator('.secret')
  const countdown = async () => (await display.textContent())?.match(/·\s*(\d+)\s*sec/)?.[1] ?? null
  let first: string | null = null
  await expect.poll(async () => { first = await countdown(); return first }).not.toBeNull()
  await expect.poll(async () => {
    const current = await countdown()
    return current !== null && current !== first
  }, { timeout: 3500 }).toBe(true)
})
