import { base64urlnopad } from '@scure/base'
import type { Page, Worker } from '@playwright/test'
import { Identity } from '../../src/crypto/vault'
import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN, SECOND_WORKSPACE } from './server'

type Outcome = 'approve' | 'selectSecond' | 'stale' | 'invalid' | 'other' | 'event' | 'cancelled' | 'no_match' | 'disconnect'
type Control = { launches?: number; requested?: number; answer?: (outcome: Outcome) => void }

async function deferMac(worker: Worker) {
  const identity = await Identity.unlock(OWNER.profile, OWNER.personId, new TextEncoder().encode(OWNER.password))
  const secret = base64urlnopad.encode(identity.exportSecret())
  identity.lock()
  await worker.evaluate(({ personId, publicKey, secret, second }) => {
    const control = globalThis as Control
    chrome.runtime.getPlatformInfo = (() => Promise.resolve({ os: 'mac', arch: 'arm', nacl_arch: 'arm' })) as typeof chrome.runtime.getPlatformInfo
    chrome.runtime.connectNative = (() => {
      const messages: Array<(message: unknown) => void> = []
      const disconnects: Array<() => void> = []
      const tell = (reply: unknown) => messages.forEach((listener) => listener(reply))
      return {
        onMessage: { addListener: (listener: (message: unknown) => void) => messages.push(listener) },
        onDisconnect: { addListener: (listener: () => void) => disconnects.push(listener) },
        disconnect: () => disconnects.forEach((listener) => listener()),
        postMessage(message: { type: string; icon: boolean; requestId: string; origin: string; people: Array<{ workspace: string; personId: string; publicKey: string }> }) {
          if (message.type === 'launch_paired') {
            control.launches = (control.launches ?? 0) + 1
            return queueMicrotask(() => tell({ type: 'ready' }))
          }
          if (message.type !== 'unlock_scoped_interactive') return queueMicrotask(() => tell({ type: 'needs_unlock' }))
          control.requested = message.people.filter((p) => p.personId === personId && p.publicKey === publicKey).length
          control.answer = (outcome) => {
            if (outcome === 'event') return tell({ type: 'unlocked' })
            if (outcome === 'disconnect') return disconnects.forEach((listener) => listener())
            if (outcome === 'cancelled' || outcome === 'no_match') return tell({ type: outcome })
            if (outcome === 'stale') tell({ type: 'locked' })
            const approved = outcome === 'selectSecond' ? message.people.filter((p) => p.workspace === second) : message.people
            tell({ type: 'identities', requestId: message.requestId, origin: message.origin, identities: approved.map(({ workspace }) => ({
              workspace,
              personId: outcome === 'other' ? 'different_identity' : personId,
              secret: outcome === 'invalid' ? 'invalid' : secret,
            })), idleSeconds: 30 })
          }
        },
      }
    }) as unknown as typeof chrome.runtime.connectNative
  }, { personId: OWNER.personId, publicKey: OWNER.publicKey, secret, second: SECOND_WORKSPACE.slug })
}

const requested = (worker: Worker) => worker.evaluate(() => (globalThis as Control).requested)
const answer = (worker: Worker, outcome: Outcome) => worker.evaluate((value) => (globalThis as Control).answer!(value), outcome)
const unlockedCount = (worker: Worker) => worker.evaluate(async () => Object.keys((await chrome.storage.session.get('unlocked')).unlocked ?? {}).length)

async function connectWithPassword(popup: Page) {
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
}

async function connectAndLockBoth(popup: Page, selectSecondWorkspace: () => void) {
  await connectWithPassword(popup)
  await popup.getByRole('button', { name: 'Settings' }).click()
  selectSecondWorkspace()
  await popup.getByRole('button', { name: 'Connect another workspace' }).click()
  await expect(popup.getByText(SECOND_WORKSPACE.name, { exact: true }).first()).toBeVisible()
  await popup.getByRole('button', { name: 'Back', exact: true }).click()
  await popup.getByRole('button', { name: 'Lock', exact: true }).click()
  await expect(popup.getByLabel('Master password')).toBeVisible()
}

