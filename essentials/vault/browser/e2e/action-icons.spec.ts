import type { Locator } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { translator } from '../src/strings'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

async function expectIcon(button: Locator, label: string) {
  await expect(button).toBeVisible()
  await expect(button).toHaveAttribute('title', label)
  await expect(button).toHaveText('')
  await expect(button.locator('svg')).toHaveAttribute('aria-hidden', 'true')
}

for (const locale of ['en', 'de', 'pl', 'nb']) {
  test.describe(locale, () => {
    test.use({ workspaceLocale: locale })
    test('popup action icons have localized names and leave room for the item title', async ({ context, openPopup }) => {
      const site = await context.newPage()
      await site.goto(`${ORIGIN}/forms/login.html`)
      const { t } = translator(locale)
      const popup = await openPopup()
      await popup.getByRole('button', { name: 'Connect', exact: true }).click()
      await popup.getByLabel(t('masterPassword')).fill(OWNER.password)
      await popup.getByRole('button', { name: t('unlock'), exact: true }).click()
      const button = (name: string) => popup.getByRole('button', { name, exact: true })

      await expectIcon(button(t('settings')), t('settings'))
      await expectIcon(button(t('lock')), t('lock'))
      await popup.getByRole('button', { name: /Example login/ }).first().click()
      const header = popup.locator('header')
      const title = header.getByRole('heading', { name: 'Example login' })
      await expect(title).toHaveCSS('white-space', 'normal')
      await expect(header.getByRole('button', { name: t('fill'), exact: true })).toHaveCount(0)
      await expect(button(t('fill'))).toHaveText(t('fill'))
      await expectIcon(button(t('back')), t('back'))
      await expectIcon(button(t('show')), t('show'))
      await expectIcon(button(t('copyPassword')), t('copyPassword'))
      await expectIcon(button(t('copyUsername')), t('copyUsername'))
      await expectIcon(button(t('copyCode')), t('copyCode'))
      await button(t('show')).press('Enter')
      await expectIcon(button(t('hide')), t('hide'))
      await button(t('back')).click()
      await expect(button(t('settings'))).toBeVisible()
    })
  })
}
