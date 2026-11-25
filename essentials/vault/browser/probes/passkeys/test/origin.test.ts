import { describe, expect, it } from 'vitest'

import { checkRp } from '../src/origin'

const table: [origin: string, rpId: string | undefined, expected: string][] = [
  ['https://example.com', undefined, 'example.com'],
  ['https://example.com', 'example.com', 'example.com'],
  ['https://login.example.com', 'example.com', 'example.com'],
  ['https://login.example.com', 'login.example.com', 'login.example.com'],
  ['https://a.b.example.com', 'b.example.com', 'b.example.com'],
  ['https://example.com', 'login.example.com', 'SecurityError'],
  ['https://example.com', 'other.com', 'SecurityError'],
  ['https://notexample.com', 'example.com', 'SecurityError'],
  ['https://example.com.evil.net', 'example.com', 'SecurityError'],
  ['https://example.com', 'Example.com', 'SecurityError'],
  ['https://example.co.uk', 'example.co.uk', 'example.co.uk'],
  ['https://login.example.co.uk', 'example.co.uk', 'example.co.uk'],
  ['https://example.co.uk', 'co.uk', 'SecurityError'],
  ['https://example.com', 'com', 'SecurityError'],
  ['https://alice.github.io', 'github.io', 'SecurityError'],
  ['https://alice.github.io', 'alice.github.io', 'alice.github.io'],
  ['https://webauthn.io', 'webauthn.io', 'webauthn.io'],
  ['https://example.com:8443', 'example.com', 'example.com'],
  ['http://example.com', 'example.com', 'NotAllowedError'],
  ['http://example.com', undefined, 'NotAllowedError'],
  ['http://localhost:3000', undefined, 'localhost'],
  ['http://localhost:3000', 'localhost', 'localhost'],
  ['https://localhost', 'localhost', 'localhost'],
  ['http://app.localhost:3000', 'app.localhost', 'app.localhost'],
  ['http://app.localhost:3000', 'localhost', 'SecurityError'],
  ['https://127.0.0.1', undefined, 'SecurityError'],
  ['https://127.0.0.1', '127.0.0.1', 'SecurityError'],
  ['http://127.0.0.1:3000', undefined, 'NotAllowedError'],
  ['https://[::1]', undefined, 'SecurityError'],
  ['https://192.168.1.10', '168.1.10', 'SecurityError'],
  ['null', undefined, 'NotAllowedError'],
  ['file:///tmp/a.html', undefined, 'NotAllowedError'],
  ['chrome-extension://abcdef', undefined, 'NotAllowedError'],
]

describe('rpId and origin', () => {
  it.each(table)('%s asking for %s -> %s', (origin, rpId, expected) => {
    const checked = checkRp(origin, rpId)
    expect(checked.ok ? checked.rpId : checked.error).toBe(expected)
  })
})
