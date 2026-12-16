import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { base64urlnopad } from '@scure/base'
import type { Ciphertext, VaultKey } from './crypto/vault'

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
const NONCE_BYTES = 24
const TAG_BYTES = 16
const KEY_BYTES = 32
const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

export type Attachment = {
  v: 1
  id: string
  name: string
  mediaType: string
  bytes: number
  key: string
}
type FileInfo = { name: string; mediaType: string }
export type AttachmentContext = { vaultId: string; itemId: string }
const descriptorContext = (key: VaultKey, itemId: string) => ({
  vaultId: key.vaultId, itemId: `attachment:${itemId}`, keyVersion: key.keyVersion, revision: 1,
})

const encode = (value: string): Uint8Array => new TextEncoder().encode(value)
const random = (length: number): Uint8Array => crypto.getRandomValues(new Uint8Array(length))
const mediaType = (value: string) => /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(value) && value.length <= 127 ? value : 'application/octet-stream'

export function attachmentFileName(name: string): string {
  return (name.split(/[\\/]/).pop() ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 255) || 'file'
}

function contextOf(context: AttachmentContext, attachment: Omit<Attachment, 'key'>): Uint8Array {
  if (!ID.test(context.vaultId) || !ID.test(context.itemId)) throw new Error('Invalid attachment context')
  return encode(JSON.stringify(['vault-attachment-v1', context.vaultId, context.itemId, attachment.id, attachment.name, attachment.mediaType, attachment.bytes]))
}

export function isAttachment(value: unknown): value is Attachment {
  if (!value || typeof value !== 'object') return false
  const a = value as Partial<Attachment>
  return a.v === 1 && typeof a.id === 'string' && ID.test(a.id)
    && typeof a.name === 'string' && a.name === attachmentFileName(a.name)
    && typeof a.mediaType === 'string' && a.mediaType === mediaType(a.mediaType)
    && typeof a.bytes === 'number' && Number.isSafeInteger(a.bytes) && a.bytes >= 0 && a.bytes <= MAX_ATTACHMENT_BYTES
    && typeof a.key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(a.key)
}

// The attachment descriptor belongs inside the encrypted item payload, never
// in the storage reference. A fresh key lets normal item key rotation rewrap
// the descriptor without downloading and re-encrypting the file.
export function sealAttachment(plain: Uint8Array, info: FileInfo, context: AttachmentContext): { attachment: Attachment; sealed: Uint8Array<ArrayBuffer> } {
  if (plain.length > MAX_ATTACHMENT_BYTES) throw new Error('Attachment is too large')
  const descriptor = { v: 1 as const, id: crypto.randomUUID(), name: attachmentFileName(info.name), mediaType: mediaType(info.mediaType), bytes: plain.length }
  const key = random(KEY_BYTES), nonce = random(NONCE_BYTES)
  try {
    const cipher = xchacha20poly1305(key, nonce, contextOf(context, descriptor)).encrypt(plain)
    const sealed = new Uint8Array(NONCE_BYTES + cipher.length)
    sealed.set(nonce)
    sealed.set(cipher, NONCE_BYTES)
    return { attachment: { ...descriptor, key: base64urlnopad.encode(key) }, sealed }
  } finally { key.fill(0) }
}

export function openAttachment(sealed: Uint8Array, attachment: Attachment, context: AttachmentContext): Uint8Array {
  if (!isAttachment(attachment) || sealed.length !== NONCE_BYTES + TAG_BYTES + attachment.bytes) throw new Error('Invalid attachment')
  let key: Uint8Array | undefined
  try {
    key = base64urlnopad.decode(attachment.key)
    if (key.length !== KEY_BYTES || base64urlnopad.encode(key) !== attachment.key) throw new Error('Invalid attachment key')
    return xchacha20poly1305(key, sealed.subarray(0, NONCE_BYTES), contextOf(context, attachment)).decrypt(sealed.subarray(NONCE_BYTES))
  } catch { throw new Error('Unable to open attachment') } finally { key?.fill(0) }
}

export function sealAttachmentDescriptor(key: VaultKey, itemId: string, attachment: Attachment): string {
  const plain = encode(JSON.stringify(attachment))
  try { return JSON.stringify(key.encrypt(plain, descriptorContext(key, itemId))) }
  finally { plain.fill(0) }
}

export function openAttachmentDescriptor(key: VaultKey, itemId: string, payload: string): Attachment {
  const plain = key.decrypt(JSON.parse(payload) as Ciphertext, descriptorContext(key, itemId))
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain))
    if (!isAttachment(value)) throw new Error('Invalid attachment metadata')
    return value
  } finally { plain.fill(0) }
}
