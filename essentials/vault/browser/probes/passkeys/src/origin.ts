import { parse } from 'tldts'

export type Refusal = 'NotAllowedError' | 'SecurityError'

export type RpCheck = { ok: true; rpId: string } | { ok: false; error: Refusal; reason: string }

function secure(url: URL): boolean {
  if (url.protocol === 'https:') return true
  return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname.endsWith('.localhost'))
}

export function checkRp(origin: string, requested: string | undefined): RpCheck {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return { ok: false, error: 'NotAllowedError', reason: 'opaque origin' }
  }
  if (url.origin !== origin || origin === 'null') return { ok: false, error: 'NotAllowedError', reason: 'opaque origin' }
  if (!secure(url)) return { ok: false, error: 'NotAllowedError', reason: 'insecure origin' }
  const host = url.hostname
  if (parse(host).isIp || host.startsWith('[')) return { ok: false, error: 'SecurityError', reason: 'IP address' }
  const rpId = requested ?? host
  if (rpId === host) return { ok: true, rpId }
  if (rpId !== rpId.toLowerCase() || !host.endsWith(`.${rpId}`)) {
    return { ok: false, error: 'SecurityError', reason: 'rpId is not the host or a suffix of it' }
  }
  if (parse(rpId, { allowPrivateDomains: true }).domain === null) {
    return { ok: false, error: 'SecurityError', reason: 'rpId is a public suffix' }
  }
  return { ok: true, rpId }
}
