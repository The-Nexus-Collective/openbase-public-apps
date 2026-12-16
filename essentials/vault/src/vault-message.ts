import { VaultCryptoError } from './crypto/vault'
import type { Key, T } from './strings'

type Vars = Record<string, string | number>

/** Errors raised by a screen retain their translation key and typed values. */
export class VaultNotice extends Error {
  constructor(readonly key: Key, readonly vars?: Vars) { super(key) }
}

const SERVER = {
  conflict: 'actionConflict', forbidden: 'actionForbidden', not_found: 'actionNotFound',
  rotation_required: 'actionRotateFirst', unauthorized: 'actionSignIn', limit: 'actionLimit', invalid: 'actionInvalid',
  attachment_move_unsupported: 'attachmentMoveBlocked', attachment_rotation_required: 'attachmentRotateInWeb',
} satisfies Record<string, Key>

const DETAILS = {
  'This member must set up Vault before receiving access': 'needsVaultSetup',
  'This person already has access; revoke access before inviting again': 'actionAlreadyShared',
  'This item was deleted before the vault key was rotated, so it can no longer be restored': 'actionOldKeyRestore',
  'This version belongs to another item': 'actionVersionMismatch',
  'You already have a personal vault': 'actionPersonalExists',
  'Rotate the vault key before changing the vault': 'actionRotateFirst',
  'An item can contain up to 7 KiB of text': 'actionItemSize',
  'Vault is locked': 'locked',
  'Vault key metadata is inconsistent': 'keyInconsistent',
  'Invalid recipient key': 'keyInconsistent',
  'Secure random generation is unavailable': 'actionCryptoUnavailable',
  'Use a master password of at least 14 UTF-8 bytes': 'actionPasswordBytes',
  'Invalid master password length': 'actionPasswordBytes',
  'Item is too large': 'actionItemSize',
  'Expiry must be in the future and at most 30 days ahead': 'actionShareExpiry',
  'Only one-time links are supported': 'actionInvalid',
} satisfies Record<string, Key>

/** Present a known Vault message, not raw platform or parser diagnostics. */
export function vaultMessage(error: unknown, t: T, fallback: Key = 'somethingWrong'): string {
  if (error instanceof VaultNotice) return t(error.key, error.vars)
  if (error && typeof error === 'object') {
    const { message, code } = error as { message?: unknown; code?: unknown }
    if (typeof message === 'string' && Object.hasOwn(DETAILS, message)) return t(DETAILS[message as keyof typeof DETAILS])
    if (typeof code === 'string' && Object.hasOwn(SERVER, code)) return t(SERVER[code as keyof typeof SERVER])
  }
  return t(error instanceof VaultCryptoError ? 'undecryptable' : fallback)
}