test.describe('when Chrome loses focus', () => {
  test.use({ twoWorkspaces: true, actionTimeout: 15_000 })
  test('the worker accepts both already open Mac sessions after the popup closes', async ({ worker, openPopup, workspacePlatforms }) => {
    await deferMac(worker)
    const popup = await openPopup()
    await connectAndLockBoth(popup, workspacePlatforms.selectSecondWorkspace)
    await popup.getByRole('button', { name: 'Unlock with Vault for Mac', exact: true }).click()
    await expect.poll(() => requested(worker)).toBe(2)
    await popup.close()
    await answer(worker, 'approve')
    await expect.poll(() => unlockedCount(worker)).toBe(2)
    await expect((await openPopup()).getByRole('searchbox')).toBeVisible()
  })
})

for (const [outcome, banner] of [
  ['stale', /lock or workspace changed/],
  ['invalid', /couldn’t verify the response/],
  ['other', /couldn’t open these workspaces/],
] as const) {
  test(`${outcome} reply keeps Chrome locked and allows manual unlock`, async ({ worker, openPopup }) => {
    await deferMac(worker)
    const popup = await openPopup()
    await popup.getByRole('button', { name: 'Connect', exact: true }).click()
    await popup.getByRole('button', { name: 'Unlock with Vault for Mac', exact: true }).click()
    await expect.poll(() => requested(worker)).toBe(1)
    await answer(worker, outcome)
    await expect(popup.getByText(banner)).toBeVisible()
    expect(await unlockedCount(worker)).toBe(0)
    await popup.getByLabel('Master password').fill(OWNER.password)
    await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
    await expect(popup.getByRole('searchbox')).toBeVisible()
  })
}

const launches = (worker: Worker) => worker.evaluate(() => (globalThis as Control).launches ?? 0)
const fieldMenu = (page: Page) => page.frames().find((frame) => frame.url().includes('/menu.html#'))

async function clickIcon(page: Page) {
  const box = (await page.locator('#user').boundingBox())!
  await page.mouse.click(box.x + box.width - 15, box.y + box.height / 2)
}

async function startWithIcon(page: Page, worker: Worker, openPopup: () => Promise<Page>) {
  await deferMac(worker)
  await page.goto(ORIGIN + '/forms/login.html')
  const setup = await openPopup()
  await setup.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(setup.getByText(/Vault for Mac is locked/)).toBeVisible()
  await setup.close()
  await page.bringToFront()
  await page.locator('#user').focus()
  await expect(page.locator('vault-for-chrome')).toHaveCount(1)
  expect(await launches(worker)).toBe(0)
  expect(await requested(worker)).toBeUndefined()
  await clickIcon(page)
  await expect.poll(() => requested(worker)).toBe(1)
  expect(await launches(worker)).toBe(1)
}

test('the icon goes straight to the paired app and restores only site matches without filling', async ({ context, worker, openPopup }) => {
  const page = await context.newPage()
  await startWithIcon(page, worker, openPopup)
  expect(context.pages().filter((tab) => tab.url().includes('inline-unlock'))).toHaveLength(0)
  await answer(worker, 'approve')
  await expect.poll(() => !!fieldMenu(page)).toBe(true)
  await expect(fieldMenu(page)!.getByText('Example login')).toBeVisible()
  await expect(fieldMenu(page)!.getByText(/Bank/)).toHaveCount(0)
  await expect(page.locator('#user')).toHaveValue('')
  await expect(page.locator('#pass')).toHaveValue('')
  await expect((await openPopup()).getByRole('searchbox')).toBeVisible()
})

