import type { PasskeyRequest, PasskeyResult } from './passkeys'

export const CHANNEL = 'vault-for-chrome-passkeys'

export type ToBridge = { channel: typeof CHANNEL; to: 'bridge'; id: string } & ({ kind: 'request'; request: PasskeyRequest } | { kind: 'abort' })
export type ToPage = { channel: typeof CHANNEL; to: 'page'; id: string; result: PasskeyResult }

const DEFAULT_TIMEOUT_MS = 5 * 60_000
const MIN_TIMEOUT_MS = 30_000
const MAX_TIMEOUT_MS = 10 * 60_000

export function timeoutOf(request: PasskeyRequest): number | null {
  // A conditional sign-in without an explicit timeout waits for the user
  // rather than showing a modal with a deadline.
  if (request.kind === 'get' && request.conditional && !request.timeout) return null
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, request.timeout || DEFAULT_TIMEOUT_MS))
}
