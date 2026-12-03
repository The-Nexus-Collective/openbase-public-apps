import type { Ciphertext } from './crypto/vault'
import { EMPTY, parseContents, type Contents } from './item'

export type ItemReading = { content: Contents; damaged?: true; unsupported?: true }
const UNREADABLE: Contents = { ...EMPTY, kind: 'note', title: '' }

export function readItem(payload: string, decrypt: (envelope: Ciphertext) => Uint8Array): ItemReading {
  const damaged = { content: UNREADABLE, damaged: true as const }
  const unsupported = { ...damaged, unsupported: true as const }
  let plaintext: Uint8Array | undefined
  try {
    const envelope = JSON.parse(payload) as Ciphertext
    // An envelope with the expected shape but an unfamiliar format is not
    // evidence of corruption. Do not treat it as deletable on this basis.
    if (typeof envelope?.format === 'string' && envelope.format !== 'xchacha20poly1305-v1' &&
        typeof envelope?.nonce === 'string' && typeof envelope?.data === 'string') return unsupported
    plaintext = decrypt(envelope)
    try {
      const decoded: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext))
      return { content: parseContents(decoded) }
    } catch { return unsupported }
  } catch { return damaged }
  finally { plaintext?.fill(0) }
}