test('icon approval does not restore a replaced field', async ({ context, worker, openPopup }) => {
  const page = await context.newPage()
  await startWithIcon(page, worker, openPopup)
  await page.locator('#user').evaluate((input) => input.replaceWith(input.cloneNode()))
  await answer(worker, 'approve')
  await expect((await openPopup()).getByLabel('Master password')).toBeVisible()
  expect(await unlockedCount(worker)).toBe(0)
  await expect(page.locator('#user')).toHaveValue('')
  expect(fieldMenu(page)).toBeUndefined()
})

test('a cancelled icon request offers recovery and retries only on another click', async ({ context, worker, openPopup }) => {
  const page = await context.newPage()
  await startWithIcon(page, worker, openPopup)
  await answer(worker, 'cancelled')
  await expect.poll(() => !!fieldMenu(page)).toBe(true)
  await expect(fieldMenu(page)!.getByRole('button', { name: 'Unlock Vault' })).toBeVisible()
  expect(await unlockedCount(worker)).toBe(0)
  expect(await launches(worker)).toBe(1)
  await clickIcon(page)
  await expect.poll(() => launches(worker)).toBe(2)
  await answer(worker, 'approve')
  await expect.poll(() => unlockedCount(worker)).toBe(1)
})

test('manual Chrome lock requires its unlock control even when clicking a login icon', async ({ context, worker, openPopup }) => {
  await deferMac(worker)
  const popup = await openPopup()
  await connectWithPassword(popup)
  await popup.getByRole('button', { name: 'Lock', exact: true }).click()
  await expect(popup.getByLabel('Master password')).toBeVisible()
  await popup.close()
  const page = await context.newPage()
  await page.goto(ORIGIN + '/forms/login.html')
  await page.locator('#user').focus()
  await clickIcon(page)
  await expect.poll(() => !!fieldMenu(page)).toBe(true)
  await expect(fieldMenu(page)!.getByRole('button', { name: 'Unlock Vault' })).toBeVisible()
  expect(await launches(worker)).toBe(0)
  expect(await requested(worker)).toBeUndefined()
  expect(await unlockedCount(worker)).toBe(0)
})

async function partial(page: Page, worker: Worker, popup: Page, next: () => void) {
  await connectWithPassword(popup)
  await popup.getByRole('button', { name: 'Settings' }).click()
  next()
  await popup.getByRole('button', { name: 'Connect another workspace' }).click()
  await expect(popup.getByText(SECOND_WORKSPACE.name, { exact: true }).first()).toBeVisible()
  await popup.close()
  expect(await unlockedCount(worker)).toBe(1)
  await page.goto(ORIGIN + '/forms/login.html')
  await page.bringToFront()
  await page.locator('#user').focus()
  await expect(page.locator('vault-for-chrome')).toHaveCount(1)
  await clickIcon(page)
  await expect.poll(() => requested(worker)).toBe(1)
}

async function recoverOtherWorkspace(page: Page, worker: Worker) {
  expect(await unlockedCount(worker)).toBe(1)
  await expect(fieldMenu(page)!.getByText(/Bridge Workspace|Example login/)).toHaveCount(0)
  const opening = page.context().waitForEvent('page', (p) => p.url().includes('inline-unlock='))
  await fieldMenu(page)!.getByRole('button', { name: 'Unlock other workspaces' }).click()
  const panel = await opening
  const closed = panel.waitForEvent('close')
  await panel.getByLabel('Master password').fill(OWNER.password)
  await panel.getByRole('button', { name: 'Unlock', exact: true }).click()
  await closed
}

async function expectOtherLogin(page: Page, worker: Worker) {
  await expect.poll(() => unlockedCount(worker)).toBe(2)
  await expect.poll(() => !!fieldMenu(page)).toBe(true)
  await expect(fieldMenu(page)!.getByText('Example login')).toBeVisible()
  await expect(page.locator('#user')).toHaveValue('')
  await expect(page.locator('#pass')).toHaveValue('')
}

