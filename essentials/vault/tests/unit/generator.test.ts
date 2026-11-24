import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { AMBIGUOUS, DEFAULT_OPTIONS, SYMBOLS, below, generate, recipeOf, words, type Recipe } from '../../src/generator'

const random = (length: number, letters: boolean, digits: boolean, symbols: boolean, avoidAmbiguous: boolean): Recipe => ({ kind: 'random', length, letters, digits, symbols, avoidAmbiguous })
const memorable = (count: number, separator: string, capitalize: boolean, digit: boolean): Recipe => ({ kind: 'memorable', words: count, separator, capitalize, digit })
const made = async (recipe: Recipe) => { const value = await generate(recipe); expect(value).not.toBeNull(); return value! }

it('the wordlist is the EFF large list Vault for Mac uses, byte for byte', async () => {
  const mac = readFileSync(new URL('../../desktop/engine/src/eff_large_wordlist.txt', import.meta.url), 'utf8')
  expect(readFileSync(new URL('../../src/eff-large-wordlist.txt', import.meta.url), 'utf8')).toBe(mac)
  const list = await words()
  expect(list).toHaveLength(7776)
  expect(new Set(list).size).toBe(7776)
  expect([list[0], list[7775]]).toEqual(['abacus', 'zoom'])
  expect(list.every((w) => /^[a-z-]+$/.test(w))).toBe(true)
})

it('random passwords have the length and one of each chosen class', async () => {
  for (const length of [8, 9, 24, 100]) for (let i = 0; i < 50; i++) {
    const password = await made(random(length, true, true, true, false))
    expect(password).toHaveLength(length)
    expect(password).toMatch(/[a-z]/)
    expect(password).toMatch(/[A-Z]/)
    expect(password).toMatch(/[0-9]/)
    expect([...password].some((c) => SYMBOLS.includes(c))).toBe(true)
    expect([...password].every((c) => /[A-Za-z0-9]/.test(c) || SYMBOLS.includes(c))).toBe(true)
  }
})

it('random passwords leave out classes that are off and can avoid ambiguous characters', async () => {
  for (let i = 0; i < 50; i++) {
    expect(await made(random(30, true, false, false, false))).toMatch(/^[A-Za-z]{30}$/)
    expect(await made(random(30, false, true, false, false))).toMatch(/^[0-9]{30}$/)
    expect([...await made(random(30, false, false, true, false))].every((c) => SYMBOLS.includes(c))).toBe(true)
    expect([...await made(random(100, true, true, true, true))].some((c) => AMBIGUOUS.includes(c))).toBe(false)
  }
  const recipe = random(24, true, true, true, false)
  expect(await generate(recipe)).not.toBe(await generate(recipe))
})

it('memorable passwords join list words, capitalized and with one digit when asked', async () => {
  const list = new Set(await words())
  for (const count of [3, 5, 10]) {
    const parts = (await made(memorable(count, ' ', false, false))).split(' ')
    expect(parts).toHaveLength(count)
    expect(parts.every((w) => list.has(w))).toBe(true)
  }
  for (let i = 0; i < 50; i++) {
    const password = await made(memorable(4, '.', true, true))
    const parts = password.split('.')
    expect(parts).toHaveLength(4)
    expect(password.replace(/[^0-9]/g, '')).toHaveLength(1)
    for (const part of parts) {
      expect(part).toMatch(/^[A-Z]/)
      expect(list.has(part.replace(/[0-9]$/, '').toLowerCase())).toBe(true)
    }
  }
  expect(await made(memorable(3, '', false, false))).toMatch(/^[a-z-]{6,}$/)
})

it('PINs are digits of the chosen length', async () => {
  for (let length = 4; length <= 12; length++) expect(await made({ kind: 'pin', length })).toMatch(new RegExp(`^[0-9]{${length}}$`))
})

it('out-of-range recipes generate nothing', async () => {
  for (const recipe of [
    random(7, true, true, true, false), random(101, true, true, true, false), random(20, false, false, false, false),
    memorable(2, '-', false, false), memorable(11, '-', false, false), memorable(4, 'ab', false, false), memorable(4, 'x', false, false),
    { kind: 'pin', length: 3 } as const, { kind: 'pin', length: 13 } as const,
  ]) expect(await generate(recipe)).toBeNull()
})

it('options turn into a recipe within the allowed ranges', () => {
  expect(recipeOf(DEFAULT_OPTIONS)).toEqual(random(20, true, true, true, false))
  expect(recipeOf({ ...DEFAULT_OPTIONS, length: 500 })).toMatchObject({ length: 100 })
  expect(recipeOf({ ...DEFAULT_OPTIONS, kind: 'memorable', words: 1 })).toEqual(memorable(3, '-', true, false))
  expect(recipeOf({ ...DEFAULT_OPTIONS, kind: 'pin', pinLength: 99 })).toEqual({ kind: 'pin', length: 12 })
})

it('below is uniform', () => {
  const counts = [0, 0, 0]
  for (let i = 0; i < 30_000; i++) counts[below(3)!]!++
  expect(counts.every((n) => n > 9_000 && n < 11_000)).toBe(true)
  expect(below(0)).toBeNull()
  expect(below(1)).toBe(0)
})
