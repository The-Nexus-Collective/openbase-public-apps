import { base64urlnopad } from '@scure/base'
import type { Worker } from '@playwright/test'
import { Identity } from '../../src/crypto/vault'
import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'

type Outcome = 'approved' | 'cancelled' | 'not_running'

async function fakeMac(worker: Worker, outcome: Outcome) {
  const identity = await Identity.unlock(OWNER.profile, OWNER.personId, new TextEncoder().encode(OWNER.password))
  const secret = base64urlnopad.encode(identity.exportSecret())
  identity.lock()
  await worker.evaluate(({ outcome, personId, secret }) => {
    chrome.runtime.getPlatformInfo = (() => Promise.resolve({ os: 'mac', arch: 'arm', nacl_arch: 'arm' })) as typeof chrome.runtime.getPlatformInfo
    chrome.runtime.connectNative = (() => {
      const messages: Array<(message: unknown) => void> = []
      const disconnects: Array<() => void> = []
      return {
        onMessage: { addListener: (listener: (message: unknown) => void) => messages.push(listener) },
        onDisconnect: { addListener: (listener: () => void) => disconnects.push(listener) },
        disconnect: () => disconnects.forEach((listener) => listener()),
        postMessage(message: { type: string }) {
          const tell = (reply: unknown) => messages.forEach((listener) => listener(reply))
          if (message.type !== 'unlock_interactive') {
            queueMicrotask(() => tell({ type: 'needs_unlock' }))
            return
          }
          queueMicrotask(() => {
            if (outcome === 'approved') tell({ type: 'identities', identities: [{ personId, secret }], idleSeconds: 30 })
            else tell({ type: outcome })
            if (outcome === 'cancelled') tell({ type: 'unlocked' })
          })
        },
      }
    }) as unknown as typeof chrome.runtime.connectNative
  }, { outcome, personId: OWNER.personId, secret })
}

test('authorized Mac unlock opens Chrome Vault without its password form', async ({ openPopup, worker }) => {
  await fakeMac(worker, 'approved')
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByRole('button', { name: 'Unlock with Vault for Mac', exact: true }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
  await expect(popup.getByLabel('Master password')).toHaveCount(0)
})

for (const outcome of ['cancelled', 'not_running'] as const) {
  test(`Mac unlock ${outcome} leaves the extension locked and offers its password fallback`, async ({ openPopup, worker }) => {
    await fakeMac(worker, outcome)
    const popup = await openPopup()
    await popup.getByRole('button', { name: 'Connect', exact: true }).click()
    await popup.getByRole('button', { name: 'Unlock with Vault for Mac', exact: true }).click()
    await expect(popup.getByText(outcome === 'cancelled' ? 'The Mac unlock request was cancelled. Vault is still locked.' : /Can’t connect to Vault for Mac/)).toBeVisible()
    await expect(popup.getByRole('searchbox')).toHaveCount(0)
    await popup.getByLabel('Master password').fill(OWNER.password)
    await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
    await expect(popup.getByRole('searchbox')).toBeVisible()
  })
}