async function startTwoLocked(page: Page, worker: Worker, popup: Page, next: () => void) {
  await connectAndLockBoth(popup, next)
  await popup.close()
  await page.goto(ORIGIN + '/forms/login.html')
  await page.bringToFront()
  await page.locator('#user').click()
  await expect.poll(() => !!fieldMenu(page)).toBe(true)
  const opening = page.context().waitForEvent('page', (p) => p.url().includes('inline-unlock='))
  await fieldMenu(page)!.getByRole('button', { name: 'Unlock Vault', exact: true }).click()
  const panel = await opening
  await panel.getByRole('button', { name: 'Unlock with Vault for Mac', exact: true }).click()
  await expect.poll(() => requested(worker)).toBe(2)
  return panel
}

test.describe('two locked workspaces with the same person and key', () => {
  test.use({ twoWorkspaces: true, siteUrl: 'https://other.invalid/', secondSiteUrl: ORIGIN + '/login' })

  test('only the Mac selection opens and returns to the original empty form', async ({ context, worker, openPopup, workspacePlatforms }) => {
    await deferMac(worker)
    const page = await context.newPage()
    const panel = await startTwoLocked(page, worker, await openPopup(), workspacePlatforms.selectSecondWorkspace)
    const closed = panel.waitForEvent('close')
    await answer(worker, 'selectSecond')
    await closed
    const slugs = await worker.evaluate(async () => Object.keys((await chrome.storage.session.get('unlocked')).unlocked ?? {}))
    expect(slugs).toEqual([SECOND_WORKSPACE.slug])
    await expect.poll(() => !!fieldMenu(page)).toBe(true)
    await expect(fieldMenu(page)!.getByText('Example login')).toBeVisible()
    await expect(page.locator('#user')).toHaveValue('')
    await expect(page.locator('#pass')).toHaveValue('')
  })
})

test.describe('Chrome already has a different workspace open', () => {
  test.use({ twoWorkspaces: true, siteUrl: 'https://other.invalid/', secondSiteUrl: ORIGIN + '/login' })

  for (const outcome of ['approve', 'cancelled'] as const) {
    test(`only the other workspace matches the site, Mac response is ${outcome}`, async ({ context, worker, openPopup, workspacePlatforms }) => {
      await deferMac(worker)
      const page = await context.newPage()
      await partial(page, worker, await openPopup(), workspacePlatforms.selectSecondWorkspace)
      await answer(worker, outcome)
      await expect.poll(() => !!fieldMenu(page)).toBe(true)
      if (outcome === 'cancelled') await recoverOtherWorkspace(page, worker)
      await expectOtherLogin(page, worker)
    })
  }
})

async function startFromField(page: Page, worker: Worker, openPopup: () => Promise<Page>) {
  await deferMac(worker)
  await page.goto(ORIGIN + '/forms/login.html')
  const setup = await openPopup()
  await setup.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(setup.getByText(/Vault for Mac is locked/)).toBeVisible()
  await setup.close()
  await page.bringToFront()
  await page.locator('#user').click()
  const menu = () => page.frames().find((frame) => frame.url().includes('/menu.html#'))
  await expect.poll(() => !!menu()).toBe(true)
  const opened = page.context().waitForEvent('page', (p) => p.url().includes('/popup.html#inline-unlock='))
  await menu()!.getByRole('button', { name: 'Unlock Vault', exact: true }).click()
  const panel = await opened
  await expect(panel.getByText(/Vault for Mac is locked/)).toBeVisible()
  await panel.getByRole('button', { name: 'Unlock with Vault for Mac', exact: true }).click()
  await expect.poll(() => requested(worker)).toBe(1)
  await expect(panel.getByText(/Finish the unlock request/)).toBeVisible()
  return panel
}

