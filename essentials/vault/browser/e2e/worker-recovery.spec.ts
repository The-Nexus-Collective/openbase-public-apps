import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'

test('existing Vault popup opens an item after Chrome restarts its idle worker', async ({ context, openPopup, worker }) => {
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  const item = popup.getByRole('button', { name: /Example login/ }).first()
  await expect(item).toBeVisible()

  const cdp = await context.newCDPSession(popup)
  let versionId = ''
  let status = ''
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    const version = versions.find((candidate) => candidate.scriptURL === worker.url())
    if (version) {
      versionId = version.versionId
      status = version.runningStatus
    }
  })
  await cdp.send('ServiceWorker.enable')
  await expect.poll(() => versionId).not.toBe('')
  await cdp.send('ServiceWorker.stopWorker', { versionId })
  await expect.poll(() => status).toBe('stopped')
  await cdp.detach()

  await item.click()
  await expect(popup.getByRole('heading', { name: 'Example login', exact: true })).toBeVisible()
  await expect(popup.getByRole('button', { name: 'Copy password', exact: true })).toBeVisible()
})
