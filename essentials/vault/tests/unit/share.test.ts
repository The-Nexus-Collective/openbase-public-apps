import { describe, expect, it } from 'vitest'
import type { ShellContext } from '@openbase/app-sdk/ui'
import { encrypted } from '../../server/envelopes'
import {
  buildShareSnapshot,
  hasOneTimePassword,
  openShare,
  parseShareSnapshot,
  sealShare,
  SHARE_CRYPTO_ERROR,
  ShareCryptoError,
  type ShareSnapshot,
} from '../../src/crypto/share'
import { EMPTY, type Contents } from '../../src/item'
import { classifyShareError } from '../../src/pages/shared'
import { currentSession, lockReason, sessionGeneration, shellChanged } from '../../src/session-state'
import { DEFAULT_SHARE_EXPIRY, SHARE_EXPIRY_OPTIONS, shareExpiryAt } from '../../src/share-dialog'

const fullItem: Contents = {
  ...EMPTY,
  kind: 'login',
  type: 'API Credential',
  title: 'Stripe Live Key',
  username: 'ops@example.com',
  password: 'sk_live_super_secret_value',
  url: 'https://dashboard.stripe.com',
  urlMatch: 'host',
  urls: [
    { label: 'Docs', url: 'https://stripe.com/docs', match: 'never' },
    { label: 'Empty', url: '' },
  ],
  totp: 'otpauth://totp/Stripe:ops?secret=JBSWY3DPEHPK3PXP',
  tags: ['finance', 'production'],
  favorite: true,
  archived: true,
  ignoredAlerts: ['weak'],
  passkey: {
    v: 1,
    rpId: 'stripe.com',
    credentialId: 'Y3JlZGVudGlhbA',
    userHandle: 'dXNlcg',
    userName: 'ops@example.com',
    userDisplayName: 'Ops',
    algorithm: -7,
    privateKey: 'cHJpdmF0ZS1rZXk',
    created: 1_700_000_000_000,
  },
  notes: 'Rotate quarterly.\nSecond line.',
  sections: [
    {
      title: 'Credentials',
      fields: [
        { label: 'Token', value: 'tok_123', concealed: true, kind: 'password', id: 'credential' },
        { label: 'Valid until', value: '2027-01-01', concealed: false, kind: 'date', expiryAlert: true },
        { label: 'Backup OTP', value: 'JBSWY3DPEHPK3PXP', concealed: true, kind: 'otp' },
        { label: 'Sign in with', value: '11111111-1111-4111-8111-111111111111', concealed: false, kind: 'signIn' },
        { label: 'Empty field', value: '', concealed: false },
      ],
    },
    {
      title: 'OTP only',
      fields: [{ label: 'Secondary OTP', value: 'JBSWY3DPEHPK3PXP', concealed: true, kind: 'otp' }],
    },
  ],
}

describe('share snapshot allowlist', () => {
  it('includes allowlisted fields and excludes passkey, tags, flags, internal links and TOTP by default', () => {
    const withExtra = { ...fullItem, attachments: [{ name: 'secret.pdf' }], history: ['old'] } as Contents
    const snapshot = buildShareSnapshot(withExtra)
    expect(snapshot).toEqual({
      v: 1,
      kind: 'login',
      type: 'API Credential',
      title: 'Stripe Live Key',
      username: 'ops@example.com',
      password: 'sk_live_super_secret_value',
      websites: [
        { label: '', url: 'https://dashboard.stripe.com' },
        { label: 'Docs', url: 'https://stripe.com/docs' },
      ],
      sections: [
        {
          title: 'Credentials',
          fields: [
            { label: 'Token', value: 'tok_123', concealed: true, kind: 'password', id: 'credential' },
            { label: 'Valid until', value: '2027-01-01', concealed: false, kind: 'date' },
          ],
        },
      ],
      notes: 'Rotate quarterly.\nSecond line.',
    })
    const serialized = JSON.stringify(snapshot)
    expect(serialized).not.toContain('passkey')
    expect(serialized).not.toContain('cHJpdmF0ZS1rZXk')
    expect(serialized).not.toContain('finance')
    expect(serialized).not.toContain('JBSWY3DPEHPK3PXP')
    expect(serialized).not.toContain('secret.pdf')
    expect(serialized).not.toContain('11111111-1111-4111-8111-111111111111')
    expect(serialized).not.toContain('urlMatch')
    expect(serialized).not.toContain('expiryAlert')
  })

  it('includes top-level TOTP and section OTP fields only when includeTotp is true', () => {
    const snapshot = buildShareSnapshot(fullItem, { includeTotp: true })
    expect(snapshot.totp).toBe(fullItem.totp)
    expect(snapshot.sections.flatMap((s) => s.fields).filter((f) => f.kind === 'otp')).toEqual([
      { label: 'Backup OTP', value: 'JBSWY3DPEHPK3PXP', concealed: true, kind: 'otp' },
      { label: 'Secondary OTP', value: 'JBSWY3DPEHPK3PXP', concealed: true, kind: 'otp' },
    ])
  })

  it('detects one-time passwords in either top-level totp or section otp fields', () => {
    expect(hasOneTimePassword({ ...EMPTY })).toBe(false)
    expect(hasOneTimePassword({ ...EMPTY, totp: 'JBSWY3DPEHPK3PXP' })).toBe(true)
    expect(hasOneTimePassword({ ...EMPTY, sections: [{ title: '', fields: [{ label: '2FA', value: 'JBSWY3DPEHPK3PXP', concealed: true, kind: 'otp' }] }] })).toBe(true)
    expect(hasOneTimePassword({ ...EMPTY, sections: [{ title: '', fields: [{ label: '2FA', value: '   ', concealed: true, kind: 'otp' }] }] })).toBe(false)
  })
})

