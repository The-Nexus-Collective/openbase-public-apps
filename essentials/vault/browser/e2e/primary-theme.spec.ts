import { expect, test } from './fixtures'
import { ORIGIN } from './server'

for (const mode of ['light', 'dark'] as const) {
  test(`primary buttons follow the OpenBase ${mode} palette in the popup and prompt`, async ({ context, openPopup }) => {
    const popup = await openPopup()
    await popup.emulateMedia({ colorScheme: mode })
    const connect = popup.getByRole('button', { name: 'Connect', exact: true })
    const background = mode === 'light' ? 'rgb(37, 99, 235)' : 'rgb(250, 250, 250)'
    const foreground = mode === 'light' ? 'rgb(248, 250, 252)' : 'rgb(20, 20, 20)'
    await expect(connect).toHaveCSS('background-color', background)
    await expect(connect).toHaveCSS('color', foreground)
    await popup.close()

    const page = await context.newPage()
    // The toolbar follows the system; the embedded prompt follows the
    // website that displays it, which is the post-submit destination.
    await page.emulateMedia({ colorScheme: mode === 'dark' ? 'light' : 'dark' })
    await page.route((url) => url.origin === ORIGIN && url.pathname === '/register', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><style>:root{color-scheme:${mode}}</style><p>Fixture account created.</p>`,
      }),
    )
    await page.goto(`${ORIGIN}/forms/signup.html`)
    await page.locator('#user').fill('new@example.com')
    await page.locator('#pass').fill('fixture password')
    await page.locator('#confirm').fill('fixture password')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect.poll(() => page.frames().some((frame) => frame.url().includes('/offer.html#'))).toBe(true)
    const offer = page.frames().find((frame) => frame.url().includes('/offer.html#'))!
    const unlock = offer.getByRole('button', { name: 'Unlock Vault', exact: true })
    await expect(unlock).toHaveCSS('background-color', background)
    await expect(unlock).toHaveCSS('color', foreground)
  })
}
