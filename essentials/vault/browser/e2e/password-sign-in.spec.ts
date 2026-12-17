import type { Page } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { expect, offer, test } from './fixtures'
import { ORIGIN } from './server'

// Model the portal's password form without sending credentials to a server.
async function passwordForm(page: Page, result: 'success' | 'reject' | 'code' | 'outside' | 'reuse' | 'notice' | 'replace' | 'button') {
  await page.route(`${ORIGIN}/auth/signin`, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><form>
      <label>Email <input type="email" autocomplete="username" required></label>
      <label>Password <input type="password" autocomplete="current-password" required></label>
      <button type="submit">Sign in</button>
    </form><a href="/help">Help</a><button type="button" id="help">Help</button>`,
  }))
  for (const path of ['home', 'help']) {
    await page.route(`${ORIGIN}/${path}`, (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><h1>${path}</h1>` }))
  }
  await page.goto(`${ORIGIN}/auth/signin`)
  await page.locator('form').evaluate((form, outcome) => {
    document.getElementById('help')!.addEventListener('click', () => location.assign('/help'))
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      if (outcome === 'replace') {
        form.outerHTML = '<form><div role="alert">Rejected</div>' + form.innerHTML + '</form>'
      } else if (outcome === 'button') {
        form.insertAdjacentHTML('beforeend', '<div role="alert">Rejected</div>')
      } else if (outcome === 'notice') {
        form.insertAdjacentHTML('afterbegin', '<aside role="alert">New message</aside>')
      } else if (outcome === 'outside' || outcome === 'reuse') {
        const previous = form.querySelector('[role="alert"]')
        if (previous) previous.textContent = 'Rejected again'
        else form.insertAdjacentHTML(outcome === 'outside' ? 'beforebegin' : 'afterbegin', '<div role="alert">Rejected</div>')
      } else if (outcome === 'reject' && !form.querySelector('[role="alert"]')) {
        form.insertAdjacentHTML('afterbegin', '<div role="alert">Sign-in failed</div>')
      } else if (outcome === 'code' && !form.querySelector('[autocomplete="one-time-code"]')) {
        form.innerHTML = '<label>Code <input autocomplete="one-time-code" required></label><button type="submit">Sign in</button>'
      } else {
        location.assign('/home')
      }
    })
  }, result)
}

async function connect(popup: Page) {
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
  await popup.close()
}

async function reachCodeStep(page: Page) {
  await passwordForm(page, 'code')
  await page.getByLabel('Email').fill('new@example.test')
  await page.getByLabel('Password').pressSequentially('synthetic password')
  expect(offer(page)).toBeUndefined()
  await page.getByRole('button', { name: 'Sign in' }).click()
}

test('password sign-in offers an editable login only after the code step and redirect', async ({ context, openPopup, platform }) => {
  await connect(await openPopup())
  const page = await context.newPage()
  const versions = platform.items.map(({ version }) => version)
  await reachCodeStep(page)
  await page.getByLabel('Code').fill('123456')
  expect(offer(page)).toBeUndefined()
  await page.getByLabel('Code').press('Enter')
  await expect(page).toHaveURL(`${ORIGIN}/home`)
  await expect.poll(() => !!offer(page)).toBe(true)
  const prompt = offer(page)!
  await expect(prompt.getByRole('combobox', { name: 'Save in' })).toBeVisible()
  await prompt.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(prompt.getByLabel('Username')).toHaveValue('new@example.test')
  await prompt.getByRole('button', { name: 'Not now' }).click()
  await expect.poll(() => !!offer(page)).toBe(false)
  expect(platform.items.map(({ version }) => version)).toEqual(versions)
})

test('a retry with a changed password offers an update after redirect', async ({ context, openPopup, platform }) => {
  await connect(await openPopup())
  const page = await context.newPage()
  await passwordForm(page, 'reject')
  await page.getByLabel('Email').fill(platform.login.username)
  await page.getByLabel('Password').fill('rejected synthetic password')
  await page.getByLabel('Password').press('Enter')
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByLabel('Password').fill('replacement synthetic password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(`${ORIGIN}/home`)
  await expect.poll(() => !!offer(page)).toBe(true)
  const prompt = offer(page)!
  await expect(prompt.getByRole('radio', { name: 'Update Existing' })).toBeChecked()
  await expect(prompt.getByRole('button', { name: 'Update', exact: true })).toBeDisabled()
})

test('an unchanged login filled before a trusted submit needs no offer', async ({ context, openPopup, platform }) => {
  await connect(await openPopup())
  const page = await context.newPage()
  await passwordForm(page, 'success')
  await page.locator('form').evaluate((form, login) => {
    form.querySelector<HTMLInputElement>('[autocomplete=username]')!.value = login.username
    form.querySelector<HTMLInputElement>('[autocomplete=current-password]')!.value = login.password
  }, { username: platform.login.username, password: platform.login.password })
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(`${ORIGIN}/home`)
  await page.waitForTimeout(1000)
  expect(!!offer(page)).toBe(false)
})

for (const variant of ['outside', 'reuse', 'replace', 'button'] as const) {
  for (const known of [true, false]) {
    test(`${variant} alert then Help cannot trigger ${known ? 'update' : 'save'}`, async ({ context, openPopup, platform }) => {
      await connect(await openPopup())
      const page = await context.newPage()
      await passwordForm(page, variant)
      let prompts = 0
      page.on('framenavigated', (frame) => { if (frame.url().includes('/offer.html#')) prompts++ })
      await page.getByLabel('Email').fill(known ? platform.login.username : 'new@example.test')
      for (const message of variant === 'reuse' ? ['Rejected', 'Rejected again'] : ['Rejected']) {
        await page.getByLabel('Password').fill('synthetic ' + message)
        await page.getByLabel('Password').press('Enter')
        await expect(page.getByRole('alert')).toHaveText(message)
      }
      await page.getByRole(variant === 'button' ? 'button' : 'link', { name: 'Help' }).click()
      await expect(page).toHaveURL(`${ORIGIN}/help`)
      await page.waitForTimeout(1000)
      expect(prompts).toBe(0)
    })
  }
}

test('an unrelated alert does not cancel a successful sign-in', async ({ context }) => {
  const page = await context.newPage()
  await passwordForm(page, 'notice')
  await page.getByLabel('Email').fill('new@example.test')
  await page.getByLabel('Password').fill('synthetic password')
  await page.getByLabel('Password').press('Enter')
  await expect(page.getByRole('alert')).toHaveText('New message')
  await page.goto(`${ORIGIN}/home`)
  await expect.poll(() => !!offer(page)).toBe(true)
})

test('following Help after a rejected password never offers to save it', async ({ context }) => {
  const page = await context.newPage()
  await passwordForm(page, 'reject')
  await page.getByLabel('Email').fill('new@example.test')
  await page.getByLabel('Password').fill('rejected synthetic password')
  await page.getByLabel('Password').press('Enter')
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('link', { name: 'Help' }).click()
  await expect(page).toHaveURL(`${ORIGIN}/help`)
  // Allow the destination's delayed sign-in check to run.
  await page.waitForTimeout(1000)
  expect(!!offer(page)).toBe(false)
})
