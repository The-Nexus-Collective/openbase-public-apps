import { hmac } from '@noble/hashes/hmac.js'
import { sha1 } from '@noble/hashes/legacy.js'
import { sha256, sha512 } from '@noble/hashes/sha2.js'
import { base32nopad } from '@scure/base'

export type TotpConfig = { secret: Uint8Array; algorithm: 'SHA1' | 'SHA256' | 'SHA512'; digits: number; period: number }
const HASHES = { SHA1: sha1, SHA256: sha256, SHA512: sha512 }

function secretBytes(value: string | null): Uint8Array | null {
  const text = value?.replace(/[\s=]/g, '').toUpperCase()
  if (!text) return null
  try { return base32nopad.decode(text) } catch { return null }
}

export function parseTotp(value: string): TotpConfig | null {
  const trimmed = value.trim()
  if (!trimmed.toLowerCase().startsWith('otpauth:')) {
    const secret = secretBytes(trimmed)
    return secret ? { secret, algorithm: 'SHA1', digits: 6, period: 30 } : null
  }
  let url: URL
  try { url = new URL(trimmed) } catch { return null }
  if (url.host.toLowerCase() !== 'totp') return null
  const secret = secretBytes(url.searchParams.get('secret'))
  const algorithm = (url.searchParams.get('algorithm') ?? 'SHA1').toUpperCase()
  const digits = Number(url.searchParams.get('digits') ?? 6)
  const period = Number(url.searchParams.get('period') ?? 30)
  if (!secret || !(algorithm in HASHES) || ![6, 7, 8].includes(digits) || !Number.isInteger(period) || period < 1 || period > 300) return null
  return { secret, algorithm: algorithm as TotpConfig['algorithm'], digits, period }
}

export function totpCode(config: TotpConfig, nowMs: number): { code: string; remaining: number } {
  const seconds = Math.floor(nowMs / 1000)
  const counter = Math.floor(seconds / config.period)
  const message = new Uint8Array(8)
  new DataView(message.buffer).setBigUint64(0, BigInt(counter))
  const mac = hmac(HASHES[config.algorithm], config.secret, message)
  const offset = mac[mac.length - 1]! & 0x0f
  const binary = new DataView(mac.buffer, mac.byteOffset).getUint32(offset) & 0x7fffffff
  mac.fill(0)
  return { code: String(binary % 10 ** config.digits).padStart(config.digits, '0'), remaining: config.period - (seconds % config.period) }
}
