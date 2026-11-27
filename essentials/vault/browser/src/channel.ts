import type { PasskeyRequest, PasskeyResult } from './passkeys'

export const CHANNEL = 'vault-for-chrome-passkeys'

export type ToBridge = { channel: typeof CHANNEL; to: 'bridge'; id: string } & ({ kind: 'request'; request: PasskeyRequest } | { kind: 'abort' })
export type ToPage = { channel: typeof CHANNEL; to: 'page'; id: string; result: PasskeyResult }

const DEFAULT_TIMEOUT_MS = 5 * 60_000
const MIN_TIMEOUT_MS = 30_000
const MAX_TIMEOUT_MS = 10 * 60_000

export const timeoutOf = (requested: number | undefined) => Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, requested || DEFAULT_TIMEOUT_MS))
