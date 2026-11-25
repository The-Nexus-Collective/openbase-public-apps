import { expect, test } from './fixtures'

test('registers and authenticates on https://webauthn.io', async ({ context, worker, seen }) => {
  await worker.evaluate(() => chrome.storage.local.set({ autoApprove: true }))
  const page = await context.newPage()
  await page.goto('https://webauthn.io/')
  const user = `vault-probe-${Date.now().toString(36)}`
  await page.locator('#input-email').fill(user)
  await page.locator('#register-button').click()
  await expect(page.locator('.alert')).toHaveText(/Success! Now try to authenticate/i)
  await expect(page.locator('.alert')).toHaveClass(/alert-success/)

  await page.locator('#login-button').click()
  await expect(page).toHaveURL('https://webauthn.io/profile')
  await expect(page.getByRole('heading', { name: "You're logged in!" })).toBeVisible()
  await expect(page.getByRole('heading', { name: `Credentials for ${user}` })).toBeVisible()
  await expect(page.getByText('0fc3929f-2742-4959-bc02-f46f71183eb3')).toBeVisible()
  await expect(page.getByText('synced passkey')).toBeVisible()

  const stored = await worker.evaluate(async () => ((await chrome.storage.session.get('passkeys')).passkeys ?? []) as { rpId: string }[])
  expect(stored.map((p) => p.rpId)).toEqual(['webauthn.io'])
  expect((await seen()).map((s) => `${s.kind}:${s.outcome}`)).toEqual(['conditional:passthrough', 'create:credential', 'get:credential'])
})
