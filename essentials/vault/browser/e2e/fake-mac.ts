import { base64urlnopad } from '@scure/base'
import type { Worker } from '@playwright/test'
import { Identity } from '../../src/crypto/vault'
import { OWNER } from '../fixtures/platform'

type Outcome = 'no_match' | 'different_identity' | 'approved' | 'cancelled' | 'expired' | 'not_running'

export async function fakeMac(worker: Worker, outcome: Outcome) {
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
        postMessage(message: { type: string; origin: string; requestId: string; people: { workspace: string }[] }) {
          const tell = (reply: unknown) => messages.forEach((listener) => listener(reply))
          if (message.type === 'launch_paired') return queueMicrotask(() => tell({ type: 'ready' }))
          const { origin, requestId } = message
          const workspace = message.people[0]!.workspace
          if (message.type !== 'unlock_scoped_interactive') {
            queueMicrotask(() => tell({ type: 'needs_unlock' }))
            return
          }
          queueMicrotask(() => {
            if (outcome === 'approved') tell({ type: 'identities', origin, requestId, identities: [{ workspace, personId, secret }], idleSeconds: 30 })
            else if (outcome === 'different_identity') tell({ type: 'identities', origin, requestId, identities: [{ workspace, personId: 'other-person', secret }], idleSeconds: 30 })
            else tell({ type: outcome })
            if (outcome === 'cancelled' || outcome === 'expired') tell({ type: 'unlocked' })
          })
        },
      }
    }) as unknown as typeof chrome.runtime.connectNative
  }, { outcome, personId: OWNER.personId, secret })
}
