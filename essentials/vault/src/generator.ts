export const RANDOM_LENGTH = [8, 100] as const
export const WORD_COUNT = [3, 10] as const
export const PIN_LENGTH = [4, 12] as const
export const SEPARATORS = ['-', ' ', '.', ',', '_', ''] as const
export const SYMBOLS = '!#$%&*+-./:;=?@^_~'
export const AMBIGUOUS = 'Il1O0o'
const LOWER = 'abcdefghijklmnopqrstuvwxyz'
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const DIGITS = '0123456789'
const ATTEMPTS = 1000

export type Recipe =
  | { kind: 'random'; length: number; letters: boolean; digits: boolean; symbols: boolean; avoidAmbiguous: boolean }
  | { kind: 'memorable'; words: number; separator: string; capitalize: boolean; digit: boolean }
  | { kind: 'pin'; length: number }

export type GeneratorOptions = {
  kind: Recipe['kind']
  length: number
  letters: boolean
  digits: boolean
  symbols: boolean
  avoidAmbiguous: boolean
  words: number
  separator: string
  capitalize: boolean
  digit: boolean
  pinLength: number
}
export const DEFAULT_OPTIONS: GeneratorOptions = { kind: 'random', length: 20, letters: true, digits: true, symbols: true, avoidAmbiguous: false, words: 4, separator: '-', capitalize: true, digit: false, pinLength: 6 }

const clamp = (n: number, [low, high]: readonly [number, number]) => Math.min(Math.max(Math.round(n), low), high)
export function recipeOf(o: GeneratorOptions): Recipe {
  if (o.kind === 'memorable') return { kind: 'memorable', words: clamp(o.words, WORD_COUNT), separator: o.separator, capitalize: o.capitalize, digit: o.digit }
  if (o.kind === 'pin') return { kind: 'pin', length: clamp(o.pinLength, PIN_LENGTH) }
  return { kind: 'random', length: clamp(o.length, RANDOM_LENGTH), letters: o.letters, digits: o.digits, symbols: o.symbols, avoidAmbiguous: o.avoidAmbiguous }
}

export const quickPasswordRecipe = (o: GeneratorOptions): Recipe => recipeOf(o.kind === 'pin' ? DEFAULT_OPTIONS : o)

const within = (n: number, [low, high]: readonly [number, number]) => Number.isSafeInteger(n) && n >= low && n <= high

export function below(n: number): number | null {
  if (!Number.isSafeInteger(n) || n <= 0) return null
  if (typeof globalThis.crypto?.getRandomValues !== 'function') throw new Error('Secure random generation is unavailable')
  const span = 2 ** 32
  const limit = span - (span % n)
  const buffer = new Uint32Array(1)
  for (;;) {
    globalThis.crypto.getRandomValues(buffer)
    const value = buffer[0]!
    if (value < limit) return value % n
  }
}

function pick<T>(items: readonly T[]): T {
  return items[below(items.length)!]!
}

let wordlist: Promise<string[]> | null = null
export function words(): Promise<string[]> {
  wordlist ??= import('./eff-large-wordlist.txt?raw').then((m) => m.default.split('\n').filter(Boolean))
  return wordlist
}

function randomPassword(length: number, classes: string[][]): string | null {
  const pool = classes.flat()
  if (!pool.length) return null
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const chars = Array.from({ length }, () => pick(pool))
    if (classes.every((c) => chars.some((x) => c.includes(x)))) return chars.join('')
  }
  return null
}

async function memorable(count: number, separator: string, capitalize: boolean, digit: boolean): Promise<string> {
  const list = await words()
  const withDigit = digit ? below(count) : null
  return Array.from({ length: count }, (_, index) => {
    const word = pick(list)
    return `${capitalize ? word[0]!.toUpperCase() + word.slice(1) : word}${withDigit === index ? pick([...DIGITS]) : ''}`
  }).join(separator)
}

export async function generate(recipe: Recipe): Promise<string | null> {
  if (recipe.kind === 'random') {
    if (!within(recipe.length, RANDOM_LENGTH)) return null
    const classes = ([[recipe.letters, LOWER], [recipe.letters, UPPER], [recipe.digits, DIGITS], [recipe.symbols, SYMBOLS]] as const)
      .filter(([on]) => on)
      .map(([, set]) => [...set].filter((c) => !(recipe.avoidAmbiguous && AMBIGUOUS.includes(c))))
    return randomPassword(recipe.length, classes)
  }
  if (recipe.kind === 'memorable') {
    if (!within(recipe.words, WORD_COUNT) || !SEPARATORS.some((s) => s === recipe.separator)) return null
    return memorable(recipe.words, recipe.separator, recipe.capitalize, recipe.digit)
  }
  if (!within(recipe.length, PIN_LENGTH)) return null
  return randomPassword(recipe.length, [[...DIGITS]])
}
