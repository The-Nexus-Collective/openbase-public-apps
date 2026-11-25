import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { MIN_PASSWORD, passwordStrength, pinStrength } from '../../src/strength'

type Case = { password: string; score: number; label: string }
type PinCase = { pin: string; score: number; label: string }
const path = fileURLToPath(new URL('../../desktop/vectors/strength.json', import.meta.url))
const table = JSON.parse(readFileSync(path, 'utf8')) as { format: string; minLength: number; cases: Case[]; pins: PinCase[] }

it('reads the shared strength table', () => {
  expect(table.format).toBe('vault-strength-v2')
  expect(table.minLength).toBe(MIN_PASSWORD)
  expect(new Set(table.cases.map((c) => c.score))).toEqual(new Set([0, 1, 2, 3]))
  expect(new Set(table.pins.map((c) => c.score))).toEqual(new Set([0, 1, 2, 3]))
})

it.each(table.cases.map((c) => [c.password, c.score, c.label] as const))('scores %j as %i (%s), as Vault for Mac does', (password, score, label) => {
  expect(passwordStrength(password)).toMatchObject({ score, label })
})

it.each(table.pins.map((c) => [c.pin, c.score, c.label] as const))('scores the PIN %j as %i (%s), as Vault for Mac does', (pin, score, label) => {
  expect(pinStrength(pin)).toMatchObject({ score, label })
})
