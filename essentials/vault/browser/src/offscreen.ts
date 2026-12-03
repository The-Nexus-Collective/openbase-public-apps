import { base64urlnopad } from '@scure/base'
import { Identity, VaultCryptoError } from '../../src/crypto/vault'
import { clearIfHolds } from './clipboard'
import { offscreenRequest, type OffscreenRequest } from './messages'

export async function derive(request: Extract<OffscreenRequest, { type: 'derive' }>): Promise<{ secret: string | null }> {
  const password = new TextEncoder().encode(request.password)
  try {
    const identity = await Identity.unlock(request.profile, request.personId, password)
    const secret = identity.exportSecret()
    identity.lock()
    try {
      return { secret: base64urlnopad.encode(secret) }
    } finally {
      secret.fill(0)
    }
  } catch (error) {
    if (error instanceof VaultCryptoError) return { secret: null }
    throw error
  } finally {
    password.fill(0)
  }
}

function writeClipboard(text: string): boolean {
  const put = (event: ClipboardEvent) => {
    event.clipboardData?.setData('text/plain', text)
    event.preventDefault()
  }
  document.addEventListener('copy', put)
  try {
    return document.execCommand('copy')
  } finally {
    document.removeEventListener('copy', put)
  }
}

function readClipboard(): string {
  const area = document.createElement('textarea')
  document.body.append(area)
  try {
    area.focus()
    return document.execCommand('paste') ? area.value : ''
  } finally {
    area.remove()
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message: unknown, _sender, reply) => {
    const parsed = offscreenRequest.safeParse(message)
    if (!parsed.success) return false
    if (parsed.data.type === 'clipboard') {
      try {
        reply(writeClipboard(parsed.data.text) ? { ok: true, value: null } : { ok: false, error: 'clipboard_failed' })
      } catch {
        reply({ ok: false, error: 'clipboard_failed' })
      }
      return false
    }
    if (parsed.data.type === 'clear') {
      clearIfHolds(readClipboard, writeClipboard, parsed.data.digest).then(
        (cleared) => reply({ ok: true, value: { cleared } }),
        () => reply({ ok: false, error: 'clipboard_failed' }),
      )
      return true
    }
    derive(parsed.data).then(
      (value) => reply({ ok: true, value }),
      () => reply({ ok: false, error: 'derive_failed' }),
    )
    return true
  })
}
