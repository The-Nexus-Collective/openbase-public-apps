import { base64urlnopad } from '@scure/base'
import { CLIENT_ID, OPENBASE_URL } from './config'

export const randomToken = (bytes = 32): string => base64urlnopad.encode(crypto.getRandomValues(new Uint8Array(bytes)))

export async function challengeOf(verifier: string): Promise<string> {
  return base64urlnopad.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

export type Authorization = { url: string; verifier: string; state: string }

export async function authorization(redirectUri: string): Promise<Authorization> {
  const verifier = randomToken(32)
  const state = randomToken(16)
  const url = new URL('/connect/app', OPENBASE_URL)
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    code_challenge: await challengeOf(verifier),
    code_challenge_method: 'S256',
    state,
  }).toString()
  return { url: url.toString(), verifier, state }
}

export type Callback = { code: string } | { error: string }

export function callback(redirected: string, redirectUri: string, state: string): Callback {
  const url = new URL(redirected)
  const expected = new URL(redirectUri)
  if (url.origin !== expected.origin || url.searchParams.get('state') !== state) return { error: 'invalid_state' }
  const code = url.searchParams.get('code')
  if (code) return { code }
  return { error: url.searchParams.get('error') ?? 'access_denied' }
}
