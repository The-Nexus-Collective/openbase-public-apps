import { expect, it } from 'vitest'
import { formatFingerprint } from '../../src/fingerprint'
import { Identity, publicKeyFingerprint } from '../../src/crypto/vault'

it.each([
  [null, ''],
  ['', ''],
  ['abcd', 'abcd'],
  ['abcdef0123456789', 'abcd ef01 2345 6789'],
  ['abcdef012', 'abcd ef01 2'],
])('groups %j in fours as %j', (value, shown) => {
  expect(formatFingerprint(value)).toBe(shown)
})

it('shows a real key fingerprint in groups of four without changing a character', async () => {
  const created = await Identity.create('alice', new TextEncoder().encode('fingerprint test password'))
  created.identity.lock()
  const fingerprint = await publicKeyFingerprint(created.profile.publicKey)
  const shown = formatFingerprint(fingerprint)
  expect(shown.split(' ').join('')).toBe(fingerprint)
  expect(shown.split(' ').slice(0, -1).every((group) => group.length === 4)).toBe(true)
  expect(shown.split(' ').length).toBeGreaterThan(1)
})
