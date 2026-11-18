import { expect, it } from 'vitest'
import { MIN_MASTER_PASSWORD, passwordStrength } from '../../src/strength'
import { Identity } from '../../src/crypto/vault'

it.each([
  ['', 'Too short'],
  ['thirteen char', 'Too short'],
  ['😀'.repeat(13), 'Too short'],
  ['fourteen chars', 'Fair'],
  ['aaaaaaaaaaaaaaaaaaaa', 'Weak'],
  ['12345678901234', 'Weak'],
  ['password1!password1!', 'Weak'],
  ['abcabcabcabcabcabc', 'Weak'],
  ['password123456', 'Fair'],
  ['correct horse battery staple', 'Strong'],
  ['Tr0ub4dor&3-xkcd!', 'Strong'],
])('rates %j as %s', (password, label) => {
  expect(passwordStrength(password).label).toBe(label)
})

it.each([
  ['thirteen char', { score: 0, label: 'Too short', tone: 'danger' }],
  ['12345678901234', { score: 1, label: 'Weak', tone: 'danger' }],
  ['password123456', { score: 2, label: 'Fair', tone: 'warning' }],
  ['correct horse battery staple', { score: 3, label: 'Strong', tone: 'success' }],
])('gives %j the meter step and colour that go with its label', (password, strength) => {
  expect(passwordStrength(password)).toEqual(strength)
})

it('counts characters, not bytes, so an accepted password is always long enough for the key derivation', async () => {
  const shortest = 'ż'.repeat(MIN_MASTER_PASSWORD)
  expect(passwordStrength(shortest).score).toBeGreaterThan(0)
  expect(passwordStrength('ż'.repeat(MIN_MASTER_PASSWORD - 1)).score).toBe(0)
  const ascii = 'a1b2c3d4e5f6g7'
  expect(ascii).toHaveLength(MIN_MASTER_PASSWORD)
  const created = await Identity.create('alice', new TextEncoder().encode(ascii))
  created.identity.lock()
})
