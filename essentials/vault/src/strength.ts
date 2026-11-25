import type { Key } from './strings'

export const MIN_MASTER_PASSWORD = 14
export const MIN_PASSWORD = 10
export const MIN_PIN = 4
export type Strength = { score: 0 | 1 | 2 | 3; label: 'Too short' | 'Weak' | 'Fair' | 'Strong'; tone: 'danger' | 'warning' | 'success' }

export const STRENGTH_TEXT: Record<Strength['label'], Key> = { 'Too short': 'strengthTooShort', Weak: 'strengthWeak', Fair: 'strengthFair', Strong: 'strengthStrong' }

const POOLS: Array<[RegExp, number]> = [[/[a-z]/, 26], [/[A-Z]/, 26], [/[0-9]/, 10], [/[^a-zA-Z0-9]/, 33]]
const WORD_BITS = 10
const COMMON = [
  'password', 'passwort', 'haslo', 'passord', 'qwerty', 'qwertz', 'azerty', 'asdf', 'zxcv', 'qazwsx', 'admin', 'welcome', 'letmein',
  'login', 'iloveyou', 'love', 'monkey', 'dragon', 'master', 'football', 'baseball', 'soccer', 'hockey', 'sunshine', 'princess',
  'shadow', 'superman', 'batman', 'trustno', 'whatever', 'freedom', 'hello', 'secret', 'access', 'flower', 'starwars', 'computer',
  'internet', 'summer', 'winter', 'spring', 'autumn', 'test', 'guest', 'user', 'pass', 'root', 'changeme', 'default', 'vault',
]
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i' }

const TOO_SHORT: Strength = { score: 0, label: 'Too short', tone: 'danger' }
const WEAK: Strength = { score: 1, label: 'Weak', tone: 'danger' }
const FAIR: Strength = { score: 2, label: 'Fair', tone: 'warning' }
const STRONG: Strength = { score: 3, label: 'Strong', tone: 'success' }
const REPEATED = /^(.+?)\1+$/su

const plain = (c: string) => LEET[c] ?? (c >= 'A' && c <= 'Z' ? c.toLowerCase() : c)

function word(chars: string[], at: number): number {
  let longest = 0
  for (const w of COMMON) {
    if (w.length > longest && at + w.length <= chars.length && [...w].every((c, i) => plain(chars[at + i]!) === c)) longest = w.length
  }
  return longest
}

function run(chars: string[], at: number): number {
  if (at + 1 >= chars.length) return 1
  const step = chars[at + 1]!.codePointAt(0)! - chars[at]!.codePointAt(0)!
  if (Math.abs(step) > 1) return 1
  let end = at + 1
  while (end + 1 < chars.length && chars[end + 1]!.codePointAt(0)! - chars[end]!.codePointAt(0)! === step) end++
  return end - at + 1
}

function rate(chars: string[]): Strength {
  const password = chars.join('')
  const pool = POOLS.reduce((sum, [pattern, size]) => sum + (pattern.test(password) ? size : 0), 0)
  const unit = [...(password.match(REPEATED)?.[1] ?? password)]
  const perChar = Math.log2(pool)
  let structured = 0
  let random = 0
  for (let at = 0; at < unit.length;) {
    const w = word(unit, at)
    const r = run(unit, at)
    if (r >= 3 && r >= w) {
      structured += perChar + Math.log2(r)
      at += r
    } else if (w > 0) {
      structured += WORD_BITS
      at += w
    } else {
      random++
      at++
    }
  }
  const bits = structured + Math.min(random, new Set(unit).size * 2) * perChar
  if (bits < 60) return WEAK
  if (bits < 100) return FAIR
  return STRONG
}

export function passwordStrength(password: string): Strength {
  const chars = [...password]
  return chars.length < MIN_PASSWORD ? TOO_SHORT : rate(chars)
}

export function masterStrength(password: string): Strength {
  const chars = [...password]
  return chars.length < MIN_MASTER_PASSWORD ? TOO_SHORT : rate(chars)
}

export function pinStrength(pin: string): Strength {
  if (!/^[0-9]*$/.test(pin)) return passwordStrength(pin)
  const digits = [...pin]
  if (digits.length < MIN_PIN) return TOO_SHORT
  const patterned = REPEATED.test(pin) || run(digits, 0) === digits.length || new Set(digits).size <= 2
  if (patterned || digits.length < 6) return WEAK
  return digits.length < 8 ? FAIR : STRONG
}
