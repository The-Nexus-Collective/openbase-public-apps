import type { Locator } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'

for (const mode of ['light', 'dark'] as const) {
  test(`Vault fields stay styled and search spans the popup in ${mode} mode`, async ({ openPopup }) => {
    const popup = await openPopup()
    await popup.emulateMedia({ colorScheme: mode })
    const background = mode === 'light' ? 'rgb(255, 255, 255)' : 'rgb(33, 33, 33)'
    const styledField = async (control: Locator) => {
      await expect(control).toHaveCSS('position', 'static')
      await expect(control).toHaveCSS('background-color', background)
      await expect(control).toHaveCSS('border-radius', '8px')
    }

    await popup.getByRole('button', { name: 'Connect', exact: true }).click()
    const masterPassword = popup.getByLabel('Master password')
    await styledField(masterPassword)
    await masterPassword.fill(OWNER.password)
    await popup.getByRole('button', { name: 'Unlock', exact: true }).click()

    const search = popup.getByRole('searchbox')
    await expect(search).toHaveCSS('background-color', background)
    await expect.poll(() => search.evaluate((el) => el.getBoundingClientRect().width === el.parentElement?.getBoundingClientRect().width)).toBe(true)
    await expect(popup.locator('.search-dock')).toHaveCSS('position', 'sticky')

    await popup.getByRole('button', { name: 'New item', exact: true }).click()
    const kind = popup.getByRole('combobox', { name: 'What kind of item?' })
    await styledField(kind)
    await kind.selectOption('note')
    await styledField(popup.getByLabel('Notes'))
  })
}