for (const order of ['event first', 'approval first'] as const) {
  test(`field window and toolbar share approval after focus changes, ${order}`, async ({ context, worker, openPopup }) => {
    const page = await context.newPage()
    const panel = await startFromField(page, worker, openPopup)
    await page.bringToFront()
    if (order === 'event first') {
      await answer(worker, 'event')
      expect(await unlockedCount(worker)).toBe(0)
    }
    await panel.bringToFront()
    const closed = panel.waitForEvent('close')
    await answer(worker, 'approve')
    if (order === 'approval first') await answer(worker, 'event')
    await closed
    expect(await unlockedCount(worker)).toBe(1)
    await expect(page.locator('#user')).toHaveValue('')
    await expect(page.locator('#pass')).toHaveValue('')
    await expect((await openPopup()).getByRole('searchbox')).toBeVisible()
  })
}

for (const outcome of ['cancelled', 'no_match', 'disconnect'] as const) {
  test(`Mac unlock event and ${outcome} leave the field window and toolbar locked`, async ({ context, worker, openPopup }) => {
    const page = await context.newPage()
    const panel = await startFromField(page, worker, openPopup)
    await page.bringToFront()
    await answer(worker, 'event')
    await answer(worker, outcome)
    await panel.bringToFront()
    const banner = outcome === 'cancelled' ? /request was cancelled/ : outcome === 'no_match' ? /couldn’t open these workspaces/ : /Can’t connect to Vault for Mac/
    await expect(panel.getByText(banner)).toBeVisible()
    await expect(panel.getByLabel('Master password')).toBeVisible()
    await expect((await openPopup()).getByLabel('Master password')).toBeVisible()
    expect(await unlockedCount(worker)).toBe(0)
    await expect(page.locator('#pass')).toHaveValue('')
  })
}

test('reloading the field panel during Mac approval reflects the same session as the toolbar', async ({ context, worker, openPopup }) => {
  const panel = await startFromField(await context.newPage(), worker, openPopup)
  await answer(worker, 'event')
  await panel.reload()
  await expect(panel.getByLabel('Master password')).toBeVisible()
  await answer(worker, 'approve')
  await expect.poll(() => unlockedCount(worker)).toBe(1)
  await expect((await openPopup()).getByRole('searchbox')).toBeVisible()
  await panel.bringToFront()
  await expect(panel.getByRole('button', { name: 'Return to the sign-in form' })).toBeVisible()
  await expect(panel.getByLabel('Master password')).toHaveCount(0)
})

// Hold a real read across the commit, as when a window resumes after the
// native prompt. Neither the worker nor the contents of either reply change.
type HeldRead = { releaseSnapshot?: () => void }

async function deferLockedSnapshot(panel: Page) {
  await panel.evaluate(async () => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime)
    chrome.runtime.sendMessage = (async (message: { type: string }) => {
      if (message.type !== 'state') return send(message)
      chrome.runtime.sendMessage = send
      const result = await send(message)
      await new Promise<void>((resume) => { (globalThis as HeldRead).releaseSnapshot = resume })
      return result
    }) as typeof chrome.runtime.sendMessage
    await chrome.storage.session.set({ passkeyReceipt: null })
  })
  await expect.poll(() => panel.evaluate(() => !!(globalThis as HeldRead).releaseSnapshot)).toBe(true)
}

async function releaseLockedSnapshot(panel: Page) {
  await panel.bringToFront()
  await panel.evaluate(async () => {
    (globalThis as HeldRead).releaseSnapshot!()
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  })
}

test('a late locked snapshot cannot overwrite the approved session on return to the field window', async ({ context, worker, openPopup }) => {
  const panel = await startFromField(await context.newPage(), worker, openPopup)
  await answer(worker, 'event')
  await panel.reload()
  await expect(panel.getByLabel('Master password')).toBeVisible()
  await deferLockedSnapshot(panel)
  await answer(worker, 'approve')
  const back = panel.getByRole('button', { name: 'Return to the sign-in form' })
  await expect(back).toBeVisible()
  await expect((await openPopup()).getByRole('searchbox')).toBeVisible()
  await releaseLockedSnapshot(panel)
  expect(await unlockedCount(worker)).toBe(1)
  await expect(back).toBeVisible()
  await expect(panel.getByLabel('Master password')).toHaveCount(0)
})
