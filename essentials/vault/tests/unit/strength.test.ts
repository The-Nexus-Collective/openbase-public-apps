import { expect, it, vi } from 'vitest'
import { MIN_MASTER_PASSWORD, MIN_PASSWORD, masterStrength, passwordStrength } from '../../src/strength'
import { Identity } from '../../src/crypto/vault'

vi.mock('@noble/hashes/argon2.js', () => import('../argon2'))

it.each([
  ['', 'Too short'],
  ['Ab1!xyz', 'Too short'],
  ['kV7#pQ2x', 'Too short'],
  ['xK9#mP2$v', 'Too short'],
  ['password12', 'Weak'],
  ['Gh7%tR2!wQ', 'Fair'],
  ['xK9#mP2$vL5', 'Fair'],
  ['password123!', 'Weak'],
  ['P@ssw0rd2024!', 'Weak'],
  ['Summer2024!', 'Weak'],
  ['qwerty123456', 'Weak'],
  ['12345678901234', 'Weak'],
  ['abcdefghijklmn', 'Weak'],
  ['aaaaaaaaaaaaaaaaaaaa', 'Weak'],
  ['Gh7%tR2!wQ8z', 'Fair'],
  ['thirteen char', 'Fair'],
  ['correct horse battery staple', 'Strong'],
  ['Tr0ub4dor&3-xkcd!', 'Strong'],
])('rates the item password %j as %s', (password, label) => {
  expect(passwordStrength(password).label).toBe(label)
})

it.each([
  ['', 'Too short'],
  ['thirteen char', 'Too short'],
  ['😀'.repeat(13), 'Too short'],
  ['fourteen chars', 'Fair'],
  ['aaaaaaaaaaaaaaaaaaaa', 'Weak'],
  ['12345678901234', 'Weak'],
  ['password1!password1!', 'Weak'],
  ['abcabcabcabcabcabc', 'Weak'],
  ['password123456', 'Weak'],
  ['correct horse battery staple', 'Strong'],
  ['Tr0ub4dor&3-xkcd!', 'Strong'],
])('rates the master password %j as %s', (password, label) => {
  expect(masterStrength(password).label).toBe(label)
})

it.each([
  ['thirteen char', { score: 0, label: 'Too short', tone: 'danger' }],
  ['12345678901234', { score: 1, label: 'Weak', tone: 'danger' }],
  ['fourteen chars', { score: 2, label: 'Fair', tone: 'warning' }],
  ['correct horse battery staple', { score: 3, label: 'Strong', tone: 'success' }],
])('gives %j the meter step and colour that go with its label', (password, strength) => {
  expect(masterStrength(password)).toEqual(strength)
})

it('only the master password keeps the longer minimum', () => {
  expect(MIN_PASSWORD).toBeLessThan(MIN_MASTER_PASSWORD)
  expect(passwordStrength('ż'.repeat(MIN_PASSWORD - 1)).label).toBe('Too short')
  expect(passwordStrength('Gh7%tR2!wQ8z').score).toBeGreaterThan(1)
  expect(masterStrength('Gh7%tR2!wQ8z').label).toBe('Too short')
})

it('counts characters, not bytes, so an accepted password is always long enough for the key derivation', async () => {
  const shortest = 'ż'.repeat(MIN_MASTER_PASSWORD)
  expect(masterStrength(shortest).score).toBeGreaterThan(0)
  expect(masterStrength('ż'.repeat(MIN_MASTER_PASSWORD - 1)).score).toBe(0)
  const ascii = 'a1b2c3d4e5f6g7'
  expect(ascii).toHaveLength(MIN_MASTER_PASSWORD)
  const created = await Identity.create('alice', new TextEncoder().encode(ascii))
  created.identity.lock()
})
