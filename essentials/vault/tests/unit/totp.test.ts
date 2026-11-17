import { expect, it } from 'vitest'
import { base32nopad } from '@scure/base'
import { parseTotp, totpCode } from '../../src/crypto/totp'

const ascii = (s: string) => base32nopad.encode(new TextEncoder().encode(s))
const SHA1 = ascii('12345678901234567890')
const SHA256 = ascii('12345678901234567890123456789012')
const SHA512 = ascii('1234567890123456789012345678901234567890123456789012345678901234')

it.each([
  [59, '94287082', '46119246', '90693936'],
  [1111111109, '07081804', '68084774', '25091201'],
  [1111111111, '14050471', '67062674', '99943326'],
  [1234567890, '89005924', '91819424', '93441116'],
  [2000000000, '69279037', '90698825', '38618901'],
  [20000000000, '65353130', '77737706', '47863826'],
])('matches the RFC 6238 vectors at %i', (seconds, sha1, sha256, sha512) => {
  for (const [secret, algorithm, code] of [[SHA1, 'SHA1', sha1], [SHA256, 'SHA256', sha256], [SHA512, 'SHA512', sha512]] as const) {
    const config = parseTotp(`otpauth://totp/Test?secret=${secret}&algorithm=${algorithm}&digits=8&period=30`)!
    expect(totpCode(config, seconds * 1000).code).toBe(code)
  }
})

it('reads a bare base32 secret with spaces, lower case and padding', () => {
  const config = parseTotp(`  ${SHA1.toLowerCase().replace(/(.{4})/g, '$1 ')}==== `)!
  expect(config).toMatchObject({ algorithm: 'SHA1', digits: 6, period: 30 })
  expect(totpCode(config, 59_000).code).toBe('287082')
})

it('reports seconds left in the period', () => {
  const config = parseTotp(SHA1)!
  expect(totpCode(config, 59_000).remaining).toBe(1)
  expect(totpCode(config, 60_000).remaining).toBe(30)
})

it.each(['', 'not base32!', 'otpauth://hotp/x?secret=' + SHA1, 'otpauth://totp/x', `otpauth://totp/x?secret=${SHA1}&digits=12`, `otpauth://totp/x?secret=${SHA1}&algorithm=MD5`])('refuses %s', (value) => {
  expect(parseTotp(value)).toBeNull()
})
