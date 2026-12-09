import { OpenBaseError } from '@openbase/app-sdk/server'

export function invalid(message = 'Invalid encrypted payload'): never { throw new OpenBaseError(422, 'invalid', message) }
export function publicKey(value: string): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) invalid('Invalid public key')
  return value
}
export function uuid(value: string): string {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) invalid('Invalid key identifier')
  return value
}
export function encrypted(value: string, kind: 'profile' | 'item' | 'grant' | 'share'): string {
  const limit = kind === 'share' ? 14000 : kind === 'item' ? 10000 : 4096
  if (typeof value !== 'string' || value.length > limit) invalid()
  let envelope: Record<string, unknown>
  try { envelope = JSON.parse(value) } catch { invalid() }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) invalid()
  if (Object.keys(envelope).sort().join(',') !== 'data,format,nonce') invalid()
  if (envelope.format !== (kind === 'grant' ? 'curve25519-xsalsa20poly1305-v1' : 'xchacha20poly1305-v1')) invalid()
  if (typeof envelope.nonce !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(envelope.nonce)) invalid()
  if (typeof envelope.data !== 'string' || !/^[A-Za-z0-9_-]+$/.test(envelope.data) || envelope.data.length < 22) invalid()
  if (kind === 'profile' && envelope.data.length !== 64) invalid()
  // Exact base64 canonicalization/decryption is also performed by the trusted client.
  return value
}