describe('share crypto', () => {
  it('round-trips a snapshot with a fresh 32-byte key in the fragment and produces a valid share envelope', async () => {
    const snapshot = buildShareSnapshot(fullItem, { includeTotp: true })
    const keyId = crypto.randomUUID()
    const first = await sealShare(snapshot, keyId)
    const second = await sealShare(snapshot, keyId)

    expect(first.fragment).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(second.fragment).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(first.fragment).not.toBe(second.fragment)
    expect(first.payload).not.toContain(fullItem.password)
    expect(first.payload).not.toContain(fullItem.title)
    expect(encrypted(first.payload, 'share')).toBe(first.payload)
    expect(openShare(first.payload, first.fragment, keyId)).toEqual(snapshot)
  })

  it('fails with one fixed error on wrong key, AAD keyId mismatch, tampering, missing key or bad JSON', async () => {
    const snapshot = buildShareSnapshot(fullItem)
    const keyId = crypto.randomUUID()
    const { payload, fragment } = await sealShare(snapshot, keyId)
    const wrongFragment = `${fragment[0] === 'A' ? 'B' : 'A'}${fragment.slice(1)}`
    const parsed = JSON.parse(payload) as { format: string; nonce: string; data: string }
    const tampered = JSON.stringify({ ...parsed, data: `${parsed.data[0] === 'A' ? 'B' : 'A'}${parsed.data.slice(1)}` })

    const failures: Array<() => unknown> = [
      () => openShare(payload, wrongFragment, keyId),
      () => openShare(payload, '', keyId),
      () => openShare(payload, 'not-a-valid-key', keyId),
      () => openShare(payload, fragment, crypto.randomUUID()),
      () => openShare(tampered, fragment, keyId),
      () => openShare('not-json{', fragment, keyId),
      () => openShare(JSON.stringify({ format: 'wrong', nonce: parsed.nonce, data: parsed.data }), fragment, keyId),
      () => parseShareSnapshot({ ...snapshot, v: 2 }),
      () => parseShareSnapshot({ ...snapshot, passkey: fullItem.passkey }),
    ]

    for (const run of failures) {
      let caught: unknown
      try { run() } catch (e) { caught = e }
      expect(caught).toBeInstanceOf(ShareCryptoError)
      expect((caught as Error).message).toBe(SHARE_CRYPTO_ERROR)
    }
  })

  it('rejects a decrypted payload that does not match the v1 snapshot DTO with the fixed error', async () => {
    const keyId = crypto.randomUUID()
    const bad = { v: 1, kind: 'login', type: '', title: 'Ok', username: '', password: '', websites: [], sections: [], notes: '', extra: 'nope' } as unknown as ShareSnapshot
    const { payload, fragment } = await sealShare(bad, keyId)
    expect(() => openShare(payload, fragment, keyId)).toThrowError(SHARE_CRYPTO_ERROR)
  })
})

describe('share expiry, error classification and visitor session safety', () => {
  it('computes expiry options from 1 hour to 30 days with 7 days default', () => {
    const now = Date.UTC(2026, 5, 1, 12, 0, 0)
    expect(DEFAULT_SHARE_EXPIRY).toBe('7d')
    expect(SHARE_EXPIRY_OPTIONS.map((o) => o.value)).toEqual(['1h', '1d', '7d', '14d', '30d'])
    expect(Date.parse(shareExpiryAt('1h', now)) - now).toBe(3_600_000)
    expect(Date.parse(shareExpiryAt('7d', now)) - now).toBe(7 * 86_400_000)
    expect(Date.parse(shareExpiryAt('30d', now)) - now).toBe(30 * 86_400_000)
  })

  it('classifies link_not_opened, ended statuses and transient errors', () => {
    expect(classifyShareError({ code: 'link_not_opened' })).toBe('not_opened')
    expect(classifyShareError({ code: 'not_found' })).toBe('ended')
    expect(classifyShareError({ code: 'forbidden' })).toBe('ended')
    expect(classifyShareError({ code: 'unauthorized' })).toBe('ended')
    expect(classifyShareError({ status: 404 })).toBe('ended')
    expect(classifyShareError({ status: 410 })).toBe('ended')
    expect(classifyShareError(new Error('network'))).toBe('error')
  })

  it('does not touch lock or session generation when a visitor context arrives', () => {
    const before = sessionGeneration()
    shellChanged({ locale: 'en', theme: 'light', user: null, env: 'live' } as ShellContext)
    expect(currentSession()).toBeNull()
    expect(lockReason()).toBeNull()
    expect(sessionGeneration()).toBe(before)
  })
})
