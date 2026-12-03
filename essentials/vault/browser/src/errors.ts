import { VaultCryptoError } from '../../src/crypto/vault'
import { Cancelled, NeedsConnect, RequestFailed } from './connection'
import { INCONSISTENT, NO_PROFILE } from './trust'

export class VaultOffline extends Error {}

export function errorCode(error: unknown): string {
  if (error instanceof NeedsConnect) return `needs_connect:${error.workspace}`
  if (error instanceof Cancelled) return 'cancelled'
  if (error instanceof RequestFailed) return error.status === 404 ? 'app_missing' : 'failed'
  if (error instanceof VaultCryptoError) return error.message === INCONSISTENT ? 'inconsistent' : 'failed'
  if (error instanceof TypeError || error instanceof VaultOffline) return 'offline'
  if (error instanceof Error && [NO_PROFILE, 'locked', 'not_found', 'offer_destination_changed', 'offer_username_exists'].includes(error.message)) return error.message
  return 'failed'
}
